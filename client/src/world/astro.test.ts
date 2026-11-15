import { describe, expect, it } from "vitest";
import { daysSince2000, moonEcliptic, moonEquatorial, separationDeg, siderealDeg, sunEquatorial, sunLongitude, toHorizontal } from "./astro";

const days = (iso: string): number => daysSince2000(new Date(iso));

describe("daysSince2000", () => {
  it("counts from noon on 1 January 2000", () => {
    expect(days("2000-01-01T12:00:00Z")).toBeCloseTo(0, 9);
    expect(days("2000-01-02T00:00:00Z")).toBeCloseTo(0.5, 9);
    expect(daysSince2000(Date.UTC(2026, 0, 1, 12))).toBeCloseTo(9497, 6);
  });
});

describe("the Sun", () => {
  it("crosses the equator northwards at the March equinox", () => {
    // 20 March 2026, 14:46 UTC.
    expect(sunEquatorial(days("2026-03-20T14:46:00Z")).decDeg).toBeCloseTo(0, 1);
    expect(sunLongitude(days("2026-03-20T14:46:00Z")) % 360).toBeLessThan(0.05);
  });

  it("stands 23.4 degrees north at the June solstice and as far south in December", () => {
    expect(sunEquatorial(days("2026-06-21T08:24:00Z")).decDeg).toBeCloseTo(23.44, 1);
    expect(sunEquatorial(days("2026-12-21T20:50:00Z")).decDeg).toBeCloseTo(-23.44, 1);
  });

  it("is due south and 51.5 degrees up over Greenwich at noon on the equinox", () => {
    // The Sun crosses the Greenwich meridian about seven and a half minutes after 12:00 UTC on that day.
    const sun = toHorizontal(sunEquatorial(days("2026-03-20T12:07:30Z")), days("2026-03-20T12:07:30Z"), 51.48, 0);
    expect(sun.azimuthDeg).toBeCloseTo(180, 0);
    expect(sun.elevationDeg).toBeCloseTo(90 - 51.48, 0);
  });
});

describe("the Moon", () => {
  it("is where the worked example in Meeus' Astronomical Algorithms puts it, within a third of a degree", () => {
    // Example 47.a: 12 April 1992, 0h: longitude 133.17, latitude -3.23, right ascension 134.69, declination +13.77.
    const at = days("1992-04-12T00:00:00Z");
    const ecliptic = moonEcliptic(at);
    expect(Math.abs(ecliptic.longitudeDeg - 133.17)).toBeLessThan(0.33);
    expect(Math.abs(ecliptic.latitudeDeg - -3.23)).toBeLessThan(0.2);
    expect(Math.abs(ecliptic.parallaxDeg - 0.9917)).toBeLessThan(0.01);
    const moon = moonEquatorial(at);
    expect(Math.abs(moon.raDeg - 134.69)).toBeLessThan(0.33);
    expect(Math.abs(moon.decDeg - 13.77)).toBeLessThan(0.2);
  });

  it("stands in front of the Sun during a solar eclipse", () => {
    // The total eclipses of 8 April 2024 (greatest at 18:17 UTC) and 12 August 2026 (17:46 UTC).
    for (const moment of ["2024-04-08T18:17:00Z", "2026-08-12T17:46:00Z"]) {
      expect(separationDeg(sunEquatorial(days(moment)), moonEquatorial(days(moment)))).toBeLessThan(1.2);
    }
  });

  it("stands opposite the Sun during a lunar eclipse", () => {
    // The total lunar eclipse of 14 March 2025, greatest at 06:59 UTC.
    const at = days("2025-03-14T06:59:00Z");
    expect(separationDeg(sunEquatorial(at), moonEquatorial(at))).toBeGreaterThan(179);
  });
});

describe("toHorizontal", () => {
  const at = days("2026-03-20T12:00:00Z");

  it("puts a star on the celestial equator due east as it rises and due west as it sets", () => {
    // What is due south over Greenwich now, and the stars six hours of right ascension either side of it.
    const south = siderealDeg(at, 0);
    const rising = toHorizontal({ raDeg: south + 90, decDeg: 0 }, at, 15, 0);
    const setting = toHorizontal({ raDeg: south - 90, decDeg: 0 }, at, 15, 0);
    expect(rising.elevationDeg).toBeCloseTo(0, 6);
    expect(rising.azimuthDeg).toBeCloseTo(90, 6);
    expect(setting.elevationDeg).toBeCloseTo(0, 6);
    expect(setting.azimuthDeg).toBeCloseTo(270, 6);
  });

  it("puts a star due south at its highest, and the pole as high as the latitude", () => {
    const high = toHorizontal({ raDeg: siderealDeg(at, -24.4), decDeg: -10 }, at, 14.9, -24.4);
    expect(high.azimuthDeg).toBeCloseTo(180, 6);
    expect(high.elevationDeg).toBeCloseTo(90 - 14.9 - 10, 6);
    expect(toHorizontal({ raDeg: 123, decDeg: 90 }, at, 14.9, -24.4).elevationDeg).toBeCloseTo(14.9, 6);
  });
});
