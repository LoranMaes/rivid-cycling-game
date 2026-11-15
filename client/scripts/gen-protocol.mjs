// Generates src/trainer/protocol.gen.ts from the protocol JSON Schema.
// Run with `pnpm --filter client protocol:gen` after changing the schema.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { compile } from "json-schema-to-typescript";

const SCHEMA = join(import.meta.dirname, "../../protocol/schema/v1/protocol.schema.json");
const OUTPUT = join(import.meta.dirname, "../src/trainer/protocol.gen.ts");

const BANNER = `// Generated from protocol/schema/v1/protocol.schema.json by scripts/gen-protocol.mjs.
// Do not edit by hand: change the schema, then run \`pnpm --filter client protocol:gen\`.`;

/** The TypeScript source for the current schema. */
export async function generate() {
  const schema = JSON.parse(await readFile(SCHEMA, "utf8"));
  return compile(schema, "ProtocolMessage", {
    bannerComment: BANNER,
    additionalProperties: false,
    unreachableDefinitions: true,
    format: false,
  });
}

if (process.argv[1] === import.meta.filename) {
  await writeFile(OUTPUT, await generate());
  console.log(`wrote ${OUTPUT}`);
}
