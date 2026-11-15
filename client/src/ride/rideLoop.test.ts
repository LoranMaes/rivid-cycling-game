import { describe, expect, it } from "vitest";
import { DEFAULT_RIDE_PARAMS, type RideParams, steadyStateSpeed } from "./physics";
import { cornerSpeedLimit, createRide } from "./rideLoop";
import { createRoute, type Route } from "./route";

const params: RideParams = { ...DEFAULT_RIDE_PARAMS, massKg: 83 };

function straight(lengthM: number, gradePct: number): Route {
  const samples = new Float32Array((lengthM + 1) * 3);
  for (let i = 0; i <= lengthM; i++) samples.set([i, (i * gradePct) / 100, 0], i * 3);
  return createRoute(samples, 1);
}

/** 150 m straight, a half circle of the given radius, then 150 m straight back. Level. */
function hairpin(radiusM: number): Route {
  const points: number[] = [];
  for (let i = 0; i <= 150; i++) points.push(i, 0, 0);
  const arcLength = Math.round(Math.PI * radiusM);
  for (let i = 1; i <= arcLength; i++) {
    const angle = (i / arcLength) * Math.PI;
    points.push(150 + radiusM * Math.sin(angle), 0, radiusM * (1 - Math.cos(angle)));
  }
  for (let i = 1; i <= 150; i++) points.push(150 - i, 0, 2 * radiusM);
  return createRoute(new Float32Array(points), 1);
}

function run(ride: ReturnType<typeof createRide>, seconds: number, frameS: number, powerW: number | null): void {
  for (let t = 0; t < seconds - 1e-9; t += frameS) ride.advance(frameS, powerW);
}

describe("cornerSpeedLimit", () => {
  it("caps sideways acceleration at 4 m/s²", () => {
    expect(cornerSpeedLimit(1 / 14)).toBeCloseTo(Math.sqrt(4 * 14), 6);
    expect(cornerSpeedLimit(1 / 100)).toBeCloseTo(20, 6);
  });

  it("does not limit a straight road", () => {
    expect(cornerSpeedLimit(0)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("ride", () => {
  it("starts at rest at the beginning of the route", () => {
    const { state } = createRide(straight(1000, 0), params);
    expect(state).toMatchObject({ distanceM: 0, speedMps: 0, elapsedS: 0, direction: 1 });
  });

  it("can start part-way along the route", () => {
    const ride = createRide(straight(1000, 0), params, 400);
    expect(ride.state.distanceM).toBe(400);
    run(ride, 2, 1 / 60, 200);
    expect(ride.state.distanceM).toBeGreaterThan(400);
    expect(createRide(straight(1000, 0), params, 5000).state.distanceM).toBe(1000);
    expect(createRide(straight(1000, 0), params, Number.NaN).state.distanceM).toBe(0);
  });

  it("reaches the speed the physics predicts", () => {
    const ride = createRide(straight(5000, 0), params);
    run(ride, 240, 1 / 60, 200);
    const expected = steadyStateSpeed(200, 0, 0, params);
    expect(Math.abs(ride.state.speedMps - expected) / expected).toBeLessThan(0.01);
    expect(ride.state.elapsedS).toBeCloseTo(240, 1);
  });

  it("covers the same distance whatever the frame rate", () => {
    const smooth = createRide(straight(5000, 3), params);
    const choppy = createRide(straight(5000, 3), params);
    const fast = createRide(straight(5000, 3), params);
    run(smooth, 60, 1 / 60, 220);
    run(choppy, 60, 1 / 10, 220);
    run(fast, 60, 1 / 240, 220);
    expect(Math.abs(choppy.state.distanceM - smooth.state.distanceM) / smooth.state.distanceM).toBeLessThan(0.01);
    expect(Math.abs(fast.state.distanceM - smooth.state.distanceM) / smooth.state.distanceM).toBeLessThan(0.01);
  });

  it("catches up at most a quarter of a second after a long frame", () => {
    const ride = createRide(straight(5000, 0), params);
    run(ride, 60, 1 / 60, 200);
    const before = { ...ride.state };
    ride.advance(5, 200);
    expect(ride.state.elapsedS - before.elapsedS).toBeLessThanOrEqual(0.2501);
    expect(ride.state.distanceM - before.distanceM).toBeLessThan(before.speedMps * 0.3);
  });

  it("ignores frames with a nonsense duration", () => {
    const ride = createRide(straight(5000, 0), params);
    ride.advance(Number.NaN, 200);
    ride.advance(-1, 200);
    expect(ride.state).toMatchObject({ distanceM: 0, elapsedS: 0 });
  });

  it("treats missing power as no power", () => {
    const ride = createRide(straight(5000, 0), params);
    run(ride, 60, 1 / 60, 250);
    const moving = ride.state.speedMps;
    run(ride, 30, 1 / 60, null);
    expect(ride.state.speedMps).toBeLessThan(moving * 0.8);
    expect(Number.isFinite(ride.state.distanceM)).toBe(true);
  });

  it("reports the gradient of the road under the rider", () => {
    const ride = createRide(straight(1000, 6.5), params);
    run(ride, 5, 1 / 60, 200);
    expect(ride.state.gradePct).toBeCloseTo(6.5, 2);
  });

  it("slows for a hairpin and never corners faster than the limit", () => {
    const ride = createRide(hairpin(14), params);
    const limit = cornerSpeedLimit(1 / 14);
    let fastestInBend = 0;
    let fastestOverall = 0;
    for (let t = 0; t < 60; t += 1 / 60) {
      ride.advance(1 / 60, 900);
      fastestOverall = Math.max(fastestOverall, ride.state.speedMps);
      if (ride.state.distanceM > 152 && ride.state.distanceM < 150 + Math.PI * 14 - 2) {
        fastestInBend = Math.max(fastestInBend, ride.state.speedMps);
      }
    }
    expect(fastestOverall).toBeGreaterThan(limit * 1.3);
    expect(fastestInBend).toBeGreaterThan(limit * 0.8);
    expect(fastestInBend).toBeLessThanOrEqual(limit * 1.01);
  });

  /** Rides until the rider has turned round `turns` times. Fails the test if that takes over ten minutes. */
  function rideUntilTurned(ride: ReturnType<typeof createRide>, turns: number): void {
    let seen = 0;
    let direction = ride.state.direction;
    for (let t = 0; t < 600 && seen < turns; t += 1 / 60) {
      ride.advance(1 / 60, 250);
      if (ride.state.direction !== direction) {
        direction = ride.state.direction;
        seen += 1;
      }
    }
    expect(seen).toBe(turns);
  }

  it("turns around at the end of the road and rides back", () => {
    const ride = createRide(straight(200, 0), params);
    rideUntilTurned(ride, 1);
    expect(ride.state.direction).toBe(-1);
    // The turn happens mid-frame, so the rider may already have set off again by a few millimetres.
    expect(ride.state.distanceM).toBeGreaterThan(199.9);
    expect(ride.state.speedMps).toBeLessThan(0.5);
    run(ride, 5, 1 / 60, 250);
    expect(ride.state.distanceM).toBeLessThan(200);
    rideUntilTurned(ride, 1);
    expect(ride.state.direction).toBe(1);
    expect(ride.state.distanceM).toBeLessThan(0.1);
  });

  it("feels a climb as a descent on the way back", () => {
    const ride = createRide(straight(200, 5), params);
    rideUntilTurned(ride, 1);
    run(ride, 2, 1 / 60, 250);
    expect(ride.state.gradePct).toBeCloseTo(-5, 1);
  });

  describe("on a loop", () => {
    /** A level circle 100 m round. */
    function loop(): Route {
      const count = 100;
      const radius = count / (2 * Math.PI);
      const samples = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * 2 * Math.PI;
        samples.set([radius * Math.sin(angle), 0, radius * (1 - Math.cos(angle))], i * 3);
      }
      return createRoute(samples, 1, true);
    }

    it("keeps going round instead of turning back", () => {
      const ride = createRide(loop(), params);
      run(ride, 60, 1 / 60, 200);
      expect(ride.state.riddenM).toBeGreaterThan(150);
      expect(ride.state.direction).toBe(1);
      expect(ride.state.speedMps).toBeGreaterThan(3);
      expect(ride.state.distanceM).toBeGreaterThanOrEqual(0);
      expect(ride.state.distanceM).toBeLessThan(100);
      expect(ride.state.lap).toBe(Math.floor(ride.state.riddenM / 100));
      expect(ride.state.distanceM).toBeCloseTo(ride.state.riddenM % 100, 6);
    });
  });

  it("counts every metre ridden, out and back", () => {
    const ride = createRide(straight(60, 0), params);
    // Long enough to reach the far end and start back, not long enough to get home.
    while (ride.state.direction === 1) ride.advance(1 / 60, 250);
    run(ride, 4, 1 / 60, 250);
    expect(ride.state.direction).toBe(-1);
    expect(ride.state.riddenM).toBeGreaterThan(60);
    expect(ride.state.riddenM).toBeCloseTo(60 + (60 - ride.state.distanceM), 6);
    expect(ride.state.lap).toBe(0);
  });

  describe("pausing", () => {
    it("waits, paused, until the first pedal stroke", () => {
      const ride = createRide(straight(1000, 0), params);
      expect(ride.state.paused).toBe(true);
      run(ride, 10, 1 / 60, null);
      expect(ride.state).toMatchObject({ paused: true, elapsedS: 0, distanceM: 0 });
      run(ride, 2, 1 / 60, 200);
      expect(ride.state.paused).toBe(false);
      expect(ride.state.elapsedS).toBeCloseTo(2, 1);
    });

    it("pauses three seconds after the rider has come to a stop, and the clock stops with it", () => {
      const ride = createRide(straight(2000, 8), params);
      run(ride, 20, 1 / 60, 250);
      // Uphill with no power the bike stops within seconds.
      let stoppedAt: number | null = null;
      for (let t = 0; t < 60 && !ride.state.paused; t += 1 / 60) {
        ride.advance(1 / 60, 0);
        if (stoppedAt === null && ride.state.speedMps < 0.01) stoppedAt = ride.state.elapsedS;
      }
      expect(ride.state.paused).toBe(true);
      expect(stoppedAt).not.toBeNull();
      expect(ride.state.elapsedS - (stoppedAt ?? 0)).toBeGreaterThan(2);
      expect(ride.state.elapsedS - (stoppedAt ?? 0)).toBeLessThan(4);
      const frozen = { ...ride.state };
      run(ride, 30, 1 / 60, 0);
      expect(ride.state.elapsedS).toBe(frozen.elapsedS);
      expect(ride.state.distanceM).toBe(frozen.distanceM);
      expect(ride.state.riddenM).toBe(frozen.riddenM);
    });

    it("does not roll backwards or creep while stopped on a hill", () => {
      const ride = createRide(straight(2000, 8), params, 500);
      run(ride, 20, 1 / 60, 250);
      run(ride, 60, 1 / 60, 0);
      const at = ride.state.distanceM;
      run(ride, 60, 1 / 60, 0);
      expect(ride.state.distanceM).toBe(at);
    });

    it("pauses a stopped rider whose trainer still reports a watt or two", () => {
      const ride = createRide(straight(2000, 0), params);
      run(ride, 20, 1 / 60, 250);
      // Noise from the trainer at rest, on the flat, where a couple of watts would otherwise keep the bike creeping.
      run(ride, 180, 1 / 60, 2);
      expect(ride.state.paused).toBe(true);
      const frozen = { ...ride.state };
      run(ride, 30, 1 / 60, 3);
      expect(ride.state.elapsedS).toBe(frozen.elapsedS);
      expect(ride.state.distanceM).toBe(frozen.distanceM);
    });

    it("does not start the ride on a watt or two before the first pedal stroke", () => {
      const ride = createRide(straight(1000, 0), params);
      run(ride, 10, 1 / 60, 2);
      expect(ride.state).toMatchObject({ paused: true, elapsedS: 0, distanceM: 0 });
    });

    it("carries on at once when the pedals turn again", () => {
      const ride = createRide(straight(2000, 8), params);
      run(ride, 20, 1 / 60, 250);
      run(ride, 60, 1 / 60, 0);
      expect(ride.state.paused).toBe(true);
      const before = ride.state.elapsedS;
      ride.advance(1 / 60, 180);
      expect(ride.state.paused).toBe(false);
      expect(ride.state.elapsedS).toBeGreaterThan(before);
    });

    it("keeps the clock running while coasting downhill without pedalling", () => {
      const ride = createRide(straight(3000, -6), params);
      run(ride, 5, 1 / 60, 200);
      const before = { ...ride.state };
      run(ride, 30, 1 / 60, 0);
      expect(ride.state.paused).toBe(false);
      expect(ride.state.elapsedS - before.elapsedS).toBeCloseTo(30, 1);
      expect(ride.state.distanceM).toBeGreaterThan(before.distanceM + 100);
    });
  });

  describe("held by the rider", () => {
    it("stands still while held, whatever the pedals do", () => {
      const ride = createRide(straight(5000, -4), params);
      run(ride, 30, 1 / 60, 220);
      const frozen = { ...ride.state };
      ride.hold(true);
      expect(ride.held).toBe(true);
      // Minutes of hard pedalling, down a hill, with the menu open: none of it counts.
      run(ride, 300, 1 / 60, 600);
      expect(ride.state).toEqual(frozen);
    });

    it("carries on from where it was with the speed it had, and has no time to catch up", () => {
      const ride = createRide(straight(5000, 0), params);
      run(ride, 30, 1 / 60, 220);
      const frozen = { ...ride.state };
      ride.hold(true);
      // One very long frame while held, as when the tab was in the background.
      ride.advance(120, 220);
      ride.hold(false);
      expect(ride.held).toBe(false);
      ride.advance(1 / 60, 220);
      expect(ride.state.elapsedS - frozen.elapsedS).toBeLessThanOrEqual(0.0201);
      expect(ride.state.distanceM - frozen.distanceM).toBeLessThan(frozen.speedMps * 0.03);
      expect(ride.state.speedMps).toBeCloseTo(frozen.speedMps, 1);
    });

    it("does not count the wait as the rider having stopped", () => {
      const ride = createRide(straight(5000, 0), params);
      run(ride, 30, 1 / 60, 220);
      ride.hold(true);
      run(ride, 60, 1 / 60, 0);
      ride.hold(false);
      ride.advance(1 / 60, 0);
      // Still rolling: the clock's own pause is for a rider who has come to a stop on the road.
      expect(ride.state.paused).toBe(false);
    });
  });

  describe("a road whose start leads onto another", () => {
    /** 300 m down at 6% to the start, where a level road carries on. */
    function descending() {
      const hill = straight(300, 6);
      const onward = straight(2000, 0);
      const ride = createRide(hill, params, 300);
      // To the top end first, where the rider turns round, then down.
      rideUntilTurned(ride, 1);
      ride.continueAtStart({ route: onward, distanceM: 700, direction: 1 });
      return { ride, hill, onward };
    }

    it("rolls on along that road with the speed it had, instead of stopping to turn", () => {
      const { ride, hill, onward } = descending();
      let speedBefore = 0;
      let riddenBefore = 0;
      let elapsedBefore = 0;
      for (let frames = 0; frames < 60 * 300 && ride.route === hill; frames++) {
        speedBefore = ride.state.speedMps;
        riddenBefore = ride.state.riddenM;
        elapsedBefore = ride.state.elapsedS;
        ride.advance(1 / 60, 0);
      }
      expect(ride.route).toBe(onward);
      expect(speedBefore).toBeGreaterThan(5);
      expect(ride.state.speedMps).toBeCloseTo(speedBefore, 1);
      expect(ride.state.direction).toBe(1);
      // Past the joining point by what was left of the step that reached the start: no metre lost or made up.
      expect(ride.state.distanceM).toBeGreaterThanOrEqual(700);
      expect(ride.state.distanceM).toBeLessThan(700 + speedBefore / 60 + 1e-6);
      expect(ride.state.riddenM - riddenBefore).toBeCloseTo(ride.state.speedMps * (ride.state.elapsedS - elapsedBefore), 2);
      expect(ride.state.gradePct).toBeCloseTo(0, 6);
      expect(ride.state.paused).toBe(false);
    });

    it("does not pause a rider who coasts on to it", () => {
      const { ride, hill } = descending();
      for (let frames = 0; frames < 60 * 300 && ride.route === hill; frames++) ride.advance(1 / 60, 0);
      run(ride, 4, 1 / 60, 0);
      expect(ride.state.paused).toBe(false);
      expect(ride.state.speedMps).toBeGreaterThan(3);
    });

    it("is for the road it was given for: after a change of road the start is an end again", () => {
      const { ride } = descending();
      const other = straight(200, 0);
      ride.switchTo(other, 100, -1);
      for (let frames = 0; frames < 60 * 300 && ride.state.direction === -1; frames++) ride.advance(1 / 60, 150);
      expect(ride.route).toBe(other);
      expect(ride.state.direction).toBe(1);
      expect(ride.state.speedMps).toBeLessThan(0.5);
    });

    it("still stops and turns at the far end", () => {
      const hill = straight(300, 6);
      const ride = createRide(hill, params, 250);
      ride.continueAtStart({ route: straight(2000, 0), distanceM: 700, direction: 1 });
      rideUntilTurned(ride, 1);
      expect(ride.route).toBe(hill);
      expect(ride.state.direction).toBe(-1);
      expect(ride.state.speedMps).toBeLessThan(0.5);
    });
  });

  describe("changing roads", () => {
    it("carries speed, time and distance ridden over onto the new road", () => {
      const ride = createRide(straight(1000, 0), params);
      run(ride, 30, 1 / 60, 220);
      const before = { ...ride.state };
      const hill = straight(800, 7);
      ride.switchTo(hill, 40, 1);
      expect(ride.route).toBe(hill);
      expect(ride.state).toMatchObject({
        distanceM: 40,
        direction: 1,
        speedMps: before.speedMps,
        elapsedS: before.elapsedS,
        riddenM: before.riddenM,
      });
      expect(ride.state.gradePct).toBeCloseTo(7, 2);
      run(ride, 1, 1 / 60, 220);
      expect(ride.state.distanceM).toBeGreaterThan(40);
      expect(ride.state.riddenM).toBeGreaterThan(before.riddenM);
    });
  });
});
