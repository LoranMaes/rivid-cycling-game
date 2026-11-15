// Elevation profiles in SVG viewBox units, drawn the way the game's ride display draws them.

type Point = [distanceM: number, elevationM: number];

export type GradeBand = "down" | "flat" | "2" | "4" | "6" | "8";

/** Steepness bands, as on the ride display: sea green going down, pale on the flat, then yellow to red. */
const BANDS: [belowPct: number, band: GradeBand][] = [
  [-1, "down"],
  [2, "flat"],
  [4, "2"],
  [6, "4"],
  [8, "6"],
  [Number.POSITIVE_INFINITY, "8"],
];

export function gradeBand(gradePct: number): GradeBand {
  return BANDS.find(([below]) => gradePct < below)![1];
}

const round = (value: number) => Number(value.toFixed(1));

/**
 * Maps metres to viewBox units. The vertical span is at least `minSpanM`, so a road that rises a
 * few metres isn't drawn as tall as a mountain pass (as in the game's own profile graph).
 */
function scale(points: Point[], width: number, height: number, minSpanM: number) {
  const first = points[0]![0];
  const length = points[points.length - 1]![0] - first || 1;
  const elevations = points.map(([, e]) => e);
  const low = Math.min(...elevations);
  const span = Math.max(Math.max(...elevations) - low, minSpanM);
  return {
    x: (d: number) => ((d - first) / length) * width,
    y: (e: number) => height - ((e - low) / span) * height,
  };
}

export function profilePath(points: Point[], width: number, height: number, minSpanM = 40): { line: string; area: string } {
  if (points.length < 2) return { line: "", area: "" };
  const { x, y } = scale(points, width, height, minSpanM);
  const line = `M${points.map(([d, e]) => `${round(x(d))} ${round(y(e))}`).join(" L")}`;
  return { line, area: `${line} L${width} ${height} L0 ${height} Z` };
}

export interface ProfileBar {
  x: number;
  width: number;
  y: number;
  height: number;
  gradePct: number;
  band: GradeBand;
}

/** One bar per stretch between two points, as tall as the road at its higher end. */
export function profileBars(points: Point[], width: number, height: number, minSpanM = 40): ProfileBar[] {
  if (points.length < 2) return [];
  const { x, y } = scale(points, width, height, minSpanM);
  return points.slice(1).map(([d, e], i) => {
    const [d0, e0] = points[i]!;
    const gradePct = ((e - e0) / (d - d0 || 1)) * 100;
    const top = round(y(Math.max(e, e0)));
    return { x: round(x(d0)), width: round(x(d) - x(d0)), y: top, height: round(height - top), gradePct, band: gradeBand(gradePct) };
  });
}

/** The profile's points in viewBox units, rounded to a tenth. */
export function scaledPoints(points: Point[], width: number, height: number, minSpanM = 40): [x: number, y: number][] {
  if (points.length === 0) return [];
  const { x, y } = scale(points, width, height, minSpanM);
  return points.map(([d, e]) => [round(x(d)), round(y(e))]);
}

/** Where the road is at fraction `t` (0–1) of the way across, interpolated between scaled points. */
export function pointAt(points: [number, number][], t: number): [number, number] {
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const target = first[0] + Math.min(Math.max(t, 0), 1) * (last[0] - first[0]);
  const i = points.findIndex(([x]) => x >= target);
  if (i <= 0) return i === 0 ? first : last;
  const [x0, y0] = points[i - 1]!;
  const [x1, y1] = points[i]!;
  const f = (target - x0) / (x1 - x0 || 1);
  return [round(x0 + (x1 - x0) * f), round(y0 + (y1 - y0) * f)];
}
