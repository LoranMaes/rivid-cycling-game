// Runs Lighthouse against the built site as a phone on a slow connection and fails when the page
// misses its budget: every category at 95 or more, LCP under 2 s, CLS under 0.05, and under 60 kB
// of JavaScript (GSAP is most of it, loaded after the page). Throttling is applied for real (DevTools), not simulated: the simulation
// reports a 2 s render delay on the hero picture that real throttling does not show (the main
// thread is idle by then), so it would fail a page that loads within budget.
//
//   pnpm build && pnpm preview          then, in another terminal:
//   pnpm lighthouse [url]               (default http://localhost:4321/)

import { execFileSync } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.argv[2] ?? "http://localhost:4321/";
const out = join(tmpdir(), `lighthouse-${Date.now()}.json`);
const chrome = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

execFileSync("pnpm", ["dlx", "lighthouse@12", url, "--quiet", "--output=json", `--output-path=${out}`, "--chrome-flags=--headless=new", "--form-factor=mobile", "--throttling-method=devtools"], {
  stdio: ["ignore", "ignore", "inherit"],
  env: { ...process.env, CHROME_PATH: chrome },
});
const report = JSON.parse(await readFile(out, "utf8"));
await rm(out, { force: true });

const score = (id) => Math.round(report.categories[id].score * 100);
const audit = (id) => report.audits[id].numericValue;
const scriptBytes = report.audits["network-requests"].details.items
  .filter((item) => item.resourceType === "Script")
  .reduce((sum, item) => sum + item.transferSize, 0);

const checks = [
  ["Performance", score("performance"), (v) => v >= 95],
  ["Accessibility", score("accessibility"), (v) => v >= 95],
  ["Best practices", score("best-practices"), (v) => v >= 95],
  ["SEO", score("seo"), (v) => v >= 95],
  ["LCP (ms)", Math.round(audit("largest-contentful-paint")), (v) => v < 2000],
  ["CLS", Number(audit("cumulative-layout-shift").toFixed(3)), (v) => v < 0.05],
  ["JavaScript (kB)", Number((scriptBytes / 1024).toFixed(1)), (v) => v < 60],
];
let failed = false;
for (const [name, value, ok] of checks) {
  const pass = ok(value);
  failed ||= !pass;
  console.log(`${pass ? "pass" : "FAIL"}  ${name}: ${value}`);
}
process.exit(failed ? 1 : 0);
