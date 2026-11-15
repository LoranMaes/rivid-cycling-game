// The music's composer: decides, step by step, which notes to play. It only names the notes; the
// synth turns them into sound. It reads no clock of its own (the caller says what time it is), so
// two hours of music can be composed in a test in a moment.
//
// The music has four voices:
//   pad    a slow chord that changes every 17 to 35 seconds, each chord dissolving into the next;
//   bass   the chord's root, far below;
//   bell   a sparse melody: short phrases of soft notes with long rests between;
//   pulse  a quiet, even ripple through the chord's notes that fades in only when the rider works.
//
// It never repeats: the order of chords, their lengths and voicings, and every note of the melody
// are drawn from the random generator as they are needed. And it cannot drift: time is counted in
// whole steps from a fixed start, and every voice picks its notes inside a fixed range.

import { atOrAbove, type Chord, DAY, nextChord, NIGHT, type Palette, suitsMelody } from "./harmony";
import { lerp, smoothstep } from "./mappings";
import type { Random } from "./random";

export const VOICE = { pad: 0, bass: 1, bell: 2, pulse: 3 } as const;
export type Voice = (typeof VOICE)[keyof typeof VOICE];

/**
 * Receives one note.
 * @param timeS when it starts, on the clock given to `advance`
 * @param lastsS for pad and bass, how long it is held before it is let go; for bell and pulse, how long it rings
 * @param midi which note: 69 is the A at 440 Hz
 * @param level how strongly it is played, up to 1
 * @param pan where it sits, -1 left to 1 right
 */
export type NoteSink = (voice: Voice, timeS: number, lastsS: number, midi: number, level: number, pan: number) => void;

/** The grid everything sits on: half a beat at 83 beats a minute. Slow enough to breathe with. */
export const STEP_S = 0.36;
const STEPS_PER_BAR = 16;

/** How long each voice takes to die away once let go, in seconds. The synth plays them so. */
export const RELEASE_S: Record<Voice, number> = { [VOICE.pad]: 7, [VOICE.bass]: 6, [VOICE.bell]: 0.1, [VOICE.pulse]: 0.1 };

/** Left behind by more than this, the score starts a new chord instead of carrying on mid-chord. */
const RESTART_AFTER_S = 2;

/** How far above the pad's floor each of its notes starts looking for its place: an open spread over two octaves. */
const PAD_SPREAD = [0, 5, 9, 14, 17] as const;
const PAD_LEVELS = [1, 0.85, 0.8, 0.7, 0.6] as const;
const PAD_PANS = [-0.2, 0.6, -0.6, 0.2, 0] as const;
/** The inversions the pad moves between: how far its floor is lifted. */
const PAD_LIFTS = [0, 2, 4, 5, 7] as const;
const BELL_STEPS = [-2, -1, -1, 1, 1, 2] as const;

export interface Score {
  /**
   * Composes up to `aheadS` seconds past `nowS`, handing every new note to `emit`. Call it often
   * (every frame is fine): it only does work when a new step comes into reach.
   * @param intensity 0 calm to 1 full, already smoothed: the score follows it as given
   * @param night 0 day to 1 night
   */
  advance(nowS: number, aheadS: number, intensity: number, night: number, emit: NoteSink): void;
  /** The chord that sounds now. */
  readonly chord: Chord;
}

export function createScore(random: Random): Score {
  let started = false;
  /** The time of step 0. */
  let originS = 0;
  /** The next step to compose. */
  let step = 0;

  let palette: Palette = DAY;
  let chordIndex = 0;
  let chord: Chord = DAY.chords[0]!;
  let chordEndStep = 0;
  let awayFor = 0;
  let padLift = 0;
  let chordsUntilLift = 0;
  let panFlip = 1;

  const bellPool = new Uint8Array(32);
  let bellCount = 0;
  let bellAt = 0;
  let bellMidi = 76;
  let phraseLeft = 0;
  let bellRest = 8;
  let bellsOff = false;

  const pulsePattern = new Int8Array(8);
  const pulseTones = new Uint8Array(4);

  function changeChord(timeS: number, intensity: number, night: number, emit: NoteSink): void {
    // Day or night is decided with a margin, so dusk does not flip the key back and forth.
    const wanted = palette === DAY ? (night > 0.6 ? NIGHT : DAY) : night < 0.4 ? DAY : NIGHT;
    if (!started || wanted !== palette) {
      palette = started ? wanted : night > 0.5 ? NIGHT : DAY;
      chordIndex = 0;
    } else {
      chordIndex = nextChord(palette, chordIndex, awayFor, random);
    }
    chord = palette.chords[chordIndex]!;
    awayFor = chordIndex === 0 ? 0 : awayFor + 1;

    // Calm music holds its chords longer.
    const bars = (intensity < 0.5 ? 4 : 3) + random.int(intensity < 0.5 ? 3 : 2);
    const steps = bars * STEPS_PER_BAR;
    chordEndStep = step + steps;
    const heldS = steps * STEP_S;

    // Now and then the pad moves to another inversion, for a change of light.
    if (chordsUntilLift <= 0) {
      padLift = PAD_LIFTS[random.int(PAD_LIFTS.length)]!;
      chordsUntilLift = 3 + random.int(4);
    }
    chordsUntilLift -= 1;
    panFlip = -panFlip;

    // Fuller chords when the music is intense; sometimes only three notes when it is calm.
    const count = intensity > 0.55 ? 5 : intensity < 0.4 && random.chance(0.15) ? 3 : 4;
    const floor = (palette === NIGHT ? 45 : 48) + padLift;
    let enterS = timeS;
    for (let i = 0; i < count; i++) {
      // The notes come in one after another, so a chord opens rather than lands.
      emit(VOICE.pad, enterS, heldS, atOrAbove(chord.tones[i]!, floor + PAD_SPREAD[i]!), PAD_LEVELS[i]! * random.range(0.9, 1), PAD_PANS[i]! * panFlip);
      enterS += random.range(0.25, 0.8);
    }
    emit(VOICE.bass, timeS, heldS, atOrAbove(chord.bass, 35), 1, 0);

    // The notes the melody may use over this chord: lower at night.
    const low = Math.round(69 - 5 * night);
    bellCount = 0;
    for (let midi = low; midi <= low + 19 && bellCount < bellPool.length; midi++) {
      if (suitsMelody(midi % 12, chord)) bellPool[bellCount++] = midi;
    }
    // Carry on from the nearest note to where the melody was.
    bellAt = 0;
    for (let i = 1; i < bellCount; i++) {
      if (Math.abs(bellPool[i]! - bellMidi) < Math.abs(bellPool[bellAt]! - bellMidi)) bellAt = i;
    }
    // Once in a while the melody sits a whole chord out. Silence keeps it fresh.
    bellsOff = intensity < 0.5 && random.chance(0.12);

    // The pulse walks round the chord's four main notes, with a rest here and there.
    let tone = random.int(4);
    for (let i = 0; i < 4; i++) pulseTones[i] = atOrAbove(chord.tones[i]!, 57);
    for (let i = 0; i < pulsePattern.length; i++) {
      tone = (tone + 1 + random.int(3)) % 4;
      pulsePattern[i] = i > 0 && random.chance(0.22) ? -1 : tone;
    }
  }

  function bell(timeS: number, intensity: number, night: number, emit: NoteSink): void {
    if (bellsOff || bellCount === 0) return;
    if (bellRest > 0) {
      bellRest -= 1;
      return;
    }
    if (phraseLeft === 0) phraseLeft = 2 + random.int(3 + Math.round(2 * intensity));
    // Mostly on the beat, sometimes between: a phrase, not a pattern.
    if (!random.chance(step % 2 === 0 ? 0.6 : 0.22)) return;
    // Step to a neighbouring note, turning back before the edges of the range.
    let move: number = BELL_STEPS[random.int(BELL_STEPS.length)]!;
    if (bellAt > bellCount * 0.75) move = -Math.abs(move);
    else if (bellAt < bellCount * 0.25) move = Math.abs(move);
    bellAt = Math.min(Math.max(bellAt + move, 0), bellCount - 1);
    bellMidi = bellPool[bellAt]!;
    phraseLeft -= 1;
    const last = phraseLeft === 0;
    emit(VOICE.bell, timeS, last ? random.range(3.5, 5) : random.range(1.8, 3.2), bellMidi, random.range(0.55, 1) * (0.8 + 0.2 * intensity), random.range(-0.7, 0.7));
    // Then a rest: long when calm, short when the music is busy, longer at night.
    if (last) bellRest = Math.round((lerp(24, 6, intensity) + random.next() * lerp(34, 10, intensity)) * (1 + 0.4 * night));
  }

  function pulse(timeS: number, intensity: number, emit: NoteSink): void {
    const drive = smoothstep(0.3, 0.75, intensity);
    if (drive <= 0.02) return;
    const place = step % pulsePattern.length;
    const tone = pulsePattern[place]!;
    if (tone < 0) return;
    // On the beat first; the notes between join as the effort rises.
    if (step % 2 === 1 && !random.chance(drive)) return;
    const octave = place >= 4 && random.chance(0.3) ? 12 : 0;
    emit(VOICE.pulse, timeS, 0.45, pulseTones[tone]! + octave, drive * (place === 0 ? 1 : 0.72) * random.range(0.85, 1), step % 2 === 0 ? -0.35 : 0.35);
  }

  return {
    advance(nowS, aheadS, intensity, night, emit) {
      if (!started) {
        originS = nowS + 0.05 - step * STEP_S;
      } else if (originS + step * STEP_S < nowS) {
        // Left behind (a hidden tab, a stalled frame): pick up from now. Notes are never played
        // late in a burst; the music just misses the time it was away.
        const behindS = nowS - (originS + step * STEP_S);
        originS += behindS + 0.05;
        if (behindS > RESTART_AFTER_S) chordEndStep = step;
      }
      for (let timeS = originS + step * STEP_S; timeS < nowS + aheadS; timeS = originS + step * STEP_S) {
        if (step >= chordEndStep) changeChord(timeS, intensity, night, emit);
        started = true;
        bell(timeS, intensity, night, emit);
        pulse(timeS, intensity, emit);
        step += 1;
      }
    },
    get chord() {
      return chord;
    },
  };
}
