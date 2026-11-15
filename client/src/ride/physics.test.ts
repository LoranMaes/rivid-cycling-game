import { describe, expect, it } from "vitest";
import { DEFAULT_RIDE_PARAMS, type RideParams, steadyStateSpeed, stepSpeed } from "./physics";

const p: RideParams = { ...DEFAULT_RIDE_PARAMS, massKg: 83 };
const kph = (metresPerSecond: number): number => metresPerSecond * 3.6;

/** Speed after riding for `seconds` at a fixed power and gradient. */
function ride(v: number, powerW: number, gradePct: number, seconds: number, dt = 0.02): number {
  for (let i = 0; i < seconds / dt; i++) v = stepSpeed(v, powerW, gradePct, 0, p, dt);
  return v;
}

describe("steadyStateSpeed", () => {
  it("200 W on the flat is about 33.9 km/h", () => {
    const speed = kph(steadyStateSpeed(200, 0, 0, p));
    expect(speed).toBeGreaterThan(33.7);
    expect(speed).toBeLessThan(34.2);
  });

  it("250 W on 7% is about 13.9 km/h", () => {
    const speed = kph(steadyStateSpeed(250, 7, 0, p));
    expect(speed).toBeGreaterThan(13.7);
    expect(speed).toBeLessThan(14.1);
  });

  it("coasting down 5% settles near 49.7 km/h", () => {
    const speed = kph(steadyStateSpeed(0, -5, 0, p));
    expect(speed).toBeGreaterThan(49.2);
    expect(speed).toBeLessThan(50.2);
  });

  it("a headwind lowers speed and a tailwind raises it", () => {
    const still = steadyStateSpeed(200, 0, 0, p);
    expect(steadyStateSpeed(200, 0, 5, p)).toBeLessThan(still);
    expect(steadyStateSpeed(200, 0, -5, p)).toBeGreaterThan(still);
  });

  it("is zero when there is nothing to move the bike", () => {
    expect(steadyStateSpeed(0, 0, 0, p)).toBe(0);
    expect(steadyStateSpeed(0, 5, 0, p)).toBe(0);
  });

  it("a heavier rider climbs slower at the same power", () => {
    expect(steadyStateSpeed(250, 7, 0, { ...p, massKg: 95 })).toBeLessThan(steadyStateSpeed(250, 7, 0, p));
  });
});

describe("stepSpeed", () => {
  it("converges on the steady-state speed", () => {
    const settled = ride(0, 200, 0, 300);
    const expected = steadyStateSpeed(200, 0, 0, p);
    expect(Math.abs(settled - expected) / expected).toBeLessThan(0.01);
  });

  it("a stationary bike on a descent starts rolling", () => {
    expect(ride(0, 0, -5, 2)).toBeGreaterThan(0.5);
  });

  it("a stationary bike on the flat stays put without power", () => {
    expect(ride(0, 0, 0, 5)).toBe(0);
  });

  it("zero power uphill decays to exactly 0 and stays there", () => {
    let v = 8;
    for (let i = 0; i < 6000; i++) {
      v = stepSpeed(v, 0, 5, 0, p, 0.02);
      expect(v).toBeGreaterThanOrEqual(0);
    }
    expect(v).toBe(0);
  });

  it("gives nearly the same answer at different step sizes", () => {
    const fine = ride(0, 220, 2, 60, 0.005);
    const coarse = ride(0, 220, 2, 60, 0.05);
    expect(Math.abs(fine - coarse) / fine).toBeLessThan(0.01);
  });
});
