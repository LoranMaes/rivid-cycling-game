// The simple shapes of the rider's own bike and hands, as plain numbers. They stand in for the real
// meshes (riderAsset.ts, cockpitRig.ts) when those files cannot be had; where the eye sits relative
// to the bars (`EYE_TO_BAR`) is decided here for both.
//
// Everything is at its real size, in metres, and laid out first in the bike's own space: the
// centre of the handlebar where the stem holds it is the origin, x is to the rider's right, y is
// up and z points back towards the rider (so ahead is -z, as for the eye). At the end it is moved
// to where the eye sees it from.
//
// No graphics card is needed to build it, so its size and triangle count can be tested.

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { type Field, type Frame, frameAlong, melt, puck, rod, roundedBox, type Shell, shellOf, squashed, type Vec3 } from "./cockpitSdf";
import { WHEEL_RADIUS_M } from "./cockpitMotion";

export type Arms = "sleeves" | "bare" | "none";

/** Colours a rider might want their own way, as 0xRRGGBB. */
export interface CockpitColours {
  frame: number;
  jersey: number;
  cuff: number;
  glove: number;
  tape: number;
  /** The small ring under the top cap. */
  accent: number;
}

export const DEFAULT_COLOURS: CockpitColours = {
  frame: 0x1c5f7a, // the sea in daylight
  jersey: 0x1d4350, // the sea at dusk, lifted enough to read as cloth
  cuff: 0xf2ecdf, // ash-white
  glove: 0x25282b,
  tape: 0x141516,
  accent: 0xe8c547, // sulphur
};

/**
 * Where the centre of the handlebar is, seen from an eye that looks level.
 *
 * On a real bike the bar is almost under the rider's chin: some 60 cm below the eye and only
 * 20 cm ahead, far below anything a screen shows while the rider looks up the road. For a flat
 * screen the eye is therefore set further back and lower, about where a camera on the rider's
 * chest would be, which is where the reference photographs were taken from. A headset shows the
 * true view and will want the true offset; the elbows below are placed from the eye too.
 */
export const EYE_TO_BAR: Vec3 = [0, -0.32, -0.52];

/** Hood to hood, centre to centre: a 42 cm bar. */
export const HOOD_SPACING_M = 0.42;
const HALF_BAR = HOOD_SPACING_M / 2;

// --- small vector helpers --------------------------------------------------------------------

type Vec2 = [number, number];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const size = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => scale(a, 1 / (size(a) || 1));
const along = (a: Vec3, direction: Vec3, distance: number): Vec3 => add(a, scale(direction, distance));
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);
const smooth = (low: number, high: number, value: number): number => {
  const t = clamp01((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};
const DEG = Math.PI / 180;

/** How far a point is from the line between a and b, and how far along it (0 at a, 1 at b). */
function toSegment(p: Vec3, a: Vec3, b: Vec3): { distance: number; t: number } {
  const ab = sub(b, a);
  const t = clamp01(dot(sub(p, a), ab) / (dot(ab, ab) || 1));
  return { distance: size(sub(p, along(a, ab, t))), t };
}

// --- the bike's own measurements --------------------------------------------------------------

/** The steering axis leans back by this from the road (the head angle). */
const HEAD_ANGLE = 73 * DEG;
/** Up along the steering axis, and square to it pointing ahead. */
const STEER_UP: Vec3 = [0, Math.sin(HEAD_ANGLE), Math.cos(HEAD_ANGLE)];
const STEER_AHEAD: Vec3 = [0, Math.cos(HEAD_ANGLE), -Math.sin(HEAD_ANGLE)];
const STEM_LENGTH = 0.1;
/** A stem is angled 6 degrees below square to the steerer, which leaves it rising a little to the front. */
const STEM_DIRECTION: Vec3 = unit(sub(scale(STEER_AHEAD, Math.cos(6 * DEG)), scale(STEER_UP, Math.sin(6 * DEG))));
/** The centre of the steerer where the stem clamps it. */
const STEERER: Vec3 = scale(STEM_DIRECTION, -STEM_LENGTH);
/** Down the steerer from the stem's centre: the stem's lower edge, spacers, headset cover, head tube. */
const STEM_HALF_HEIGHT = 0.02;
const SPACERS = 0.02;
const HEADSET_COVER = 0.012;
const HEAD_TUBE = 0.15;
const HEAD_TUBE_TOP = along(STEERER, STEER_UP, -(STEM_HALF_HEIGHT + SPACERS + HEADSET_COVER));
const FORK_CROWN = along(HEAD_TUBE_TOP, STEER_UP, -(HEAD_TUBE + 0.012));
/** The fork: 370 mm from crown to axle, the axle 45 mm ahead of the steering axis. */
const FORK_RAKE = 0.045;
const FORK_LENGTH = Math.sqrt(0.37 * 0.37 - FORK_RAKE * FORK_RAKE);
const AXLE: Vec3 = add(along(FORK_CROWN, STEER_UP, -FORK_LENGTH), scale(STEER_AHEAD, FORK_RAKE));

// --- paints -------------------------------------------------------------------------------------

/** The fine detail the shader adds to a surface. The numbers are shared with the GLSL. */
export const PATTERN = { plain: 0, tape: 1, cloth: 2, rubber: 3, skin: 4, tyre: 5, screen: 6, glove: 7, lacquer: 8, weave: 9 } as const;

interface Paint {
  colour: Vec3;
  rough: number;
  metal?: number;
  pattern?: number;
}

/** A screen colour as the linear colour the lighting works in. */
function linear(hex: number): Vec3 {
  const colour = new THREE.Color(hex);
  return [colour.r, colour.g, colour.b];
}

/** How a part is painted and how it moves. */
interface Look {
  paint: Paint;
  /** A second paint, used where `split` is below zero: a glove's edge on a hand, a cuff on a sleeve. */
  paint2?: Paint;
  split?: (p: Vec3) => number;
  /** How much a point follows the bike's sway and the bars' turn, each 0 to 1. Default: both fully. */
  follow?: Vec2 | ((p: Vec3) => Vec2);
  /** Extra darkening, 1 for none. */
  shade?: number | ((p: Vec3, n: Vec3) => number);
  /** Things with the same group do not darken each other. */
  group: number;
  /** What the part is, for the count of triangles. */
  name?: string;
  /** False for the arms themselves, which must not be shadowed by the stand-ins for the arms. */
  takesArmShadow?: boolean;
}

/** A surface with, optionally, a position on a texture for every corner. */
interface Skin extends Shell {
  uvs?: number[];
}

/** Collects parts into one set of arrays, so the whole cockpit is drawn in one go. */
class Mesh {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  paint: number[] = [];
  paint2: number[] = [];
  /** metal, pattern, shade, split */
  misc: number[] = [];
  /** the second paint's pattern, whether the arms' shadows fall on it */
  misc2: number[] = [];
  follow: number[] = [];
  groups: number[] = [];
  indices: number[] = [];
  /** Triangles by the name of the part, to see where the budget goes. */
  tally: Record<string, number> = {};

  get count(): number {
    return this.positions.length / 3;
  }

  add(skin: Skin, look: Look): void {
    const base = this.count;
    const second = look.paint2 ?? look.paint;
    for (let v = 0; v < skin.positions.length / 3; v++) {
      const p: Vec3 = [skin.positions[v * 3] ?? 0, skin.positions[v * 3 + 1] ?? 0, skin.positions[v * 3 + 2] ?? 0];
      const n: Vec3 = [skin.normals[v * 3] ?? 0, skin.normals[v * 3 + 1] ?? 1, skin.normals[v * 3 + 2] ?? 0];
      this.positions.push(...p);
      this.normals.push(...unit(n));
      this.uvs.push(skin.uvs?.[v * 2] ?? 0, skin.uvs?.[v * 2 + 1] ?? 0);
      this.paint.push(...look.paint.colour, look.paint.rough);
      this.paint2.push(...second.colour, second.rough);
      const shade = typeof look.shade === "function" ? look.shade(p, n) : (look.shade ?? 1);
      this.misc.push(look.paint.metal ?? 0, look.paint.pattern ?? PATTERN.plain, shade, look.split ? look.split(p) : 1);
      this.misc2.push(second.pattern ?? PATTERN.plain, look.takesArmShadow === false ? 0 : 1);
      const follow = typeof look.follow === "function" ? look.follow(p) : (look.follow ?? [1, 1]);
      this.follow.push(follow[0], follow[1]);
      this.groups.push(look.group);
    }
    for (const index of skin.indices) this.indices.push(base + index);
    const name = look.name ?? "small parts";
    this.tally[name] = (this.tally[name] ?? 0) + skin.indices.length / 3;
  }

  /** Adds another mesh, and optionally its mirror image across the bike's centre line. */
  append(other: Mesh, mirrored = false): void {
    const base = this.count;
    const flip = mirrored ? -1 : 1;
    for (let v = 0; v < other.count; v++) {
      this.positions.push((other.positions[v * 3] ?? 0) * flip, other.positions[v * 3 + 1] ?? 0, other.positions[v * 3 + 2] ?? 0);
      this.normals.push((other.normals[v * 3] ?? 0) * flip, other.normals[v * 3 + 1] ?? 0, other.normals[v * 3 + 2] ?? 0);
    }
    this.uvs.push(...other.uvs);
    this.paint.push(...other.paint);
    this.paint2.push(...other.paint2);
    this.misc.push(...other.misc);
    this.misc2.push(...other.misc2);
    this.follow.push(...other.follow);
    this.groups.push(...other.groups);
    for (const index of other.indices) this.indices.push(base + index);
    for (const [name, triangles] of Object.entries(other.tally)) this.tally[name] = (this.tally[name] ?? 0) + triangles;
  }

  /** Turns every triangle to face the way its corners' normals point, whatever order it was made in. */
  faceOutwards(): void {
    const p = (v: number): Vec3 => [this.positions[v * 3] ?? 0, this.positions[v * 3 + 1] ?? 0, this.positions[v * 3 + 2] ?? 0];
    const n = (v: number): Vec3 => [this.normals[v * 3] ?? 0, this.normals[v * 3 + 1] ?? 0, this.normals[v * 3 + 2] ?? 0];
    for (let t = 0; t < this.indices.length; t += 3) {
      const a = this.indices[t] ?? 0;
      const b = this.indices[t + 1] ?? 0;
      const c = this.indices[t + 2] ?? 0;
      const face = cross(sub(p(b), p(a)), sub(p(c), p(a)));
      if (dot(face, add(add(n(a), n(b)), n(c))) < 0) {
        this.indices[t + 1] = c;
        this.indices[t + 2] = b;
      }
    }
  }
}

// --- shapes made directly ----------------------------------------------------------------------

/** A smooth curve through points (Catmull-Rom), `steps` pieces between each pair. */
function curveThrough(points: Vec3[], steps: number): Vec3[] {
  const out: Vec3[] = [];
  const at = (i: number): Vec3 => points[Math.min(Math.max(i, 0), points.length - 1)] ?? [0, 0, 0];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const blend = (axis: 0 | 1 | 2): number =>
        0.5 * (2 * p1[axis] + (-p0[axis] + p2[axis]) * t + (2 * p0[axis] - 5 * p1[axis] + 4 * p2[axis] - p3[axis]) * t2 + (-p0[axis] + 3 * p1[axis] - 3 * p2[axis] + p3[axis]) * t3);
      out.push([blend(0), blend(1), blend(2)]);
    }
  }
  out.push(at(points.length - 1));
  return out;
}

/** The length of a path up to each of its points. */
function lengthsAlong(path: Vec3[]): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++) out.push((out[i - 1] ?? 0) + size(sub(path[i] ?? [0, 0, 0], path[i - 1] ?? [0, 0, 0])));
  return out;
}

/**
 * A tube along a path. Texture positions run in metres along it and once around it, so a wrap
 * of tape can be drawn on it.
 */
function tube(path: Vec3[], radiusAt: (lengthM: number, index: number) => number, sides: number): Skin {
  const skin: Required<Skin> = { positions: [], normals: [], indices: [], uvs: [] };
  const lengths = lengthsAlong(path);
  const point = (i: number): Vec3 => path[Math.min(Math.max(i, 0), path.length - 1)] ?? [0, 0, 0];
  let side: Vec3 = [0, 0, 0];
  for (let i = 0; i < path.length; i++) {
    const tangent = unit(sub(point(i + 1), point(i - 1)));
    if (i === 0) {
      const helper: Vec3 = Math.abs(tangent[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      side = unit(cross(tangent, helper));
    } else {
      // Carried along the path without twisting, so the wrap stays even through the bends.
      side = unit(sub(side, scale(tangent, dot(side, tangent))));
    }
    const other = cross(tangent, side);
    const radius = radiusAt(lengths[i] ?? 0, i);
    for (let k = 0; k <= sides; k++) {
      const angle = (k / sides) * 2 * Math.PI;
      const out = add(scale(side, Math.cos(angle)), scale(other, Math.sin(angle)));
      skin.positions.push(...along(point(i), out, radius));
      skin.normals.push(...out);
      skin.uvs.push(lengths[i] ?? 0, k / sides);
    }
    if (i > 0) {
      const ring = sides + 1;
      for (let k = 0; k < sides; k++) {
        const a = (i - 1) * ring + k;
        const b = i * ring + k;
        skin.indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  return skin;
}

/**
 * A shape turned on a lathe: an outline of [radius, height] points spun around an axis. Each
 * stretch of the outline keeps its own flat face, so machined parts have crisp edges; `round`
 * blends the faces for things like a tyre. The outline runs with the inside of the shape on its
 * left (bottom centre, out, up, back to the centre).
 */
function lathe(outline: Vec2[], origin: Vec3, axis: Vec3, sides: number, round = false): Skin {
  const skin: Required<Skin> = { positions: [], normals: [], indices: [], uvs: [] };
  const up = unit(axis);
  const helper: Vec3 = Math.abs(up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(cross(up, helper));
  const v = cross(up, u);
  const faceNormal = (i: number): Vec2 => {
    const a = outline[i] ?? [0, 0];
    const b = outline[i + 1] ?? a;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[1] - a[1]) / length, -(b[0] - a[0]) / length];
  };
  const ring = (point: Vec2, normal: Vec2, along01: number): void => {
    for (let k = 0; k <= sides; k++) {
      const angle = (k / sides) * 2 * Math.PI;
      const out = add(scale(u, Math.cos(angle)), scale(v, Math.sin(angle)));
      skin.positions.push(...add(along(origin, up, point[1]), scale(out, point[0])));
      skin.normals.push(...unit(add(scale(out, normal[0]), scale(up, normal[1]))));
      skin.uvs.push(k / sides, along01);
    }
  };
  const closed = round && Math.hypot((outline[0]?.[0] ?? 0) - (outline.at(-1)?.[0] ?? 1), (outline[0]?.[1] ?? 0) - (outline.at(-1)?.[1] ?? 1)) < 1e-9;
  let rings = 0;
  for (let i = 0; i < outline.length - 1; i++) {
    const a = outline[i] ?? [0, 0];
    const b = outline[i + 1] ?? a;
    let na = faceNormal(i);
    let nb = na;
    if (round) {
      const before = i > 0 ? faceNormal(i - 1) : closed ? faceNormal(outline.length - 2) : na;
      const after = i < outline.length - 2 ? faceNormal(i + 1) : closed ? faceNormal(0) : na;
      na = [na[0] + before[0], na[1] + before[1]];
      nb = [nb[0] + after[0], nb[1] + after[1]];
    }
    ring(a, na, i / (outline.length - 1));
    ring(b, nb, (i + 1) / (outline.length - 1));
    const first = rings * (sides + 1);
    for (let k = 0; k < sides; k++) {
      const p = first + k;
      const q = first + sides + 1 + k;
      skin.indices.push(p, q, p + 1, p + 1, q, q + 1);
    }
    rings += 2;
  }
  return skin;
}

/** A box with rounded edges, turned to a frame. */
function block(frame: Frame, half: Vec3, round: number): Skin {
  const geometry = new RoundedBoxGeometry(half[0] * 2, half[1] * 2, half[2] * 2, 3, round);
  const skin: Skin = { positions: [], normals: [], indices: Array.from(geometry.getIndex()?.array ?? []) };
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const turn = (x: number, y: number, z: number): Vec3 => add(add(scale(frame.x, x), scale(frame.y, y)), scale(frame.z, z));
  for (let i = 0; i < position.count; i++) {
    skin.positions.push(...add(frame.origin, turn(position.getX(i), position.getY(i), position.getZ(i))));
    skin.normals.push(...turn(normal.getX(i), normal.getY(i), normal.getZ(i)));
  }
  geometry.dispose();
  return skin;
}

/** A flat four-cornered patch with a picture on it. */
function patch(frame: Frame, halfWidth: number, halfHeight: number): Skin {
  const corner = (x: number, y: number): Vec3 => add(add(frame.origin, scale(frame.x, x * halfWidth)), scale(frame.y, y * halfHeight));
  return {
    positions: [...corner(-1, -1), ...corner(1, -1), ...corner(1, 1), ...corner(-1, 1)],
    normals: [...frame.z, ...frame.z, ...frame.z, ...frame.z],
    uvs: [0, 0, 1, 0, 1, 1, 0, 1],
    indices: [0, 1, 2, 0, 2, 3],
  };
}

/** The box around a few points, with room to spare. */
function boxAround(points: Vec3[], margin: number): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const point of points) {
    for (const axis of [0, 1, 2] as const) {
      min[axis] = Math.min(min[axis], point[axis] - margin);
      max[axis] = Math.max(max[axis], point[axis] + margin);
    }
  }
  return { min, max };
}

// --- contact darkening ---------------------------------------------------------------------------

/**
 * A stand-in for a solid thing, used to darken what is next to it. The world's shadows do not
 * reach the cockpit, and without this a hand looks pasted onto the hood it holds.
 */
interface Blocker {
  a: Vec3;
  b: Vec3;
  radius: number;
  group: number;
}

const GROUP = { bar: 1, hood: 2, stem: 3, computer: 4, frame: 5, hand: 6, arm: 7, fork: 8, small: 9, cable: 10 } as const;

/** How much of the sky a round thing hides from a point on a surface: 0 none, towards 1 all of it. */
function hidden(p: Vec3, n: Vec3, blocker: Blocker): number {
  const { t } = toSegment(p, blocker.a, blocker.b);
  const towards = sub(along(blocker.a, sub(blocker.b, blocker.a), t), p);
  const distance = Math.max(size(towards), blocker.radius * 0.6);
  const facing = Math.max(dot(n, towards) / distance, 0);
  const ratio = blocker.radius / distance;
  return Math.min(ratio * ratio * (0.35 + 0.65 * facing), 1);
}

// --- the parts ----------------------------------------------------------------------------------

/** The centre line of the left half of the bar: tops, the bend forward, the ramp, the hook, the drop. */
const BAR_POINTS: Vec3[] = [
  [0, 0, 0],
  [-0.05, 0, 0],
  [-0.1, 0, 0],
  [-0.15, 0, 0],
  [-0.18, 0, -0.005],
  [-0.199, -0.001, -0.022],
  [-0.2075, -0.002, -0.046],
  [-HALF_BAR, -0.005, -0.068],
  [-HALF_BAR - 0.0005, -0.016, -0.083],
  [-HALF_BAR - 0.002, -0.042, -0.089],
  [-HALF_BAR - 0.004, -0.074, -0.08],
  [-HALF_BAR - 0.006, -0.101, -0.056],
  [-HALF_BAR - 0.008, -0.118, -0.022],
  [-HALF_BAR - 0.011, -0.125, 0.016],
  [-HALF_BAR - 0.014, -0.128, 0.052],
];
/** Tape starts this far from the centre along the bar; nearer the stem the bar is bare. */
const TAPE_FROM = 0.078;
const FINISHING_TAPE = 0.013;
const BAR_RADIUS = 0.0119;
const CLAMP_RADIUS = 0.0159;
const TAPE_THICKNESS = 0.003;

/** Points along the left hood, from where it sits on the bar to the tip of its horn. */
const HOOD = {
  rear: [-HALF_BAR - 0.0005, 0.003, -0.058] as Vec3,
  middle: [-HALF_BAR, 0.011, -0.098] as Vec3,
  front: [-HALF_BAR + 0.0015, 0.016, -0.128] as Vec3,
  horn: [-HALF_BAR + 0.004, 0.036, -0.151] as Vec3,
  pivot: [-HALF_BAR + 0.001, -0.012, -0.136] as Vec3,
};

function buildBar(mesh: Mesh, colours: CockpitColours): void {
  const path = curveThrough(BAR_POINTS, 5);
  const lengths = lengthsAlong(path);
  const total = lengths.at(-1) ?? 0;
  const tapeEnd = TAPE_FROM + FINISHING_TAPE;
  /** Splits the path at a length, so two materials meet at a clean edge. */
  const stretch = (from: number, to: number): { points: Vec3[]; offset: number } => {
    const points: Vec3[] = [];
    const at = (length: number): Vec3 => {
      const i = Math.max(lengths.findIndex((l) => l >= length), 1);
      const a = lengths[i - 1] ?? 0;
      const b = lengths[i] ?? a + 1;
      return mix(path[i - 1] ?? [0, 0, 0], path[i] ?? [0, 0, 0], clamp01((length - a) / (b - a || 1)));
    };
    points.push(at(from));
    path.forEach((point, i) => {
      const l = lengths[i] ?? 0;
      if (l > from + 1e-4 && l < to - 1e-4) points.push(point);
    });
    points.push(at(to));
    return { points, offset: from };
  };
  const tape: Paint = { colour: linear(colours.tape), rough: 0.9, pattern: PATTERN.tape };
  const bare: Paint = { colour: [0.022, 0.022, 0.024], rough: 0.42 };
  const vinyl: Paint = { colour: [0.012, 0.012, 0.013], rough: 0.3 };

  // Bare bar by the stem: thick where it is clamped, slimming towards the tape.
  const centre = stretch(0, TAPE_FROM);
  mesh.add(
    tube(centre.points, (l) => CLAMP_RADIUS + (BAR_RADIUS + 0.0008 - CLAMP_RADIUS) * smooth(0.04, 0.072, l), 16),
    { paint: bare, group: GROUP.bar, name: "bar" },
  );
  // The strip of smooth tape that finishes the wrap.
  const finish = stretch(TAPE_FROM, tapeEnd);
  mesh.add(tube(finish.points, () => BAR_RADIUS + TAPE_THICKNESS + 0.0004, 16), { paint: vinyl, group: GROUP.bar, name: "bar" });
  // The wrap itself, a touch fatter where each turn overlaps the last; the shader draws the turns.
  const wrapped = stretch(tapeEnd, total);
  const skin = tube(wrapped.points, () => BAR_RADIUS + TAPE_THICKNESS, 16);
  for (let i = 0; i < (skin.uvs?.length ?? 0); i += 2) if (skin.uvs) skin.uvs[i] = (skin.uvs[i] ?? 0) + wrapped.offset;
  mesh.add(skin, { paint: tape, group: GROUP.bar, name: "bar" });

  // The plug in the end of the bar, facing the rider.
  const end = path.at(-1) ?? [0, 0, 0];
  const outwards = unit(sub(end, path.at(-2) ?? [0, 0, 0]));
  const r = BAR_RADIUS + TAPE_THICKNESS;
  mesh.add(
    lathe([[0, -0.004], [r - 0.0005, -0.004], [r + 0.0006, 0.0005], [r + 0.0006, 0.003], [r - 0.002, 0.0048], [0.004, 0.0052], [0, 0.0044]], end, outwards, 20),
    { paint: { colour: [0.02, 0.02, 0.022], rough: 0.35 }, group: GROUP.small },
  );
}

/** The rubber hood and, under it, the brake lever. */
function buildHood(mesh: Mesh): void {
  const lean = frameAlong(HOOD.middle, [0, 0, -1]);
  const body = squashed(
    melt(
      0.011,
      rod(HOOD.rear, HOOD.middle, 0.0195, 0.0185),
      rod(HOOD.middle, HOOD.front, 0.0185, 0.0172),
      rod(HOOD.front, HOOD.horn, 0.0168, 0.0142),
      rod(HOOD.front, HOOD.pivot, 0.0158, 0.0128),
    ),
    lean,
    [0.84, 1, 1],
  );
  const around = boxAround([HOOD.rear, HOOD.middle, HOOD.front, HOOD.horn, HOOD.pivot], 0.028);
  mesh.add(shellOf(body, around.min, around.max, 0.0042), {
    paint: { colour: [0.021, 0.021, 0.023], rough: 0.7, pattern: PATTERN.rubber },
    group: GROUP.hood,
    name: "hoods",
  });

  // The lever: a blade hanging from the front of the hood, curving back towards the drop.
  const blade: Vec3[] = [
    [-HALF_BAR + 0.001, -0.002, -0.149],
    [-HALF_BAR - 0.001, -0.05, -0.153],
    [-HALF_BAR - 0.004, -0.096, -0.141],
    [-HALF_BAR - 0.007, -0.13, -0.121],
  ];
  const [b0, b1, b2, b3] = blade as [Vec3, Vec3, Vec3, Vec3];
  const lever = squashed(melt(0.006, rod(b0, b1, 0.0075, 0.0058), rod(b1, b2, 0.0058, 0.006), rod(b2, b3, 0.006, 0.0078)), frameAlong(b1, [0, 0, -1]), [1.25, 1, 0.8]);
  const box = boxAround(blade, 0.014);
  mesh.add(shellOf(lever, box.min, box.max, 0.0042), { paint: { colour: [0.026, 0.026, 0.03], rough: 0.32 }, group: GROUP.hood, name: "levers" });
}

/** A brake hose from under the bar by the stem, looping ahead of the head tube and into the frame. */
function buildHose(mesh: Mesh): void {
  const points: Vec3[] = [
    [-0.085, -0.0155, -0.004],
    [-0.062, -0.019, -0.012],
    [-0.058, -0.045, -0.05],
    [-0.046, -0.095, -0.078],
    [-0.022, -0.15, -0.066],
    [0.006, -0.19, -0.034],
    [0.016, -0.205, -0.008],
  ];
  const path = curveThrough(points, 5);
  const lengths = lengthsAlong(path);
  const total = lengths.at(-1) ?? 1;
  mesh.add(tube(path, () => 0.0026, 6), {
    paint: { colour: [0.018, 0.018, 0.02], rough: 0.38 },
    group: GROUP.cable,
    // The top end moves with the bars, the bottom end is held by the frame; the hose bends between.
    follow: (p) => {
      // Each ring of the tube belongs to the nearest point of the path.
      let best = 0;
      let nearest = Infinity;
      path.forEach((point, i) => {
        const d = size(sub(p, point));
        if (d < nearest) {
          nearest = d;
          best = i;
        }
      });
      return [1, 1 - smooth(0.25, 1, (lengths[best] ?? 0) / total)];
    },
  });
}

/** Stem, top cap, spacers, the computer on its mount: everything on the centre line that turns with the bars. */
function buildCentre(mesh: Mesh, colours: CockpitColours): void {
  const black: Paint = { colour: [0.024, 0.024, 0.026], rough: 0.4 };
  const steel: Paint = { colour: [0.56, 0.57, 0.58], rough: 0.32, metal: 1 };

  // The stem: a clamp around the steerer, a body, and a clamp around the bar, forged as one piece.
  const stemFrame = frameAlong(mix(STEERER, [0, 0, 0], 0.5), STEM_DIRECTION, STEER_UP);
  const stem = melt(
    0.007,
    puck(along(STEERER, STEER_UP, -STEM_HALF_HEIGHT), along(STEERER, STEER_UP, STEM_HALF_HEIGHT), 0.0196, 0.003),
    roundedBox(stemFrame, [0.0155, 0.015, STEM_LENGTH / 2 - 0.004], 0.007),
    puck([-0.021, 0, 0], [0.021, 0, 0], 0.0228, 0.004),
  );
  const stemBox = boxAround([STEERER, [0, 0, 0]], 0.034);
  // The faceplate is a separate piece bolted on: where it meets the body there is a seam.
  const facePaint: Paint = { colour: [0.028, 0.028, 0.03], rough: 0.36 };
  mesh.add(shellOf(stem, stemBox.min, stemBox.max, 0.0036), {
    paint: black,
    paint2: facePaint,
    split: (p) => (Math.abs(p[0]) < 0.024 && size([0, p[1], p[2]]) < 0.03 ? dot(p, STEM_DIRECTION) * -1 + 0.0005 : 1),
    group: GROUP.stem,
    name: "stem",
  });

  // Four bolts on the faceplate and two pinching the steerer.
  const bolt = (at: Vec3, direction: Vec3): void => {
    mesh.add(
      lathe([[0, -0.002], [0.0042, -0.002], [0.0042, 0.0022], [0.0034, 0.003], [0.0022, 0.003], [0.0022, 0.0012], [0, 0.0012]], at, direction, 10),
      { paint: steel, group: GROUP.small, shade: (p) => (size(sub(p, at)) < 0.0026 ? 0.25 : 1) },
    );
  };
  for (const x of [-0.0145, 0.0145]) {
    for (const y of [-0.0145, 0.0145]) bolt(add(along([x, 0, 0], STEM_DIRECTION, 0.0205), scale(stemFrame.y, y)), STEM_DIRECTION);
  }
  for (const h of [-0.0105, 0.0105]) bolt(add(along(STEERER, STEER_UP, h), [-0.0185, 0, 0.011]), unit([-1, 0, 0.25]));

  // Top cap with its bolt, and a thin coloured ring: the one bright thing on the bike.
  const capBase = along(STEERER, STEER_UP, STEM_HALF_HEIGHT);
  mesh.add(lathe([[0.012, 0], [0.0188, 0], [0.0188, 0.0022], [0.012, 0.0022]], capBase, STEER_UP, 28), {
    paint: { colour: linear(colours.accent), rough: 0.3, metal: 0.85 },
    group: GROUP.small,
  });
  mesh.add(lathe([[0.004, 0.002], [0.0176, 0.002], [0.0176, 0.0042], [0.0152, 0.006], [0.0052, 0.0064], [0.0052, 0.0034], [0, 0.0034]], capBase, STEER_UP, 28), {
    paint: black,
    group: GROUP.small,
    shade: (p) => (size(sub(p, along(capBase, STEER_UP, 0.0034))) < 0.0056 ? 0.3 : 1),
  });

  // Two spacers and the cover of the headset, down to the frame.
  const below = along(STEERER, STEER_UP, -STEM_HALF_HEIGHT);
  const stack: Vec2[] = [
    [0.014, -SPACERS - HEADSET_COVER],
    [0.0243, -SPACERS - HEADSET_COVER],
    [0.0235, -SPACERS - HEADSET_COVER + 0.004],
    [0.0182, -SPACERS - 0.0008],
    [0.0176, -SPACERS - 0.0008],
    [0.0176, -SPACERS + 0.0004],
    [0.0182, -SPACERS + 0.0008],
    [0.0182, -SPACERS / 2 - 0.0005],
    [0.0176, -SPACERS / 2 - 0.0002],
    [0.0176, -SPACERS / 2 + 0.0002],
    [0.0182, -SPACERS / 2 + 0.0005],
    [0.0182, -0.0006],
    [0.0176, 0],
    [0.014, 0],
  ];
  mesh.add(lathe(stack, below, STEER_UP, 28), { paint: { colour: [0.02, 0.02, 0.022], rough: 0.34 }, group: GROUP.small });

  // The mount: a clamp on the bar to the right of the stem and an arm that carries the computer out in front.
  const tilt = COMPUTER_TILT;
  const screenUp: Vec3 = [0, Math.cos(tilt), Math.sin(tilt)];
  const screenAhead: Vec3 = [0, Math.sin(tilt), -Math.cos(tilt)];
  const face: Frame = { origin: COMPUTER_CENTRE, x: [1, 0, 0], y: screenAhead, z: screenUp };
  const under = along(COMPUTER_CENTRE, screenUp, -0.013);
  const arm = melt(
    0.006,
    puck([0.03, 0, 0], [0.043, 0, 0], 0.0205, 0.002),
    rod([0.0365, 0.006, -0.02], [0.034, 0.012, -0.052], 0.0062, 0.0056),
    rod([0.034, 0.012, -0.052], add(under, [0.004, 0, 0.012]), 0.0056, 0.006),
    puck(along(under, screenUp, -0.003), along(under, screenUp, 0.004), 0.017, 0.002),
  );
  const armBox = boxAround([[0.03, 0, 0], [0.043, 0, 0], under], 0.026);
  mesh.add(shellOf(arm, armBox.min, armBox.max, 0.003), { paint: { colour: [0.02, 0.02, 0.022], rough: 0.5 }, group: GROUP.small, name: "mount" });

  // The computer: a slim dark body, a glass face with the screen under it, two buttons on the near edge.
  mesh.add(block({ ...face, origin: along(COMPUTER_CENTRE, screenUp, -0.001) }, [COMPUTER_HALF[0], COMPUTER_HALF[1], 0.008], 0.005), {
    paint: { colour: [0.018, 0.018, 0.02], rough: 0.46 },
    group: GROUP.computer,
  });
  const glass = along(COMPUTER_CENTRE, screenUp, 0.0073);
  mesh.add(patch({ ...face, origin: glass }, COMPUTER_HALF[0] - 0.0022, COMPUTER_HALF[1] - 0.0022), {
    paint: { colour: [0.012, 0.013, 0.015], rough: 0.09 },
    group: GROUP.computer,
  });
  mesh.add(patch({ ...face, origin: along(add(glass, scale(screenAhead, 0.003)), screenUp, 0.0002) }, SCREEN_HALF[0], SCREEN_HALF[1]), {
    paint: { colour: [0.01, 0.01, 0.012], rough: 0.07, pattern: PATTERN.screen },
    group: GROUP.computer,
  });
  for (const x of [-0.014, 0.014]) {
    mesh.add(block({ ...face, origin: add(along(COMPUTER_CENTRE, screenAhead, -COMPUTER_HALF[1] - 0.0004), [x, 0, 0]) }, [0.0075, 0.0022, 0.003], 0.0012), {
      paint: { colour: [0.05, 0.05, 0.055], rough: 0.5 },
      group: GROUP.computer,
    });
  }
}

/** The computer is tipped back towards the rider, as riders set them, so the screen faces the eye. */
const COMPUTER_TILT = 26 * DEG;
const COMPUTER_CENTRE: Vec3 = [0, 0.046, -0.104];
/** Half its width and half its length. */
const COMPUTER_HALF: Vec2 = [0.0285, 0.05];
const SCREEN_HALF: Vec2 = [0.0235, 0.0376];

/** The head tube with the start of the top tube and down tube, and the fork below. */
function buildFrame(mesh: Mesh, colours: CockpitColours): void {
  const paint: Paint = { colour: linear(colours.frame), rough: 0.42, pattern: PATTERN.lacquer };
  const headBottom = along(HEAD_TUBE_TOP, STEER_UP, -HEAD_TUBE);
  const topTubeFrom = along(HEAD_TUBE_TOP, STEER_UP, -0.034);
  const topTubeTo = add(topTubeFrom, [0, -0.03, 0.34]);
  const downTubeFrom = along(HEAD_TUBE_TOP, STEER_UP, -0.108);
  const downTubeTo = add(downTubeFrom, [0, -0.2, 0.2]);
  const frame = melt(
    0.016,
    // The head tube, flat on top where the headset sits, flaring towards the fork.
    puck(HEAD_TUBE_TOP, along(HEAD_TUBE_TOP, STEER_UP, -0.03), 0.0238, 0.002),
    rod(along(HEAD_TUBE_TOP, STEER_UP, -0.024), along(headBottom, STEER_UP, 0.012), 0.0232, 0.0275),
    squashed(rod(topTubeFrom, topTubeTo, 0.0215, 0.018), frameAlong(topTubeFrom, [0, 0, 1]), [1, 0.82, 1]),
    squashed(rod(downTubeFrom, downTubeTo, 0.027, 0.027), frameAlong(downTubeFrom, sub(downTubeTo, downTubeFrom)), [0.92, 1, 1]),
  );
  const box = boxAround([HEAD_TUBE_TOP, headBottom, topTubeTo, downTubeTo], 0.036);
  mesh.add(shellOf(frame, box.min, box.max, 0.009), {
    paint,
    group: GROUP.frame,
    name: "frame",
    follow: [1, 0],
    // The tubes run on under the rider and out of sight; they darken towards the body.
    shade: (p) => 1 - 0.55 * smooth(0.12, 0.34, p[2]),
  });

  // Fork crown and blades. They turn with the bars.
  const blade = (side: number): Field => {
    const top: Vec3 = add(FORK_CROWN, [side * 0.043, -0.004, 0]);
    const bottom: Vec3 = add(AXLE, [side * 0.052, 0, 0]);
    const bend = add(mix(top, bottom, 0.55), scale(STEER_AHEAD, -0.006));
    return squashed(melt(0.01, rod(top, bend, 0.0145, 0.0115), rod(bend, bottom, 0.0115, 0.008)), frameAlong(top, STEER_AHEAD, STEER_UP), [0.72, 1, 1]);
  };
  const crown = roundedBox(frameAlong(along(FORK_CROWN, STEER_UP, -0.002), STEER_AHEAD, STEER_UP), [0.054, 0.013, 0.018], 0.011);
  const fork = melt(0.014, crown, blade(-1), blade(1), puck(along(FORK_CROWN, STEER_UP, 0.012), along(FORK_CROWN, STEER_UP, -0.004), 0.027, 0.003));
  const forkBox = boxAround([add(FORK_CROWN, [-0.06, 0, 0]), add(FORK_CROWN, [0.06, 0, 0]), AXLE], 0.03);
  mesh.add(shellOf(fork, forkBox.min, forkBox.max, 0.01), { paint, group: GROUP.fork, shade: 0.8, name: "fork" });
}

// --- hands and arms ---------------------------------------------------------------------------

/** Where the left elbow is, seen from the eye: low and wide, so the forearm reaches in from the corner. */
const ELBOW_FROM_EYE: Vec3 = [-0.345, -0.37, -0.27];
/** The way the upper arm runs back from the elbow towards the shoulder. */
const TOWARDS_SHOULDER: Vec3 = unit([0.37, 0.43, 0.82]);

/**
 * The left hand on its hood, as points in the bike's space.
 *
 * The hand has its own directions: along it towards the fingers, out of its back, and across it
 * towards the thumb. It is placed by saying where the skin between thumb and first finger goes:
 * on the hood, just behind the horn, which is what the hand hangs from on a real bike.
 */
function leftHand() {
  // From the wrist to the knuckles: ahead, a little inwards, sloping down onto the hood.
  const forward = unit([0.04, -0.12, -0.99]);
  // The palm is turned partly over from flat towards facing the bike: it rests on top of the
  // hood and down its outer side, with the thumb over the top to the inside.
  const backRough: Vec3 = [-Math.sin(HAND_TILT), Math.cos(HAND_TILT), 0];
  const back = unit(sub(backRough, scale(forward, dot(backRough, forward))));
  const thumbward = cross(forward, back);
  const turn = (p: Vec3): Vec3 => add(add(scale(thumbward, p[0]), scale(back, p[1])), scale(forward, p[2]));
  // The skin between thumb and first finger sits on the hood just behind its horn, which is what
  // a hand hangs from on a real bike: thumb down the inside, fingers down the outside.
  const origin = sub(WEB_AT, turn(WEB));
  /** A point given across, out of the back, and along the hand. */
  const at = (p: Vec3): Vec3 => add(origin, turn(p));
  const direction = (p: Vec3): Vec3 => unit(turn(p));
  return { origin, forward, back, thumbward, at, direction };
}

/** How far the palm is turned from facing the road towards facing the bike's centre. */
const HAND_TILT = 40 * DEG;
/** The first finger's knuckle, in the hand's own measure: across, out of the back, along. */
const INDEX_KNUCKLE: Vec3 = [0.027, 0, 0.094];
/** The skin between thumb and first finger: likewise, and where it goes on the bike. */
const WEB: Vec3 = [0.04, -0.01, 0.062];
const WEB_AT: Vec3 = [-HALF_BAR + 0.0015, 0.036, -0.112];

interface Finger {
  /** Knuckle, two joints and tip. */
  joints: [Vec3, Vec3, Vec3, Vec3];
  radii: [number, number, number, number];
}

/** The fingers, curled around the hood, and the thumb down its inner side. */
function fingersOf(hand: ReturnType<typeof leftHand>): { fingers: Finger[]; thumb: Finger } {
  const finger = (knuckle: Vec3, splay: number, lengths: Vec3, bends: Vec3, thickness: number): Finger => {
    const base = hand.direction([splay, 0, 1]);
    const palmward = scale(hand.back, -1);
    let bent = 0;
    let point = hand.at(knuckle);
    const joints: Vec3[] = [point];
    for (const i of [0, 1, 2] as const) {
      bent += bends[i] * DEG;
      point = along(point, unit(add(scale(base, Math.cos(bent)), scale(palmward, Math.sin(bent)))), lengths[i]);
      joints.push(point);
    }
    return { joints: joints as Finger["joints"], radii: [thickness, thickness * 0.9, thickness * 0.82, thickness * 0.72] };
  };
  const fingers = [
    // The first finger reaches forward around the front of the hood; the others wrap under it.
    finger(INDEX_KNUCKLE, 0.04, [0.045, 0.026, 0.022], [48, 70, 35], 0.0098),
    finger([0.006, 0.002, 0.098], 0.01, [0.049, 0.03, 0.023], [62, 78, 38], 0.01),
    finger([-0.013, 0, 0.092], -0.03, [0.045, 0.028, 0.022], [68, 80, 40], 0.0094),
    finger([-0.03, -0.004, 0.08], -0.07, [0.035, 0.02, 0.02], [70, 80, 40], 0.0085),
  ];
  const t0 = hand.at([0.026, -0.01, 0.022]);
  const t1 = along(t0, hand.direction([0.5, -0.22, 0.84]), 0.042);
  const t2 = along(t1, hand.direction([0.18, -0.6, 0.78]), 0.03);
  const t3 = along(t2, hand.direction([-0.1, -0.78, 0.62]), 0.024);
  return { fingers, thumb: { joints: [t0, t1, t2, t3], radii: [0.0135, 0.0112, 0.01, 0.0086] } };
}

function buildArm(mesh: Mesh, arms: Exclude<Arms, "none">, colours: CockpitColours): Blocker[] {
  const hand = leftHand();
  const { fingers, thumb } = fingersOf(hand);
  const gloved = 0.0012;
  // A full glove under a long sleeve, as in cool weather; a short-fingered one with bare arms.
  const fullFingers = arms === "sleeves";

  const chain = (finger: Finger, extra: number): Field => {
    const [a, b, c, d] = finger.joints;
    const [ra, rb, rc, rd] = finger.radii;
    return melt(0.004, rod(a, b, ra + extra, rb + extra), rod(b, c, rb + extra, rc + extra), rod(c, d, rc + extra, rd + extra));
  };
  const palm = melt(
    0.008,
    rod(hand.at([0.016, 0, 0.01]), hand.at([0.027, 0, 0.094]), 0.0125 + gloved, 0.0112 + gloved),
    rod(hand.at([0.004, 0.001, 0.008]), hand.at([0.006, 0.002, 0.098]), 0.013 + gloved, 0.0112 + gloved),
    rod(hand.at([-0.007, 0, 0.01]), hand.at([-0.013, 0, 0.092]), 0.0125 + gloved, 0.0105 + gloved),
    rod(hand.at([-0.017, -0.002, 0.012]), hand.at([-0.03, -0.004, 0.08]), 0.0118 + gloved, 0.0095 + gloved),
    rod(hand.at([0.02, -0.012, 0.014]), hand.at([0.03, -0.014, 0.052]), 0.0145 + gloved, 0.012 + gloved),
    rod(hand.at([-0.02, -0.01, 0.014]), hand.at([-0.027, -0.011, 0.064]), 0.012 + gloved, 0.0095 + gloved),
  );
  const digits = melt(0.0035, ...fingers.map((finger) => chain(finger, fullFingers ? gloved : 0.0004)));
  const wrist = hand.at([0, 0, 0]);
  const elbow = sub(ELBOW_FROM_EYE, EYE_TO_BAR);
  const forearm = unit(sub(wrist, elbow));
  const armFrame = frameAlong(wrist, forearm, hand.back);
  const upperEnd = along(elbow, TOWARDS_SHOULDER, 0.14);
  /** How far behind the wrist a point is, along the forearm. */
  const behindWrist = (p: Vec3): number => dot(sub(wrist, p), forearm);
  // The bare arm: an oval that swells towards the elbow, and the start of the upper arm behind it.
  const skinArm = squashed(
    melt(
      0.03,
      melt(0.02, rod(along(wrist, forearm, -0.012), along(wrist, forearm, -0.11), 0.0265, 0.036), rod(along(wrist, forearm, -0.11), elbow, 0.036, 0.043)),
      rod(elbow, upperEnd, 0.044, 0.05),
    ),
    armFrame,
    [1, 0.8, 1],
  );
  const handField = melt(0.009, palm, chain(thumb, gloved), digits);
  const whole = arms === "bare" ? melt(0.016, handField, skinArm) : melt(0.012, handField, squashed(rod(wrist, along(wrist, forearm, -0.04), 0.027, 0.027), armFrame, [1, 0.78, 1]));
  // The hand wants small triangles and the arm does not, so they are made separately from the same
  // shape, each cut off a little inside the other so that no gap can show between them.
  const HAND_ENDS = 0.03;
  const ARM_STARTS = 0.022;
  const body: Field = (x, y, z) => Math.max(whole(x, y, z), behindWrist([x, y, z]) - HAND_ENDS);
  const armOnly: Field = (x, y, z) => Math.max(whole(x, y, z), ARM_STARTS - behindWrist([x, y, z]));

  const glove: Paint = { colour: linear(colours.glove), rough: 0.82, pattern: PATTERN.glove };
  const skin: Paint = { colour: [0.47, 0.275, 0.19], rough: 0.52, pattern: PATTERN.skin };
  /** How far along a finger a point is, from its knuckle, in metres; and how near the finger it is. */
  const alongFinger = (p: Vec3, finger: Finger): { distance: number; length: number } => {
    let best = { distance: Infinity, length: 0 };
    let before = 0;
    for (const i of [0, 1, 2] as const) {
      const a = finger.joints[i];
      const b = finger.joints[i + 1] as Vec3;
      const { distance, t } = toSegment(p, a, b);
      const segment = size(sub(b, a));
      if (distance < best.distance) best = { distance, length: before + t * segment };
      before += segment;
    }
    return best;
  };
  /** Positive on the glove, negative on bare skin. */
  const gloveEdge = (p: Vec3): number => {
    let edge = 0.03;
    if (!fullFingers) {
      // A short-fingered glove stops halfway to the first joint; the thumb's a little further.
      for (const finger of fingers) {
        const { distance, length } = alongFinger(p, finger);
        if (distance < 0.016) edge = Math.min(edge, 0.021 - length);
      }
      const onThumb = alongFinger(p, thumb);
      if (onThumb.distance < 0.017) edge = Math.min(edge, 0.05 - onThumb.length);
    }
    // And at the wrist, where the cuff ends.
    return Math.min(edge, dot(sub(p, wrist), forearm) + 0.018);
  };
  /** The hand moves with the bars; the arm less and less towards the elbow, which stays with the body. */
  const followArm = (p: Vec3): Vec2 => {
    const back = dot(sub(wrist, p), forearm);
    const share = 1 - smooth(0.0, size(sub(wrist, elbow)), back);
    return [share, share];
  };
  const reach = boxAround([wrist, along(wrist, forearm, -HAND_ENDS), ...fingers.flatMap((finger) => finger.joints), ...thumb.joints], 0.034);
  const flesh = { paint: glove, paint2: skin, split: gloveEdge, follow: followArm, takesArmShadow: false };
  mesh.add(shellOf(body, reach.min, reach.max, 0.0048), { ...flesh, group: GROUP.hand, name: "hands" });
  if (arms === "bare") {
    const armBox = boxAround([wrist, elbow, upperEnd], 0.062);
    mesh.add(shellOf(armOnly, armBox.min, armBox.max, 0.009), { ...flesh, group: GROUP.arm, name: "arms" });
  }

  if (arms === "sleeves") {
    const cuffEnd = along(wrist, forearm, -0.006);
    const cuffStart = along(wrist, forearm, -0.03);
    const cloth = squashed(
      melt(
        0.03,
        melt(0.012, rod(cuffStart, cuffEnd, 0.031, 0.0295), rod(cuffStart, along(wrist, forearm, -0.12), 0.0305, 0.0405)),
        rod(along(wrist, forearm, -0.12), elbow, 0.0405, 0.05),
        rod(elbow, upperEnd, 0.052, 0.064),
      ),
      armFrame,
      [1, 0.84, 1],
    );
    // Folds: the cloth gathers on the inside of the bent elbow and rucks up a little above the cuff.
    const length = size(sub(wrist, elbow));
    const inside = unit(add(scale(armFrame.y, 0.5), scale(armFrame.x, 0.6)));
    const creased: Field = (x, y, z) => {
      const p: Vec3 = [x, y, z];
      const back = dot(sub(wrist, p), forearm);
      const radial = sub(sub(p, wrist), scale(forearm, -back));
      const around = unit(radial);
      const atElbow = Math.exp(-(((back - length) / 0.075) ** 2)) * (0.45 + 0.55 * clamp01(dot(around, inside) + 0.3));
      const atCuff = Math.exp(-(((back - 0.075) / 0.05) ** 2));
      const twist = dot(around, armFrame.x) * 0.9 + dot(around, armFrame.y) * 0.4;
      const folds =
        atElbow * 0.004 * Math.sin(back * 118 + twist * 2.2) +
        atCuff * 0.0009 * Math.sin(back * 95 + twist * 5.0 + 1.3) +
        0.0005 * Math.sin(back * 46 + twist * 4.0) * smooth(0.04, 0.09, back);
      return cloth(x, y, z) - folds;
    };
    const sleeveBox = boxAround([cuffEnd, elbow, upperEnd], 0.075);
    mesh.add(shellOf(creased, sleeveBox.min, sleeveBox.max, 0.009), {
      paint: { colour: linear(colours.jersey), rough: 0.95, pattern: PATTERN.cloth },
      paint2: { colour: linear(colours.cuff), rough: 0.9, pattern: PATTERN.cloth },
      // The last of the sleeve is a band of the second colour.
      split: (p) => dot(sub(wrist, p), forearm) - 0.006,
      follow: followArm,
      group: GROUP.arm,
      name: "sleeves",
      takesArmShadow: false,
    });
  }

  const knuckles = fingers[1]?.joints[0] ?? wrist;
  return [
    { a: wrist, b: knuckles, radius: 0.04, group: GROUP.hand },
    { a: knuckles, b: fingers[1]?.joints[2] ?? knuckles, radius: 0.028, group: GROUP.hand },
    { a: thumb.joints[1], b: thumb.joints[3], radius: 0.014, group: GROUP.hand },
    { a: along(wrist, forearm, -0.02), b: elbow, radius: 0.042, group: GROUP.arm },
  ];
}

/** The front wheel, about its own axle at the origin so that it can be spun. */
/** The wheel sways with the bike, and turns with the bars and on its own axle: the shader knows it by the 2. */
const WHEEL_FOLLOW: Vec2 = [1, 2];

function buildWheel(mesh: Mesh): void {
  const axis: Vec3 = [1, 0, 0];
  const r = WHEEL_RADIUS_M;
  const tyreCentre = r - 0.014;
  // The tyre: most of a circle in section, from one edge of the rim over the tread to the other.
  const tyre: Vec2[] = [];
  for (let i = 0; i <= 12; i++) {
    const angle = (-118 + (236 * i) / 12) * DEG;
    tyre.push([tyreCentre + 0.014 * Math.cos(angle), 0.014 * Math.sin(angle)]);
  }
  const bead = tyre[0] ?? [0, 0];
  mesh.add(lathe(tyre, [0, 0, 0], axis, 72, true), { paint: { colour: [0.018, 0.018, 0.019], rough: 0.86, pattern: PATTERN.tyre }, group: GROUP.fork, follow: WHEEL_FOLLOW, shade: 0.85 });
  // A deep rim, the kind made of carbon.
  const rim: Vec2[] = [[bead[0], -bead[1]], [r - 0.036, 0.0118], [r - 0.052, 0.0088], [r - 0.062, 0], [r - 0.052, -0.0088], [r - 0.036, -0.0118], [bead[0], bead[1]]];
  mesh.add(lathe(rim, [0, 0, 0], axis, 72, true), { paint: { colour: [0.024, 0.024, 0.026], rough: 0.36, pattern: PATTERN.weave }, group: GROUP.fork, follow: WHEEL_FOLLOW, shade: 0.8 });
  // Hub and spokes: thin steel, alternately to either flange.
  mesh.add(lathe([[0, -0.05], [0.009, -0.05], [0.009, -0.036], [0.021, -0.034], [0.021, -0.03], [0.011, -0.026], [0.011, 0.026], [0.021, 0.03], [0.021, 0.034], [0.009, 0.036], [0.009, 0.05], [0, 0.05]], [0, 0, 0], axis, 16), {
    paint: { colour: [0.03, 0.03, 0.033], rough: 0.35 },
    group: GROUP.fork, follow: WHEEL_FOLLOW,
    shade: 0.7,
  });
  const spokes = 20;
  for (let i = 0; i < spokes; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const atHub = ((i + 0.5 * side) / spokes) * 2 * Math.PI;
    const atRim = (i / spokes) * 2 * Math.PI;
    const from: Vec3 = [side * 0.032, 0.02 * Math.cos(atHub), 0.02 * Math.sin(atHub)];
    const to: Vec3 = [0, (r - 0.061) * Math.cos(atRim), (r - 0.061) * Math.sin(atRim)];
    mesh.add(tube([from, to], () => 0.0011, 4), { paint: { colour: [0.5, 0.5, 0.52], rough: 0.3, metal: 1 }, group: GROUP.fork, follow: WHEEL_FOLLOW, shade: 0.7 });
  }
  // The valve: the one thing on a wheel that shows it turning.
  mesh.add(lathe([[0, 0], [0.003, 0], [0.003, 0.03], [0.0018, 0.032], [0.0018, 0.04], [0, 0.04]], [0, 0, -(r - 0.062)], [0, 0, 1], 8), {
    paint: { colour: [0.6, 0.55, 0.4], rough: 0.35, metal: 1 },
    group: GROUP.fork, follow: WHEEL_FOLLOW,
  });
}

// --- putting it together ----------------------------------------------------------------------

/** One mesh's worth of numbers, ready to hand to the graphics card. */
export interface PartArrays {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  paint: Float32Array;
  paint2: Float32Array;
  misc: Float32Array;
  misc2: Float32Array;
  follow: Float32Array;
  indices: Uint32Array;
}

export interface CockpitParts {
  /** Everything but the wheel, in the eye's space. */
  body: PartArrays;
  /** The wheel, about its own axle; `axle` says where that is in the eye's space. */
  wheel: PartArrays;
  axle: Vec3;
  /** A point on the steering axis and its direction, in the eye's space. */
  steerPoint: Vec3;
  steerAxis: Vec3;
  /** The road under the bars: the line the bike sways about. */
  ground: Vec3;
  /** Stand-ins for the arms and hands, for the sun's shadow on the bike: two ends and a radius each. */
  armBlockers: { a: Vec3; b: Vec3; radius: number }[];
  /** Triangles by part. */
  tally: Record<string, number>;
}

function finish(mesh: Mesh, offset: Vec3, blockers: Blocker[]): PartArrays {
  mesh.faceOutwards();
  // Darken each corner by what stands close to it.
  for (let v = 0; v < mesh.count; v++) {
    const p: Vec3 = [mesh.positions[v * 3] ?? 0, mesh.positions[v * 3 + 1] ?? 0, mesh.positions[v * 3 + 2] ?? 0];
    const n: Vec3 = [mesh.normals[v * 3] ?? 0, mesh.normals[v * 3 + 1] ?? 0, mesh.normals[v * 3 + 2] ?? 0];
    let open = 1;
    for (const blocker of blockers) {
      if (blocker.group === mesh.groups[v]) continue;
      open *= 1 - 0.85 * hidden(p, n, blocker);
    }
    mesh.misc[v * 4 + 2] = (mesh.misc[v * 4 + 2] ?? 1) * Math.max(open, 0.12);
  }
  const positions = new Float32Array(mesh.positions);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] ?? 0) + offset[0];
    positions[i + 1] = (positions[i + 1] ?? 0) + offset[1];
    positions[i + 2] = (positions[i + 2] ?? 0) + offset[2];
  }
  return {
    positions,
    normals: new Float32Array(mesh.normals),
    uvs: new Float32Array(mesh.uvs),
    paint: new Float32Array(mesh.paint),
    paint2: new Float32Array(mesh.paint2),
    misc: new Float32Array(mesh.misc),
    misc2: new Float32Array(mesh.misc2),
    follow: new Float32Array(mesh.follow),
    indices: new Uint32Array(mesh.indices),
  };
}

export function buildCockpitParts(arms: Arms = "sleeves", colours: Partial<CockpitColours> = {}): CockpitParts {
  const paints = { ...DEFAULT_COLOURS, ...colours };
  // The left side is made once and mirrored for the right.
  const left = new Mesh();
  buildBar(left, paints);
  buildHood(left);
  buildHose(left);
  const leftArm = new Mesh();
  const armBlockers = arms === "none" ? [] : buildArm(leftArm, arms, paints);

  // The arms go first: they are nearest the eye, and what is drawn behind them afterwards costs nothing.
  const mesh = new Mesh();
  mesh.append(leftArm);
  mesh.append(leftArm, true);
  buildCentre(mesh, paints);
  buildFrame(mesh, paints);
  mesh.append(left);
  mesh.append(left, true);

  const mirror = (blocker: Blocker): Blocker => ({ ...blocker, a: [-blocker.a[0], blocker.a[1], blocker.a[2]], b: [-blocker.b[0], blocker.b[1], blocker.b[2]] });
  const oneSide: Blocker[] = [
    ...armBlockers,
    { a: HOOD.rear, b: HOOD.front, radius: 0.019, group: GROUP.hood },
    { a: HOOD.front, b: HOOD.horn, radius: 0.014, group: GROUP.hood },
    { a: [-0.19, 0, 0], b: [-0.03, 0, 0], radius: 0.015, group: GROUP.bar },
  ];
  const blockers: Blocker[] = [
    ...oneSide,
    ...oneSide.map(mirror),
    { a: STEERER, b: [0, 0, 0], radius: 0.021, group: GROUP.stem },
    { a: along(COMPUTER_CENTRE, [0, Math.sin(COMPUTER_TILT), -Math.cos(COMPUTER_TILT)], -0.03), b: along(COMPUTER_CENTRE, [0, Math.sin(COMPUTER_TILT), -Math.cos(COMPUTER_TILT)], 0.03), radius: 0.028, group: GROUP.computer },
    { a: HEAD_TUBE_TOP, b: FORK_CROWN, radius: 0.026, group: GROUP.frame },
  ];

  const wheel = new Mesh();
  buildWheel(wheel);

  const toEye = (p: Vec3): Vec3 => add(p, EYE_TO_BAR);
  return {
    body: finish(mesh, EYE_TO_BAR, blockers),
    wheel: finish(wheel, [0, 0, 0], []),
    axle: toEye(AXLE),
    steerPoint: toEye(STEERER),
    steerAxis: STEER_UP,
    ground: toEye([0, AXLE[1] - WHEEL_RADIUS_M, 0]),
    armBlockers: [...armBlockers, ...armBlockers.map(mirror)].map(({ a, b, radius }) => ({ a: toEye(a), b: toEye(b), radius })),
    tally: { ...mesh.tally, wheel: wheel.indices.length / 3 },
  };
}
