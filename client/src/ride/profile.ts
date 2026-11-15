// The route reduced to what the small graphs need: its height along the way, and its shape seen from above.

import type { Route } from "./route";

export interface ElevationProfile {
  points: { distanceM: number; elevationM: number; gradePct: number }[];
  minM: number;
  maxM: number;
}

/**
 * The least height difference a profile graph spans, in metres. Without it a road that rises and
 * falls a few metres would be drawn as tall as a mountain pass.
 */
export const MIN_PROFILE_RANGE_M = 100;

/** The route's height at `count` evenly spaced distances, from start to end. */
export function elevationProfile(route: Route, count: number): ElevationProfile {
  const points = Array.from({ length: count }, (_, i) => {
    const distanceM = (i / (count - 1)) * route.length;
    const point = route.at(distanceM);
    return { distanceM, elevationM: point.y, gradePct: point.gradePct };
  });
  const heights = points.map((point) => point.elevationM);
  return { points, minM: Math.min(...heights), maxM: Math.max(...heights) };
}

export interface OutlinePoint {
  /** 0 to 1 across the map, west to east. */
  x: number;
  /** 0 to 1 down the map, north to south. */
  y: number;
  distanceM: number;
}

/** The route seen from above, north up, scaled to fit a unit square without distorting it. */
export function routeOutline(route: Route, count: number): OutlinePoint[] {
  const raw = Array.from({ length: count }, (_, i) => {
    const distanceM = (i / (count - 1)) * route.length;
    const point = route.at(distanceM);
    return { east: point.x, south: point.z, distanceM };
  });
  const easts = raw.map((point) => point.east);
  const souths = raw.map((point) => point.south);
  const minEast = Math.min(...easts);
  const minSouth = Math.min(...souths);
  const spanEast = Math.max(...easts) - minEast;
  const spanSouth = Math.max(...souths) - minSouth;
  const span = Math.max(spanEast, spanSouth) || 1;
  // The shorter side is centred in the square.
  const padEast = (1 - spanEast / span) / 2;
  const padSouth = (1 - spanSouth / span) / 2;
  return raw.map((point) => ({
    x: (point.east - minEast) / span + padEast,
    y: (point.south - minSouth) / span + padSouth,
    distanceM: point.distanceM,
  }));
}

export interface RouteSummary {
  id: string;
  name: string;
  /** A line about the route, for the start screen. May be empty. */
  about: string;
  /** A loop, ridden round and round, rather than a road with two ends. */
  closed: boolean;
  lengthM: number;
  /** Metres of climbing from start to end: every rise added up, descents ignored. */
  climbM: number;
  /** The climbing spread over the whole length. */
  averageGradePct: number;
  maxGradePct: number;
  profile: ElevationProfile;
}

/** What a rider wants to know about a route before starting. */
export function summariseRoute(route: Route, id: string, name: string, about = ""): RouteSummary {
  const profile = elevationProfile(route, 160);
  const climbM = profile.points.reduce(
    (sum, point, i) => sum + Math.max(point.elevationM - (profile.points[i - 1]?.elevationM ?? point.elevationM), 0),
    0,
  );
  return {
    id,
    name,
    about,
    closed: route.closed,
    lengthM: route.length,
    climbM,
    averageGradePct: route.length > 0 ? (climbM / route.length) * 100 : 0,
    maxGradePct: Math.max(...profile.points.map((point) => point.gradePct)),
    profile,
  };
}
