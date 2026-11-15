import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeveloperIdSigned, whyUpdatesAreOff } from "../src/update-gate.js";

const ready = { packaged: true, feedConfigured: true, signed: true, platform: "darwin" };

test("updates run only in a packaged, signed build with a feed", () => {
  assert.equal(whyUpdatesAreOff(ready), null);
  assert.equal(whyUpdatesAreOff({ ...ready, platform: "win32" }), null);
  assert.match(whyUpdatesAreOff({ ...ready, packaged: false }), /not a packaged build/);
  assert.match(whyUpdatesAreOff({ ...ready, feedConfigured: false }), /update-feed\.json/);
  assert.match(whyUpdatesAreOff({ ...ready, signed: false }), /not signed/);
  assert.match(whyUpdatesAreOff({ ...ready, platform: "linux" }), /macOS and Windows/);
  // Development wins over everything else: never in dev, whatever else is true.
  assert.match(whyUpdatesAreOff({ packaged: false, feedConfigured: true, signed: true, platform: "darwin" }), /not a packaged build/);
});

test("only a Developer ID signature counts as signed on macOS", () => {
  const developerId = [
    "Executable=/Applications/Rivid.app/Contents/MacOS/Rivid",
    "Identifier=app.rivid.desktop",
    "Authority=Developer ID Application: Example Rider (ABCDE12345)",
    "Authority=Developer ID Certification Authority",
    "Authority=Apple Root CA",
    "TeamIdentifier=ABCDE12345",
  ].join("\n");
  const adHoc = ["Identifier=app.rivid.desktop", "Signature=adhoc", "TeamIdentifier=not set"].join("\n");
  const development = ["Authority=Apple Development: rider@example.com (ABCDE12345)", "TeamIdentifier=ABCDE12345"].join("\n");
  assert.equal(isDeveloperIdSigned(developerId), true);
  assert.equal(isDeveloperIdSigned(adHoc), false);
  assert.equal(isDeveloperIdSigned(development), false);
  assert.equal(isDeveloperIdSigned("Rivid.app: code object is not signed at all"), false);
  assert.equal(isDeveloperIdSigned(""), false);
});
