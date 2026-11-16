// Draws the link-preview picture (public/og.jpg, 1200×630) and the home-screen icon
// (public/apple-touch-icon.png, 180×180) with headless Chrome, from the hero render, the logo and
// the headline, in Archivo.
//
//   node scripts/og.mjs

import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = resolve(import.meta.dirname, "..");
const url = (path) => pathToFileURL(resolve(root, path)).href;
const font = url("node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2");
const mark = `<svg viewBox="0 0 100 100"><path d="M30 86 V52 a22 22 0 0 1 22 -22 h6" fill="none" stroke="#f2ecdf" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/><circle cx="80" cy="30" r="9" fill="#e8c547"/></svg>`;

const page = (body, css) => `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Archivo; src: url(${font}) format("woff2"); font-weight: 100 900; font-stretch: 62% 125%; }
* { margin: 0; box-sizing: border-box; }
html, body { width: 100%; height: 100%; overflow: hidden; background: #0e1f2b; color: #f2ecdf; font-family: Archivo; }
${css}</style>${body}`;

const og = page(
  `<img class="bg" src="${url("src/assets/renders/hero.jpg")}">
   <div class="shade"></div>
   <div class="logo">${mark}<span>Rivid</span></div>
   <h1>Riding indoors deserves a world worth looking at.</h1>
   <p>The photorealistic indoor cycling game · Early access open</p>`,
  `.bg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 60%; }
   .shade { position: absolute; inset: 0; background: linear-gradient(180deg, rgb(14 31 43 / 0.05) 30%, rgb(14 31 43 / 0.85) 100%); }
   .logo { position: absolute; left: 64px; top: 56px; display: flex; align-items: center; gap: 14px; font-size: 40px; font-weight: 800; font-variation-settings: "wdth" 125; letter-spacing: -0.04em; }
   .logo svg { width: 58px; height: 58px; }
   h1 { position: absolute; left: 64px; right: 64px; bottom: 112px; font-size: 64px; line-height: 0.98; font-weight: 800; font-variation-settings: "wdth" 125; letter-spacing: -0.04em; text-wrap: balance; }
   p { position: absolute; left: 64px; bottom: 58px; font-size: 26px; font-weight: 500; opacity: 0.85; }`,
);

const icon = page(`<div class="icon">${mark}</div>`, `.icon { width: 100%; height: 100%; display: grid; place-items: center; } .icon svg { width: 72%; height: 72%; }`);

async function shoot(html, out, width, height) {
  const work = await mkdtemp(join(tmpdir(), "og-"));
  try {
    await writeFile(join(work, "page.html"), html);
    execFileSync(CHROME, ["--headless=new", "--hide-scrollbars", "--allow-file-access-from-files", `--window-size=${width},${height}`, "--virtual-time-budget=3000", `--screenshot=${out}`, pathToFileURL(join(work, "page.html")).href], { stdio: "ignore" });
    console.log(`wrote ${out}`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

await shoot(og, resolve(root, "public/og.png"), 1200, 630);
// Messaging apps drop previews above about 300 kB: ship a JPEG.
execFileSync("magick", [resolve(root, "public/og.png"), "-strip", "-quality", "84", "-interlace", "Plane", resolve(root, "public/og.jpg")]);
await rm(resolve(root, "public/og.png"));
await shoot(icon, resolve(root, "public/apple-touch-icon.png"), 180, 180);
