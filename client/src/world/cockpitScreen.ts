// The bike computer's screen: what it says, and the picture of it.
//
// The picture is drawn to a small canvas and handed to the graphics card as a texture. It is
// redrawn only when a number on it has changed, and never more than a few times a second, which
// is also how a real one behaves.

import type { CockpitState } from "./cockpitMotion";

/** The numbers on the screen, as the text shown. */
export interface ComputerReadout {
  /** km/h, one decimal. */
  speed: string;
  /** Watts. */
  power: string;
  /** Turns of the cranks a minute. */
  cadence: string;
  /** Beats a minute. */
  heartRate: string;
  /** Per cent, signed. */
  grade: string;
}

const MISSING = "--";

const whole = (value: number | null): string =>
  value === null || !Number.isFinite(value) ? MISSING : String(Math.max(Math.round(value), 0));

export function computerReadout(state: Pick<CockpitState, "speedMps" | "powerW" | "cadenceRpm" | "heartRateBpm" | "gradePct">): ComputerReadout {
  const kmh = Number.isFinite(state.speedMps) ? Math.max(state.speedMps, 0) * 3.6 : 0;
  // Rounded first, so that a hair below level reads "0.0" and not "-0.0".
  const grade = Number.isFinite(state.gradePct) ? Math.round(state.gradePct * 10) / 10 : 0;
  return {
    speed: kmh.toFixed(1),
    power: whole(state.powerW),
    cadence: whole(state.cadenceRpm),
    heartRate: whole(state.heartRateBpm),
    grade: grade === 0 ? "0.0" : `${grade > 0 ? "+" : "-"}${Math.abs(grade).toFixed(1)}`,
  };
}

/** The canvas is this many pixels; the screen itself is 45 by 72 mm. */
export const SCREEN_PX = { width: 320, height: 512 };
/** The screen is redrawn no more often than this. */
const REDRAW_EVERY_S = 0.3;

/** Rivid's colours (see ui/styles.css), so the computer belongs to the same product as the rest. */
const INK = { deep: "#0b1820", line: "rgba(242, 236, 223, 0.2)", paper: "#f2ecdf", dim: "rgba(242, 236, 223, 0.62)", sulphur: "#e8c547", picon: "#e0664a", glass: "#86bdb4" };
const FACE = '"Archivo Variable", "Archivo", system-ui, -apple-system, "Segoe UI", sans-serif';

export interface ComputerScreen {
  /** `null` where there is nothing to draw on (tests). */
  readonly canvas: HTMLCanvasElement | null;
  /** Redraws if something changed and enough time has passed. Returns true when the picture changed. */
  update(state: CockpitState): boolean;
}

export function createComputerScreen(): ComputerScreen {
  const canvas = typeof document === "undefined" ? null : document.createElement("canvas");
  let context: CanvasRenderingContext2D | null = null;
  if (canvas) {
    canvas.width = SCREEN_PX.width;
    canvas.height = SCREEN_PX.height;
    try {
      context = canvas.getContext("2d");
    } catch {
      // No drawing here (a test without a browser): the screen stays blank.
    }
  }
  let shown = "";
  let drawnAtS = -Infinity;

  const draw = (readout: ComputerReadout, paused: boolean): void => {
    if (!context) return;
    const g = context;
    const { width: w, height: h } = SCREEN_PX;
    g.fillStyle = INK.deep;
    g.fillRect(0, 0, w, h);
    g.textBaseline = "alphabetic";

    const label = (text: string, x: number, y: number, align: CanvasTextAlign = "left"): void => {
      g.font = `600 22px ${FACE}`;
      g.fillStyle = INK.dim;
      g.textAlign = align;
      g.fillText(text, x, y);
    };
    const number = (text: string, x: number, y: number, size: number, colour: string, align: CanvasTextAlign = "left"): void => {
      g.font = `800 ${size}px ${FACE}`;
      g.fillStyle = colour;
      g.textAlign = align;
      g.fillText(text, x, y);
    };
    const rule = (y: number): void => {
      g.fillStyle = INK.line;
      g.fillRect(18, y, w - 36, 2);
    };

    // Speed across the top, the largest: the number a rider glances at most.
    label("KM/H", 22, 44);
    label(paused ? "PAUSED" : "", w - 22, 44, "right");
    number(readout.speed, w - 20, 150, 112, INK.paper, "right");
    rule(176);
    // Power, in the product's one loud colour.
    label("POWER  W", 22, 216);
    number(readout.power, w - 20, 300, 92, INK.sulphur, "right");
    rule(324);
    // Cadence and heart rate side by side, the gradient along the bottom.
    label("RPM", 22, 362);
    number(readout.cadence, 22, 428, 62, INK.paper);
    label("BPM", w - 22, 362, "right");
    number(readout.heartRate, w - 22, 428, 62, INK.picon, "right");
    rule(448);
    label("GRADE  %", 22, 492);
    number(readout.grade, w - 22, 496, 40, INK.glass, "right");
  };

  return {
    canvas,
    update(state) {
      const readout = computerReadout(state);
      const text = `${readout.speed}|${readout.power}|${readout.cadence}|${readout.heartRate}|${readout.grade}|${state.paused}`;
      if (text === shown) return false;
      // Time can run backwards (a new ride): then draw at once.
      const since = state.timeS - drawnAtS;
      if (since >= 0 && since < REDRAW_EVERY_S && shown !== "") return false;
      shown = text;
      drawnAtS = state.timeS;
      draw(readout, state.paused);
      return context !== null;
    },
  };
}
