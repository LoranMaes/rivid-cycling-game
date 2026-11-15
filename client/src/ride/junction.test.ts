import { describe, expect, it } from "vitest";
import { createNavigator, type Junction, locateJunction, PROMPT_AHEAD_M, withRoadBeyondStart } from "./junction";
import { DEFAULT_RIDE_PARAMS } from "./physics";
import { createRide, type Ride } from "./rideLoop";
import { createRoute, type Route } from "./route";

const params = { ...DEFAULT_RIDE_PARAMS, massKg: 83 };

/** A level circle 1000 m round, ridden clockwise from its northernmost point... */
const loop = ((): Route => {
  const count = 1000;
  const radius = count / (2 * Math.PI);
  const samples = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * 2 * Math.PI;
    samples.set([radius * Math.sin(angle), 0, radius * (1 - Math.cos(angle))], i * 3);
  }
  return createRoute(samples, 1, true);
})();
const JUNCTION_AT = 300;
/** ...and a 400 m road that leaves it at 300 m, straight on along the loop's direction there, climbing 5%. */
const climb = ((): Route => {
  const from = loop.at(JUNCTION_AT);
  const samples = new Float32Array(401 * 3);
  for (let i = 0; i <= 400; i++) samples.set([from.x + from.tx * i, i * 0.05, from.z + from.tz * i], i * 3);
  return createRoute(samples, 1);
})();
const routes = { loop, climb };
const junctions: Junction[] = [{ from: "loop", atM: JUNCTION_AT, to: "climb" }];

function riding(routeId: "loop" | "climb", startM: number) {
  const ride = createRide(routes[routeId], params, startM);
  return { ride, navigator: createNavigator(routes, junctions, ride, routeId) };
}

/** Rides at a steady power until `done`, one frame at a time, as the ride view does. */
function rideUntil(ride: Ride, navigator: ReturnType<typeof createNavigator>, done: () => boolean, powerW = 250): void {
  for (let frames = 0; !done(); frames++) {
    if (frames > 60 * 60 * 20) throw new Error("never got there");
    ride.advance(1 / 60, powerW);
    navigator.update();
  }
}

describe("locateJunction", () => {
  it("finds where on one road another begins, from a rough idea of where", () => {
    expect(locateJunction(loop, climb, 280)).toBeCloseTo(JUNCTION_AT, 0);
    expect(locateJunction(loop, climb, 330)).toBeCloseTo(JUNCTION_AT, 0);
  });
});

describe("withRoadBeyondStart", () => {
  const seen = withRoadBeyondStart(climb, loop, JUNCTION_AT);

  it("is the road itself along its own length", () => {
    expect(seen.length).toBe(climb.length);
    expect(seen.closed).toBe(false);
    expect(seen.at(120)).toEqual(climb.at(120));
    expect(seen.at(0)).toEqual(climb.at(0));
  });

  it("carries on, before its start, along the road it left: where a rider coming down it is looking", () => {
    const beyond = seen.at(-14);
    const onLoop = loop.at(JUNCTION_AT - 14);
    expect(beyond.x).toBeCloseTo(onLoop.x, 6);
    expect(beyond.z).toBeCloseTo(onLoop.z, 6);
    expect(beyond.y).toBeCloseTo(onLoop.y, 6);
    // Unlike the road alone, which gives its end for anything beyond it.
    expect(Math.hypot(beyond.x - climb.at(-14).x, beyond.z - climb.at(-14).z)).toBeGreaterThan(10);
  });

  it("still ends where the road ends at the top", () => {
    expect(seen.at(climb.length + 50)).toEqual(climb.at(climb.length));
  });
});

describe("navigator", () => {
  it("says nothing far from a junction", () => {
    const { navigator } = riding("loop", 0);
    expect(navigator.prompt).toBeNull();
    expect(navigator.routeId).toBe("loop");
  });

  it("asks which way as the junction comes near, counting down the distance", () => {
    const { ride, navigator } = riding("loop", 0);
    rideUntil(ride, navigator, () => navigator.prompt !== null);
    expect(ride.state.distanceM).toBeCloseTo(JUNCTION_AT - PROMPT_AHEAD_M, 0);
    expect(navigator.prompt).toMatchObject({ to: "climb", taking: false });
    const first = navigator.prompt?.distanceM ?? 0;
    rideUntil(ride, navigator, () => ride.state.distanceM > JUNCTION_AT - 50);
    expect(navigator.prompt?.distanceM).toBeCloseTo(JUNCTION_AT - ride.state.distanceM, 3);
    expect(navigator.prompt?.distanceM).toBeLessThan(first);
  });

  it("stays on the road when the rider does not choose", () => {
    const { ride, navigator } = riding("loop", 200);
    rideUntil(ride, navigator, () => ride.state.distanceM > JUNCTION_AT + 30);
    expect(navigator.routeId).toBe("loop");
    expect(ride.route).toBe(loop);
    expect(navigator.prompt).toBeNull();
  });

  it("takes the turning when the rider chose it, without losing speed or distance", () => {
    const { ride, navigator } = riding("loop", 150);
    rideUntil(ride, navigator, () => navigator.prompt !== null);
    navigator.choose(true);
    expect(navigator.prompt?.taking).toBe(true);
    let changed = 0;
    let speedBefore = 0;
    let riddenBefore = 0;
    for (let frames = 0; frames < 60 * 120 && navigator.routeId === "loop"; frames++) {
      speedBefore = ride.state.speedMps;
      riddenBefore = ride.state.riddenM;
      ride.advance(1 / 60, 250);
      if (navigator.update()) changed += 1;
    }
    expect(changed).toBe(1);
    expect(navigator.routeId).toBe("climb");
    expect(ride.route).toBe(climb);
    // Just past the start of the new road: by however far the last frame went beyond the junction.
    expect(ride.state.distanceM).toBeGreaterThanOrEqual(0);
    expect(ride.state.distanceM).toBeLessThan(0.5);
    expect(ride.state.speedMps).toBeCloseTo(speedBefore, 1);
    expect(ride.state.riddenM).toBeGreaterThan(riddenBefore);
    expect(navigator.prompt).toBeNull();
  });

  it("lets the rider change their mind before the junction", () => {
    const { ride, navigator } = riding("loop", 150);
    rideUntil(ride, navigator, () => navigator.prompt !== null);
    navigator.choose(true);
    navigator.choose(false);
    rideUntil(ride, navigator, () => ride.state.distanceM > JUNCTION_AT + 30);
    expect(navigator.routeId).toBe("loop");
  });

  it("asks again the next time round, starting from staying on the road", () => {
    const { ride, navigator } = riding("loop", JUNCTION_AT - 20);
    navigator.update();
    navigator.choose(false);
    rideUntil(ride, navigator, () => ride.state.lap === 1 && navigator.prompt !== null);
    expect(navigator.prompt).toMatchObject({ to: "climb", taking: false });
  });

  it("sees a junction that lies just past where the loop closes", () => {
    const early: Junction[] = [{ from: "loop", atM: 40, to: "climb" }];
    const ride = createRide(loop, params, 900);
    const navigator = createNavigator(routes, early, ride, "loop");
    navigator.update();
    expect(navigator.prompt?.distanceM).toBeCloseTo(140, 3);
  });

  it("does not ask on the way back down the other road", () => {
    const { ride, navigator } = riding("climb", 380);
    rideUntil(ride, navigator, () => ride.state.direction === -1);
    rideUntil(ride, navigator, () => ride.state.distanceM < 100, 0);
    expect(navigator.prompt).toBeNull();
    expect(navigator.routeId).toBe("climb");
  });

  it("rolls the rider back onto the first road at the bottom of the second, without a stop", () => {
    const { ride, navigator } = riding("climb", 380);
    rideUntil(ride, navigator, () => ride.state.direction === -1);
    let changed = 0;
    let speedBefore = 0;
    let riddenBefore = 0;
    for (let frames = 0; frames < 60 * 600 && navigator.routeId === "climb"; frames++) {
      speedBefore = ride.state.speedMps;
      riddenBefore = ride.state.riddenM;
      // Coasting down: the 5% slope does the work.
      ride.advance(1 / 60, 0);
      if (navigator.update()) changed += 1;
    }
    expect(changed).toBe(1);
    expect(navigator.routeId).toBe("loop");
    expect(ride.route).toBe(loop);
    expect(ride.state.direction).toBe(1);
    // Onto the loop at the junction, and already past it by what was left of the frame.
    expect(ride.state.distanceM).toBeGreaterThanOrEqual(JUNCTION_AT);
    expect(ride.state.distanceM).toBeLessThan(JUNCTION_AT + 0.5);
    // With the speed of the descent, and every metre counted.
    expect(speedBefore).toBeGreaterThan(5);
    expect(ride.state.speedMps).toBeCloseTo(speedBefore, 1);
    expect(ride.state.riddenM).toBeGreaterThan(riddenBefore);
    expect(navigator.prompt).toBeNull();
  });

  it("does not pause a rider who coasts off the bottom of the second road onto the first", () => {
    const { ride, navigator } = riding("climb", 380);
    rideUntil(ride, navigator, () => ride.state.direction === -1);
    rideUntil(ride, navigator, () => navigator.routeId === "loop", 0);
    for (let frames = 0; frames < 60 * 4; frames++) {
      ride.advance(1 / 60, 0);
      navigator.update();
      expect(ride.state.paused).toBe(false);
    }
    expect(ride.state.speedMps).toBeGreaterThan(3);
  });

  it("still stops and turns the rider at the top of the second road, a true end", () => {
    const { ride, navigator } = riding("climb", 380);
    rideUntil(ride, navigator, () => ride.state.direction === -1);
    expect(navigator.routeId).toBe("climb");
    expect(ride.state.distanceM).toBeGreaterThan(399.9);
    expect(ride.state.speedMps).toBeLessThan(0.5);
  });

  it("rolls back onto the first road after a turning taken on this ride as well", () => {
    const { ride, navigator } = riding("loop", 150);
    rideUntil(ride, navigator, () => navigator.prompt !== null);
    navigator.choose(true);
    rideUntil(ride, navigator, () => navigator.routeId === "climb");
    rideUntil(ride, navigator, () => ride.state.direction === -1);
    let speedBefore = 0;
    rideUntil(ride, navigator, () => {
      if (navigator.routeId === "climb") speedBefore = ride.state.speedMps;
      return navigator.routeId === "loop";
    }, 0);
    expect(ride.state.speedMps).toBeCloseTo(speedBefore, 1);
    expect(speedBefore).toBeGreaterThan(5);
  });
});
