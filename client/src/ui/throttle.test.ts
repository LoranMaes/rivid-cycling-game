import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { latestThrottle } from "./throttle";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("latestThrottle", () => {
  it("delivers a single call without delay", () => {
    const fn = vi.fn();
    latestThrottle(fn, 250)(7);
    expect(fn.mock.calls).toEqual([[7]]);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("delivers the first value at once and the last value after the interval", () => {
    const fn = vi.fn();
    const throttled = latestThrottle(fn, 250);
    for (let value = 1; value <= 10; value++) {
      throttled(value);
      vi.advanceTimersByTime(10);
    }
    expect(fn.mock.calls).toEqual([[1]]);
    vi.advanceTimersByTime(250);
    expect(fn.mock.calls).toEqual([[1], [10]]);
  });

  it("keeps a steady stream to one call per interval", () => {
    const fn = vi.fn();
    const throttled = latestThrottle(fn, 250);
    for (let ms = 0; ms < 1000; ms += 10) {
      throttled(ms);
      vi.advanceTimersByTime(10);
    }
    vi.advanceTimersByTime(250);
    expect(fn.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(fn.mock.calls.length).toBeLessThanOrEqual(5);
    expect(fn.mock.calls.at(-1)).toEqual([990]);
  });

  it("is immediate again after a quiet spell", () => {
    const fn = vi.fn();
    const throttled = latestThrottle(fn, 250);
    throttled(1);
    vi.advanceTimersByTime(300);
    throttled(2);
    expect(fn.mock.calls).toEqual([[1], [2]]);
  });

  it("a rejected call does not stop later ones", async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error("bridge away")).mockResolvedValue(undefined);
    const throttled = latestThrottle(fn, 250);
    throttled(1);
    await Promise.resolve();
    vi.advanceTimersByTime(300);
    throttled(2);
    expect(fn.mock.calls).toEqual([[1], [2]]);
  });
});
