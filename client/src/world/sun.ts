// Where the sun stands over the island at a given time.
//
// The island follows the rider's own clock, read as local solar time at 15 degrees north, where
// the elevation data comes from. It is never dark there: before dawn the island holds the first
// light of the morning, and after dusk the last light of the evening.

export interface SunPosition {
  /** Compass bearing the sun is seen at: 0 north, 90 east. */
  azimuthDeg: number;
  /** Angle above the horizon. */
  elevationDeg: number;
}

export const ISLAND_LATITUDE_DEG = 15;
/** The sun over the island never sinks below this. */
export const LOWEST_SUN_DEG = 5;

const RAD = Math.PI / 180;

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
 * @param hours local solar time, 0 to 24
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

/** The times of day a rider can choose. `null` follows the clock. */
export const TIMES_OF_DAY = {
  clock: { label: "Follow my clock", hours: null },
  morning: { label: "Morning", hours: 8 },
  midday: { label: "Midday", hours: 12.5 },
  afternoon: { label: "Late afternoon", hours: 16.25 },
  sunset: { label: "Sunset", hours: 19 },
} as const;
export type TimeOfDay = keyof typeof TIMES_OF_DAY;

const dayOfYear = (date: Date): number =>
  Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 0)) / 86_400_000);

/**
 * The sun over the island at an hour of a day of the year. Never lower than `LOWEST_SUN_DEG`:
 * outside the hours of daylight it holds where it stood at the edge of them.
 */
export function islandSunAt(hours: number, day: number): SunPosition {
  const dec = declination(day);
  const lat = ISLAND_LATITUDE_DEG * RAD;
  const hourAngle = (hours - 12) * 15 * RAD;
  // The hour angle at which the sun stands exactly at its lowest allowed height; beyond it, hold it there.
  const lowest = Math.acos(
    Math.min(Math.max((Math.sin(LOWEST_SUN_DEG * RAD) - Math.sin(lat) * Math.sin(dec)) / (Math.cos(lat) * Math.cos(dec)), -1), 1),
  );
  return fromHourAngle(Math.min(Math.max(hourAngle, -lowest), lowest), dec, ISLAND_LATITUDE_DEG);
}

/** The sun over the island now, for the chosen time of day. */
export function islandSun(now: Date, time: TimeOfDay): SunPosition {
  const fixed = TIMES_OF_DAY[time].hours;
  return islandSunAt(fixed ?? now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600, dayOfYear(now));
}

/** A few words for the light on the island, for the start screen. */
export function describeLight({ azimuthDeg, elevationDeg }: SunPosition): string {
  const morning = azimuthDeg < 180;
  if (elevationDeg <= LOWEST_SUN_DEG + 0.01) return morning ? "First light" : "Last light";
  if (elevationDeg < 16) return morning ? "Early light" : "Golden hour";
  if (elevationDeg > 62) return "Midday sun";
  return morning ? "Morning sun" : "Afternoon sun";
}
