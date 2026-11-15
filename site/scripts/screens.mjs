// Full-page screenshots of the built site at a phone, a tablet, a laptop and a wide screen, for
// design review.  node scripts/screens.mjs <out-dir> [url]   (serve the site first: pnpm preview)

import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";

const out = resolve(process.argv[2] ?? "screens");
const url = process.argv[3] ?? "http://localhost:4321/";
const sizes = { mobile: [390, 844], tablet: [768, 1024], desktop: [1440, 900], wide: [2560, 1440] };

await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
for (const [name, [width, height]] of Object.entries(sizes)) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: "reduce" });
  await page.goto(url, { waitUntil: "networkidle" });
  // Scroll through once so every lazy picture loads, then back to the top.
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += innerHeight / 2) {
      scrollTo(0, y);
      await new Promise((done) => setTimeout(done, 120));
    }
    scrollTo(0, 0);
  });
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: join(out, `${name}-fold.png`) });
  await page.screenshot({ path: join(out, `${name}.png`), fullPage: true });
  await page.close();
  console.log(`captured ${name}`);
}
await browser.close();
