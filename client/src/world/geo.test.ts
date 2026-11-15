import { describe, expect, it } from "vitest";
import { ISLAND_ON_EARTH, toEarth } from "./geo";

describe("toEarth", () => {
  it("puts the start of the loop at the island's place on the globe", () => {
    expect(toEarth(0, 0)).toEqual({ latDeg: ISLAND_ON_EARTH.latDeg, lonDeg: ISLAND_ON_EARTH.lonDeg });
  });

  it("goes north for smaller z and east for larger x, a degree of latitude per 111 km", () => {
    const north = toEarth(0, -1113.2);
    expect(north.latDeg - ISLAND_ON_EARTH.latDeg).toBeCloseTo(0.01, 4);
    expect(north.lonDeg).toBeCloseTo(ISLAND_ON_EARTH.lonDeg, 9);
    const east = toEarth(1000, 0);
    expect(east.lonDeg).toBeGreaterThan(ISLAND_ON_EARTH.lonDeg);
    // A kilometre east is a kilometre on the ground at this latitude.
    const metresPerDegree = 111_320 * Math.cos((ISLAND_ON_EARTH.latDeg * Math.PI) / 180);
    expect((east.lonDeg - ISLAND_ON_EARTH.lonDeg) * metresPerDegree).toBeCloseTo(1000, 3);
  });

  it("is out at sea, clear of any real land", () => {
    // West-south-west of Cape Verde, in open Atlantic.
    expect(ISLAND_ON_EARTH.latDeg).toBeGreaterThan(12);
    expect(ISLAND_ON_EARTH.latDeg).toBeLessThan(14);
    expect(ISLAND_ON_EARTH.lonDeg).toBeLessThan(-26.5);
    expect(ISLAND_ON_EARTH.lonDeg).toBeGreaterThan(-29);
  });
});
