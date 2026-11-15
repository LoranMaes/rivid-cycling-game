// The raw material of the effects, made once when the sound starts: noise to be filtered into wind,
// tyres, sea and rain; a room's echo for distance; and two short patterns (rain drops, crickets)
// that are cheaper to draw once into a loop than to build from nodes.
//
// Everything here is plain arithmetic into arrays, so it can be tested without a browser.

import type { Random } from "./random";

function scaleToRms(samples: Float32Array, rms: number): void {
  let mean = 0;
  for (let i = 0; i < samples.length; i++) mean += samples[i]!;
  mean /= samples.length;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]! - mean;
    samples[i] = s;
    sum += s * s;
  }
  const gain = rms / Math.sqrt(sum / samples.length || 1);
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]! * gain;
    // The rare peak beyond full scale is held there; too rare to hear in noise.
    samples[i] = s > 1 ? 1 : s < -1 ? -1 : s;
  }
}

/** Noise with equal energy at every frequency: the bright hiss. */
export function whiteNoise(random: Random, length: number, rms: number): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = random.next() * 2 - 1;
  scaleToRms(out, rms);
  return out;
}

/**
 * Noise with equal energy in every octave: the natural starting point for wind and water, which
 * filtered white noise only reaches with steeper filters. (Paul Kellet's filter.)
 */
export function pinkNoise(random: Random, length: number, rms: number): Float32Array {
  const out = new Float32Array(length);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  // The filter needs a moment to settle; those first samples are thrown away.
  const settle = 4000;
  for (let i = -settle; i < length; i++) {
    const white = random.next() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    if (i >= 0) out[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
  }
  scaleToRms(out, rms);
  return out;
}

/**
 * Makes a stretch of noise that can repeat without a tick where its end meets its start: the last
 * `fade` samples are dissolved into the first, and the result is that much shorter.
 */
export function loopable(source: Float32Array, fade: number): Float32Array {
  const length = source.length - fade;
  const out = source.slice(0, length);
  for (let i = 0; i < fade; i++) {
    // Equal power, because the two stretches are unrelated noise.
    const angle = (i / fade) * (Math.PI / 2);
    out[i] = source[i]! * Math.sin(angle) + source[length + i]! * Math.cos(angle);
  }
  return out;
}

/**
 * The echo of a wide open space, for the reverb: a burst of noise that dies away over `seconds`
 * and grows duller as it goes, as distance and air do to sound. Different in each ear, for width.
 * Each side carries an energy of 1, so the echo is as loud as what goes into it.
 */
export function impulseResponse(random: Random, sampleRate: number, seconds: number): [left: Float32Array, right: Float32Array] {
  const length = Math.round(sampleRate * seconds);
  const make = (): Float32Array => {
    const out = new Float32Array(length);
    const preDelay = Math.round(sampleRate * 0.012);
    const build = Math.round(sampleRate * 0.03);
    // Down by 60 dB a little before the end, so the cut at the end is into silence.
    const decay = -6.91 / (seconds * 0.85 * sampleRate);
    const fadeFrom = Math.floor(length * 0.9);
    let low = 0;
    let energy = 0;
    for (let i = preDelay; i < length; i++) {
      const t = (i - preDelay) / (length - preDelay);
      // The tail starts bright and closes down to a murmur.
      const cutoffHz = 9000 * Math.pow(1200 / 9000, t);
      const a = 1 - Math.exp((-2 * Math.PI * cutoffHz) / sampleRate);
      low += a * (random.next() * 2 - 1 - low);
      let envelope = Math.exp(decay * (i - preDelay));
      if (i - preDelay < build) envelope *= (i - preDelay) / build;
      if (i >= fadeFrom) envelope *= (length - 1 - i) / (length - 1 - fadeFrom);
      const s = low * envelope;
      out[i] = s;
      energy += s * s;
    }
    // A few separate early echoes, as off a rock face or a wall, before the wash.
    for (let k = 0; k < 6; k++) {
      const at = preDelay + Math.round(sampleRate * random.range(0.004, 0.07));
      const size = (random.chance(0.5) ? 1 : -1) * Math.sqrt(energy) * 0.18 * (1 - k / 8);
      energy += 2 * out[at]! * size + size * size;
      out[at] = out[at]! + size;
    }
    const gain = 1 / Math.sqrt(energy);
    for (let i = 0; i < length; i++) out[i] = out[i]! * gain;
    return out;
  };
  return [make(), make()];
}

/**
 * Single rain drops landing on the rider: mostly soft ticks on cloth, now and then a fuller tap on
 * the helmet, scattered in time and between the ears. Starts and ends in silence so it can repeat.
 */
export function rainDrops(random: Random, sampleRate: number, seconds: number, perSecond: number): [left: Float32Array, right: Float32Array] {
  const length = Math.round(sampleRate * seconds);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const count = Math.round(seconds * perSecond);
  for (let k = 0; k < count; k++) {
    const helmet = random.chance(0.3);
    const lastS = helmet ? random.range(0.02, 0.05) : random.range(0.006, 0.02);
    const from = Math.round(random.range(0.001, seconds - lastS - 0.001) * sampleRate);
    const samples = Math.round(lastS * sampleRate);
    // Most drops are small; a few are heavy.
    const size = 0.12 + 0.88 * Math.pow(random.next(), 3);
    const angle = random.range(0.1, 0.9) * (Math.PI / 2);
    const toneHz = random.range(700, 1900);
    let before = 0;
    for (let i = 0; i < samples && from + i < length - 1; i++) {
      const t = i / samples;
      // Sharp start, quick fade, and all the way to nothing by the end.
      const envelope = Math.exp(-5 * t) * (1 - t) * Math.min(i / 8, 1);
      const noise = random.next() * 2 - 1;
      // A tick is the noise's edge only; a tap adds the helmet's short ring.
      const s = helmet
        ? 0.55 * Math.sin((2 * Math.PI * toneHz * i) / sampleRate) + 0.45 * (noise - before)
        : 0.8 * (noise - before);
      before = noise;
      left[from + i] = left[from + i]! + s * envelope * size * Math.cos(angle);
      right[from + i] = right[from + i]! + s * envelope * size * Math.sin(angle);
    }
  }
  let top = 0;
  for (let i = 0; i < length; i++) top = Math.max(top, Math.abs(left[i]!), Math.abs(right[i]!));
  const gain = top > 0 ? 0.9 / top : 1;
  for (let i = 0; i < length; i++) {
    left[i] = left[i]! * gain;
    right[i] = right[i]! * gain;
  }
  return [left, right];
}

export interface Cricket {
  /** The pitch of its song. */
  carrierHz: number;
  chirpsPerSecond: number;
  /** Strokes of the wing in one chirp. */
  pulses: number;
  /** Strokes a second within a chirp. */
  pulseHz: number;
  /** How many chirps the loop holds before it repeats. */
  chirps: number;
}

/**
 * One cricket: bursts of a few quick pulses of a high, pure tone. No two chirps are quite alike in
 * strength, pitch or timing, so the loop does not sound stamped out. Silent at both ends.
 */
export function cricketLoop(random: Random, sampleRate: number, cricket: Cricket): Float32Array {
  const period = sampleRate / cricket.chirpsPerSecond;
  const out = new Float32Array(Math.round(cricket.chirps * period));
  const pulseSamples = Math.round((sampleRate / cricket.pulseHz) * 0.62);
  const pulseStep = sampleRate / cricket.pulseHz;
  for (let chirp = 0; chirp < cricket.chirps; chirp++) {
    const from = Math.round(chirp * period + period * random.range(0.01, 0.05));
    const strength = random.range(0.7, 1);
    const hz = cricket.carrierHz * random.range(0.995, 1.005);
    for (let pulse = 0; pulse < cricket.pulses; pulse++) {
      const start = from + Math.round(pulse * pulseStep);
      // The first stroke of a chirp is the weakest.
      const stroke = strength * (pulse === 0 ? 0.6 : 1);
      for (let i = 0; i < pulseSamples && start + i < out.length - 1; i++) {
        const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / pulseSamples);
        out[start + i] = stroke * window * Math.sin((2 * Math.PI * hz * i) / sampleRate);
      }
    }
  }
  return out;
}

/**
 * The last safeguard against clipping, as the curve of a wave shaper: levels up to three quarters
 * of full scale pass unchanged, and anything louder is bent over smoothly to stay under it.
 */
export function softClipCurve(points: number): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  const straight = 0.75;
  const ceiling = 0.97;
  for (let i = 0; i < points; i++) {
    const x = (i / (points - 1)) * 2 - 1;
    const size = Math.abs(x);
    const bent = size <= straight ? size : straight + (ceiling - straight) * Math.tanh((size - straight) / (ceiling - straight));
    curve[i] = Math.sign(x) * bent;
  }
  return curve;
}
