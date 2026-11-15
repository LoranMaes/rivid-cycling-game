// Where the Moon stands over the island, and how much of it is lit.

import { daysSince2000, moonEcliptic, moonEquatorial, separationDeg, sunEquatorial, sunLongitude, toHorizontal } from "./astro";
import { ISLAND_LATITUDE_DEG, ISLAND_LONGITUDE_DEG, type TimeOfDay, islandInstant } from "./sun";

export interface MoonPosition {
  /** Compass bearing the Moon is seen at: 0 north, 90 east. */
  azimuthDeg: number;
  /** Angle above the horizon. Negative when it is down. */
  elevationDeg: number;
  /** The share of its disc that is lit: 0 at new Moon, 1 at full Moon. */
  illumination: number;
  /** Where it is in its month: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. */
  phase: number;
}

const RAD = Math.PI / 180;
/** The Sun is this many times further away than the Moon. */
const SUN_TO_MOON_DISTANCE = 389;

/** The real Moon over the island at a moment. */
export function moonAt(instant: Date): MoonPosition {
  const days = daysSince2000(instant);
  const moon = moonEquatorial(days);
  const { longitudeDeg, parallaxDeg } = moonEcliptic(days);
  const seen = toHorizontal(moon, days, ISLAND_LATITUDE_DEG, ISLAND_LONGITUDE_DEG);
  // The Moon is close enough that standing on the surface, not at the Earth's centre, lowers it:
  // by nearly a degree when it is on the horizon, by nothing overhead.
  const elevationDeg = seen.elevationDeg - parallaxDeg * Math.cos(seen.elevationDeg * RAD);

  // The angle at the Moon between the Sun and the Earth says how much of the lit half faces us.
  const apart = separationDeg(sunEquatorial(days), moon) * RAD;
  const phaseAngle = Math.atan2(SUN_TO_MOON_DISTANCE * Math.sin(apart), 1 - SUN_TO_MOON_DISTANCE * Math.cos(apart));
  const illumination = (1 + Math.cos(phaseAngle)) / 2;
  const phase = ((((longitudeDeg - sunLongitude(days)) % 360) + 360) % 360) / 360;
  return { azimuthDeg: seen.azimuthDeg, elevationDeg, illumination, phase };
}

/** The Moon over the island now, for the chosen time of day (see `islandInstant`). */
export function islandMoon(now: Date, time: TimeOfDay): MoonPosition {
  return moonAt(islandInstant(now, time));
}

/** Unit vector towards the Moon in the world's axes: x east, y up, z south. */
export function moonDirection({ azimuthDeg, elevationDeg }: Pick<MoonPosition, "azimuthDeg" | "elevationDeg">): [x: number, y: number, z: number] {
  const az = azimuthDeg * RAD;
  const el = elevationDeg * RAD;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}

/**
 * How strongly the Moon lights the ground, as a share of what a full Moon overhead gives.
 * A half Moon gives far less than half: its lit part is seen at a slant and is full of shadows.
 * The real figure for a half Moon is about a tenth; the island is kinder, so that a quarter Moon
 * is still worth having.
 */
export function moonBrightness(moon: MoonPosition): number {
  if (moon.elevationDeg <= 0) return 0;
  return Math.max(moon.illumination, 0) ** 1.6;
}

/** Whether the Moon is up and bright enough to see the land by. */
export function isMoonlit(moon: MoonPosition): boolean {
  return moon.elevationDeg > 5 && moon.illumination > 0.35;
}

/** A name for the Moon's shape. */
export function describeMoon({ phase }: MoonPosition): string {
  const names = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
  return names[Math.round(phase * 8) % 8] ?? "Moon";
}
