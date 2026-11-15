// The notes the music is made from, and why.
//
// Everything is drawn from one set of seven notes, the white-key pattern starting on A (A B C# D E
// F# G#). Heard around D it is the Lydian mode: major, with a raised fourth that never pulls
// towards a resolution, so it can hang in the air for hours ("open sky"). Heard around B the very
// same notes are the Dorian mode: minor, but with a bright sixth, so it is cool rather than sad.
// Day music centres on D and night music on B. Because both use the same seven notes, the change
// at dusk cannot clash: notes of the old chord still ringing are all still in key.
//
// Chords are voiced in fifths and seconds rather than stacked thirds, and there is no chord that
// demands to be followed by another (no leading-note dominant). Nothing sets up an expectation, so
// nothing sounds wrong when the ride changes the music's course, and nothing nags after an hour.
// The melody keeps to five of the seven notes (D E F# A B), which sound well in any order.

import type { Random } from "./random";

/** The seven notes of the music, as pitch classes (C is 0, C sharp 1, and so on). */
export const COLLECTION: readonly number[] = [9, 11, 1, 2, 4, 6, 8];

/** The five notes the melody keeps to: D E F# A B. */
export const MELODY: readonly number[] = [2, 4, 6, 9, 11];

export interface Chord {
  readonly name: string;
  /** The note the bass plays. */
  readonly bass: number;
  /** The notes of the chord, from the ones that define it to the ones that only colour it. */
  readonly tones: readonly number[];
  /** How readily it moves to each chord of its palette, by index. 0: never. */
  readonly moves: readonly number[];
}

export interface Palette {
  readonly name: "day" | "night";
  /** The first chord is home. */
  readonly chords: readonly Chord[];
}

/** Around D, Lydian. */
export const DAY: Palette = {
  name: "day",
  chords: [
    { name: "Dadd9", bass: 2, tones: [2, 9, 4, 6, 1], moves: [0, 3, 3, 1, 2, 1] },
    // E major over a D bass: the sound of the Lydian mode itself.
    { name: "E/D", bass: 2, tones: [4, 11, 8, 6, 2], moves: [4, 0, 2, 0, 2, 1] },
    { name: "Bm11", bass: 11, tones: [11, 6, 2, 9, 4], moves: [3, 0, 0, 2, 2, 2] },
    { name: "F#m11", bass: 6, tones: [6, 1, 9, 4, 11], moves: [3, 0, 3, 0, 2, 0] },
    { name: "Aadd9", bass: 9, tones: [9, 4, 1, 11, 6], moves: [4, 0, 2, 1, 0, 2] },
    // No third, so it floats instead of leading to A.
    { name: "Esus", bass: 4, tones: [4, 11, 9, 6, 2], moves: [3, 1, 2, 0, 3, 0] },
  ],
};

/** Around B, Dorian. */
export const NIGHT: Palette = {
  name: "night",
  chords: [
    { name: "Bm9", bass: 11, tones: [11, 6, 2, 9, 1], moves: [0, 3, 3, 2, 1, 1] },
    // With G sharp, the bright sixth that makes it Dorian.
    { name: "Bm6/9", bass: 11, tones: [11, 6, 2, 8, 1], moves: [3, 0, 3, 1, 0, 0] },
    { name: "E6/9", bass: 4, tones: [4, 11, 8, 6, 1], moves: [4, 1, 0, 2, 0, 1] },
    { name: "Dmaj7", bass: 2, tones: [2, 9, 6, 1, 4], moves: [3, 0, 2, 0, 2, 1] },
    { name: "F#m7", bass: 6, tones: [6, 1, 9, 4, 11], moves: [3, 0, 2, 2, 0, 0] },
    { name: "A6/9", bass: 9, tones: [9, 4, 6, 11, 1], moves: [3, 0, 2, 0, 1, 0] },
  ],
};

/** After this many chords away, home becomes much more likely: the ear should not lose the centre. */
const HOME_PULL_AFTER = 3;
const HOME_PULL = 3;

/**
 * Which chord follows chord `from`.
 * @param awayFor chords played since home last sounded
 */
export function nextChord(palette: Palette, from: number, awayFor: number, random: Random): number {
  const moves = palette.chords[from]!.moves;
  const homeWeight = awayFor >= HOME_PULL_AFTER ? HOME_PULL : 1;
  let total = 0;
  for (let i = 0; i < moves.length; i++) total += moves[i]! * (i === 0 ? homeWeight : 1);
  let pick = random.next() * total;
  for (let i = 0; i < moves.length; i++) {
    pick -= moves[i]! * (i === 0 ? homeWeight : 1);
    if (pick < 0) return i;
  }
  return 0;
}

/** Notes of the chord that the pad always plays; the rest are colour added when the music is full. */
const CORE_TONES = 4;

/**
 * Whether the melody may play this note over this chord: the chord's own main notes always, and
 * otherwise the melody's five, except one that would sit a semitone above a note of the chord,
 * the one interval here that grates.
 */
export function suitsMelody(pitchClass: number, chord: Chord): boolean {
  for (let i = 0; i < CORE_TONES; i++) if (chord.tones[i] === pitchClass) return true;
  if (!MELODY.includes(pitchClass)) return false;
  return !chord.tones.includes((pitchClass + 11) % 12);
}

/** The frequency of a MIDI note number: 69 is the A at 440 Hz. */
export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** The lowest note of this name at or above `floorMidi`. */
export function atOrAbove(pitchClass: number, floorMidi: number): number {
  return floorMidi + ((((pitchClass - floorMidi) % 12) + 12) % 12);
}

export type RideEvent = "junction" | "summit" | "lap";

/**
 * The few notes of a cue, built on the bass note of the chord that is sounding so the cue belongs
 * to the music instead of cutting across it. All three rise in open fifths and ninths: the
 * junction is two notes, a lap three, and the summit a slow spread of five.
 * @param emit called for each note: seconds after the cue starts, how long it rings, which note, how strongly
 */
export function cueNotes(event: RideEvent, chord: Chord, emit: (atS: number, lastsS: number, midi: number, level: number) => void): void {
  if (event === "summit") {
    const low = atOrAbove(chord.bass, 57);
    emit(0, 2.2, low, 0.8);
    emit(0.17, 2.2, low + 7, 0.75);
    emit(0.34, 2.4, low + 12, 0.85);
    emit(0.51, 2.6, low + 14, 0.9);
    emit(0.75, 3, low + 19, 1);
    return;
  }
  const root = atOrAbove(chord.bass, 62);
  if (event === "lap") {
    emit(0, 0.9, root, 0.8);
    emit(0.13, 0.9, root + 7, 0.85);
    emit(0.26, 1.6, root + 14, 1);
    return;
  }
  emit(0, 0.7, root, 0.75);
  emit(0.13, 1, root + 7, 0.9);
}
