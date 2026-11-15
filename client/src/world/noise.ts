// Smooth noise as numbers: the shaders read it as a texture, and the few sums that must agree
// with the shaders on the CPU (is the rider under a cloud?) read the very same numbers here.

/** Width and height of the noise, in texels. It repeats beyond that. */
export const NOISE_SIZE = 512;
/** The shaders' `fbm(p)` repeats every this many units of `p`; one unit is the size of its largest lumps. */
export const NOISE_REPEAT = 64;

/**
 * Four octaves of smooth noise, repeating every `NOISE_REPEAT` units, as bytes: red, green, blue
 * and alpha are four independent patterns. Values run 0 to about 0.94 of 255. Always the same numbers.
 */
export function noiseData(size = NOISE_SIZE): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  let seed = 20261115;
  const random = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const sums = new Float32Array(size * size * 4);
  for (let channel = 0; channel < 4; channel++) {
    let amplitude = 0.5;
    for (let cells = NOISE_REPEAT; cells <= size; cells *= 2) {
      const lattice = Float32Array.from({ length: cells * cells }, random);
      const scale = cells / size;
      for (let y = 0; y < size; y++) {
        const fy = y * scale;
        const y0 = Math.floor(fy);
        const ty = fy - y0;
        const sy = ty * ty * (3 - 2 * ty);
        for (let x = 0; x < size; x++) {
          const fx = x * scale;
          const x0 = Math.floor(fx);
          const tx = fx - x0;
          const sx = tx * tx * (3 - 2 * tx);
          const at = (i: number, j: number): number => lattice[(j % cells) * cells + (i % cells)] ?? 0;
          const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
          const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
          const index = (y * size + x) * 4 + channel;
          sums[index] = (sums[index] ?? 0) + (top + (bottom - top) * sy) * amplitude;
        }
      }
      amplitude *= 0.5;
    }
  }
  for (let i = 0; i < sums.length; i++) data[i] = Math.round(Math.min((sums[i] ?? 0) * 255, 255));
  return data;
}

/**
 * Reads the noise as a shader does with `texture(uNoise, uv)` at full detail: 0 to 1, smoothly
 * between texels, repeating.
 * @param channel 0 red, 1 green, 2 blue, 3 alpha
 */
export function sampleNoise(data: Uint8Array, size: number, u: number, v: number, channel: number): number {
  const x = u * size - 0.5;
  const y = v * size - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const wrap = (i: number): number => ((i % size) + size) % size;
  const at = (i: number, j: number): number => (data[(wrap(j) * size + wrap(i)) * 4 + channel] ?? 0) / 255;
  const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
  const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
  return top + (bottom - top) * ty;
}
