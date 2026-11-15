// Where the Sun and the Moon stand for a moment in time, to a fraction of a degree.
//
// These are the short series printed in the Astronomical Almanac: good to about 0.01 degrees for
// the Sun and 0.3 degrees for the Moon between 1950 and 2050, which is far finer than anyone can
// judge by looking at a sky. Nothing here knows about the island; see sun.ts and moon.ts.

const RAD = Math.PI / 180;
const sin = (deg: number): number => Math.sin(deg * RAD);
const cos = (deg: number): number => Math.cos(deg * RAD);
const turn = (deg: number): number => ((deg % 360) + 360) % 360;

/** A direction among the stars: right ascension and declination, in degrees. */
export interface Equatorial {
  raDeg: number;
  decDeg: number;
}

/** A direction as seen from a place on the ground. */
export interface Horizontal {
  /** Compass bearing: 0 north, 90 east. */
  azimuthDeg: number;
  /** Angle above the horizon. */
  elevationDeg: number;
}

/** Days since noon on 1 January 2000 (UTC), the starting point of all the series below. */
export function daysSince2000(instant: Date | number): number {
  return (typeof instant === "number" ? instant : instant.getTime()) / 86_400_000 - 10_957.5;
}

/** The tilt of the Earth's axis, in degrees. */
const tilt = (days: number): number => 23.439 - 0.000_000_4 * days;

/** Turns a direction along the Sun's yearly path (longitude and latitude, degrees) into one among the stars. */
function fromEcliptic(longitude: number, latitude: number, days: number): Equatorial {
  const e = tilt(days);
  const x = cos(latitude) * cos(longitude);
  const y = cos(e) * cos(latitude) * sin(longitude) - sin(e) * sin(latitude);
  const z = sin(e) * cos(latitude) * sin(longitude) + cos(e) * sin(latitude);
  return { raDeg: turn(Math.atan2(y, x) / RAD), decDeg: Math.asin(Math.min(Math.max(z, -1), 1)) / RAD };
}

/** The Sun's longitude along its yearly path, in degrees. */
export function sunLongitude(days: number): number {
  const mean = 280.46 + 0.985_647_4 * days;
  const anomaly = 357.528 + 0.985_600_3 * days;
  return turn(mean + 1.915 * sin(anomaly) + 0.02 * sin(2 * anomaly));
}

export function sunEquatorial(days: number): Equatorial {
  return fromEcliptic(sunLongitude(days), 0, days);
}

/** The Moon's longitude and latitude against the Sun's path, and how large the Earth looks from it (its parallax), in degrees. */
export function moonEcliptic(days: number): { longitudeDeg: number; latitudeDeg: number; parallaxDeg: number } {
  const t = days / 36_525;
  const longitudeDeg = turn(
    218.32 +
      481_267.881 * t +
      6.29 * sin(135.0 + 477_198.87 * t) -
      1.27 * sin(259.3 - 413_335.36 * t) +
      0.66 * sin(235.7 + 890_534.22 * t) +
      0.21 * sin(269.9 + 954_397.74 * t) -
      0.19 * sin(357.5 + 35_999.05 * t) -
      0.11 * sin(186.5 + 966_404.03 * t),
  );
  const latitudeDeg =
    5.13 * sin(93.3 + 483_202.02 * t) +
    0.28 * sin(228.2 + 960_400.89 * t) -
    0.28 * sin(318.3 + 6_003.15 * t) -
    0.17 * sin(217.6 - 407_332.21 * t);
  const parallaxDeg =
    0.9508 +
    0.0518 * cos(135.0 + 477_198.87 * t) +
    0.0095 * cos(259.3 - 413_335.36 * t) +
    0.0078 * cos(235.7 + 890_534.22 * t) +
    0.0028 * cos(269.9 + 954_397.74 * t);
  return { longitudeDeg, latitudeDeg, parallaxDeg };
}

export function moonEquatorial(days: number): Equatorial {
  const { longitudeDeg, latitudeDeg } = moonEcliptic(days);
  return fromEcliptic(longitudeDeg, latitudeDeg, days);
}

/** How far the sky has turned over a place: the right ascension now due south of it, in degrees. */
export function siderealDeg(days: number, longitudeDeg: number): number {
  return turn(280.460_618_37 + 360.985_647_366_29 * days + longitudeDeg);
}

/** Where a direction among the stars is seen from a place, at a moment. */
export function toHorizontal(body: Equatorial, days: number, latitudeDeg: number, longitudeDeg: number): Horizontal {
  const hourAngle = siderealDeg(days, longitudeDeg) - body.raDeg;
  const up = sin(latitudeDeg) * sin(body.decDeg) + cos(latitudeDeg) * cos(body.decDeg) * cos(hourAngle);
  const north = sin(body.decDeg) * cos(latitudeDeg) - cos(body.decDeg) * cos(hourAngle) * sin(latitudeDeg);
  const east = -cos(body.decDeg) * sin(hourAngle);
  return {
    azimuthDeg: turn(Math.atan2(east, north) / RAD),
    elevationDeg: Math.asin(Math.min(Math.max(up, -1), 1)) / RAD,
  };
}

/** The angle between two directions among the stars, in degrees. */
export function separationDeg(a: Equatorial, b: Equatorial): number {
  const c = sin(a.decDeg) * sin(b.decDeg) + cos(a.decDeg) * cos(b.decDeg) * cos(a.raDeg - b.raDeg);
  return Math.acos(Math.min(Math.max(c, -1), 1)) / RAD;
}
