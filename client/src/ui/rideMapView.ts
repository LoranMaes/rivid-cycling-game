// How the ride's map looks at the island: where its view is centred, which way is up and how much
// it shows, and how that view moves from frame to frame without jitter or jumps.
//
// The world is in metres, x east and z south. Bearings are compass bearings in radians: 0 is
// north, a quarter turn is east.

import type { WorldRect } from "./shareCard";

/** Where a rider is and which way they are going. */
export interface MapPosition {
  x: number;
  z: number;
  /** Compass bearing of travel, in radians. */
  headingRad: number;
}

/** A road as the map draws it. */
export interface MapRoad {
  id: string;
  /** A loop: the last point leads back to the first. */
  closed: boolean;
  /** x, z pairs in world metres, in order along the road. */
  points: Float32Array;
}

/** Someone else on the island. */
export interface MapRider {
  x: number;
  z: number;
  colour: string;
  name: string;
}

/** `ahead`: close in, turned to the direction of travel. `whole`: every road, north up. */
export type MapMode = "ahead" | "whole";

/**
 * A view of the world: the point `focus` is held at `anchor` in the frame, the bearing
 * `bearingRad` points up, and the frame's height spans `metresTall`.
 */
export interface MapCamera {
  focusX: number;
  focusZ: number;
  /** Where in the frame the focus sits: 0 to 1 across, 0 to 1 down. */
  anchorX: number;
  anchorY: number;
  bearingRad: number;
  metresTall: number;
}

/** How far up the road the close view reaches, from the rider to the top of the frame. */
export const AHEAD_M = 400;
/** The rider sits this far down the frame in the close view, so most of it is road still to come. */
const RIDER_DOWN = 0.78;
/** Room left around the roads in the view of the whole route, as a share of the frame. */
const WHOLE_MARGIN = 0.14;
/** Seconds to move from one view to the other. */
export const VIEW_CHANGE_S = 0.9;
/** The map turns after the rider with this time constant: quick enough for a hairpin, slow enough not to twitch. */
const TURN_SETTLE_S = 0.4;
/** A sideways step in the rider's position (on to another road) is taken up over about this long. */
const POSITION_SETTLE_S = 0.35;
/** Further than this in one frame is not riding: it is a step to take up smoothly. */
const JUMP_M = 2.5;
/** Further than this is somewhere else altogether: the map goes there at once. */
const TELEPORT_M = 400;
/** The most time one frame may stand for, so a tab that slept does not finish every movement at a stroke. */
const MAX_STEP_S = 0.1;

/** The compass bearing of travel along a road's tangent (`tx` east, `tz` south), riding out (1) or back (-1). */
export function headingOf(tx: number, tz: number, direction: 1 | -1): number {
  return Math.atan2(tx * direction, -tz * direction);
}

/** The road's shape for the map: every `every`-th point of the centreline (x, y, z per point), and always the last. */
export function roadOutline(centreline: Float32Array, every: number): Float32Array {
  const count = Math.floor(centreline.length / 3);
  const kept: number[] = [];
  for (let i = 0; i < count; i += every) kept.push(centreline[i * 3] ?? 0, centreline[i * 3 + 2] ?? 0);
  if (count > 0 && (count - 1) % every !== 0) kept.push(centreline[(count - 1) * 3] ?? 0, centreline[(count - 1) * 3 + 2] ?? 0);
  return new Float32Array(kept);
}

/** The rectangle of the world that holds every road. */
export function boundsOf(roads: readonly MapRoad[]): WorldRect {
  let lowX = Number.POSITIVE_INFINITY;
  let highX = Number.NEGATIVE_INFINITY;
  let lowZ = Number.POSITIVE_INFINITY;
  let highZ = Number.NEGATIVE_INFINITY;
  for (const road of roads) {
    for (let i = 0; i + 1 < road.points.length; i += 2) {
      lowX = Math.min(lowX, road.points[i] ?? 0);
      highX = Math.max(highX, road.points[i] ?? 0);
      lowZ = Math.min(lowZ, road.points[i + 1] ?? 0);
      highZ = Math.max(highZ, road.points[i + 1] ?? 0);
    }
  }
  if (lowX > highX) return { minX: 0, minZ: 0, sizeX: 1, sizeZ: 1 };
  return { minX: lowX, minZ: lowZ, sizeX: highX - lowX, sizeZ: highZ - lowZ };
}

/** Where a point of the world falls in a frame of the given size, in the frame's own units. */
export function project(camera: MapCamera, frame: { width: number; height: number }, x: number, z: number): [x: number, y: number] {
  const scale = frame.height / camera.metresTall;
  const east = x - camera.focusX;
  const south = z - camera.focusZ;
  const cos = Math.cos(camera.bearingRad);
  const sin = Math.sin(camera.bearingRad);
  return [
    camera.anchorX * frame.width + (east * cos + south * sin) * scale,
    camera.anchorY * frame.height + (south * cos - east * sin) * scale,
  ];
}

/** The close view: the rider low in the frame, their direction of travel straight up it. */
export function aheadCamera(rider: MapPosition): MapCamera {
  return {
    focusX: rider.x,
    focusZ: rider.z,
    anchorX: 0.5,
    anchorY: RIDER_DOWN,
    bearingRad: rider.headingRad,
    metresTall: AHEAD_M / RIDER_DOWN,
  };
}

/**
 * The view of every road, north up.
 * @param aspect the frame's width over its height
 */
export function wholeCamera(bounds: WorldRect, aspect: number): MapCamera {
  const shape = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  const room = 1 - WHOLE_MARGIN * 2;
  return {
    focusX: bounds.minX + bounds.sizeX / 2,
    focusZ: bounds.minZ + bounds.sizeZ / 2,
    anchorX: 0.5,
    anchorY: 0.5,
    bearingRad: 0,
    metresTall: Math.max(bounds.sizeZ, bounds.sizeX / shape, 1) / room,
  };
}

/** The difference between two bearings, the short way round: between minus and plus half a turn. */
function shortWay(differenceRad: number): number {
  return Math.atan2(Math.sin(differenceRad), Math.cos(differenceRad));
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** A view part of the way from one to another. */
function between(from: MapCamera, to: MapCamera, t: number): MapCamera {
  // Zooming goes by ratio, so each frame grows or shrinks the picture by the same share.
  const metresTall = from.metresTall * (to.metresTall / from.metresTall) ** t;
  // The centre moves in step with how much is in view: slowly while close in, when a metre is
  // many pixels, and fast once zoomed out. That keeps the slide across the frame even.
  const spread = to.metresTall - from.metresTall;
  const moved = Math.abs(spread) > 1e-6 ? (metresTall - from.metresTall) / spread : t;
  return {
    focusX: mix(from.focusX, to.focusX, moved),
    focusZ: mix(from.focusZ, to.focusZ, moved),
    anchorX: mix(from.anchorX, to.anchorX, t),
    anchorY: mix(from.anchorY, to.anchorY, t),
    bearingRad: from.bearingRad + shortWay(to.bearingRad - from.bearingRad) * t,
    metresTall,
  };
}

/** Slow away, slow to arrive. */
const eased = (t: number): number => t * t * (3 - 2 * t);

export interface MapMotion {
  /**
   * Call once for every frame drawn.
   * @param dtS seconds since the last call
   * @param position where the rider really is now
   * @param aspect the frame's width over its height
   * @returns the view to draw, and where to draw the rider in the world
   */
  step(dtS: number, position: MapPosition, mode: MapMode, aspect: number): { camera: MapCamera; rider: MapPosition };
}

/**
 * Follows the rider. Riding, the rider is exactly where the ride says, every frame, so the map
 * scrolls as smoothly as the ride moves. What is eased is everything that would otherwise happen
 * at a stroke: the turn of the map when the direction changes (on to another road, round at the
 * top of the climb), the small sideways step between two roads at a junction, and the change
 * from one view to the other.
 *
 * @param bounds the rectangle holding every road, for the view of the whole route
 */
export function createMapMotion(bounds: WorldRect, options: { reducedMotion?: boolean } = {}): MapMotion {
  let last: MapPosition | null = null;
  /** The bearing at the top of the close view: the rider's heading, followed smoothly. */
  let bearing = 0;
  /** How far the rider is drawn from where they are, while a step is being taken up. */
  let asideX = 0;
  let asideZ = 0;
  /** 0 in the close view, 1 in the view of the whole route, in between on the way. */
  let whole = 0;

  return {
    step(dtS, position, mode, aspect) {
      const dt = Number.isFinite(dtS) && dtS > 0 ? Math.min(dtS, MAX_STEP_S) : 0;
      const target = mode === "whole" ? 1 : 0;
      if (!last) {
        bearing = position.headingRad;
        whole = target;
      } else {
        const stepM = Math.hypot(position.x - last.x, position.z - last.z);
        if (stepM > TELEPORT_M) {
          asideX = 0;
          asideZ = 0;
          bearing = position.headingRad;
        } else if (stepM > JUMP_M) {
          // Keep drawing the rider where they were, and let that difference run out.
          asideX += last.x - position.x;
          asideZ += last.z - position.z;
        }
        const keep = Math.exp(-dt / POSITION_SETTLE_S);
        asideX *= keep;
        asideZ *= keep;
        bearing = shortWay(bearing + shortWay(position.headingRad - bearing) * (1 - Math.exp(-dt / TURN_SETTLE_S)));
        const most = options.reducedMotion ? 1 : dt / VIEW_CHANGE_S;
        whole += Math.min(Math.max(target - whole, -most), most);
      }
      last = { x: position.x, z: position.z, headingRad: position.headingRad };

      const rider: MapPosition = { x: position.x + asideX, z: position.z + asideZ, headingRad: position.headingRad };
      const ahead = aheadCamera({ x: rider.x, z: rider.z, headingRad: bearing });
      const camera =
        whole <= 0 ? ahead : whole >= 1 ? wholeCamera(bounds, aspect) : between(ahead, wholeCamera(bounds, aspect), eased(whole));
      return { camera, rider };
    },
  };
}
