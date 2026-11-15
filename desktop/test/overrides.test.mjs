import assert from "node:assert/strict";
import { test } from "node:test";
import { developerOverride } from "../src/overrides.js";

const env = { RIVID_BRIDGE_BIN: "/tmp/other-bridge", RIVID_BRIDGE_ARGS: "--allow-origin http://x", EMPTY: "" };

test("a checkout takes its overrides from the environment", () => {
  assert.equal(developerOverride("RIVID_BRIDGE_BIN", { packaged: false, env }), "/tmp/other-bridge");
  assert.equal(developerOverride("RIVID_BRIDGE_ARGS", { packaged: false, env }), "--allow-origin http://x");
  assert.equal(developerOverride("RIVID_CLIENT_DIR", { packaged: false, env }), undefined);
  assert.equal(developerOverride("EMPTY", { packaged: false, env }), undefined);
});

test("the packaged app ignores them: it runs its own bridge and serves its own game, whatever the environment says", () => {
  for (const name of Object.keys(env)) assert.equal(developerOverride(name, { packaged: true, env }), undefined);
});
