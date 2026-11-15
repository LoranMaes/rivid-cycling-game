import { describe, expect, it } from "vitest";
import { createMusic, type MusicRoutes } from "./music";
import { createRandom } from "./random";
import { asContext, FakeAudioContext, type FakeNode, type FakeParam } from "./testing/fakeAudio";
import type { RideSoundState } from "./types";

const EASY: RideSoundState = { speedMps: 8, cadenceRpm: 85, powerW: 90, gradePct: 0, paused: false, coast: 0.5, rain: 0, windMps: 0, night: 0 };
const HARD: RideSoundState = { ...EASY, powerW: 320, gradePct: 8, speedMps: 3 };

function setUp(seed = 1) {
  const fake = new FakeAudioContext();
  const out = fake.createGain();
  const echo = fake.createGain();
  const cueOut = fake.createGain();
  const space = fake.createGain();
  for (const node of [out, echo, cueOut, space]) node.connect(fake.destination);
  const built = fake.nodes.length;
  const routes = { out, echo, cueOut, cueEcho: space } as unknown as MusicRoutes;
  const music = createMusic(asContext(fake), createRandom(seed), routes, 250);
  const fixed = fake.nodes.length - built;
  const play = (state: RideSoundState, seconds: number, frameS = 0.05): void => {
    for (let t = 0; t < seconds; t += frameS) {
      fake.advance(frameS);
      music.update(state, frameS, fake.currentTime);
    }
  };
  const notes = (): FakeNode[] => fake.ofKind("oscillator");
  return { fake, out, echo, cueOut, space, music, play, notes, fixed };
}

describe("createMusic", () => {
  it("makes no sound source until it is played", () => {
    const { notes } = setUp();
    expect(notes()).toHaveLength(0);
  });

  it("plays notes that begin now or later, end, and reach the output", () => {
    const { fake, out, play, notes } = setUp();
    play(EASY, 30);
    expect(notes().length).toBeGreaterThan(6);
    for (const note of notes()) {
      expect(note.startedAtS).not.toBeNull();
      expect(note.stoppedAtS).not.toBeNull();
      expect(note.stoppedAtS!).toBeGreaterThan(note.startedAtS! + 0.3);
      if (note.stoppedAtS! > fake.currentTime) expect(note.reaches(out)).toBe(true);
    }
  });

  it("never schedules anything in the past, even after a long stall", () => {
    const { fake, music } = setUp();
    const madeAt = new Map<FakeNode, number>();
    let now = 0;
    for (let i = 0; i < 2000; i++) {
      now += i % 100 === 99 ? 12 : 0.05;
      fake.advance(now - fake.currentTime);
      const before = fake.nodes.length;
      music.update(HARD, 0.05, now);
      for (const node of fake.nodes.slice(before)) madeAt.set(node, now);
    }
    expect(madeAt.size).toBeGreaterThan(100);
    for (const [node, made] of madeAt) {
      if (node.startedAtS !== null) expect(node.startedAtS).toBeGreaterThanOrEqual(made);
      for (const param of Object.values(node.params)) for (const event of param.events) expect(event.timeS).toBeGreaterThanOrEqual(made);
    }
  });

  it("lets finished notes go, so two hours cost no more than two minutes", () => {
    const { fake, out, play, notes } = setUp();
    play(HARD, 120, 0.1);
    const early = notes().filter((note) => note.reaches(out)).length;
    play(HARD, 1800, 0.1);
    const late = notes().filter((note) => note.reaches(out)).length;
    expect(early).toBeGreaterThan(4);
    expect(late).toBeLessThan(70);
    expect(late).toBeLessThan(early * 2.5);
    // Nothing but notes was added along the way.
    const others = fake.nodes.filter((node) => node.kind !== "oscillator" && node.kind !== "gain" && node.kind !== "destination");
    expect(others.length).toBeLessThan(40);
  });

  it("sends a share of its notes to the echo it is given, and makes none of its own: an echo is the costliest thing in the sound", () => {
    const { fake, echo, music, play, notes } = setUp();
    play(HARD, 30);
    expect(fake.ofKind("convolver")).toHaveLength(0);
    expect(notes().filter((note) => note.reaches(echo)).length).toBeGreaterThan(6);
    for (const node of fake.ofKind("biquad")) if (node.params.frequency!.events.length > 0) expect(node.params.frequency!.automationRate).toBe("k-rate");
    // The echo's share dips under a cue too.
    play({ ...HARD, event: "lap" }, 0.1);
    const dipped = fake.ofKind("gain").filter((node) => node.params.gain !== (music.duck as unknown as FakeParam) && node.params.gain!.events.some((event) => event.kind === "target" && event.value > 0.3 && event.value < 0.8 && event.tauS === 0.08));
    expect(dipped).toHaveLength(1);
    expect(dipped[0]!.reaches(echo)).toBe(true);
    expect(dipped[0]!.reaches(fake.nodes[1]!)).toBe(false);
  });

  it("follows the effort slowly: many seconds up, longer down", () => {
    const { music, play } = setUp();
    play(EASY, 5);
    expect(music.intensity).toBeLessThan(0.05);
    play(HARD, 2);
    expect(music.intensity).toBeLessThan(0.3);
    play(HARD, 40);
    expect(music.intensity).toBeGreaterThan(0.9);
    play(EASY, 10);
    expect(music.intensity).toBeGreaterThan(0.5);
    play(EASY, 120);
    expect(music.intensity).toBeLessThan(0.05);
  });

  it("calms down when the ride is paused, and plays on", () => {
    const { music, play, notes } = setUp();
    play(HARD, 60);
    const before = notes().length;
    play({ ...HARD, paused: true }, 120);
    expect(music.intensity).toBeLessThan(0.05);
    expect(notes().length).toBeGreaterThan(before);
  });

  it("opens the pad's tone as the effort rises", () => {
    const { music, play } = setUp();
    const padTone = music.padTone as unknown as FakeParam;
    play(EASY, 30);
    const calm = padTone.heading;
    play(HARD, 60);
    expect(padTone.heading).toBeGreaterThan(calm * 2);
  });

  describe("cues", () => {
    it("plays once when an event appears, not for every frame it is held", () => {
      const { fake, cueOut, music } = setUp();
      // Every cue oscillator ever made, noticed in the frame it was made.
      const cues = new Set<FakeNode>();
      const play = (state: RideSoundState, seconds: number): void => {
        for (let t = 0; t < seconds; t += 0.05) {
          fake.advance(0.05);
          music.update(state, 0.05, fake.currentTime);
          for (const node of fake.ofKind("oscillator")) if (node.reaches(cueOut)) cues.add(node);
        }
      };
      play(EASY, 10);
      expect(cues.size).toBe(0);
      play({ ...EASY, event: "lap" }, 0.05);
      const once = cues.size;
      expect(once).toBeGreaterThan(0);
      play({ ...EASY, event: "lap" }, 2);
      expect(cues.size).toBe(once);
      // Gone and back again: a new cue.
      play({ ...EASY, event: null }, 8);
      expect(cues.size).toBe(once);
      play({ ...EASY, event: "summit" }, 0.2);
      expect(cues.size).toBeGreaterThan(once);
      // An event that flickers within the same moment is still one cue.
      const afterSummit = cues.size;
      play({ ...EASY, event: null }, 0.05);
      play({ ...EASY, event: "junction" }, 0.05);
      expect(cues.size).toBe(afterSummit);
    });

    it("sends the cue to the space as well, for its echo", () => {
      const { fake, space, play } = setUp();
      play(EASY, 1);
      play({ ...EASY, event: "junction" }, 0.2);
      expect(fake.ofKind("oscillator").some((node) => node.reaches(space))).toBe(true);
    });

    it("dips the music under the cue and brings it back", () => {
      const { fake, music, play } = setUp();
      const duck = music.duck as unknown as FakeParam;
      play(EASY, 5);
      expect(duck.events).toHaveLength(0);
      play({ ...EASY, event: "summit" }, 0.1);
      const events = duck.events.filter((event) => event.kind === "target");
      expect(events).toHaveLength(2);
      expect(events[0]!.value).toBeLessThan(0.8);
      expect(events[0]!.value).toBeGreaterThan(0.3); // slightly, not a hole
      expect(events[1]!.value).toBe(1);
      expect(events[1]!.timeS).toBeGreaterThan(events[0]!.timeS + 2);
      expect(fake.currentTime).toBeLessThan(events[1]!.timeS);
    });
  });

  it("composes nothing while told to rest, plays cues all the same, and picks up afterwards", () => {
    const { fake, cueOut, music, notes } = setUp();
    const rest = (state: RideSoundState, seconds: number, compose: boolean): void => {
      for (let t = 0; t < seconds; t += 0.05) {
        fake.advance(0.05);
        music.update(state, 0.05, fake.currentTime, compose);
      }
    };
    rest(HARD, 60, false);
    expect(notes()).toHaveLength(0);
    rest({ ...HARD, event: "junction" }, 0.1, false);
    expect(notes().length).toBeGreaterThan(0);
    for (const note of notes()) expect(note.reaches(cueOut)).toBe(true);
    const cues = notes().length;
    rest(HARD, 10, true);
    expect(notes().length).toBeGreaterThan(cues + 4);
    for (const note of notes().slice(cues)) expect(note.startedAtS!).toBeGreaterThan(60);
  });

  it("plays the same notes from the same seed", () => {
    const record = (seed: number): string => {
      const { play, notes } = setUp(seed);
      play(HARD, 120, 0.1);
      return JSON.stringify(notes().map((note) => [note.startedAtS, note.params.frequency!.value]));
    };
    expect(record(2)).toBe(record(2));
    expect(record(2)).not.toBe(record(3));
  });
});
