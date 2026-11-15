// Keeps the ride smooth by trading sharpness for speed when the machine cannot keep up.
//
// The world is drawn at full resolution for as long as frames arrive at 45 a second or better.
// If they stay slower than that, the resolution comes down a step at a time. After a good spell it
// is raised again; if that proves too much, it comes back down and the next attempt waits longer.

export interface ResolutionOptions {
  /** The lowest the resolution may go, in rendered pixels per CSS pixel. Default: 60% of the full ratio. */
  minRatio?: number;
  /** A frame longer than this is too slow. Default: 45 frames a second. */
  slowMs?: number;
}

export interface ResolutionGovernor {
  /** Rendered pixels per CSS pixel to draw at now. */
  readonly ratio: number;
  /** Call once per frame with how long it took. Returns true when `ratio` has just changed. */
  frame(frameMs: number): boolean;
}

/** Each change multiplies or divides the ratio by this. */
const STEP = 0.85;
/** Frames must be slow for this long, on balance, before the resolution drops. */
const SLOW_FOR_MS = 1500;
/** How long frames must be quick before the first attempt to raise the resolution again. */
const FIRST_RETRY_MS = 20_000;
/** A raised resolution that holds this long is taken to be fine. */
const SETTLED_MS = 5000;
/**
 * A slow frame takes this many times its own length off the quick spell. The odd slow frame barely
 * delays a raise; frames that are slow as often as not never allow one.
 */
const SLOW_FRAME_SETBACK = 20;
/** One frame counts for no more than this, so a single hitch (a tab switch, a shader compiling) changes nothing. */
const LONGEST_COUNTED_MS = 100;

export function createResolutionGovernor(fullRatio: number, options: ResolutionOptions = {}): ResolutionGovernor {
  const { minRatio = fullRatio * 0.6, slowMs = 1000 / 45 } = options;
  let ratio = fullRatio;
  let slowMsSoFar = 0;
  let quickMsSoFar = 0;
  let retryAfterMs = FIRST_RETRY_MS;
  let onTrial = false;

  return {
    get ratio() {
      return ratio;
    },
    frame(frameMs) {
      if (!(frameMs > 0)) return false;
      const counted = Math.min(frameMs, LONGEST_COUNTED_MS);
      if (frameMs > slowMs) {
        slowMsSoFar += counted;
        quickMsSoFar = Math.max(quickMsSoFar - counted * SLOW_FRAME_SETBACK, 0);
      } else {
        quickMsSoFar += counted;
        slowMsSoFar = Math.max(slowMsSoFar - counted, 0);
      }

      if (slowMsSoFar >= SLOW_FOR_MS && ratio > minRatio) {
        ratio = Math.max(ratio * STEP, minRatio);
        // A raise that did not hold: leave it longer before trying again.
        if (onTrial) retryAfterMs *= 2;
        onTrial = false;
        slowMsSoFar = 0;
        quickMsSoFar = 0;
        return true;
      }
      if (onTrial && quickMsSoFar >= SETTLED_MS) {
        onTrial = false;
        retryAfterMs = FIRST_RETRY_MS;
      }
      if (!onTrial && quickMsSoFar >= retryAfterMs && ratio < fullRatio) {
        ratio = Math.min(ratio / STEP, fullRatio);
        onTrial = true;
        slowMsSoFar = 0;
        quickMsSoFar = 0;
        return true;
      }
      return false;
    },
  };
}
