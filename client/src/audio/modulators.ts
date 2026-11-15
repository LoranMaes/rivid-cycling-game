// Slow movement for the sounds of weather and water: gusts in the wind, waves on the shore.
//
// These are stepped once a frame and make no objects as they go. Nothing here repeats: each new
// stretch is drawn from the random generator as it is reached.

import type { Random } from "./random";

export interface Wander {
  /**
   * Moves on and returns the new value, between -1 and 1.
   * @param amount how far to move: 1 is one whole swing from one random level to the next, so
   *   pass seconds times swings-per-second
   */
  step(amount: number): number;
}

/** A value that drifts smoothly and aimlessly, like the strength of a breeze. */
export function createWander(random: Random): Wander {
  let from = random.range(-1, 1);
  let to = random.range(-1, 1);
  let phase = 0;
  return {
    step(amount) {
      phase += amount > 0 ? amount : 0;
      if (phase >= 1) {
        // After a long gap only the last swing matters; no need to draw every one that was missed.
        const swings = Math.min(Math.floor(phase), 3);
        for (let i = 0; i < swings; i++) {
          from = to;
          to = random.range(-1, 1);
        }
        phase -= Math.floor(phase);
      }
      // Eased at both ends, so the drift never turns a corner.
      return from + (to - from) * phase * phase * (3 - 2 * phase);
    },
  };
}

/** The quiet water between waves, as a share of a full crash. */
const SURF_FLOOR = 0.12;
/** Where in a wave the crash comes. */
const SURF_CREST = 0.4;

/**
 * The loudness of one wave from start (0) to end (1): a gathering swell, the crash, and a longer
 * draw back down the beach. It ends where it began, so waves follow one another without a step.
 */
export function surfShape(phase: number): number {
  const p = phase < 0 ? 0 : phase > 1 ? 1 : phase;
  return p < SURF_CREST
    ? SURF_FLOOR + (1 - SURF_FLOOR) * Math.pow(p / SURF_CREST, 2.2)
    : SURF_FLOOR + (1 - SURF_FLOOR) * Math.pow((1 - p) / (1 - SURF_CREST), 1.8);
}

export interface Surf {
  /** How loud the water is now, 0 to 1. */
  readonly level: number;
  step(dtS: number): void;
}

/** Waves on a shore: each a different length and height, a few a minute. */
export function createSurf(random: Random): Surf {
  let phase = random.next();
  let periodS = random.range(6.5, 12);
  let height = random.range(0.55, 1);
  const surf = {
    level: SURF_FLOOR,
    step(dtS: number): void {
      phase += Math.max(dtS, 0) / periodS;
      if (phase >= 1) {
        phase %= 1;
        periodS = random.range(6.5, 12);
        height = random.range(0.55, 1);
      }
      // The height scales only what rises above the quiet water, so a new wave starts level with the last.
      surf.level = SURF_FLOOR + (surfShape(phase) - SURF_FLOOR) * height;
    },
  };
  return surf;
}
