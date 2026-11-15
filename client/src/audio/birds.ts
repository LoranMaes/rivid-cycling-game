// Bird song, as a list of notes: when each starts, how long it lasts, and the pitch it slides
// between. Small birds sing almost pure tones that sweep quickly in pitch, so a sine wave driven
// by these notes is a fair likeness. Every phrase is made up afresh; none is ever sung twice.

import type { Random } from "./random";

/**
 * Receives one note of a phrase.
 * @param atS seconds after the phrase starts
 * @param level how strongly it is sung, up to 1
 */
export type SyllableSink = (atS: number, lastsS: number, fromHz: number, toHz: number, level: number) => void;

/**
 * Makes up one phrase and hands its notes to `emit`.
 * @returns how long the phrase lasts, in seconds
 */
export function birdPhrase(random: Random, emit: SyllableSink): number {
  let atS = 0;
  switch (random.int(4)) {
    case 0: {
      // A few rising chirps on one pitch: "tsip tsip tsip".
      const count = 2 + random.int(4);
      const hz = random.range(2600, 3800);
      const rise = random.range(1.2, 1.5);
      const lastsS = random.range(0.05, 0.09);
      const everyS = lastsS + random.range(0.07, 0.12);
      for (let i = 0; i < count; i++) {
        const wobble = random.range(0.98, 1.02);
        emit(atS, lastsS, hz * wobble, hz * rise * wobble, random.range(0.7, 1));
        atS += everyS;
      }
      return atS;
    }
    case 1: {
      // A quick trill that runs downhill.
      const count = 5 + random.int(5);
      let hz = random.range(3800, 5200);
      for (let i = 0; i < count; i++) {
        emit(atS, 0.04, hz * (i % 2 === 0 ? 1.08 : 0.94), hz, 0.55 + 0.45 * (1 - i / count));
        atS += 0.07;
        hz *= 0.965;
      }
      return atS;
    }
    case 2: {
      // Two slow whistled notes, the second lower.
      const hz = random.range(3300, 4300);
      const firstS = random.range(0.22, 0.34);
      emit(0, firstS, hz, hz * 0.88, 0.9);
      atS = firstS + random.range(0.1, 0.18);
      const secondS = random.range(0.26, 0.4);
      emit(atS, secondS, hz * 0.74, hz * 0.72, 1);
      return atS + secondS;
    }
    default: {
      // Three notes climbing, each with a little downward flick.
      const hz = random.range(2400, 3200);
      for (let i = 0; i < 3; i++) {
        const lastsS = random.range(0.08, 0.13);
        const noteHz = hz * (1 + 0.22 * i);
        emit(atS, lastsS, noteHz * 1.12, noteHz, 0.75 + 0.12 * i);
        atS += lastsS + random.range(0.05, 0.09);
      }
      return atS;
    }
  }
}
