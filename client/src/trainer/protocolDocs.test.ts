import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../..");

describe("docs/protocol.md", () => {
  it("names every message type in the schema", () => {
    const schema = JSON.parse(readFileSync(join(ROOT, "protocol/schema/v1/protocol.schema.json"), "utf8")) as {
      $defs: Record<string, unknown>;
    };
    const types = Object.keys(schema.$defs)
      .filter((name) => /^(Client|Server)_/.test(name))
      .map((name) => name.replace(/^(Client|Server)_/, ""));
    expect(types.length).toBeGreaterThanOrEqual(18);

    const doc = readFileSync(join(ROOT, "docs/protocol.md"), "utf8");
    const missing = types.filter((type) => !doc.includes(`\`${type}\``));
    expect(missing).toEqual([]);
  });

  it("names every error code in the schema", () => {
    const schema = JSON.parse(readFileSync(join(ROOT, "protocol/schema/v1/protocol.schema.json"), "utf8")) as {
      $defs: { ErrorCode: { enum: string[] } };
    };
    const doc = readFileSync(join(ROOT, "docs/protocol.md"), "utf8");
    expect(schema.$defs.ErrorCode.enum.filter((code) => !doc.includes(`\`${code}\``))).toEqual([]);
  });
});
