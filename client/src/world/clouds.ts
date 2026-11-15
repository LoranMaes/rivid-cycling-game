// The cloud layer: where it is thick and thin, for any amount of cover.
//
// One sheet of cloud lies over the island at a fixed height, shaped by the shared noise and
// carried along by the wind. The same sum is written twice, in GLSL for the picture (the sky, and
// the shadows the clouds cast on the land) and here in TypeScript, where it answers two things the
// picture cannot: which noise value leaves a given share of the sky covered, and how much sun
// reaches the rider's own position (for the handlebars, which have no cloud shadows of their own).

import { NOISE_REPEAT, sampleNoise } from "./noise";

export const CLOUDS = {
  /** Height of the layer above the sea. Trade-wind cumulus sits about here; the island's peak stays below it. */
  heightM: 2200,
  /** Metres across the largest lumps of cloud. */
  unitM: 4500,
  /** The second, finer pattern is this many times smaller, and turned so the two never line up. */
  fineScale: 6,
  fineTurn: [0.8, 0.6] as const,
  fineOffset: 0.37,
  /** Share of the large and of the fine pattern in the whole. */
  bigShare: 0.78,
  fineShare: 0.22,
  /** How much of the direct light is lost per unit of thickness. */
  shadowPerThickness: 0.7,
} as const;

/** What the shaders need to know about the layer (`uCloudShape`). */
export interface CloudShape {
  /** Noise above this is cloud. */
  threshold: number;
  /** One over the width of the soft edge, in noise units. */
  sharpness: number;
  /** Optical thickness of the densest cloud. 0: no clouds at all, and the shaders skip them. */
  thickness: number;
}

/** The layer's noise at a point on it, 0 to about 0.94. `x` east and `z` south in metres, drift included. */
export function cloudFieldAt(noise: Uint8Array, size: number, x: number, z: number): number {
  const qx = x / CLOUDS.unitM;
  const qz = z / CLOUDS.unitM;
  const big = sampleNoise(noise, size, qx / NOISE_REPEAT, qz / NOISE_REPEAT, 0);
  const [c, s] = CLOUDS.fineTurn;
  const k = CLOUDS.fineScale / NOISE_REPEAT;
  const fine = sampleNoise(noise, size, (c * qx - s * qz) * k + CLOUDS.fineOffset, (s * qx + c * qz) * k + CLOUDS.fineOffset, 1);
  return big * CLOUDS.bigShare + fine * CLOUDS.fineShare;
}

/** Optical thickness of the layer for a noise value: nothing below the threshold, rising smoothly to the full thickness. */
export function thicknessOf(field: number, shape: CloudShape): number {
  const d = Math.min(Math.max((field - shape.threshold) * shape.sharpness, 0), 1);
  return d * d * (3 - 2 * d) * shape.thickness;
}

/** The share of direct light that gets through cloud of a thickness. */
export function directThrough(thickness: number): number {
  return Math.exp(-thickness * CLOUDS.shadowPerThickness);
}

/**
 * For the layer's noise, the value below which a given share of the sky lies. Worked out once
 * from the noise itself, so "half covered" is half covered whatever the noise looks like.
 */
export function fieldQuantiles(noise: Uint8Array, size: number, samples = 20_000): (share: number) => number {
  const values = new Float32Array(samples);
  // A lattice turned by the golden ratio covers the sheet evenly without lining up with the noise.
  const span = CLOUDS.unitM * NOISE_REPEAT;
  for (let i = 0; i < samples; i++) {
    values[i] = cloudFieldAt(noise, size, ((i * 0.618_033_988_75) % 1) * span, ((i + 0.5) / samples) * span);
  }
  values.sort();
  return (share) => {
    const at = Math.min(Math.max(share, 0), 1) * (samples - 1);
    const low = Math.floor(at);
    const a = values[low] ?? 0;
    const b = values[Math.min(low + 1, samples - 1)] ?? a;
    return a + (b - a) * (at - low);
  };
}

/** The optical thickness at which a cloud hides most of the sky behind it. */
export const HIDES = 0.9;

const smooth = (from: number, to: number, value: number): number => {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * The layer for an amount of cover.
 * @param cover 0 clear to 1 overcast
 * @param rain 0 dry to 1 a downpour: rain clouds are thicker and darker
 * @param quantile from `fieldQuantiles`
 */
export function cloudShape(cover: number, rain: number, quantile: (share: number) => number): CloudShape {
  const c = Math.min(Math.max(cover, 0), 1);
  if (c < 0.02) return { threshold: 1, sharpness: 1, thickness: 0 };
  // Scattered clouds have firm edges.
  const firm = 0.08 + 0.12 * c;
  const thickness = 6 + 26 * c * c + 30 * Math.min(Math.max(rain, 0), 1);
  // A point counts as covered once the cloud over it hides most of what is behind: a thickness
  // of `HIDES`. That is reached this far up the soft edge (the smooth step, turned inside out).
  const reached = 0.5 - Math.sin(Math.asin(1 - 2 * Math.min(HIDES / thickness, 1)) / 3);
  const broken = quantile(1 - c) - firm * reached;
  // A full deck is a soft, mottled sheet: the whole range of the noise is spread over the upper
  // half of the soft edge, so there is no gap anywhere but thicker and thinner places everywhere.
  const lowest = quantile(0.01);
  const soft = (quantile(0.99) - lowest) / 0.55;
  const deck = lowest - soft * 0.45;
  const full = smooth(0.8, 1, c);
  const edge = firm + (soft - firm) * full;
  return { threshold: broken + (deck - broken) * full, sharpness: 1 / edge, thickness };
}

/** The share of direct light reaching the ground on average over the whole sheet. */
export function meanDirect(shape: CloudShape, quantile: (share: number) => number): number {
  if (shape.thickness <= 0) return 1;
  let sum = 0;
  const steps = 64;
  for (let i = 0; i < steps; i++) sum += directThrough(thicknessOf(quantile((i + 0.5) / steps), shape));
  return sum / steps;
}

const glsl = (value: number): string => (Number.isInteger(value) ? `${value}.0` : String(value));

/**
 * The same layer for the shaders. Needs `uNoise` declared before it.
 *   cloudThickness(p): optical thickness over a point of the layer (metres, x east and z south)
 *   cloudShadow(worldPos, towardsLight): share of direct light reaching a point on the ground
 *   cloudDistance(height, up): metres along a ray to the layer, from a height, for a ray whose
 *     upward part is `up`; the layer curves with the Earth, so it meets the horizon instead of
 *     running on for ever
 */
export const CLOUD_FIELD = /* glsl */ `
uniform vec4 uCloudShape;   // x: noise above this is cloud, y: 1 / width of the soft edge, z: thickness of the densest cloud (0: none), w: height of the layer (m)
uniform vec2 uCloudDrift;   // how far the wind has carried the layer, in metres

float cloudField(vec2 p) {
  vec2 q = (p + uCloudDrift) / ${glsl(CLOUDS.unitM)};
  float big = texture(uNoise, q / ${glsl(NOISE_REPEAT)}).r;
  vec2 turned = vec2(${glsl(CLOUDS.fineTurn[0])} * q.x - ${glsl(CLOUDS.fineTurn[1])} * q.y, ${glsl(CLOUDS.fineTurn[1])} * q.x + ${glsl(CLOUDS.fineTurn[0])} * q.y);
  float fine = texture(uNoise, turned * ${glsl(CLOUDS.fineScale / NOISE_REPEAT)} + ${glsl(CLOUDS.fineOffset)}).g;
  return big * ${glsl(CLOUDS.bigShare)} + fine * ${glsl(CLOUDS.fineShare)};
}

float cloudThicknessOf(float field) {
  float d = clamp((field - uCloudShape.x) * uCloudShape.y, 0.0, 1.0);
  return d * d * (3.0 - 2.0 * d) * uCloudShape.z;
}

float cloudThickness(vec2 p) {
  return cloudThicknessOf(cloudField(p));
}

float cloudShadow(vec3 worldPos, vec3 towardsLight) {
  if (uCloudShape.z <= 0.0) return 1.0;
  // Where the ray from here to the light passes through the layer. A very low light would put
  // that tens of kilometres away; it is held to a slant the layer can answer for.
  vec2 p = worldPos.xz + towardsLight.xz * ((uCloudShape.w - worldPos.y) / max(towardsLight.y, 0.14));
  return exp(-cloudThickness(p) * ${glsl(CLOUDS.shadowPerThickness)});
}

float cloudDistance(float height, float up) {
  const float EARTH = 6371000.0;
  float h = max(uCloudShape.w - height, 1.0);
  return h * (2.0 + h / EARTH) / (up + sqrt(up * up + (2.0 * h + h * h / EARTH) / EARTH));
}
`;
