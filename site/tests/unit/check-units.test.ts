import { expect, test } from "vitest";
import { findPxViolations } from "../../scripts/check-units.mjs";

test("flags px in layout and type", () => {
  expect(findPxViolations(".a { font-size: 18px; }", "a.css")).toHaveLength(1);
  expect(findPxViolations('<div class="w-[320px]">', "a.astro")).toHaveLength(1);
  expect(findPxViolations(".a { padding: 0 12px; }", "a.css")).toHaveLength(1);
});

test("allows px in borders, outlines, shadows and filters", () => {
  const ok = ".a { border: 1px solid; outline-offset: 3px; box-shadow: 0 1px 2px #000; backdrop-filter: blur(20px); }";
  expect(findPxViolations(ok, "a.css")).toEqual([]);
  expect(findPxViolations('<div class="border-[1.5px] shadow-[0_2px_8px_rgb(0_0_0/.3)]">', "a.astro")).toEqual([]);
});

test("ignores words that merely contain px", () => {
  expect(findPxViolations("const pxRatio = 2; // 'px' in a comment about 12px", "a.ts")).toEqual([]);
});
