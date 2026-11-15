import { describe, expect, it } from "vitest";
import { elevationProfile, routeOutline, summariseRoute } from "./profile";
import { createRoute } from "./route";
import { createRideStats, HISTORY_SECONDS } from "./stats";

/** 1 km east, climbing 5%, starting 400 m above the sea. */
function climb(): ReturnType<typeof createRoute> {
  const samples = new Float32Array(1001 * 3);
  for (let i = 0; i <= 1000; i++) samples.set([i, 400 + i * 0.05, 0], i * 3);
  return createRoute(samples, 1);
}

const sample = (powerW: number | null, heartRateBpm: number | null = null) => ({ powerW, heartRateBpm });

describe("ride stats", () => {
  it("adds up the distance ridden, out and back", () => {
    const stats = createRideStats();
    stats.update(0, 0, 400, sample(200));
    stats.update(10, 300, 415, sample(200));
    stats.update(20, 100, 405, sample(200));
    expect(stats.snapshot().riddenM).toBe(500);
  });

  it("counts only the climbing as elevation gained", () => {
    const stats = createRideStats();
    stats.update(0, 0, 400, sample(200));
    stats.update(10, 300, 415, sample(200));
    stats.update(20, 100, 405, sample(200));
    stats.update(30, 200, 410, sample(200));
    expect(stats.snapshot().climbedM).toBe(20);
  });

  it("averages power over the time ridden, counting no reading as zero", () => {
    const stats = createRideStats();
    stats.update(0, 0, 400, sample(200));
    stats.update(10, 50, 400, sample(200));
    stats.update(20, 100, 400, sample(null));
    expect(stats.snapshot().averagePowerW).toBeCloseTo(100, 5);
    expect(createRideStats().snapshot().averagePowerW).toBeNull();
  });

  it("keeps one history point per second", () => {
    const stats = createRideStats();
    for (let t = 0; t <= 5; t += 0.1) stats.update(t, t * 5, 400, sample(150 + t, 120));
    const history = stats.snapshot().history;
    expect(history.length).toBe(6);
    expect(history[0]).toMatchObject({ t: 0, powerW: 150, heartRateBpm: 120 });
    expect(history.at(-1)?.t).toBeCloseTo(5, 1);
  });

  it("forgets history older than the window", () => {
    const stats = createRideStats();
    for (let t = 0; t <= HISTORY_SECONDS + 60; t += 1) stats.update(t, t * 5, 400, sample(200));
    const history = stats.snapshot().history;
    expect(history.length).toBe(HISTORY_SECONDS);
    expect(history.at(-1)?.t).toBe(HISTORY_SECONDS + 60);
  });

  it("hands out a copy, so a later update cannot change a snapshot", () => {
    const stats = createRideStats();
    stats.update(0, 0, 400, sample(200));
    const before = stats.snapshot();
    stats.update(5, 50, 410, sample(250));
    expect(before.history).toHaveLength(1);
    expect(before.riddenM).toBe(0);
  });
});

describe("elevationProfile", () => {
  it("samples the route's height from start to end", () => {
    const profile = elevationProfile(climb(), 11);
    expect(profile.points).toHaveLength(11);
    expect(profile.points[0]).toMatchObject({ distanceM: 0, elevationM: 400 });
    expect(profile.points[5]?.gradePct).toBeCloseTo(5, 2);
    expect(profile.points[10]?.distanceM).toBe(1000);
    expect(profile.points[10]?.elevationM).toBeCloseTo(450, 3);
    expect(profile.minM).toBe(400);
    expect(profile.maxM).toBeCloseTo(450, 3);
  });
});

describe("routeOutline", () => {
  it("fits the route into a unit square, north up, keeping its shape", () => {
    const outline = routeOutline(climb(), 5);
    expect(outline).toHaveLength(5);
    // The road runs east: x spans the square, y sits in the middle.
    expect(outline[0]?.x).toBeCloseTo(0, 5);
    expect(outline[4]?.x).toBeCloseTo(1, 5);
    expect(outline.every((p) => Math.abs(p.y - 0.5) < 1e-5)).toBe(true);
  });

  it("places a distance along the route on the outline", () => {
    const route = climb();
    const outline = routeOutline(route, 5);
    expect(outline[2]?.distanceM).toBe(500);
  });
});

describe("summariseRoute", () => {
  it("gives the facts a rider wants before starting", () => {
    const summary = summariseRoute(climb(), "climb", "Rim road");
    expect(summary.name).toBe("Rim road");
    expect(summary.lengthM).toBe(1000);
    expect(summary.climbM).toBeCloseTo(50, 2);
    expect(summary.averageGradePct).toBeCloseTo(5, 2);
    expect(summary.maxGradePct).toBeCloseTo(5, 1);
    expect(summary.profile.points.length).toBeGreaterThan(50);
  });
});
