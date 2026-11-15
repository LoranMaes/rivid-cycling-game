// Stands in for the bridge in the supervisor's tests: speaks the same start-up line and stops
// when its input closes. FAKE_MODE chooses how it misbehaves; FAKE_COUNT is a file that counts starts.

import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const port = args[args.indexOf("--port") + 1];
const mode = process.env.FAKE_MODE ?? "ok";
let starts = 1;
if (process.env.FAKE_COUNT) {
  try {
    starts = Number(readFileSync(process.env.FAKE_COUNT, "utf8")) + 1;
  } catch {}
  writeFileSync(process.env.FAKE_COUNT, String(starts));
}

console.log(`ARGS ${JSON.stringify(args)}`);
if (mode === "exit-before-ready" || (mode === "only-first-start" && starts > 1)) {
  console.error("cannot listen; is another bridge already running?");
  process.exit(1);
}
if (mode !== "never-ready") console.log(`READY ws://127.0.0.1:${port}`);
process.stdin.on("end", () => process.exit(0));
process.stdin.resume();
