// Updates from GitHub Releases: look at start and every few hours, download quietly, then offer
// to restart. Nothing here runs in development or in an unsigned build; see update-gate.js.

import { app, dialog } from "electron";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { isDeveloperIdSigned, whyUpdatesAreOff } from "./update-gate.js";

const FIRST_CHECK_MS = 15_000;
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

/** Runs a system tool and gives back everything it printed; an empty string if it could not run. */
function output(command, args, env = {}) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 20_000, windowsHide: true, env: { ...process.env, ...env } }, (_error, stdout, stderr) => {
      resolve(`${stdout ?? ""}\n${stderr ?? ""}`);
    });
  });
}

/** Whether this very app carries a real signature (not the ad-hoc one of a local build). */
async function isSigned() {
  if (process.platform === "darwin") {
    // .../Rivid.app/Contents/MacOS/Rivid
    const bundle = path.resolve(process.execPath, "..", "..", "..");
    return isDeveloperIdSigned(await output("/usr/bin/codesign", ["-dv", "--verbose=2", bundle]));
  }
  if (process.platform === "win32") {
    const status = await output(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", "(Get-AuthenticodeSignature -LiteralPath $env:RIVID_SIGNED_FILE).Status"],
      { RIVID_SIGNED_FILE: process.execPath },
    );
    return status.trim() === "Valid";
  }
  return false;
}

/** Why this build does not update itself, or null if it does. */
export async function whyOff() {
  // electron-builder writes this file next to the app only when a feed was configured.
  const feedConfigured = app.isPackaged && existsSync(path.join(process.resourcesPath, "app-update.yml"));
  const signed = app.isPackaged && feedConfigured ? await isSigned() : false;
  return whyUpdatesAreOff({ packaged: app.isPackaged, feedConfigured, signed, platform: process.platform });
}

/**
 * Starts looking for updates if this build may update itself.
 *
 * @param {{ log: { info: Function, warn: Function }, window: () => import("electron").BrowserWindow | null }} options
 * @returns {Promise<{ enabled: boolean, reason: string | null, checkNow: () => Promise<void> }>}
 *   `checkNow` is for the menu: it looks at once and tells the rider what it found.
 */
export async function startUpdater({ log, window }) {
  const reason = await whyOff();
  if (reason) {
    log.info(`updates are off: ${reason}`);
    return { enabled: false, reason, checkNow: async () => {} };
  }

  const { default: electronUpdater } = await import("electron-updater");
  const { autoUpdater } = electronUpdater;
  autoUpdater.logger = { info: log.info, warn: log.warn, error: log.warn, debug: () => {} };
  autoUpdater.autoDownload = true;
  // If the rider chooses "Later", the update goes in when the app is next quit.
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;

  let offered = null;
  autoUpdater.on("update-downloaded", async (info) => {
    if (offered === info.version) return;
    offered = info.version;
    log.info(`update ${info.version} downloaded`);
    const options = {
      type: "info",
      message: `Rivid ${info.version} is ready`,
      detail: "Restart to update now, or carry on riding: the update is installed the next time you quit.",
      buttons: ["Restart to update", "Later"],
      defaultId: 0,
      cancelId: 1,
    };
    const parent = window();
    const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
    if (response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.on("error", (error) => log.warn("update check failed:", error?.message ?? error));

  const check = () => autoUpdater.checkForUpdates().catch((error) => log.warn("update check failed:", error?.message ?? error));
  setTimeout(check, FIRST_CHECK_MS);
  setInterval(check, CHECK_EVERY_MS);
  log.info(`updates are on, version ${app.getVersion()}`);

  const checkNow = async () => {
    let message;
    let detail = "";
    try {
      const result = await autoUpdater.checkForUpdates();
      if (result?.isUpdateAvailable) {
        message = `Rivid ${result.updateInfo.version} is available`;
        detail = "It is downloading now. You will be asked to restart when it is ready.";
      } else {
        message = "Rivid is up to date";
        detail = `Version ${app.getVersion()} is the newest.`;
      }
    } catch (error) {
      message = "Rivid could not check for updates";
      detail = String(error?.message ?? error);
    }
    const parent = window();
    const options = { type: "info", message, detail, buttons: ["OK"] };
    await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
  };
  return { enabled: true, reason: null, checkNow };
}
