// Where one road leaves another, and which way the rider goes there.
//
// The island's roads meet at junctions. Coming up to one, the rider is asked whether to turn off;
// saying nothing means staying on the road. A road that leaves another is ridden to its end and
// back, and at the bottom the rider is put back on the road it left.

import type { Ride } from "./rideLoop";
import type { Route } from "./route";

/** The question is asked from this far before a junction. At 30 km/h that is 24 seconds to answer. */
export const PROMPT_AHEAD_M = 200;

export interface Junction {
  /** The road being ridden, and how far along it the turning is. */
  from: string;
  atM: number;
  /** The road that leaves it there; it starts at the junction. */
  to: string;
}

export interface JunctionPrompt {
  /** The road the turning leads onto. */
  to: string;
  /** Metres still to go to the turning. */
  distanceM: number;
  /** What the rider has chosen so far: true to turn off, false to stay. */
  taking: boolean;
}

export interface Navigator {
  /** The road being ridden now. */
  readonly routeId: string;
  /** The question to show, or `null` away from junctions. */
  readonly prompt: JunctionPrompt | null;
  /** Answers the question on screen. Ignored when there is none. */
  choose(taking: boolean): void;
  /** Call every frame after the ride has advanced. Returns true when the rider has just changed roads. */
  update(): boolean;
}

/**
 * Finds how far along `from` the road `to` begins.
 * @param hintM roughly where; the search covers `searchM` either side of it
 */
export function locateJunction(from: Route, to: Route, hintM: number, searchM = 60): number {
  const start = to.at(0);
  let best = hintM;
  let nearest = Number.POSITIVE_INFINITY;
  for (let d = hintM - searchM; d <= hintM + searchM; d += 0.25) {
    const point = from.at(d);
    const distance = Math.hypot(point.x - start.x, point.z - start.z);
    if (distance < nearest) {
      nearest = distance;
      best = d;
    }
  }
  return from.closed ? ((best % from.length) + from.length) % from.length : Math.min(Math.max(best, 0), from.length);
}

export function createNavigator(
  routes: Readonly<Record<string, Route>>,
  junctions: readonly Junction[],
  ride: Ride,
  startRouteId: string,
): Navigator {
  let routeId = startRouteId;
  let prompt: JunctionPrompt | null = null;
  /** Metres to the junction ahead at the last frame, to notice the moment it is passed. */
  let lastAheadM: number | null = null;
  let lastDirection = ride.state.direction;

  /** The junction ahead on the road being ridden, and how far it is. */
  function ahead(): { junction: Junction; aheadM: number } | null {
    const route = routes[routeId];
    if (!route || ride.state.direction !== 1) return null;
    let found: { junction: Junction; aheadM: number } | null = null;
    for (const junction of junctions) {
      if (junction.from !== routeId || !routes[junction.to]) continue;
      let aheadM = junction.atM - ride.state.distanceM;
      if (route.closed) aheadM = ((aheadM % route.length) + route.length) % route.length;
      if (aheadM >= 0 && (!found || aheadM < found.aheadM)) found = { junction, aheadM };
    }
    return found;
  }

  function look(): void {
    const next = ahead();
    lastAheadM = next ? next.aheadM : null;
    prompt =
      next && next.aheadM > 0 && next.aheadM <= PROMPT_AHEAD_M
        ? { to: next.junction.to, distanceM: next.aheadM, taking: prompt?.to === next.junction.to ? prompt.taking : false }
        : null;
  }

  look();

  return {
    get routeId() {
      return routeId;
    },
    get prompt() {
      return prompt;
    },
    choose(taking) {
      if (prompt) prompt = { ...prompt, taking };
    },
    update() {
      const route = routes[routeId];
      const turnedAtAnEnd = lastDirection === -1 && ride.state.direction === 1;
      lastDirection = ride.state.direction;

      // Back at the bottom of a road that left another: carry on along the road it left.
      const leftFrom = junctions.find((junction) => junction.to === routeId);
      const parent = leftFrom && routes[leftFrom.from];
      if (turnedAtAnEnd && leftFrom && parent) {
        routeId = leftFrom.from;
        ride.switchTo(parent, leftFrom.atM, 1);
        prompt = null;
        look();
        return true;
      }

      // Passing a junction shows as the distance to it jumping from almost nothing to almost a lap,
      // or, on a road with ends, as there no longer being one ahead.
      const wasChosen = prompt?.taking === true ? prompt : null;
      const before = lastAheadM;
      const now = ahead();
      const passed =
        before !== null && before <= PROMPT_AHEAD_M && (now === null || now.aheadM > before + PROMPT_AHEAD_M);
      if (passed && wasChosen && route) {
        const onto = routes[wasChosen.to];
        if (onto) {
          const beyondM = now && route.closed ? route.length - now.aheadM : 0;
          routeId = wasChosen.to;
          ride.switchTo(onto, Math.max(beyondM, 0), 1);
          prompt = null;
          look();
          return true;
        }
      }
      if (passed) prompt = null;
      look();
      return false;
    },
  };
}
