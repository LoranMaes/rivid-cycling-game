// Fails when a pixel size slips into layout, spacing or type.
//
//   node scripts/check-units.mjs        scans src/**/*.{astro,css,ts}
//
// Pixels are allowed only for purely visual details: borders, outlines, rings, shadows and
// filters. Everything else is sized in rem, em, vw, vh or Tailwind's scale, so the page scales
// with the reader's font size and the screen.

import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PX = /(?<![\w.-])\d*\.?\d+px\b/g;

/** CSS properties (and custom-property prefixes) whose px values are decorative. */
const CSS_ALLOWED = [/^border/, /^outline/, /^box-shadow$/, /^text-shadow$/, /^filter$/, /^backdrop-filter$/, /^-webkit-backdrop-filter$/, /^--(shadow|ring|border|blur|outline)/];

/** Tailwind utilities whose arbitrary px values are decorative. */
const CLASS_ALLOWED = /^(border(-[a-z]+)?|outline(-offset)?|ring(-offset)?|shadow|drop-shadow|blur|backdrop-blur)$/;

/** Blanks out comments while keeping line breaks, so line numbers stay right. */
function stripComments(source) {
  const blank = (text) => text.replace(/[^\n]/g, " ");
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/(^|[\s;{}(,])\/\/[^\n]*/g, (match, lead) => lead + blank(match.slice(lead.length)));
}

/** The arbitrary-value Tailwind class around position `at`, if `at` sits inside one. */
function classAround(line, at) {
  const start = line.slice(0, at).search(/[^\s"'`{}]*$/);
  const token = line.slice(start).match(/^[^\s"'`{}]*/)[0];
  const utility = token.match(/^(?:[\w-]+:)*!?-?([a-z-]+?)-\[/);
  return utility ? utility[1] : null;
}

/** The CSS property of the declaration that contains position `at`, if any. */
function propertyAround(line, at) {
  const before = line.slice(0, at);
  const declaration = before.slice(Math.max(before.lastIndexOf(";"), before.lastIndexOf("{")) + 1);
  const property = declaration.match(/^\s*(-{0,2}[a-z][\w-]*)\s*:/i);
  return property ? property[1].toLowerCase() : null;
}

/**
 * Every px value in `source` that isn't decorative.
 * @param {string} source
 * @param {string} file
 * @returns {{ file: string; line: number; text: string }[]}
 */
export function findPxViolations(source, file) {
  const violations = [];
  stripComments(source)
    .split("\n")
    .forEach((line, index) => {
      for (const match of line.matchAll(PX)) {
        const utility = classAround(line, match.index);
        if (utility !== null ? CLASS_ALLOWED.test(utility) : CSS_ALLOWED.some((rule) => rule.test(propertyAround(line, match.index) ?? ""))) continue;
        violations.push({ file, line: index + 1, text: line.trim() });
      }
    });
  return violations;
}

async function* sourceFiles(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(path);
    else if (/\.(astro|css|ts)$/.test(entry.name)) yield path;
  }
}

// Run as a script (not imported)? Compared as real paths, so spaces and symlinks don't fool it.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const root = join(import.meta.dirname, "..");
  const found = [];
  for await (const path of sourceFiles(join(root, "src"))) {
    found.push(...findPxViolations(await readFile(path, "utf8"), relative(root, path)));
  }
  for (const v of found) console.error(`${v.file}:${v.line}  ${v.text}`);
  if (found.length > 0) {
    console.error(`\n${found.length} pixel size(s) outside borders, outlines, shadows and filters. Use rem, em, vw or vh.`);
    process.exit(1);
  }
  console.log("units: no pixel sizes in layout or type");
}
