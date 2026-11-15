// Where the bridge program and the built game are, in the packaged app and in a checkout.

import { app } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { developerOverride } from "./overrides.js";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The names electron-builder uses for folders, so staged files and packaged files line up. */
export function osName(platform = process.platform) {
  return platform === "darwin" ? "mac" : platform === "win32" ? "win" : "linux";
}

export function bridgeFileName(platform = process.platform) {
  return platform === "win32" ? "bridge.exe" : "bridge";
}

/** The bridge program: inside the app's resources when packaged, staged by scripts/prepare.mjs otherwise. */
export function bridgeBinary() {
  const override = developerOverride("RIVID_BRIDGE_BIN", { packaged: app.isPackaged });
  if (override) return path.resolve(override);
  const folder = app.isPackaged
    ? path.join(process.resourcesPath, "bridge")
    : path.join(desktopDir, "stage", "bridge", `${osName()}-${process.arch}`);
  return path.join(folder, bridgeFileName());
}

/** The built game: inside the app's resources when packaged, client/dist otherwise. */
export function clientDir() {
  const override = developerOverride("RIVID_CLIENT_DIR", { packaged: app.isPackaged });
  if (override) return path.resolve(override);
  return app.isPackaged ? path.join(process.resourcesPath, "client") : path.resolve(desktopDir, "..", "client", "dist");
}
