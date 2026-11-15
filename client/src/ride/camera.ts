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

export function cameraPose(route: Route, state: RideState): CameraPose {
  const { distanceM, direction, speedMps } = state;
  const turn = route.at(distanceM).turn * direction;
  const lean = Math.atan((speedMps * speedMps * turn) / GRAVITY) * HEAD_LEAN_SHARE;
  return {
    position: overRoad(route, distanceM, direction, EYE_HEIGHT_M),
    lookAt: overRoad(route, distanceM + LOOK_AHEAD_M * direction, direction, EYE_HEIGHT_M - 0.35),
    rollRad: speedMps > 0 ? Math.min(Math.max(lean, -MAX_ROLL_RAD), MAX_ROLL_RAD) : 0,
  };
}
