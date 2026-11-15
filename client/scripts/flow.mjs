// Captures the whole flow, from start-up to riding, into docs/flow/.
//
//   pnpm flow
//
// Needs the dev server and a bridge started WITHOUT simulator mode, so the first screen is the
// real starting point:  cargo run -p bridge -- --no-ble   and   pnpm --filter client dev

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE = process.env.WORLD_URL ?? "http://localhost:5173/";
const PORT = 9334;
const WIDTH = 1512;
const HEIGHT = 982;
// FLOW_OUT sends the pictures somewhere else, for a trial run that leaves the documents alone.
const OUT = process.env.FLOW_OUT ?? resolve(import.meta.dirname, "../../docs/flow");

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function connect() {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = pages.find((entry) => entry.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // Chrome is still starting.
    }
    await sleep(200);
  }
  throw new Error("Chrome did not start");
}

function client(url) {
  const socket = new WebSocket(url);
  const waiting = new Map();
  let nextId = 1;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const entry = waiting.get(message.id);
    if (!entry) return;
    waiting.delete(message.id);
    if (message.error) entry.fail(new Error(message.error.message));
    else entry.done(message.result);
  };
  const opened = new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = () => fail(new Error("cannot reach Chrome"));
  });
  return {
    async send(method, params = {}) {
      await opened;
      const id = nextId++;
      return new Promise((done, fail) => {
        waiting.set(id, { done, fail });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close: () => socket.close(),
  };
}

const profile = await mkdtemp(join(tmpdir(), "flow-shots-"));
const chrome = spawn(
  CHROME,
  ["--headless=new", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, `--window-size=${WIDTH},${HEIGHT}`, "about:blank"],
  { stdio: "ignore" },
);

try {
  const cdp = client(await connect());
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  await mkdir(OUT, { recursive: true });

  const run = async (expression) => (await cdp.send("Runtime.evaluate", { expression, awaitPromise: true })).result.value;
  const until = async (expression, timeoutMs = 90_000) => {
    for (let waited = 0; waited < timeoutMs; waited += 200) {
      if (await run(expression)) return;
      await sleep(200);
    }
    throw new Error(`timed out waiting for: ${expression}`);
  };
  const shot = async (name) => {
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    await writeFile(join(OUT, `${name}.png`), Buffer.from(data, "base64"));
    console.log(`captured ${name}`);
  };
  const open = (query = "") => cdp.send("Page.navigate", { url: `${BASE}${query}` });
  const button = (label) => `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
  const key = (code) => `window.dispatchEvent(new KeyboardEvent("keydown", { code: ${JSON.stringify(code)} }))`;
  const slide = (label, value) =>
    `(() => { const s = document.querySelector('input[aria-label=${JSON.stringify(label)}]'); s.value = ${value}; s.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`;
  const routeChoice = (name) => `[...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent.includes(${JSON.stringify(name)}))`;
  /** Opens the ride at a point on a route and lets it run for a while. */
  const ride = async (route, startM, seconds) => {
    await open(`?ride&route=${route}&s=${startM}`);
    await until("window.worldReady === true");
    await sleep(seconds * 1000);
  };

  // Start from a clean slate: no simulator left on by an earlier run.
  await open();
  await until(`!!${button("Start riding")}`);
  await run(`${button("Set up devices")}.click()`);
  await until(`!!document.querySelector('input[aria-label="Simulator mode"]')`);
  await run(`(() => { const s = document.querySelector('input[aria-label="Simulator mode"]'); if (s.checked) s.click(); })()`);
  await sleep(800);

  // A fixed afternoon with some cloud, so the pictures do not depend on the hour they are taken at.
  await run(`localStorage.setItem("rider.settings.v1", JSON.stringify({ timeOfDay: "afternoon", weather: "cloudy" }))`);

  // 1. Starting up: the start screen, nothing connected yet.
  await open();
  await until(`!!${button("Start riding")}`);
  await sleep(1200);
  await shot("01-start");

  // 2. Setting up devices. Simulator mode stands in for the trainer and the strap.
  await run(`${button("Set up devices")}.click()`);
  await until(`!!${button("Scan for devices")}`);
  await shot("02-devices-empty");
  // Works whether or not an earlier run left the bridge in simulator mode.
  await run(`(() => { const s = document.querySelector('input[aria-label="Simulator mode"]'); if (!s.checked) s.click(); })()`);
  await until(`document.querySelectorAll(".device-connected").length >= 2`);
  await sleep(1500);
  await shot("03-devices-connected");

  // 3. The developer overlay: raw values, trainer control, physics check.
  await run(key("Backquote"));
  await run(slide("Simulator power", 210));
  await sleep(2500);
  await shot("04-developer-overlay");
  await run(key("Backquote"));

  // 4. Back on the start screen, now with the devices ready.
  await run(`${button("Back")}.click()`);
  await until(`!!${button("Start riding")}`);
  await sleep(500);
  await shot("05-ready-to-ride");

  // The rider's own numbers.
  await run(`${button("Set up your profile")}.click()`);
  await sleep(400);
  await shot("05a-profile");
  // How the ride looks: picture quality and the time of day on the island.
  await run(`${button("Display")}.click()`);
  await sleep(500);
  await shot("05c-display");
  await run(`${button("Back")}.click()`);
  await until(`!!${button("Start riding")}`);

  // Choosing the route: the loop by the sea is first; pick the climb.
  await run(`${routeChoice("Volcano climb")}.click()`);
  await sleep(400);
  await shot("05b-route-chosen");

  // 5. Starting the ride: the world loads.
  await run(`${button("Start riding")}.click()`);
  await sleep(250);
  await shot("06-loading");
  await until("window.worldReady === true");
  await sleep(7000);
  await shot("07-riding-the-first-metres");

  // 6. Around the island.
  await ride("loop", 600, 12);
  await shot("08-coastal-loop");
  // The map opens on the road ahead, turned to the way the rider is going. M, or the button on
  // the map, moves out to the whole route with north up.
  await run(key("KeyM"));
  await sleep(1400);
  await shot("08a-whole-route-map");
  // Coming up to the junction, the rider is asked which way; here they choose the climb.
  await ride("loop", 6540, 6);
  await run(key("ArrowRight"));
  await sleep(1500);
  await shot("08b-junction");
  await ride("climb", 4053, 7);
  await shot("09-hairpin");
  await ride("climb", 5993, 12);
  await shot("10-high-on-the-climb");
  // Starting near the top: the rider reaches the crater rim, turns round and starts down.
  await ride("climb", 8413, 26);
  await shot("11-crater-rim");

  // 7. Escape pauses the ride and opens the menu over it: the ride so far, and the ways on.
  await run(key("Escape"));
  await until(`!!document.querySelector('[role="dialog"]')`, 5000);
  await sleep(1000);
  await shot("11b-paused");

  // 8. Saving and finishing: the ride's totals, and the file for Garmin Connect or Strava.
  await run(`${button("Save and finish")}.click()`);
  await until(`!!document.querySelector(".share-picture")`, 20_000);
  await sleep(600);
  await shot("12-ride-complete");

  cdp.close();
} finally {
  chrome.kill();
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
