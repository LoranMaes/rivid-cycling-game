import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// Colours come from brand/tokens.css through the role names in global.css. A raw colour typed into
// a component keeps the old value when the palette changes.
const RAW = /#[0-9a-f]{3,8}\b|rgba?\((?!0_0_0|0 0 0)[\d_ ,./]+\)/i;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : /\.(astro|ts)$/.test(entry.name) ? [join(dir, entry.name)] : [],
  );
}

test("components, layouts, pages and scripts use colour roles, not raw colours", () => {
  const root = join(import.meta.dirname, "../../src");
  const offenders = ["components", "layouts", "pages", "scripts"]
    .flatMap((dir) => files(join(root, dir)))
    .flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .map((line, i) => [file.slice(root.length + 1), i + 1, line.trim()] as const)
        .filter(([, , line]) => RAW.test(line) && !line.startsWith("//") && !line.startsWith("*") && !line.includes('viewBox')),
    );
  expect(offenders).toEqual([]);
});
