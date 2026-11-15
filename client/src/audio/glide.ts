// Changing an audio setting in one go, once a frame, is heard as a click or as a faint buzz at the
// frame rate ("zipper noise"). Everything that follows the ride is changed through a glide
// instead: the setting eases towards each new value over a few hundredths of a second.

export interface Glide {
  /** Heads for `value` from wherever the setting is at `nowS`. */
  to(value: number, nowS: number): void;
}

/**
 * @param tauS how quickly it follows: the gap to the target closes by 63% in this time
 * @param initial where the setting starts
 */
export function glide(param: AudioParam, tauS: number, initial: number): Glide {
  param.value = initial;
  let heading = initial;
  return {
    to(value, nowS) {
      if (value === heading || !Number.isFinite(value)) return;
      // A change too small to hear is not worth sending: it would only lengthen the browser's
      // list of scheduled changes. Reaching exact silence always is.
      const size = Math.abs(value - heading);
      if (value !== 0 && size < 0.002 * Math.max(Math.abs(heading), Math.abs(value))) return;
      heading = value;
      param.setTargetAtTime(value, nowS, tauS);
    },
  };
}
