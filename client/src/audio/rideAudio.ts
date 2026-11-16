// The sound of a ride, as the game sees it: one object to start, feed with the ride every frame,
// set the volume of, and stop. It builds the effects and the music into one graph:
//
//   effects ─ watchdog ─┬─ effects volume ─┐
//   cues ───────────────┘                  ├─ master ─ limiter ─ trim ─ soft clip ─ out
//   music ──────────────── music volume ───┤
//   the hall ──────────────────────────────┘
//
// A paused ride is not silent: the effects are told the bike stands still, and the place sounds on.
//
// The hall is one echo shared by everything that needs distance (the music, the birds, the cues).
// It is the costliest node in the graph by far, so there is only one; each side sends it a share
// that has already been through that side's volume.
//
// Nothing is built, and the browser's audio is not touched, until `start`: browsers refuse sound
// before the first click, and tests have no audio at all.

import { createEffects, type Effects } from "./effects";
import { glide, type Glide } from "./glide";
import { clamp01, standingStill, volumeToGain } from "./mappings";
import { createMusic, type Music } from "./music";
import { impulseResponse, softClipCurve } from "./noise";
import { createRandom } from "./random";
import type { AudioEnvironment, RideAudio, RideAudioOptions, RideSoundState, SoundSample, Volumes } from "./types";

/**
 * Where the sliders start. The rider is in a room with a fan and may be talking to others, so the
 * sound sits well below full scale. Measured at these settings: riding the flat at 30 km/h is about
 * -24 LUFS (music and effects equally loud), a hard climb -25, a 60 km/h descent -19, and the peaks
 * stay under the limiter's threshold, so it only works when the sliders are pushed up.
 */
export const DEFAULT_VOLUMES: Volumes = { master: 0.9, music: 0.6, effects: 0.7 };

/** The sliders are eased, so dragging one does not crackle. */
const VOLUME_TAU_S = 0.05;

// The watchdog. `update` is called from the game's frame loop, which the browser stops when the
// tab is hidden, while the audio plays on: the wind would be stuck at whatever it was. So the
// effects are always scheduled to fade out a moment from now, and each update pushes that moment
// back. If updates stop, the fade simply arrives. (The music needs no such thing: its notes end
// by themselves and no new ones are composed.)
/** How often the fade is pushed back. Not every frame: each push adds to the browser's schedule. */
const REARM_EVERY_S = 0.25;
/** How long after the last push the effects start to fade. A few dropped frames must not reach it. */
const FADE_AFTER_S = 0.8;
const WATCH_FADE_TAU_S = 0.25;
/** Coming back (and the very first fade-in) is quicker, but still no click. */
const WATCH_RETURN_TAU_S = 0.12;

/** `stop` fades everything out over this long before the sources end and the context is closed. */
const STOP_FADE_S = 0.5;
const STOP_TAU_S = 0.07;

// The limiter. It leaves the sound alone below the threshold, and above it lets through only a
// twentieth of the excess. The browser's compressor also turns everything up, by an amount the
// standard fixes from these same settings; the trim after it turns that back down, so the limiter
// changes nothing until it is needed. The sum only holds for a hard knee, hence knee 0.
const LIMIT_THRESHOLD_DB = -6;
const LIMIT_RATIO = 20;
const LIMIT_MAKE_UP_DB = -0.6 * LIMIT_THRESHOLD_DB * (1 - 1 / LIMIT_RATIO);

/**
 * How long the hall rings. Its cost grows in step with its length, and at this length it is
 * already close to half of what the whole sound costs; the music's own long fades and its
 * repeating echo carry the tail further than this.
 */
const HALL_S = 2;

// The record (`diagnose`): a look at the sound every quarter of a second, the last two minutes kept.
const SAMPLE_EVERY_MS = 250;
const SAMPLES_KEPT = 480;
/** Samples a meter looks at: a fiftieth of a second at 48 kHz. */
const METER_WINDOW = 1024;

/** The browser's own audio. Made on demand, so importing this file needs no window. */
const BROWSER: AudioEnvironment = {
  // "playback" lets the browser use larger blocks: fewer drop-outs while the picture works the
  // machine hard, at the price of a few hundredths of a second, which no sound here would show.
  createContext: () => new AudioContext({ latencyHint: "playback" }),
};

/** Everything that exists between `start` and `stop`. */
interface Session {
  readonly ctx: BaseAudioContext;
  readonly effects: Effects;
  readonly music: Music;
  readonly master: GainNode;
  readonly masterTo: Glide;
  readonly musicTo: Glide;
  readonly effectsTo: Glide;
  readonly musicHallTo: Glide;
  readonly effectsHallTo: Glide;
  readonly watch: AudioParam;
  /** The last node before the loudspeakers. */
  readonly exit: AudioNode;
  armedAtS: number;
  /** The audio clock at the last update that was acted on. */
  updatedAtS: number;
  released: boolean;
  /** The wall clock at the last update, and whether the ride was paused then: for the record. */
  fedAtMs: number;
  paused: boolean;
  /** Failures inside the sound, each once. */
  readonly errors: string[];
  readonly samples: SoundSample[];
  /** The record's timer, when one is kept. */
  sampling: ReturnType<typeof setInterval> | null;
}

/**
 * @param environment where the sound comes out; the browser's by default
 */
export function createRideAudio(environment: AudioEnvironment = BROWSER, options: RideAudioOptions = {}): RideAudio {
  const volumes: Volumes = { ...DEFAULT_VOLUMES };
  let session: Session | null = null;

  function build(): Session {
    const ctx = environment.createContext();
    const random = createRandom(options.seed ?? Date.now());
    const gain = (value: number): GainNode => {
      const node = ctx.createGain();
      node.gain.value = value;
      return node;
    };

    // The way out, built from the loudspeakers backwards.
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve(2049);
    clip.connect(ctx.destination);
    const trim = gain(Math.pow(10, -LIMIT_MAKE_UP_DB / 20));
    trim.connect(clip);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = LIMIT_THRESHOLD_DB;
    limiter.knee.value = 0;
    limiter.ratio.value = LIMIT_RATIO;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    limiter.connect(trim);
    const master = gain(0);
    master.connect(limiter);
    const effectsVolume = gain(0);
    effectsVolume.connect(master);
    const musicVolume = gain(0);
    musicVolume.connect(master);

    // The hall comes back after the volumes, so each side's share is turned up and down on its way in.
    const hall = ctx.createConvolver();
    const echo = impulseResponse(random.fork(), ctx.sampleRate, HALL_S);
    const echoSound = ctx.createBuffer(2, echo[0].length, ctx.sampleRate);
    echoSound.getChannelData(0).set(echo[0]);
    echoSound.getChannelData(1).set(echo[1]);
    // The echo is already scaled to add no loudness; the browser's own scaling would undo that.
    hall.normalize = false;
    hall.buffer = echoSound;
    hall.connect(master);
    const effectsHall = gain(0);
    effectsHall.connect(hall);
    const musicHall = gain(0);
    musicHall.connect(hall);

    // The effects pass the watchdog.
    const watchGain = gain(0);
    watchGain.connect(effectsVolume);

    const effects = createEffects(ctx, random.fork(), watchGain, effectsHall);
    // Cues are not part of the ride's noise: they go round the watchdog, at the effects' volume.
    const music = createMusic(ctx, random.fork(), { out: musicVolume, echo: musicHall, cueOut: effectsVolume, cueEcho: effectsHall }, options.ftpW ?? 200);

    const built: Session = {
      ctx,
      effects,
      music,
      master,
      masterTo: glide(master.gain, VOLUME_TAU_S, volumeToGain(volumes.master)),
      musicTo: glide(musicVolume.gain, VOLUME_TAU_S, volumeToGain(volumes.music)),
      effectsTo: glide(effectsVolume.gain, VOLUME_TAU_S, volumeToGain(volumes.effects)),
      musicHallTo: glide(musicHall.gain, VOLUME_TAU_S, volumeToGain(volumes.music)),
      effectsHallTo: glide(effectsHall.gain, VOLUME_TAU_S, volumeToGain(volumes.effects)),
      watch: watchGain.gain,
      exit: clip,
      armedAtS: 0,
      updatedAtS: ctx.currentTime,
      released: false,
      fedAtMs: Date.now(),
      paused: false,
      errors: [],
      samples: [],
      sampling: null,
    };
    arm(built, ctx.currentTime);
    if (options.diagnose && typeof ctx.createAnalyser === "function") {
      const meter = (from: AudioNode): (() => number) => {
        const tap = ctx.createAnalyser();
        tap.fftSize = METER_WINDOW;
        from.connect(tap);
        const heard = new Float32Array(METER_WINDOW);
        return () => {
          tap.getFloatTimeDomainData(heard);
          let sum = 0;
          for (const value of heard) sum += value * value;
          // Not a number means something upstream has broken: say so rather than call it silence.
          return Math.sqrt(sum / heard.length);
        };
      };
      const out = meter(clip);
      const effectsLevel = meter(effectsVolume);
      const musicLevel = meter(musicVolume);
      built.sampling = setInterval(() => {
        const atMs = Date.now();
        built.samples.push({
          atMs,
          state: ctx.state,
          clockS: ctx.currentTime,
          out: out(),
          effects: effectsLevel(),
          music: musicLevel(),
          sinceUpdateMs: atMs - built.fedAtMs,
          paused: built.paused,
        });
        if (built.samples.length > SAMPLES_KEPT) built.samples.splice(0, built.samples.length - SAMPLES_KEPT);
      }, SAMPLE_EVERY_MS);
    }
    return built;
  }

  /** A failure inside the sound is noted once and goes no further: the ride's picture comes after the sound in every frame. */
  function guarded(s: Session, work: () => void): void {
    try {
      work();
    } catch (error) {
      const said = String(error);
      if (!s.errors.includes(said) && s.errors.length < 8) {
        s.errors.push(said);
        console.warn("Sound:", error);
      }
    }
  }

  /** Lets the effects sound from now, and schedules their fade for if no update follows. */
  function arm(s: Session, nowS: number): void {
    s.armedAtS = nowS;
    s.watch.cancelScheduledValues(nowS);
    s.watch.setTargetAtTime(1, nowS, WATCH_RETURN_TAU_S);
    s.watch.setTargetAtTime(0, nowS + FADE_AFTER_S, WATCH_FADE_TAU_S);
  }

  /** Lets go of the loudspeakers and of the context. Safe to call twice. */
  function release(s: Session): void {
    if (s.released) return;
    s.released = true;
    if (s.sampling !== null) clearInterval(s.sampling);
    s.sampling = null;
    s.exit.disconnect();
    // A context that renders to a file has nothing to close.
    const close = (s.ctx as Partial<AudioContext>).close;
    if (typeof close === "function" && s.ctx.state !== "closed") void close.call(s.ctx).catch(() => {});
  }

  return {
    async start() {
      if (!session) {
        try {
          session = build();
        } catch (error) {
          // A machine without sound, or a browser that refuses another context: the ride goes on in silence.
          console.warn("Sound is not available:", error);
          return;
        }
      }
      const { ctx } = session;
      const resume = (ctx as Partial<AudioContext>).resume;
      if (ctx.state === "running" || typeof resume !== "function") return;
      try {
        await resume.call(ctx);
      } catch {
        // A context that renders to a file cannot be woken: it runs when the render is started.
      }
    },

    update(state: RideSoundState, dtS: number) {
      const s = session;
      if (!s) return;
      const nowS = s.ctx.currentTime;
      // While the browser has the audio asleep its clock stands still: anything scheduled now
      // would only pile up at the same instant. (The clock is the test, not the state alone: a
      // context that renders to a file reports "suspended" each time it stops to let the page
      // act, yet its clock has moved and the update must count.)
      if (s.ctx.state !== "running" && nowS === s.updatedAtS) return;
      s.updatedAtS = nowS;
      s.fedAtMs = Date.now();
      s.paused = state.paused;
      if (nowS - s.armedAtS >= REARM_EVERY_S) arm(s, nowS);
      // Paused, the bike is silent and the island is not.
      const heard = state.paused ? standingStill(state) : state;
      guarded(s, () => s.effects.update(heard, dtS, nowS));
      // Composing is most of what the music costs: not worth it for a rider who has turned it off.
      guarded(s, () => s.music.update(heard, dtS, nowS, volumes.music > 0));
    },

    report() {
      const s = session;
      if (!s) return null;
      const timing = s.ctx as Partial<AudioContext>;
      return {
        state: s.ctx.state,
        sampleRate: s.ctx.sampleRate,
        baseLatencyS: typeof timing.baseLatency === "number" ? timing.baseLatency : null,
        outputLatencyS: typeof timing.outputLatency === "number" ? timing.outputLatency : null,
        volumes: { ...volumes },
        errors: [...s.errors],
        samples: [...s.samples],
      };
    },

    setVolumes(next: Volumes) {
      volumes.master = clamp01(next.master);
      volumes.music = clamp01(next.music);
      volumes.effects = clamp01(next.effects);
      const s = session;
      if (!s) return;
      const nowS = s.ctx.currentTime;
      s.masterTo.to(volumeToGain(volumes.master), nowS);
      s.musicTo.to(volumeToGain(volumes.music), nowS);
      s.effectsTo.to(volumeToGain(volumes.effects), nowS);
      s.musicHallTo.to(volumeToGain(volumes.music), nowS);
      s.effectsHallTo.to(volumeToGain(volumes.effects), nowS);
    },

    stop() {
      const s = session;
      if (!s) return;
      session = null;
      const { ctx } = s;
      const nowS = ctx.currentTime;
      if (ctx.state !== "running") {
        // Asleep, a fade would never play: let go at once.
        s.effects.stop(nowS);
        release(s);
        return;
      }
      const endS = nowS + STOP_FADE_S;
      s.master.gain.cancelScheduledValues(nowS);
      s.master.gain.setTargetAtTime(0, nowS, STOP_TAU_S);
      s.effects.stop(endS);
      // A silent source that ends when the fade is over: its ending is the audio clock's own
      // signal, exact where a timer would be late or early.
      const timer = ctx.createConstantSource();
      timer.offset.value = 0;
      timer.connect(s.master);
      timer.onended = () => release(s);
      timer.start(nowS);
      timer.stop(endS);
      // If the browser puts the audio to sleep during the fade, that signal never comes.
      setTimeout(() => release(s), (STOP_FADE_S + 0.5) * 1000);
    },
  };
}
