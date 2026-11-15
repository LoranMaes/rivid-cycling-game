import { describe, expect, it } from "vitest";
import { createResolutionGovernor } from "./resolution";

/** Feeds the governor frames of one length for a while; returns how often it changed its mind. */
function run(governor: ReturnType<typeof createResolutionGovernor>, seconds: number, frameMs: number): number {
  let changes = 0;
  for (let t = 0; t < seconds * 1000; t += frameMs) if (governor.frame(frameMs)) changes += 1;
  return changes;
}

describe("resolution governor", () => {
  it("starts at full resolution and stays there while frames are quick", () => {
    const governor = createResolutionGovernor(1.5);
    expect(governor.ratio).toBe(1.5);
    expect(run(governor, 120, 10)).toBe(0);
    expect(governor.ratio).toBe(1.5);
  });

  it("lowers the resolution when frames stay slower than 45 a second", () => {
    const governor = createResolutionGovernor(1.5);
    expect(run(governor, 3, 30)).toBeGreaterThan(0);
    expect(governor.ratio).toBeLessThan(1.5);
  });

  it("keeps lowering while it stays slow, but never below its floor", () => {
    const governor = createResolutionGovernor(1.5, { minRatio: 0.9 });
    run(governor, 120, 40);
    expect(governor.ratio).toBeCloseTo(0.9, 6);
  });

  it("shrugs off a single long frame", () => {
    const governor = createResolutionGovernor(1.5);
    run(governor, 5, 10);
    expect(governor.frame(400)).toBe(false);
    run(governor, 5, 10);
    expect(governor.ratio).toBe(1.5);
  });

  it("leaves frames just inside the target alone", () => {
    const governor = createResolutionGovernor(1.5);
    run(governor, 60, 21); // 47.6 a second
    expect(governor.ratio).toBe(1.5);
  });

  it("tries full resolution again once frames have been quick for a while", () => {
    const governor = createResolutionGovernor(1.5);
    run(governor, 3, 30);
    const lowered = governor.ratio;
    run(governor, 10, 10);
    expect(governor.ratio).toBe(lowered); // not straight away
    run(governor, 120, 10);
    expect(governor.ratio).toBe(1.5);
  });

  it("waits longer before each new attempt when raising the resolution keeps failing", () => {
    const governor = createResolutionGovernor(1.5);
    run(governor, 3, 30);
    const lowered = governor.ratio;
    /** Quick at the lowered resolution, slow at anything higher; returns the seconds until it next tries higher. */
    const secondsUntilNextAttempt = (): number => {
      let seconds = 0;
      while (governor.ratio <= lowered + 1e-9) {
        governor.frame(10);
        seconds += 0.01;
        if (seconds > 600) throw new Error("it never tried again");
      }
      while (governor.ratio > lowered + 1e-9) governor.frame(30); // too slow up here: it comes back down
      return seconds;
    };
    const first = secondsUntilNextAttempt();
    const second = secondsUntilNextAttempt();
    const third = secondsUntilNextAttempt();
    expect(second).toBeGreaterThan(first * 1.5);
    expect(third).toBeGreaterThan(second * 1.5);
  });

  it("still comes back when the odd slow frame turns up among quick ones", () => {
    const governor = createResolutionGovernor(1.5);
    run(governor, 3, 30);
    expect(governor.ratio).toBeLessThan(1.5);
    // Five minutes of quick frames with one slow one every fifteen seconds.
    for (let spell = 0; spell < 20; spell++) {
      run(governor, 15, 10);
      governor.frame(25);
    }
    expect(governor.ratio).toBe(1.5);
  });

  it("does not come back while every other frame is slow", () => {
    const governor = createResolutionGovernor(1.5, { minRatio: 1.2 });
    run(governor, 10, 30);
    expect(governor.ratio).toBeCloseTo(1.2, 6);
    for (let i = 0; i < 20_000; i++) governor.frame(i % 2 === 0 ? 16.7 : 33.3);
    expect(governor.ratio).toBeCloseTo(1.2, 6);
  });
});
