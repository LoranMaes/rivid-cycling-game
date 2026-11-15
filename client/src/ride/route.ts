// A road as the ride sees it: where it is, which way it points, how steep and how tight, at any
// distance along it.

export interface RoutePoint {
  x: number;
  y: number;
  z: number;
  /** Unit direction of travel. */
  tx: number;
  ty: number;
  tz: number;
  /** Rise over run, in percent. Positive is uphill in the direction of increasing distance. */
  gradePct: number;
  /** Turning per metre, in radians: positive to the right, negative to the left. */
  turn: number;
  /** How tight the bend is: one over its radius in metres. Always positive. */
  curvature: number;
}

export interface Route {
  /** Metres from the first sample to the last. */
  readonly length: number;
  /** The road at a distance from its start. Distances beyond either end give the end. */
  at(distanceM: number): RoutePoint;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * @param samples x, y, z per point (x east, y up, z south), evenly spaced
 * @param spacingM metres between neighbouring points
 */
export function createRoute(samples: Float32Array, spacingM: number): Route {
  const count = Math.floor(samples.length / 3);
  if (count < 2) throw new Error("a route needs at least two points");
  const last = count - 1;
  const coordinate = (i: number, axis: 0 | 1 | 2): number => samples[Math.min(Math.max(i, 0), last) * 3 + axis] ?? 0;

  const tangent = new Float32Array(count * 3);
  const grade = new Float32Array(count);
  const heading = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    // Across the two neighbours; one-sided at the ends.
    const dx = coordinate(i + 1, 0) - coordinate(i - 1, 0);
    const dy = coordinate(i + 1, 1) - coordinate(i - 1, 1);
    const dz = coordinate(i + 1, 2) - coordinate(i - 1, 2);
    const run = Math.hypot(dx, dz);
    const span = Math.hypot(run, dy) || 1;
    tangent.set([dx / span, dy / span, dz / span], i * 3);
    grade[i] = run > 0 ? (dy / run) * 100 : 0;
    heading[i] = Math.atan2(dx, -dz); // compass bearing: 0 north, growing clockwise
  }
  const turn = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const before = Math.max(i - 1, 0);
    const after = Math.min(i + 1, last);
    let change = (heading[after] ?? 0) - (heading[before] ?? 0);
    change = Math.atan2(Math.sin(change), Math.cos(change)); // the short way round
    turn[i] = change / ((after - before) * spacingM);
  }

  return {
    length: last * spacingM,
    at(distanceM) {
      const position = Number.isFinite(distanceM) ? Math.min(Math.max(distanceM / spacingM, 0), last) : 0;
      const i = Math.min(Math.floor(position), last - 1);
      const t = position - i;
      const component = (array: Float32Array, axis: number): number =>
        lerp(array[i * 3 + axis] ?? 0, array[(i + 1) * 3 + axis] ?? 0, t);
      let tx = component(tangent, 0);
      let ty = component(tangent, 1);
      let tz = component(tangent, 2);
      const size = Math.hypot(tx, ty, tz) || 1;
      tx /= size;
      ty /= size;
      tz /= size;
      const turning = lerp(turn[i] ?? 0, turn[i + 1] ?? 0, t);
      return {
        x: component(samples, 0),
        y: component(samples, 1),
        z: component(samples, 2),
        tx,
        ty,
        tz,
        gradePct: lerp(grade[i] ?? 0, grade[i + 1] ?? 0, t),
        turn: turning,
        curvature: Math.abs(turning),
      };
    },
  };
}
