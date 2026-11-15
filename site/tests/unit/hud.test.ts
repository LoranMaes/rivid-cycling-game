import { expect, test } from "vitest";
import { hudFrame } from "../../src/lib/hud";

test("frames are deterministic", () => {
  expect(hudFrame(12.5)).toEqual(hudFrame(12.5));
});

test("power stays in a believable band and changes smoothly", () => {
  for (let i = 0; i < 1000; i++) {
    const t = i * 0.25;
    const now = hudFrame(t);
    expect(now.watts).toBeGreaterThanOrEqual(180);
    expect(now.watts).toBeLessThanOrEqual(260);
    expect(Math.abs(hudFrame(t + 0.25).watts - now.watts)).toBeLessThan(15);
  }
});

test("the gradient is the real climb's, and the rider moves up it", () => {
  const a = hudFrame(0);
  const b = hudFrame(60);
  expect(b.positionM).toBeGreaterThan(a.positionM);
  for (let t = 0; t < 600; t += 7) {
    const f = hudFrame(t);
    expect(f.gradePct).toBeGreaterThan(-1);
    expect(f.gradePct).toBeLessThan(10);
    expect(f.speedKmh).toBeGreaterThan(8);
    expect(f.speedKmh).toBeLessThan(30);
  }
});
