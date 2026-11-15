import { describe, expect, it } from "vitest";
import { cameraPose, EYE_HEIGHT_M, LANE_OFFSET_M } from "./camera";
import type { RideState } from "./rideLoop";
import { createRoute } from "./route";

/** A level road heading east, then bending right (towards the south). */
function road(): ReturnType<typeof createRoute> {
  const points: number[] = [];
  for (let i = 0; i <= 100; i++) points.push(i, 0, 0);
  for (let i = 1; i <= 60; i++) {
    const angle = i / 30;
    points.push(100 + 30 * Math.sin(angle), 0, 30 * (1 - Math.cos(angle)));
  }
  return createRoute(new Float32Array(points), 1);
}

const riding = (distanceM: number, speedMps: number, direction: 1 | -1 = 1): RideState => ({
  distanceM,
  speedMps,
  direction,
  riddenM: distanceM,
  lap: 0,
  paused: false,
  gradePct: 0,
  elapsedS: 0,
});

describe("cameraPose", () => {
  it("sits at eye height in the right-hand lane", () => {
    const pose = cameraPose(road(), riding(50, 8));
    expect(pose.position[0]).toBeCloseTo(50, 3);
    expect(pose.position[1]).toBeCloseTo(EYE_HEIGHT_M, 3);
    expect(pose.position[2]).toBeCloseTo(LANE_OFFSET_M, 3); // heading east, right is south (+z)
  });

  it("looks ahead along the road", () => {
    const pose = cameraPose(road(), riding(50, 8));
    expect(pose.lookAt[0]).toBeGreaterThan(pose.position[0] + 5);
    expect(pose.lookAt[2]).toBeCloseTo(LANE_OFFSET_M, 3);
  });

  it("uses the other lane and looks the other way when riding back", () => {
    const pose = cameraPose(road(), riding(50, 8, -1));
    expect(pose.position[2]).toBeCloseTo(-LANE_OFFSET_M, 3);
    expect(pose.lookAt[0]).toBeLessThan(pose.position[0] - 5);
  });

  it("does not lean on a straight", () => {
    expect(cameraPose(road(), riding(50, 12)).rollRad).toBeCloseTo(0, 5);
  });

  it("leans into a right-hand bend, more at speed, and the other way when riding back", () => {
    const slow = cameraPose(road(), riding(130, 4)).rollRad;
    const fast = cameraPose(road(), riding(130, 9)).rollRad;
    expect(slow).toBeGreaterThan(0);
    expect(fast).toBeGreaterThan(slow);
    expect(fast).toBeLessThan(0.3);
    expect(cameraPose(road(), riding(130, 9, -1)).rollRad).toBeCloseTo(-fast, 5);
  });

  it("does not lean when standing still", () => {
    expect(cameraPose(road(), riding(130, 0)).rollRad).toBe(0);
  });

  it("looks on round a loop across the point where it closes", () => {
    // A level circle 400 m round, ridden clockwise.
    const count = 400;
    const radius = count / (2 * Math.PI);
    const samples = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * 2 * Math.PI;
      samples.set([radius * Math.sin(angle), 0, radius * (1 - Math.cos(angle))], i * 3);
    }
    const loop = createRoute(samples, 1, true);
    const before = cameraPose(loop, riding(398, 8));
    const after = cameraPose(loop, riding(2, 8));
    for (const pose of [before, after]) {
      // Looking a good way ahead, not at its own feet as it would at the end of a road.
      expect(Math.hypot(pose.lookAt[0] - pose.position[0], pose.lookAt[2] - pose.position[2])).toBeGreaterThan(10);
    }
    // Four metres apart on the road, and looking the same way to within a couple of degrees.
    const bearing = (pose: typeof before): number => Math.atan2(pose.lookAt[0] - pose.position[0], -(pose.lookAt[2] - pose.position[2]));
    expect(Math.abs(bearing(after) - bearing(before))).toBeLessThan(0.08);
    expect(after.rollRad).toBeCloseTo(before.rollRad, 3);
  });
});
