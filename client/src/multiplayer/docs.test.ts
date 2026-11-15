import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ERROR_CODES, LIMITS } from "./protocol";
import { DEFAULT_ICE_SERVERS, VOICE_FULL_M, VOICE_SILENT_M } from "./voice";

const ROOT = join(import.meta.dirname, "../../..");
const doc = readFileSync(join(ROOT, "docs/multiplayer.md"), "utf8");

/** Every example message in crates/relay/fixtures/v1, as "side/type" and its JSON value. */
function fixtures(): Map<string, unknown> {
  const found = new Map<string, unknown>();
  for (const side of ["client", "server"]) {
    const dir = join(ROOT, "crates/relay/fixtures/v1", side);
    for (const file of readdirSync(dir).sort()) {
      found.set(`${side}/${file.replace(/\.json$/, "")}`, JSON.parse(readFileSync(join(dir, file), "utf8")));
    }
  }
  return found;
}

describe("docs/multiplayer.md", () => {
  it("shows every message exactly as the fixtures have it, and no other", () => {
    const examples = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1] ?? "") as unknown);
    const known = fixtures();
    expect(examples.length).toBe(known.size);
    for (const [name, fixture] of known) {
      expect(examples, `the example for ${name}`).toContainEqual(fixture);
    }
  });

  it("names every error code", () => {
    expect(ERROR_CODES.filter((code) => !doc.includes(`\`${code}\``))).toEqual([]);
  });

  it("states the limits the code enforces", () => {
    expect(doc).toContain(`| Riders in a room | ${LIMITS.roomRiders} |`);
    expect(doc).toContain(`${LIMITS.roomCodeMinChars} to ${LIMITS.roomCodeMaxChars} letters and digits`);
    expect(doc).toContain(`cuts it to ${LIMITS.nameMaxChars} characters`);
    expect(doc).toContain(`cut to ${LIMITS.chatMaxChars} characters`);
    expect(doc).toContain(`| \`state\` | ${LIMITS.stateHz} a second`);
    expect(doc).toContain(`| \`speedMps\` | 0 to ${LIMITS.maxSpeedMps} |`);
    expect(doc).toContain(`0 to ${LIMITS.maxPowerW}`);
    expect(doc).toContain(`0 to ${LIMITS.maxCadenceRpm}`);
    expect(doc).toContain(`0 to ${LIMITS.maxHeartRateBpm}`);
    expect(doc).toContain(`${LIMITS.maxMessageBytes / 1024} kB for \`signal\`, ${LIMITS.maxPlainMessageBytes / 1024} kB for anything else`);
    expect(doc).toContain(`full volume up to ${VOICE_FULL_M} m, falling to silence at ${VOICE_SILENT_M} m`);
  });

  it("says where a rider's IP address goes with voice on", () => {
    // No outside server is named unless a build is given one, and the document says so.
    expect(DEFAULT_ICE_SERVERS).toEqual([]);
    expect(doc).toContain("VITE_ICE_SERVERS");
    expect(doc).toMatch(/no STUN or TURN server unless the build names one/);
    expect(doc).toMatch(/IP address is sent to that STUN server/);
    expect(doc).not.toContain("stun.cloudflare.com");
  });
});
