import type { RideSoundState } from "./types";
// From the ride to the sound: how loud, how bright and how fast each sound is for a given speed,
// cadence, effort and place.
//
// These are plain functions of numbers, kept apart from the audio nodes so they can be tested and
// tuned on their own. Levels are shapes from 0 to 1 (a few may pass 1 at extremes); the mix that
// turns a level into a loudness lives with the nodes.

export function clamp01(x: number): number {
  return x > 0 ? (x < 1 ? x : 1) : 0; // also turns NaN into 0
}

export function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/** 0 below `edge0`, 1 above `edge1`, easing between. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Moves `current` towards `target` so that a gap closes by 63% every `tauS` seconds, the same at
 * any frame rate.
 */
export function approach(current: number, target: number, dtS: number, tauS: number): number {
  return current + (target - current) * (1 - Math.exp(-dtS / tauS));
}

// ---- The air ----

/**
 * How fast the air passes the rider's ears. The direction of the wind against the road is not
 * known, so it counts as a crosswind: felt in full standing still, adding little at speed.
 */
export function airSpeedMps(speedMps: number, windMps: number): number {
  return Math.hypot(Math.max(speedMps, 0), 0.6 * Math.max(windMps, 0));
}

/** How strongly the rush of air is held back as it grows: 0 would let it run free. */
const WIND_BEND = 0.6;

/**
 * The rush of air is 1 at 60 km/h. At ordinary speeds it grows much faster than speed, as the
 * pressure on the ear does; towards the top it bends over and levels off near one and a half,
 * because a real descent's roar, kept up for minutes, is tiring and drowns out everything else.
 */
export function windLevel(airMps: number): number {
  const free = Math.pow(Math.min(Math.max(airMps, 0) / 16.7, 1.6), 1.7);
  return (free * (1 + WIND_BEND)) / (1 + WIND_BEND * free);
}

/** Faster air is not only louder but hisses higher. */
export function windCutoffHz(airMps: number): number {
  return 190 + 95 * Math.min(Math.max(airMps, 0), 40);
}

/** How deeply gusts swell and drop the rush, as a share of it. Still air only eddies a little. */
export function gustDepth(windMps: number): number {
  return 0.14 + 0.46 * clamp01(windMps / 12);
}

// ---- The tyres ----

/** The tyres' hiss on asphalt: 1 at 54 km/h, roughly in step with speed. */
export function tyreLevel(speedMps: number): number {
  return Math.pow(Math.min(Math.max(speedMps, 0) / 15, 1.5), 1.2);
}

/** The centre of the tyre hiss. */
export function tyreCentreHz(speedMps: number): number {
  return 750 + 65 * Math.min(Math.max(speedMps, 0), 30);
}

/** Water thrown up by the tyres: needs both a wet road and speed. */
export function wetSprayLevel(speedMps: number, rain: number): number {
  return Math.pow(clamp01(rain), 0.6) * clamp01(speedMps / 11);
}

// ---- The drivetrain ----

/** Teeth on the chainring: each tooth takes up one link of the chain per turn of the cranks. */
const CHAINRING_TEETH = 46;
const WHEEL_CIRCUMFERENCE_M = 2.1;
/** Clicks of the freewheel in one turn of the wheel. */
const FREEWHEEL_CLICKS = 24;
/** The cadence assumed when there is power but no cadence sensor. */
const ASSUMED_CADENCE_RPM = 85;

/**
 * How fast the cranks turn, 0 when coasting. A trainer without a cadence reading still reports
 * power, and power means the rider is pedalling: then a usual cadence is assumed, so the freewheel
 * does not tick under someone who is pushing.
 */
export function crankRpm(cadenceRpm: number | null, powerW: number | null): number {
  if (cadenceRpm !== null) return Math.max(cadenceRpm, 0);
  return powerW !== null && powerW > 15 ? ASSUMED_CADENCE_RPM : 0;
}

/** 0 coasting, 1 pedalling, easing between so a cadence near zero cannot flicker. */
export function pedalling(rpm: number): number {
  return smoothstep(8, 28, rpm);
}

/** Links of chain meeting the chainring each second: the pitch of the chain's purr. */
export function chainMeshHz(rpm: number): number {
  return (Math.max(rpm, 0) / 60) * CHAINRING_TEETH;
}

/** Pedal strokes a second: two to a turn of the cranks. */
export function strokeHz(rpm: number): number {
  return Math.max(rpm, 0) / 30;
}

/** The chain's whirr: there whenever the cranks turn, louder under load and at a quicker cadence. */
export function chainLevel(rpm: number, powerW: number | null): number {
  const load = clamp01((powerW ?? 120) / 380);
  return pedalling(rpm) * (0.35 + 0.65 * load) * (0.65 + 0.35 * clamp01(rpm / 110));
}

/** A chain under tension sounds harder: its tone rises with power. */
export function chainBrightnessHz(powerW: number | null): number {
  return 1700 + 1500 * clamp01((powerW ?? 120) / 450);
}

/** How strongly each pedal stroke shows in the chain's sound, as a share of it. */
export function strokeDepth(powerW: number | null): number {
  return 0.12 + 0.4 * clamp01((powerW ?? 120) / 450);
}

/** Clicks of the freewheel each second. */
export function freewheelTickHz(speedMps: number): number {
  return (Math.max(speedMps, 0) / WHEEL_CIRCUMFERENCE_M) * FREEWHEEL_CLICKS;
}

/**
 * The freewheel only ticks when the wheel outruns the cranks. It is clearest at a roll; on a fast
 * descent it eases back, where it would be a buzz the wind covers anyway.
 * @param pedal 0 coasting to 1 pedalling, from {@link pedalling}
 */
export function freewheelLevel(speedMps: number, pedal: number): number {
  return (1 - clamp01(pedal)) * smoothstep(0.4, 2.5, speedMps) * (1 - 0.5 * smoothstep(6, 18, speedMps));
}

// ---- The place ----

/** The sea carries a little way inland, then is gone. */
export function seaLevel(coast: number): number {
  return Math.pow(clamp01(coast), 1.6);
}

/** How much the birds sing: by day, and little in rain. */
export function birdActivity(night: number, rain: number): number {
  return (1 - smoothstep(0.2, 0.6, night)) * (1 - 0.85 * clamp01(rain * 1.5));
}

/** Crickets take over once it is properly dark. */
export function insectLevel(night: number, rain: number): number {
  return smoothstep(0.5, 0.95, night) * (1 - 0.7 * clamp01(rain));
}

/**
 * How open and high the ground is, 0 to 1. The island is a volcano, so without an altitude the
 * distance from the sea stands in for height.
 */
export function exposure(coast: number, altitude: number | undefined): number {
  return clamp01(altitude ?? smoothstep(0, 1, 1 - clamp01(coast)));
}

/** Wind over open ground, high on the mountain. There is always some air moving up there. */
export function highlandLevel(exposed: number, windMps: number): number {
  return smoothstep(0.35, 0.95, exposed) * (0.4 + 0.6 * clamp01(windMps / 12));
}

/** The steady hiss of rain on the road. */
export function rainHissLevel(rain: number): number {
  return Math.pow(clamp01(rain), 1.3);
}

/** Single drops on the helmet and jacket: the first thing heard in a shower. */
export function rainDropLevel(rain: number): number {
  const r = clamp01(rain);
  return smoothstep(0, 0.3, r) * (0.6 + 0.4 * r);
}

// ---- The music ----

/**
 * How much movement and brightness the music should have, 0 to 1: more when the rider works hard
 * for their own ability, or when the road goes up. Coasting and easy riding on the flat are calm.
 * @param ftpW the power the rider can hold for an hour
 */
export function musicIntensity(powerW: number | null, gradePct: number, ftpW: number): number {
  const effort = smoothstep(0.45, 1.1, (powerW ?? 0) / Math.max(ftpW, 50));
  const steep = smoothstep(2, 9, gradePct);
  // Either is enough by itself; together they do not add past 1.
  return 1 - (1 - effort) * (1 - 0.75 * steep);
}

/** Where the pad's filter sits: open when the music is intense, darker at night. */
export function padCutoffHz(intensity: number, night: number): number {
  return lerp(750, 2800, Math.pow(clamp01(intensity), 1.3)) * (1 - 0.35 * clamp01(night));
}

/** A slider's position to a gain. Squared, because loudness is heard in ratios: halfway sounds about half as loud. */
export function volumeToGain(volume: number): number {
  const v = clamp01(volume);
  return v * v;
}

/**
 * A paused ride as the sound hears it: the same place, with a bike that does not move and legs
 * that do not turn. Paused covers a rider who has not started pedalling yet and one who has the
 * menu open at speed; either way the sea, the wind and the birds go on, and only the bike is quiet.
 */
export function standingStill(state: RideSoundState): RideSoundState {
  return { ...state, speedMps: 0, cadenceRpm: 0, powerW: 0 };
}
