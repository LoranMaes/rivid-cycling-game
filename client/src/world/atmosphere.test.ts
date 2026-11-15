import { describe, expect, it } from "vitest";
import { AIR, harmonicsOfSky, moonLight, skyHarmonics, skyRadiance, sunLight, sunLightAt } from "./atmosphere";
import { sunDirection } from "./sun";

const luminance = ([r, g, b]: number[]): number => 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
const afternoon = sunDirection({ azimuthDeg: 258, elevationDeg: 19.1 });
const noon = sunDirection({ azimuthDeg: 180, elevationDeg: 70 });
const sunset = sunDirection({ azimuthDeg: 270, elevationDeg: 5 });

describe("sunLight", () => {
  it("is strongest with the sun high and falls away towards sunset", () => {
    expect(luminance(sunLight(noon))).toBeGreaterThan(luminance(sunLight(afternoon)));
    expect(luminance(sunLight(afternoon))).toBeGreaterThan(luminance(sunLight(sunset)) * 1.5);
  });

  it("reddens as the sun sinks", () => {
    const warmth = (c: number[]): number => (c[0] ?? 0) / (c[2] ?? 1);
    expect(warmth(sunLight(sunset))).toBeGreaterThan(warmth(sunLight(afternoon)) * 1.4);
    expect(warmth(sunLight(afternoon))).toBeGreaterThan(warmth(sunLight(noon)) * 1.1);
  });

  it("matches the late-afternoon sky the look was tuned under, within a fifth", () => {
    // Measured from the sky photograph the world used before: light on a surface facing the sun.
    const measured = [9.4, 7.58, 5.39];
    sunLight(afternoon).forEach((value, i) => expect(Math.abs(value / (measured[i] ?? 1) - 1)).toBeLessThan(0.2));
  });
});

describe("skyRadiance", () => {
  it("is blue overhead", () => {
    const zenith = skyRadiance([0, 1, 0], afternoon);
    expect(zenith[2]).toBeGreaterThan(zenith[1]);
    expect(zenith[1]).toBeGreaterThan(zenith[0]);
  });

  it("is brighter and paler at the horizon than overhead", () => {
    const zenith = skyRadiance([0, 1, 0], afternoon);
    const horizon = skyRadiance([0, 0.03, -1], afternoon);
    expect(luminance(horizon)).toBeGreaterThan(luminance(zenith) * 1.5);
    expect(horizon[2] / horizon[0]).toBeLessThan(zenith[2] / zenith[0]);
  });

  it("glows around the sun", () => {
    const near = skyRadiance(sunDirection({ azimuthDeg: 258, elevationDeg: 24 }), afternoon);
    const opposite = skyRadiance(sunDirection({ azimuthDeg: 78, elevationDeg: 24 }), afternoon);
    expect(luminance(near)).toBeGreaterThan(luminance(opposite) * 2);
  });

  it("matches the brightness of the photographed sky overhead, within a third", () => {
    const zenith = skyRadiance([0, 1, 0], afternoon);
    expect(Math.abs(luminance(zenith) / luminance([0.135, 0.199, 0.314]) - 1)).toBeLessThan(0.33);
  });

  it("never returns nonsense, whatever the direction", () => {
    for (const dir of [[0, 1, 0], [1, 0, 0], [0, -1, 0], [0.6, -0.2, 0.77], afternoon] as [number, number, number][]) {
      for (const value of skyRadiance(dir, sunset)) expect(Number.isFinite(value) && value >= 0).toBe(true);
    }
  });
});

describe("skyHarmonics", () => {
  it("gives nine colours whose first says how bright the whole sky is", () => {
    const day = skyHarmonics(noon);
    const dusk = skyHarmonics(sunset);
    expect(day).toHaveLength(9);
    expect(luminance(day[0] ?? [])).toBeGreaterThan(luminance(dusk[0] ?? []));
    expect(luminance(dusk[0] ?? [])).toBeGreaterThan(0);
  });

  it("lights an upward surface about as the photographed sky did, within a third", () => {
    // Irradiance on a horizontal surface from the first and the vertical terms, as the shader adds them.
    const sh = skyHarmonics(afternoon);
    const up = (c: number): number => Math.PI * 0.282095 * (sh[0]?.[c] ?? 0) + ((2 * Math.PI) / 3) * 0.488603 * (sh[1]?.[c] ?? 0);
    const photographed = (c: number): number =>
      Math.PI * 0.282095 * [1.099, 1.251, 1.454][c]! + ((2 * Math.PI) / 3) * 0.488603 * [0.254, 0.425, 0.668][c]!;
    expect(Math.abs(up(1) / photographed(1) - 1)).toBeLessThan(0.33);
  });
});

describe("the sun at and below the horizon", () => {
  const at = (elevationDeg: number) => sunDirection({ azimuthDeg: 270, elevationDeg });

  it("stops lighting the ground as its disc goes under, without a jump", () => {
    expect(luminance(sunLight(at(-1)))).toBe(0);
    expect(luminance(sunLight(at(-30)))).toBe(0);
    const heights = [1, 0.5, 0.2, 0, -0.2, -0.4, -0.6];
    const lights = heights.map((height) => luminance(sunLight(at(height))));
    lights.slice(1).forEach((light, i) => expect(light).toBeLessThan(lights[i] ?? 0));
    expect(lights[0]).toBeGreaterThan(0);
    expect(lights[lights.length - 1]).toBeLessThan((lights[0] ?? 0) * 0.2);
  });

  it("is unchanged for a sun that is clear of the horizon", () => {
    // What the look was tuned under.
    expect(sunLight(afternoon)[0]).toBeCloseTo(sunLightAt(afternoon, AIR.observerM)[0], 1);
  });

  it("still lights a cloud two kilometres up after it has set for the rider, deep red, and then no more", () => {
    const justSet = sunLightAt(at(-1), 2000);
    expect(luminance(justSet)).toBeGreaterThan(0);
    expect(justSet[0]).toBeGreaterThan(justSet[2] * 4);
    expect(luminance(sunLightAt(at(-0.5), 2000))).toBeGreaterThan(luminance(justSet));
    expect(luminance(sunLightAt(at(-4), 2000))).toBe(0);
    for (const value of sunLightAt(at(-1.44), 2000)) expect(Number.isFinite(value) && value >= 0).toBe(true);
  });

  it("is brighter and whiter up at the clouds than down on the ground", () => {
    const low = sunDirection({ azimuthDeg: 270, elevationDeg: 4 });
    expect(luminance(sunLightAt(low, 2000))).toBeGreaterThan(luminance(sunLight(low)));
  });
});

describe("moonLight", () => {
  const high = sunDirection({ azimuthDeg: 120, elevationDeg: 70 });

  it("is the sun's light a few hundred times weaker for a full Moon", () => {
    const moon = moonLight(high, 1);
    const sun = sunLight(high);
    moon.forEach((value, c) => expect(value / (sun[c] ?? 1)).toBeCloseTo(AIR.moonShare * (AIR.moonTint[c] ?? 1), 6));
    // Cooler than sunlight, as the eye sees it at night.
    expect(moon[2] / moon[0]).toBeGreaterThan(sun[2] / sun[0]);
    expect(AIR.moonShare).toBeLessThan(1 / 100);
  });

  it("follows the Moon's brightness, and is nothing when it is dark or down", () => {
    expect(luminance(moonLight(high, 0.5))).toBeCloseTo(luminance(moonLight(high, 1)) / 2, 8);
    expect(luminance(moonLight(high, 0))).toBe(0);
    expect(luminance(moonLight(sunDirection({ azimuthDeg: 120, elevationDeg: -3 }), 1))).toBe(0);
  });
});

describe("harmonicsOfSky", () => {
  /** A picture of the upper half of the sky, as the renderer reads its own back. */
  const picture = (width: number, height: number, light: (dir: [number, number, number]) => number[]): Float32Array => {
    const pixels = new Float32Array(width * height * 4);
    for (let row = 0; row < height; row++) {
      const elevation = (Math.PI / 2) * (1 - (row + 0.5) / height);
      for (let column = 0; column < width; column++) {
        const azimuth = ((column + 0.5) / width - 0.5) * 2 * Math.PI;
        const flat = Math.cos(elevation);
        pixels.set(light([Math.sin(azimuth) * flat, Math.sin(elevation), -Math.cos(azimuth) * flat]), (row * width + column) * 4);
      }
    }
    return pixels;
  };
  const onUpwardSurface = (sh: number[][], c: number): number =>
    Math.PI * 0.282095 * (sh[0]?.[c] ?? 0) + ((2 * Math.PI) / 3) * 0.488603 * (sh[1]?.[c] ?? 0) - (Math.PI / 4) * 0.315392 * (sh[6]?.[c] ?? 0) - (Math.PI / 4) * 0.546274 * (sh[8]?.[c] ?? 0);

  it("gives a surface under an evenly white sky the light of half a sphere", () => {
    const sh = harmonicsOfSky(picture(32, 8, () => [1, 1, 1]), 32, 8, [0, 0, 0], [0, 1, 0]);
    // The integral of the cosine over a hemisphere is pi; the dark ground adds a tenth of that from below, facing away.
    expect(onUpwardSurface(sh, 0) / Math.PI).toBeGreaterThan(0.93);
    expect(onUpwardSurface(sh, 0) / Math.PI).toBeLessThan(1.07);
  });

  it("agrees with the sky model followed ray by ray, for the afternoon the look was tuned under", () => {
    const fromPicture = harmonicsOfSky(picture(64, 16, (dir) => skyRadiance(dir, afternoon)), 64, 16, sunLight(afternoon), afternoon);
    const followed = skyHarmonics(afternoon, 4000);
    for (let c = 0; c < 3; c++) {
      expect(Math.abs((fromPicture[0]?.[c] ?? 0) / (followed[0]?.[c] ?? 1) - 1)).toBeLessThan(0.04);
      expect(Math.abs(onUpwardSurface(fromPicture, c) / onUpwardSurface(followed, c) - 1)).toBeLessThan(0.04);
    }
    // And it knows which side the sun is on: more light from the west (x negative) than from the east.
    expect(fromPicture[3]?.[1] ?? 0).toBeLessThan(0);
    expect(Math.abs((fromPicture[3]?.[1] ?? 0) / (followed[3]?.[1] ?? 1) - 1)).toBeLessThan(0.1);
  });

  it("puts the ground's reflected light below the horizon", () => {
    const dark = harmonicsOfSky(picture(32, 8, () => [0, 0, 0]), 32, 8, [10, 10, 10], [0, 1, 0]);
    // Only the ground shines: a tenth of the sun's light, spread over the lower half.
    expect(dark[0]?.[0] ?? 0).toBeGreaterThan(0);
    expect(dark[1]?.[0] ?? 0).toBeLessThan(0);
    const night = harmonicsOfSky(picture(32, 8, () => [0, 0, 0]), 32, 8, [10, 10, 10], [0, -0.5, 0.866]);
    for (const colour of night) for (const value of colour) expect(Math.abs(value)).toBe(0);
  });
});
