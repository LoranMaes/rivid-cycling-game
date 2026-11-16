// The simple shapes of a rider and a road bike, made from numbers. They stand in for the real
// meshes (riderAsset.ts) when those files cannot be had, and need no file themselves.
//
// Nearly everything is a "sweep": a rounded cross-section carried along a path, the way a limb, a
// frame tube, a tyre or a saddle is shaped. Each sweep belongs to one bone of `riderModelPose.ts`
// (or blends between two, where the trunk bends), and is modelled in that bone's own axes, then
// moved to the rest pose. The parts overlap at the joints with matching rounded ends, so a knee or
// an elbow shows no gap however it bends.
//
// Every vertex carries, besides position and normal:
//   aBone     first bone, second bone, share of the second
//   aSurface  what it is made of (`SURFACE`), how open it is to the sky (1 open, towards 0 in the
//             folds of the body and under the rider), and where it lies around and along its sweep,
//             which the shader uses to draw the hems and stripes of the kit.

import * as THREE from "three";
import { BIKE, BONE, REST, RIDER, at } from "./riderModelPose";

export type Detail = "full" | "low";
export const RIDER_TRIANGLE_BUDGET = { full: 25_000, low: 4_000 } as const;

/** What a surface is made of. The fragment shader in `riderModelShaders.ts` knows these numbers. */
export const SURFACE = {
  paint: 0,
  black: 1,
  rubber: 2,
  metal: 3,
  skin: 4,
  trunk: 5,
  thigh: 6,
  arm: 7,
  shin: 8,
  shoe: 9,
  helmet: 10,
  lens: 11,
  rearLamp: 12,
  frontLamp: 13,
  bottle: 14,
  rim: 15,
  saddle: 16,
  steel: 17,
} as const;

/** Parts that shade each other, but not themselves. Spinning parts are left unshaded. */
const GROUP = { bike: 0, trunk: 1, head: 2, armL: 3, armR: 4, legL: 5, legR: 6, spinning: 7 } as const;

/** How finely each level of detail is cut. */
const CUT = {
  full: { thin: 10, limb: 20, trunk: 30, wheel: 60, tyre: 8, steps: 1, capRings: 4, fine: true },
  low: { thin: 5, limb: 7, trunk: 9, wheel: 20, tyre: 4, steps: 0.36, capRings: 1, fine: false },
} as const;
type Cut = (typeof CUT)[Detail];

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);

/** Where the two lamps are, in the bike's axes: the middle of each lens. */
const seatTubeTop = BIKE.bb.clone().addScaledVector(BIKE.seatUp, 0.5);
const behindSeatTube = new THREE.Vector3(0, -BIKE.seatUp.z, BIKE.seatUp.y);
export const LAMP = {
  rear: seatTubeTop.clone().addScaledVector(BIKE.seatUp, 0.1).addScaledVector(behindSeatTube, 0.026),
  front: BIKE.barCentre.clone().add(at(0.068, -0.036)),
};

// ---------------------------------------------------------------------------------------------
// Sweeps

/** One cross-section of a sweep: a rounded outline about `c`, `rx` wide along `x`, and reaching `ryA` along `y` and `ryB` against it. */
interface Ring {
  c: THREE.Vector3;
  x: THREE.Vector3;
  y: THREE.Vector3;
  rx: number;
  ryA: number;
  ryB: number;
  /** 0 at the start of the sweep to 1 at its end. */
  along: number;
}

type End = "round" | "flat" | "open";

interface Paint {
  bone: number;
  /** A second bone, and how much of it each cross-section follows, by its place along the sweep. */
  blend?: { bone: number; share: (along: number) => number };
  surface: number;
  group: number;
  /** Mirrored to the rider's left. */
  mirror?: boolean;
}

interface SweepOptions {
  around: number;
  /** 2 is an ellipse; higher is squarer. */
  power?: number;
  start?: End;
  end?: End;
  /** The last cross-section joins the first: a ring, such as a tyre. */
  loop?: boolean;
  /** How far a rounded end reaches past the last cross-section. */
  startM?: number;
  endM?: number;
  /** Moves each vertex after it is placed, before normals are worked out. */
  shape?: (point: THREE.Vector3) => void;
}

/** A radius the same all round, or [across, along y], or [across, along y, against y]. */
type Radius = number | readonly [number, number] | readonly [number, number, number];

const radii = (r: Radius): [number, number, number] =>
  typeof r === "number" ? [r, r, r] : r.length === 2 ? [r[0], r[1], r[1]] : [r[0], r[1], r[2]];

/** A smooth curve through evenly spaced values, at `t` from 0 to the last index. */
function through(values: readonly number[], t: number): number {
  const last = values.length - 1;
  const i = Math.min(Math.floor(t), last - 1);
  const u = t - i;
  const p = (k: number): number => values[Math.min(Math.max(k, 0), last)] ?? 0;
  const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
  return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
}

/**
 * Cross-sections along a smooth path through `points`, with the outline growing and shrinking
 * through `sizes`. `side` fixes which way "across" is; without it the outline is simply carried
 * along without twisting, which suits a round tube that winds about, like handlebars.
 */
function along(points: THREE.Vector3[], sizes: readonly Radius[], samples: number, side?: THREE.Vector3): Ring[] {
  const curve = new THREE.CatmullRomCurve3(points, false, "centripetal");
  const split = sizes.map(radii);
  const [across, a, b] = [0, 1, 2].map((k) => split.map((r) => r[k] ?? 0)) as [number[], number[], number[]];
  const rings: Ring[] = [];
  let carried: THREE.Vector3 | null = null;
  for (let i = 0; i < samples; i++) {
    const t = samples === 1 ? 0 : i / (samples - 1);
    const tangent = points.length === 2 ? points[1]!.clone().sub(points[0]!).normalize() : curve.getTangent(t);
    const reference: THREE.Vector3 = side ?? carried ?? (Math.abs(tangent.y) < 0.9 ? Y : X);
    const x = reference.clone().addScaledVector(tangent, -reference.dot(tangent)).normalize();
    carried = x;
    const place = t * (points.length - 1);
    rings.push({
      c: points.length === 2 ? points[0]!.clone().lerp(points[1]!, t) : curve.getPoint(t),
      x,
      y: tangent.clone().cross(x),
      rx: Math.max(through(across, place), 0),
      ryA: Math.max(through(a, place), 0),
      ryB: Math.max(through(b, place), 0),
      along: t,
    });
  }
  return rings;
}

/** Round cross-sections stacked along a straight axis: a turned shape, such as a hub or a bottle. `profile` is [distance along, radius]. */
function turned(from: THREE.Vector3, axis: THREE.Vector3, profile: readonly (readonly [number, number])[]): Ring[] {
  const reference = Math.abs(axis.y) < 0.9 ? Y : X;
  const x = reference.clone().addScaledVector(axis, -reference.dot(axis)).normalize();
  const y = axis.clone().cross(x);
  const length = (profile[profile.length - 1]?.[0] ?? 1) - (profile[0]?.[0] ?? 0) || 1;
  return profile.map(([distance, r]) => ({
    c: from.clone().addScaledVector(axis, distance),
    x,
    y,
    rx: r,
    ryA: r,
    ryB: r,
    along: (distance - (profile[0]?.[0] ?? 0)) / length,
  }));
}

/** Collects the vertices of every part, already moved to the rest pose. */
class Shapes {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly bone: number[] = [];
  readonly surface: number[] = [];
  readonly group: number[] = [];
  readonly index: number[] = [];

  constructor(readonly cut: Cut) {}

  /** Number of cross-sections for a path that would have `samples` at full detail. */
  steps(samples: number, least = 2): number {
    return Math.max(least, Math.round(samples * this.cut.steps));
  }

  sweep(given: Ring[], paint: Paint, options: SweepOptions): void {
    const { around, power = 2, loop = false } = options;
    const start: End = loop ? "open" : (options.start ?? "round");
    const end: End = loop ? "open" : (options.end ?? "round");
    const first = given[0]!;
    const last = given[given.length - 1]!;
    const tangentOf = (ring: Ring): THREE.Vector3 => ring.x.clone().cross(ring.y);

    // Rounded ends: a few more cross-sections that shrink to a point, like half a ball.
    const rings: Ring[] = [];
    const capRings = this.cut.capRings;
    const dome = (ring: Ring, direction: number, lengthM: number | undefined, k: number): Ring => {
      const angle = (k / capRings) * (Math.PI / 2);
      const reach = lengthM ?? Math.min(ring.rx, (ring.ryA + ring.ryB) / 2);
      const shrink = k === capRings ? 0 : Math.cos(angle);
      return {
        ...ring,
        c: ring.c.clone().addScaledVector(tangentOf(ring), direction * reach * Math.sin(angle)),
        rx: ring.rx * shrink,
        ryA: ring.ryA * shrink,
        ryB: ring.ryB * shrink,
      };
    };
    if (start === "round") for (let k = capRings; k >= 1; k--) rings.push(dome(first, -1, options.startM, k));
    rings.push(...given);
    if (end === "round") for (let k = 1; k <= capRings; k++) rings.push(dome(last, 1, options.endM, k));

    // Vertices: each cross-section has one more than `around`, the last on top of the first, so
    // that "how far around" runs from 0 to 1 without a jump.
    const columns = around + 1;
    const points: THREE.Vector3[] = [];
    const bend = (value: number): number => Math.sign(value) * Math.abs(value) ** (2 / power);
    for (const ring of rings) {
      for (let j = 0; j < columns; j++) {
        const angle = (j / around) * Math.PI * 2;
        const [c, s] = [bend(Math.cos(angle)), bend(Math.sin(angle))];
        const point = ring.c.clone().addScaledVector(ring.x, ring.rx * c).addScaledVector(ring.y, (s >= 0 ? ring.ryA : ring.ryB) * s);
        options.shape?.(point);
        points.push(point);
      }
    }

    // Normals: every face's normal, weighted by its size, shared among its corners. The doubled
    // column and the two ends of a loop are counted as one, so shading runs smoothly across them.
    const rows = rings.length;
    const welded = (i: number, j: number): number => (loop ? i % rows : i) * columns + (j % around);
    const normals = points.map(() => new THREE.Vector3());
    const spans = loop ? rows : rows - 1;
    const [d1, d2, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < spans; i++) {
      for (let j = 0; j < around; j++) {
        const corners = [welded(i, j), welded(i, j + 1), welded(i + 1, j), welded(i + 1, j + 1)] as const;
        d1.subVectors(points[corners[3]]!, points[corners[0]]!);
        d2.subVectors(points[corners[2]]!, points[corners[1]]!);
        n.crossVectors(d1, d2);
        for (const corner of corners) normals[corner]!.add(n);
      }
    }
    for (let i = 0; i < rows; i++) {
      const ring = rings[i]!;
      // The tip of a rounded end is a point: its normal is simply along the sweep.
      const tip = ring.rx === 0 && ring.ryA === 0 ? tangentOf(ring).multiplyScalar(i < rows / 2 ? -1 : 1) : null;
      for (let j = 0; j < columns; j++) {
        const normal = normals[i * columns + j]!;
        if (tip) normal.copy(tip);
        else if (j === around) normal.copy(normals[i * columns]!);
        else if (normal.lengthSq() < 1e-20) normal.copy(points[i * columns + j]!).sub(ring.c);
        normal.normalize();
      }
    }

    const base = this.add(points, normals, (k) => [(k % columns) / around, rings[Math.floor(k / columns)]!.along], paint);
    for (let i = 0; i < spans; i++) {
      const next = loop ? (i + 1) % rows : i + 1;
      for (let j = 0; j < around; j++) {
        const [a, b, c, d] = [i * columns + j, i * columns + j + 1, next * columns + j, next * columns + j + 1];
        // A quad whose two leading corners are the same point (the tip of an end) is one triangle.
        if (rings[i]!.rx > 0 || rings[i]!.ryA > 0) this.triangle(base + a, base + b, base + c, paint);
        if (rings[next]!.rx > 0 || rings[next]!.ryA > 0) this.triangle(base + b, base + d, base + c, paint);
      }
    }

    // Flat ends: a fan of triangles with its own vertices, so the edge stays crisp.
    for (const [kind, ring, row, facing] of [[start, first, 0, -1], [end, last, rows - 1, 1]] as const) {
      if (kind !== "flat") continue;
      const normal = tangentOf(ring).multiplyScalar(facing);
      const rim = points.slice(row * columns, row * columns + columns);
      const fan = this.add([ring.c.clone(), ...rim], [normal, ...rim.map(() => normal)], () => [0, ring.along], paint);
      for (let j = 0; j < around; j++) {
        if (facing > 0) this.triangle(fan, fan + 1 + j, fan + 2 + j, paint);
        else this.triangle(fan, fan + 2 + j, fan + 1 + j, paint);
      }
    }
  }

  private triangle(a: number, b: number, c: number, paint: Paint): void {
    // Mirroring turns a face inside out, so its corners are listed the other way round.
    if (paint.mirror) this.index.push(a, c, b);
    else this.index.push(a, b, c);
  }

  /** Adds vertices given in the bone's own axes, and returns the index of the first. */
  private add(points: THREE.Vector3[], normals: THREE.Vector3[], place: (k: number) => [around: number, along: number], paint: Paint): number {
    const base = this.position.length / 3;
    const rest = REST.bones[paint.bone]!;
    const flip = paint.mirror ? -1 : 1;
    const [p, n] = [new THREE.Vector3(), new THREE.Vector3()];
    points.forEach((point, k) => {
      p.set(point.x * flip, point.y, point.z).applyMatrix4(rest);
      n.copy(normals[k]!).setX(normals[k]!.x * flip).transformDirection(rest);
      const [around, alongSweep] = place(k);
      this.position.push(p.x, p.y, p.z);
      this.normal.push(n.x, n.y, n.z);
      const share = paint.blend ? Math.min(Math.max(paint.blend.share(alongSweep), 0), 1) : 0;
      this.bone.push(paint.bone, paint.blend?.bone ?? paint.bone, share);
      this.surface.push(paint.surface, 1, around, alongSweep);
      this.group.push(paint.group);
    });
    return base;
  }
}

// ---------------------------------------------------------------------------------------------
// The bike

const smooth = (from: number, to: number, value: number): number => {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

function addBike(shapes: Shapes): void {
  const { cut } = shapes;
  const { bb, rearAxle, frontAxle, seatUp, steerUp, headTop, headBottom, steererTop, barCentre } = BIKE;
  const frame: Paint = { bone: BONE.frame, surface: SURFACE.paint, group: GROUP.bike };
  const tube = (from: THREE.Vector3, to: THREE.Vector3, sizes: readonly [Radius, Radius], paint: Paint, ends: End = "open", side = X): void =>
    shapes.sweep(along([from, to], sizes, 2, side), paint, { around: cut.thin, start: ends, end: ends });
  const out = (point: THREE.Vector3, rightM: number): THREE.Vector3 => point.clone().setX(rightM);

  // --- the frame: two triangles of tubes, as on any road bike
  const downTubeTop = headBottom.clone().addScaledVector(steerUp, 0.032);
  tube(bb, seatTubeTop, [[0.018, 0.022], [0.017, 0.02]], frame);
  tube(bb.clone().addScaledVector(seatUp, 0.455), headTop.clone().addScaledVector(steerUp, -0.036), [[0.018, 0.016], [0.02, 0.018]], frame);
  tube(bb, downTubeTop, [[0.025, 0.029], [0.024, 0.027]], frame);
  shapes.sweep(turned(headBottom, steerUp, [[-0.004, 0.03], [0.07, 0.027], [0.154, 0.025]]), frame, { around: cut.thin, start: "flat", end: "flat" });
  shapes.sweep(turned(out(bb, -0.039), X, [[0, 0.025], [0.078, 0.025]]), frame, { around: cut.thin, start: "flat", end: "flat" });
  for (const mirror of [false, true]) {
    const side = { ...frame, mirror };
    tube(out(bb, 0.034), out(rearAxle, 0.066), [[0.009, 0.016], [0.008, 0.01]], side, "round");
    tube(out(bb.clone().addScaledVector(seatUp, 0.385), 0.022), out(rearAxle, 0.066).setY(rearAxle.y + 0.008), [[0.007, 0.011], [0.007, 0.009]], side, "round");
  }

  // --- seatpost and saddle
  const black: Paint = { ...frame, surface: SURFACE.black };
  const saddle = RIDER.saddle;
  tube(seatTubeTop.clone().addScaledVector(seatUp, -0.02), saddle.clone().addScaledVector(seatUp, -0.03), [[0.012, 0.017], [0.012, 0.017]], black);
  const seat = (aheadM: number, belowM: number): THREE.Vector3 => saddle.clone().add(at(aheadM, -belowM));
  shapes.sweep(
    along(
      [seat(-0.135, 0.008), seat(-0.09, 0.013), seat(-0.02, 0.016), seat(0.06, 0.016), seat(0.135, 0.018)],
      [[0.036, 0.011, 0.011], [0.068, 0.014, 0.012], [0.058, 0.014, 0.014], [0.026, 0.013, 0.013], [0.017, 0.011, 0.011]],
      shapes.steps(11, 4),
      X,
    ),
    { ...frame, surface: SURFACE.saddle },
    { around: cut.thin + 2, power: 2.6, startM: 0.014, endM: 0.014 },
  );

  // --- the rear lamp, on the back of the seatpost
  shapes.sweep(
    along([LAMP.rear.clone().addScaledVector(seatUp, -0.022), LAMP.rear.clone().addScaledVector(seatUp, 0.022)], [[0.011, 0.007, 0.012], [0.011, 0.007, 0.012]], 2, X),
    { ...frame, surface: SURFACE.rearLamp },
    { around: cut.thin, power: 3.5, startM: 0.004, endM: 0.004 },
  );

  // --- a bottle in its cage on the down tube
  const downTube = downTubeTop.clone().sub(bb).normalize();
  const aboveDownTube = new THREE.Vector3(0, -downTube.z, downTube.y);
  const bottleFoot = bb.clone().addScaledVector(downTube, 0.17).addScaledVector(aboveDownTube, 0.068);
  shapes.sweep(turned(bottleFoot, downTube, [[0, 0.031], [0.01, 0.0365], [0.15, 0.0365], [0.175, 0.03], [0.19, 0.02]]), { ...frame, surface: SURFACE.bottle }, { around: cut.thin + 2, start: "flat", end: "flat" });
  if (cut.fine) {
    shapes.sweep(turned(bottleFoot, downTube, [[0.19, 0.017], [0.214, 0.015]]), black, { around: cut.thin, start: "flat", end: "flat" });
    // The cage: a strap up each side of the bottle.
    for (const mirror of [false, true]) {
      tube(bottleFoot.clone().addScaledVector(aboveDownTube, -0.034).setX(0.012), bottleFoot.clone().addScaledVector(downTube, 0.13).setX(0.037), [0.004, 0.004], { ...black, mirror });
    }
  }

  // --- the fork, the steerer, the stem and the bars all turn together
  const steer: Paint = { ...frame, bone: BONE.steer };
  const steerBlack: Paint = { ...steer, surface: SURFACE.black };
  const crown = headBottom.clone().addScaledVector(steerUp, -0.014);
  shapes.sweep(along([out(crown, -0.05), out(crown, 0.05)], [[0.016, 0.026], [0.016, 0.026]], 2, steerUp), steer, { around: cut.thin, power: 2.6, startM: 0.01, endM: 0.01 });
  for (const mirror of [false, true]) {
    shapes.sweep(
      along(
        [out(crown, 0.045), out(crown.clone().addScaledVector(steerUp, -0.2), 0.05), out(frontAxle, 0.054)],
        [[0.011, 0.023], [0.0095, 0.017], [0.0075, 0.011]],
        shapes.steps(7, 3),
        X,
      ),
      { ...steer, mirror },
      { around: cut.thin, start: "open" },
    );
  }
  shapes.sweep(turned(headTop, steerUp, [[0.002, 0.0195], [0.052, 0.0195]]), steerBlack, { around: cut.thin, start: "open", end: "flat" });
  tube(steererTop, barCentre, [[0.016, 0.018], [0.015, 0.017]], steerBlack, "round");

  // Drop bars: along the tops, forward to the hoods, down round the hooks and back along the drops.
  const bar = (rightM: number, aheadM: number, upM: number): THREE.Vector3 => barCentre.clone().add(at(aheadM, upM, rightM));
  const half: [number, number, number][] = [
    [0.07, 0, 0], [0.14, 0, 0], [0.178, 0.008, 0], [0.196, 0.035, -0.002], [0.2, 0.068, -0.008], [0.2, 0.089, -0.03],
    [0.2, 0.087, -0.07], [0.2, 0.063, -0.108], [0.2, 0.025, -0.124], [0.2, -0.025, -0.128],
  ];
  const barPath = [...half.map(([r, a, u]) => bar(-r, a, u)).reverse(), bar(0, 0, 0), ...half.map(([r, a, u]) => bar(r, a, u))];
  shapes.sweep(along(barPath, barPath.map(() => 0.0135), shapes.steps(70, 21)), { ...steer, surface: SURFACE.rubber }, { around: cut.fine ? 8 : 4 });
  shapes.sweep(turned(bar(-0.022, 0, 0), X, [[0, 0.02], [0.044, 0.02]]), steerBlack, { around: cut.thin, start: "flat", end: "flat" });

  for (const mirror of [false, true]) {
    // The brake hoods the hands rest on, and the lever blades below them.
    shapes.sweep(
      along(
        [bar(BIKE.hoodOutM, 0.056, -0.005), bar(BIKE.hoodOutM, 0.085, 0.008), bar(BIKE.hoodOutM, 0.108, 0.02), bar(BIKE.hoodOutM, 0.124, 0.036)],
        [0.016, [0.017, 0.021], [0.016, 0.02], [0.012, 0.013]],
        shapes.steps(7, 3),
        X,
      ),
      { ...steer, surface: SURFACE.rubber, mirror },
      { around: cut.thin },
    );
    if (cut.fine) {
      shapes.sweep(
        along([bar(BIKE.hoodOutM, 0.118, 0.012), bar(BIKE.hoodOutM, 0.125, -0.04), bar(BIKE.hoodOutM, 0.108, -0.1)], [[0.007, 0.0045], [0.007, 0.004], [0.006, 0.0035]], 6, X),
        { ...steerBlack, mirror },
        { around: 6 },
      );
    }
  }

  // --- the front lamp, under the bars: a small barrel with its lens facing ahead
  const lampBack = LAMP.front.clone().addScaledVector(FORWARD, -0.056);
  shapes.sweep(turned(lampBack, FORWARD, [[0, 0.011], [0.006, 0.015], [0.05, 0.016], [0.053, 0.0155]]), steerBlack, { around: cut.thin, start: "flat", end: "open" });
  shapes.sweep(turned(lampBack, FORWARD, [[0.053, 0.0145], [0.056, 0.0135]]), { ...steer, surface: SURFACE.frontLamp }, { around: cut.thin, start: "open", end: "flat" });

  // --- cranks, chainrings and pedals, modelled with the right crank straight up
  const crank: Paint = { bone: BONE.crank, surface: SURFACE.black, group: GROUP.spinning };
  const steel: Paint = { ...frame, surface: SURFACE.steel };
  shapes.sweep(turned(out(bb, 0.0425), X, [[0, 0.105], [0.004, 0.105]]), crank, { around: cut.wheel / 2, start: "flat", end: "flat" });
  shapes.sweep(turned(out(bb, 0.047), X, [[0, 0.034], [0.02, 0.024]]), crank, { around: cut.thin, start: "open", end: "flat" });
  if (cut.fine) shapes.sweep(turned(out(bb, 0.035), X, [[0, 0.076], [0.003, 0.076]]), crank, { around: cut.wheel / 2, start: "flat", end: "flat" });
  for (const side of [1, -1] as const) {
    const foot = at(0, bb.y + side * BIKE.crankM, side * 0.071);
    shapes.sweep(along([out(bb, side * 0.069), foot], [[0.007, 0.02], [0.007, 0.013]], 2, X), crank, { around: cut.thin, power: 3, startM: 0.016, endM: 0.012 });
    // The pedal is round about its axle, so it looks right whatever angle the foot holds it at.
    const pedal: [number, number][] = [[0, 0.007], [0.012, 0.007], [0.02, 0.013], [0.076, 0.013], [0.088, 0.008]];
    shapes.sweep(turned(out(foot, side * 0.077), side === 1 ? X : X.clone().negate(), pedal), crank, { around: cut.thin, start: "flat", end: "flat" });
  }

  // --- wheels
  for (const [axle, bone, rear] of [[rearAxle, BONE.rearWheel, true], [frontAxle, BONE.frontWheel, false]] as const) {
    const wheel: Paint = { bone, surface: SURFACE.rubber, group: GROUP.spinning };
    const ring = (radiusM: number, rx: number, outwards: number, inwards: number): Ring[] =>
      Array.from({ length: cut.wheel }, (_, k) => {
        const angle = (k / cut.wheel) * Math.PI * 2;
        const spoke = new THREE.Vector3(0, Math.cos(angle), Math.sin(angle));
        return { c: axle.clone().addScaledVector(spoke, radiusM), x: X, y: spoke, rx, ryA: outwards, ryB: inwards, along: k / cut.wheel };
      });
    shapes.sweep(ring(BIKE.wheelRadiusM - 0.0145, 0.014, 0.0145, 0.012), wheel, { around: cut.tyre, loop: true });
    shapes.sweep(ring(0.3, 0.0125, 0.012, 0.027), { ...wheel, surface: SURFACE.rim }, { around: cut.tyre, loop: true, power: 1.7 });
    const halfHub = rear ? 0.066 : 0.05;
    shapes.sweep(turned(out(axle, -halfHub), X, [[0, 0.008], [0.014, 0.017], [halfHub * 2 - 0.014, 0.017], [halfHub * 2, 0.008]]), { ...wheel, surface: SURFACE.black }, { around: cut.thin, start: "flat", end: "flat" });
    if (rear) shapes.sweep(turned(out(axle, 0.018), X, [[0, 0.058], [0.038, 0.025]]), { ...wheel, surface: SURFACE.steel }, { around: cut.thin * 2, start: "flat", end: "flat" });
    if (cut.fine) {
      // The brake disc: a flat ring, so the hub and the far side of the wheel show through its middle.
      const disc = Array.from({ length: 24 }, (_, k) => {
        const angle = (k / 24) * Math.PI * 2;
        const spoke = new THREE.Vector3(0, Math.cos(angle), Math.sin(angle));
        return { c: out(axle, rear ? -0.049 : -0.041).addScaledVector(spoke, 0.061), x: X, y: spoke, rx: 0.0012, ryA: 0.01, ryB: 0.01, along: k / 24 };
      });
      shapes.sweep(disc, { ...wheel, surface: SURFACE.steel }, { around: 4, loop: true });
    }
  }

  // --- the chain and the rear derailleur: only seen close to
  if (cut.fine) {
    const chainOut = 0.0445;
    const behind = (aheadM: number, upM: number): THREE.Vector3 => at(-0.405 + aheadM, upM, chainOut);
    const jockeys = [behind(0.012, 0.272), behind(0.034, 0.212)] as const;
    const run = (from: THREE.Vector3, to: THREE.Vector3): void => tube(from, to, [[0.0032, 0.0045], [0.0032, 0.0045]], steel);
    run(at(0, bb.y + 0.105, chainOut), behind(0, rearAxle.y + 0.042));
    run(at(-0.004, bb.y - 0.105, chainOut), jockeys[1].clone().setY(jockeys[1].y - 0.02));
    run(jockeys[1].clone().add(at(-0.019, 0)), jockeys[0].clone().add(at(-0.019, 0)));
    for (const jockey of jockeys) shapes.sweep(turned(out(jockey, chainOut - 0.004), X, [[0, 0.021], [0.008, 0.021]]), black, { around: 10, start: "flat", end: "flat" });
    tube(jockeys[0].clone().setX(chainOut + 0.008), jockeys[1].clone().setX(chainOut + 0.008), [[0.003, 0.012], [0.003, 0.012]], black, "round");
    tube(out(rearAxle, 0.07).setY(rearAxle.y - 0.012), jockeys[0].clone().setX(0.066), [[0.011, 0.014], [0.009, 0.012]], black, "round");
  }
}

// ---------------------------------------------------------------------------------------------
// The rider

function addRider(shapes: Shapes): void {
  const { cut } = shapes;
  const { trunk } = RIDER;

  // --- trunk: from the seat to the base of the neck, bending between hips and chest
  shapes.sweep(
    along(
      [trunk(-0.085, 0), trunk(-0.02, 0.01), trunk(0.12, 0.034), trunk(0.26, 0.052), trunk(0.39, 0.05), trunk(0.475, 0.03), trunk(0.53, 0.018)],
      [[0.1, 0.045, 0.075], [0.163, 0.1, 0.108], [0.143, 0.095, 0.098], [0.152, 0.1, 0.103], [0.17, 0.105, 0.105], [0.172, 0.088, 0.092], [0.09, 0.055, 0.062]],
      shapes.steps(25, 8),
      X,
    ),
    { bone: BONE.pelvis, blend: { bone: BONE.chest, share: (v) => smooth(0.12, 0.55, v) }, surface: SURFACE.trunk, group: GROUP.trunk },
    { around: cut.trunk, power: 2.3, startM: 0.05, endM: 0.03 },
  );

  // --- neck and head
  const skin = (bone: number, group: number): Paint => ({ bone, surface: SURFACE.skin, group });
  const neckTop = RIDER.neck.clone().lerp(RIDER.head, 0.85);
  shapes.sweep(
    along([trunk(0.46, 0.03), RIDER.neck, RIDER.neck.clone().lerp(RIDER.head, 0.5), neckTop], [[0.085, 0.062], [0.066, 0.06], [0.058, 0.058], [0.056, 0.057]], shapes.steps(8, 4), X),
    { ...skin(BONE.chest, GROUP.head), blend: { bone: BONE.head, share: (v) => smooth(0.25, 0.8, v) } },
    { around: cut.limb },
  );
  // The head tips forward a little so the eyes look down the road; `face` is the way it looks.
  const tilt = 10 * (Math.PI / 180);
  const crown = new THREE.Vector3(0, Math.cos(tilt), -Math.sin(tilt));
  const face = new THREE.Vector3(0, -Math.sin(tilt), -Math.cos(tilt));
  const skull = (upM: number, aheadM = 0, rightM = 0): THREE.Vector3 =>
    RIDER.head.clone().addScaledVector(crown, upM).addScaledVector(face, aheadM).addScaledVector(X, rightM);
  shapes.sweep(
    along(
      [skull(-0.112), skull(-0.075), skull(-0.03), skull(0.02), skull(0.065), skull(0.1)],
      [[0.035, 0.05, 0.02], [0.058, 0.082, 0.05], [0.07, 0.093, 0.08], [0.075, 0.094, 0.097], [0.071, 0.084, 0.092], [0.05, 0.055, 0.065]],
      shapes.steps(12, 5),
      X,
    ),
    skin(BONE.head, GROUP.head),
    { around: cut.limb, power: 2.2 },
  );
  if (cut.fine) {
    shapes.sweep(along([skull(0.012, 0.088), skull(-0.03, 0.113), skull(-0.042, 0.098)], [[0.009, 0.011], [0.012, 0.011], [0.011, 0.008]], 5, X), skin(BONE.head, GROUP.head), { around: 8 });
    for (const mirror of [false, true]) {
      // Ears, and the helmet's straps down past them to the chin: small things that make a head a rider's.
      shapes.sweep(along([skull(-0.03, -0.012, 0.073), skull(0.022, -0.02, 0.078)], [[0.006, 0.014], [0.007, 0.016]], 3, X), { ...skin(BONE.head, GROUP.head), mirror }, { around: 6 });
      shapes.sweep(
        along([skull(0.05, 0.03, 0.079), skull(0, 0.02, 0.078), skull(-0.06, 0.035, 0.064), skull(-0.103, 0.04, 0.03), skull(-0.113, 0.042, 0)], [[0.0025, 0.008], [0.0025, 0.008], [0.0025, 0.008], [0.0025, 0.008], [0.0025, 0.008]], 9, face),
        { bone: BONE.head, surface: SURFACE.black, group: GROUP.head, mirror },
        { around: 4, start: "open", end: "open" },
      );
    }
    // Sunglasses: one dark band from temple to temple.
    const lens = Array.from({ length: 13 }, (_, k) => {
      const angle = ((k / 12) * 2 - 1) * 1.75;
      return skull(0.012, Math.cos(angle) * 0.099, Math.sin(angle) * 0.08);
    });
    shapes.sweep(along(lens, lens.map(() => [0.021, 0.005] as const), 13, crown), { bone: BONE.head, surface: SURFACE.lens, group: GROUP.head }, { around: 8, power: 2.6, startM: 0.01, endM: 0.01 });
  }

  // --- helmet: lower at the back than over the brow
  const lean = -10 * (Math.PI / 180);
  const helmetUp = new THREE.Vector3(0, Math.cos(lean), -Math.sin(lean));
  shapes.sweep(
    along(
      [-0.022, 0, 0.035, 0.075, 0.105, 0.125].map((upM) => skull(0.022).addScaledVector(helmetUp, upM)),
      [[0.086, 0.103, 0.122], [0.1, 0.122, 0.142], [0.103, 0.128, 0.15], [0.096, 0.118, 0.14], [0.078, 0.092, 0.112], [0.05, 0.058, 0.07]],
      shapes.steps(13, 5),
      X,
    ),
    { bone: BONE.head, surface: SURFACE.helmet, group: GROUP.head },
    { around: cut.trunk - 2, power: 2.15, start: "flat", endM: 0.013 },
  );

  for (const mirror of [false, true]) {
    const pick = <T,>(left: T, right: T): T => (mirror ? left : right);
    const arm = pick(GROUP.armL, GROUP.armR);
    const leg = pick(GROUP.legL, GROUP.legR);
    const limb = (lengths: number[]): THREE.Vector3[] => lengths.map((y) => new THREE.Vector3(0, y, 0));

    // --- arms: in a limb's own axes y runs down it, and its outline is [across, back, front]
    shapes.sweep(
      along(limb([0, 0.07, 0.16, 0.25, RIDER.upperArmM]), [0.052, 0.051, [0.046, 0.05, 0.046], [0.04, 0.042, 0.04], 0.037], shapes.steps(9, 3), X),
      { bone: pick(BONE.upperArmL, BONE.upperArmR), surface: SURFACE.arm, group: arm, mirror },
      { around: cut.limb - 4, startM: 0.05, endM: 0.035 },
    );
    shapes.sweep(
      along(limb([0, 0.06, 0.15, 0.22, RIDER.foreArmM]), [0.037, [0.043, 0.044, 0.04], [0.038, 0.037, 0.035], 0.031, [0.029, 0.024]], shapes.steps(9, 3), X),
      { ...skin(pick(BONE.foreArmL, BONE.foreArmR), arm), mirror },
      { around: cut.limb - 4, startM: 0.035, endM: 0.025 },
    );
    // --- hands: wrapped over the hoods, so they turn with the bars
    const hand = (aheadM: number, upM: number): THREE.Vector3 => RIDER.wrist.clone().add(at(aheadM, upM, RIDER.wristOutM));
    shapes.sweep(
      along(
        [hand(0, 0), hand(0.04, 0.009), hand(0.08, 0.007), hand(0.107, -0.013), hand(0.105, -0.046)],
        [[0.028, 0.02], [0.041, 0.015], [0.042, 0.013], [0.038, 0.011], [0.032, 0.01]],
        shapes.steps(9, 4),
        X,
      ),
      { ...skin(BONE.steer, arm), mirror },
      { around: cut.limb - 6 },
    );

    // --- legs
    shapes.sweep(
      along(
        limb([0, 0.1, 0.22, 0.34, RIDER.thighM]),
        [[0.082, 0.09, 0.084], [0.08, 0.086, 0.086], [0.07, 0.073, 0.078], [0.058, 0.058, 0.064], [0.05, 0.048, 0.054]],
        shapes.steps(11, 3),
        X,
      ),
      { bone: pick(BONE.thighL, BONE.thighR), surface: SURFACE.thigh, group: leg, mirror },
      { around: cut.limb, startM: 0.07, endM: 0.045 },
    );
    shapes.sweep(
      along(
        limb([0, 0.07, 0.15, 0.26, 0.36, RIDER.shinM]),
        [[0.05, 0.05, 0.052], [0.052, 0.058, 0.046], [0.055, 0.067, 0.04], [0.044, 0.052, 0.036], [0.033, 0.038, 0.031], [0.03, 0.037, 0.031]],
        shapes.steps(12, 4),
        X,
      ),
      { bone: pick(BONE.shinL, BONE.shinR), surface: SURFACE.shin, group: leg, mirror },
      { around: cut.limb, startM: 0.045, endM: 0.028 },
    );
    // --- shoes: in the foot's own axes the pedal axle is the origin and the toes point to -z
    const sole = 0.015;
    const shoe: [back: number, up: number][] = [[0.195, 0.052], [0.165, 0.056], [0.115, 0.06], [0.05, 0.05], [0, 0.043], [-0.05, 0.037], [-0.088, 0.033]];
    shapes.sweep(
      along(
        shoe.map(([back, up]) => new THREE.Vector3(0, up, back)),
        [[0.024, 0.028, 0.03], [0.034, 0.042, 0.048], [0.039, 0.048, 0.058], [0.043, 0.04, 0.042], [0.048, 0.03, 0.03], [0.043, 0.024, 0.024], [0.028, 0.018, 0.017]],
        shapes.steps(13, 5),
        X,
      ),
      { bone: pick(BONE.footL, BONE.footR), surface: SURFACE.shoe, group: leg, mirror },
      { around: cut.limb - 4, power: 2.5, startM: 0.012, endM: 0.012, shape: (point) => point.setY(Math.max(point.y, sole)) },
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Shading the folds

interface Ball {
  c: THREE.Vector3;
  r: number;
  group: number;
}

/** The rider and saddle as a few dozen balls, in the rest pose: enough to say what hides the sky from what. */
function sunshades(): Ball[] {
  const balls: Ball[] = [];
  const chain = (from: THREE.Vector3, to: THREE.Vector3, sizes: number[], group: number): void =>
    sizes.forEach((r, k) => balls.push({ c: from.clone().lerp(to, (k + 0.5) / sizes.length), r, group }));
  const { joints } = REST;
  chain(RIDER.trunk(-0.06, 0.01), RIDER.trunk(0.5, 0.03), [0.12, 0.115, 0.115, 0.12, 0.125, 0.11], GROUP.trunk);
  balls.push({ c: RIDER.head.clone(), r: 0.1, group: GROUP.head });
  chain(joints.hipL, joints.kneeL, [0.08, 0.075, 0.065, 0.055], GROUP.legL);
  chain(joints.hipR, joints.kneeR, [0.08, 0.075, 0.065, 0.055], GROUP.legR);
  chain(joints.kneeL, joints.ankleL, [0.052, 0.046, 0.034], GROUP.legL);
  chain(joints.kneeR, joints.ankleR, [0.052, 0.046, 0.034], GROUP.legR);
  chain(joints.shoulderL, joints.elbowL, [0.045, 0.04], GROUP.armL);
  chain(joints.shoulderR, joints.elbowR, [0.045, 0.04], GROUP.armR);
  chain(joints.elbowL, joints.wristL, [0.037, 0.03], GROUP.armL);
  chain(joints.elbowR, joints.wristR, [0.037, 0.03], GROUP.armR);
  balls.push({ c: RIDER.saddle.clone().add(at(-0.03, -0.03)), r: 0.06, group: GROUP.bike });
  return balls;
}

/** For each vertex, how much of the sky above it the rest of the rider leaves open: 1 all of it. */
function shade(shapes: Shapes): void {
  const balls = sunshades();
  const [p, n, to] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < shapes.group.length; i++) {
    const group = shapes.group[i];
    if (group === GROUP.spinning) continue;
    p.fromArray(shapes.position, i * 3);
    n.fromArray(shapes.normal, i * 3);
    let open = 1;
    for (const ball of balls) {
      if (ball.group === group) continue;
      const distance = to.subVectors(ball.c, p).length();
      // A ball fills this share of the half-sky, weighted by how squarely it faces the surface.
      const size = Math.min((ball.r * ball.r) / (distance * distance), 1);
      const facing = Math.min(Math.max(to.dot(n) / distance + 0.15, 0), 1);
      open *= 1 - 0.85 * size * facing;
    }
    shapes.surface[i * 4 + 1] = Math.max(open, 0.18);
  }
}

// ---------------------------------------------------------------------------------------------

/** A rider on a bike, in the rest pose. Share one between all riders: only the bones differ. */
export function buildRiderGeometry(detail: Detail): THREE.BufferGeometry {
  const shapes = new Shapes(CUT[detail]);
  addBike(shapes);
  addRider(shapes);
  shade(shapes);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(shapes.position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(shapes.normal, 3));
  geometry.setAttribute("aBone", new THREE.Float32BufferAttribute(shapes.bone, 3));
  geometry.setAttribute("aSurface", new THREE.Float32BufferAttribute(shapes.surface, 4));
  geometry.setIndex(shapes.index);
  // The rider moves inside the mesh, so what can be seen is judged by a ball that holds any pose.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.85, -0.1), 1.35);
  return geometry;
}

/** What each flat card of the overlay is. The shader in `riderModelShaders.ts` knows these numbers. */
export const CARD = { road: 0, rearSpokes: 1, frontSpokes: 2, rearGlow: 3, frontGlow: 4 } as const;

/**
 * The see-through things, drawn after the solid ones in a single call: the shadow on the road, a
 * disc of spokes in each wheel, and the glow around each lamp. Each is one flat card, shaped by the
 * shader. `aCard` is what it is and which bone it follows; `aCorner` is which corner of the card.
 */
export function buildOverlayGeometry(): THREE.BufferGeometry {
  const cards: [kind: number, bone: number, centre: THREE.Vector3][] = [
    [CARD.road, BONE.frame, new THREE.Vector3()],
    [CARD.rearSpokes, BONE.rearWheel, BIKE.rearAxle],
    [CARD.frontSpokes, BONE.frontWheel, BIKE.frontAxle],
    [CARD.rearGlow, BONE.frame, LAMP.rear.clone().addScaledVector(behindSeatTube, 0.012)],
    [CARD.frontGlow, BONE.steer, LAMP.front],
  ];
  const position: number[] = [];
  const corner: number[] = [];
  const card: number[] = [];
  const index: number[] = [];
  cards.forEach(([kind, bone, centre], k) => {
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      position.push(centre.x, centre.y, centre.z);
      corner.push(x, y);
      card.push(kind, bone);
    }
    index.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("aCorner", new THREE.Float32BufferAttribute(corner, 2));
  geometry.setAttribute("aCard", new THREE.Float32BufferAttribute(card, 2));
  geometry.setIndex(index);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 6);
  return geometry;
}
