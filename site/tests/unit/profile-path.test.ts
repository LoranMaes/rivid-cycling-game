import { expect, test } from "vitest";
import { profilePath } from "../../src/lib/profile-path";

const flat: [number, number][] = Array.from({ length: 50 }, (_, i) => [i * 100, 10 + (i % 5 === 0 ? 8 : 0) * (i / 50)]);
const climb: [number, number][] = Array.from({ length: 50 }, (_, i) => [i * 170, (568 * i) / 49]);

function ys(d: string): number[] {
  return [...d.matchAll(/[ML]\s*([\d.]+)[ ,]([\d.]+)/g)].map((m) => Number(m[2]));
}

test("a nearly flat road stays low instead of filling the graph", () => {
  const { line } = profilePath(flat, 1000, 200);
  const values = ys(line);
  expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(50);
});

test("a big climb fills the height", () => {
  const { line } = profilePath(climb, 1000, 200);
  const values = ys(line);
  expect(Math.min(...values)).toBeCloseTo(0, 0);
  expect(Math.max(...values)).toBeCloseTo(200, 0);
});

test("paths start at the left edge and the area closes along the bottom", () => {
  const { line, area } = profilePath(climb, 1000, 200);
  expect(line.startsWith("M0")).toBe(true);
  expect(area.startsWith("M0")).toBe(true);
  expect(area.trim().endsWith("Z")).toBe(true);
});

import { gradeBand, profileBars } from "../../src/lib/profile-path";

test("bars cover the width and carry each stretch's gradient", () => {
  const bars = profileBars([[0, 0], [100, 5], [200, 5]], 1000, 200);
  expect(bars).toHaveLength(2);
  expect(bars[0]!.x).toBe(0);
  expect(bars[1]!.x + bars[1]!.width).toBeCloseTo(1000);
  expect(bars[0]!.gradePct).toBeCloseTo(5);
  expect(bars[1]!.gradePct).toBeCloseTo(0);
  expect(bars.every((b) => b.y + b.height === 200)).toBe(true);
});

test("gradient bands match the ride display", () => {
  expect(gradeBand(-3)).toBe("down");
  expect(gradeBand(0.5)).toBe("flat");
  expect(gradeBand(3)).toBe("2");
  expect(gradeBand(5)).toBe("4");
  expect(gradeBand(7)).toBe("6");
  expect(gradeBand(9.5)).toBe("8");
});

import { pointAt, scaledPoints } from "../../src/lib/profile-path";

test("scaled points run edge to edge in viewBox units", () => {
  const pts = scaledPoints(climb, 100, 100);
  expect(pts[0]).toEqual([0, 100]);
  expect(pts[pts.length - 1]![0]).toBeCloseTo(100);
  expect(pts[pts.length - 1]![1]).toBeCloseTo(0);
});

test("the rider's position follows the road between points", () => {
  const pts: [number, number][] = [[0, 100], [50, 50], [100, 0]];
  expect(pointAt(pts, 0)).toEqual([0, 100]);
  expect(pointAt(pts, 0.25)).toEqual([25, 75]);
  expect(pointAt(pts, 1)).toEqual([100, 0]);
  expect(pointAt(pts, 1.5)).toEqual([100, 0]);
});
