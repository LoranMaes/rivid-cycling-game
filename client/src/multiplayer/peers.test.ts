import { describe, expect, it } from "vitest";
import {
  COAST_FULL_S,
  FADE_AFTER_MS,
  GONE_AFTER_MS,
  type PeerPose,
  type PeerSample,
  type RouteLookup,
  SNAP_M,
  createPeerTracker,
  extrapolationS,
  gapAlong,
  peerOpacity,
  placeOnRoute,
  predictPeer,
  stepPeerPose,
} from "./peers";
import type { RiderState } from "./protocol";

const LOOP = { length: 9300, closed: true };
const CLIMB = { length: 8500, closed: false };
const routes: RouteLookup = (id) => (id === "loop" ? LOOP : id === "climb" ? CLIMB : undefined);

function state(change: Partial<RiderState> = {}): RiderState {
  return {
    route: "loop",
    distanceM: 1000,
    direction: 1,
    speedMps: 10,
    powerW: 200,
    cadenceRpm: 90,
    heartRateBpm: null,
    paused: false,
    ...change,
  };
}

const sample = (receivedAt: number, change: Partial<RiderState> = {}): PeerSample => ({ state: state(change), receivedAt });

/** A pose that must exist; the test fails if the rider was not drawn. */
function drawn(pose: PeerPose | null): PeerPose {
  if (!pose) throw new Error("the rider was not drawn");
  return pose;
}

describe("extrapolationS", () => {
  it("is the report's age while the report is fresh", () => {
    expect(extrapolationS(0)).toBe(0);
    expect(extrapolationS(0.1)).toBe(0.1);
    expect(extrapolationS(COAST_FULL_S)).toBe(COAST_FULL_S);
  });

  it("slows to a stop after that and never credits more than 1.5 s of travel", () => {
    expect(extrapolationS(1.5)).toBeCloseTo(0.5 + 1 - 0.25, 10);
    expect(extrapolationS(2.5)).toBeCloseTo(1.5, 10);
    expect(extrapolationS(60)).toBeCloseTo(1.5, 10);
    let last = 0;
    for (let age = 0; age <= 4; age += 0.01) {
      const now = extrapolationS(age);
      expect(now).toBeGreaterThanOrEqual(last);
      expect(now - last).toBeLessThanOrEqual(0.01 + 1e-9); // never faster than real time, no jumps
      last = now;
    }
  });

  it("takes a report from the future, or nonsense, as fresh", () => {
    expect(extrapolationS(-3)).toBe(0);
    expect(extrapolationS(Number.NaN)).toBe(0);
  });
});

describe("placeOnRoute and gapAlong", () => {
  it("wrap a loop and hold an open road at its ends", () => {
    expect(placeOnRoute(9305, LOOP)).toBeCloseTo(5);
    expect(placeOnRoute(-5, LOOP)).toBeCloseTo(9295);
    expect(placeOnRoute(9300, LOOP)).toBe(0);
    expect(placeOnRoute(8600, CLIMB)).toBe(8500);
    expect(placeOnRoute(-1, CLIMB)).toBe(0);
    expect(placeOnRoute(Number.NaN, LOOP)).toBe(0);
  });

  it("measure the short way round a loop", () => {
    expect(gapAlong(9295, 5, LOOP)).toBeCloseTo(10);
    expect(gapAlong(5, 9295, LOOP)).toBeCloseTo(-10);
    expect(gapAlong(100, 4000, LOOP)).toBeCloseTo(3900);
    expect(gapAlong(100, 6000, LOOP)).toBeCloseTo(-3400);
    expect(gapAlong(100, 6000, CLIMB)).toBe(5900);
    expect(gapAlong(6000, 100, CLIMB)).toBe(-5900);
  });
});

describe("predictPeer", () => {
  it("carries a rider forward at the reported speed", () => {
    expect(predictPeer(sample(1000), 1000, routes)).toEqual({ route: "loop", distanceM: 1000, direction: 1, speedMps: 10 });
    expect(predictPeer(sample(1000), 1200, routes)?.distanceM).toBeCloseTo(1002);
    expect(predictPeer(sample(1000, { direction: -1, route: "climb" }), 1200, routes)?.distanceM).toBeCloseTo(998);
  });

  it("stops carrying them after the cap, having slowed them down first", () => {
    const at = (ms: number) => predictPeer(sample(0), ms, routes);
    expect(at(500)?.speedMps).toBe(10);
    expect(at(1500)?.speedMps).toBeCloseTo(5);
    expect(at(2500)?.speedMps).toBe(0);
    expect(at(2500)?.distanceM).toBeCloseTo(1015);
    expect(at(60_000)?.distanceM).toBeCloseTo(1015);
  });

  it("leaves a paused or stopped rider where they are", () => {
    expect(predictPeer(sample(0, { paused: true }), 400, routes)).toMatchObject({ distanceM: 1000, speedMps: 0 });
    expect(predictPeer(sample(0, { speedMps: 0 }), 400, routes)).toMatchObject({ distanceM: 1000, speedMps: 0 });
  });

  it("wraps round a loop in either direction", () => {
    expect(predictPeer(sample(0, { distanceM: 9299 }), 300, routes)?.distanceM).toBeCloseTo(2);
    expect(predictPeer(sample(0, { distanceM: 1, direction: -1 }), 300, routes)?.distanceM).toBeCloseTo(9298);
  });

  it("holds a rider at the end of an open road, standing", () => {
    const top = predictPeer(sample(0, { route: "climb", distanceM: 8499 }), 300, routes);
    expect(top).toMatchObject({ distanceM: 8500, speedMps: 0 });
    const bottom = predictPeer(sample(0, { route: "climb", distanceM: 1, direction: -1 }), 300, routes);
    expect(bottom).toMatchObject({ distanceM: 0, speedMps: 0 });
  });

  it("brings a reported distance beyond the road onto it", () => {
    expect(predictPeer(sample(0, { distanceM: 20_000, paused: true }), 0, routes)?.distanceM).toBeCloseTo(1400);
    expect(predictPeer(sample(0, { route: "climb", distanceM: 20_000, paused: true }), 0, routes)?.distanceM).toBe(8500);
  });

  it("cannot place a rider on a road it does not know", () => {
    expect(predictPeer(sample(0, { route: "atlantis" }), 0, routes)).toBeNull();
    expect(predictPeer(sample(0), 0, () => ({ length: 0, closed: true }))).toBeNull();
  });

  it("takes a report stamped after now as fresh", () => {
    expect(predictPeer(sample(5000), 4000, routes)?.distanceM).toBe(1000);
  });
});

describe("peerOpacity", () => {
  it("is solid, then fades, then gone", () => {
    expect(peerOpacity(0)).toBe(1);
    expect(peerOpacity(FADE_AFTER_MS)).toBe(1);
    expect(peerOpacity((FADE_AFTER_MS + GONE_AFTER_MS) / 2)).toBeCloseTo(0.5);
    expect(peerOpacity(GONE_AFTER_MS)).toBe(0);
    expect(peerOpacity(60_000)).toBe(0);
  });
});

/**
 * Plays a ride through `stepPeerPose` at 60 frames a second.
 * @param reports what the peer sent: when it arrived (ms) and the state
 * @returns every frame's pose (or `null`), with its time
 */
function play(reports: { at: number; state: RiderState }[], untilMs: number, frameMs = 1000 / 60) {
  const frames: { at: number; pose: PeerPose | null }[] = [];
  let pose: PeerPose | null = null;
  let latest: PeerSample | null = null;
  let next = 0;
  for (let now = reports[0]?.at ?? 0; now <= untilMs; now += frameMs) {
    for (let report = reports[next]; report && report.at <= now; report = reports[++next]) {
      latest = { state: report.state, receivedAt: report.at };
    }
    if (!latest) continue;
    pose = stepPeerPose(pose, latest, now, routes);
    frames.push({ at: now, pose });
  }
  return frames;
}

/** The distance moved between each pair of neighbouring frames, the short way round. */
function steps(frames: { pose: PeerPose | null }[], route = LOOP): number[] {
  const moved: number[] = [];
  for (let i = 1; i < frames.length; i++) {
    const before = frames[i - 1]?.pose;
    const after = frames[i]?.pose;
    if (before && after) moved.push(gapAlong(before.distanceM, after.distanceM, route));
  }
  return moved;
}

/** A rider at a steady speed reporting every `everyMs`, each report arriving `jitter(i)` ms late. */
function steadyReports(count: number, change: Partial<RiderState> = {}, everyMs = 100, jitter: (i: number) => number = () => 0) {
  const base = state(change);
  return Array.from({ length: count }, (_, i) => ({
    at: i * everyMs + jitter(i),
    state: { ...base, distanceM: placeOnRoute(base.distanceM + base.direction * base.speedMps * ((i * everyMs) / 1000), LOOP) },
  }));
}

describe("stepPeerPose", () => {
  it("places a rider seen for the first time", () => {
    const pose = stepPeerPose(null, sample(1000), 1100, routes);
    expect(pose).toEqual({ route: "loop", distanceM: 1001, direction: 1, speedMps: 10, opacity: 1, atMs: 1100 });
  });

  it("moves a steady rider evenly between reports", () => {
    const frames = play(steadyReports(30), 2900);
    for (const step of steps(frames)) expect(step).toBeCloseTo(10 / 60, 6);
  });

  it("stays smooth when reports arrive unevenly", () => {
    // Up to 60 ms late, in no pattern: the drawn rider must neither stall nor lurch.
    const late = [0, 55, 10, 60, 5, 40, 0, 60, 30, 15];
    const frames = play(steadyReports(40, {}, 100, (i) => late[i % late.length] ?? 0), 3900);
    const moved = steps(frames).slice(30);
    const nominal = 10 / 60;
    for (const step of moved) {
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThan(nominal * 1.6);
    }
    // And on the whole they keep pace: no falling behind, no running ahead.
    const last = frames.at(-1);
    const truth = 1000 + 10 * ((last?.at ?? 0) / 1000);
    expect(Math.abs(drawn(last?.pose ?? null).distanceM - truth)).toBeLessThan(1);
  });

  it("works off a disagreement over several frames instead of jumping", () => {
    // The rider turns out to be 6 m further on than they were drawn (a burst of speed, a late report).
    const reports = [
      { at: 0, state: state() },
      { at: 100, state: state({ distanceM: 1007 }) },
    ];
    const frames = play(reports, 2000);
    const moved = steps(frames);
    expect(Math.max(...moved)).toBeLessThan(0.6); // the whole 6 m in one frame would be a teleport
    const settled = frames.find((frame) => frame.at >= 1500)?.pose;
    expect(drawn(settled ?? null).distanceM).toBeCloseTo(1007 + 10 * extrapolationS(1.4), 0);
  });

  it("never rolls a rider backwards when they were drawn too far ahead", () => {
    // They braked: the new report puts them 4 m behind where they were drawn.
    const reports = [
      { at: 0, state: state({ speedMps: 12 }) },
      { at: 300, state: state({ distanceM: 999.6, speedMps: 3 }) },
    ];
    const frames = play(reports, 1500);
    for (const step of steps(frames)) expect(step).toBeGreaterThanOrEqual(0);
    expect(Math.max(...steps(frames))).toBeLessThan(0.25);
  });

  it("holds the same for a rider descending", () => {
    const reports = [
      { at: 0, state: state({ route: "climb", distanceM: 5000, direction: -1, speedMps: 15 }) },
      { at: 300, state: state({ route: "climb", distanceM: 4999, direction: -1, speedMps: 5 }) },
    ];
    for (const step of steps(play(reports, 1500), CLIMB)) expect(step).toBeLessThanOrEqual(0);
  });

  it("glides a rider who pauses to where they stopped", () => {
    const reports = [...steadyReports(10), { at: 1000, state: state({ distanceM: 1009.2, speedMps: 0, paused: true }) }];
    // Paused riders keep reporting once a second, so they stay solid.
    for (let at = 2000; at <= 8000; at += 1000) reports.push({ at, state: state({ distanceM: 1009.2, speedMps: 0, paused: true }) });
    const frames = play(reports, 8000);
    const end = drawn(frames.at(-1)?.pose ?? null);
    expect(end.distanceM).toBeGreaterThanOrEqual(1009.2);
    expect(end.distanceM).toBeLessThan(1010.5);
    expect(end).toMatchObject({ speedMps: 0, opacity: 1 });
    for (const step of steps(frames)) expect(step).toBeGreaterThanOrEqual(0);
  });

  it("carries a rider across the start line of the loop without a jump", () => {
    const frames = play(steadyReports(30, { distanceM: 9290 }), 2900);
    for (const step of steps(frames)) expect(step).toBeCloseTo(10 / 60, 6);
    const end = drawn(frames.at(-1)?.pose ?? null);
    expect(end.distanceM).toBeCloseTo(19, 0);
    expect(frames.every((frame) => frame.pose && frame.pose.distanceM >= 0 && frame.pose.distanceM < 9300)).toBe(true);
  });

  it("places a rider at once on the road they turned onto", () => {
    const before = drawn(stepPeerPose(null, sample(0, { distanceM: 3100 }), 0, routes));
    const turned = stepPeerPose(before, sample(100, { route: "climb", distanceM: 0.8, speedMps: 8 }), 116, routes);
    expect(turned).toMatchObject({ route: "climb", direction: 1, speedMps: 8 });
    expect(drawn(turned).distanceM).toBeCloseTo(0.8 + 8 * 0.016, 3);
  });

  it("places, rather than slides, a rider who is suddenly far away", () => {
    const before = drawn(stepPeerPose(null, sample(0), 0, routes));
    const moved = stepPeerPose(before, sample(100, { distanceM: 1000 + SNAP_M + 30 }), 116, routes);
    expect(drawn(moved).distanceM).toBeCloseTo(1000 + SNAP_M + 30 + 0.16, 2);
  });

  it("turns round with a rider at the top of the climb", () => {
    const reports = [
      { at: 0, state: state({ route: "climb", distanceM: 8499, speedMps: 4 }) },
      { at: 400, state: state({ route: "climb", distanceM: 8500, direction: -1, speedMps: 0 }) },
      { at: 500, state: state({ route: "climb", distanceM: 8499.8, direction: -1, speedMps: 3 }) },
      { at: 600, state: state({ route: "climb", distanceM: 8499.4, direction: -1, speedMps: 5 }) },
    ];
    const frames = play(reports, 1000);
    expect(Math.max(...frames.map((frame) => drawn(frame.pose).distanceM))).toBeLessThanOrEqual(8500);
    const end = drawn(frames.at(-1)?.pose ?? null);
    expect(end.direction).toBe(-1);
    expect(end.distanceM).toBeLessThan(8499);
    for (const step of steps(frames, CLIMB)) expect(Math.abs(step)).toBeLessThan(0.3);
  });

  it("lets a rider who goes silent coast to a stop, fade, and vanish", () => {
    const frames = play([{ at: 0, state: state() }], 6000);
    const at = (ms: number) => frames.find((frame) => frame.at >= ms)?.pose ?? null;
    expect(drawn(at(400)).opacity).toBe(1);
    expect(drawn(at(2600)).speedMps).toBe(0);
    expect(drawn(at(2900)).distanceM).toBeCloseTo(1015, 0);
    expect(drawn(at(2900)).opacity).toBe(1);
    expect(drawn(at(4000)).opacity).toBeCloseTo(0.5, 1);
    expect(drawn(at(4000)).distanceM).toBeCloseTo(1015, 0);
    expect(at(5100)).toBeNull();
    for (const step of steps(frames)) expect(step).toBeLessThan(10 / 60 + 1e-6);
  });

  it("places a rider afresh when they are heard from again", () => {
    const gone = stepPeerPose(null, sample(0), 7000, routes);
    expect(gone).toBeNull();
    const back = stepPeerPose(gone, sample(7100, { distanceM: 1080 }), 7116, routes);
    expect(drawn(back).distanceM).toBeCloseTo(1080.16, 2);
    expect(drawn(back).opacity).toBe(1);
  });

  it("starts afresh after a break in the frames, and is unmoved by a repeated frame", () => {
    const first = drawn(stepPeerPose(null, sample(0), 0, routes));
    // Two seconds without a frame (a hidden tab): no slide from the stale pose.
    const later = stepPeerPose({ ...first, distanceM: 990 }, sample(2000, { distanceM: 1005 }), 2016, routes);
    expect(drawn(later).distanceM).toBeCloseTo(1005.16, 2);
    const again = stepPeerPose(first, sample(0), 0, routes);
    expect(again).toEqual(first);
  });

  it("draws nothing for a rider on a road this client does not have", () => {
    expect(stepPeerPose(null, sample(0, { route: "atlantis" }), 0, routes)).toBeNull();
  });
});

describe("createPeerTracker", () => {
  it("keeps a pose per peer from frame to frame and forgets those who leave", () => {
    const tracker = createPeerTracker(routes);
    const mila = { id: "a", state: state(), receivedAt: 0 };
    const jonas = { id: "b", state: state({ route: "climb", distanceM: 50 }), receivedAt: 0 };
    const quiet = { id: "c", state: null, receivedAt: null };

    let poses = tracker.update([mila, jonas, quiet], 0);
    expect([...poses.keys()]).toEqual(["a", "b"]);
    expect(poses.get("a")?.distanceM).toBe(1000);

    // A report that disagrees is worked off, which shows the earlier pose was remembered.
    poses = tracker.update([{ ...mila, state: state({ distanceM: 1006 }), receivedAt: 16 }, jonas], 16);
    const drawnAt = poses.get("a")?.distanceM ?? 0;
    expect(drawnAt).toBeGreaterThan(1000);
    expect(drawnAt).toBeLessThan(1001);

    poses = tracker.update([jonas], 32);
    expect([...poses.keys()]).toEqual(["b"]);
    // Back again, they are placed afresh rather than slid from where they were.
    poses = tracker.update([{ ...mila, state: state({ distanceM: 1006 }), receivedAt: 40 }, jonas], 48);
    expect(poses.get("a")?.distanceM).toBeCloseTo(1006.08, 2);
  });

  it("drops a peer who has gone silent", () => {
    const tracker = createPeerTracker(routes);
    const mila = { id: "a", state: state(), receivedAt: 0 };
    expect(tracker.update([mila], 0).size).toBe(1);
    expect(tracker.update([mila], GONE_AFTER_MS + 1).size).toBe(0);
  });
});
