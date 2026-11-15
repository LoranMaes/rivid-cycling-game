// How the rider's own bike moves under them: the sway of pedalling, the bars following the road,
// the buzz of the surface. Numbers only, no drawing, so it can be tested by itself.
//
// It is on screen for hours, so everything here is small and smooth: nothing snaps, and nothing
// moves the horizon. Only the bike moves, a little, against a world that holds still.

/** What the cockpit is told every frame. */
export interface CockpitState {
  timeS: number;
  speedMps: number;
  cadenceRpm: number | null;
  powerW: number | null;
  heartRateBpm: number | null;
  gradePct: number;
  /** Radians per metre the road turns, positive to the right (as `RoutePoint.turn`). */
  turn: number;
  /** The lean of the rider's head, radians, positive to the right (as `CameraPose.rollRad`). */
  leanRad: number;
  paused: boolean;
}

const DEG = Math.PI / 180;

export const MOTION_LIMITS = {
  /** The bars never turn further than this, however tight the bend. */
  steerRad: 6 * DEG,
  /** The furthest the bike sways to either side under a rider out of the saddle. */
  rockRad: 2.6 * DEG,
  /** The furthest the bike leans beyond the rider's head in a bend. */
  leanRad: 7 * DEG,
  /** The most the surface shakes the bars up or down. */
  buzzM: 0.0006,
} as const;

/** Front axle to rear axle: with the bend's radius this gives the angle of the bars. */
const WHEELBASE_M = 1.0;
/** A 700x28 tyre, to its tread. */
export const WHEEL_RADIUS_M = 0.339;
/** Slower than this the legs are not really turning. */
const PEDALLING_RPM = 20;
/** A longer gap between frames than this is a stall, not motion; the rest of it is dropped. */
const LONGEST_STEP_S = 0.1;
/** Seconds for the bars to follow a change in the road, and for the rider to rise or sit. */
const STEER_EASE_S = 0.3;
const STAND_EASE_S = 0.7;
const AMPLITUDE_EASE_S = 0.5;
const LEAN_EASE_S = 0.35;
/**
 * The bike leans further than the head that is looking over it: this much of the head's lean again.
 * (In truth nearer twice; less is easier on the eye, since it moves the bars against the picture.)
 */
const LEAN_SHARE = 0.8;

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);
const smooth = (low: number, high: number, value: number): number => {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
};
const finite = (value: number | null): number => (value !== null && Number.isFinite(value) ? value : 0);

/**
 * 0 seated, 1 standing on the pedals. Riders stand when each pedal stroke is heavy: much power at a
 * low cadence. That is the force on the pedals, power divided by how fast the cranks turn.
 */
export function outOfSaddle(powerW: number | null, cadenceRpm: number | null): number {
  const cadence = finite(cadenceRpm);
  if (cadence < PEDALLING_RPM) return 0;
  const torqueNm = Math.max(finite(powerW), 0) / ((cadence * 2 * Math.PI) / 60);
  return smooth(42, 68, torqueNm);
}

/** How far the bike sways to each side with every turn of the cranks, in radians. */
export function rockAmplitudeRad(powerW: number | null, cadenceRpm: number | null): number {
  if (finite(cadenceRpm) < PEDALLING_RPM) return 0;
  // Without a power reading, assume an easy spin.
  const power = powerW === null ? 100 : Math.max(finite(powerW), 0);
  const seated = (0.18 + 0.55 * clamp(power / 380, 0, 1)) * DEG;
  const standing = outOfSaddle(power, cadenceRpm);
  return seated + (MOTION_LIMITS.rockRad - seated) * standing;
}

/** The angle of the bars for a bend, positive to the right: what a bike of this length needs to hold it. */
export function steerTargetRad(turn: number): number {
  if (!Number.isFinite(turn)) return 0;
  return clamp(Math.atan(WHEELBASE_M * turn), -MOTION_LIMITS.steerRad, MOTION_LIMITS.steerRad);
}

/** The surface's shake of the bars, metres up or down: a few quick ripples that never line up. */
export function buzzOffsetM(speedMps: number, timeS: number): number {
  const speed = Math.max(finite(speedMps), 0);
  if (speed === 0) return 0;
  const ripple = (Math.sin(timeS * 87.3) + Math.sin(timeS * 131.9 + 1.7) + Math.sin(timeS * 203.1 + 4.1)) / 3;
  return MOTION_LIMITS.buzzM * smooth(0, 12, speed) * ripple;
}

/** Where everything is at one moment. */
export interface Motion {
  /** The time of the last step, or `null` before the first. */
  timeS: number | null;
  /** How far the cranks and the front wheel have turned, radians. */
  crankRad: number;
  wheelRad: number;
  /** The bars about the steering axis, positive to the right. */
  steerRad: number;
  /** The bars' angle for the bend alone, before the pedal stroke's nudge. */
  steerEased: number;
  /** The bike's sway about the line where its tyres touch the road, positive to the right. */
  rockRad: number;
  /** The sway's reach, eased so a change of effort does not jerk it. */
  rockAmplitude: number;
  /** 0 seated to 1 out of the saddle, eased. */
  standing: number;
  /** The bike's lean beyond the head's, positive to the right. */
  leanRad: number;
  /** Up and down with each pedal stroke, and the surface's shake, in metres. */
  bobM: number;
  buzzM: number;
}

export function restMotion(): Motion {
  return { timeS: null, crankRad: 0, wheelRad: 0, steerRad: 0, steerEased: 0, rockRad: 0, rockAmplitude: 0, standing: 0, leanRad: 0, bobM: 0, buzzM: 0 };
}

/** The motion one frame on. While paused nothing changes but the clock, so the ride resumes without a jump. */
export function stepMotion(previous: Motion, state: CockpitState): Motion {
  const timeS = Number.isFinite(state.timeS) ? state.timeS : (previous.timeS ?? 0);
  if (state.paused || previous.timeS === null) return { ...previous, timeS };
  const dt = clamp(timeS - previous.timeS, 0, LONGEST_STEP_S);
  if (dt === 0) return { ...previous, timeS };
  /** How far a value moves towards its target in this step. */
  const ease = (seconds: number): number => 1 - Math.exp(-dt / seconds);

  const cadence = finite(state.cadenceRpm) >= PEDALLING_RPM ? finite(state.cadenceRpm) : 0;
  const speed = Math.max(finite(state.speedMps), 0);
  // The turning of the cranks is added up, not read off the clock, so a change of cadence never skips.
  const crankRad = previous.crankRad + ((cadence * 2 * Math.PI) / 60) * dt;
  const wheelRad = previous.wheelRad + (speed / WHEEL_RADIUS_M) * dt;

  const standing = previous.standing + (outOfSaddle(state.powerW, state.cadenceRpm) - previous.standing) * ease(STAND_EASE_S);
  const rockAmplitude =
    previous.rockAmplitude + (rockAmplitudeRad(state.powerW, state.cadenceRpm) - previous.rockAmplitude) * ease(AMPLITUDE_EASE_S);
  // One sway to each side for every turn of the cranks: the bike tips away from the pedal going down.
  const stroke = Math.sin(crankRad);
  const rockRad = clamp(rockAmplitude * stroke, -MOTION_LIMITS.rockRad, MOTION_LIMITS.rockRad);

  const steerEased = previous.steerEased + (steerTargetRad(state.turn) - previous.steerEased) * ease(STEER_EASE_S);
  // The bars are steered a touch into each sway to keep the bike under the rider.
  const steerRad = clamp(steerEased + rockRad * 0.12, -MOTION_LIMITS.steerRad, MOTION_LIMITS.steerRad);

  const leanTarget = clamp(finite(state.leanRad) * LEAN_SHARE, -MOTION_LIMITS.leanRad, MOTION_LIMITS.leanRad);
  const leanRad = previous.leanRad + (leanTarget - previous.leanRad) * ease(LEAN_EASE_S);

  // The body rises and falls twice per turn of the cranks; seen from the eye, the bike does the opposite.
  const bobM = -(0.0006 + 0.0022 * standing) * (rockAmplitude > 0 ? Math.cos(2 * crankRad) : 0);
  return { timeS, crankRad, wheelRad, steerRad, steerEased, rockRad, rockAmplitude, standing, leanRad, bobM, buzzM: buzzOffsetM(speed, timeS) };
}
