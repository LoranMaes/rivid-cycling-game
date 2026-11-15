import { describe, expect, it } from "vitest";
import { CLOUDS, cloudFieldAt, cloudShape, directThrough, fieldQuantiles, HIDES, meanDirect, thicknessOf } from "./clouds";
import { NOISE_SIZE, noiseData, sampleNoise } from "./noise";

const noise = noiseData();
const quantile = fieldQuantiles(noise, NOISE_SIZE);

/** The share of a stretch of sky where the cloud is thick enough to hide what is behind it. */
function covered(cover: number): number {
  const shape = cloudShape(cover, 0, quantile);
  let hidden = 0;
  const side = 90;
  for (let i = 0; i < side; i++) {
    for (let j = 0; j < side; j++) {
      // A stretch 200 km across, off the lattice the quantiles were measured on.
      if (thicknessOf(cloudFieldAt(noise, NOISE_SIZE, i * 2213 + 71, j * 2213 - 3907), shape) > HIDES) hidden += 1;
    }
  }
  return hidden / (side * side);
}

describe("the shared noise", () => {
  it("is the same numbers every time, between 0 and 1, and repeats", () => {
    expect(noiseData(64)).toEqual(noiseData(64));
    for (const [u, v] of [[0.1, 0.2], [0.77, 0.03], [0.5, 0.5]] as const) {
      const value = sampleNoise(noise, NOISE_SIZE, u, v, 0);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      expect(sampleNoise(noise, NOISE_SIZE, u + 3, v - 2, 0)).toBeCloseTo(value, 6);
    }
  });

  it("reads a texel's own value at its centre and the average half-way to the next", () => {
    const a = (noise[(7 * NOISE_SIZE + 5) * 4 + 2] ?? 0) / 255;
    const b = (noise[(7 * NOISE_SIZE + 6) * 4 + 2] ?? 0) / 255;
    expect(sampleNoise(noise, NOISE_SIZE, 5.5 / NOISE_SIZE, 7.5 / NOISE_SIZE, 2)).toBeCloseTo(a, 6);
    expect(sampleNoise(noise, NOISE_SIZE, 6 / NOISE_SIZE, 7.5 / NOISE_SIZE, 2)).toBeCloseTo((a + b) / 2, 6);
  });
});

describe("fieldQuantiles", () => {
  it("rises from the lowest value of the layer's noise to the highest", () => {
    const shares = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1].map(quantile);
    shares.slice(1).forEach((value, i) => expect(value).toBeGreaterThan(shares[i] ?? 0));
    expect(shares[0]).toBeGreaterThan(0);
    expect(shares[shares.length - 1]).toBeLessThan(1);
    // The middle of the noise is a little under a half.
    expect(shares[3]).toBeGreaterThan(0.38);
    expect(shares[3]).toBeLessThan(0.56);
  });
});

describe("cloudShape", () => {
  it("has no clouds at all for a clear sky, so the shaders can skip them", () => {
    expect(cloudShape(0, 0, quantile).thickness).toBe(0);
    expect(cloudShape(0.01, 0, quantile).thickness).toBe(0);
    expect(thicknessOf(0.9, cloudShape(0, 0, quantile))).toBe(0);
  });

  it("covers about the share of sky asked for", () => {
    for (const cover of [0.2, 0.4, 0.6, 0.8]) expect(Math.abs(covered(cover) - cover)).toBeLessThan(0.04);
  });

  it("leaves no gap in an overcast sky", () => {
    expect(covered(1)).toBe(1);
    const shape = cloudShape(1, 0, quantile);
    // Even the thinnest place is solid cloud, several times thicker than it takes to hide the sky.
    expect(thicknessOf(quantile(0), shape)).toBeGreaterThan(5 * HIDES);
    // And the deck is not one flat grey: its thick places are half as thick again as its thin ones.
    expect(thicknessOf(quantile(0.95), shape)).toBeGreaterThan(thicknessOf(quantile(0.05), shape) * 1.5);
  });

  it("makes more cover thicker cloud, and rain cloud thicker still", () => {
    expect(cloudShape(0.9, 0, quantile).thickness).toBeGreaterThan(cloudShape(0.3, 0, quantile).thickness);
    expect(cloudShape(1, 1, quantile).thickness).toBeGreaterThan(cloudShape(1, 0, quantile).thickness * 1.5);
  });

  it("accepts cover outside 0 to 1 as the nearest end", () => {
    expect(cloudShape(1.7, 0, quantile)).toEqual(cloudShape(1, 0, quantile));
    expect(cloudShape(-1, 0, quantile).thickness).toBe(0);
  });
});

describe("direct light under the clouds", () => {
  it("is all there under a clear sky, most of it under scattered cloud, almost none under overcast", () => {
    expect(meanDirect(cloudShape(0, 0, quantile), quantile)).toBe(1);
    const scattered = meanDirect(cloudShape(0.3, 0, quantile), quantile);
    expect(scattered).toBeGreaterThan(0.55);
    expect(scattered).toBeLessThan(0.85);
    expect(meanDirect(cloudShape(1, 0, quantile), quantile)).toBeLessThan(0.01);
  });

  it("falls with thickness", () => {
    expect(directThrough(0)).toBe(1);
    expect(directThrough(2)).toBeLessThan(directThrough(1));
    expect(directThrough(1)).toBeCloseTo(Math.exp(-CLOUDS.shadowPerThickness), 9);
  });
});
