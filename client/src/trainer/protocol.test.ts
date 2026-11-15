import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { generate } from "../../scripts/gen-protocol.mjs";

const PROTOCOL = join(import.meta.dirname, "../../../protocol");

const schema = JSON.parse(readFileSync(join(PROTOCOL, "schema/v1/protocol.schema.json"), "utf8")) as {
  $id: string;
};

const ajv = new Ajv2020({ allErrors: true });
ajv.addSchema(schema);
const validators = {
  client: ajv.getSchema(`${schema.$id}#/$defs/ClientMessage`),
  server: ajv.getSchema(`${schema.$id}#/$defs/ServerMessage`),
};

function fixtures(folder: string): [name: string, value: unknown][] {
  const dir = join(PROTOCOL, "fixtures/v1", folder);
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .map((file) => [file, JSON.parse(readFileSync(join(dir, file), "utf8")) as unknown]);
}

describe("protocol schema", () => {
  it.each(["client", "server"] as const)("every %s fixture validates", (side) => {
    const validate = validators[side];
    expect(validate).toBeDefined();
    const files = fixtures(side);
    expect(files.length).toBeGreaterThan(5);
    for (const [name, value] of files) {
      expect(validate?.(value), `${side}/${name}: ${ajv.errorsText(validate?.errors)}`).toBe(true);
    }
  });

  it("every invalid fixture is rejected", () => {
    for (const [name, value] of fixtures("invalid")) {
      const accepted = validators.client?.(value) === true || validators.server?.(value) === true;
      expect(accepted, `invalid/${name}`).toBe(false);
    }
  });

  it("protocol.gen.ts is up to date", async () => {
    const committed = readFileSync(join(import.meta.dirname, "protocol.gen.ts"), "utf8");
    expect(await generate()).toBe(committed);
  });
});
