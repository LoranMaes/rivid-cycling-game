// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { hudFrame } from "../../src/lib/hud";
import { mountHudTickers } from "../../src/scripts/hud-ticker";

afterEach(() => vi.useRealTimers());

test("the gradient's colour follows its number as the ride moves on", () => {
  // Find a moment on the real climb where the road is at 8% or more.
  let steepAt = 0;
  while (hudFrame(steepAt).gradePct < 8) steepAt += 0.25;

  document.body.innerHTML = `
    <figure data-hud='${JSON.stringify({ points: [[0, 100], [100, 0]], lengthM: 8500 })}'>
      <span data-hud-field="watts"></span><span data-hud-field="cadence"></span><span data-hud-field="speed"></span>
      <p data-hud-grade class="text-grade-4"><span data-hud-field="grade"></span></p>
      <span data-hud-field="left"></span><span data-hud-rider></span>
    </figure>`;
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.callback([{ isIntersecting: true }]); }
  });
  vi.useFakeTimers();
  const start = performance.now();
  // The ticker reads its start time once, then the clock jumps to the steep stretch.
  vi.spyOn(performance, "now").mockReturnValueOnce(start).mockReturnValue(start + steepAt * 1000);

  mountHudTickers();
  vi.advanceTimersByTime(300);

  const grade = document.querySelector("[data-hud-grade]")!;
  expect(grade.classList.contains("text-grade-8")).toBe(true);
  expect(grade.classList.contains("text-grade-4")).toBe(false);
});
