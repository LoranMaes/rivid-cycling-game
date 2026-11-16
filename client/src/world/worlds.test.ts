import { describe, expect, it } from "vitest";
import { findWorld, routeFootage, type World, WORLDS } from "./worlds";

describe("the worlds a rider can choose", () => {
  it("is the island alone, for now", () => {
    expect(WORLDS.map((world) => world.id)).toEqual(["cinza"]);
  });

  it("says of each world what it is called, what place it is modelled on, and a line about it", () => {
    for (const world of WORLDS) {
      for (const words of [world.name, world.modelledOn, world.about, world.whereabouts]) expect(words.trim()).not.toBe("");
      expect(world.modelledOn).toBe("Fogo, Cape Verde");
      // A line, not a paragraph.
      expect(world.about.length).toBeLessThan(80);
    }
  });

  it("keeps each route's footage under the world's own folder, a still beside every clip", () => {
    expect(routeFootage(WORLDS[0], "climb")).toEqual({ video: "/brand/routes/climb.mp4", still: "/brand/routes/climb.jpg" });
  });

  it("finds a world by its id, and falls back to the first", () => {
    const other: World = { ...WORLDS[0], id: "other", name: "Other" };
    const worlds = [WORLDS[0], other] as const;
    expect(findWorld(worlds, "other").name).toBe("Other");
    expect(findWorld(worlds, "nowhere")).toBe(WORLDS[0]);
    expect(findWorld(worlds, null)).toBe(WORLDS[0]);
  });
});
