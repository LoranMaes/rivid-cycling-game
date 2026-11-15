// Moves the rider along a route from the power at the pedals.
//
// The physics runs in fixed steps, however long the frames are, so a ride is the same at 30 frames
// per second as at 240, and a stalled tab cannot fling the rider down the road.

import { type RideParams, stepSpeed } from "./physics";
import type { Route } from "./route";

/** Length of one physics step, in seconds. */
export const STEP_S = 0.01;
/** The most ride time one frame may add. A longer frame is treated as a pause. */
export const MAX_CATCH_UP_S = 0.25;

/** There are no brakes to pull, so the game slows the rider for bends as a sensible rider would. */
const MAX_SIDEWAYS_ACCELERATION = 4; // m/s²
const BRAKING = 3; // m/s²
const LOOK_AHEAD_M = 60;
const LOOK_AHEAD_STEP_M = 2;

/** The fastest a bend of this curvature can be ridden, in m/s. */
export function cornerSpeedLimit(curvature: number): number {
  return curvature > 1e-6 ? Math.sqrt(MAX_SIDEWAYS_ACCELERATION / curvature) : Number.POSITIVE_INFINITY;
}

export interface RideState {
  /** Metres from the start of the route. */
  distanceM: number;
  speedMps: number;
  /** Gradient under the rider in the direction of travel, in percent. */
  gradePct: number;
  /** Seconds of riding, not counting stalled frames. */
  elapsedS: number;
  /** 1 riding out, -1 riding back. The stretch is ridden back and forth. */
  direction: 1 | -1;
}

export interface Ride {
  readonly state: RideState;
  /**
   * Advances the ride by the real time since the last call.
   * @param powerW power at the pedals; `null` (no reading) counts as zero
   */
  advance(dtS: number, powerW: number | null): void;
}

/** @param startDistanceM where on the route to begin; out-of-range values are brought onto the route */
export function createRide(route: Route, params: RideParams, startDistanceM = 0): Ride {
  const start = Number.isFinite(startDistanceM) ? Math.min(Math.max(startDistanceM, 0), route.length) : 0;
  const state: RideState = {
    distanceM: start,
    speedMps: 0,
    gradePct: route.at(start).gradePct,
    elapsedS: 0,
    direction: 1,
  };
  let owed = 0;

  /** The fastest the rider may go now and still be slow enough for every bend ahead. */
  function allowedSpeed(): number {
    let allowed = Number.POSITIVE_INFINITY;
    for (let ahead = 0; ahead <= LOOK_AHEAD_M; ahead += LOOK_AHEAD_STEP_M) {
      const limit = cornerSpeedLimit(route.at(state.distanceM + ahead * state.direction).curvature);
      allowed = Math.min(allowed, Math.sqrt(limit * limit + 2 * BRAKING * ahead));
    }
    return allowed;
  }

  function step(powerW: number): void {
    state.gradePct = route.at(state.distanceM).gradePct * state.direction;
    const speed = stepSpeed(state.speedMps, powerW, state.gradePct, 0, params, STEP_S);
    state.speedMps = Math.min(speed, allowedSpeed());
    state.distanceM += state.speedMps * STEP_S * state.direction;
    state.elapsedS += STEP_S;
    // At either end the rider stops, turns, and sets off again.
    if (state.distanceM >= route.length || state.distanceM <= 0) {
      state.distanceM = Math.min(Math.max(state.distanceM, 0), route.length);
      state.direction = state.distanceM <= 0 ? 1 : -1;
      state.speedMps = 0;
    }
  }

  return {
    state,
    advance(dtS, powerW) {
      if (!(dtS > 0)) return;
      owed = Math.min(owed + dtS, MAX_CATCH_UP_S);
      const power = powerW !== null && Number.isFinite(powerW) ? Math.max(powerW, 0) : 0;
      while (owed >= STEP_S) {
        step(power);
        owed -= STEP_S;
      }
    },
  };
}
