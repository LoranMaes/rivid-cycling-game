// Draws the app's icons from the mark in client/public/favicon.svg.
// Run with "pnpm --filter rivid-desktop icons" (it needs Electron to draw the SVG). The results are
// kept in the repository, so this only has to be run again when the mark changes.
//
//   build/icon.png   1024 px, the mark edge to edge (Linux, and anything else that wants a picture)
//   build/icon.ico   Windows, 16 to 256 px
//   build/icon.icns  macOS, made with iconutil, so only on a Mac

import { app, BrowserWindow } from "electron";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const svg = readFileSync(path.resolve(desktopDir, "..", "client", "public", "favicon.svg"));
const outDir = path.join(desktopDir, "build");

let page = null;

/**
 * The mark as a PNG of `size` pixels, drawn `scale` of the width in the middle of a clear square.
 * Each size is drawn from the SVG itself on a canvas in a hidden page, so small icons stay sharp
 * and the corners stay clear.
 */
async function draw(size, scale = 1) {
  if (!page) {
    page = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    await page.loadURL("about:blank");
  }
  const dataUrl = await page.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const mark = new Image();
    mark.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = ${size};
      const inner = ${size} * ${scale};
      const context = canvas.getContext("2d");
      context.imageSmoothingQuality = "high";
      context.drawImage(mark, (${size} - inner) / 2, (${size} - inner) / 2, inner, inner);
      resolve(canvas.toDataURL("image/png"));
    };
    mark.onerror = () => reject(new Error("the SVG could not be drawn"));
    mark.src = "data:image/svg+xml;base64,${svg.toString("base64")}";
  })`);
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
}

/** An .ico file is a small table of contents followed by the pictures, which may be PNGs. */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, index) => {
    const entry = 6 + 16 * index;
    header.writeUInt8(size === 256 ? 0 : size, entry);
    header.writeUInt8(size === 256 ? 0 : size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map(({ data }) => data)]);
}

// Electron is only ready once this file has finished loading, so the work waits for that
// rather than using "await" out here, which would wait for ever.
app
  .whenReady()
  .then(async () => {
    mkdirSync(outDir, { recursive: true });

    // Windows and Linux: the rounded square fills the picture.
    writeFileSync(path.join(outDir, "icon.png"), await draw(1024));
    const icoSizes = [16, 24, 32, 48, 64, 128, 256];
    writeFileSync(path.join(outDir, "icon.ico"), ico(await Promise.all(icoSizes.map(async (size) => ({ size, data: await draw(size) })))));

    // macOS: icons sit inside a margin, 824 of 1024 pixels, like every other app in the Dock.
    if (process.platform === "darwin") {
      const iconset = path.join(mkdtempSync(path.join(os.tmpdir(), "rivid-icon-")), "icon.iconset");
      mkdirSync(iconset);
      for (const size of [16, 32, 128, 256, 512]) {
        writeFileSync(path.join(iconset, `icon_${size}x${size}.png`), await draw(size, 824 / 1024));
        writeFileSync(path.join(iconset, `icon_${size}x${size}@2x.png`), await draw(size * 2, 824 / 1024));
      }
      execFileSync("iconutil", ["-c", "icns", "-o", path.join(outDir, "icon.icns"), iconset]);
      rmSync(path.dirname(iconset), { recursive: true, force: true });
    } else {
      console.log("icon.icns was left alone: it can only be made on a Mac.");
    }
    console.log(`Icons written to ${outDir}`);
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
