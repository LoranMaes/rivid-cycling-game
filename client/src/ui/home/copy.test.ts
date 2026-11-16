import { describe, expect, it } from "vitest";
import { WORLDS } from "../../world/worlds";
import { HOME_COPY } from "./copy";
import { fixtureWorlds } from "./testing/fixtureWorlds";

/** Every string in a tree of copy. What is worked out from values is worked out from stand-ins: numbers, which every such function can take. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function") return strings((value as (...args: unknown[]) => unknown)(1234, 72, true));
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

describe("the start screen's words", () => {
  const all = [...strings(HOME_COPY), ...[...WORLDS, ...fixtureWorlds()].flatMap((world) => [world.name, world.modelledOn, world.about, world.whereabouts])];

  it("never name another product", () => {
    expect(all.filter((words) => /zwift/i.test(words))).toEqual([]);
  });

  it("are sentences, not strings of labels: no dots between facts, no arrows on buttons", () => {
    expect(all.filter((words) => /[·•→›»]/.test(words))).toEqual([]);
  });

  it("tell routes apart by length and climbing, and say when one is a loop", () => {
    expect(HOME_COPY.where.routeInShort(9338, 38.4, true)).toBe("9.3 km loop, 38 m up");
    expect(HOME_COPY.where.routeInShort(8497, 567.6, false)).toBe("8.5 km, 568 m up");
  });

  it("place the light in the world", () => {
    expect(HOME_COPY.where.light("Golden hour, a few clouds", "on the island")).toBe("Golden hour, a few clouds on the island");
  });
});
