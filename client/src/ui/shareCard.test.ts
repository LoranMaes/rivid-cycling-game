import { describe, expect, it } from "vitest";
import { mapWindow, trackOnCard } from "./shareCard";

const island = { minX: -2000, minZ: -11000, sizeX: 14000, sizeZ: 14700 };

describe("mapWindow", () => {
  it("frames the ride with room around it, in the shape of the panel", () => {
    // A ride 2 km east to west and 6 km north to south, for a panel twice as tall as wide.
    const track = [0, 0, 2000, -6000];
    const view = mapWindow(track, island, 0.5);
    expect(view.sizeX / view.sizeZ).toBeCloseTo(0.5, 6);
    expect(view.minX).toBeLessThan(0);
    expect(view.minX + view.sizeX).toBeGreaterThan(2000);
    expect(view.minZ).toBeLessThan(-6000);
    expect(view.minZ + view.sizeZ).toBeGreaterThan(0);
  });

  it("does not zoom in closer than a few kilometres on a short ride", () => {
    const view = mapWindow([0, 0, 40, -30], island, 1);
    expect(view.sizeX).toBeGreaterThanOrEqual(4000);
  });

  it("stays on the map", () => {
    const view = mapWindow([-1900, -10900, -1700, -10800], island, 1);
    expect(view.minX).toBeGreaterThanOrEqual(island.minX);
    expect(view.minZ).toBeGreaterThanOrEqual(island.minZ);
  });

  it("shows the whole island when there is no track", () => {
    const view = mapWindow([], island, 1);
    expect(view.sizeX).toBeGreaterThan(10_000);
  });
});

describe("trackOnCard", () => {
  it("places the track's points inside the panel, east to the right and south down", () => {
    const view = { minX: 0, minZ: -1000, sizeX: 1000, sizeZ: 1000 };
    const points = trackOnCard([0, 0, 1000, -1000, 500, -500], view, { x: 100, y: 50, width: 400, height: 400 });
    expect(points).toEqual([
      [100, 450],
      [500, 50],
      [300, 250],
    ]);
  });
});
