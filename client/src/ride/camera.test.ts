import { describe, expect, it } from "vitest";
import { cameraPose, carryOver, easeFrom, EYE_HEIGHT_M, LANE_OFFSET_M } from "./camera";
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

  it("keeps to the right for the way it is going, so a rider coming back is on the other side of the road", () => {
    const out = cameraPose(road(), riding(50, 8, 1));
    const back = cameraPose(road(), riding(50, 8, -1));
    expect(out.position[2]).toBeCloseTo(LANE_OFFSET_M, 3);
    expect(back.position[2]).toBeCloseTo(-LANE_OFFSET_M, 3);
    // And looks the way it rides: west.
    expect(back.lookAt[0]).toBeLessThan(back.position[0] - 5);
    expect(back.lookAt[2]).toBeCloseTo(-LANE_OFFSET_M, 3);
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

describe("looking down at the bars", () => {
  it("looks at the road surface closer in when asked, which tips the view down", () => {
    const ahead = cameraPose(road(), riding(50, 8));
    const down = cameraPose(road(), riding(50, 8), { aheadM: 10, heightM: 0 });
    const pitch = (pose: typeof ahead): number =>
      Math.atan2(pose.lookAt[1] - pose.position[1], Math.hypot(pose.lookAt[0] - pose.position[0], pose.lookAt[2] - pose.position[2]));
    expect((pitch(down) * 180) / Math.PI).toBeCloseTo(-9.1, 0);
    expect(pitch(ahead)).toBeGreaterThan(pitch(down));
    // The eye itself does not move.
    expect(down.position).toEqual(ahead.position);
  });
});

describe("changing roads", () => {
  const before = { position: [10, 2, 5] as [number, number, number], lookAt: [20, 1.5, 9] as [number, number, number], rollRad: 0.1 };
  const after = { position: [10.6, 2.1, 5.4] as [number, number, number], lookAt: [22, 1.4, 6] as [number, number, number], rollRad: -0.05 };
  const carried = carryOver(before, after);
  const close = (a: number[], b: number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i] ?? 0, 6));

  it("starts from exactly where the eye was and where it looked", () => {
    const pose = easeFrom(after, carried, 0);
    close(pose.position, before.position);
    close(pose.lookAt, before.lookAt);
    expect(pose.rollRad).toBeCloseTo(before.rollRad, 6);
  });

  it("ends exactly on the new road's own view", () => {
    for (const since of [1.5, 4]) {
      const pose = easeFrom(after, carried, since);
      close(pose.position, after.position);
      close(pose.lookAt, after.lookAt);
      expect(pose.rollRad).toBeCloseTo(after.rollRad, 6);
    }
  });

  it("moves across steadily in between, without overshooting", () => {
    let last = before.lookAt[2];
    for (let since = 0.1; since <= 1.5; since += 0.1) {
      const z = easeFrom(after, carried, since).lookAt[2];
      expect(z).toBeLessThanOrEqual(last + 1e-9);
      expect(z).toBeGreaterThanOrEqual(after.lookAt[2] - 1e-9);
      last = z;
    }
  });

  it("starts and ends gently: no sudden swing at either end", () => {
    const step = (from: number): number => Math.abs(easeFrom(after, carried, from + 0.05).lookAt[2] - easeFrom(after, carried, from).lookAt[2]);
    expect(step(0)).toBeLessThan(step(0.7) * 0.3);
    expect(step(1.4)).toBeLessThan(step(0.7) * 0.3);
  });

  it("follows the new road as it moves on, not the view at the moment of changing", () => {
    const later = { ...after, position: [14, 2.3, 4] as [number, number, number] };
    close(easeFrom(later, carried, 5).position, later.position);
  });
});
