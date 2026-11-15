import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { BridgeStartError, BridgeSupervisor, freePort } from "../src/bridge.js";

const fake = fileURLToPath(new URL("./fixtures/fake-bridge.mjs", import.meta.url));
const running = [];
afterEach(() => {
  for (const supervisor of running.splice(0)) supervisor.stop();
});

/** A supervisor around the fake bridge. `mode` and `countFile` steer the fake. */
function supervise({ mode = "ok", countFile, ...options } = {}) {
  const lines = [];
  const supervisor = new BridgeSupervisor({
    binary: "bridge",
    origin: "rivid://app",
    configPath: "/tmp/bridge.toml",
    extraArgs: ["--no-ble"],
    log: (line) => lines.push(line),
    restartDelaysMs: [10, 10, 10],
    spawn: (_binary, args, spawnOptions) =>
      spawn(process.execPath, [fake, ...args], {
        ...spawnOptions,
        env: { ...spawnOptions.env, FAKE_MODE: mode, ...(countFile ? { FAKE_COUNT: countFile } : {}) },
      }),
    ...options,
  });
  running.push(supervisor);
  return { supervisor, lines };
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gone = async (pid) => {
  for (let i = 0; i < 100 && alive(pid); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  return !alive(pid);
};
const countFile = () => path.join(mkdtempSync(path.join(os.tmpdir(), "rivid-bridge-")), "starts");

test("starts the bridge on a free port, for one origin, and says where it is", async () => {
  const { supervisor, lines } = supervise();
  const { url, pid } = await supervisor.start();
  assert.match(url, /^ws:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(url, supervisor.url);
  assert.ok(alive(pid));
  const port = new URL(url).port;
  const args = JSON.parse(lines.find((line) => line.startsWith("ARGS ")).slice(5));
  assert.deepEqual(args, ["--supervised", "--port", port, "--allow-origin", "rivid://app", "--config", "/tmp/bridge.toml", "--no-ble"]);
});

test("stop ends the bridge and it is not started again", async () => {
  const file = countFile();
  const { supervisor } = supervise({ countFile: file });
  const { pid } = await supervisor.start();
  supervisor.stop();
  assert.ok(await gone(pid), "the bridge should be gone");
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(readFileSync(file, "utf8"), "1", "it was started exactly once");
  assert.equal(supervisor.pid, null);
});

test("a bridge that dies is started again on the same port", async () => {
  const { supervisor } = supervise();
  const first = await supervisor.start();
  const restarted = once(supervisor, "restarted");
  process.kill(first.pid, "SIGKILL");
  const [{ url, pid, moved }] = await restarted;
  assert.notEqual(pid, first.pid);
  assert.equal(url, first.url);
  assert.equal(moved, false);
  assert.ok(alive(pid));
});

test("a bridge that keeps dying is given up on, and can be started again by hand", async () => {
  const file = countFile();
  const { supervisor } = supervise({ mode: "only-first-start", countFile: file });
  const { pid } = await supervisor.start();
  const down = once(supervisor, "down");
  process.kill(pid, "SIGKILL");
  const [error] = await down;
  assert.ok(error instanceof BridgeStartError);
  assert.match(error.output, /cannot listen/);
  assert.equal(supervisor.url, null);
  // Each of the three restarts tried the old port and then a new one.
  assert.equal(readFileSync(file, "utf8"), "7");
  await assert.rejects(supervisor.start(), BridgeStartError);
});

test("a bridge that ends before it is ready is an error that carries what it printed", async () => {
  const file = countFile();
  const { supervisor } = supervise({ mode: "exit-before-ready", countFile: file });
  await assert.rejects(supervisor.start(), (error) => {
    assert.ok(error instanceof BridgeStartError);
    assert.match(error.message, /ended with code 1 before it was ready/);
    assert.match(error.output, /cannot listen/);
    return true;
  });
  assert.equal(readFileSync(file, "utf8"), "3", "another port is tried, three times in all");
  assert.equal(supervisor.pid, null);
});

test("a bridge that never says it is ready is stopped", async () => {
  const { supervisor } = supervise({ mode: "never-ready", readyTimeoutMs: 300, pickPort: async () => 50_000 });
  await assert.rejects(supervisor.start(), /did not report ready/);
  assert.equal(supervisor.pid, null);
});

test("a missing bridge program is reported at once", async () => {
  const supervisor = new BridgeSupervisor({ binary: path.join(os.tmpdir(), "no-such-bridge"), origin: "rivid://app" });
  await assert.rejects(supervisor.start(), (error) => {
    assert.ok(error instanceof BridgeStartError);
    assert.equal(error.code, "ENOENT");
    return true;
  });
});

test("free ports are real ports", async () => {
  const port = await freePort();
  assert.ok(Number.isInteger(port) && port > 1023 && port < 65536);
});
