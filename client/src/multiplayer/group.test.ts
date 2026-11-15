import { describe, expect, it } from "vitest";
import { createRoute } from "../ride/route";
import { placeRiders, RIDER_COLOURS, riderColour } from "./group";
import type { PeerPose } from "./peers";

/** 2 km due east, rising 5%. */
const road = (() => {
  const samples = new Float32Array(2001 * 3);
  for (let i = 0; i <= 2000; i++) samples.set([i, i * 0.05, 0], i * 3);
  return createRoute(samples, 1);
})();
const routes = { coast: road };
const pose = (distanceM: number, more: Partial<PeerPose> = {}): PeerPose => ({
  route: "coast",
  distanceM,
  direction: 1,
  speedMps: 8,
  opacity: 1,
  atMs: 0,
  ...more,
});
const roster = [
  { id: "a", name: "Ann", colour: 3 },
  { id: "b", name: "Bo", colour: 7 },
];

describe("riderColour", () => {
  it("gives each of the sixteen places in a room its own colour, and never fails outside them", () => {
    expect(new Set(RIDER_COLOURS).size).toBe(16);
    expect(riderColour(3)).toBe(RIDER_COLOURS[3]);
    expect(riderColour(19)).toBe(RIDER_COLOURS[3]);
    expect(riderColour(-1)).toBe(RIDER_COLOURS[0]);
  });
});

describe("placeRiders", () => {
  const me = { x: 100, y: 5, z: 1.4 };

  it("puts each rider on their road, in the lane for their direction, with their name and colour", () => {
    const placed = placeRiders(new Map([["a", pose(160)], ["b", pose(40, { direction: -1 })]]), roster, routes, me);
    const ann = placed.find((rider) => rider.id === "a");
    const bo = placed.find((rider) => rider.id === "b");
    expect(ann).toMatchObject({ name: "Ann", colour: riderColour(3) });
    expect(ann?.position[0]).toBeCloseTo(160, 3);
    expect(ann?.position[1]).toBeCloseTo(8, 3);
    // Heading east, the right-hand lane is to the south (+z); coming back it is to the north.
    expect(ann?.position[2]).toBeGreaterThan(0.8);
    expect(bo?.position[2]).toBeLessThan(-0.8);
    // The way they face: along the road, reversed when riding back.
    expect(ann?.forward[0]).toBeCloseTo(0.9988, 3);
    expect(bo?.forward[0]).toBeCloseTo(-0.9988, 3);
    expect(bo?.gradePct).toBeCloseTo(-5, 1);
  });

  it("says how far each rider is from this one", () => {
    const placed = placeRiders(new Map([["a", pose(160)]]), roster, routes, me);
    expect(placed[0]?.distanceM).toBeCloseTo(60.07, 1);
  });

  it("does not stack riders who are side by side on top of each other", () => {
    const placed = placeRiders(new Map([["a", pose(300)], ["b", pose(300.4)]]), roster, routes, me);
    const [first, second] = placed;
    expect(Math.abs((first?.position[2] ?? 0) - (second?.position[2] ?? 0))).toBeGreaterThan(0.5);
  });

  it("leaves out riders on roads this island does not have, and riders nobody has announced", () => {
    const placed = placeRiders(new Map([["a", pose(10, { route: "moon" })], ["zz", pose(20)]]), roster, routes, me);
    expect(placed).toEqual([]);
  });

  it("leaves out a rider whose road is named after something every object has, instead of failing", () => {
    for (const route of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(placeRiders(new Map([["a", pose(10, { route })]]), roster, routes, me)).toEqual([]);
    }
  });

  it("carries the fading of a rider who has gone quiet", () => {
    const placed = placeRiders(new Map([["a", pose(160, { opacity: 0.4 })]]), roster, routes, me);
    expect(placed[0]?.opacity).toBe(0.4);
  });
});
