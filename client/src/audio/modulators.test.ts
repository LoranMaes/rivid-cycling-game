import { describe, expect, it } from "vitest";
import { createSurf, createWander, surfShape } from "./modulators";
import { createRandom } from "./random";

describe("createWander", () => {
  it("drifts smoothly between -1 and 1 without ever repeating", () => {
    const wander = createWander(createRandom(1));
    const values: number[] = [];
    for (let i = 0; i < 20_000; i++) values.push(wander.step(0.01));
    let biggestStep = 0;
    for (let i = 1; i < values.length; i++) biggestStep = Math.max(biggestStep, Math.abs(values[i]! - values[i - 1]!));
    expect(Math.min(...values)).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...values)).toBeLessThanOrEqual(1);
    expect(Math.max(...values)).toBeGreaterThan(0.6);
    expect(Math.min(...values)).toBeLessThan(-0.6);
    expect(biggestStep).toBeLessThan(0.05);
    // No two stretches of ten seconds are alike.
    const first = values.slice(0, 1000).join();
    const later = values.slice(10_000, 11_000).join();
    expect(first).not.toBe(later);
  });

  it("is the same again from the same seed", () => {
    const a = createWander(createRandom(2));
    const b = createWander(createRandom(2));
    for (let i = 0; i < 500; i++) expect(a.step(0.03)).toBe(b.step(0.03));
  });

  it("copes with a long gap between frames", () => {
    const wander = createWander(createRandom(3));
    const value = wander.step(1e6);
    expect(Number.isFinite(value)).toBe(true);
    expect(Math.abs(value)).toBeLessThanOrEqual(1);
  });
});

describe("surf", () => {
  it("shapes a wave: a swell, a crash, a long draw back, meeting itself at the ends", () => {
    expect(surfShape(0)).toBeCloseTo(surfShape(1), 6);
    let top = 0;
    let topAt = 0;
    for (let p = 0; p <= 1; p += 0.001) {
      const level = surfShape(p);
      expect(level).toBeGreaterThan(0);
      expect(level).toBeLessThanOrEqual(1);
      if (level > top) {
        top = level;
        topAt = p;
      }
    }
    expect(top).toBeCloseTo(1, 2);
    expect(topAt).toBeGreaterThan(0.25);
    expect(topAt).toBeLessThan(0.5);
    // No step anywhere along the wave.
    for (let p = 0.001; p <= 1; p += 0.001) expect(Math.abs(surfShape(p) - surfShape(p - 0.001))).toBeLessThan(0.02);
  });

  it("sends waves of differing length and height, a few a minute", () => {
    const surf = createSurf(createRandom(4));
    let crests = 0;
    let rising = false;
    let before = 0;
    const tops: number[] = [];
    for (let i = 0; i < 6000; i++) {
      surf.step(0.02);
      expect(surf.level).toBeGreaterThanOrEqual(0);
      expect(surf.level).toBeLessThanOrEqual(1);
      if (rising && surf.level < before) {
        crests++;
        tops.push(before);
      }
      rising = surf.level > before;
      before = surf.level;
    }
    // Two minutes of sea.
    expect(crests).toBeGreaterThan(9);
    expect(crests).toBeLessThan(24);
    expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(0.1);
  });
});
