import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const site = join(import.meta.dirname, "../..");
const MB = 1024 * 1024;

test("every video a phone can download is under 2 MB", () => {
  const media = join(site, "public/media");
  const phoneFiles = readdirSync(media).filter((name) => name.includes("-small") || name.includes("-portrait"));
  expect(phoneFiles.length).toBeGreaterThan(0);
  for (const name of phoneFiles) expect(statSync(join(media, name)).size, name).toBeLessThan(2 * MB);
});

test("the link-preview picture is small enough for messaging apps", () => {
  expect(statSync(join(site, "public/og.jpg")).size).toBeLessThan(300 * 1024);
  expect(readFileSync(join(site, "src/layouts/Base.astro"), "utf8")).toContain('ogImage = "/og.jpg"');
});

test("the e2e build never touches the deployable dist/ folder", () => {
  const config = readFileSync(join(site, "playwright.config.ts"), "utf8");
  expect(config).toMatch(/astro build --outDir dist-e2e/);
  expect(config).toMatch(/astro preview --outDir dist-e2e/);
});
