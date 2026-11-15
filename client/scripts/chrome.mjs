// Starts headless Chrome on this machine's GPU and talks to it over the DevTools protocol.
// Shared by the scripts that record footage and the demo video.

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * @returns {Promise<{send: (method: string, params?: object) => Promise<any>, on: (method: string, handler: (params: any) => void) => void, run: (expression: string) => Promise<any>, until: (expression: string, timeoutMs?: number) => Promise<void>, close: () => Promise<void>}>}
 */
export async function launch({ port, width, height }) {
  const profile = await mkdtemp(join(tmpdir(), "chrome-capture-"));
  const chrome = spawn(
    CHROME,
    ["--headless=new", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--hide-scrollbars", "--autoplay-policy=no-user-gesture-required",
      `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`, "about:blank"],
    { stdio: "ignore" },
  );
  let url = null;
  for (let attempt = 0; attempt < 50 && !url; attempt++) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      url = pages.find((entry) => entry.type === "page")?.webSocketDebuggerUrl ?? null;
    } catch {
      // Chrome is still starting.
    }
    if (!url) await sleep(200);
  }
  if (!url) {
    chrome.kill();
    throw new Error("Chrome did not start");
  }

  const socket = new WebSocket(url);
  const waiting = new Map();
  const handlers = new Map();
  let nextId = 1;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && waiting.has(message.id)) {
      const { done, fail } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) fail(new Error(message.error.message));
      else done(message.result);
    } else if (message.method) {
      handlers.get(message.method)?.(message.params);
    }
  };
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = () => fail(new Error("cannot reach Chrome"));
  });
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      const id = nextId++;
      waiting.set(id, { done, fail });
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  const run = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true })).result.value;
  return {
    send,
    on: (method, handler) => handlers.set(method, handler),
    run,
    async until(expression, timeoutMs = 90_000) {
      for (let waited = 0; waited < timeoutMs; waited += 200) {
        if (await run(expression)) return;
        await sleep(200);
      }
      throw new Error(`timed out waiting for: ${expression}`);
    },
    async close() {
      socket.close();
      chrome.kill();
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}
