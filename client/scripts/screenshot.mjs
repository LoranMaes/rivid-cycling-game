// Captures the world from fixed viewpoints with headless Chrome, on this machine's GPU.
//
//   pnpm --filter client shots                 all named viewpoints into docs/look/
//   node scripts/screenshot.mjs out.png "route=climb&s=200&yaw=-70"     one custom view
//
// The dev server must be running (pnpm dev or pnpm dev:sim).

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE = process.env.WORLD_URL ?? "http://localhost:5173/";
const PORT = 9333;
const WIDTH = Number(process.env.SHOT_WIDTH ?? 1920);
const HEIGHT = Number(process.env.SHOT_HEIGHT ?? 1080);

/** Viewpoints for the look review: name -> viewer parameters. */
export const VIEWPOINTS = {
  "01-coastal-loop": "route=loop&s=600&pitch=-3&time=16.6",
  "02-junction": "route=loop&s=6660&pitch=-5&time=16.6",
  "03-climbing-at-midday": "route=climb&s=3033&pitch=-3&time=12.5",
  "04-hairpin": "route=climb&s=4068&pitch=-5&time=16.6",
  "05-out-to-sea": "route=climb&s=6033&az=215&pitch=-8&time=16.6",
  "06-crater-rim-in-the-morning": "route=climb&s=8473&pitch=-2&time=8",
  "07-sunset-on-the-coast": "route=loop&s=600&az=262&pitch=2&time=sunset&day=81",
  // Night and weather. "time" is solar time: the sun sets at 18 on day 81.
  "08-dusk-with-cloud": "route=loop&s=600&az=262&pitch=6&time=18.05&cloud=0.6",
  "09-earth-shadow-at-dusk": "route=loop&s=600&pitch=-3&time=18.25",
  "10-night-under-a-full-moon": "route=climb&s=4068&pitch=-5&time=22.5&moon=full",
  "11-moon-over-the-sea": "route=climb&s=6033&az=215&pitch=-4&time=22.5&moon=full&moonaz=215&moonel=22",
  "12-night-without-a-moon": "route=loop&s=600&pitch=-3&time=22.5&moon=new",
  "13-scattered-cloud": "route=climb&s=6033&az=215&pitch=-8&time=13&weather=cloudy",
  "14-overcast-noon": "route=loop&s=600&pitch=4&time=12.5&weather=overcast",
  "15-rain-by-day": "route=loop&s=600&pitch=-3&time=14&weather=rain&speed=25",
  "16-rain-at-night": "route=climb&s=3033&pitch=-3&time=22.5&weather=rain&moon=none&speed=18",
};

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

/** A minimal Chrome DevTools Protocol client. */
function client(url) {
  const socket = new WebSocket(url);
  const waiting = new Map();
  const problems = [];
  let nextId = 1;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && waiting.has(message.id)) {
      const { done, fail } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) fail(new Error(message.error.message));
      else done(message.result);
    } else if (message.method === "Runtime.exceptionThrown") {
      problems.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    } else if (message.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(message.params.type)) {
      problems.push(message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" "));
    }
  };
  const opened = new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = () => fail(new Error("cannot reach Chrome"));
  });
  return {
    problems,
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

async function capture(shots) {
  const profile = await mkdtemp(join(tmpdir(), "world-shots-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--use-angle=metal",
      "--enable-gpu",
      "--ignore-gpu-blocklist",
      "--hide-scrollbars",
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${profile}`,
      `--window-size=${WIDTH},${HEIGHT}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  try {
    const cdp = client(await connect());
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    for (const [path, query] of shots) {
      cdp.problems.length = 0;
      const url = query.startsWith("http") ? query : `${BASE}?world&still&dpr=${process.env.SHOT_DPR ?? 1}&${query}`;
      await cdp.send("Page.navigate", { url });
      let ready = false;
      for (let waited = 0; waited < 90_000 && !ready; waited += 250) {
        await sleep(250);
        const { result } = await cdp.send("Runtime.evaluate", { expression: "window.worldReady === true" });
        ready = result.value === true;
      }
      await sleep(600); // a few more frames, so mip chains and the bloom have settled
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, Buffer.from(data, "base64"));
      console.log(`${ready ? "captured" : "NOT READY, captured anyway"}: ${path}`);
      const loaded = await cdp.send("Runtime.evaluate", { expression: "window.worldReadyMs" });
      if (process.env.SHOT_TIMING && typeof loaded.result.value === "number") console.log(`  ready after: ${(loaded.result.value / 1000).toFixed(1)} s`);
      const bench = await cdp.send("Runtime.evaluate", { expression: "window.benchMs" });
      if (typeof bench.result.value === "number") console.log(`  frame time: ${bench.result.value.toFixed(2)} ms`);
      for (const problem of new Set(cdp.problems)) console.log(`  page reported: ${String(problem).slice(0, 600)}`);
    }
    cdp.close();
  } finally {
    chrome.kill();
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

const [out, query] = process.argv.slice(2);
if (out) {
  await capture([[resolve(out), query ?? VIEWPOINTS["01-coastal-loop"]]]);
} else {
  const folder = resolve(import.meta.dirname, "../../docs/look");
  await capture(Object.entries(VIEWPOINTS).map(([name, view]) => [join(folder, `${name}.png`), view]));
}
