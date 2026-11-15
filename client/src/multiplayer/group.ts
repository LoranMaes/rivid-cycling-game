// Riding together, as the ride screen needs it: where to draw each other rider, and in what colour.

import type { Route } from "../ride/route";
import type { PeerPose } from "./peers";
import type { RosterEntry } from "./session";

/** Which relay to join and which room on it. */
export interface GroupChoice {
  url: string;
  room: string;
}

/** A jersey colour for each of the sixteen places in a room: far apart from each other, and none of them the road's grey. */
export const RIDER_COLOURS = [
  "#e8503a", "#2f7fd6", "#e8c547", "#3aa66a", "#b45fd0", "#ef8a2b", "#28b4b0", "#d94f8a",
  "#7a8ce8", "#9cc43a", "#c0392b", "#1f9bd1", "#f2a65a", "#5fbf8f", "#8e5bb5", "#d9d2c3",
] as const;

export function riderColour(index: number): string {
  const place = Number.isFinite(index) ? ((Math.round(index) % 16) + 16) % 16 : 0;
  return RIDER_COLOURS[index < 0 ? 0 : place] ?? RIDER_COLOURS[0];
}

/** Riders keep to the right, this far from the centre line, like the rider's own view. */
const LANE_OFFSET_M = 1.4;
/** Riders closer along the road than this are drawn side by side rather than through each other. */
const ABREAST_WITHIN_M = 1.6;
const ABREAST_STEP_M = 0.75;

type Vec3 = [x: number, y: number, z: number];

export interface PlacedRider {
  id: string;
  name: string;
  /** CSS colour of their jersey and of their mark on the map. */
  colour: string;
  /** On the road surface, in the world's axes. */
  position: Vec3;
  /** Unit vector along the road in the direction they ride, slope included. */
  forward: Vec3;
  /** The road's turning where they are, radians per metre, positive to their right. */
  turn: number;
  /** Gradient in their direction of travel, percent. */
  gradePct: number;
  speedMps: number;
  /** 1 while their reports keep coming, falling to 0 as they go quiet. */
  opacity: number;
  /** Straight-line metres from this rider. */
  distanceM: number;
}

/**
 * The road with this id, or nothing. Ids arrive from other riders, so a name every object answers
 * to ("constructor", "__proto__") must not be mistaken for a road.
 */
export function roadNamed<T>(routes: Readonly<Record<string, T>>, id: string): T | undefined {
  return Object.hasOwn(routes, id) ? routes[id] : undefined;
}

/**
 * Where to draw the other riders now.
 * @param poses this frame's poses from the peer tracker, by rider id
 * @param roster who is in the room
 * @param me where this rider is, in the world's axes
 */
export function placeRiders(
  poses: ReadonlyMap<string, PeerPose>,
  roster: readonly RosterEntry[],
  routes: Readonly<Record<string, Route>>,
  me: { x: number; y: number; z: number },
): PlacedRider[] {
  const placed: (PlacedRider & { route: string; along: number; direction: 1 | -1 })[] = [];
  for (const entry of roster) {
    const pose = poses.get(entry.id);
    const route = pose && roadNamed(routes, pose.route);
    if (!pose || !route) continue;
    const at = route.at(pose.distanceM);
    const direction = pose.direction;
    // To the right of travel, flat: (direction of travel) x (up).
    const rightX = -at.tz * direction;
    const rightZ = at.tx * direction;
    const size = Math.hypot(rightX, rightZ) || 1;
    // Riders bunched along the road fan out across the lane instead of sharing a spot.
    const beside = placed.filter(
      (other) => other.route === pose.route && other.direction === direction && Math.abs(other.along - pose.distanceM) < ABREAST_WITHIN_M,
    ).length;
    const offset = LANE_OFFSET_M - beside * ABREAST_STEP_M;
    const position: Vec3 = [at.x + (rightX / size) * offset, at.y, at.z + (rightZ / size) * offset];
    placed.push({
      id: entry.id,
      name: entry.name,
      colour: riderColour(entry.colour),
      position,
      forward: [at.tx * direction, at.ty * direction, at.tz * direction],
      turn: at.turn * direction,
      gradePct: at.gradePct * direction,
      speedMps: pose.speedMps,
      opacity: pose.opacity,
      distanceM: Math.hypot(position[0] - me.x, position[1] - me.y, position[2] - me.z),
      route: pose.route,
      along: pose.distanceM,
      direction,
    });
  }
  return placed.map(({ route: _route, along: _along, direction: _direction, ...rider }) => rider);
}
