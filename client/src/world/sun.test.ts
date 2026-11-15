import { describe, expect, it } from "vitest";
import { describeLight, islandSun, LOWEST_SUN_DEG, sunDirection, sunPosition, TIMES_OF_DAY } from "./sun";

const EQUINOX = 81; // 22 March
const at = (hours: number, month = 2, day = 21): Date => new Date(2026, month, day, Math.floor(hours), Math.round((hours % 1) * 60));

describe("sunPosition", () => {
  it("stands high in the south at noon on the equinox, 15 degrees north of the equator", () => {
    const sun = sunPosition(12, EQUINOX, 15);
    expect(sun.elevationDeg).toBeCloseTo(75, 0);
    expect(sun.azimuthDeg).toBeCloseTo(180, 0);
  });

  it("is in the east in the morning and in the west in the afternoon", () => {
    const morning = sunPosition(8, EQUINOX, 15);
    const afternoon = sunPosition(16, EQUINOX, 15);
    expect(morning.azimuthDeg).toBeGreaterThan(70);
    expect(morning.azimuthDeg).toBeLessThan(120);
    expect(afternoon.azimuthDeg).toBeGreaterThan(240);
    expect(afternoon.azimuthDeg).toBeLessThan(290);
    expect(morning.elevationDeg).toBeCloseTo(afternoon.elevationDeg, 3);
  });

  it("is below the horizon at night", () => {
    expect(sunPosition(23, EQUINOX, 15).elevationDeg).toBeLessThan(0);
  });

  it("passes north of overhead in midsummer and well to the south in midwinter", () => {
    expect(sunPosition(12, 172, 15).azimuthDeg % 360).toBeLessThan(1); // due north
    expect(sunPosition(12, 355, 15).elevationDeg).toBeCloseTo(90 - 15 - 23.4, 0);
  });
});

describe("sunDirection", () => {
  it("points east, south and up in the world's axes (x east, y up, z south)", () => {
    const close = (a: number[], b: number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i] ?? 0, 6));
    close(sunDirection({ azimuthDeg: 90, elevationDeg: 0 }), [1, 0, 0]);
    close(sunDirection({ azimuthDeg: 180, elevationDeg: 0 }), [0, 0, 1]);
    close(sunDirection({ azimuthDeg: 0, elevationDeg: 90 }), [0, 1, 0]);
  });
});

describe("islandSun", () => {
  it("follows the clock by day", () => {
    const expected = sunPosition(15.5, 80, 15);
    const sun = islandSun(at(15.5), "clock");
    expect(sun.elevationDeg).toBeCloseTo(expected.elevationDeg, 0);
    expect(sun.azimuthDeg).toBeCloseTo(expected.azimuthDeg, 0);
  });

  it("holds the last light of the evening through the night: low in the west, never dark", () => {
    for (const hours of [18.5, 20, 23.5]) {
      const sun = islandSun(at(hours), "clock");
      expect(sun.elevationDeg).toBeCloseTo(LOWEST_SUN_DEG, 3);
      expect(sun.azimuthDeg).toBeGreaterThan(240);
      expect(sun.azimuthDeg).toBeLessThan(300);
    }
  });

  it("holds the first light of the morning before dawn: low in the east", () => {
    for (const hours of [0.5, 4, 5.9]) {
      const sun = islandSun(at(hours), "clock");
      expect(sun.elevationDeg).toBeCloseTo(LOWEST_SUN_DEG, 3);
      expect(sun.azimuthDeg).toBeGreaterThan(60);
      expect(sun.azimuthDeg).toBeLessThan(120);
    }
  });

  it("moves without a jump as the evening light takes over", () => {
    const before = islandSun(at(17.5), "clock");
    const after = islandSun(at(17.75), "clock");
    expect(Math.abs(after.elevationDeg - before.elevationDeg)).toBeLessThan(5);
    expect(Math.abs(after.azimuthDeg - before.azimuthDeg)).toBeLessThan(5);
  });

  it("can be set to a fixed time of day whatever the clock says", () => {
    const night = at(23);
    expect(islandSun(night, "midday").elevationDeg).toBeGreaterThan(55);
    expect(islandSun(night, "morning").azimuthDeg).toBeLessThan(140);
    expect(islandSun(night, "sunset").elevationDeg).toBeCloseTo(LOWEST_SUN_DEG, 3);
    expect(islandSun(night, "afternoon").elevationDeg).toBeGreaterThan(12);
    expect(islandSun(night, "afternoon").elevationDeg).toBeLessThan(35);
    expect(Object.keys(TIMES_OF_DAY)).toEqual(["clock", "morning", "midday", "afternoon", "sunset"]);
  });
});

describe("describeLight", () => {
  it("names the light on the island in a few words", () => {
    expect(describeLight(islandSun(at(4), "clock"))).toBe("First light");
    expect(describeLight(islandSun(at(8), "clock"))).toBe("Morning sun");
    expect(describeLight(islandSun(at(12.5), "clock"))).toBe("Midday sun");
    expect(describeLight(islandSun(at(15.5), "clock"))).toBe("Afternoon sun");
    expect(describeLight(islandSun(at(17.2), "clock"))).toBe("Golden hour");
    expect(describeLight(islandSun(at(22), "clock"))).toBe("Last light");
  });
});
