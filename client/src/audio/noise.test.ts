import { describe, expect, it } from "vitest";
import { cricketLoop, impulseResponse, loopable, pinkNoise, rainDrops, softClipCurve, whiteNoise } from "./noise";
import { createRandom } from "./random";

function rms(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / samples.length);
}
function peak(samples: Float32Array): number {
  let top = 0;
  for (const s of samples) top = Math.max(top, Math.abs(s));
  return top;
}
/** Share of the energy that changes slowly: high for dark noise, about half for white (first difference test). */
function roughness(samples: Float32Array): number {
  let diff = 0;
  let total = 0;
  for (let i = 1; i < samples.length; i++) {
    diff += (samples[i]! - samples[i - 1]!) ** 2;
    total += samples[i]! ** 2;
  }
  return diff / total;
}

describe("noise", () => {
  it("is repeatable from a seed", () => {
    expect(Array.from(pinkNoise(createRandom(5), 2000, 0.25))).toEqual(Array.from(pinkNoise(createRandom(5), 2000, 0.25)));
    expect(Array.from(whiteNoise(createRandom(5), 2000, 0.25))).not.toEqual(Array.from(whiteNoise(createRandom(6), 2000, 0.25)));
  });

  it("has the loudness asked for, no offset, and never clips", () => {
    for (const noise of [whiteNoise(createRandom(1), 48_000, 0.25), pinkNoise(createRandom(1), 48_000, 0.25)]) {
      expect(rms(noise)).toBeCloseTo(0.25, 2);
      expect(peak(noise)).toBeLessThanOrEqual(1);
      const mean = noise.reduce((sum, s) => sum + s, 0) / noise.length;
      expect(Math.abs(mean)).toBeLessThan(0.01);
    }
  });

  it("makes pink noise darker than white", () => {
    const white = whiteNoise(createRandom(2), 48_000, 0.25);
    const pink = pinkNoise(createRandom(2), 48_000, 0.25);
    expect(roughness(white)).toBeGreaterThan(1.8);
    expect(roughness(pink)).toBeLessThan(0.6);
  });

  it("joins end to start without a step, so a loop does not tick", () => {
    const fade = 2000;
    const pink = pinkNoise(createRandom(3), 20_000 + fade, 0.25);
    const loop = loopable(pink, fade);
    expect(loop.length).toBe(20_000);
    // The step across the join is the same as between two neighbours in the original.
    expect(loop[0]).toBe(pink[20_000]);
    expect(loop[loop.length - 1]).toBe(pink[19_999]);
    // The middle is untouched.
    expect(loop[10_000]).toBe(pink[10_000]);
    // The blend keeps the loudness.
    expect(rms(loop.subarray(0, fade))).toBeGreaterThan(0.15);
    expect(rms(loop.subarray(0, fade))).toBeLessThan(0.4);
  });
});

describe("impulseResponse", () => {
  const [left, right] = impulseResponse(createRandom(4), 48_000, 2.5);

  it("is a stereo tail of the length asked for, different in each ear", () => {
    expect(left.length).toBe(120_000);
    expect(right.length).toBe(120_000);
    let same = 0;
    for (let i = 0; i < 1000; i++) if (left[50_000 + i] === right[50_000 + i]) same++;
    expect(same).toBeLessThan(10);
  });

  it("dies away, ending in silence", () => {
    const early = rms(left.subarray(4800, 14_400));
    const late = rms(left.subarray(96_000, 105_600));
    expect(late).toBeLessThan(early * 0.05);
    expect(Math.abs(left[left.length - 1]!)).toBeLessThan(1e-4);
  });

  it("grows darker as it dies away, like a real space", () => {
    expect(roughness(left.subarray(72_000, 96_000))).toBeLessThan(roughness(left.subarray(2400, 12_000)) * 0.6);
  });

  it("neither adds nor takes loudness on average", () => {
    for (const channel of [left, right]) {
      let energy = 0;
      for (const s of channel) energy += s * s;
      expect(energy).toBeCloseTo(1, 3);
    }
  });
});

describe("rainDrops", () => {
  it("scatters separate drops across both ears, repeatably", () => {
    const [left, right] = rainDrops(createRandom(8), 48_000, 4, 9);
    expect(left.length).toBe(192_000);
    expect(peak(left)).toBeLessThanOrEqual(1);
    expect(peak(left)).toBeGreaterThan(0.2);
    expect(peak(right)).toBeGreaterThan(0.2);
    // Mostly silence between drops.
    let quiet = 0;
    for (const s of left) if (Math.abs(s) < 0.005) quiet++;
    expect(quiet / left.length).toBeGreaterThan(0.5);
    // Ends as it starts, in silence, so the loop does not tick.
    expect(left[0]).toBe(0);
    expect(Math.abs(left[left.length - 1]!)).toBeLessThan(1e-3);
    const [again] = rainDrops(createRandom(8), 48_000, 4, 9);
    expect(Array.from(again.subarray(0, 5000))).toEqual(Array.from(left.subarray(0, 5000)));
  });
});

describe("cricketLoop", () => {
  it("is a run of chirps with silence between, starting and ending silent", () => {
    const loop = cricketLoop(createRandom(9), 48_000, { carrierHz: 4300, chirpsPerSecond: 2.1, pulses: 3, pulseHz: 55, chirps: 8 });
    expect(loop.length).toBe(Math.round((8 / 2.1) * 48_000));
    expect(loop[0]).toBe(0);
    expect(Math.abs(loop[loop.length - 1]!)).toBeLessThan(1e-3);
    expect(peak(loop)).toBeGreaterThan(0.3);
    expect(peak(loop)).toBeLessThanOrEqual(1);
    let quiet = 0;
    for (const s of loop) if (Math.abs(s) < 0.002) quiet++;
    expect(quiet / loop.length).toBeGreaterThan(0.4);
  });
});

describe("softClipCurve", () => {
  const curve = softClipCurve(4097);
  const at = (x: number): number => curve[Math.round(((x + 1) / 2) * 4096)]!;

  it("leaves ordinary levels untouched", () => {
    for (const x of [-0.7, -0.25, 0, 0.1, 0.5, 0.7]) expect(at(x)).toBeCloseTo(x, 3);
  });

  it("bends the loudest peaks under full scale instead of clipping them", () => {
    expect(at(1)).toBeLessThan(0.95);
    expect(at(1)).toBeGreaterThan(0.85);
    expect(at(-1)).toBeCloseTo(-at(1), 6);
    for (let i = 1; i < curve.length; i++) expect(curve[i]!).toBeGreaterThanOrEqual(curve[i - 1]!);
  });
});
