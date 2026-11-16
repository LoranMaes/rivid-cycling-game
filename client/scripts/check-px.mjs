// Fails when a start-screen file sizes something in pixels.
//
//   pnpm check:px
//
// Sizes there are in rem, em or viewport units, so the screen scales from a laptop to a
// television. Pixels are allowed only for what is purely decoration and should stay hair-thin at
// any size: border and outline widths, shadows, blurs, stroke widths.

import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

const CLIENT = resolve(import.meta.dirname, "..");
/** The files held to the rule. A screen moved to Tailwind is added here. */
const ROOTS = ["src/ui/HomeScreen.tsx", "src/ui/home", "src/ui/tailwind.css"];

/** CSS properties that may be given in pixels. */
const DECORATIVE_PROPERTIES = /^(border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-width)?|outline(-width|-offset)?|box-shadow|text-shadow|filter|backdrop-filter|stroke-width|text-decoration-thickness)$/;
/** Tailwind utilities that may be given in pixels, by the start of their name. */
const DECORATIVE_UTILITIES = /^(border(?!-spacing)|outline|ring|inset-ring|shadow|inset-shadow|drop-shadow|text-shadow|blur|backdrop-blur|stroke|decoration|divide)(-|$)/;
/** Utilities that are a pixel without saying so: w-px, -translate-y-px, gap-px. */
const PX_KEYWORD = /^-?[a-z][a-z-]*-px$/;
const PX_VALUE = /-?\d*\.?\d+px\b/;

async function filesUnder(path) {
  const full = join(CLIENT, path);
  const entries = await readdir(full, { withFileTypes: true }).catch(() => null);
  if (!entries) return [path];
  const nested = await Promise.all(entries.map((entry) => filesUnder(join(path, entry.name))));
  return nested.flat();
}

/** A utility's own name: without its variants (`hover:`, `md:`) and its important mark. */
const utilityName = (token) => (token.split(/:(?![^[]*\])/).at(-1) ?? token).replace(/^!|!$/g, "");

/** Pixel sizes in a stylesheet: every declaration with a px value whose property is not decoration. */
function cssProblems(text) {
  const problems = [];
  const withoutComments = text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
  for (const match of withoutComments.matchAll(/(^|[;{])\s*([-\w]+)\s*:\s*([^;{}]+)/g)) {
    const [, , property, value] = match;
    if (!PX_VALUE.test(value) || DECORATIVE_PROPERTIES.test(property)) continue;
    const line = withoutComments.slice(0, match.index + match[0].length).split("\n").length;
    problems.push({ line, what: `${property}: ${value.trim()}` });
  }
  return problems;
}

/** Pixel sizes in a component: in class names, in inline styles, and numbers handed to a size. */
function componentProblems(text) {
  const problems = [];
  text.split("\n").forEach((source, index) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(source)) return;
    for (const token of source.split(/[\s"'`{}()]+/)) {
      const name = utilityName(token);
      const sized = PX_VALUE.test(token) || PX_KEYWORD.test(name);
      if (sized && !DECORATIVE_UTILITIES.test(name.replace(/^-/, ""))) problems.push({ line: index + 1, what: token });
    }
    // A bare number given as a size is a number of pixels: size={44}, width={300}, fontSize: 14.
    for (const match of source.matchAll(/\b(size|width|height|fontSize)\s*(=\s*\{|:)\s*\d/g)) problems.push({ line: index + 1, what: match[0] });
  });
  return problems;
}

const files = (await Promise.all(ROOTS.map(filesUnder))).flat().filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\.tsx?$/.test(file));
let failures = 0;
for (const file of files.sort()) {
  const text = await readFile(join(CLIENT, file), "utf8");
  for (const { line, what } of file.endsWith(".css") ? cssProblems(text) : componentProblems(text)) {
    console.error(`${relative(CLIENT, join(CLIENT, file))}:${line}  ${what}`);
    failures++;
  }
}
if (failures > 0) {
  console.error(`\n${failures} size${failures === 1 ? "" : "s"} in pixels. Use rem, em or viewport units; pixels are for borders, outlines, shadows and strokes only.`);
  process.exit(1);
}
console.log(`No pixel sizes in ${files.length} start-screen files.`);
