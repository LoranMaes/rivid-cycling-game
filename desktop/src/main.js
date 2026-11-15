// Rivid's desktop app: a window around the game, with the trainer bridge running beside it.
//
// Start-up: pick a free port, start the bridge on it, serve the built game at rivid://app/ and
// open it with ?bridge=ws://127.0.0.1:<port>. The bridge is stopped when the app quits and
// restarted if it dies.

import { app, BrowserWindow, dialog, powerSaveBlocker, protocol, screen } from "electron";
import { existsSync } from "node:fs";
import path from "node:path";
import { BridgeSupervisor } from "./bridge.js";
import { OUTSIDE_ORIGINS } from "./config.js";
import { createLog } from "./log.js";
import { installMenu } from "./menu.js";
import { developerOverride } from "./overrides.js";
import { bridgeBinary, clientDir } from "./paths.js";
import { lockDown } from "./security.js";
import { createStaticHandler, HOST, ORIGIN, SCHEME } from "./static.js";

// Test mode, used by scripts/smoke.mjs: "--smoke-test=<file>" runs the checks in smoke.js against
// a simulated trainer, writes what happened to the file and quits. It keeps its own data folder so
// a test never touches the rider's settings, and so it can run while the real app is open.
const smokeFlag = process.argv.find((argument) => argument.startsWith("--smoke-test="));
const smoke = smokeFlag
  ? {
      resultPath: path.resolve(smokeFlag.slice("--smoke-test=".length)),
      hold: process.argv.includes("--smoke-hold"),
      quick: process.argv.includes("--smoke-quick"),
    }
  : null;
// Development only: show the Vite dev server instead of the built game. See scripts/dev.mjs.
const devServerUrl = app.isPackaged ? null : (process.env.RIVID_DEV_SERVER_URL ?? null);
const pageOrigin = devServerUrl ? new URL(devServerUrl).origin : ORIGIN;

app.setName("Rivid");
if (smoke) app.setPath("userData", path.join(path.dirname(smoke.resultPath), "user-data"));
else if (!app.isPackaged) app.setPath("userData", path.join(app.getPath("appData"), "Rivid Dev"));

// Must happen before the app is ready. "standard" gives the pages a real origin (localStorage,
// relative addresses), "secure" makes them a secure context (needed for the microphone),
// "stream" lets video be read in pieces.
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);
// On a computer with two graphics cards, use the fast one.
app.commandLine.appendSwitch("force_high_performance_gpu");

/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {BridgeSupervisor | null} */
let supervisor = null;
let log = null;

/** The address of a page of the game, with the bridge's address handed to it. */
function pageUrl(query = "") {
  const url = new URL(devServerUrl ?? `${SCHEME}://${HOST}/`);
  for (const [name, value] of new URLSearchParams(query)) url.searchParams.set(name, value);
  if (supervisor?.url) url.searchParams.set("bridge", supervisor.url);
  return url.toString();
}

/** Starts the bridge, asking the rider what to do each time it fails. False if they chose to quit. */
async function startBridge(firstFailure = null) {
  let failure = firstFailure;
  for (;;) {
    if (!failure) {
      try {
        const { url, pid } = await supervisor.start();
        log.info(`bridge running at ${url}, pid ${pid}`);
        return true;
      } catch (error) {
        failure = error;
      }
    }
    log.error("the bridge did not start:", failure.message, failure.output ? `\n${failure.output}` : "");
    if (smoke) throw failure;
    const { response } = await dialog.showMessageBox({
      type: "error",
      title: "Rivid",
      message: "Rivid could not start its link to your trainer",
      detail: [
        failure.message,
        "Without it Rivid cannot see your trainer or sensors, so there is nothing to ride with.",
        `Details are in ${log.file}`,
      ].join("\n\n"),
      buttons: ["Try Again", "Quit"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 1) return false;
    failure = null;
  }
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workAreaSize;
  const window = new BrowserWindow({
    // A test gets a small window: less for the graphics card to hold, on a computer that is busy.
    width: Math.min(smoke ? 1024 : 1440, area.width),
    height: Math.min(smoke ? 640 : 900, area.height),
    minWidth: 800,
    minHeight: 540,
    show: false,
    title: "Rivid",
    backgroundColor: "#0e1f2b",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      navigateOnDragDrop: false,
      // The spell checker would download dictionaries; the game has nothing to spell.
      spellcheck: false,
      // A ride goes on when another window covers this one.
      backgroundThrottling: false,
    },
  });
  // A test window must not take the keyboard from whoever is at the computer.
  window.once("ready-to-show", () => (smoke ? window.showInactive() : window.show()));

  // The screen must not go to sleep half-way up a climb: nobody touches the keyboard on a trainer.
  let awake = null;
  const keepAwake = (on) => {
    if (on && awake === null) awake = powerSaveBlocker.start("prevent-display-sleep");
    if (!on && awake !== null) {
      powerSaveBlocker.stop(awake);
      awake = null;
    }
  };
  window.on("show", () => keepAwake(true));
  window.on("restore", () => keepAwake(true));
  window.on("minimize", () => keepAwake(false));
  window.on("hide", () => keepAwake(false));
  window.on("closed", () => {
    keepAwake(false);
    if (mainWindow === window) mainWindow = null;
  });

  let lastCrash = 0;
  window.webContents.on("render-process-gone", (_event, details) => {
    log.error(`the page stopped (${details.reason}, code ${details.exitCode})`);
    if (smoke || details.reason === "clean-exit") return;
    // Once is bad luck; twice in a row would only loop.
    if (Date.now() - lastCrash > 30_000) window.loadURL(pageUrl()).catch(() => {});
    lastCrash = Date.now();
  });
  window.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (isMainFrame) log.error(`could not load ${url}: ${description} (${code})`);
  });
  return window;
}

async function main() {
  const logDir = smoke ? path.join(path.dirname(smoke.resultPath), "logs") : app.getPath("logs");
  log = createLog(logDir, { echo: !app.isPackaged && !smoke });
  log.info(`Rivid ${app.getVersion()} starting (Electron ${process.versions.electron}, ${process.platform} ${process.arch})`);

  const root = clientDir();
  if (!devServerUrl && !existsSync(path.join(root, "index.html"))) {
    const detail = app.isPackaged
      ? "Part of the app is missing. Download Rivid again and replace this copy."
      : `There is no built game in ${root}. Run "pnpm --filter client exec vite build" first.`;
    log.error(`no game files in ${root}`);
    if (smoke) throw new Error(detail);
    dialog.showErrorBox("Rivid cannot start", detail);
    return app.quit();
  }

  // Simulated devices and no Bluetooth for a test; RIVID_BRIDGE_ARGS for trying things out in a
  // checkout, for example RIVID_BRIDGE_ARGS="--sim --no-ble". The packaged app ignores it.
  let onBridgeLine = null;
  const extraArgs = smoke ? ["--sim", "--no-ble"] : (developerOverride("RIVID_BRIDGE_ARGS", { packaged: app.isPackaged }) ?? "").split(/\s+/).filter(Boolean);
  supervisor = new BridgeSupervisor({
    binary: bridgeBinary(),
    origin: pageOrigin,
    configPath: path.join(app.getPath("userData"), "bridge.toml"),
    extraArgs,
    // A test wants to see the bridge's side of every connection.
    env: smoke ? { RUST_LOG: "info,bridge=debug" } : {},
    log: (line) => {
      log.info("[bridge]", line);
      onBridgeLine?.(line);
    },
  });
  supervisor.on("restarted", ({ url, pid, moved }) => {
    log.warn(`the bridge had stopped and was started again at ${url}, pid ${pid}`);
    // On the same port the page reconnects by itself. On a new one it has to be told.
    if (moved) mainWindow?.loadURL(pageUrl()).catch(() => {});
  });
  supervisor.on("down", async (error) => {
    if (!(await startBridge(error))) return app.quit();
    // The rider has been through a dialog and the port may be a new one: start the page afresh.
    mainWindow?.loadURL(pageUrl()).catch(() => {});
  });

  const blocked = [];
  lockDown({
    pageOrigin,
    bridgeUrl: () => supervisor.url,
    // The dev server also pushes changed code over a WebSocket of its own.
    extraOrigins: devServerUrl ? [pageOrigin.replace(/^http/, "ws")] : [],
    relayOrigins: OUTSIDE_ORIGINS,
    onBlocked: (url) => blocked.push(url),
    log,
  });
  protocol.handle(SCHEME, createStaticHandler({ root, bridgeUrl: () => supervisor.url ?? "ws://127.0.0.1:0", relayOrigins: OUTSIDE_ORIGINS }));
  installMenu({ logDir, checkForUpdates: null, development: !app.isPackaged });

  if (!(await startBridge())) return app.quit();

  mainWindow = createWindow();
  if (smoke) {
    const { runSmoke, writeSmokeFailure } = await import("./smoke.js");
    try {
      const watchBridge = (listener) => (onBridgeLine = listener);
      await runSmoke({ window: mainWindow, supervisor, pageUrl, blocked, watchBridge, log, ...smoke });
    } catch (error) {
      log.error("the smoke test itself broke:", error);
      writeSmokeFailure(smoke.resultPath, error);
      app.exit(1);
    }
    return;
  }
  await mainWindow.loadURL(pageUrl()).catch((error) => log.error("could not open the game:", error));

  const { startUpdater } = await import("./updater.js");
  const updater = await startUpdater({ log, window: () => mainWindow });
  if (updater.enabled) installMenu({ logDir, checkForUpdates: updater.checkNow, development: false });
}

// For the log: a graphics or network process of Chromium's that dies explains a lot afterwards.
app.on("child-process-gone", (_event, details) => {
  log?.error(`the ${details.type} process stopped (${details.reason}, code ${details.exitCode})`);
});

// The bridge goes when the app goes. Signalling it does not wait for anything, so quitting cannot
// hang here; and should the app be killed outright, the bridge sees its input close and stops.
app.on("will-quit", () => supervisor?.stop());
process.on("exit", () => supervisor?.stop());
// One window, and the bridge holds the trainer: when the window is closed the app is done,
// on macOS too, so that other apps can reach the trainer again.
app.on("window-all-closed", () => app.quit());

// A second copy would fight the first for the trainer. Bring the first to the front instead.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app
    .whenReady()
    .then(main)
    .catch(async (error) => {
      log?.error("start-up failed:", error);
      if (smoke) {
        const { writeSmokeFailure } = await import("./smoke.js");
        writeSmokeFailure(smoke.resultPath, error);
        return app.exit(1);
      }
      dialog.showErrorBox("Rivid cannot start", String(error?.message ?? error));
      app.exit(1);
    });
}
