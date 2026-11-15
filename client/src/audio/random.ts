// Every random choice the sound makes comes from here, so a seed reproduces a whole ride's sound:
// tests can check it, and a bug report can be replayed.

export interface Random {
  /** The next number, at least 0 and less than 1. */
  next(): number;
  /** A number at least `min` and less than `max`. */
  range(min: number, max: number): number;
  /** A whole number from 0 up to, not including, `count`. */
  int(count: number): number;
  /** True with this probability. */
  chance(probability: number): boolean;
  /**
   * A generator of its own, started from this one. Each part of the sound takes a fork, so adding a
   * draw to the birds does not change which notes the music plays.
   */
  fork(): Random;
}

/** A small, fast generator (mulberry32). Good enough for sound; not for secrets. */
export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  const bits = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const next = (): number => bits() / 4294967296;
  return {
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (count) => Math.floor(next() * count),
    chance: (probability) => next() < probability,
    // Scrambled once more, so the fork does not walk in step with its parent.
    fork: () => createRandom(Math.imul(bits() ^ 0x9e3779b9, 0x85ebca6b)),
  };
}
