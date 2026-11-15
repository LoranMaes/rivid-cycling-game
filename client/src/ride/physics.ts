// Road physics: how fast a rider goes for a given power on a given gradient.
//
// The game computes speed itself from power. The trainer's own speed reading is ignored,
// because the trainer's wheel speed depends on which gear the rider is in.

export interface RideParams {
  /** Rider plus bike, in kg. */
  massKg: number;
  /** Drag area in m². */
  cda: number;
  /** Rolling resistance coefficient. */
  crr: number;
  /** Fraction of pedal power that reaches the road. */
  drivetrainEff: number;
  /** Air density in kg/m³. */
  airDensity: number;
}

/** Typical values for a road bike ridden on the hoods, at sea level. */
export const DEFAULT_RIDE_PARAMS = {
  cda: 0.32,
  crr: 0.004,
  drivetrainEff: 0.975,
  airDensity: 1.225,
} as const satisfies Omit<RideParams, "massKg">;

export const GRAVITY = 9.80665;

/** Lowest speed used when turning forces into work, so a stationary bike can start rolling downhill. */
const MIN_RATE_MPS = 0.1;

/** The forces holding the bike back at speed `v`, in newtons. Negative when the road or wind pushes it on. */
function resistance(v: number, gradePct: number, windMps: number, p: RideParams): number {
  const theta = Math.atan(gradePct / 100);
  const gravity = p.massKg * GRAVITY * Math.sin(theta);
  const rolling = p.massKg * GRAVITY * Math.cos(theta) * p.crr;
  const air = v + windMps;
  const drag = 0.5 * p.airDensity * p.cda * air * Math.abs(air);
  return gravity + rolling + drag;
}

/**
 * Next speed in m/s after `dt` seconds. Never negative.
 *
 * Integrates kinetic energy rather than acceleration, which stays stable at a standstill.
 * The bridge's simulator uses the same method.
 */
export function stepSpeed(
  v: number,
  powerW: number,
  gradePct: number,
  windMps: number,
  p: RideParams,
  dt: number,
): number {
  const rate = Math.max(v, MIN_RATE_MPS);
  const energy =
    0.5 * p.massKg * v * v + (powerW * p.drivetrainEff - resistance(v, gradePct, windMps, p) * rate) * dt;
  return energy > 0 ? Math.sqrt((2 * energy) / p.massKg) : 0;
}

/** Speed in m/s at which the forces balance for this power and gradient. */
export function steadyStateSpeed(powerW: number, gradePct: number, windMps: number, p: RideParams): number {
  // Net forward force at speed v. It only falls as v rises, so bisection finds the single crossing.
  const net = (v: number): number => (powerW * p.drivetrainEff) / v - resistance(v, gradePct, windMps, p);
  let low = 0.01;
  let high = 60;
  if (net(low) <= 0) return 0;
  if (net(high) > 0) return high;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (net(mid) > 0) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}
