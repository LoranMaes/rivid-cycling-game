// Where to draw another rider right now.
//
// A rider's state arrives about ten times a second, a little late and not quite evenly. Drawing
// them at the last reported position would make them hop along the road. So between reports they
// are carried forward at their reported speed (dead reckoning), and when a report disagrees with
// where they were drawn, the difference is worked off over a few frames instead of in one jump.
//
// Everything here is a pure function of its arguments. The roads are reached through a lookup, so
// this file knows nothing of the world, and the caller keeps the one piece of memory there is:
// each rider's last pose.

import type { RiderState } from "./protocol";

/** The two facts about a road this needs. `ride/route.ts` routes fit as they are. */
export interface RouteInfo {
  /** Metres from start to end; for a loop, all the way round. */
  length: number;
  /** A loop: distances wrap round. An open road stops at its ends. */
  closed: boolean;
}

export type RouteLookup = (routeId: string) => RouteInfo | undefined;

/** A rider's last report and when it arrived, on the same clock as the `nowMs` passed in. */
export interface PeerSample {
  state: RiderState;
  receivedAt: number;
}

/** Where a rider is expected to be, before any smoothing. */
export interface PeerPrediction {
  route: string;
  distanceM: number;
  direction: 1 | -1;
  /** The speed they are being carried forward at now: the reported speed, less as the report ages. */
  speedMps: number;
}

/** Where and how to draw a rider. Hand it back to `stepPeerPose` on the next frame. */
export interface PeerPose extends PeerPrediction {
  /** 1 while reports keep coming; falls to 0 as the rider goes silent. */
  opacity: number;
  /** When this pose was worked out, on the caller's clock. */
  atMs: number;
}

/** A report this old is still trusted in full: the rider is carried on at the reported speed. */
export const COAST_FULL_S = 0.5;
/** Past that, the speed they are carried at falls away to nothing over this long. */
export const COAST_FADE_S = 2;
/** A silent rider starts to fade after this long, */
export const FADE_AFTER_MS = 3000;
/** and is gone after this long. */
export const GONE_AFTER_MS = 5000;
/** How quickly a disagreement with a new report is worked off: about two thirds of it in this time. */
export const SMOOTH_S = 0.3;
/** A disagreement larger than this is not a correction but a move; the rider is placed, not slid. */
export const SNAP_M = 20;
/** Frames further apart than this were not continuous (a hidden tab); start afresh. */
export const MAX_FRAME_GAP_S = 1;

/**
 * How many seconds of travel to credit a rider whose last report is `ageS` old. Up to
 * `COAST_FULL_S` it is the age itself. After that they slow steadily to a stop, as a rider whose
 * connection dropped would be seen to, so the most they are ever carried is 1.5 s of travel.
 */
export function extrapolationS(ageS: number): number {
  if (!(ageS > 0)) return 0;
  if (ageS <= COAST_FULL_S) return ageS;
  const fading = Math.min(ageS - COAST_FULL_S, COAST_FADE_S);
  return COAST_FULL_S + fading - (fading * fading) / (2 * COAST_FADE_S);
}

/** The share of their reported speed a rider is still carried at, `ageS` after the report. */
function coastingShare(ageS: number): number {
  if (!(ageS > COAST_FULL_S)) return 1;
  return Math.max(0, 1 - (ageS - COAST_FULL_S) / COAST_FADE_S);
}

/** A distance brought onto the road: round the loop, or held at the ends of an open road. */
export function placeOnRoute(distanceM: number, route: RouteInfo): number {
  if (!Number.isFinite(distanceM)) return 0;
  if (route.closed) return ((distanceM % route.length) + route.length) % route.length;
  return Math.min(Math.max(distanceM, 0), route.length);
}

/**
 * How far `toM` is ahead of `fromM` along a road, in metres; negative when it is behind. On a loop
 * it is the short way round, so a rider just past the start line is a few metres ahead of one just
 * before it, not a lap behind.
 */
export function gapAlong(fromM: number, toM: number, route: RouteInfo): number {
  const gap = toM - fromM;
  if (!route.closed) return gap;
  const half = route.length / 2;
  return ((((gap + half) % route.length) + route.length) % route.length) - half;
}

/** Where a rider should be by now, going by their last report alone. `null` on a road unknown here. */
export function predictPeer(sample: PeerSample, nowMs: number, routes: RouteLookup): PeerPrediction | null {
  const { state } = sample;
  const route = routes(state.route);
  if (!route || !(route.length > 0)) return null;
  const ageS = Math.max(0, (nowMs - sample.receivedAt) / 1000);
  const moving = !state.paused && state.speedMps > 0;
  const travelled = moving ? state.speedMps * extrapolationS(ageS) : 0;
  const unbounded = state.distanceM + state.direction * travelled;
  const distanceM = placeOnRoute(unbounded, route);
  // Held at the end of an open road, they are standing there, whatever the report said.
  const stoppedAtEnd = !route.closed && distanceM !== unbounded;
  return {
    route: state.route,
    distanceM,
    direction: state.direction,
    speedMps: moving && !stoppedAtEnd ? state.speedMps * coastingShare(ageS) : 0,
  };
}

/** How solid to draw a rider not heard from for `silentMs`: 1, then fading, then 0. */
export function peerOpacity(silentMs: number): number {
  if (!(silentMs > FADE_AFTER_MS)) return 1;
  return Math.max(0, 1 - (silentMs - FADE_AFTER_MS) / (GONE_AFTER_MS - FADE_AFTER_MS));
}

/**
 * The pose to draw a rider in this frame.
 *
 * @param previous the pose this returned for the same rider last frame, or `null` for the first
 * @returns `null` when there is nothing to draw: the rider has been silent too long, or is on a
 *          road this client does not know
 */
export function stepPeerPose(
  previous: PeerPose | null,
  sample: PeerSample,
  nowMs: number,
  routes: RouteLookup,
): PeerPose | null {
  const opacity = peerOpacity(nowMs - sample.receivedAt);
  if (opacity <= 0) return null;
  const target = predictPeer(sample, nowMs, routes);
  const route = target && routes(target.route);
  if (!target || !route) return null;
  const placed: PeerPose = { ...target, opacity, atMs: nowMs };

  // A first sighting, another road (the two meet at the junction, so this is no jump in the
  // world), or a break in the frames: there is nothing to be smooth with.
  if (!previous || previous.route !== target.route) return placed;
  const dtS = (nowMs - previous.atMs) / 1000;
  if (!(dtS >= 0) || dtS > MAX_FRAME_GAP_S) return placed;
  if (dtS === 0) return { ...previous, opacity };

  // Carry the drawn rider on at the speed they are believed to have, then see how far off that is.
  const carry = target.direction * target.speedMps * dtS;
  const error = gapAlong(placeOnRoute(previous.distanceM + carry, route), target.distanceM, route);
  if (Math.abs(error) > SNAP_M) return placed;
  let step = carry + error * (1 - Math.exp(-dtS / SMOOTH_S));
  // Drawn too far ahead, they wait for the truth to catch up; a rider never rolls backwards.
  if (step * target.direction < 0) step = 0;
  return { ...placed, distanceM: placeOnRoute(previous.distanceM + step, route) };
}

/** What the tracker needs of a peer; the session's `Peer` fits. */
export interface TrackedPeer {
  id: string;
  state: RiderState | null;
  receivedAt: number | null;
}

export interface PeerTracker {
  /**
   * Works out this frame's pose for every peer that can be drawn. Call once a frame with the
   * session's peers and the session's clock. The map is reused from call to call.
   */
  update(peers: readonly TrackedPeer[], nowMs: number): ReadonlyMap<string, PeerPose>;
}

/** Keeps each peer's last pose between frames, which is all the memory smoothing needs. */
export function createPeerTracker(routes: RouteLookup): PeerTracker {
  const poses = new Map<string, PeerPose>();
  return {
    update(peers, nowMs) {
      const present = new Set<string>();
      for (const peer of peers) {
        const pose =
          peer.state !== null && peer.receivedAt !== null
            ? stepPeerPose(poses.get(peer.id) ?? null, { state: peer.state, receivedAt: peer.receivedAt }, nowMs, routes)
            : null;
        if (pose === null) continue;
        poses.set(peer.id, pose);
        present.add(peer.id);
      }
      for (const id of poses.keys()) {
        if (!present.has(id)) poses.delete(id);
      }
      return poses;
    },
  };
}
