import { execFileSync } from "node:child_process";
import { mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

test("the units check still runs when started through a symlinked path", () => {
  const link = join(mkdtempSync(join(tmpdir(), "units-")), "site link");
  symlinkSync(join(import.meta.dirname, "../.."), link);
  const out = execFileSync("node", [join(link, "scripts/check-units.mjs")], { encoding: "utf8" });
  expect(out).toContain("units: no pixel sizes");
});
