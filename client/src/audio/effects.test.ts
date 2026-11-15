import { describe, expect, it } from "vitest";
import { createEffects, type EffectName } from "./effects";
import { createRandom } from "./random";
import { asContext, FakeAudioContext, type FakeNode, type FakeParam } from "./testing/fakeAudio";
import type { RideSoundState } from "./types";

const RIDING: RideSoundState = { speedMps: 8.3, cadenceRpm: 88, powerW: 180, gradePct: 0, paused: false, coast: 0.8, rain: 0, windMps: 2, night: 0 };

function setUp(seed = 1) {
  const fake = new FakeAudioContext();
  const out = fake.createGain();
  out.connect(fake.destination);
  const space = fake.createGain();
  space.connect(fake.destination);
  const effects = createEffects(asContext(fake), createRandom(seed), out as unknown as AudioNode, space as unknown as AudioNode);
  /** Rides for a while in this state, a frame at a time. */
  const ride = (state: RideSoundState, seconds: number, frameS = 1 / 30): void => {
    for (let t = 0; t < seconds; t += frameS) {
      fake.advance(frameS);
      effects.update(state, frameS, fake.currentTime);
    }
  };
  const level = (name: EffectName): number => (effects.levels[name] as unknown as FakeParam).heading;
  return { fake, out, effects, ride, level };
}

describe("createEffects", () => {
  it("runs every source from the start, the noise in loops", () => {
    const { fake } = setUp();
    const sources = [...fake.ofKind("bufferSource"), ...fake.ofKind("oscillator")];
    expect(sources.length).toBeGreaterThan(10);
    for (const source of sources) expect(source.startedAtS).not.toBeNull();
    for (const source of fake.ofKind("bufferSource")) {
      expect(source.loop).toBe(true);
      expect(source.buffer).not.toBeNull();
    }
  });

  it("is silent until the first update, so nothing blares before the ride is known", () => {
    const { effects } = setUp();
    for (const param of Object.values(effects.levels)) expect((param as unknown as FakeParam).value).toBe(0);
  });

  it("makes no new nodes while riding, whatever happens", () => {
    const { fake, ride } = setUp();
    const before = fake.nodes.length;
    ride(RIDING, 30);
    ride({ ...RIDING, cadenceRpm: 0, speedMps: 16, rain: 1, night: 1, coast: 0 }, 30);
    ride({ ...RIDING, night: 0, rain: 0, coast: 1 }, 60);
    expect(fake.nodes.length).toBe(before);
  });

  it("glides to every new value instead of jumping", () => {
    const { fake, ride } = setUp();
    ride(RIDING, 5);
    ride({ ...RIDING, speedMps: 15, cadenceRpm: 0 }, 5);
    for (const node of fake.nodes) {
      // Bird song is written as notes, with ramps of its own; everything else only ever glides.
      if (node.kind === "oscillator" && node.type === "sine") continue;
      for (const param of Object.values(node.params)) {
        for (const event of param.events) {
          if (param.name === "panner.pan") continue;
          if (node.inputs.some((input) => input.kind === "oscillator" && input.type === "sine") && node.kind === "gain" && event.kind !== "target") continue;
          expect(event.kind).toBe("target");
          expect(event.tauS).toBeGreaterThan(0.01);
        }
      }
    }
  });

  it("moves its filters once per block, not per sample: a filter re-tuned for every sample costs several times more", () => {
    const { fake, ride } = setUp();
    ride(RIDING, 5);
    ride({ ...RIDING, speedMps: 15, cadenceRpm: 0, coast: 1, altitude: 1, windMps: 9 }, 5);
    const moved = fake.ofKind("biquad").filter((node) => node.params.frequency!.events.length > 0);
    expect(moved.length).toBeGreaterThan(5);
    for (const node of moved) expect(node.params.frequency!.automationRate).toBe("k-rate");
  });

  it("raises air and tyres with speed", () => {
    const { ride, level } = setUp();
    ride({ ...RIDING, speedMps: 0, cadenceRpm: 0, powerW: 0, windMps: 0 }, 3);
    expect(level("wind")).toBe(0);
    expect(level("tyres")).toBe(0);
    ride({ ...RIDING, speedMps: 5 }, 3);
    const slowTyres = level("tyres");
    expect(slowTyres).toBeGreaterThan(0);
    ride({ ...RIDING, speedMps: 16 }, 30);
    expect(level("tyres")).toBeGreaterThan(slowTyres * 2);
    expect(level("wind")).toBeGreaterThan(0);
  });

  it("gusts: the air's loudness keeps moving at a steady speed", () => {
    const { ride, level } = setUp();
    const seen: number[] = [];
    for (let i = 0; i < 60; i++) {
      ride({ ...RIDING, windMps: 8 }, 1);
      seen.push(level("wind"));
    }
    expect(Math.max(...seen) / Math.min(...seen)).toBeGreaterThan(1.3);
  });

  it("sounds the chain when pedalling and the freewheel when coasting", () => {
    const { ride, level } = setUp();
    ride(RIDING, 3);
    expect(level("chain")).toBeGreaterThan(0);
    expect(level("freewheel")).toBeLessThan(1e-3);
    ride({ ...RIDING, cadenceRpm: 0, powerW: 0 }, 3);
    expect(level("chain")).toBe(0);
    expect(level("freewheel")).toBeGreaterThan(0);
    ride({ ...RIDING, cadenceRpm: null, powerW: 0 }, 3);
    expect(level("freewheel")).toBeGreaterThan(0);
    // No freewheel from a bike standing still.
    ride({ ...RIDING, speedMps: 0, cadenceRpm: null, powerW: null }, 3);
    expect(level("freewheel")).toBe(0);
  });

  it("ticks the freewheel faster as the wheel turns faster", () => {
    const { fake, ride } = setUp();
    const tick = fake.ofKind("oscillator").find((node) => node.type === "sawtooth" && node.outputs.some((to) => (to as FakeNode).type === "highpass"))!;
    ride({ ...RIDING, cadenceRpm: 0, speedMps: 4 }, 3);
    const slow = tick.params.frequency!.heading;
    ride({ ...RIDING, cadenceRpm: 0, speedMps: 12 }, 3);
    expect(tick.params.frequency!.heading).toBeCloseTo(slow * 3, 0);
  });

  it("puts the sea by the coast, birds in the day, insects in the night, rain in the rain", () => {
    const { ride, level } = setUp();
    ride({ ...RIDING, coast: 1, night: 0, rain: 0 }, 10);
    expect(level("sea")).toBeGreaterThan(0);
    expect(level("birds")).toBeGreaterThan(0);
    expect(level("insects")).toBe(0);
    expect(level("rainHiss")).toBe(0);
    expect(level("rainDrops")).toBe(0);
    expect(level("spray")).toBe(0);
    ride({ ...RIDING, coast: 0, night: 1, rain: 0.8 }, 20);
    expect(level("sea")).toBeLessThan(1e-4);
    expect(level("birds")).toBeLessThan(1e-4);
    expect(level("insects")).toBeGreaterThan(0);
    expect(level("rainHiss")).toBeGreaterThan(0);
    expect(level("rainDrops")).toBeGreaterThan(0);
    expect(level("spray")).toBeGreaterThan(0);
  });

  it("blows over the high ground, by altitude when given and by distance inland when not", () => {
    const { ride, level } = setUp();
    ride({ ...RIDING, coast: 1 }, 10);
    expect(level("highland")).toBe(0);
    ride({ ...RIDING, coast: 0 }, 10);
    expect(level("highland")).toBeGreaterThan(0);
    ride({ ...RIDING, coast: 0, altitude: 0 }, 10);
    expect(level("highland")).toBeLessThan(1e-4);
    ride({ ...RIDING, coast: 1, altitude: 1 }, 10);
    expect(level("highland")).toBeGreaterThan(0);
  });

  it("takes sounds that are not needed out of the graph, so they cost nothing", () => {
    const { fake, out, ride } = setUp();
    const heard = (): number => fake.nodes.filter((node) => (node.kind === "bufferSource" || node.kind === "oscillator") && node.reaches(out)).length;
    ride({ ...RIDING, coast: 0, night: 0, rain: 0, altitude: 0 }, 10);
    const dryDay = heard();
    ride({ ...RIDING, coast: 1, night: 1, rain: 1, altitude: 1 }, 10);
    const wetNightByTheSea = heard();
    expect(wetNightByTheSea).toBeGreaterThan(dryDay + 6);
    // And they leave again once they have faded out.
    ride({ ...RIDING, coast: 0, night: 0, rain: 0, altitude: 0 }, 20);
    expect(heard()).toBe(dryDay);
  });

  it("runs only the half of the drivetrain that can be heard: the chain while pedalling, the freewheel while coasting", () => {
    const { fake, out, ride } = setUp();
    const saws = (): number => fake.ofKind("oscillator").filter((node) => node.type === "sawtooth" && node.reaches(out)).length;
    const tick = fake.ofKind("oscillator").find((node) => node.type === "sawtooth" && node.outputs.some((to) => (to as FakeNode).type === "highpass"))!;
    ride(RIDING, 8);
    expect(tick.reaches(out)).toBe(false);
    expect(saws()).toBe(1);
    ride({ ...RIDING, cadenceRpm: 0, powerW: 0 }, 8);
    expect(tick.reaches(out)).toBe(true);
    expect(saws()).toBe(1);
    // Standing still, neither.
    ride({ ...RIDING, speedMps: 0, cadenceRpm: 0, powerW: 0 }, 8);
    expect(saws()).toBe(0);
  });

  it("sings now and then by day, and not at all at night", () => {
    const day = setUp();
    const songs = (fake: FakeAudioContext): number =>
      fake.ofKind("oscillator").filter((node) => node.type === "sine").reduce((sum, node) => sum + node.params.frequency!.events.filter((event) => event.kind === "exponential").length, 0);
    day.ride({ ...RIDING, night: 0 }, 180);
    expect(songs(day.fake)).toBeGreaterThan(20);
    // Every note is written for a time still to come.
    const night = setUp();
    night.ride({ ...RIDING, night: 1 }, 180);
    expect(songs(night.fake)).toBe(0);
  });

  it("survives readings that make no sense", () => {
    const { ride, effects } = setUp();
    const nonsense = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -50, 1e9];
    for (const bad of nonsense) {
      expect(() => ride({ speedMps: bad, cadenceRpm: bad, powerW: bad, gradePct: bad, paused: false, coast: bad, rain: bad, windMps: bad, night: bad, altitude: bad }, 0.5)).not.toThrow();
    }
    expect(() => effects.update(RIDING, Number.NaN, 100)).not.toThrow();
    ride(RIDING, 10);
    for (const param of Object.values(effects.levels)) expect(Number.isFinite((param as unknown as FakeParam).heading)).toBe(true);
  });

  it("is the same again from the same seed", () => {
    const record = (seed: number): string => {
      const { fake, ride } = setUp(seed);
      ride(RIDING, 40);
      return JSON.stringify(fake.nodes.map((node) => Object.values(node.params).map((param) => param.events)));
    };
    expect(record(5)).toBe(record(5));
    expect(record(5)).not.toBe(record(6));
  });

  it("stops every source when told to", () => {
    const { fake, effects } = setUp();
    effects.stop(12);
    for (const source of [...fake.ofKind("bufferSource"), ...fake.ofKind("oscillator")]) expect(source.stoppedAtS).toBe(12);
  });
});
