import { describe, expect, it } from "vitest";
import { WORLDS } from "../../../world/worlds";
import { fixtureWorlds } from "./fixtureWorlds";

describe("the stand-in worlds, for tests and for looking at the layout", () => {
  it("are the real island and two that do not exist", () => {
    const worlds = fixtureWorlds();
    expect(worlds[0]).toBe(WORLDS[0]);
    expect(worlds.map((world) => world.name)).toEqual(["Cinza", "Croda", "Skodde"]);
  });

  it("never appear among the worlds a rider is offered", () => {
    const real = new Set(WORLDS.map((world) => world.id));
    expect(fixtureWorlds().slice(1).some((world) => real.has(world.id))).toBe(false);
  });

  it("each have routes of their own, without reading any file", async () => {
    const [, croda, skodde] = fixtureWorlds();
    const routes = await Promise.all([croda, skodde].map((world) => world?.loadRoutes() ?? []));
    expect(routes.map((list) => list.map((route) => route.name))).toEqual([
      ["Val Scura", "Passo Alto", "Lago round", "Tre Cime road"],
      ["Fjord road"],
    ]);
    for (const route of routes.flat()) {
      expect(route.lengthM).toBeGreaterThan(1000);
      expect(route.profile.points.length).toBeGreaterThan(10);
    }
  });
});
