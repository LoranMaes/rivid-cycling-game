/**
 * Limits how often `fn` runs: at most once per `minIntervalMs`, and the last value given is
 * always delivered. Used for sliders, so that dragging one does not flood the trainer while
 * the value it comes to rest on still arrives.
 */
export function latestThrottle<T>(
  fn: (value: T) => Promise<void> | void,
  minIntervalMs: number,
): (value: T) => void {
  let waiting: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function run(value: T): void {
    // A failed call is the caller's to report; it must not stop later values.
    try {
      const result = fn(value);
      if (result instanceof Promise) result.catch(() => {});
    } catch {
      // Same as a rejected promise.
    }
    timer = setTimeout(() => {
      timer = null;
      if (waiting) {
        const next = waiting.value;
        waiting = null;
        run(next);
      }
    }, minIntervalMs);
  }

  return (value) => {
    if (timer === null) run(value);
    else waiting = { value };
  };
}
