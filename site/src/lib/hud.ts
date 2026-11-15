// A believable slice of a ride up the volcano, for the ride display shown in the hero. The rider
// moves up the real climb; power drifts the way a steady effort does. Deterministic in `tS`, so the
// server-rendered first frame and the browser's frames agree.

import routes from "../content/routes.generated.json";

export interface HudFrame {
  watts: number;
  cadence: number;
  gradePct: number;
  speedKmh: number;
  positionM: number;
}

const climb = routes.find((route) => route.id === "climb")!;
const profile = climb.profile as [number, number][];
const START_M = 2400;
const SPAN_M = 4200;
const RIDER_KG = 80;
const G = 9.81;

/** The road's gradient at `m` metres along the climb, from the real profile. */
function gradeAt(m: number): number {
  const i = Math.max(1, profile.findIndex(([d]) => d >= m));
  const [d0, e0] = profile[i - 1]!;
  const [d1, e1] = profile[i]!;
  return ((e1 - e0) / (d1 - d0 || 1)) * 100;
}

/** Steady-state speed for `watts` on `gradePct`: climbing, rolling resistance and air. */
function speedFor(watts: number, gradePct: number): number {
  let v = 5;
  for (let i = 0; i < 12; i++) {
    const resistance = RIDER_KG * G * (gradePct / 100 + 0.005) + 0.32 * v * v;
    v = Math.max(1, watts / Math.max(resistance, 1));
  }
  return v;
}

export function hudFrame(tS: number): HudFrame {
  const watts = Math.round(218 + 24 * Math.sin(tS * 0.7) + 9 * Math.sin(tS * 2.3 + 1));
  const positionM = START_M + ((tS * 3.4) % SPAN_M);
  const gradePct = Math.round(gradeAt(positionM) * 10) / 10;
  return {
    watts,
    cadence: Math.round(86 + 4 * Math.sin(tS * 0.5 + 2)),
    gradePct,
    speedKmh: Math.round(speedFor(watts, gradePct) * 3.6 * 10) / 10,
    positionM,
  };
}
