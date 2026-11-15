import { describe, expect, it } from "vitest";
import {
  describeLight,
  heldSunAt,
  islandClock,
  islandInstant,
  islandSun,
  islandSunAt,
  LOWEST_SUN_DEG,
  solarInstant,
  sunAt,
  sunDirection,
  sunPosition,
  TIMES_OF_DAY,
} from "./sun";

const EQUINOX = 81; // 22 March
/** A moment given as the island's own clock reads it (an hour behind UTC). */
const islandTime = (hours: number, month = 2, day = 21): Date =>
  new Date(Date.UTC(2026, month, day, Math.floor(hours) + 1, Math.round((hours % 1) * 60)));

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

describe("islandClock", () => {
  it("reads an hour behind UTC, whatever the clock of the machine it runs on", () => {
    expect(islandClock(new Date("2026-06-10T15:30:00Z"))).toEqual({ hours: 14.5, dayOfYear: 161, year: 2026 });
  });

  it("is still on the last day of the old year half an hour into the new one in UTC", () => {
    expect(islandClock(new Date("2026-01-01T00:30:00Z"))).toEqual({ hours: 23.5, dayOfYear: 365, year: 2025 });
  });
});

describe("sunAt: the real sun over Fogo", () => {
  it("sets a little before seven in the evening, island time, at the March equinox", () => {
    expect(sunAt(islandTime(18.5, 2, 20)).elevationDeg).toBeGreaterThan(0);
    expect(sunAt(islandTime(19.1, 2, 20)).elevationDeg).toBeLessThan(0);
    expect(sunAt(islandTime(18.75, 2, 20)).azimuthDeg).toBeCloseTo(270, 0);
  });

  it("sets at about six in the evening in mid November and after seven in late June", () => {
    expect(sunAt(islandTime(17.5, 10, 15)).elevationDeg).toBeGreaterThan(3);
    expect(sunAt(islandTime(18.5, 10, 15)).elevationDeg).toBeLessThan(-3);
    expect(sunAt(islandTime(19, 5, 25)).elevationDeg).toBeGreaterThan(0);
    expect(sunAt(islandTime(19.5, 5, 25)).elevationDeg).toBeLessThan(0);
  });

  it("is highest about forty minutes after twelve by the island's clock, because Fogo lies west of its time zone", () => {
    const heights = [12, 12.35, 12.7, 13.05, 13.4].map((hours) => sunAt(islandTime(hours, 2, 20)).elevationDeg);
    expect(Math.max(...heights)).toBe(heights[2]);
    expect(heights[2]).toBeCloseTo(90 - 14.9, 0);
  });

  it("is far below the horizon in the middle of the night", () => {
    expect(sunAt(islandTime(1, 2, 20)).elevationDeg).toBeLessThan(-60);
  });
});

describe("solarInstant", () => {
  it("is the moment the real sun stands where solar time says it does", () => {
    // Noon by the sun in midwinter: due south, as high as it gets.
    const noon = sunAt(solarInstant(12, 355, 2026));
    expect(Math.abs(noon.azimuthDeg - 180)).toBeLessThan(1);
    expect(noon.elevationDeg).toBeCloseTo(90 - 14.9 - 23.4, 0);
    for (const hours of [7, 10, 16.25, 22.5]) {
      const real = sunAt(solarInstant(hours, 200, 2026));
      const simple = islandSunAt(hours, 200);
      expect(Math.abs(real.elevationDeg - simple.elevationDeg)).toBeLessThan(1.5);
    }
  });
});

describe("islandSun", () => {
  it("is the real sun when following the island's clock: up by day, down at night", () => {
    const afternoon = islandTime(15.5);
    expect(islandSun(afternoon, "clock")).toEqual(sunAt(afternoon));
    expect(islandSun(afternoon, "clock").elevationDeg).toBeGreaterThan(30);
    expect(islandSun(islandTime(22), "clock").elevationDeg).toBeLessThan(-30);
    expect(islandSun(islandTime(4), "clock").elevationDeg).toBeLessThan(-20);
  });

  it("moves without a jump through sunset", () => {
    const before = islandSun(islandTime(18.5), "clock");
    const after = islandSun(islandTime(18.75), "clock");
    expect(Math.abs(after.elevationDeg - before.elevationDeg)).toBeLessThan(5);
    expect(Math.abs(after.azimuthDeg - before.azimuthDeg)).toBeLessThan(5);
  });

  it("can be set to a fixed time of day whatever the clock says", () => {
    const night = islandTime(23);
    expect(islandSun(night, "midday").elevationDeg).toBeGreaterThan(55);
    expect(islandSun(night, "morning").azimuthDeg).toBeLessThan(140);
    expect(islandSun(night, "afternoon").elevationDeg).toBeGreaterThan(12);
    expect(islandSun(night, "afternoon").elevationDeg).toBeLessThan(35);
    expect(Object.keys(TIMES_OF_DAY)).toEqual(["clock", "morning", "midday", "afternoon", "sunset", "night"]);
    expect(TIMES_OF_DAY.sunset.label).toBe("Sunset");
  });

  it("shows a low sun in the west for Sunset on every day of the year", () => {
    for (const [month, day] of [[0, 5], [2, 21], [5, 21], [9, 1], [11, 21]] as const) {
      const sun = islandSun(islandTime(10, month, day), "sunset");
      expect(sun.elevationDeg).toBeCloseTo(LOWEST_SUN_DEG, 3);
      expect(sun.azimuthDeg).toBeGreaterThan(240);
      expect(sun.azimuthDeg).toBeLessThan(300);
    }
  });

  it("is dark for Night, whatever the clock says", () => {
    expect(islandSun(islandTime(12), "night").elevationDeg).toBeLessThan(-30);
  });
});

describe("islandSunAt and heldSunAt", () => {
  it("lets the sun go down", () => {
    expect(islandSunAt(19, EQUINOX).elevationDeg).toBeLessThan(-10);
    expect(islandSunAt(12, EQUINOX).elevationDeg).toBeGreaterThan(70);
  });

  it("holds the first and the last light of the day when asked to", () => {
    for (const hours of [18.5, 20, 23.5]) {
      const sun = heldSunAt(hours, EQUINOX);
      expect(sun.elevationDeg).toBeCloseTo(LOWEST_SUN_DEG, 3);
      expect(sun.azimuthDeg).toBeGreaterThan(240);
    }
    for (const hours of [0.5, 4, 5.9]) {
      const sun = heldSunAt(hours, EQUINOX);
      expect(sun.elevationDeg).toBeCloseTo(LOWEST_SUN_DEG, 3);
      expect(sun.azimuthDeg).toBeLessThan(120);
    }
    expect(heldSunAt(15, EQUINOX)).toEqual(islandSunAt(15, EQUINOX));
  });
});

describe("islandInstant", () => {
  it("is now when following the clock, and today at the chosen hour otherwise", () => {
    const now = islandTime(9.25, 10, 15);
    expect(islandInstant(now, "clock")).toBe(now);
    const night = islandInstant(now, "night");
    expect(islandClock(night).dayOfYear).toBe(islandClock(now).dayOfYear);
    // 22:30 by the sun is close to 23:00 by the island's clock in November.
    expect(islandClock(night).hours).toBeGreaterThan(22.3);
    expect(islandClock(night).hours).toBeLessThan(23.4);
  });
});

describe("describeLight", () => {
  it("names the light on the island in a few words", () => {
    expect(describeLight(islandSun(islandTime(4), "clock"))).toBe("Night");
    expect(describeLight(islandSun(islandTime(6.55), "clock"))).toBe("Dawn");
    expect(describeLight(islandSun(islandTime(6.95), "clock"))).toBe("First light");
    expect(describeLight(islandSun(islandTime(8.6), "clock"))).toBe("Morning sun");
    expect(describeLight(islandSun(islandTime(12.7), "clock"))).toBe("Midday sun");
    expect(describeLight(islandSun(islandTime(16), "clock"))).toBe("Afternoon sun");
    expect(describeLight(islandSun(islandTime(18), "clock"))).toBe("Golden hour");
    expect(describeLight(islandSun(islandTime(18.6), "clock"))).toBe("Last light");
    expect(describeLight(islandSun(islandTime(19), "clock"))).toBe("Dusk");
    expect(describeLight(islandSun(islandTime(22), "clock"))).toBe("Night");
    expect(describeLight(islandSun(islandTime(22), "clock"), true)).toBe("Moonlit night");
    expect(describeLight(islandSun(islandTime(12), "sunset"))).toBe("Last light");
    expect(describeLight(islandSun(islandTime(12), "night"))).toBe("Night");
  });
});
