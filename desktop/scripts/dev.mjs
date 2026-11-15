#!/usr/bin/env node
// "pnpm desktop:dev": the app around the Vite dev server, so changes to the game show at once.
// Builds a debug bridge, starts the dev server unless one is already running, then starts Electron.
// Set RIVID_BRIDGE_ARGS="--sim --no-ble" to ride without a trainer.

import electron from "electron";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(desktopDir, "..");
const devServerUrl = "http://localhost:5173";

const prepared = spawnSync(process.execPath, [path.join(desktopDir, "scripts", "prepare.mjs"), "--skip-client"], { stdio: "inherit" });
if (prepared.status !== 0) process.exit(prepared.status ?? 1);

const answers = () =>
  fetch(devServerUrl).then(
    () => true,
    () => false,
  );

let vite = null;
if (!(await answers())) {
  vite = spawn("pnpm", ["--filter", "client", "dev"], { cwd: repoDir, stdio: "inherit", shell: process.platform === "win32" });
  const deadline = Date.now() + 60_000;
  while (!(await answers())) {
    if (vite.exitCode !== null || Date.now() > deadline) {
      console.error("The dev server did not start.");
      vite.kill();
      process.exit(1);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const app = spawn(electron, [desktopDir], { stdio: "inherit", env: { ...process.env, RIVID_DEV_SERVER_URL: devServerUrl } });
const stop = () => {
  vite?.kill();
  app.kill();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
app.on("exit", (code) => {
  vite?.kill();
  process.exit(code ?? 0);
});
