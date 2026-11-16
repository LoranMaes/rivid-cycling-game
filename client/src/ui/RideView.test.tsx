// The ride screen with the pause menu, driven as the browser drives it: frame by frame.
//
// The world itself (the renderer and the files it loads) is replaced by stand-ins, so what is
// tested here is the ride: what Escape does, what is held while the menu is open, and what each
// of the menu's choices hands back.

import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PROFILE } from "../profile/profile";
import { signal } from "@preact/signals";
import type { RideAudio, RideSoundState, Volumes } from "../audio";
import type { RiderState } from "../multiplayer/protocol";
import type { Peer, RosterEntry, Session } from "../multiplayer/session";
import { DEFAULT_SETTINGS } from "../settings/settings";
import type { WorldData } from "../world/loadWorld";
import { type CameraPose, carryOver, easeFrom, SETTLE_S, TURN_ROUND_S } from "../ride/camera";
import { type RideResult, RideView, settleSeconds, settleView } from "./RideView";
import { createFakeLink, emptyState, type FakeLink } from "./testing/fakeLink";
import { WEATHER_PRESETS } from "../world/weather";

const world = vi.hoisted(() => ({
  /** Resolves the loading of the world; until then the loading screen stays up. */
  finishLoading: null as ((data: unknown) => void) | null,
  renders: 0,
  /** What the ride asked the world to show, most recent last. */
  conditions: [] as { sun: { elevationDeg: number }; weather?: { rainMmPerHour: number; cloudCover: number } }[],
  overlays: [] as unknown[],
  added: [] as unknown[],
  removed: [] as unknown[],
  fov: 58,
}));

vi.mock("../world/loadWorld", () => ({
  loadWorld: () =>
    new Promise((done) => {
      world.finishLoading = done;
    }),
}));
vi.mock("../world/scene", () => ({
  createWorldView: () => ({
    camera: {
      position: { set() {} },
      up: { set() {} },
      lookAt() {},
      rotateZ() {},
      get fov() {
        return world.fov;
      },
      set fov(value: number) {
        world.fov = value;
      },
      updateProjectionMatrix() {},
    },
    light: {},
    uniforms: {},
    headlight: "auto",
    setSun() {},
    setConditions(conditions: (typeof world.conditions)[number]) {
      world.conditions.push(conditions);
    },
    setOverlay(object: unknown) {
      world.overlays.push(object);
    },
    add(object: unknown) {
      world.added.push(object);
    },
    remove(object: unknown) {
      world.removed.push(object);
    },
    render() {
      world.renders += 1;
    },
    resize() {},
    dispose() {},
  }),
}));
vi.mock("../world/viewer", () => ({}));
// The rider's own bike and the other riders are stand-ins too: what is tested is that the ride
// shows them and takes them away, not how they are drawn.
vi.mock("../world/cockpit", () => ({
  createCockpit: (_light: unknown, options: { arms?: string }) => ({
    object: { cockpit: options.arms },
    view: { fovDeg: 66, pitchDownDeg: 9 },
    update() {},
    dispose() {},
  }),
}));
vi.mock("../world/riderModel", () => ({
  RIDER_HIDE_M: 400,
  placeRider() {},
  createRiderModel: (_light: unknown, look: { jersey: string }) => ({ object: { rider: look.jersey, visible: true }, update() {}, setLook() {}, dispose() {} }),
}));

/** The island's plants, as a stand-in: whether there are any, and what the ride did with them. */
const plants = vi.hoisted(() => ({
  there: false,
  fails: false,
  object: { plants: true },
  updates: [] as { timeS: number; windMps: number }[],
  disposed: 0,
}));
vi.mock("../world/flora", () => ({
  loadFlora: () => (plants.fails ? Promise.reject(new Error("no plants")) : Promise.resolve(plants.there ? { kinds: [] } : null)),
  createFlora: () => ({
    object: plants.object,
    update(_camera: unknown, timeS: number, windMps: number) {
      plants.updates.push({ timeS, windMps });
    },
    dispose() {
      plants.disposed += 1;
    },
  }),
}));

/** Five kilometres due east, rising 2%. */
function island(): WorldData {
  const centreline = new Float32Array(5001 * 3);
  for (let i = 0; i <= 5000; i++) centreline.set([i, 20 + i * 0.02, 0], i * 3);
  const info = { id: "coast", name: "Coast road", closed: false, centreline: "", pointCount: 5001, spacingM: 1, lengthM: 5000 };
  return {
    info: { island: { minX: -1000, minZ: -3000, sizeX: 7000, sizeZ: 6000, peakM: 700 }, routes: [info] },
    routes: [{ info, centreline }],
  } as unknown as WorldData;
}

let link: FakeLink;
let onExit: ReturnType<typeof vi.fn<(result?: RideResult) => void>>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout", "Date"] });
  world.finishLoading = null;
  world.renders = 0;
  world.conditions = [];
  world.overlays = [];
  world.added = [];
  world.removed = [];
  Object.assign(plants, { there: false, fails: false, updates: [], disposed: 0 });
  world.fov = 58;
  // A trainer that takes the road's gradient, with a rider on it at 200 W.
  link = createFakeLink({ sources: { ...emptyState.sources, control: "trainer" } });
  link.pushTelemetry({ powerW: 200, cadenceRpm: 90, heartRateBpm: 140 });
  onExit = vi.fn<(result?: RideResult) => void>();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const settle = (): Promise<void> => act(async () => {});
/** Lets the ride run for a while, a frame at a time. A little over a round figure lands on it whatever the frames' lengths. */
const pass = (seconds: number): void => void act(() => void vi.advanceTimersByTime(seconds * 1000));
const escape = (): void => void fireEvent.keyDown(window, { code: "Escape" });
const text = (id: string): string => screen.getByTestId(id).textContent ?? "";
const menu = (): HTMLElement | null => screen.queryByRole("dialog", { name: "Paused" });

/** Opens the ride and waits for the world to be there. */
async function startRiding(): Promise<void> {
  render(<RideView link={link} onExit={onExit} profile={DEFAULT_PROFILE} settings={DEFAULT_SETTINGS} />);
  await settle();
  await act(async () => world.finishLoading?.(island()));
  await settle();
}

describe("Escape while the world is loading", () => {
  it("simply leaves: there is no ride to pause yet", async () => {
    render(<RideView link={link} onExit={onExit} profile={DEFAULT_PROFILE} settings={DEFAULT_SETTINGS} />);
    await settle();
    expect(screen.getByText("Building the island")).toBeTruthy();
    escape();
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith();
    expect(menu()).toBeNull();
  });
});

describe("Escape while riding", () => {
  it("pauses the ride and opens the menu over it, instead of leaving", async () => {
    await startRiding();
    pass(20.2);
    expect(text("hud-time")).toBe("0:20");
    escape();
    expect(menu()).not.toBeNull();
    expect(onExit).not.toHaveBeenCalled();
    expect(text("pause-time")).toBe("0:20");
    expect(screen.getByTestId("pause-roads").textContent).toBe("Coast road");
  });

  it("holds time, distance and the recording while the menu is open, and keeps drawing the world", async () => {
    await startRiding();
    pass(20.2);
    escape();
    const before = { time: text("hud-time"), ridden: text("hud-ridden"), climbed: text("hud-climbed"), drawn: world.renders };
    // The rider keeps pedalling hard, for minutes.
    link.pushTelemetry({ powerW: 900, cadenceRpm: 110, heartRateBpm: 180 });
    pass(300);
    expect(text("hud-time")).toBe(before.time);
    expect(text("hud-ridden")).toBe(before.ridden);
    expect(text("hud-climbed")).toBe(before.climbed);
    expect(world.renders).toBeGreaterThan(before.drawn + 1000);

    fireEvent.click(screen.getByRole("button", { name: "Save and finish" }));
    const result = onExit.mock.calls[0]?.[0];
    expect(result?.summary.elapsedS).toBeCloseTo(20, 0);
    expect(result?.samples.length).toBeLessThanOrEqual(21);
    // None of the 900 W ridden with the menu open is in the ride.
    expect(result?.summary.maxPowerW).toBe(200);
    expect(result?.summary.averagePowerW).toBeCloseTo(200, 0);
  });

  it("carries on from where it was, at Escape again or at the button", async () => {
    await startRiding();
    pass(20.2);
    escape();
    pass(60);
    escape();
    expect(menu()).toBeNull();
    pass(5);
    expect(text("hud-time")).toBe("0:25");

    escape();
    fireEvent.click(screen.getByRole("button", { name: "Carry on" }));
    expect(menu()).toBeNull();
    pass(5);
    expect(text("hud-time")).toBe("0:30");
    expect(onExit).not.toHaveBeenCalled();
  });

  it("does not open and close again while the key is held down", async () => {
    await startRiding();
    pass(20.2);
    escape();
    fireEvent.keyDown(window, { code: "Escape", repeat: true });
    fireEvent.keyDown(window, { code: "Escape", repeat: true });
    expect(menu()).not.toBeNull();
  });

  it("keeps the trainer on the gradient the rider stopped on", async () => {
    await startRiding();
    pass(20.2);
    escape();
    const sent = link.callsTo("setSimulation");
    expect(sent.length).toBeGreaterThan(0);
    pass(120);
    expect(link.callsTo("setSimulation")).toHaveLength(sent.length);
    expect((sent.at(-1)?.[0] as { gradePct: number }).gradePct).toBeCloseTo(2, 1);
  });

  it("shows the display behind the menu as out of reach", async () => {
    await startRiding();
    pass(20.2);
    escape();
    expect(document.querySelector(".hud")?.hasAttribute("inert")).toBe(true);
    escape();
    expect(document.querySelector(".hud")?.hasAttribute("inert")).toBe(false);
  });
});

describe("the menu's ways out", () => {
  it("Save and finish hands the ride back, to be summed up", async () => {
    await startRiding();
    pass(30.2);
    escape();
    fireEvent.click(screen.getByRole("button", { name: "Save and finish" }));
    expect(onExit).toHaveBeenCalledTimes(1);
    const result = onExit.mock.calls[0]?.[0];
    expect(result?.summary.elapsedS).toBeCloseTo(30, 0);
    expect(result?.routeNames).toEqual(["Coast road"]);
    expect(result?.track.length).toBe((result?.samples.length ?? 0) * 2);
    expect(result?.island).toEqual({ minX: -1000, minZ: -3000, sizeX: 7000, sizeZ: 6000, peakM: 700 });
  });

  it("Discard ride asks, then leaves without a ride to sum up", async () => {
    await startRiding();
    pass(30.2);
    escape();
    fireEvent.click(screen.getByRole("button", { name: "Discard ride" }));
    expect(onExit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard ride" }));
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith();
  });

  it("offers no saving for a ride of a few seconds, and leaving it hands nothing back", async () => {
    await startRiding();
    pass(3);
    escape();
    expect(screen.queryByRole("button", { name: "Save and finish" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Leave ride" }));
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith();
  });

  it("cannot be used to make a short ride long enough to keep", async () => {
    await startRiding();
    pass(3);
    escape();
    pass(60);
    escape();
    escape();
    expect(screen.queryByRole("button", { name: "Save and finish" })).toBeNull();
  });
});

describe("the view settling onto another road", () => {
  /** A rider's eyes at a point, looking 14 m along a compass bearing and a little down. */
  const looking = (x: number, z: number, bearingDeg: number, rollRad = 0): CameraPose => {
    const bearing = (bearingDeg * Math.PI) / 180;
    return { position: [x, 41.6, z], lookAt: [x + 14 * Math.sin(bearing), 41.25, z - 14 * Math.cos(bearing)], rollRad };
  };
  const ahead = (pose: CameraPose): number => Math.hypot(pose.lookAt[0] - pose.position[0], pose.lookAt[2] - pose.position[2]);
  const bearingOf = (pose: CameraPose): number =>
    (Math.atan2(pose.lookAt[0] - pose.position[0], -(pose.lookAt[2] - pose.position[2])) * 180) / Math.PI;

  it("is the plain easing across for a turning that forks gently away", () => {
    const before = looking(0, 0, 90, 0.05);
    const after = looking(1, 0.5, 70);
    const carry = carryOver(before, after);
    for (const sinceS of [0, 0.3, 0.8, SETTLE_S, 3]) {
      const later = looking(1 + sinceS * 8, 0.5 - sinceS * 3, 70);
      expect(settleView(later, before, carry, sinceS)).toEqual(easeFrom(later, carry, sinceS));
    }
  });

  describe("when the new road goes back the way the rider came", () => {
    // Down the side road heading south-east, then onto the main road heading north-west, across the lane.
    const before = looking(0, 0, 121);
    const after = looking(-2, -2, -59);
    const carry = carryOver(before, after);
    // A turn right round is given longer than a fork, so the island does not spin past.
    const overS = settleSeconds(before, after);
    const during = Array.from({ length: 91 }, (_, i) => (i / 90) * overS);
    /** The new road's own view a while later: the rider has moved on along it. */
    const onward = (sinceS: number): CameraPose => looking(-2 - sinceS * 7, -2 - sinceS * 4, -59);

    it("takes longer the further the head has to turn", () => {
      expect(settleSeconds(looking(0, 0, 90), looking(1, 0.5, 70))).toBe(SETTLE_S);
      expect(settleSeconds(looking(0, 0, 90), looking(1, 0.5, 40))).toBe(SETTLE_S);
      expect(overS).toBeCloseTo(TURN_ROUND_S, 6);
      const rightAngle = settleSeconds(looking(0, 0, 0), looking(1, 1, 120));
      expect(rightAngle).toBeGreaterThan(SETTLE_S);
      expect(rightAngle).toBeLessThan(TURN_ROUND_S);
      // The same whichever way round.
      expect(settleSeconds(looking(0, 0, 0), looking(1, 1, -120))).toBeCloseTo(rightAngle, 6);
      expect(TURN_ROUND_S).toBeGreaterThanOrEqual(4.5);
    });

    it("starts from the view the rider had", () => {
      const first = settleView(after, before, carry, 0);
      expect(first.position[0]).toBeCloseTo(before.position[0], 6);
      expect(first.lookAt[0]).toBeCloseTo(before.lookAt[0], 6);
      expect(first.lookAt[2]).toBeCloseTo(before.lookAt[2], 6);
    });

    it("turns the head round, and never drops the eyes to the road under the wheels", () => {
      // Easing the looked-at point straight across would carry it through the rider: for a
      // moment the view would be the tarmac, seen from above.
      const straightAcross = Math.min(...during.map((sinceS) => ahead(easeFrom(onward(sinceS), carry, sinceS))));
      expect(straightAcross).toBeLessThan(2);
      for (const sinceS of during) expect(ahead(settleView(onward(sinceS), before, carry, sinceS, overS))).toBeGreaterThan(13);
    });

    it("turns steadily one way round, slowly enough to follow", () => {
      let last = bearingOf(settleView(onward(0), before, carry, 0, overS));
      let turned = 0;
      let fastest = 0;
      for (const sinceS of during.slice(1)) {
        const now = bearingOf(settleView(onward(sinceS), before, carry, sinceS, overS));
        const step = ((now - last + 540) % 360) - 180;
        fastest = Math.max(fastest, Math.abs(step) / (overS / 90));
        turned += step;
        last = now;
      }
      expect(Math.abs(turned)).toBeCloseTo(180, 0);
      // Degrees a second at its quickest. In a second and a half it was over 220.
      expect(fastest).toBeLessThan(75);
    });

    it("is still turning after the time a fork takes", () => {
      const midway = bearingOf(settleView(onward(SETTLE_S), before, carry, SETTLE_S, overS));
      expect(Math.abs(((midway - -59 + 540) % 360) - 180)).toBeGreaterThan(60);
    });

    it("ends as the new road's own view", () => {
      const settled = settleView(onward(overS), before, carry, overS, overS);
      const own = onward(overS);
      settled.position.forEach((value, i) => expect(value).toBeCloseTo(own.position[i] ?? 0, 6));
      settled.lookAt.forEach((value, i) => expect(value).toBeCloseTo(own.lookAt[i] ?? 0, 6));
    });
  });
});

describe("sound", () => {
  /** A stand-in for the sound engine that notes what it is told. */
  function recorder() {
    const heard = { started: 0, stopped: 0, volumes: [] as Volumes[], states: [] as RideSoundState[] };
    const audio: RideAudio = {
      start: () => {
        heard.started += 1;
        return Promise.resolve();
      },
      update: (state) => void heard.states.push({ ...state }),
      setVolumes: (volumes) => void heard.volumes.push({ ...volumes }),
      report: () => ({ state: "running", sampleRate: 48000, baseLatencyS: null, outputLatencyS: null, volumes: heard.volumes.at(-1) ?? { master: 0, music: 0, effects: 0 }, errors: [], samples: [] }),
      stop: () => void (heard.stopped += 1),
    };
    return { heard, createAudio: () => audio };
  }

  async function ridingWithSound(settings = DEFAULT_SETTINGS) {
    const sound = recorder();
    const view = render(<RideView link={link} onExit={onExit} profile={DEFAULT_PROFILE} settings={settings} createAudio={sound.createAudio} />);
    await settle();
    await act(async () => world.finishLoading?.(island()));
    await settle();
    return { ...sound, view };
  }

  it("starts with the ride, at the volumes the rider chose, and stops with it", async () => {
    const volumes = { master: 0.5, music: 0.1, effects: 0.8 };
    const { heard, view } = await ridingWithSound({ ...DEFAULT_SETTINGS, volumes });
    pass(1);
    expect(heard.started).toBeGreaterThanOrEqual(1);
    expect(heard.volumes[0]).toEqual(volumes);
    expect(heard.stopped).toBe(0);
    view.unmount();
    // The framework tidies up after an unmount on its next turn.
    pass(0.1);
    expect(heard.stopped).toBe(1);
  });

  it("is told every frame how fast the rider goes, how hard they push and how steep it is", async () => {
    const { heard } = await ridingWithSound();
    pass(20);
    const now = heard.states.at(-1);
    expect(heard.states.length).toBeGreaterThan(600);
    expect(now?.speedMps).toBeGreaterThan(3);
    expect(now).toMatchObject({ powerW: 200, cadenceRpm: 90, paused: false });
    expect(now?.gradePct).toBeCloseTo(2, 1);
    for (const key of ["coast", "rain", "night"] as const) {
      expect(now?.[key]).toBeGreaterThanOrEqual(0);
      expect(now?.[key]).toBeLessThanOrEqual(1);
    }
  });

  it("is told the ride is paused while the menu is open, and that it goes on after", async () => {
    const { heard } = await ridingWithSound();
    pass(10);
    escape();
    pass(2);
    expect(heard.states.at(-1)?.paused).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Carry on" }));
    pass(2);
    expect(heard.states.at(-1)?.paused).toBe(false);
  });

  it("lets the sound's own record be read from the browser's console while riding, and not after", async () => {
    const { createAudio } = recorder();
    const view = render(<RideView link={link} onExit={onExit} profile={DEFAULT_PROFILE} settings={DEFAULT_SETTINGS} createAudio={createAudio} />);
    await settle();
    await act(async () => world.finishLoading?.(island()));
    await settle();
    pass(1);
    expect(window.rividSound?.()).toMatchObject({ state: "running", sampleRate: 48000, volumes: DEFAULT_SETTINGS.volumes });
    view.unmount();
    pass(0.1);
    expect(window.rividSound).toBeUndefined();
  });

  it("rides in silence where there is no sound to be had", async () => {
    render(<RideView link={link} onExit={onExit} profile={DEFAULT_PROFILE} settings={DEFAULT_SETTINGS} createAudio={() => null} />);
    await settle();
    await act(async () => world.finishLoading?.(island()));
    await settle();
    pass(5);
    expect(text("hud-time")).toBe("0:04");
  });
});

describe("riding together", () => {
  /** A stand-in for the room: notes what this rider reports, and lets the test put others in it. */
  function room() {
    const sent: RiderState[] = [];
    const left = { times: 0 };
    /** Set to make the next report to the room throw. */
    const faults = { next: false };
    const roster = signal<readonly RosterEntry[]>([]);
    const peers = signal<readonly Peer[]>([]);
    const session: Session = {
      status: signal("open"),
      error: signal(null),
      self: signal({ id: "me", name: "Me", colour: 0, room: "K7QF2M" }),
      peers,
      roster,
      chat: signal([]),
      now: () => performance.now(),
      send: (state) => {
        if (faults.next) {
          faults.next = false;
          throw new Error("the room failed");
        }
        sent.push({ ...state });
      },
      sendChat: () => false,
      sendSignal: () => false,
      onSignal: () => () => {},
      leave: () => void (left.times += 1),
    };
    const joined: { url: string; room: string; name: string }[] = [];
    const joinGroup = (options: { url: string; room: string; name: string }): Session => {
      joined.push(options);
      return session;
    };
    /** Puts Ann on the road, 300 m along, riding at 8 m/s. */
    const annArrives = (route = "coast"): void => {
      roster.value = [{ id: "a", name: "Ann", colour: 3 }];
      const state = { route, distanceM: 300, direction: 1 as const, speedMps: 8, powerW: 180, cadenceRpm: 85, heartRateBpm: null, paused: false, t: 0 };
      peers.value = [{ id: "a", name: "Ann", colour: 3, state, receivedAt: performance.now() }];
    };
    const everyoneLeaves = (): void => {
      roster.value = [];
      peers.value = [];
    };
    return { sent, left, faults, joined, joinGroup, annArrives, everyoneLeaves };
  }

  async function ridingIn(group: ReturnType<typeof room>) {
    const view = render(
      <RideView
        link={link}
        onExit={onExit}
        profile={{ ...DEFAULT_PROFILE, name: "Loran" }}
        settings={DEFAULT_SETTINGS}
        group={{ url: "ws://relay.test:8787", room: "K7QF2M" }}
        joinGroup={group.joinGroup}
        createAudio={() => null}
      />,
    );
    await settle();
    await act(async () => world.finishLoading?.(island()));
    await settle();
    return view;
  }

  it("joins the room under the rider's own name", async () => {
    const group = room();
    await ridingIn(group);
    expect(group.joined).toEqual([{ url: "ws://relay.test:8787", room: "K7QF2M", name: "Loran" }]);
  });

  it("tells the room where the rider is, every frame", async () => {
    const group = room();
    await ridingIn(group);
    pass(20);
    const now = group.sent.at(-1);
    expect(group.sent.length).toBeGreaterThan(600);
    expect(now).toMatchObject({ route: "coast", direction: 1, powerW: 200, cadenceRpm: 90, paused: false });
    expect(now?.distanceM).toBeGreaterThan(50);
    expect(now?.speedMps).toBeGreaterThan(3);
  });

  it("keeps the rider's heart rate to itself", async () => {
    const group = room();
    await ridingIn(group);
    pass(5);
    expect(text("hud-heart-rate")).toContain("140");
    expect(group.sent.every((state) => state.heartRateBpm === null)).toBe(true);
  });

  it("rides on when another rider claims a road that is not one", async () => {
    const group = room();
    await ridingIn(group);
    pass(2);
    for (const route of ["constructor", "__proto__", "toString"]) {
      act(() => group.annArrives(route));
      pass(3);
    }
    expect(text("hud-time")).toBe("0:10");
    expect(world.added).toHaveLength(0);
  });

  it("rides on after a frame in which something failed", async () => {
    const group = room();
    await ridingIn(group);
    pass(2);
    group.faults.next = true;
    expect(() => vi.advanceTimersByTime(100)).toThrow("the room failed");
    pass(4);
    expect(text("hud-time")).toBe("0:06");
  });

  it("tells the room when the rider has paused", async () => {
    const group = room();
    await ridingIn(group);
    pass(10);
    escape();
    pass(1);
    expect(group.sent.at(-1)?.paused).toBe(true);
  });

  it("shows who else is riding", async () => {
    const group = room();
    await ridingIn(group);
    pass(1);
    expect(screen.getByTestId("group-status").textContent).toBe("Only you so far");
    act(() => group.annArrives());
    pass(1);
    expect(screen.getByTestId("group-status").textContent).toBe("2 riding");
    expect(screen.getByRole("list").textContent).toBe("Ann");
    // And she is on the road, in her own colour.
    expect(world.added).toHaveLength(1);
    expect(world.added[0]).toMatchObject({ rider: expect.stringMatching(/^#[0-9a-f]{6}$/) });
    act(() => group.everyoneLeaves());
    pass(1);
    expect(world.removed).toEqual(world.added);
  });

  it("leaves the room when the ride ends", async () => {
    const group = room();
    const view = await ridingIn(group);
    pass(1);
    view.unmount();
    pass(0.1);
    expect(group.left.times).toBe(1);
  });

  it("shows no room when riding alone", async () => {
    await startRiding();
    pass(1);
    expect(screen.queryByTestId("group-room")).toBeNull();
  });
});

describe("plants on the island", () => {
  it("puts them in the world, moves them with the wind every frame, and takes them away on leaving", async () => {
    plants.there = true;
    const view = render(<RideView link={link} onExit={onExit} profile={DEFAULT_PROFILE} settings={{ ...DEFAULT_SETTINGS, weather: "rain" }} />);
    await settle();
    await act(async () => world.finishLoading?.(island()));
    await settle();
    expect(world.added).toEqual([plants.object]);
    pass(2);
    expect(plants.updates.length).toBeGreaterThan(60);
    expect(plants.updates.at(-1)?.windMps).toBe(WEATHER_PRESETS.rain.weather.windMps);
    expect(plants.updates.at(-1)?.timeS).toBeGreaterThan(plants.updates[0]?.timeS ?? Infinity);
    view.unmount();
    pass(0.1);
    expect(world.removed).toEqual([plants.object]);
    expect(plants.disposed).toBe(1);
  });

  it.each([
    ["has none", () => void (plants.there = false)],
    ["cannot load them", () => void (plants.fails = true)],
  ])("rides all the same when the world %s", async (_what, arrange) => {
    arrange();
    await startRiding();
    pass(3);
    expect(world.added).toEqual([]);
    expect(text("hud-time")).toBe("0:02");
  });
});

describe("the moment on the island", () => {
  const rainy = { cloudCover: 1, rainMmPerHour: 3, windMps: 9, windFromDeg: 40, visibilityM: 6000, temperatureC: 19 };
  const source = { at: () => rainy, status: () => "live" as const, refresh: () => Promise.resolve() };

  async function ridingUnder(settings = DEFAULT_SETTINGS) {
    const heard: RideSoundState[] = [];
    const audio: RideAudio = { start: () => Promise.resolve(), update: (state) => void heard.push({ ...state }), setVolumes() {}, stop() {}, report: () => null };
    render(<RideView link={link} onExit={onExit} profile={DEFAULT_PROFILE} settings={settings} weatherSource={source} createAudio={() => audio} />);
    await settle();
    await act(async () => world.finishLoading?.(island()));
    await settle();
    pass(2);
    return heard;
  }

  it("shows the island's own weather, every frame", async () => {
    await ridingUnder();
    expect(world.conditions.length).toBeGreaterThan(60);
    expect(world.conditions.at(-1)?.weather).toEqual(rainy);
  });

  it("shows the weather the rider chose instead, when they chose one", async () => {
    await ridingUnder({ ...DEFAULT_SETTINGS, weather: "clear" });
    expect(world.conditions.at(-1)?.weather).toMatchObject({ rainMmPerHour: 0, cloudCover: 0 });
  });

  it("shows night when the rider chose night, whatever the hour", async () => {
    await ridingUnder({ ...DEFAULT_SETTINGS, timeOfDay: "night" });
    expect(world.conditions.at(-1)?.sun.elevationDeg).toBeLessThan(-10);
  });

  it("lets the rain and the wind be heard, and the night", async () => {
    const heard = await ridingUnder({ ...DEFAULT_SETTINGS, timeOfDay: "night" });
    const now = heard.at(-1);
    expect(now?.rain).toBeGreaterThan(0.5);
    expect(now?.windMps).toBe(9);
    expect(now?.night).toBe(1);
  });
});

describe("the view from the saddle", () => {
  async function ridingWith(cockpit: (typeof DEFAULT_SETTINGS)["cockpit"]) {
    render(<RideView link={link} onExit={onExit} profile={DEFAULT_PROFILE} settings={{ ...DEFAULT_SETTINGS, cockpit }} createAudio={() => null} />);
    await settle();
    await act(async () => world.finishLoading?.(island()));
    await settle();
    pass(1);
  }

  it("shows the handlebars and the rider's hands, through the wider lens they were composed for", async () => {
    await ridingWith("sleeves");
    expect(world.overlays).toEqual([{ cockpit: "sleeves" }]);
    expect(world.fov).toBe(66);
  });

  it("shows bare arms, or the bike alone, when asked", async () => {
    await ridingWith("bare");
    expect(world.overlays).toEqual([{ cockpit: "bare" }]);
    cleanup();
    world.overlays = [];
    await ridingWith("bike");
    expect(world.overlays).toEqual([{ cockpit: "none" }]);
  });

  it("shows only the road when the rider wants nothing in view", async () => {
    await ridingWith("off");
    expect(world.overlays).toEqual([]);
    expect(world.fov).toBe(58);
  });
});
