import { describe, expect, it } from "vitest";
import { describeConditions, islandConditions } from "./conditions";
import { moonAt } from "./moon";
import { sunAt } from "./sun";
import { CLEAR_SKY, WEATHER_PRESETS } from "./weather";

// 24 November 2026: a full Moon. Midnight on the island is 01:00 UTC.
const midnight = new Date("2026-11-25T01:00:00Z");
const afternoon = new Date("2026-11-24T16:00:00Z");

describe("islandConditions", () => {
  it("is the real sun and Moon over the island when following its clock", () => {
    const now = islandConditions(midnight, "clock");
    expect(now.sun).toEqual(sunAt(midnight));
    expect(now.moon).toEqual(moonAt(midnight));
    expect(now.sun.elevationDeg).toBeLessThan(-40);
    expect(now.moon?.elevationDeg).toBeGreaterThan(50);
    expect(now.weather).toBe(CLEAR_SKY);
  });

  it("passes the weather on and keeps a running clock for the clouds", () => {
    const rain = WEATHER_PRESETS.rain.weather;
    const first = islandConditions(afternoon, "clock", rain);
    const next = islandConditions(new Date(afternoon.getTime() + 2000), "clock", rain);
    expect(first.weather).toBe(rain);
    expect((next.timeS ?? 0) - (first.timeS ?? 0)).toBeCloseTo(2, 6);
  });

  it("shows a fixed time of day whatever the hour, with that day's Moon, and the clouds still drift", () => {
    const fixed = islandConditions(midnight, "midday");
    expect(fixed.sun.elevationDeg).toBeGreaterThan(50);
    const night = islandConditions(afternoon, "night");
    expect(night.sun.elevationDeg).toBeLessThan(-30);
    expect(night.moon?.illumination).toBeGreaterThan(0.98);
    const later = islandConditions(new Date(afternoon.getTime() + 60_000), "night");
    expect(later.sun).toEqual(night.sun);
    expect((later.timeS ?? 0) - (night.timeS ?? 0)).toBeCloseTo(60, 6);
  });
});

describe("describeConditions", () => {
  it("names the light, and the weather when there is any", () => {
    expect(describeConditions(midnight, "clock")).toBe("Moonlit night");
    expect(describeConditions(midnight, "clock", WEATHER_PRESETS.rain.weather)).toBe("Moonlit night, heavy rain");
    expect(describeConditions(afternoon, "clock", WEATHER_PRESETS.cloudy.weather)).toBe("Afternoon sun, a few clouds");
    // 9 November 2026 is a new Moon.
    expect(describeConditions(new Date("2026-11-10T01:00:00Z"), "clock", WEATHER_PRESETS.overcast.weather)).toBe("Night, overcast");
    expect(describeConditions(midnight, "sunset")).toBe("Last light");
  });
});
