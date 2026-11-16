import { describe, expect, it } from "vitest";
import {
  airSpeedMps,
  approach,
  birdActivity,
  chainBrightnessHz,
  chainLevel,
  chainMeshHz,
  clamp01,
  crankRpm,
  exposure,
  freewheelLevel,
  freewheelTickHz,
  gustDepth,
  highlandLevel,
  insectLevel,
  musicIntensity,
  padCutoffHz,
  pedalling,
  rainDropLevel,
  rainHissLevel,
  seaLevel,
  smoothstep,
  standingStill,
  strokeDepth,
  strokeHz,
  tyreCentreHz,
  tyreLevel,
  volumeToGain,
  wetSprayLevel,
  windCutoffHz,
  windLevel,
} from "./mappings";

/** True when f never falls as x goes up through the samples. */
function rises(f: (x: number) => number, from: number, to: number): boolean {
  let before = f(from);
  for (let i = 1; i <= 100; i++) {
    const now = f(from + ((to - from) * i) / 100);
    if (now < before - 1e-12) return false;
    before = now;
  }
  return true;
}

describe("helpers", () => {
  it("clamps and eases", () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
    expect(smoothstep(2, 4, 1)).toBe(0);
    expect(smoothstep(2, 4, 5)).toBe(1);
    expect(smoothstep(2, 4, 3)).toBeCloseTo(0.5);
  });

  it("approaches a target at the pace of its time constant, whatever the frame rate", () => {
    let coarse = 0;
    for (let i = 0; i < 10; i++) coarse = approach(coarse, 1, 0.1, 2);
    let fine = 0;
    for (let i = 0; i < 1000; i++) fine = approach(fine, 1, 0.001, 2);
    expect(coarse).toBeCloseTo(fine, 6);
    expect(coarse).toBeCloseTo(1 - Math.exp(-0.5), 6);
    expect(approach(0.3, 1, 0, 2)).toBe(0.3);
  });
});

describe("air and tyres", () => {
  it("is silent standing still in still air and grows with speed", () => {
    expect(windLevel(airSpeedMps(0, 0))).toBe(0);
    expect(rises((v) => windLevel(airSpeedMps(v, 0)), 0, 25)).toBe(true);
    // Twice the speed is well over twice the rush...
    expect(windLevel(airSpeedMps(16.7, 0))).toBeGreaterThan(2.2 * windLevel(airSpeedMps(8.3, 0)));
    expect(windLevel(airSpeedMps(16.7, 0))).toBeCloseTo(1, 2);
  });

  it("bends over at the top, so a long fast descent is not a roar", () => {
    // ...but from 60 to 90 km/h it gains less than from 30 to 60, and it never passes about one and a half.
    const gainLow = windLevel(16.7) / windLevel(8.35);
    const gainHigh = windLevel(25) / windLevel(16.7);
    expect(gainHigh).toBeLessThan(gainLow * 0.7);
    expect(windLevel(25)).toBeLessThan(1.6);
    expect(windLevel(100)).toBeLessThan(1.6);
    expect(windLevel(8.35) / windLevel(16.7)).toBeGreaterThan(0.38);
  });

  it("lets real wind be heard, even standing still", () => {
    expect(windLevel(airSpeedMps(0, 10))).toBeGreaterThan(0);
    expect(airSpeedMps(8, 10)).toBeGreaterThan(airSpeedMps(8, 0));
    expect(gustDepth(12)).toBeGreaterThan(gustDepth(0));
    expect(gustDepth(0)).toBeGreaterThan(0);
    expect(gustDepth(100)).toBeLessThan(1);
  });

  it("opens the air's tone as it speeds up, within hearing", () => {
    expect(rises(windCutoffHz, 0, 30)).toBe(true);
    expect(windCutoffHz(0)).toBeGreaterThan(100);
    expect(windCutoffHz(40)).toBeLessThan(6000);
  });

  it("raises the tyres' hiss with speed, and the spray on a wet road", () => {
    expect(tyreLevel(0)).toBe(0);
    expect(rises(tyreLevel, 0, 25)).toBe(true);
    expect(rises(tyreCentreHz, 0, 25)).toBe(true);
    expect(wetSprayLevel(10, 0)).toBe(0);
    expect(wetSprayLevel(0, 1)).toBe(0);
    expect(wetSprayLevel(10, 1)).toBeGreaterThan(wetSprayLevel(10, 0.3));
  });
});

describe("drivetrain", () => {
  it("takes the cadence when there is one, and guesses from power when there is not", () => {
    expect(crankRpm(90, 200)).toBe(90);
    expect(crankRpm(0, 200)).toBe(0);
    expect(crankRpm(-5, 200)).toBe(0);
    expect(crankRpm(null, 200)).toBeGreaterThan(60);
    expect(crankRpm(null, 0)).toBe(0);
    expect(crankRpm(null, null)).toBe(0);
  });

  it("crossfades between pedalling and coasting", () => {
    expect(pedalling(0)).toBe(0);
    expect(pedalling(90)).toBe(1);
    expect(rises(pedalling, 0, 120)).toBe(true);
  });

  it("runs the chain at the rate its links meet the chainring", () => {
    expect(chainMeshHz(60)).toBeCloseTo(chainMeshHz(120) / 2);
    expect(chainMeshHz(90)).toBeGreaterThan(40);
    expect(chainMeshHz(90)).toBeLessThan(90);
    expect(strokeHz(90)).toBeCloseTo(3); // two pedal strokes a turn
  });

  it("makes the chain louder and brighter with effort, and silent when coasting", () => {
    expect(chainLevel(0, 300)).toBe(0);
    expect(chainLevel(90, 300)).toBeGreaterThan(chainLevel(90, 100));
    expect(chainLevel(90, null)).toBeGreaterThan(0);
    expect(chainLevel(90, 2000)).toBeLessThanOrEqual(1);
    expect(rises((w) => chainBrightnessHz(w), 0, 600)).toBe(true);
    expect(rises((w) => strokeDepth(w), 0, 600)).toBe(true);
    expect(strokeDepth(2000)).toBeLessThan(1);
  });

  it("ticks the freewheel with the wheel, only when coasting and moving", () => {
    expect(freewheelTickHz(10)).toBeCloseTo(2 * freewheelTickHz(5));
    expect(freewheelTickHz(16.7)).toBeGreaterThan(100);
    expect(freewheelLevel(0, 0)).toBe(0);
    expect(freewheelLevel(8, 1)).toBe(0);
    expect(freewheelLevel(8, 0)).toBeGreaterThan(0.5);
    // The fast descent's wind covers it: it eases off a little rather than buzzing louder.
    expect(freewheelLevel(17, 0)).toBeLessThan(freewheelLevel(6, 0));
    expect(freewheelLevel(17, 0)).toBeGreaterThan(0.3);
  });
});

describe("the place", () => {
  it("hears the sea by the coast and not inland", () => {
    expect(seaLevel(0)).toBe(0);
    expect(seaLevel(1)).toBe(1);
    expect(seaLevel(5)).toBe(1);
    expect(rises(seaLevel, 0, 1)).toBe(true);
  });

  it("has birds by day and insects by night, both quieter in rain", () => {
    expect(birdActivity(0, 0)).toBe(1);
    expect(birdActivity(1, 0)).toBe(0);
    expect(birdActivity(0, 1)).toBeLessThan(0.3);
    expect(insectLevel(0, 0)).toBe(0);
    expect(insectLevel(1, 0)).toBe(1);
    expect(insectLevel(1, 1)).toBeLessThan(insectLevel(1, 0));
    // Dusk never has both at full.
    expect(birdActivity(0.5, 0) + insectLevel(0.5, 0)).toBeLessThan(1);
  });

  it("takes inland to mean high when no altitude is given", () => {
    expect(exposure(1, undefined)).toBe(0);
    expect(exposure(0, undefined)).toBe(1);
    expect(exposure(0, 0.25)).toBe(0.25);
    expect(exposure(1, 2)).toBe(1);
  });

  it("blows over open ground high up, harder with wind", () => {
    expect(highlandLevel(0, 10)).toBe(0);
    expect(highlandLevel(1, 0)).toBeGreaterThan(0);
    expect(highlandLevel(1, 10)).toBeGreaterThan(highlandLevel(1, 0));
    expect(highlandLevel(1, 100)).toBeLessThanOrEqual(1);
  });

  it("rains in proportion", () => {
    expect(rainHissLevel(0)).toBe(0);
    expect(rainDropLevel(0)).toBe(0);
    expect(rises(rainHissLevel, 0, 1)).toBe(true);
    expect(rises(rainDropLevel, 0, 1)).toBe(true);
    expect(rainHissLevel(1)).toBe(1);
    expect(rainDropLevel(1)).toBe(1);
    // A light shower is mostly single drops; the steady hiss comes with heavier rain.
    expect(rainDropLevel(0.15)).toBeGreaterThan(rainHissLevel(0.15));
  });
});

describe("music", () => {
  it("is calm when coasting on the flat", () => {
    expect(musicIntensity(0, 0, 250)).toBe(0);
    expect(musicIntensity(null, -6, 250)).toBe(0);
  });

  it("rises with effort relative to what the rider can hold", () => {
    expect(rises((w) => musicIntensity(w, 0, 250), 0, 500)).toBe(true);
    expect(musicIntensity(250, 0, 250)).toBeGreaterThan(0.7);
    expect(musicIntensity(120, 0, 250)).toBeLessThan(0.25);
    expect(musicIntensity(200, 0, 150)).toBeGreaterThan(musicIntensity(200, 0, 300));
  });

  it("rises with the gradient even at an easy effort", () => {
    expect(rises((g) => musicIntensity(120, g, 250), -10, 15)).toBe(true);
    expect(musicIntensity(120, 9, 250)).toBeGreaterThan(0.6);
    expect(musicIntensity(400, 12, 250)).toBeLessThanOrEqual(1);
  });

  it("brightens the pad with intensity and darkens it at night", () => {
    expect(rises((i) => padCutoffHz(i, 0), 0, 1)).toBe(true);
    expect(padCutoffHz(0.5, 1)).toBeLessThan(padCutoffHz(0.5, 0));
    expect(padCutoffHz(0, 1)).toBeGreaterThan(200);
    expect(padCutoffHz(1, 0)).toBeLessThan(5000);
  });

  it("turns a volume slider into a gain that sounds even along its travel", () => {
    expect(volumeToGain(0)).toBe(0);
    expect(volumeToGain(1)).toBe(1);
    expect(volumeToGain(2)).toBe(1);
    expect(volumeToGain(-1)).toBe(0);
    expect(volumeToGain(0.5)).toBeCloseTo(0.25);
  });
});

describe("standingStill", () => {
  it("is the same place with a bike that does not move and legs that do not turn", () => {
    const riding = { speedMps: 11, cadenceRpm: 92, powerW: 240, gradePct: 3, paused: true, coast: 0.7, rain: 0.4, windMps: 6, night: 1, altitude: 0.2, event: null };
    expect(standingStill(riding)).toEqual({ ...riding, speedMps: 0, cadenceRpm: 0, powerW: 0 });
    // The reading given is left as it was.
    expect(riding.speedMps).toBe(11);
  });
});
