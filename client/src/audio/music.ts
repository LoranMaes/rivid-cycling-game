// The music's instrument: turns the notes the score composes into sound, and plays the cues.
//
// Each note is a pair of oscillators and a loudness envelope, made when the note is composed and
// let go when it has died away. A slow piece like this starts a note every second or two, so that
// is cheap; and it means any number of notes can overlap, which the long, dissolving chords need.
// What the notes pass through (filters, a repeating echo) is built once. The hall the music sounds
// in is not made here: it is by far the costliest part of the sound, so the engine keeps one and
// the music sends it a share of each voice.

import { glide } from "./glide";
import { cueNotes, midiToHz, type RideEvent } from "./harmony";
import { approach, clamp01, lerp, musicIntensity, padCutoffHz } from "./mappings";
import { createWander } from "./modulators";
import type { Random } from "./random";
import { createScore, RELEASE_S, STEP_S, VOICE, type Voice } from "./score";
import type { RideSoundState } from "./types";

/** Where the music's sound goes. */
export interface MusicRoutes {
  /** The music itself. */
  readonly out: AudioNode;
  /** The share of the music that should ring in the hall. */
  readonly echo: AudioNode;
  /** Cues: beside the music, so that it can dip under them. */
  readonly cueOut: AudioNode;
  /** The share of a cue that should ring in the hall. */
  readonly cueEcho: AudioNode;
}

export interface Music {
  /**
   * Follows the ride, composes what comes into reach, and plays a cue when an event appears.
   * @param nowS the audio clock
   * @param compose false while the music cannot be heard (its volume is off): no notes are made,
   *   so the music and the hall it rings in cost next to nothing, but cues still play. Composing
   *   picks up afresh afterwards.
   */
  update(state: RideSoundState, dtS: number, nowS: number, compose?: boolean): void;
  /** How full the music is now, 0 calm to 1. */
  readonly intensity: number;
  /** The gain that dips the music under a cue, and the pad's filter: for tests and a developer's readout. */
  readonly duck: AudioParam;
  readonly padTone: AudioParam;
}

/** The mix of the voices, set by measuring renders: the pad is the bed, the melody sits just above it. */
const MIX = {
  pad: 0.17,
  bass: 0.1,
  bell: 0.2,
  pulse: 0.13,
  cue: 0.16,
  /** How much of what the voices send to the hall arrives there. */
  reverb: 0.5,
  out: 1,
} as const;

/** The music is composed this far ahead of the clock: more than any stalled frame, less than anyone could notice. */
const AHEAD_S = 0.5;
/** The intensity takes this long to follow the ride up, and longer to settle again: music should not twitch. */
const RISE_TAU_S = 9;
const FALL_TAU_S = 22;
/** Under a cue the music drops to this share of its loudness (about 5 dB): enough to make room, not a hole. */
const DUCK_TO = 0.55;
/** Cues closer together than this are one moment to the rider: the second is left out. */
const CUE_GAP_S = 0.5;
/** Where notes can sit between the ears. A handful of fixed places costs far less than a panner per note. */
const PAN_PLACES = [-0.6, -0.2, 0.2, 0.6] as const;

export function createMusic(ctx: BaseAudioContext, random: Random, routes: MusicRoutes, ftpW: number): Music {
  const score = createScore(random.fork());
  // The instrument's own small choices (how far two oscillators are out of tune, how slowly a note
  // swells) have their own stream, so they never change what the score composes.
  const touch = random.fork();

  const gain = (value: number): GainNode => {
    const node = ctx.createGain();
    node.gain.value = value;
    return node;
  };
  const lowpass = (hz: number, q: number): BiquadFilterNode => {
    const node = ctx.createBiquadFilter();
    node.type = "lowpass";
    // Worked out once per block of samples instead of for every sample: a filter that is always
    // gliding otherwise costs several times as much, and a block is far too short to hear as a step.
    node.frequency.automationRate = "k-rate";
    node.frequency.value = hz;
    node.Q.value = q;
    return node;
  };
  const places = (to: AudioNode, pans: readonly number[]): StereoPannerNode[] =>
    pans.map((pan) => {
      const node = ctx.createStereoPanner();
      node.pan.value = pan;
      node.connect(to);
      return node;
    });
  const wave = (harmonics: readonly number[]): PeriodicWave => {
    const real = new Float32Array(harmonics.length + 1);
    const imag = new Float32Array(harmonics.length + 1);
    harmonics.forEach((size, i) => (imag[i + 1] = size));
    return ctx.createPeriodicWave(real, imag);
  };

  // ---- What the notes pass through ----
  const sum = gain(1);
  const duck = gain(1);
  const level = gain(MIX.out);
  sum.connect(duck).connect(level).connect(routes.out);

  // The hall, for depth: each voice sends a share of itself. The share follows the music's
  // loudness and dips under a cue exactly as the music itself does.
  const hall = gain(1);
  const hallDuck = gain(1);
  const hallLevel = gain(MIX.reverb);
  hall.connect(hallDuck).connect(hallLevel).connect(routes.echo);

  // The pad: a warm wave, with every other harmonic softened so it is rounder than a string.
  const padWave = wave(Array.from({ length: 12 }, (_, i) => (i % 2 === 1 ? 0.55 : 1) / Math.pow(i + 1, 1.6)));
  const padTone = lowpass(600, 0.5);
  const padGain = gain(MIX.pad);
  const padPlaces = places(padTone, PAN_PLACES);
  padTone.connect(padGain).connect(sum);
  padGain.connect(gain(0.3)).connect(hall);

  // The bass: nearly a pure tone, with just enough above it to be heard on small speakers.
  const bassWave = wave([1, 0.4, 0.15, 0.05]);
  const bassGain = gain(MIX.bass);
  bassGain.connect(sum);

  // The bell, with an echo three steps behind it that fades as it repeats.
  const bellGain = gain(MIX.bell);
  const bellPlaces = places(bellGain, PAN_PLACES);
  bellGain.connect(sum);
  bellGain.connect(gain(0.6)).connect(hall);
  const delay = ctx.createDelay(2);
  delay.delayTime.value = 3 * STEP_S;
  const delayTone = lowpass(1800, 0.5);
  bellGain.connect(gain(0.35)).connect(delay).connect(delayTone);
  delayTone.connect(gain(0.38)).connect(delay);
  delayTone.connect(sum);
  delayTone.connect(gain(0.5)).connect(hall);

  // The pulse: soft plucks, kept dull until the effort opens them up.
  const pulseTone = lowpass(900, 0.7);
  const pulseGain = gain(MIX.pulse);
  const pulsePlaces = places(pulseTone, [-0.35, 0.35]);
  pulseTone.connect(pulseGain).connect(sum);
  pulseGain.connect(gain(0.45)).connect(hall);
  pulseGain.connect(gain(0.2)).connect(delay);

  // Cues are not part of the music: they go out beside it, so the music can dip under them.
  const cueBus = gain(MIX.cue);
  cueBus.connect(routes.cueOut);
  cueBus.connect(gain(0.5)).connect(routes.cueEcho);

  const padToneTo = glide(padTone.frequency, 0.5, 600);
  const pulseToneTo = glide(pulseTone.frequency, 0.5, 900);
  const levelTo = glide(level.gain, 0.5, MIX.out);
  const hallTo = glide(hallLevel.gain, 0.5, MIX.reverb);
  const drift = createWander(random.fork());

  /** The loudness of one struck note: a quick, clickless start, then dying away to nothing over `ringS`. */
  const strike = (envelope: AudioParam, atS: number, peak: number, attackS: number, ringS: number): void => {
    envelope.setValueAtTime(0, atS);
    envelope.linearRampToValueAtTime(peak, atS + attackS);
    envelope.exponentialRampToValueAtTime(peak * 0.001, atS + ringS);
    envelope.linearRampToValueAtTime(0, atS + ringS + 0.05);
  };
  /** One oscillator through its own envelope, taken out of the graph when it has finished. */
  const voice = (to: AudioNode, atS: number, endS: number): { osc: OscillatorNode; envelope: GainNode } => {
    const osc = ctx.createOscillator();
    const envelope = gain(0);
    osc.connect(envelope).connect(to);
    osc.start(atS);
    osc.stop(endS);
    osc.onended = () => envelope.disconnect();
    return { osc, envelope };
  };
  const place = (pan: number): number => Math.min(Math.max(Math.round((pan + 0.6) / 0.4), 0), PAN_PLACES.length - 1);

  /** Plays one note of the score. */
  const play = (which: Voice, atS: number, lastsS: number, midi: number, strength: number, pan: number): void => {
    const hz = midiToHz(midi);
    if (which === VOICE.pad || which === VOICE.bass) {
      const pad = which === VOICE.pad;
      const releaseS = RELEASE_S[which];
      const attackS = pad ? touch.range(3, 4.5) : 2.5;
      const offS = atS + lastsS;
      const { osc, envelope } = voice(pad ? padPlaces[place(pan)]! : bassGain, atS, offS + releaseS + 0.1);
      osc.setPeriodicWave(pad ? padWave : bassWave);
      osc.frequency.value = hz;
      if (pad) {
        // A second oscillator a few cents away: the two beat slowly against each other, which is
        // what makes a held chord sound alive instead of like a test tone.
        const cents = touch.range(4, 8);
        osc.detune.value = -cents;
        const twin = ctx.createOscillator();
        twin.setPeriodicWave(padWave);
        twin.frequency.value = hz;
        twin.detune.value = cents;
        twin.connect(envelope);
        twin.start(atS);
        twin.stop(offS + releaseS + 0.1);
      }
      const peak = strength * (pad ? 0.5 : 1);
      const e = envelope.gain;
      e.setValueAtTime(0, atS);
      e.linearRampToValueAtTime(peak, atS + attackS);
      e.setValueAtTime(peak, offS);
      // Let go in two stages: evenly at first, so it crosses with the next chord swelling in
      // without a dip, then dying away to nothing.
      e.linearRampToValueAtTime(peak * 0.3, offS + releaseS * 0.45);
      e.exponentialRampToValueAtTime(peak * 0.001, offS + releaseS);
      e.linearRampToValueAtTime(0, offS + releaseS + 0.05);
      return;
    }
    if (which === VOICE.bell) {
      // A pure tone, with a second an octave above that dies sooner: struck glass, not a beep.
      const body = voice(bellPlaces[place(pan)]!, atS, atS + lastsS + 0.1);
      body.osc.frequency.value = hz;
      strike(body.envelope.gain, atS, strength, 0.012, lastsS);
      const shine = voice(bellPlaces[place(pan)]!, atS, atS + lastsS * 0.4 + 0.1);
      shine.osc.frequency.value = hz * 2;
      shine.osc.detune.value = touch.range(-4, 4);
      strike(shine.envelope.gain, atS, strength * 0.22, 0.008, lastsS * 0.4);
      return;
    }
    const pluck = voice(pulsePlaces[pan < 0 ? 0 : 1]!, atS, atS + lastsS + 0.1);
    pluck.osc.type = "triangle";
    pluck.osc.frequency.value = hz;
    strike(pluck.envelope.gain, atS, strength, 0.015, lastsS);
  };

  const dips = [duck.gain, hallDuck.gain] as const;
  let cueAtS = 0;
  let cueEndS = 0;
  /** Plays one note of a cue: three harmonics, the upper ones dying first, like a struck bar. */
  const playCue = (atS: number, lastsS: number, midi: number, strength: number): void => {
    const hz = midiToHz(midi);
    const from = cueAtS + atS;
    for (let harmonic = 1; harmonic <= 3; harmonic++) {
      const ringS = lastsS * (harmonic === 1 ? 1 : harmonic === 2 ? 0.55 : 0.3);
      const part = voice(cueBus, from, from + ringS + 0.1);
      part.osc.frequency.value = hz * harmonic;
      strike(part.envelope.gain, from, strength * (harmonic === 1 ? 1 : harmonic === 2 ? 0.35 : 0.12), 0.01, ringS);
    }
    cueEndS = Math.max(cueEndS, atS + lastsS);
  };
  const cue = (event: RideEvent, nowS: number): void => {
    cueAtS = nowS + 0.03;
    cueEndS = 0;
    cueNotes(event, score.chord, playCue);
    // Down quickly, back slowly once the cue has rung.
    for (const dip of dips) {
      dip.cancelScheduledValues(nowS);
      dip.setTargetAtTime(DUCK_TO, nowS, 0.08);
      dip.setTargetAtTime(1, cueAtS + cueEndS, 0.8);
    }
  };

  let intensity = 0;
  let night = 0;
  let placed = false;
  let lastEvent: RideEvent | null = null;
  let lastCueAtS = Number.NEGATIVE_INFINITY;

  return {
    duck: duck.gain,
    padTone: padTone.frequency,
    get intensity() {
      return intensity;
    },

    update(state, dtS, nowS, compose = true) {
      const dt = dtS > 0 ? Math.min(dtS, 0.1) : 0;
      const powerW = typeof state.powerW === "number" && Number.isFinite(state.powerW) ? state.powerW : null;
      const grade = Number.isFinite(state.gradePct) ? state.gradePct : 0;
      // A paused ride is calm, whatever the last reading was.
      const wanted = state.paused ? 0 : musicIntensity(powerW, grade, ftpW);
      intensity = approach(intensity, wanted, dt, wanted > intensity ? RISE_TAU_S : FALL_TAU_S);
      night = placed ? approach(night, clamp01(state.night), dt, 4) : clamp01(state.night);
      placed = true;

      // The pad's tone is never quite still: it opens and closes a little, very slowly.
      padToneTo.to(padCutoffHz(intensity, night) * (1 + 0.12 * drift.step(dt * 0.04)), nowS);
      pulseToneTo.to(lerp(900, 2400, intensity), nowS);
      // A little louder at full effort, a little softer and more distant at night.
      const loudness = MIX.out * (0.85 + 0.2 * intensity) * (1 - 0.1 * night);
      levelTo.to(loudness, nowS);
      hallTo.to(MIX.reverb * loudness * (1 + 0.4 * night), nowS);

      if (compose) score.advance(nowS, AHEAD_S, intensity, night, play);

      const event = state.event ?? null;
      if (event !== lastEvent) {
        lastEvent = event;
        if (event !== null && nowS - lastCueAtS >= CUE_GAP_S) {
          lastCueAtS = nowS;
          cue(event, nowS);
        }
      }
    },
  };
}
