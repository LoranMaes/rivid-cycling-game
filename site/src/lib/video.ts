// Whether a decorative video loop may play. When it may not, its poster still stays in place.

export function shouldPlay(env: { reducedMotion: boolean; saveData: boolean }): boolean {
  return !env.reducedMotion && !env.saveData;
}

/** Reads the visitor's preferences from the browser. */
export function playbackEnvironment(): { reducedMotion: boolean; saveData: boolean } {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return { reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches, saveData: connection?.saveData === true };
}
