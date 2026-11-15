import { describe, expect, it } from "vitest";
import { summariseRoute } from "./profile";
import { createRoute } from "./route";

/** 300 m east: up 10 m, down 10 m, up 5 m. */
const rolling = (() => {
  const samples = new Float32Array(301 * 3);
  for (let i = 0; i <= 300; i++) {
    const height = i <= 100 ? i * 0.1 : i <= 200 ? 10 - (i - 100) * 0.1 : (i - 200) * 0.05;
    samples.set([i, height, 0], i * 3);
  }
  return samples;
})();

describe("summariseRoute", () => {
  it("carries the route's id, name and length", () => {
    const summary = summariseRoute(createRoute(rolling, 1), "climb", "Volcano climb");
    expect(summary).toMatchObject({ id: "climb", name: "Volcano climb", lengthM: 300, closed: false });
  });

  it("counts every rise as climbing, not just the difference between lowest and highest", () => {
    const summary = summariseRoute(createRoute(rolling, 1), "climb", "Volcano climb");
    expect(summary.climbM).toBeCloseTo(15, 0);
    expect(summary.averageGradePct).toBeCloseTo(5, 0);
    expect(summary.maxGradePct).toBeCloseTo(10, 0);
  });

  it("says when a route is a loop", () => {
    expect(summariseRoute(createRoute(rolling, 1, true), "loop", "Coastal loop").closed).toBe(true);
  });
});
