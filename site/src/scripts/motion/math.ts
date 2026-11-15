// The arithmetic behind the scroll effects, kept free of GSAP and the DOM so it can be tested.

/** Which of `steps` equal stretches `progress` (0–1) is in. */
export function activeStep(progress: number, steps: number): number {
  return Math.min(steps - 1, Math.max(0, Math.floor(progress * steps)));
}

/** A number `progress` (0–1) of the way to `to`, as text with `decimals` places. */
export function countText(progress: number, to: number, decimals: number): string {
  return (to * Math.min(Math.max(progress, 0), 1)).toFixed(decimals);
}
