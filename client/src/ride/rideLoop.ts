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
/** Slower than this with no power at the pedals, the rider counts as stopped. */
const STOPPED_MPS = 0.3;
/**
 * Less power than this is nobody pedalling. Some trainers report a watt or two at rest; taken at
 * its word, that would keep the bike creeping along the flat and the ride from ever pausing.
 */
export const PEDALLING_W = 5;
/** Stopped for this long, the ride pauses: the clock waits for the rider. */
export const PAUSE_AFTER_S = 3;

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
  /** 1 riding out, -1 riding back. A road with two ends is ridden back and forth; a loop only ever forwards. */
  direction: 1 | -1;
  /** Every metre covered so far, whichever way. */
  riddenM: number;
  /** Times round a loop completed. Stays 0 on a road with two ends. */
  lap: number;
  /** The rider has stopped: time stands still until the pedals turn. True before the first pedal stroke. */
  paused: boolean;
}

export interface Ride {
  readonly state: RideState;
  /** The road being ridden. */
  readonly route: Route;
  /** The rider has the ride held (the pause menu is open): nothing moves and no time passes. */
  readonly held: boolean;
  /**
   * Holds the ride where it is, or lets it carry on. While held, `advance` does nothing at all,
   * so no pedalling and no waiting can add to the ride, and nothing is owed when it carries on.
   * This is the rider's own pause; `state.paused` is the clock waiting for a rider who has stopped.
   */
  hold(on: boolean): void;
  /** Carries on along another road from a point on it, keeping speed, time and distance ridden. */
  switchTo(route: Route, distanceM: number, direction: 1 | -1): void;
  /**
   * Says what the start of the road being ridden leads onto. A rider coming back down to the
   * start then rolls on along that road from the given point, with the speed they have, instead
   * of stopping to turn round as at a true end. It holds for the road being ridden now: any change
   * of road forgets it. `null` makes the start an end again.
   */
  continueAtStart(onto: { route: Route; distanceM: number; direction: 1 | -1 } | null): void;
  /**
   * Advances the ride by the real time since the last call.
   * @param powerW power at the pedals; `null` (no reading) and anything under `PEDALLING_W` count as zero
   */
  advance(dtS: number, powerW: number | null): void;
}

/** @param startDistanceM where on the route to begin; out-of-range values are brought onto the route */
export function createRide(firstRoute: Route, params: RideParams, startDistanceM = 0): Ride {
  let route = firstRoute;
  const furthest = route.closed ? route.length - 1e-6 : route.length;
  const start = Number.isFinite(startDistanceM) ? Math.min(Math.max(startDistanceM, 0), furthest) : 0;
  const state: RideState = {
    distanceM: start,
    speedMps: 0,
    gradePct: route.at(start).gradePct,
    elapsedS: 0,
    direction: 1,
    riddenM: 0,
    lap: 0,
    paused: true,
  };
  let owed = 0;
  let held = false;
  /** What the start of the road being ridden leads onto, if anything. */
  let beyondStart: { route: Route; distanceM: number; direction: 1 | -1 } | null = null;

  /** Puts the rider on a road, at a point on it. Speed, time and distance ridden are untouched. */
  function moveTo(next: Route, distanceM: number, direction: 1 | -1): void {
    route = next;
    beyondStart = null;
    const wanted = next.closed ? ((distanceM % next.length) + next.length) % next.length : distanceM;
    const furthestOnIt = next.closed ? next.length - 1e-6 : next.length;
    state.distanceM = Math.min(Math.max(wanted, 0), furthestOnIt);
    state.direction = direction;
    state.gradePct = next.at(state.distanceM).gradePct * direction;
  }
  /** Seconds the rider has been stopped. A ride begins as if stopped for a while: nothing runs until the first pedal stroke. */
  let stoppedForS = PAUSE_AFTER_S;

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
    stoppedForS = powerW > 0 || state.speedMps > STOPPED_MPS ? 0 : stoppedForS + STEP_S;
    state.paused = stoppedForS >= PAUSE_AFTER_S;
    if (state.paused) {
      state.speedMps = 0;
      return;
    }
    state.gradePct = route.at(state.distanceM).gradePct * state.direction;
    const speed = stepSpeed(state.speedMps, powerW, state.gradePct, 0, params, STEP_S);
    state.speedMps = Math.min(speed, allowedSpeed());
    const before = state.distanceM;
    state.distanceM += state.speedMps * STEP_S * state.direction;
    state.elapsedS += STEP_S;
    if (route.closed) {
      state.riddenM += state.distanceM - before;
      // Round again.
      if (state.distanceM >= route.length) {
        state.distanceM -= route.length;
        state.lap += 1;
      }
      return;
    }
    // Back at a start that leads onto another road: roll on along it, as fast as before, from
    // however far this step went past the join.
    if (state.distanceM <= 0 && state.direction === -1 && beyondStart) {
      const { route: onward, distanceM: joinM, direction } = beyondStart;
      state.riddenM += before - state.distanceM;
      moveTo(onward, joinM - state.distanceM * direction, direction);
      return;
    }
    // At a true end the rider stops, turns, and sets off again.
    if (state.distanceM >= route.length || state.distanceM <= 0) {
      state.distanceM = Math.min(Math.max(state.distanceM, 0), route.length);
      state.direction = state.distanceM <= 0 ? 1 : -1;
      state.speedMps = 0;
    }
    state.riddenM += Math.abs(state.distanceM - before);
  }

  return {
    state,
    get route() {
      return route;
    },
    get held() {
      return held;
    },
    hold(on) {
      held = on;
      // Whatever part of a step was owed is dropped: the ride carries on from a clean frame.
      owed = 0;
    },
    switchTo(next, distanceM, direction) {
      moveTo(next, distanceM, direction);
    },
    continueAtStart(onto) {
      beyondStart = onto;
    },
    advance(dtS, powerW) {
      if (held || !(dtS > 0)) return;
      owed = Math.min(owed + dtS, MAX_CATCH_UP_S);
      const power = powerW !== null && Number.isFinite(powerW) && powerW >= PEDALLING_W ? powerW : 0;
      while (owed >= STEP_S) {
        step(power);
        owed -= STEP_S;
      }
    },
  };
}
