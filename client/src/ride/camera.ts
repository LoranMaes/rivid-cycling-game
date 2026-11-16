// Where the rider's eyes are and where they look.

import type { RideState } from "./rideLoop";
import type { Route } from "./route";

export const EYE_HEIGHT_M = 1.6;
/** Ride on the right-hand side of the road, this far from the centre line. */
export const LANE_OFFSET_M = 1.4;
const LOOK_AHEAD_M = 14;
const GRAVITY = 9.80665;
/** A rider leans the whole bike into a bend; the head stays more upright. */
const HEAD_LEAN_SHARE = 0.35;
const MAX_ROLL_RAD = 0.22;

type Vec3 = [x: number, y: number, z: number];

export interface CameraPose {
  position: Vec3;
  lookAt: Vec3;
  /** Lean, in radians: positive leans to the right. */
  rollRad: number;
}

/** A point over the road at a distance, in the lane used for the current direction of travel. */
function overRoad(route: Route, distanceM: number, direction: 1 | -1, height: number): Vec3 {
  const point = route.at(distanceM);
  // To the right of travel: (travel direction) x (up), flattened.
  const rightX = -point.tz * direction;
  const rightZ = point.tx * direction;
  const size = Math.hypot(rightX, rightZ) || 1;
  return [
    point.x + (rightX / size) * LANE_OFFSET_M,
    point.y + height,
    point.z + (rightZ / size) * LANE_OFFSET_M,
  ];
}

/** Where the eye looks: how far up the road, and how high above it. */
export interface Gaze {
  aheadM: number;
  heightM: number;
}
/** Up the road, as a rider looks when there is nothing of the bike to see. */
export const GAZE_AHEAD: Gaze = { aheadM: LOOK_AHEAD_M, heightM: EYE_HEIGHT_M - 0.35 };

export function cameraPose(route: Route, state: RideState, gaze: Gaze = GAZE_AHEAD): CameraPose {
  const { distanceM, direction, speedMps } = state;
  const turn = route.at(distanceM).turn * direction;
  const lean = Math.atan((speedMps * speedMps * turn) / GRAVITY) * HEAD_LEAN_SHARE;
  return {
    position: overRoad(route, distanceM, direction, EYE_HEIGHT_M),
    lookAt: overRoad(route, distanceM + gaze.aheadM * direction, direction, gaze.heightM),
    rollRad: speedMps > 0 ? Math.min(Math.max(lean, -MAX_ROLL_RAD), MAX_ROLL_RAD) : 0,
  };
}

/** How far a view was from another: what has to be eased away after the rider changes roads. */
export interface PoseCarry {
  position: Vec3;
  lookAt: Vec3;
  rollRad: number;
}

/** Seconds over which the view settles onto a new road. */
export const SETTLE_S = 1.5;
/** Seconds for a turn right round, back the way the rider came: long enough to follow the island going past. */
export const TURN_ROUND_S = 5;

/** The difference between the view just before changing roads and the new road's view at that moment. */
export function carryOver(before: CameraPose, after: CameraPose): PoseCarry {
  const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  return { position: minus(before.position, after.position), lookAt: minus(before.lookAt, after.lookAt), rollRad: before.rollRad - after.rollRad };
}

/**
 * The view a moment after changing roads: the new road's own view, with what was carried over
 * faded out smoothly, so the eye swings across instead of snapping.
 * @param sinceS seconds since the change
 * @param overS seconds the settling takes
 */
export function easeFrom(pose: CameraPose, carry: PoseCarry, sinceS: number, overS = SETTLE_S): CameraPose {
  const t = Math.min(Math.max(sinceS / overS, 0), 1);
  // Smootherstep: no speed and no acceleration at either end.
  const left = 1 - t * t * t * (t * (t * 6 - 15) + 10);
  const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0] * left, a[1] + b[1] * left, a[2] + b[2] * left];
  return { position: plus(pose.position, carry.position), lookAt: plus(pose.lookAt, carry.lookAt), rollRad: pose.rollRad + carry.rollRad * left };
}
