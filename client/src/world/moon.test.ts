import { describe, expect, it } from "vitest";
import { describeMoon, isMoonlit, islandMoon, moonAt, moonBrightness, moonDirection } from "./moon";
import { islandSun, sunAt, sunDirection } from "./sun";

const at = (iso: string) => moonAt(new Date(iso));

describe("moonAt: the real Moon over Fogo", () => {
  it("is full on 24 November 2026 and new on 9 November 2026", () => {
    const full = at("2026-11-24T14:53:00Z");
    expect(full.illumination).toBeGreaterThan(0.995);
    expect(full.phase).toBeCloseTo(0.5, 2);
    const dark = at("2026-11-09T07:02:00Z");
    expect(dark.illumination).toBeLessThan(0.005);
    expect(Math.min(dark.phase, 1 - dark.phase)).toBeLessThan(0.01);
  });

  it("is half lit a week after new Moon, and waxing", () => {
    const quarter = at("2026-11-17T11:48:00Z");
    expect(quarter.illumination).toBeGreaterThan(0.45);
    expect(quarter.illumination).toBeLessThan(0.55);
    expect(quarter.phase).toBeCloseTo(0.25, 1);
  });

  it("rises in the east as the sun sets when it is full", () => {
    // Sunset on the island on 24 November 2026 is at about 18:00 island time, 19:00 UTC.
    const dusk = new Date("2026-11-24T19:00:00Z");
    const moon = moonAt(dusk);
    expect(Math.abs(sunAt(dusk).elevationDeg)).toBeLessThan(3);
    expect(Math.abs(moon.elevationDeg)).toBeLessThan(8);
    expect(moon.azimuthDeg).toBeGreaterThan(50);
    expect(moon.azimuthDeg).toBeLessThan(90);
    // Six hours later it is high in the sky.
    expect(at("2026-11-25T01:00:00Z").elevationDeg).toBeGreaterThan(60);
  });

  it("stands high at dusk at first quarter, and its lit side faces the sun that has just set", () => {
    const dusk = new Date("2026-11-17T19:30:00Z");
    const moon = moonAt(dusk);
    expect(moon.elevationDeg).toBeGreaterThan(45);
    const toSun = sunDirection(sunAt(dusk));
    const toMoon = moonDirection(moon);
    const apart = Math.acos(toSun[0] * toMoon[0] + toSun[1] * toMoon[1] + toSun[2] * toMoon[2]) * (180 / Math.PI);
    expect(apart).toBeGreaterThan(80);
    expect(apart).toBeLessThan(100);
  });

  it("is in the sky by day around new Moon, close to the sun", () => {
    const noon = new Date("2026-11-09T13:30:00Z");
    const moon = moonAt(noon);
    expect(moon.elevationDeg).toBeGreaterThan(40);
    expect(Math.abs(moon.elevationDeg - sunAt(noon).elevationDeg)).toBeLessThan(8);
  });
});

describe("islandMoon", () => {
  it("is the Moon of this very moment when following the island's clock", () => {
    const now = new Date("2026-11-24T23:00:00Z");
    expect(islandMoon(now, "clock")).toEqual(moonAt(now));
  });

  it("is tonight's Moon for a fixed Night, with tonight's shape", () => {
    const morning = new Date("2026-11-24T10:00:00Z");
    const moon = islandMoon(morning, "night");
    expect(moon.illumination).toBeGreaterThan(0.98);
    expect(moon.elevationDeg).toBeGreaterThan(40);
    expect(islandSun(morning, "night").elevationDeg).toBeLessThan(-30);
  });
});

describe("moonBrightness", () => {
  const moon = { azimuthDeg: 120, elevationDeg: 50, illumination: 1, phase: 0.5 };

  it("is 1 for a full Moon, nothing for a new one or one that is down", () => {
    expect(moonBrightness(moon)).toBe(1);
    expect(moonBrightness({ ...moon, illumination: 0 })).toBe(0);
    expect(moonBrightness({ ...moon, elevationDeg: -2 })).toBe(0);
  });

  it("gives a half Moon well under half the light", () => {
    const half = moonBrightness({ ...moon, illumination: 0.5 });
    expect(half).toBeLessThan(0.4);
    expect(half).toBeGreaterThan(0.1);
  });
});

describe("words for the Moon", () => {
  it("names its shape", () => {
    expect(describeMoon(at("2026-11-24T14:53:00Z"))).toBe("Full moon");
    expect(describeMoon(at("2026-11-09T07:02:00Z"))).toBe("New moon");
    expect(describeMoon(at("2026-11-17T11:48:00Z"))).toBe("First quarter");
    expect(describeMoon(at("2026-12-01T06:00:00Z"))).toBe("Last quarter");
  });

  it("says whether there is enough of it to see by", () => {
    expect(isMoonlit({ azimuthDeg: 0, elevationDeg: 40, illumination: 0.9, phase: 0.45 })).toBe(true);
    expect(isMoonlit({ azimuthDeg: 0, elevationDeg: -4, illumination: 0.9, phase: 0.45 })).toBe(false);
    expect(isMoonlit({ azimuthDeg: 0, elevationDeg: 40, illumination: 0.1, phase: 0.1 })).toBe(false);
  });
});

describe("moonDirection", () => {
  it("uses the world's axes: x east, y up, z south", () => {
    const [x, y, z] = moonDirection({ azimuthDeg: 90, elevationDeg: 0 });
    expect(x).toBeCloseTo(1, 6);
    expect(y).toBeCloseTo(0, 6);
    expect(z).toBeCloseTo(0, 6);
  });
});
