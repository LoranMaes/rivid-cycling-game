// Where the sun stands over the island at a given time.
//
// The island keeps the time of the place it is modelled on: Fogo, in Cape Verde, an hour behind
// UTC all year. Its sun is the real one for that moment, so it rises, sets and leaves the island
// in the dark, whatever the rider's own clock says. A rider who would rather not ride at night can
// fix the time of day instead; the fixed day times never show a sun lower than `LOWEST_SUN_DEG`.

import { daysSince2000, sunEquatorial, toHorizontal } from "./astro";

export interface SunPosition {
  /** Compass bearing the sun is seen at: 0 north, 90 east. */
  azimuthDeg: number;
  /** Angle above the horizon. Negative once it has set. */
  elevationDeg: number;
}

/** Where on Earth the island is taken to be, and its clock: Fogo, Cape Verde. */
export const ISLAND_LATITUDE_DEG = 14.9;
export const ISLAND_LONGITUDE_DEG = -24.4;
export const ISLAND_UTC_OFFSET_HOURS = -1;
/** The sun of the fixed day times ("Morning" to "Sunset") never sinks below this. */
export const LOWEST_SUN_DEG = 5;
/** Below this the sky is dark for riding: the end of civil twilight. */
export const NIGHT_BELOW_DEG = -6;

const RAD = Math.PI / 180;
const HOUR_MS = 3_600_000;

/** The sun's declination on a day of the year (1 to 366), in radians. */
function declination(dayOfYear: number): number {
  return -23.44 * RAD * Math.cos(((2 * Math.PI) / 365) * (dayOfYear + 10));
}

/** The sun for an hour angle (radians, negative before noon). */
function fromHourAngle(hourAngle: number, dec: number, latitudeDeg: number): SunPosition {
  const lat = latitudeDeg * RAD;
  const sinElevation = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hourAngle);
  // Measured from south, westwards; turned to a compass bearing.
  const fromSouth = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat));
  return {
    azimuthDeg: (((fromSouth / RAD + 180) % 360) + 360) % 360,
    elevationDeg: Math.asin(Math.min(Math.max(sinElevation, -1), 1)) / RAD,
  };
}

/**
 * @param hours local solar time, 0 to 24 (the sun is highest at 12)
 * @param dayOfYear 1 to 366
 */
export function sunPosition(hours: number, dayOfYear: number, latitudeDeg = ISLAND_LATITUDE_DEG): SunPosition {
  return fromHourAngle((hours - 12) * 15 * RAD, declination(dayOfYear), latitudeDeg);
}

/** Unit vector towards the sun in the world's axes: x east, y up, z south. */
export function sunDirection({ azimuthDeg, elevationDeg }: SunPosition): [x: number, y: number, z: number] {
  const az = azimuthDeg * RAD;
  const el = elevationDeg * RAD;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}

/**
 * The times of day a rider can choose. `null` follows the island's own clock, night included.
 * The others are hours of solar time (the sun is highest at 12) on today's date.
 */
export const TIMES_OF_DAY = {
  clock: { label: "Island time", hours: null },
  morning: { label: "Morning", hours: 8 },
  midday: { label: "Midday", hours: 12.5 },
  afternoon: { label: "Late afternoon", hours: 16.25 },
  sunset: { label: "Sunset", hours: 19 },
  night: { label: "Night", hours: 22.5 },
} as const;
export type TimeOfDay = keyof typeof TIMES_OF_DAY;

/** What the island's own clock and calendar show at a moment. */
export function islandClock(instant: Date): { hours: number; dayOfYear: number; year: number } {
  const local = new Date(instant.getTime() + ISLAND_UTC_OFFSET_HOURS * HOUR_MS);
  const year = local.getUTCFullYear();
  return {
    hours: local.getUTCHours() + local.getUTCMinutes() / 60 + local.getUTCSeconds() / 3600,
    dayOfYear: Math.floor((Date.UTC(year, local.getUTCMonth(), local.getUTCDate()) - Date.UTC(year, 0, 0)) / 86_400_000),
    year,
  };
}

/** Minutes by which the sun runs ahead of an even clock on a day of the year (the equation of time). */
function sunAheadMinutes(dayOfYear: number): number {
  const b = ((2 * Math.PI) / 364) * (dayOfYear - 81);
  return 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
}

/** The moment at which the island's solar time reads `hours` on a day of a year. */
export function solarInstant(hours: number, dayOfYear: number, year: number): Date {
  const utcHours = hours - ISLAND_LONGITUDE_DEG / 15 - sunAheadMinutes(dayOfYear) / 60;
  return new Date(Date.UTC(year, 0, dayOfYear) + utcHours * HOUR_MS);
}

/** The real sun over the island at a moment. */
export function sunAt(instant: Date): SunPosition {
  const days = daysSince2000(instant);
  return toHorizontal(sunEquatorial(days), days, ISLAND_LATITUDE_DEG, ISLAND_LONGITUDE_DEG);
}

/** The sun over the island at an hour of solar time on a day of the year. Below the horizon at night. */
export function islandSunAt(hours: number, day: number): SunPosition {
  return fromHourAngle((hours - 12) * 15 * RAD, declination(day), ISLAND_LATITUDE_DEG);
}

/**
 * As `islandSunAt`, but never lower than `LOWEST_SUN_DEG`: outside the hours of daylight the sun
 * holds where it stood at the edge of them. This is what makes "Sunset" a sunset on every day of
 * the year, although the sun sets an hour earlier in December than in June.
 */
export function heldSunAt(hours: number, day: number): SunPosition {
  const dec = declination(day);
  const lat = ISLAND_LATITUDE_DEG * RAD;
  const hourAngle = (hours - 12) * 15 * RAD;
  // The hour angle at which the sun stands exactly at its lowest allowed height; beyond it, hold it there.
  const lowest = Math.acos(
    Math.min(Math.max((Math.sin(LOWEST_SUN_DEG * RAD) - Math.sin(lat) * Math.sin(dec)) / (Math.cos(lat) * Math.cos(dec)), -1), 1),
  );
  return fromHourAngle(Math.min(Math.max(hourAngle, -lowest), lowest), dec, ISLAND_LATITUDE_DEG);
}

/**
 * The moment a time of day stands for: now when following the island's clock, otherwise today
 * (by the island's calendar) at the chosen hour. The Moon is placed for this moment.
 */
export function islandInstant(now: Date, time: TimeOfDay): Date {
  const fixed = TIMES_OF_DAY[time].hours;
  if (fixed === null) return now;
  const { dayOfYear, year } = islandClock(now);
  return solarInstant(fixed, dayOfYear, year);
}

/** The sun over the island now, for the chosen time of day. */
export function islandSun(now: Date, time: TimeOfDay): SunPosition {
  const fixed = TIMES_OF_DAY[time].hours;
  if (fixed === null) return sunAt(now);
  const { dayOfYear } = islandClock(now);
  return time === "night" ? islandSunAt(fixed, dayOfYear) : heldSunAt(fixed, dayOfYear);
}

/**
 * A few words for the light on the island, for the start screen.
 * @param moonlit whether a bright Moon is up (see `isMoonlit` in moon.ts); only matters at night
 */
export function describeLight({ azimuthDeg, elevationDeg }: SunPosition, moonlit = false): string {
  const morning = azimuthDeg < 180;
  if (elevationDeg < NIGHT_BELOW_DEG) return moonlit ? "Moonlit night" : "Night";
  if (elevationDeg < -0.8) return morning ? "Dawn" : "Dusk";
  if (elevationDeg <= LOWEST_SUN_DEG + 0.01) return morning ? "First light" : "Last light";
  if (elevationDeg < 16) return morning ? "Early light" : "Golden hour";
  if (elevationDeg > 62) return "Midday sun";
  return morning ? "Morning sun" : "Afternoon sun";
}
