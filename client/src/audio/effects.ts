// The sound effects: the air, the bike and the place.
//
// Almost everything is noise, shaped. Two stretches of noise are made when the sound starts and
// played in loops through filters; the ride moves the filters and the loudness. Nothing is made
// while riding: `update` only steers what is already there, so it costs the same every frame and
// leaves nothing for the garbage collector.
//
// Sounds that are not needed (rain on a dry day, crickets at noon) are taken out of the graph
// altogether, because a browser still does the arithmetic for a sound playing at zero volume.

import { birdPhrase } from "./birds";
import { glide } from "./glide";
import {
  airSpeedMps,
  approach,
  birdActivity,
  chainBrightnessHz,
  chainLevel,
  chainMeshHz,
  clamp01,
  crankRpm,
  exposure,
  freewheelLevel,
  freewheelTickHz,
  gustDepth,
  highlandLevel,
  insectLevel,
  pedalling,
  rainDropLevel,
  rainHissLevel,
  seaLevel,
  strokeDepth,
  strokeHz,
  tyreCentreHz,
  tyreLevel,
  wetSprayLevel,
  windCutoffHz,
  windLevel,
} from "./mappings";
import { createSurf, createWander } from "./modulators";
import { cricketLoop, loopable, pinkNoise, rainDrops, whiteNoise } from "./noise";
import type { Random } from "./random";
import type { RideSoundState } from "./types";

export type EffectName = "wind" | "tyres" | "spray" | "chain" | "freewheel" | "sea" | "birds" | "insects" | "highland" | "rainHiss" | "rainDrops";

export interface Effects {
  /** Steers every sound to match the ride. `nowS` is the audio clock. */
  update(state: RideSoundState, dtS: number, nowS: number): void;
  /** Stops every source at this time on the audio clock. */
  stop(atS: number): void;
  /** The loudness setting of each sound: for tests, and for a developer's readout. */
  readonly levels: Readonly<Record<EffectName, AudioParam>>;
}

/**
 * The mix: how loud each sound is at its fullest, as a gain on noise of loudness {@link NOISE_RMS}.
 * Set by measuring renders: riding the flat at 30 km/h the effects are as loud as the music, the
 * air and the tyres lead, the drivetrain can be picked out above them, and the place (sea, birds,
 * insects) sits under the bike.
 */
const MIX = {
  wind: 0.92,
  tyres: 0.5,
  tyreHum: 0.55,
  spray: 0.3,
  chain: 0.4,
  chainPurr: 0.05,
  freewheel: 0.2,
  seaRoar: 0.3,
  seaWash: 0.5,
  birds: 0.12,
  /** The birds are outdoors: a little of the hall puts them at a distance, more would put them indoors. */
  birdsEcho: 0.3,
  insects: 0.07,
  highland: 1.1,
  rainHiss: 0.22,
  rainPatter: 0.3,
  rainDrops: 0.2,
} as const;

const NOISE_RMS = 0.25;
/** How quickly loudness follows the ride. Short enough to feel immediate, long enough not to click. */
const LEVEL_TAU_S = 0.08;
/** Filters move a little slower: a filter swept fast has a sound of its own. */
const TONE_TAU_S = 0.12;
/** The place (coast, rain, night, wind) is eased in the engine too, so even a sudden change of weather fades in. */
const PLACE_TAU_S = 1.5;
/** A faded-out sound stays in the graph this long, so its fade is over before it is removed. */
const SLEEP_AFTER_S = 3;

/** A sound that can be taken out of the graph while it is silent. */
interface Layer {
  readonly node: AudioNode;
  readonly to: readonly AudioNode[];
  awake: boolean;
  silentForS: number;
}

function finite(x: number | null | undefined): number {
  return typeof x === "number" && Number.isFinite(x) ? x : 0;
}

export function createEffects(ctx: BaseAudioContext, random: Random, out: AudioNode, space: AudioNode): Effects {
  const rate = ctx.sampleRate;
  const sources: AudioScheduledSourceNode[] = [];

  // ---- The raw material ----
  const stereo = (left: Float32Array, right: Float32Array): AudioBuffer => {
    const buffer = ctx.createBuffer(2, left.length, rate);
    buffer.getChannelData(0).set(left);
    buffer.getChannelData(1).set(right);
    return buffer;
  };
  const mono = (samples: Float32Array): AudioBuffer => {
    const buffer = ctx.createBuffer(1, samples.length, rate);
    buffer.getChannelData(0).set(samples);
    return buffer;
  };
  // Different in each ear, as wind and water are. The lengths share no factor, so the loops only
  // line up again after hours.
  const blend = Math.round(rate * 0.25);
  const pinkLength = Math.round(rate * 9.3) + blend;
  const pink = stereo(loopable(pinkNoise(random, pinkLength, NOISE_RMS), blend), loopable(pinkNoise(random, pinkLength, NOISE_RMS), blend));
  const whiteLength = Math.round(rate * 4.7);
  const white = stereo(whiteNoise(random, whiteLength, NOISE_RMS), whiteNoise(random, whiteLength, NOISE_RMS));

  /**
   * One player of a loop. Each sound has its own, starting somewhere else in the loop and running
   * at its own speed, so no two sounds are ever made from the same stretch of noise at once.
   */
  const loop = (buffer: AudioBuffer, speed = 1): AudioBufferSourceNode => {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = speed;
    source.start(0, random.next() * buffer.duration * 0.9);
    sources.push(source);
    return source;
  };
  const oscillator = (type: OscillatorType, hz: number): OscillatorNode => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = hz;
    osc.start(0);
    sources.push(osc);
    return osc;
  };
  const filter = (type: BiquadFilterType, hz: number, q = 0.7): BiquadFilterNode => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    // Worked out once per block of samples instead of for every sample: a filter that is always
    // gliding otherwise costs several times as much, and a block is far too short to hear as a step.
    node.frequency.automationRate = "k-rate";
    node.frequency.value = hz;
    node.Q.value = q;
    return node;
  };
  const gain = (value: number): GainNode => {
    const node = ctx.createGain();
    node.gain.value = value;
    return node;
  };
  const panned = (pan: number): StereoPannerNode => {
    const node = ctx.createStereoPanner();
    node.pan.value = pan;
    return node;
  };
  const layer = (node: AudioNode, to: readonly AudioNode[]): Layer => ({ node, to, awake: false, silentForS: SLEEP_AFTER_S });
  /** Puts a sound in the graph while it is wanted, and takes it out a little after it has gone quiet. */
  const wake = (sound: Layer, level: number, dtS: number): void => {
    if (level > 1e-4) {
      sound.silentForS = 0;
      if (!sound.awake) {
        for (const to of sound.to) sound.node.connect(to);
        sound.awake = true;
      }
    } else if (sound.awake) {
      sound.silentForS += dtS;
      if (sound.silentForS >= SLEEP_AFTER_S) {
        for (const to of sound.to) sound.node.disconnect(to);
        sound.awake = false;
      }
    }
  };

  // ---- The air past the ears: dark noise that opens up with speed ----
  const windTone = filter("lowpass", 300, 0.5);
  const windGain = gain(0);
  // Below this is only rumble: it eats headroom and no laptop speaker plays it.
  loop(pink).connect(windTone).connect(filter("highpass", 70)).connect(windGain).connect(out);
  const windLevelTo = glide(windGain.gain, LEVEL_TAU_S, 0);
  const windToneTo = glide(windTone.frequency, TONE_TAU_S, 300);
  const slowGust = createWander(random.fork());
  const quickGust = createWander(random.fork());

  // ---- Tyres on asphalt: a band of hiss, and a hum underneath ----
  const tyreTone = filter("bandpass", 900, 0.9);
  const tyreGain = gain(0);
  loop(white).connect(tyreTone).connect(tyreGain).connect(out);
  const humTone = filter("lowpass", 120, 0.7);
  const humGain = gain(0);
  loop(pink, 0.43).connect(humTone).connect(filter("highpass", 55)).connect(humGain).connect(out);
  const tyreLevelTo = glide(tyreGain.gain, LEVEL_TAU_S, 0);
  const tyreToneTo = glide(tyreTone.frequency, TONE_TAU_S, 900);
  const humLevelTo = glide(humGain.gain, LEVEL_TAU_S, 0);
  const humToneTo = glide(humTone.frequency, TONE_TAU_S, 120);
  const roadTexture = createWander(random.fork());

  // ---- The chain: a whirr that pulses with each pedal stroke, and the purr of links on teeth ----
  const chainOut = gain(1);
  const drivetrain = layer(chainOut, [out]);
  const chainTone = filter("bandpass", 2000, 1.4);
  const chainGain = gain(0);
  loop(pink, 1.31).connect(chainTone).connect(chainGain).connect(chainOut);
  // The two oscillators do not make sound themselves: they swell and dip the whirr's loudness.
  const meshWobble = oscillator("sine", 60);
  const meshDepth = gain(0);
  meshWobble.connect(meshDepth).connect(chainGain.gain);
  const strokeWobble = oscillator("sine", 3);
  const strokeSwing = gain(0);
  strokeWobble.connect(strokeSwing).connect(chainGain.gain);
  const purr = oscillator("sawtooth", 60);
  const purrGain = gain(0);
  purr.connect(filter("bandpass", 900, 0.8)).connect(purrGain).connect(chainOut);
  const chainLevelTo = glide(chainGain.gain, LEVEL_TAU_S, 0);
  const chainToneTo = glide(chainTone.frequency, TONE_TAU_S, 2000);
  const meshDepthTo = glide(meshDepth.gain, LEVEL_TAU_S, 0);
  const strokeSwingTo = glide(strokeSwing.gain, LEVEL_TAU_S, 0);
  const purrLevelTo = glide(purrGain.gain, LEVEL_TAU_S, 0);
  const meshHzTo = glide(meshWobble.frequency, TONE_TAU_S, 60);
  const purrHzTo = glide(purr.frequency, TONE_TAU_S, 60);
  const strokeHzTo = glide(strokeWobble.frequency, TONE_TAU_S, 3);

  // ---- The freewheel: one sharp edge per click, rung through the hub's own tone ----
  // A sawtooth has one sudden step in every cycle. The high-pass filter keeps only the step, a
  // click, and the two narrow filters make each click ring like a small piece of metal. The
  // clicks' rate can then glide with the wheel while their tone stays put.
  const tick = oscillator("sawtooth", 10);
  const tickEdge = filter("highpass", 1800, 0.7);
  const freewheelGain = gain(0);
  tick.connect(tickEdge);
  tickEdge.connect(filter("bandpass", 3100, 5)).connect(freewheelGain);
  const upperRing = gain(0.6);
  tickEdge.connect(filter("bandpass", 5400, 4)).connect(upperRing).connect(freewheelGain);
  const freewheel = layer(freewheelGain, [out]);
  const freewheelLevelTo = glide(freewheelGain.gain, LEVEL_TAU_S, 0);
  const tickHzTo = glide(tick.frequency, 0.05, 10);
  const flutter = createWander(random.fork());

  // ---- The sea: a steady roar far off, and waves breaking to either side ----
  const seaOut = gain(0);
  // Slowed noise is heavy with rumble too deep to hear as water; it would only use up headroom.
  const seaClear = filter("highpass", 80);
  seaOut.connect(seaClear);
  const sea = layer(seaClear, [out]);
  loop(pink, 0.55).connect(filter("lowpass", 380, 0.6)).connect(gain(MIX.seaRoar)).connect(seaOut);
  const wave = (pan: number, speed: number) => {
    const tone = filter("lowpass", 500, 0.6);
    const level = gain(0);
    loop(pink, speed).connect(tone).connect(level).connect(panned(pan)).connect(seaOut);
    return { surf: createSurf(random.fork()), levelTo: glide(level.gain, 0.15, 0), toneTo: glide(tone.frequency, 0.15, 500) };
  };
  const waveLeft = wave(-0.5, 0.83);
  const waveRight = wave(0.45, 0.91);
  const seaLevelTo = glide(seaOut.gain, LEVEL_TAU_S, 0);

  // ---- Birds: two voices, each a pure tone whose pitch and loudness are written note by note ----
  const birdsOut = gain(0);
  const birdsEcho = gain(MIX.birdsEcho);
  birdsEcho.connect(space);
  const birds = layer(birdsOut, [out, birdsEcho]);
  const birdVoice = () => {
    const tone = oscillator("sine", 3000);
    const envelope = gain(0);
    const place = panned(0);
    tone.connect(envelope).connect(place).connect(birdsOut);
    return { hz: tone.frequency, level: envelope.gain, pan: place.pan };
  };
  const birdVoices = [birdVoice(), birdVoice()] as const;
  const birdsLevelTo = glide(birdsOut.gain, 0.4, 0);
  const birdRandom = random.fork();
  let birdWaitS = birdRandom.range(2, 6);
  let nextBird = 0;
  // Set before a phrase is made up, so the function that writes its notes needs no new closure.
  let singer: (typeof birdVoices)[number] = birdVoices[0];
  let phraseAtS = 0;
  let phraseLevel = 0;
  const writeSyllable = (atS: number, lastsS: number, fromHz: number, toHz: number, level: number): void => {
    const from = phraseAtS + atS;
    const peak = level * phraseLevel;
    singer.hz.setValueAtTime(fromHz, from);
    singer.hz.exponentialRampToValueAtTime(toHz, from + lastsS);
    // Each note swells in and dies to nothing: no click at either end.
    singer.level.setValueAtTime(0, from);
    singer.level.linearRampToValueAtTime(peak, from + Math.min(0.012, lastsS * 0.3));
    singer.level.linearRampToValueAtTime(peak * 0.6, from + lastsS * 0.7);
    singer.level.linearRampToValueAtTime(0, from + lastsS);
  };

  // ---- Insects: two crickets and the shimmer of many more, far off ----
  const insectsOut = gain(0);
  const insects = layer(insectsOut, [out]);
  const insectRandom = random.fork();
  loop(mono(cricketLoop(insectRandom, rate, { carrierHz: 4300, chirpsPerSecond: 2.1, pulses: 3, pulseHz: 54, chirps: 13 })))
    .connect(panned(-0.55))
    .connect(insectsOut);
  loop(mono(cricketLoop(insectRandom, rate, { carrierHz: 4850, chirpsPerSecond: 1.63, pulses: 4, pulseHz: 61, chirps: 11 })))
    .connect(gain(0.7))
    .connect(panned(0.5))
    .connect(insectsOut);
  loop(white, 0.97).connect(filter("bandpass", 6200, 7)).connect(gain(1.4)).connect(insectsOut);
  const insectsLevelTo = glide(insectsOut.gain, 0.4, 0);

  // ---- Wind over open ground: a hollow, wandering moan with a thin whistle on top ----
  const highOut = gain(0);
  const highland = layer(highOut, [out]);
  const highNoise = loop(pink, 0.7);
  const moan = filter("bandpass", 450, 1.8);
  highNoise.connect(moan).connect(highOut);
  const whistle = filter("bandpass", 1150, 9);
  highNoise.connect(whistle).connect(gain(0.3)).connect(highOut);
  const highLevelTo = glide(highOut.gain, 0.2, 0);
  const moanTo = glide(moan.frequency, 0.3, 450);
  const whistleTo = glide(whistle.frequency, 0.3, 1150);
  const highGust = createWander(random.fork());
  const moanDrift = createWander(random.fork());
  const whistleDrift = createWander(random.fork());

  // ---- Rain: a hiss off the road, a patter, single drops on the rider, and spray from the tyres ----
  const rainOut = gain(1);
  const rain = layer(rainOut, [out]);
  const hissGain = gain(0);
  const hissNoise = loop(white, 1.07);
  hissNoise.connect(filter("highpass", 2500, 0.6)).connect(filter("lowpass", 9000, 0.6)).connect(hissGain).connect(rainOut);
  const patterGain = gain(0);
  loop(pink, 1.7).connect(filter("bandpass", 1400, 0.6)).connect(patterGain).connect(rainOut);
  const dropsGain = gain(0);
  const dropRandom = random.fork();
  // Two loops of drops of unlike length: together they do not repeat for minutes.
  const dropsA = rainDrops(dropRandom, rate, 7.3, 9);
  const dropsB = rainDrops(dropRandom, rate, 5.9, 6);
  loop(stereo(dropsA[0], dropsA[1])).connect(dropsGain);
  loop(stereo(dropsB[0], dropsB[1]), 1.12).connect(dropsGain);
  dropsGain.connect(rainOut);
  const sprayGain = gain(0);
  hissNoise.connect(filter("highpass", 3500, 0.7)).connect(sprayGain).connect(rainOut);
  const hissLevelTo = glide(hissGain.gain, 0.2, 0);
  const patterLevelTo = glide(patterGain.gain, 0.2, 0);
  const dropsLevelTo = glide(dropsGain.gain, 0.2, 0);
  const sprayLevelTo = glide(sprayGain.gain, LEVEL_TAU_S, 0);

  // The place as the sound hears it: eased, so weather and nightfall never arrive as a step.
  let placed = false;
  let coast = 0;
  let wet = 0;
  let night = 0;
  let wind = 0;
  let exposed = 0;
  let pedal = 0;

  return {
    levels: {
      wind: windGain.gain,
      tyres: tyreGain.gain,
      spray: sprayGain.gain,
      chain: chainGain.gain,
      freewheel: freewheelGain.gain,
      sea: seaOut.gain,
      birds: birdsOut.gain,
      insects: insectsOut.gain,
      highland: highOut.gain,
      rainHiss: hissGain.gain,
      rainDrops: dropsGain.gain,
    },

    update(state, dtS, nowS) {
      const dt = dtS > 0 ? Math.min(dtS, 0.1) : 0;
      const speed = Math.min(Math.max(finite(state.speedMps), 0), 40);
      const powerW = state.powerW === null ? null : Math.min(Math.max(finite(state.powerW), 0), 2500);
      const rpm = Math.min(crankRpm(state.cadenceRpm === null ? null : finite(state.cadenceRpm), powerW), 220);
      const altitude = state.altitude === undefined ? undefined : finite(state.altitude);
      if (placed) {
        coast = approach(coast, clamp01(state.coast), dt, PLACE_TAU_S);
        wet = approach(wet, clamp01(state.rain), dt, PLACE_TAU_S);
        night = approach(night, clamp01(state.night), dt, PLACE_TAU_S);
        wind = approach(wind, Math.min(Math.max(finite(state.windMps), 0), 40), dt, PLACE_TAU_S);
        exposed = approach(exposed, exposure(coast, altitude), dt, PLACE_TAU_S);
        pedal = approach(pedal, pedalling(rpm), dt, 0.25);
      } else {
        // The first reading is where the rider is: nothing to ease from.
        placed = true;
        coast = clamp01(state.coast);
        wet = clamp01(state.rain);
        night = clamp01(state.night);
        wind = Math.min(Math.max(finite(state.windMps), 0), 40);
        exposed = exposure(coast, altitude);
        pedal = pedalling(rpm);
      }

      // The air.
      const air = airSpeedMps(speed, wind);
      const gust = gustDepth(wind) * (0.65 * slowGust.step(dt * 0.11) + 0.35 * quickGust.step(dt * 0.5));
      windLevelTo.to(MIX.wind * windLevel(air) * (1 + gust), nowS);
      windToneTo.to(windCutoffHz(air) * (1 + 0.35 * gust), nowS);

      // The tyres. A wet road hisses more.
      const rolling = tyreLevel(speed) * (1 + 0.12 * roadTexture.step(dt * 1.3));
      tyreLevelTo.to(MIX.tyres * rolling * (1 + 0.4 * wet), nowS);
      tyreToneTo.to(tyreCentreHz(speed), nowS);
      humLevelTo.to(MIX.tyreHum * rolling, nowS);
      humToneTo.to(110 + 9 * speed, nowS);

      // The drivetrain. Only one of its halves sounds at a time, so only one is kept running.
      const chain = MIX.chain * chainLevel(rpm, powerW);
      wake(drivetrain, chain, dt);
      chainLevelTo.to(chain, nowS);
      chainToneTo.to(chainBrightnessHz(powerW), nowS);
      // The swings stay smaller than the whirr itself, so its loudness never goes below nothing.
      meshDepthTo.to(chain * 0.3, nowS);
      strokeSwingTo.to(chain * strokeDepth(powerW), nowS);
      purrLevelTo.to(MIX.chainPurr * chainLevel(rpm, powerW), nowS);
      if (rpm > 20) {
        // Below this the chain is silent anyway; holding the rate avoids a swoop down to nothing.
        meshHzTo.to(chainMeshHz(rpm), nowS);
        purrHzTo.to(chainMeshHz(rpm), nowS);
        strokeHzTo.to(strokeHz(rpm), nowS);
      }
      const ticking = freewheelLevel(speed, pedal);
      wake(freewheel, ticking, dt);
      freewheelLevelTo.to(MIX.freewheel * ticking * (1 + 0.15 * flutter.step(dt * 2)), nowS);
      tickHzTo.to(Math.max(freewheelTickHz(speed), 1), nowS);

      // The sea.
      const shore = seaLevel(coast);
      wake(sea, shore, dt);
      seaLevelTo.to(shore, nowS);
      waveLeft.surf.step(dt);
      waveRight.surf.step(dt);
      waveLeft.levelTo.to(MIX.seaWash * waveLeft.surf.level, nowS);
      waveLeft.toneTo.to(350 + 2900 * Math.pow(waveLeft.surf.level, 1.5), nowS);
      waveRight.levelTo.to(MIX.seaWash * waveRight.surf.level, nowS);
      waveRight.toneTo.to(350 + 2900 * Math.pow(waveRight.surf.level, 1.5), nowS);

      // Birds.
      const singing = birdActivity(night, wet);
      wake(birds, singing, dt);
      birdsLevelTo.to(MIX.birds * singing, nowS);
      if (singing > 0.05) {
        birdWaitS -= dt;
        if (birdWaitS <= 0) {
          singer = birdVoices[nextBird]!;
          nextBird = (nextBird + 1) % birdVoices.length;
          phraseAtS = nowS + 0.05;
          // Some birds are near, most are far.
          phraseLevel = 0.25 + 0.75 * Math.pow(birdRandom.next(), 2);
          singer.pan.setValueAtTime(birdRandom.range(-0.8, 0.8), phraseAtS);
          const lastsS = birdPhrase(birdRandom, writeSyllable);
          // Sparse: a phrase every several seconds, fewer as the light goes.
          birdWaitS = lastsS + birdRandom.range(3, 14) / (0.4 + 0.6 * singing);
        }
      }

      // Insects.
      const chirping = insectLevel(night, wet);
      wake(insects, chirping, dt);
      insectsLevelTo.to(MIX.insects * chirping, nowS);

      // The high ground.
      const blowing = highlandLevel(exposed, wind);
      wake(highland, blowing, dt);
      highLevelTo.to(MIX.highland * blowing * (0.75 + 0.4 * highGust.step(dt * 0.16)), nowS);
      moanTo.to(470 + 200 * moanDrift.step(dt * 0.09), nowS);
      whistleTo.to(1200 + 320 * whistleDrift.step(dt * 0.13), nowS);

      // Rain.
      wake(rain, wet, dt);
      hissLevelTo.to(MIX.rainHiss * rainHissLevel(wet), nowS);
      patterLevelTo.to(MIX.rainPatter * rainHissLevel(wet), nowS);
      dropsLevelTo.to(MIX.rainDrops * rainDropLevel(wet), nowS);
      sprayLevelTo.to(MIX.spray * wetSprayLevel(speed, wet), nowS);
    },

    stop(atS) {
      for (const source of sources) source.stop(atS);
    },
  };
}
