import { describe, expect, it } from "vitest";
import {
  AHEAD_M,
  aheadCamera,
  boundsOf,
  createMapMotion,
  headingOf,
  type MapCamera,
  type MapPosition,
  project,
  roadOutline,
  VIEW_CHANGE_S,
  wholeCamera,
} from "./rideMapView";

const FRAME = { width: 280, height: 240 };
const on = (camera: MapCamera, x: number, z: number): [number, number] => project(camera, FRAME, x, z);
const NORTH = 0;
const EAST = Math.PI / 2;

describe("headingOf", () => {
  it("gives the compass bearing of travel: north is 0, east a quarter turn", () => {
    // x is east and z is south, so north is towards smaller z.
    expect(headingOf(0, -1, 1)).toBeCloseTo(0, 9);
    expect(headingOf(1, 0, 1)).toBeCloseTo(Math.PI / 2, 9);
    expect(headingOf(0, 1, 1)).toBeCloseTo(Math.PI, 9);
  });

  it("turns round with the rider on the way back down a road", () => {
    expect(headingOf(1, 0, -1)).toBeCloseTo(-Math.PI / 2, 9);
  });
});

describe("roadOutline", () => {
  it("keeps every so many points of the centreline as x and z, and always the last", () => {
    const centreline = new Float32Array(11 * 3);
    for (let i = 0; i <= 10; i++) centreline.set([i * 10, 50 + i, i * 2], i * 3);
    expect([...roadOutline(centreline, 4)]).toEqual([0, 0, 40, 8, 80, 16, 100, 20]);
  });
});

describe("boundsOf", () => {
  it("is the rectangle that holds every road", () => {
    const bounds = boundsOf([
      { id: "a", closed: false, points: new Float32Array([0, 0, 100, -50]) },
      { id: "b", closed: false, points: new Float32Array([-20, 10, 40, 300]) },
    ]);
    expect(bounds).toEqual({ minX: -20, minZ: -50, sizeX: 120, sizeZ: 350 });
  });
});

describe("the view of the road ahead", () => {
  const rider: MapPosition = { x: 1000, z: -500, headingRad: EAST };
  const camera = aheadCamera(rider);

  it("puts the rider low in the frame, in the middle", () => {
    const [x, y] = on(camera, rider.x, rider.z);
    expect(x).toBeCloseTo(FRAME.width / 2, 6);
    expect(y).toBeGreaterThan(FRAME.height * 0.65);
    expect(y).toBeLessThan(FRAME.height * 0.85);
  });

  it("is turned to the direction of travel: what is ahead is straight up the map", () => {
    const [riderX, riderY] = on(camera, rider.x, rider.z);
    const [aheadX, aheadY] = on(camera, rider.x + 100, rider.z);
    expect(aheadX).toBeCloseTo(riderX, 6);
    expect(aheadY).toBeLessThan(riderY);
  });

  it("keeps the rider's right on the right", () => {
    // Heading east, the rider's right is the south.
    const [rightX] = on(camera, rider.x, rider.z + 50);
    expect(rightX).toBeGreaterThan(FRAME.width / 2);
  });

  it("shows several hundred metres of what is coming, up to the top of the frame", () => {
    expect(AHEAD_M).toBeGreaterThanOrEqual(300);
    const [, y] = on(camera, rider.x + AHEAD_M, rider.z);
    expect(y).toBeCloseTo(0, 6);
  });
});

describe("the view of the whole route", () => {
  const bounds = { minX: 0, minZ: -4000, sizeX: 3000, sizeZ: 5000 };
  const camera = wholeCamera(bounds, FRAME.width / FRAME.height);

  it("has north up", () => {
    const [x0, y0] = on(camera, 1500, -1000);
    const [x1, y1] = on(camera, 1500, -2000);
    expect(x1).toBeCloseTo(x0, 6);
    expect(y1).toBeLessThan(y0);
    expect(on(camera, 2500, -1000)[0]).toBeGreaterThan(x0);
  });

  it("holds all of the roads, with room to spare", () => {
    for (const [x, z] of [[0, -4000], [3000, -4000], [0, 1000], [3000, 1000]] as const) {
      const [px, py] = on(camera, x, z);
      expect(px).toBeGreaterThan(4);
      expect(px).toBeLessThan(FRAME.width - 4);
      expect(py).toBeGreaterThan(4);
      expect(py).toBeLessThan(FRAME.height - 4);
    }
  });

  it("fits a wide set of roads by its width", () => {
    const wide = wholeCamera({ minX: 0, minZ: 0, sizeX: 8000, sizeZ: 500 }, FRAME.width / FRAME.height);
    expect(on(wide, 0, 250)[0]).toBeGreaterThan(4);
    expect(on(wide, 8000, 250)[0]).toBeLessThan(FRAME.width - 4);
  });
});

describe("the map's motion", () => {
  const bounds = { minX: -500, minZ: -5000, sizeX: 4000, sizeZ: 5500 };
  const DT = 1 / 60;
  const aspect = FRAME.width / FRAME.height;

  /** The largest step, in pixels, that a point of the world makes on the map from one frame to the next. */
  function largestStep(positions: MapPosition[], probe: (position: MapPosition) => [number, number]): number {
    const motion = createMapMotion(bounds);
    let previous: [number, number] | null = null;
    let largest = 0;
    for (const position of positions) {
      const { camera } = motion.step(DT, position, "ahead", aspect);
      const [x, z] = probe(position);
      const now = on(camera, x, z);
      if (previous) largest = Math.max(largest, Math.hypot(now[0] - previous[0], now[1] - previous[1]));
      previous = now;
    }
    return largest;
  }

  it("starts on the rider at once, with no swing in from somewhere else", () => {
    const motion = createMapMotion(bounds);
    const rider: MapPosition = { x: 800, z: -900, headingRad: 2 };
    const { camera, rider: shown } = motion.step(DT, rider, "ahead", aspect);
    expect(camera).toEqual(aheadCamera(rider));
    expect(shown).toEqual(rider);
  });

  it("holds the rider still in the frame while the road goes by underneath", () => {
    const motion = createMapMotion(bounds);
    const seen: [number, number][] = [];
    for (let i = 0; i < 240; i++) {
      // Ten metres a second, round a steady bend.
      const angle = i * DT * 0.2;
      const rider: MapPosition = { x: 500 * Math.sin(angle), z: -500 * Math.cos(angle), headingRad: angle + Math.PI / 2 };
      const { camera, rider: shown } = motion.step(DT, rider, "ahead", aspect);
      seen.push(on(camera, shown.x, shown.z));
    }
    for (const [x, y] of seen) {
      expect(x).toBeCloseTo(seen[0]?.[0] ?? 0, 6);
      expect(y).toBeCloseTo(seen[0]?.[1] ?? 0, 6);
    }
  });

  it("turns smoothly when the rider's direction changes at a stroke, as on to another road", () => {
    // Riding east; from one frame to the next the road is one that leaves to the north-east, a few metres aside.
    const before = Array.from({ length: 60 }, (_, i): MapPosition => ({ x: i * 0.17, z: 0, headingRad: EAST }));
    const after = Array.from({ length: 180 }, (_, i): MapPosition => ({ x: 14 + i * 0.12, z: -4 - i * 0.12, headingRad: EAST / 2 }));
    // A point 200 m up the road swings across the map; it must not leap.
    const step = largestStep([...before, ...after], () => [210, 0]);
    expect(step).toBeLessThan(4);
  });

  it("ends up turned to the new direction", () => {
    const motion = createMapMotion(bounds);
    motion.step(DT, { x: 0, z: 0, headingRad: EAST }, "ahead", aspect);
    let camera: MapCamera | null = null;
    for (let i = 0; i < 300; i++) camera = motion.step(DT, { x: 0, z: 0, headingRad: NORTH }, "ahead", aspect).camera;
    expect(camera?.bearingRad).toBeCloseTo(NORTH, 3);
  });

  it("goes the short way round when the bearing passes through south", () => {
    // From just west of south to just east of it: a few degrees, not most of a turn.
    const positions = Array.from({ length: 120 }, (_, i): MapPosition => ({ x: 0, z: i * 0.15, headingRad: i < 30 ? Math.PI - 0.05 : -Math.PI + 0.05 }));
    expect(largestStep(positions, (position) => [position.x, position.z + 200])).toBeLessThan(1.5);
  });

  it("does not jump when a lap ends and the next begins at the same place", () => {
    // The road's distance starts again from nothing; where the rider is does not change.
    const positions = Array.from({ length: 120 }, (_, i): MapPosition => ({ x: i * 0.15, z: 0, headingRad: EAST }));
    expect(largestStep(positions, () => [100, -40])).toBeLessThan(0.2);
  });

  it("moves over to the whole route and back in steps too small to see as jumps, and arrives", () => {
    const motion = createMapMotion(bounds);
    const rider: MapPosition = { x: 300, z: -200, headingRad: 2.4 };
    const probes: [number, number][] = [[300, -200], [1500, -2500], [3500, 500]];
    let previous = probes.map(([x, z]) => on(motion.step(DT, rider, "ahead", aspect).camera, x, z));
    let largest = 0;
    let camera: MapCamera | null = null;
    const follow = (mode: "ahead" | "whole", seconds: number): void => {
      for (let t = 0; t < seconds; t += DT) {
        camera = motion.step(DT, rider, mode, aspect).camera;
        const now = probes.map(([x, z]) => on(camera as MapCamera, x, z));
        // Measured where it matters: on points that are in or near the frame.
        now.forEach((point, i) => {
          const before = previous[i] ?? point;
          const near = (p: [number, number]): boolean =>
            p[0] > -100 && p[0] < FRAME.width + 100 && p[1] > -100 && p[1] < FRAME.height + 100;
          if (near(point) && near(before)) largest = Math.max(largest, Math.hypot(point[0] - before[0], point[1] - before[1]));
        });
        previous = now;
      }
    };
    follow("whole", VIEW_CHANGE_S + 0.5);
    const whole = wholeCamera(bounds, aspect);
    expect(camera).not.toBeNull();
    const arrived = camera as unknown as MapCamera;
    expect(arrived.bearingRad).toBeCloseTo(whole.bearingRad, 6);
    expect(arrived.metresTall).toBeCloseTo(whole.metresTall, 3);
    expect(arrived.focusX).toBeCloseTo(whole.focusX, 3);
    follow("ahead", VIEW_CHANGE_S + 0.5);
    expect((camera as unknown as MapCamera).metresTall).toBeCloseTo(aheadCamera(rider).metresTall, 3);
    expect(largest).toBeLessThan(40);
  });

  it("changes view at once when asked to move as little as possible", () => {
    const motion = createMapMotion(bounds, { reducedMotion: true });
    const rider: MapPosition = { x: 300, z: -200, headingRad: 2.4 };
    motion.step(DT, rider, "ahead", aspect);
    expect(motion.step(DT, rider, "whole", aspect).camera).toEqual(wholeCamera(bounds, aspect));
  });

  it("survives a frame of no length or of nonsense", () => {
    const motion = createMapMotion(bounds);
    const rider: MapPosition = { x: 300, z: -200, headingRad: 1 };
    motion.step(DT, rider, "ahead", aspect);
    for (const dt of [0, -1, Number.NaN, 30]) {
      const { camera } = motion.step(dt, rider, "ahead", aspect);
      expect(Object.values(camera).every(Number.isFinite)).toBe(true);
    }
  });
});
