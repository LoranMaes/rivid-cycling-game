import { describe, expect, it } from "vitest";
import { skyHarmonics, skyRadiance, sunLight } from "./atmosphere";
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
