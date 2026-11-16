import { describe, expect, it, vi } from "vitest";
import { volumeToGain } from "./mappings";
import { createRideAudio, DEFAULT_VOLUMES } from "./rideAudio";
import { asContext, FakeAudioContext, type FakeNode } from "./testing/fakeAudio";
import type { RideSoundState } from "./types";

const RIDING: RideSoundState = { speedMps: 8.3, cadenceRpm: 88, powerW: 180, gradePct: 0, paused: false, coast: 0.8, rain: 0, windMps: 2, night: 0 };

function setUp(seed = 1) {
  const fake = new FakeAudioContext();
  let made = 0;
  const audio = createRideAudio(
    {
      createContext: () => {
        made += 1;
        return asContext(fake);
      },
    },
    { seed, ftpW: 250 },
  );
  const ride = (state: RideSoundState, seconds: number, frameS = 1 / 30): void => {
    for (let t = 0; t < seconds; t += frameS) {
      fake.advance(frameS);
      audio.update(state, frameS);
    }
  };
  /** The chain of nodes the sound leaves through, from the last back to the master volume. */
  const exit = () => {
    const clip = fake.destination.inputs.find((node) => node.kind === "waveShaper")!;
    const trim = clip.inputs[0]!;
    const limiter = trim.inputs[0]!;
    const master = limiter.inputs[0]!;
    return { clip, trim, limiter, master };
  };
  /** A gain node by walking back from the master: the volume of the music or of the effects. */
  const volume = (which: "music" | "effects"): FakeNode => exit().master.inputs[which === "effects" ? 0 : 1]!;
  return { fake, audio, ride, exit, volume, contexts: () => made };
}

describe("createRideAudio", () => {
  it("touches nothing until started", () => {
    const { fake, audio, contexts } = setUp();
    audio.update(RIDING, 0.016);
    audio.setVolumes({ master: 1, music: 1, effects: 1 });
    audio.stop();
    expect(contexts()).toBe(0);
    expect(fake.nodes).toHaveLength(1);
    expect(fake.resumes).toBe(0);
  });

  it("builds the sound once on start and wakes the browser's audio", async () => {
    const { fake, audio, contexts } = setUp();
    await audio.start();
    expect(contexts()).toBe(1);
    expect(fake.state).toBe("running");
    const built = fake.nodes.length;
    expect(built).toBeGreaterThan(60);
    await audio.start();
    expect(contexts()).toBe(1);
    expect(fake.nodes.length).toBe(built);
  });

  it("wakes the audio again if the browser put it to sleep", async () => {
    const { fake, audio } = setUp();
    await audio.start();
    await fake.suspend();
    await audio.start();
    expect(fake.state).toBe("running");
    expect(fake.resumes).toBe(2);
  });

  it("works in a context that renders to a file, which cannot be woken or closed", async () => {
    const fake = new FakeAudioContext();
    const offline = Object.assign(Object.create(fake) as FakeAudioContext, { resume: undefined, close: undefined });
    const audio = createRideAudio({ createContext: () => asContext(offline) }, { seed: 1 });
    await expect(audio.start()).resolves.toBeUndefined();
    // Such a context counts as suspended whenever it stops to let the page act, but its clock has
    // moved on: the update must still take effect, or a render would be silent.
    const steered = (): number => fake.ofKind("biquad").reduce((sum, node) => sum + node.params.frequency!.events.length, 0);
    fake.advance(0.1);
    expect(() => audio.update(RIDING, 0.1)).not.toThrow();
    expect(steered()).toBeGreaterThan(3);
    expect(() => audio.stop()).not.toThrow();
  });

  it("ends in a limiter and a soft clip, so nothing can clip", async () => {
    const { fake, audio, exit } = setUp();
    await audio.start();
    expect(fake.destination.inputs).toHaveLength(1);
    const { clip, limiter } = exit();
    expect(limiter.kind).toBe("compressor");
    expect(limiter.params.ratio!.value).toBeGreaterThanOrEqual(10);
    const curve = clip.curve!;
    expect(Math.max(...curve)).toBeLessThan(0.98);
    expect(Math.min(...curve)).toBeGreaterThan(-0.98);
    // Everything that can be heard goes out through that chain.
    for (const node of fake.audible()) {
      if (node === clip) continue;
      expect(node.reaches(clip)).toBe(true);
    }
  });

  it("has sound on both sides: effects and music reach the output while riding", async () => {
    const { fake, audio, ride, volume } = setUp();
    await audio.start();
    ride(RIDING, 20);
    const sources = fake.nodes.filter((node) => node.kind === "bufferSource" || node.kind === "oscillator");
    expect(sources.filter((node) => node.reaches(volume("effects"))).length).toBeGreaterThan(5);
    expect(sources.filter((node) => node.reaches(volume("music"))).length).toBeGreaterThan(3);
  });

  it("starts at sensible volumes and follows the sliders smoothly", async () => {
    const { audio, exit, volume } = setUp();
    await audio.start();
    expect(exit().master.params.gain!.value).toBeCloseTo(volumeToGain(DEFAULT_VOLUMES.master));
    expect(volume("music").params.gain!.value).toBeCloseTo(volumeToGain(DEFAULT_VOLUMES.music));
    expect(volume("effects").params.gain!.value).toBeCloseTo(volumeToGain(DEFAULT_VOLUMES.effects));
    audio.setVolumes({ master: 0.5, music: 0, effects: 1 });
    expect(exit().master.params.gain!.heading).toBeCloseTo(0.25);
    expect(volume("music").params.gain!.heading).toBe(0);
    expect(volume("effects").params.gain!.heading).toBe(1);
    expect(exit().master.params.gain!.events.at(-1)!.kind).toBe("target");
  });

  it("turns each side's echo up and down with its slider", async () => {
    const { fake, audio } = setUp();
    audio.setVolumes({ master: 1, music: 0.5, effects: 0 });
    await audio.start();
    const [effectsShare, musicShare] = fake.ofKind("convolver")[0]!.inputs;
    expect(effectsShare!.params.gain!.value).toBe(0);
    expect(musicShare!.params.gain!.value).toBeCloseTo(0.25);
    audio.setVolumes({ master: 1, music: 0, effects: 1 });
    expect(effectsShare!.params.gain!.heading).toBe(1);
    expect(musicShare!.params.gain!.heading).toBe(0);
  });

  it("keeps volumes set before the start", async () => {
    const { audio, exit, volume } = setUp();
    audio.setVolumes({ master: 1, music: 0.5, effects: 0 });
    await audio.start();
    expect(exit().master.params.gain!.value).toBe(1);
    expect(volume("music").params.gain!.value).toBeCloseTo(0.25);
    expect(volume("effects").params.gain!.value).toBe(0);
  });

  it("keeps the sound of the place when the ride is paused: nothing is closed over the effects", async () => {
    // A rider who is not pedalling is paused, from the very first frame. The sea, the wind and
    // the birds are still there; a gate over all the effects left such a rider in silence.
    const { audio, ride, volume } = setUp();
    await audio.start();
    const watchdog = volume("effects").inputs.find((node) => node.kind === "gain" && node.params.gain!.events.some((event) => event.kind === "cancel"))!;
    ride({ ...RIDING, paused: true }, 6);
    // Either the voices reach the watchdog one by one, or whatever gathers them first is open.
    const gathered = watchdog.inputs.length === 1 ? watchdog.inputs[0]! : null;
    expect(gathered === null || gathered.kind !== "gain" || gathered.params.gain!.heading !== 0).toBe(true);
  });

  it("hears a paused ride as a bike standing still, whatever speed it was frozen at", async () => {
    const record = async (state: RideSoundState): Promise<string> => {
      const { fake, audio, ride } = setUp(5);
      await audio.start();
      ride(state, 20);
      return JSON.stringify(fake.nodes.map((node) => [node.kind, node.startedAtS, Object.values(node.params).map((param) => [param.value, param.events])]));
    };
    const frozenAtSpeed = await record({ ...RIDING, paused: true });
    const standing = await record({ ...RIDING, speedMps: 0, cadenceRpm: 0, powerW: 0, paused: true });
    expect(frozenAtSpeed).toBe(standing);
    // And that is not what riding sounds like.
    expect(frozenAtSpeed).not.toBe(await record(RIDING));
  });

  it("lets the effects fade by themselves if the updates stop coming (a hidden tab)", async () => {
    const { fake, audio, ride, volume } = setUp();
    await audio.start();
    ride(RIDING, 2);
    const watch = volume("effects").inputs.find((node) => node.kind === "gain" && node.params.gain!.events.some((event) => event.kind === "cancel"))!;
    const events = watch.params.gain!.events;
    // The last thing scheduled is always a fade to silence a moment from now...
    const fade = events.at(-1)!;
    expect(fade).toMatchObject({ kind: "target", value: 0 });
    expect(fade.timeS).toBeGreaterThan(fake.currentTime + 0.3);
    expect(fade.timeS).toBeLessThan(fake.currentTime + 1.5);
    // ...which each update pushes back before it arrives, without flooding the schedule.
    const before = events.length;
    ride(RIDING, 10);
    expect(events.length - before).toBeLessThan(10 * 6 * 3);
    expect(events.at(-2)).toMatchObject({ kind: "target", value: 1 });
    expect(events.at(-3)!.kind).toBe("cancel");
  });

  it("fades out, stops everything and closes when stopped", async () => {
    const { fake, audio, ride, exit } = setUp();
    await audio.start();
    ride(RIDING, 5);
    const { master, clip } = exit();
    audio.stop();
    expect(master.params.gain!.heading).toBe(0);
    expect(fake.state).toBe("running"); // still fading
    for (const source of fake.ofKind("bufferSource")) expect(source.stoppedAtS).toBeGreaterThan(fake.currentTime);
    const nodes = fake.nodes.length;
    audio.update(RIDING, 0.016);
    expect(fake.nodes.length).toBe(nodes);
    fake.advance(1);
    expect(fake.state).toBe("closed");
    expect(clip.reaches(fake.destination)).toBe(false);
  });

  it("closes at once when stopped while the browser has the audio asleep", async () => {
    const { fake, audio } = setUp();
    await audio.start();
    await fake.suspend();
    audio.stop();
    expect(fake.state).toBe("closed");
  });

  it("starts afresh after a stop", async () => {
    const fakes: FakeAudioContext[] = [];
    const audio = createRideAudio({
      createContext: () => {
        fakes.push(new FakeAudioContext());
        return asContext(fakes.at(-1)!);
      },
    });
    await audio.start();
    audio.stop();
    await audio.start();
    expect(fakes).toHaveLength(2);
    expect(fakes[1]!.state).toBe("running");
    expect(fakes[1]!.nodes.length).toBeGreaterThan(60);
  });

  it("lets the birds echo on when paused", async () => {
    const { fake, audio, ride } = setUp();
    await audio.start();
    // One echo serves everything. Its first input is the effects' share.
    expect(fake.ofKind("convolver")).toHaveLength(1);
    const send = fake.ofKind("convolver")[0]!.inputs[0]!;
    ride(RIDING, 2);
    const riding = send.params.gain!.heading;
    expect(riding).toBeGreaterThan(0);
    ride({ ...RIDING, paused: true }, 2);
    expect(send.params.gain!.heading).toBe(riding);
    // Either the voices reach that share one by one, or whatever gathers them first is open.
    const gathered = send.inputs.length === 1 ? send.inputs[0]! : null;
    expect(gathered === null || gathered.kind !== "gain" || gathered.params.gain!.heading !== 0).toBe(true);
  });

  it("composes no music while the music is turned off, to spare the processor, but still plays the cues", async () => {
    const { fake, audio, ride, volume } = setUp();
    audio.setVolumes({ master: 1, music: 0, effects: 1 });
    await audio.start();
    ride(RIDING, 30);
    const notes = () => fake.ofKind("oscillator").filter((node) => node.reaches(volume("music")));
    expect(notes()).toHaveLength(0);
    const before = fake.ofKind("oscillator").length;
    ride({ ...RIDING, event: "lap" }, 0.1);
    const cue = fake.ofKind("oscillator").slice(before);
    expect(cue.length).toBeGreaterThan(0);
    for (const node of cue) expect(node.reaches(volume("effects"))).toBe(true);
    // Turned up again, the music comes back.
    audio.setVolumes({ master: 1, music: 0.6, effects: 1 });
    ride(RIDING, 5);
    expect(notes().length).toBeGreaterThan(3);
  });

  it("schedules nothing while the browser has the audio asleep: the clock stands still, so changes would only pile up", async () => {
    const { fake, audio } = setUp();
    await audio.start();
    await fake.suspend();
    const scheduled = (): number => fake.nodes.reduce((sum, node) => sum + Object.values(node.params).reduce((n, param) => n + param.events.length, 0), 0);
    const before = scheduled();
    const nodes = fake.nodes.length;
    for (let i = 0; i < 600; i++) audio.update({ ...RIDING, speedMps: 5 + (i % 7) }, 1 / 60);
    expect(scheduled()).toBe(before);
    expect(fake.nodes.length).toBe(nodes);
  });

  it("stays silent, without failing, where there is no audio at all", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const audio = createRideAudio({
      createContext: () => {
        throw new Error("no audio here");
      },
    });
    await expect(audio.start()).resolves.toBeUndefined();
    expect(() => audio.update(RIDING, 0.016)).not.toThrow();
    expect(() => audio.setVolumes({ master: 1, music: 1, effects: 1 })).not.toThrow();
    expect(() => audio.stop()).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("sets the limiter's trim to undo the loudness the browser's compressor adds", async () => {
    const { audio, exit } = setUp();
    await audio.start();
    const { limiter, trim } = exit();
    const thresholdDb = limiter.params.threshold!.value;
    const ratio = limiter.params.ratio!.value;
    expect(limiter.params.knee!.value).toBe(0);
    // The standard says the compressor makes up 60% of what it would take off a full-scale signal.
    const makeUpDb = -0.6 * thresholdDb * (1 - 1 / ratio);
    expect(20 * Math.log10(trim.params.gain!.value)).toBeCloseTo(-makeUpDb, 3);
  });

  it("gives the same sound from the same seed", async () => {
    const record = async (seed: number): Promise<string> => {
      const { fake, audio, ride } = setUp(seed);
      await audio.start();
      ride({ ...RIDING, powerW: 300, gradePct: 6 }, 60);
      return JSON.stringify(fake.nodes.map((node) => [node.kind, node.startedAtS, Object.values(node.params).map((param) => [param.value, param.events])]));
    };
    expect(await record(7)).toBe(await record(7));
    expect(await record(7)).not.toBe(await record(8));
  });

  describe("telling what it is doing", () => {
    /** As `setUp`, with the record switched on and a clock the test can turn. */
    function recorded() {
      vi.useFakeTimers();
      const fake = new FakeAudioContext();
      const audio = createRideAudio({ createContext: () => asContext(fake) }, { seed: 1, ftpW: 250, diagnose: true });
      const ride = (state: RideSoundState, seconds: number, frameS = 1 / 30): void => {
        for (let t = 0; t < seconds; t += frameS) {
          fake.advance(frameS);
          vi.advanceTimersByTime(frameS * 1000);
          audio.update(state, frameS);
        }
      };
      return { fake, audio, ride };
    }

    it("has nothing to tell before it starts, or when not asked to keep a record", async () => {
      const { audio, fake, ride } = setUp();
      expect(audio.report()).toBeNull();
      await audio.start();
      ride(RIDING, 2);
      expect(audio.report()?.samples).toEqual([]);
      expect(fake.ofKind("analyser")).toHaveLength(0);
    });

    it("keeps a record, four times a second, of whether the sound is running and how loud it is", async () => {
      try {
        const { audio, ride } = recorded();
        await audio.start();
        ride(RIDING, 3);
        const report = audio.report();
        expect(report).toMatchObject({ sampleRate: 8000, state: "running", volumes: DEFAULT_VOLUMES, errors: [] });
        const samples = report?.samples ?? [];
        expect(samples.length).toBeGreaterThanOrEqual(11);
        expect(samples.length).toBeLessThanOrEqual(13);
        for (const sample of samples) expect(sample).toMatchObject({ state: "running", paused: false, out: expect.any(Number), effects: expect.any(Number), music: expect.any(Number) });
        const [first, last] = [samples[0], samples.at(-1)];
        expect((last?.clockS ?? 0) - (first?.clockS ?? 0)).toBeGreaterThan(2.4);
        expect((last?.atMs ?? 0) - (first?.atMs ?? 0)).toBeGreaterThan(2400);
        // The ride was fed every frame, so no sample is long after an update.
        expect(Math.max(...samples.map((sample) => sample.sinceUpdateMs))).toBeLessThan(100);
      } finally {
        vi.useRealTimers();
      }
    });

    it("shows when the ride stopped feeding it", async () => {
      try {
        const { audio, ride, fake } = recorded();
        await audio.start();
        ride(RIDING, 1);
        // The frames stop; the clocks go on.
        fake.advance(2);
        vi.advanceTimersByTime(2000);
        expect(audio.report()?.samples.at(-1)?.sinceUpdateMs).toBeGreaterThan(1700);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps only the last two minutes", async () => {
      try {
        const { audio, ride } = recorded();
        await audio.start();
        ride(RIDING, 150, 1 / 4);
        expect(audio.report()?.samples).toHaveLength(480);
      } finally {
        vi.useRealTimers();
      }
    });

    it("stops recording when the sound is stopped", async () => {
      try {
        const { audio, ride, fake } = recorded();
        await audio.start();
        ride(RIDING, 1);
        audio.stop();
        fake.advance(5);
        vi.advanceTimersByTime(5000);
        expect(audio.report()).toBeNull();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("keeps a failure inside the sound away from the ride, and says what it was", async () => {
    const { audio, fake, ride } = setUp();
    await audio.start();
    ride(RIDING, 1);
    // From here on nothing new can be made: the next note or bird call fails.
    const broken = (): never => {
      throw new Error("no more nodes");
    };
    fake.createOscillator = broken;
    fake.createBufferSource = broken;
    fake.createGain = broken;
    expect(() => ride({ ...RIDING, powerW: 320, gradePct: 7 }, 90)).not.toThrow();
    expect(audio.report()?.errors).toEqual(["Error: no more nodes"]);
  });

  it("does not need a window to be imported or created", () => {
    // happy-dom has no AudioContext: creating the engine with the browser's environment must not look for one yet.
    expect(() => createRideAudio()).not.toThrow();
  });
});
