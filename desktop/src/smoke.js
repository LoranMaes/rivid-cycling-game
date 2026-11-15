// The checks behind "--smoke-test=<file>": does the app, as built, start its bridge, show the
// game, connect the two, play video, draw the world and survive the bridge dying?
// scripts/smoke.mjs starts the app in this mode and reads the file written here.

import { app } from "electron";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const STEP_TIMEOUT_MS = 180_000;

function writeResult(resultPath, result) {
  mkdirSync(path.dirname(resultPath), { recursive: true });
  // Written under another name first, so the reader never sees half a file.
  writeFileSync(`${resultPath}.part`, JSON.stringify(result, null, 2));
  renameSync(`${resultPath}.part`, resultPath);
}

/** For a failure before the checks could even begin. */
export function writeSmokeFailure(resultPath, error) {
  writeResult(resultPath, {
    ok: false,
    steps: [{ name: "the app starts", ok: false, ms: 0, detail: String(error?.message ?? error), output: error?.output }],
  });
}

/** How many different colours a picture of the window has: a blank or one-colour window has a handful. */
function coloursIn(image) {
  const pixels = image.toBitmap();
  const seen = new Set();
  const stride = Math.max(4, Math.floor(pixels.length / 4 / 20_000) * 4);
  for (let i = 0; i + 2 < pixels.length; i += stride) seen.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
  return seen.size;
}

/**
 * @param {object} options
 * @param {import("electron").BrowserWindow} options.window
 * @param {import("./bridge.js").BridgeSupervisor} options.supervisor
 * @param {(query?: string) => string} options.pageUrl
 * @param {string[]} options.blocked Requests the app refused to make; filled in by main.js.
 * @param {(listener: (line: string) => void) => void} options.watchBridge Hands over every line the bridge prints.
 * @param {string} options.resultPath
 * @param {boolean} options.hold Stay open after the checks, for the test that kills the app.
 * @param {boolean} options.quick Leave out drawing the world, for computers without a graphics card.
 */
export async function runSmoke({ window, supervisor, pageUrl, blocked, watchBridge, log, resultPath, hold, quick }) {
  const contents = window.webContents;
  /** A promise that must settle in time: nothing in a test may wait for ever. */
  const within = (ms, what, promise) =>
    Promise.race([promise, sleep(ms).then(() => Promise.reject(new Error(`${what} took longer than ${ms / 1000} s`)))]);
  const steps = [];
  const consoleErrors = [];
  const policyViolations = [];
  const failedLoads = [];
  // Both ends of the connection are watched, so "connected" is not taken on the game's word alone:
  // the page's WebSocket being accepted, as the network layer saw it, and the bridge (which logs
  // more in a test) letting in a page from this app's origin and answering its hello.
  const seen = { handshakes: 0, admitted: 0, welcomes: 0 };
  // Put together by hand: URL.origin is "null" for a scheme of our own.
  const page = new URL(pageUrl());
  const admitted = `a client asked to connect origin=Some("${page.protocol}//${page.host}") allowed=true`;
  watchBridge((line) => {
    if (line.includes(admitted)) seen.admitted += 1;
    if (line.includes("client welcomed")) seen.welcomes += 1;
  });
  contents.session.webRequest.onCompleted((details) => {
    if (details.url.startsWith("ws://127.0.0.1:") && details.statusCode === 101) seen.handshakes += 1;
  });
  const bridgeAtStart = { pid: supervisor.pid, url: supervisor.url };

  // Things that explain a world that never appears: the graphics process dying, or the page
  // losing its WebGL context (which three.js reports as an ordinary message, not an error).
  const graphicsTrouble = [];
  app.on("child-process-gone", (_event, details) => {
    graphicsTrouble.push(`the ${details.type} process stopped (${details.reason}, code ${details.exitCode})`);
  });
  contents.on("console-message", (event) => {
    const { message = "", level } = event;
    if (/Content Security Policy/i.test(message)) policyViolations.push(message);
    else if (/context lost/i.test(message)) graphicsTrouble.push(message);
    else if (level === "error") consoleErrors.push(message);
  });
  contents.on("did-fail-load", (_event, code, description, url) => failedLoads.push(`${url}: ${description} (${code})`));
  contents.on("render-process-gone", (_event, details) => failedLoads.push(`the page stopped: ${details.reason}`));

  const evaluate = (code) => within(10_000, "asking the page", contents.executeJavaScript(code, true));
  /** Waits until `test` gives something truthy and returns it; throws with `what` if it never does. */
  const until = async (what, test, timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    let last;
    for (;;) {
      try {
        last = await test();
        if (last) return last;
      } catch (error) {
        last = `error: ${error.message}`;
      }
      if (Date.now() > deadline) throw new Error(`${what} (waited ${timeoutMs / 1000} s; last seen: ${JSON.stringify(last)})`);
      await sleep(100);
    }
  };
  const load = (query) => within(30_000, "loading the page", contents.loadURL(pageUrl(query)));
  const step = async (name, run) => {
    const started = Date.now();
    log.info(`smoke: ${name}`);
    try {
      const detail = await within(STEP_TIMEOUT_MS, "this step", run());
      steps.push({ name, ok: true, ms: Date.now() - started, detail });
    } catch (error) {
      steps.push({ name, ok: false, ms: Date.now() - started, detail: String(error?.message ?? error) });
      log.error(`smoke: "${name}" failed:`, error);
    }
  };
  const connected = () =>
    evaluate(`document.querySelector(".app") !== null && document.querySelector(".banner") === null`);
  const picture = async (name) => {
    const image = await contents.capturePage();
    const file = path.join(path.dirname(resultPath), `${name}.png`);
    writeFileSync(file, image.toPNG());
    const colours = coloursIn(image);
    if (colours < 200) throw new Error(`the window looks blank: only ${colours} colours in ${file}`);
    return { file, colours };
  };
  /** Opens a page that draws the world and waits for its first complete frames. */
  const openWorld = async (query) => {
    await load(query);
    try {
      await until("the world was never drawn", () => evaluate("window.worldReady === true"), 120_000);
    } catch (error) {
      // What the page says instead is usually the reason: a missing file, no WebGL2.
      const state = await evaluate(`({
        text: document.body.innerText.slice(0, 300),
        visibility: document.visibilityState,
        canvases: document.querySelectorAll("canvas").length,
        contextLost: [...document.querySelectorAll("canvas")].some((canvas) => canvas.getContext("webgl2")?.isContextLost()),
      })`).catch((problem) => `the page did not answer: ${problem.message}`);
      // Whether frames are being produced at all, apart from the world.
      const frames = await evaluate(
        `new Promise((resolve) => { let n = -1; const tick = () => { n += 1; requestAnimationFrame(tick); }; tick(); setTimeout(() => resolve(n), 1000); })`,
      ).catch(() => "unknown");
      const file = path.join(path.dirname(resultPath), "not-drawn.png");
      const pictured = await within(10_000, "taking a picture", contents.capturePage())
        .then((image) => (writeFileSync(file, image.toPNG()), `a picture is in ${file}`))
        .catch((problem) => `no picture could be taken (${problem.message})`);
      // Memory matters here: a computer deep in swap stalls the graphics process without killing it.
      const memory = process.getSystemMemoryInfo();
      const facts = {
        page: state,
        framesInOneSecond: frames,
        graphicsTrouble,
        windowVisible: window.isVisible(),
        freeMemoryMB: Math.round(memory.free / 1024),
        totalMemoryMB: Math.round(memory.total / 1024),
      };
      throw new Error(`${error.message}; ${JSON.stringify(facts)}; ${pictured}`);
    }
    const gl = await evaluate(`(() => {
      const canvas = document.querySelector("canvas");
      const gl = canvas?.getContext("webgl2");
      if (!gl) return null;
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      return {
        version: gl.getParameter(gl.VERSION),
        renderer: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
        canvas: canvas.width + "x" + canvas.height,
        readyMs: Math.round(window.worldReadyMs ?? performance.now()),
      };
    })()`);
    if (!gl) throw new Error("the page has no WebGL2 canvas");
    return gl;
  };

  await step("the bridge starts on a port of the app's choosing", async () => {
    if (!bridgeAtStart.pid || !bridgeAtStart.url) throw new Error("the supervisor has no running bridge");
    return bridgeAtStart;
  });

  await step("the game's page loads from inside the app", async () => {
    await load();
    await until("the page never drew anything", () => evaluate(`document.querySelector("#app")?.childElementCount > 0`), 20_000);
    const page = await evaluate(`({ origin: location.origin, secure: isSecureContext, title: document.title })`);
    if (!page.secure) throw new Error(`the page is not a secure context: ${JSON.stringify(page)}`);
    await evaluate(`localStorage.setItem("rivid-smoke", "kept")`);
    if ((await evaluate(`localStorage.getItem("rivid-smoke")`)) !== "kept") throw new Error("localStorage does not keep values");
    return page;
  });

  await step("the game reports the bridge connection as open", async () => {
    await until("the page's WebSocket was never accepted", () => seen.handshakes > 0, 15_000);
    await until("the bridge never welcomed a page from this app", () => seen.admitted > 0 && seen.welcomes > 0, 10_000);
    await until('the game still shows "Bridge offline"', connected, 10_000);
    return { address: supervisor.url, ...seen };
  });

  // The run that ends with the app being killed only needs a working app and bridge.
  const full = !hold;

  if (full) await step("video plays and can be read in pieces", async () => {
    const video = await until(
      "no video on the start screen got as far as a picture",
      () =>
        evaluate(`(() => {
          const videos = [...document.querySelectorAll("video")];
          const broken = videos.find((video) => video.error);
          if (broken) return { error: broken.error.message || "code " + broken.error.code, src: broken.currentSrc };
          const ready = videos.find((video) => video.readyState >= 2 && video.videoWidth > 0);
          return ready ? { src: ready.currentSrc, size: ready.videoWidth + "x" + ready.videoHeight, paused: ready.paused } : null;
        })()`),
      20_000,
    );
    if (video.error) throw new Error(`a video failed to load: ${video.error} (${video.src})`);
    // Loading a first picture is not playing: run it and watch the time move.
    const played = await evaluate(`(async () => {
      const video = [...document.querySelectorAll("video")].find((video) => video.currentSrc === ${JSON.stringify(video.src)});
      const from = video.currentTime;
      await video.play();
      for (let i = 0; i < 80 && video.currentTime - from < 0.2; i++) await new Promise((resolve) => setTimeout(resolve, 50));
      return video.currentTime - from;
    })()`);
    if (!(played >= 0.2)) throw new Error(`the video did not play: its time moved ${played} s`);
    const piece = await evaluate(`fetch(${JSON.stringify(video.src)}, { headers: { Range: "bytes=100-299" } })
      .then(async (response) => ({ status: response.status, range: response.headers.get("content-range"), bytes: (await response.arrayBuffer()).byteLength }))`);
    if (piece.status !== 206 || piece.bytes !== 200) throw new Error(`a range request gave ${JSON.stringify(piece)}`);
    return { src: video.src, size: video.size, playedSeconds: Number(played.toFixed(2)), piece };
  });

  if (full) await step("the bridge is restarted when it dies, and the game reconnects", async () => {
    const before = { pid: supervisor.pid, url: supervisor.url, ...seen };
    const restarted = new Promise((resolve) => supervisor.once("restarted", resolve));
    process.kill(before.pid, "SIGKILL");
    const after = await Promise.race([restarted, sleep(15_000).then(() => null)]);
    if (!after) throw new Error("the bridge was not started again within 15 s");
    if (after.pid === before.pid) throw new Error("the same process is still there");
    await until(
      "the game did not reconnect to the new bridge",
      () => seen.handshakes > before.handshakes && seen.welcomes > before.welcomes,
      15_000,
    );
    await until('the game still shows "Bridge offline"', connected, 10_000);
    return { killed: before.pid, now: after.pid, samePort: after.url === before.url };
  });

  if (full && !quick) await step("the world loads and is drawn with WebGL2", async () => {
    // One pixel per point: the test is whether the world draws, not how sharp it is.
    const gl = await openWorld("world&s=300&az=205&still&dpr=1");
    return { ...gl, ...(await picture("world")) };
  });

  if (full && !quick) await step("a ride starts, connected to the simulated trainer", async () => {
    const before = seen.welcomes;
    const gl = await openWorld("ride&route=loop");
    await until("the ride never connected to the bridge", () => seen.welcomes > before, 15_000);
    await until('the ride shows "Bridge offline"', connected, 10_000);
    return { ...gl, ...(await picture("ride")) };
  });

  await step("the updater is in the app, and off in a build that is not signed for release", async () => {
    const { default: electronUpdater } = await import("electron-updater");
    if (typeof electronUpdater.autoUpdater?.checkForUpdates !== "function") throw new Error("electron-updater did not load");
    const { whyOff } = await import("./updater.js");
    const reason = await whyOff();
    // A test build is never a release; if this one thinks it may update itself, the gate is broken.
    if (reason === null && !process.env.RIVID_SMOKE_SIGNED_BUILD) throw new Error("this build would update itself");
    return { updates: reason === null ? "on" : `off: ${reason}` };
  });

  await step("nothing was refused by the security policy, blocked or failed to load", async () => {
    const problems = [...policyViolations, ...blocked.map((url) => `blocked: ${url}`), ...failedLoads];
    if (problems.length > 0) throw new Error(problems.join("\n"));
    return { consoleErrors: consoleErrors.length };
  });

  const result = {
    ok: steps.every((entry) => entry.ok),
    steps,
    consoleErrors,
    bridge: { pid: supervisor.pid, url: supervisor.url },
    app: {
      version: app.getVersion(),
      packaged: app.isPackaged,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      platform: `${process.platform} ${process.arch}`,
      pid: process.pid,
    },
  };
  writeResult(resultPath, result);
  log.info(`smoke test ${result.ok ? "passed" : "FAILED"}`);
  // Leave the ordinary way, so the test also covers the bridge being stopped on quit.
  if (!hold) app.quit();
}
