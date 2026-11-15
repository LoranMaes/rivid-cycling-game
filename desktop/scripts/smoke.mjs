#!/usr/bin/env node
// Starts the packaged app in its test mode and checks that it works as a whole.
//
//   node scripts/smoke.mjs                 the packaged app in desktop/dist
//   node scripts/smoke.mjs --app <path>    another copy: a Rivid.app, or the program inside it
//   node scripts/smoke.mjs --dev           the unpackaged app from this checkout
//   --out <folder>                         where to keep the result and the screenshots
//   --quick                                everything except drawing the world, for a computer
//                                          without a graphics card (a build server)
//
// Two runs. The first lets the app go through its checks (src/smoke.js) and quit by itself, then
// makes sure the bridge it started is gone. The second kills the app outright and makes sure the
// bridge still goes: a crash must not leave a bridge behind holding the trainer.
//
// The app uses a simulated trainer and no Bluetooth, and keeps its data in the output folder,
// not with the rider's. Exits with 0 only if everything passed.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const flags = process.argv.slice(2);
const flagValue = (name) => {
  const at = flags.indexOf(name);
  return at >= 0 ? flags[at + 1] : undefined;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const RUN_TIMEOUT_MS = 6 * 60_000;
let failures = 0;
const report = (ok, name, detail = "") => {
  if (!ok) failures += 1;
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  console.log(`${ok ? "  ok  " : " FAIL "} ${name}${text ? `\n         ${text.replaceAll("\n", "\n         ")}` : ""}`);
};

/** The program to start, and the arguments that come before ours. */
async function launcher() {
  if (flags.includes("--dev")) {
    const { default: electron } = await import("electron");
    return { command: electron, args: [desktopDir], label: "unpackaged app (electron .)" };
  }
  let app = flagValue("--app");
  if (!app) {
    const candidates =
      process.platform === "darwin"
        ? [`dist/mac-${process.arch}/Rivid.app`, "dist/mac/Rivid.app"]
        : process.platform === "win32"
          ? ["dist/win-unpacked/Rivid.exe"]
          : ["dist/linux-unpacked/rivid"];
    app = candidates.map((candidate) => path.join(desktopDir, candidate)).find(existsSync);
    if (!app) {
      console.error(`No packaged app in ${path.join(desktopDir, "dist")}. Run "pnpm desktop:build" first.`);
      process.exit(2);
    }
  }
  const command = app.endsWith(".app") ? path.join(app, "Contents", "MacOS", "Rivid") : app;
  if (!existsSync(command)) {
    console.error(`${command} does not exist.`);
    process.exit(2);
  }
  return { command, args: [], label: path.resolve(app) };
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/** Whether anything accepts connections at a ws://127.0.0.1:<port> address. */
const listening = (url) =>
  new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port: Number(new URL(url).port) });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });

/** Waits up to `ms` for the process to be gone. */
async function gone(pid, ms) {
  const deadline = Date.now() + ms;
  while (alive(pid)) {
    if (Date.now() > deadline) return false;
    await sleep(100);
  }
  return true;
}

/**
 * Starts the app in test mode. Resolves with the result it wrote (null if it wrote none) once
 * `until` says so: "exit" waits for the app to quit, "result" only for the result file.
 */
async function runApp({ command, args }, folder, extra, until) {
  mkdirSync(folder, { recursive: true });
  const resultPath = path.join(folder, "result.json");
  const child = spawn(command, [...args, `--smoke-test=${resultPath}`, ...extra], { stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-4000)));
  const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
  const read = () => (existsSync(resultPath) ? JSON.parse(readFileSync(resultPath, "utf8")) : null);

  const deadline = Date.now() + RUN_TIMEOUT_MS;
  let exit = null;
  void exited.then((how) => (exit = how));
  while (Date.now() < deadline) {
    if (exit || (until === "result" && existsSync(resultPath))) break;
    await sleep(200);
  }
  const timedOut = !exit && !(until === "result" && existsSync(resultPath));
  if (timedOut) child.kill("SIGKILL");
  return { result: read(), exit, timedOut, child, exited, stderr, folder };
}

const app = await launcher();
const out = flagValue("--out") ? path.resolve(flagValue("--out")) : mkdtempSync(path.join(os.tmpdir(), "rivid-smoke-"));
console.log(`Smoke test of ${app.label}\nResults in ${out}\n`);

// Run 1: everything, then an ordinary quit.
console.log("Run 1: the app checks itself and quits");
const first = await runApp(app, path.join(out, "run-1"), flags.includes("--quick") ? ["--smoke-quick"] : [], "exit");
if (!first.result) {
  report(false, "the app ran its checks", first.timedOut ? "it did not finish in time" : `it ended (${JSON.stringify(first.exit)}) without a result\n${first.stderr}`);
} else {
  for (const step of first.result.steps) report(step.ok, `${step.name} (${(step.ms / 1000).toFixed(1)} s)`, step.detail ?? "");
  if (first.result.consoleErrors?.length) {
    console.log(`  note  the page logged ${first.result.consoleErrors.length} error(s):\n         ${first.result.consoleErrors.slice(0, 5).join("\n         ")}`);
  }
  report(!first.timedOut && first.exit?.code === 0, "the app quits by itself", first.timedOut ? "it was still running at the time limit" : `exit ${JSON.stringify(first.exit)}`);
  const bridge = first.result.bridge;
  if (bridge?.pid) {
    report(await gone(bridge.pid, 5_000), "the bridge process is gone after the app quit", `pid ${bridge.pid}`);
    report(!(await listening(bridge.url)), "nothing listens on the bridge's port any more", bridge.url);
  } else {
    report(false, "the bridge process is gone after the app quit", "the app never reported a bridge");
  }
}

// Run 2: the app is killed while it is open.
console.log("\nRun 2: the app is killed while running");
const second = await runApp(app, path.join(out, "run-2"), ["--smoke-hold"], "result");
if (!second.result?.bridge?.pid) {
  report(false, "the app came up with a bridge", second.result ? JSON.stringify(second.result.steps) : `no result\n${second.stderr}`);
  second.child.kill("SIGKILL");
} else {
  const { bridge, app: running } = second.result;
  report(second.result.ok && alive(bridge.pid), "the app came up with a bridge", `app pid ${running.pid}, bridge pid ${bridge.pid}`);
  process.kill(running.pid, "SIGKILL");
  await Promise.race([second.exited, sleep(5_000)]);
  second.child.kill("SIGKILL");
  report(await gone(bridge.pid, 10_000), "the bridge stops by itself once the app has been killed", `pid ${bridge.pid}`);
}

for (const run of ["run-1", "run-2"]) rmSync(path.join(out, run, "user-data"), { recursive: true, force: true });
if (first.result) {
  const about = first.result.app;
  console.log(`\nRivid ${about.version}, Electron ${about.electron}, Chromium ${about.chrome}, ${about.platform}, ${about.packaged ? "packaged" : "not packaged"}`);
}
console.log(failures === 0 ? "\nSmoke test passed." : `\nSmoke test FAILED: ${failures} check(s).`);
process.exit(failures === 0 ? 0 : 1);
