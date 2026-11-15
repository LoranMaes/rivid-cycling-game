import { describe, expect, it } from "vitest";
import { createRecorder } from "./recorder";

const start = new Date("2026-11-15T16:00:00Z");
const reading = (powerW: number | null, heartRateBpm: number | null = 140, cadenceRpm: number | null = 88) => ({
  powerW,
  heartRateBpm,
  cadenceRpm,
});

describe("ride recorder", () => {
  it("keeps one sample per second of riding", () => {
    const recorder = createRecorder(start);
    // Twenty frames a second for ten seconds, counted in whole frames so rounding cannot drop the last one.
    for (let frame = 0; frame <= 200; frame++) {
      const t = frame / 20;
      recorder.add(t, t * 6, 6, 400 + t, reading(200));
    }
    expect(recorder.samples).toHaveLength(11);
    expect(recorder.samples[0]).toMatchObject({ t: 0, powerW: 200, distanceM: 0, altitudeM: 400 });
    expect(recorder.samples[10]?.t).toBeCloseTo(10, 1);
    expect(recorder.samples[10]?.distanceM).toBeCloseTo(60, 0);
  });

  it("adds up distance ridden out and back, not position on the road", () => {
    const recorder = createRecorder(start);
    recorder.add(0, 0, 5, 400, reading(200));
    recorder.add(1, 100, 5, 405, reading(200));
    recorder.add(2, 40, 5, 402, reading(200));
    expect(recorder.samples.at(-1)?.distanceM).toBe(160);
  });

  it("summarises the ride", () => {
    const recorder = createRecorder(start);
    recorder.add(0, 0, 5, 400, reading(100, 120, 80));
    recorder.add(1, 5, 5, 401, reading(200, 130, 90));
    recorder.add(2, 10, 5, 403, reading(300, 140, 100));
    recorder.add(3, 15, 5, 402, reading(null, null, null));
    const summary = recorder.summary();
    expect(summary.startedAt).toEqual(start);
    expect(summary.elapsedS).toBe(3);
    expect(summary.distanceM).toBe(15);
    expect(summary.climbedM).toBe(3);
    expect(summary.averagePowerW).toBeCloseTo(150, 5); // a missing reading counts as zero
    expect(summary.maxPowerW).toBe(300);
    expect(summary.averageHeartRateBpm).toBeCloseTo(130, 5); // only the seconds that had a reading
    expect(summary.maxHeartRateBpm).toBe(140);
    expect(summary.averageCadenceRpm).toBeCloseTo(90, 5);
    expect(summary.averageSpeedMps).toBeCloseTo(5, 5);
  });

  it("has an empty summary before the ride starts", () => {
    const summary = createRecorder(start).summary();
    expect(summary).toMatchObject({ elapsedS: 0, distanceM: 0, climbedM: 0, averagePowerW: null, maxPowerW: null });
    expect(summary.averageHeartRateBpm).toBeNull();
  });

  it("keeps where each second was ridden when it is told", () => {
    const recorder = createRecorder(new Date("2026-11-15T16:00:00"));
    const reading = { powerW: 200, cadenceRpm: 90, heartRateBpm: 140 };
    recorder.add(0, 0, 5, 400, reading, { latDeg: 13.5, lonDeg: -27.5 });
    recorder.add(1, 5, 5, 400, reading);
    expect(recorder.samples[0]).toMatchObject({ latDeg: 13.5, lonDeg: -27.5 });
    expect(recorder.samples[1]?.latDeg ?? null).toBeNull();
  });
});
