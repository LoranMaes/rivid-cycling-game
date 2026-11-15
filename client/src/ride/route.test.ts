import { describe, expect, it } from "vitest";
import { createRoute } from "./route";

/** A straight road heading east that climbs `gradePct`, sampled every metre. */
function straight(lengthM: number, gradePct: number): Float32Array {
  const samples = new Float32Array((lengthM + 1) * 3);
  for (let i = 0; i <= lengthM; i++) samples.set([i, (i * gradePct) / 100, 0], i * 3);
  return samples;
}

/** A level arc turning right (clockwise seen from above), starting east. */
function arc(radiusM: number, lengthM: number): Float32Array {
  const samples = new Float32Array((lengthM + 1) * 3);
  for (let i = 0; i <= lengthM; i++) {
    const angle = i / radiusM;
    samples.set([radiusM * Math.sin(angle), 0, radiusM * (1 - Math.cos(angle))], i * 3);
  }
  return samples;
}

describe("createRoute", () => {
  it("knows its length", () => {
    expect(createRoute(straight(100, 5), 1).length).toBe(100);
    expect(createRoute(straight(100, 5), 2).length).toBe(200);
  });

  it("interpolates position between samples", () => {
    const point = createRoute(straight(100, 5), 1).at(10.5);
    expect(point.x).toBeCloseTo(10.5, 4);
    expect(point.y).toBeCloseTo(0.525, 4);
    expect(point.z).toBeCloseTo(0, 6);
  });

  it("reports the gradient as rise over run", () => {
    const route = createRoute(straight(100, 6.5), 1);
    expect(route.at(50).gradePct).toBeCloseTo(6.5, 3);
    expect(route.at(0).gradePct).toBeCloseTo(6.5, 3);
    expect(route.at(100).gradePct).toBeCloseTo(6.5, 3);
    expect(createRoute(straight(100, -4), 1).at(30).gradePct).toBeCloseTo(-4, 3);
  });

  it("points its tangent along the direction of travel", () => {
    const point = createRoute(straight(100, 0), 1).at(40);
    expect([point.tx, point.ty, point.tz].map((v) => Math.round(v * 1000) / 1000)).toEqual([1, 0, 0]);
  });

  it("measures the curvature of a circle as one over its radius", () => {
    const point = createRoute(arc(20, 60), 1).at(30);
    expect(point.curvature).toBeCloseTo(1 / 20, 3);
    expect(point.turn).toBeCloseTo(1 / 20, 3);
  });

  it("gives a left turn a negative turn and the same curvature", () => {
    const left = arc(20, 60);
    for (let i = 0; i < left.length; i += 3) left[i + 2] = -(left[i + 2] ?? 0);
    const point = createRoute(left, 1).at(30);
    expect(point.turn).toBeCloseTo(-1 / 20, 3);
    expect(point.curvature).toBeCloseTo(1 / 20, 3);
  });

  it("has no curvature on a straight", () => {
    expect(createRoute(straight(100, 5), 1).at(50).curvature).toBeCloseTo(0, 6);
  });

  it("clamps distances beyond either end", () => {
    const route = createRoute(straight(100, 5), 1);
    expect(route.at(-20).x).toBe(0);
    expect(route.at(500).x).toBe(100);
    expect(Number.isFinite(route.at(Number.NaN).x)).toBe(true);
  });

  it("refuses a route with fewer than two points", () => {
    expect(() => createRoute(new Float32Array(3), 1)).toThrow();
  });

  describe("closed in a loop", () => {
    /** A level circle ridden clockwise seen from above, one sample every metre of its circumference. */
    function circle(radiusM: number): { samples: Float32Array; spacingM: number } {
      const count = Math.round(2 * Math.PI * radiusM);
      const samples = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * 2 * Math.PI;
        samples.set([radiusM * Math.sin(angle), 0, radiusM * (1 - Math.cos(angle))], i * 3);
      }
      return { samples, spacingM: (2 * Math.PI * radiusM) / count };
    }

    it("is as long as the whole way round, back to its first point", () => {
      const { samples, spacingM } = circle(50);
      const route = createRoute(samples, spacingM, true);
      expect(route.closed).toBe(true);
      expect(route.length).toBeCloseTo(2 * Math.PI * 50, 6);
      expect(createRoute(samples, spacingM).closed).toBe(false);
    });

    it("carries on from the start after the end, and the other way round", () => {
      const { samples, spacingM } = circle(50);
      const route = createRoute(samples, spacingM, true);
      expect(route.at(route.length + 12).x).toBeCloseTo(route.at(12).x, 4);
      expect(route.at(route.length + 12).z).toBeCloseTo(route.at(12).z, 4);
      expect(route.at(-12).x).toBeCloseTo(route.at(route.length - 12).x, 4);
      expect(route.at(3 * route.length + 40).z).toBeCloseTo(route.at(40).z, 3);
    });

    it("is one smooth bend across the join", () => {
      const { samples, spacingM } = circle(50);
      const route = createRoute(samples, spacingM, true);
      for (const d of [0, 0.4, route.length - 0.4, route.length - 1.5]) {
        const point = route.at(d);
        expect(point.curvature).toBeCloseTo(1 / 50, 3);
        expect(Math.hypot(point.x, point.z - 50)).toBeCloseTo(50, 1); // still on the circle
        expect(Math.hypot(point.tx, point.tz)).toBeCloseTo(1, 3);
      }
      // Heading north-east just before the start, as just after it: no kink.
      expect(route.at(route.length - 0.2).tx).toBeCloseTo(route.at(0.2).tx, 2);
    });
  });
});
