// Records a demo of the whole thing as a video: starting up, choosing a route, connecting devices,
// riding, the map's two views, turning off at the junction, the pause menu, and the end of the ride.
//
//   pnpm --filter client demo
//
// Needs the dev server and a bridge started with `--no-ble` and without `--sim`. The screen is
// recorded as it is drawn, in real time. Output: docs/demo/demo.mp4.

import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { launch, sleep } from "./chrome.mjs";

const BASE = process.env.WORLD_URL ?? "http://localhost:5173/";
// DEMO_OUT sends the video somewhere else, for a trial run that leaves the documents alone.
const OUT = process.env.DEMO_OUT ?? resolve(import.meta.dirname, "../../docs/demo");
/** How long the last screen, the end of the ride, stays up. */
const END_HOLD_S = 7;
const WIDTH = 1512;
const HEIGHT = 982;

const frames = await mkdtemp(join(tmpdir(), "demo-"));
const chrome = await launch({ port: 9337, width: WIDTH, height: HEIGHT });
/** Every frame kept: its file and when it was shown, in seconds. */
const kept = [];
let recording = false;
let offset = 0; // time cut out while not recording
let pausedAt = null;
chrome.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
  void chrome.send("Page.screencastFrameAck", { sessionId });
  if (!recording) return;
  const file = join(frames, `f${String(kept.length).padStart(6, "0")}.jpg`);
  kept.push({ file, at: metadata.timestamp - offset });
  void writeFile(file, Buffer.from(data, "base64"));
});
const record = async (on) => {
  if (on === recording) return;
  if (on) {
    if (pausedAt !== null) offset += Date.now() / 1000 - pausedAt;
    recording = true;
  } else {
    recording = false;
    pausedAt = Date.now() / 1000;
  }
};

const button = (label) => `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
const choice = (name) => `[...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent.includes(${JSON.stringify(name)}))`;
const key = (code) => `window.dispatchEvent(new KeyboardEvent("keydown", { code: ${JSON.stringify(code)} }))`;
const click = (expression) => chrome.run(`${expression}.click()`);
/** Sets the simulated rider's power through the developer overlay, off camera. */
const pedal = async (watts) => {
  await chrome.run(key("Backquote"));
  await chrome.until(`!!document.querySelector('input[aria-label="Simulator power"]')`, 5000);
  await chrome.run(`(() => { const s = document.querySelector('input[aria-label="Simulator power"]'); s.value = ${watts}; s.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await sleep(300);
  await chrome.run(key("Backquote"));
};

/** Fixes the time of day and the weather for what follows, so the demo does not depend on the hour it is recorded at. */
const setting = (page, settings) =>
  page.run(`localStorage.setItem("rider.settings.v1", ${JSON.stringify(JSON.stringify(settings))})`);
// A second rider, for the stretch where the demo shows riding together: a relay, and another
// browser riding in the same room a little way up the road.
const RELAY_PORT = 8791;
const ROOM = "DEMO42";
const together = `&room=${ROOM}&relay=ws://127.0.0.1:${RELAY_PORT}`;
const relay = spawn(resolve(import.meta.dirname, "../../target/debug/relay"), ["--port", String(RELAY_PORT)], { stdio: "ignore" });
const companion = await launch({ port: 9338, width: 960, height: 600 });

try {
  await chrome.send("Page.startScreencast", { format: "jpeg", quality: 82, everyNthFrame: 1 });
  await chrome.send("Page.navigate", { url: BASE });
  await chrome.until(`document.readyState === "complete"`);
  await setting(chrome, { timeOfDay: "sunset", weather: "cloudy" });

  // 1. Starting up.
  await chrome.send("Page.navigate", { url: BASE });
  await chrome.until(`!!${button("Start riding")}`);
  // Start from a clean slate: no simulator left on by an earlier run.
  await click(button("Set up devices"));
  await chrome.until(`!!document.querySelector('input[aria-label="Simulator mode"]')`);
  await chrome.run(`(() => { const s = document.querySelector('input[aria-label="Simulator mode"]'); if (s.checked) s.click(); })()`);
  await sleep(800);
  await chrome.send("Page.navigate", { url: BASE });
  await chrome.until(`!!${button("Start riding")}`);
  await sleep(1500);
  await record(true);
  await sleep(4500);

  // 2. Choosing a route: a look at the climb, then the loop.
  await click(choice("Volcano climb"));
  await sleep(3800);
  await click(choice("Coastal loop"));
  await sleep(3200);

  // 3. Connecting devices. Simulator mode stands in for the trainer and the strap.
  await click(button("Set up devices"));
  await sleep(1800);
  await chrome.run(`(() => { const s = document.querySelector('input[aria-label="Simulator mode"]'); if (!s.checked) s.click(); })()`);
  await chrome.until(`document.querySelectorAll(".device-connected").length >= 2`);
  await sleep(2600);
  await record(false);
  await pedal(215);
  await record(true);

  // 4. The display settings, in passing.
  await click(button("Display"));
  await sleep(3000);
  await click(button("Back"));
  await sleep(2200);

  // 5. Riding the loop from its start.
  await click(button("Start riding"));
  await chrome.until("window.worldReady === true");
  await sleep(8000);
  // The map: out to the whole route with M, and back to the road ahead.
  await chrome.run(key("KeyM"));
  await sleep(4000);
  await chrome.run(key("KeyM"));
  await sleep(4000);

  // 6. Further round, riding together: another rider is on the road ahead. At the junction this
  // rider chooses the climb and the other carries on round the loop.
  await record(false);
  await companion.send("Page.navigate", { url: `${BASE}?ride&route=loop&s=6515${together}` });
  await chrome.send("Page.navigate", { url: `${BASE}?ride&route=loop&s=6470${together}` });
  await companion.until("window.worldReady === true");
  await chrome.until("window.worldReady === true");
  await sleep(1500);
  await record(true);
  await chrome.until(`!!document.querySelector(".hud-junction")`, 60_000);
  await sleep(5000);
  await chrome.run(key("ArrowRight"));
  await chrome.until(`document.querySelector('[data-testid="hud-route"]')?.textContent === "Volcano climb"`, 90_000);
  await sleep(9000);

  // 6b. The same climb at night: the island keeps real time, and after dark there is the Moon and the lamp.
  await record(false);
  await setting(chrome, { timeOfDay: "night", weather: "clear" });
  await chrome.send("Page.navigate", { url: `${BASE}?ride&route=climb&s=4000` });
  await chrome.until("window.worldReady === true");
  await sleep(2500);
  await record(true);
  await sleep(9000);

  // 7. Escape pauses the ride: what it has come to so far, and the ways on.
  await chrome.run(key("Escape"));
  await chrome.until(`!!document.querySelector('[role="dialog"]')`, 5000);
  await sleep(3500);

  // 8. Saving and finishing: the end of the ride.
  await click(button("Save and finish"));
  await chrome.until(`!!document.querySelector(".share-picture")`, 20_000);
  await sleep(800);
  await record(false);
  // The recording does not always send the last change of a screen that then stands still, so the
  // final screen is taken as a picture and held.
  const { data } = await chrome.send("Page.captureScreenshot", { format: "jpeg", quality: 90 });
  const last = join(frames, "last.jpg");
  await writeFile(last, Buffer.from(data, "base64"));
  kept.push({ file: last, at: kept.at(-1).at + 0.3 });
  await chrome.send("Page.stopScreencast");
  await sleep(500);

  // Each frame is held until the next one was shown.
  // A still screen sends no new frames, so the last one is held for as long as the script waited on it.
  const list = kept.map(({ file, at }, i) => `file '${file}'\nduration ${Math.max((kept[i + 1]?.at ?? at + END_HOLD_S) - at, 0.001).toFixed(4)}`).join("\n");
  const listFile = join(frames, "frames.txt");
  await writeFile(listFile, `${list}\nfile '${kept.at(-1).file}'\n`);
  await mkdir(OUT, { recursive: true });
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listFile, "-vf", "fps=30,format=yuv420p",
    "-c:v", "libx264", "-preset", "slow", "-crf", "28", "-movflags", "+faststart", "-an", join(OUT, "demo.mp4")]);
  const seconds = kept.at(-1).at - kept[0].at + END_HOLD_S;
  console.log(`wrote ${join(OUT, "demo.mp4")}: ${seconds.toFixed(0)} s from ${kept.length} frames (${(kept.length / seconds).toFixed(0)} a second)`);
} finally {
  await companion.close();
  relay.kill();
  await chrome.close();
  await rm(frames, { recursive: true, force: true }).catch(() => {});
}
