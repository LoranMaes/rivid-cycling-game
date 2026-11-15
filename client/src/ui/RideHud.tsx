import { useEffect, useRef, useState } from "preact/hooks";
import { type ElevationProfile, MIN_PROFILE_RANGE_M, type OutlinePoint } from "../ride/profile";
import { HISTORY_SECONDS, type HistoryPoint, type RideStatsSnapshot } from "../ride/stats";

export const PROFILE_WIDTH = 520;
const PROFILE_HEIGHT = 74;
const GRAPH_HEIGHT = 40;
const MAP_SIZE = 132;
const MAP_PADDING = 14;
/** The power graph's scale never shrinks below this, so an easy spin does not look like a sprint. */
const MIN_POWER_SCALE_W = 300;
const HEART_RATE_RANGE: [low: number, high: number] = [60, 200];

export interface RideHudProps {
  speedKph: number;
  powerW: number | null;
  cadenceRpm: number | null;
  heartRateBpm: number | null;
  gradePct: number;
  /** Metres from the start of the route. */
  distanceM: number;
  direction: 1 | -1;
  /** Height above the sea, in metres. */
  elevationM: number;
  elapsedS: number;
  routeLengthM: number;
  routeName: string;
  /** The route is a loop: there is no top or bottom, only the lap. */
  loop: boolean;
  /** Laps of a loop completed so far. */
  lap: number;
  /** The rider has stopped and the clock is waiting. */
  paused: boolean;
  /** A turning coming up, and what the rider has answered so far; `null` away from junctions. */
  junction: JunctionQuestion | null;
  onChoose: (taking: boolean) => void;
  /** The rider's own weight, for watts per kilogram. */
  riderKg: number;
  stats: RideStatsSnapshot;
  profile: ElevationProfile;
  outline: OutlinePoint[];
  frameMs: number;
  /** Show how long a frame takes. Off unless the rider asks for it. */
  showFrameRate: boolean;
}

export interface JunctionQuestion {
  /** The road the turning leads onto, and a line about it. */
  name: string;
  detail: string;
  /** Metres still to go to the turning. */
  distanceM: number;
  /** True once the rider has chosen to turn off. */
  taking: boolean;
}

export function formatDuration(seconds: number): string {
  const whole = Math.floor(seconds);
  const s = String(whole % 60).padStart(2, "0");
  const m = Math.floor(whole / 60) % 60;
  const h = Math.floor(whole / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const show = (value: number | null, digits = 0): string => (value === null ? "–" : value.toFixed(digits));

/** Steepness as colour: sea green going down, pale on the flat, then yellow through to red. */
const GRADE_COLOURS: [belowPct: number, colour: string][] = [
  [-1, "#86bdb4"],
  [2, "#d9d2c3"],
  [4, "#e8c547"],
  [6, "#e59a3c"],
  [8, "#d9692f"],
  [Number.POSITIVE_INFINITY, "#c2402f"],
];

export function gradeColour(gradePct: number): string {
  return (GRADE_COLOURS.find(([below]) => gradePct < below) ?? GRADE_COLOURS[GRADE_COLOURS.length - 1])?.[1] ?? "#d9d2c3";
}

/** A reading: the number large, its unit small beside it. */
function Reading({ id, value, unit, class: className }: { id: string; value: string; unit: string; class?: string }) {
  return (
    <div class={`reading ${className ?? ""}`} data-testid={id}>
      <b>{value}</b>
      <span>{unit}</span>
    </div>
  );
}

/**
 * An SVG path through the history. Readings that are missing break the line, so a sensor that
 * dropped out shows as a gap instead of a straight stroke across it.
 */
function historyPath(
  history: HistoryPoint[],
  value: (point: HistoryPoint) => number | null,
  low: number,
  high: number,
): string | null {
  if (history.length < 2) return null;
  let path = "";
  let drawing = false;
  history.forEach((point, index) => {
    const reading = value(point);
    if (reading === null) {
      drawing = false;
      return;
    }
    // The line grows from the left; once the window is full, the newest point stays at the right edge.
    const x = index * (PROFILE_WIDTH / (HISTORY_SECONDS - 1));
    const share = Math.min(Math.max((reading - low) / (high - low), 0), 1);
    const y = GRAPH_HEIGHT - share * (GRAPH_HEIGHT - 4) - 2;
    path += `${drawing ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    drawing = true;
  });
  return path || null;
}

function Trace({ history }: { history: HistoryPoint[] }) {
  const peak = Math.max(MIN_POWER_SCALE_W, ...history.map((point) => point.powerW ?? 0)) * 1.1;
  const power = historyPath(history, (point) => point.powerW, 0, peak);
  const heartRate = historyPath(history, (point) => point.heartRateBpm, ...HEART_RATE_RANGE);
  return (
    <svg viewBox={`0 0 ${PROFILE_WIDTH} ${GRAPH_HEIGHT}`} preserveAspectRatio="none" role="img" aria-label="Power and heart rate over the last three minutes">
      {heartRate && <path data-testid="heart-rate-line" d={heartRate} class="line-heart-rate" />}
      {power && <path data-testid="power-line" d={power} class="line-power" />}
    </svg>
  );
}

function Profile({ profile, distanceM, routeLengthM }: Pick<RideHudProps, "profile" | "distanceM" | "routeLengthM">) {
  const range = Math.max(profile.maxM - profile.minM, MIN_PROFILE_RANGE_M);
  const x = (d: number): number => (d / routeLengthM) * PROFILE_WIDTH;
  const y = (elevation: number): number => PROFILE_HEIGHT - 6 - ((elevation - profile.minM) / range) * (PROFILE_HEIGHT - 16);
  const points = profile.points;
  const riderX = x(Math.min(Math.max(distanceM, 0), routeLengthM));
  return (
    <svg class="profile" viewBox={`0 0 ${PROFILE_WIDTH} ${PROFILE_HEIGHT}`} preserveAspectRatio="none" role="img" aria-label="Elevation profile of the route, coloured by steepness">
      {points.slice(0, -1).map((point, i) => {
        const next = points[i + 1] ?? point;
        // A hair of overlap hides the seams between neighbours.
        const x0 = x(point.distanceM).toFixed(1);
        const x1 = (x(next.distanceM) + 0.4).toFixed(1);
        return (
          <polygon
            key={point.distanceM}
            data-testid="profile-segment"
            fill={gradeColour(point.gradePct)}
            points={`${x0},${y(point.elevationM).toFixed(1)} ${x1},${y(next.elevationM).toFixed(1)} ${x1},${PROFILE_HEIGHT} ${x0},${PROFILE_HEIGHT}`}
          />
        );
      })}
      <line data-testid="profile-marker" x1={riderX} x2={riderX} y1={0} y2={PROFILE_HEIGHT} class="profile-marker" />
    </svg>
  );
}

function RouteMap({ outline, distanceM, routeLengthM }: Pick<RideHudProps, "outline" | "distanceM" | "routeLengthM">) {
  const inner = MAP_SIZE - MAP_PADDING * 2;
  const place = (point: OutlinePoint): [number, number] => [MAP_PADDING + point.x * inner, MAP_PADDING + point.y * inner];
  const index = Math.round((Math.min(Math.max(distanceM, 0), routeLengthM) / routeLengthM) * (outline.length - 1));
  const rider = outline[index];
  const [cx, cy] = rider ? place(rider) : [0, 0];
  return (
    <svg class="map" viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`} role="img" aria-label="Map of the route, north up">
      <polyline points={outline.map((point) => place(point).map((v) => v.toFixed(1)).join(",")).join(" ")} class="map-route" />
      {/* Positions are reported relative to the drawing area, which is what the test checks against. */}
      <circle data-testid="map-rider" data-size={inner} cx={cx - MAP_PADDING} cy={cy - MAP_PADDING} r={5.5} class="map-rider" transform={`translate(${MAP_PADDING} ${MAP_PADDING})`} />
    </svg>
  );
}

/**
 * The question at a junction: stay or turn. Large, and answered with one key, because the rider's
 * hands are on the bars. Saying nothing means staying on the road.
 */
/** How long the question takes to fade once the junction is passed. */
const JUNCTION_LEAVE_MS = 450;

/**
 * The question to show: the current one, or, for a moment after the junction is passed, the last
 * one on its way out.
 */
function useLingering(
  junction: JunctionQuestion | null,
  routeName: string,
): { junction: JunctionQuestion | null; stayOn: string; leaving: boolean } {
  /** The question and the road it was asked on: by the time it fades, the rider may be on the other one. */
  const last = useRef<{ junction: JunctionQuestion; stayOn: string } | null>(null);
  const [, setGone] = useState(0);
  if (junction) last.current = { junction, stayOn: routeName };
  useEffect(() => {
    if (junction || !last.current) return;
    const timer = setTimeout(() => {
      last.current = null;
      setGone((count) => count + 1);
    }, JUNCTION_LEAVE_MS);
    return () => clearTimeout(timer);
  }, [junction]);
  return {
    junction: junction ?? last.current?.junction ?? null,
    stayOn: last.current?.stayOn ?? routeName,
    leaving: !junction && last.current !== null,
  };
}

function Junction({
  junction,
  routeName,
  onChoose,
  leaving,
}: {
  junction: JunctionQuestion;
  routeName: string;
  onChoose: (taking: boolean) => void;
  leaving: boolean;
}) {
  useEffect(() => {
    if (leaving) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.code === "ArrowRight") onChoose(true);
      if (event.code === "ArrowLeft") onChoose(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onChoose, leaving]);
  const inM = Math.max(Math.round(junction.distanceM / 10) * 10, 10);
  return (
    <section class={leaving ? "hud-junction leaving" : "hud-junction"} role="radiogroup" aria-label={`Junction in ${inM} m`} aria-hidden={leaving}>
      <p class="hud-junction-distance">
        Junction in <b>{inM} m</b>
      </p>
      <div class="hud-junction-choices">
        <button type="button" role="radio" aria-checked={!junction.taking} disabled={leaving} onClick={() => onChoose(false)}>
          <kbd aria-hidden="true">←</kbd>
          <b>Stay on {routeName}</b>
        </button>
        <button type="button" role="radio" aria-checked={junction.taking} disabled={leaving} onClick={() => onChoose(true)}>
          <b>{junction.name}</b>
          <span>{junction.detail}</span>
          <kbd aria-hidden="true">→</kbd>
        </button>
      </div>
    </section>
  );
}

/**
 * Everything shown over the world during a ride.
 *
 * Sized to be read from the saddle, a couple of metres from a laptop: the number you pace by is
 * the largest thing on screen, and everything scales with the height of the window.
 */
export function RideHud(props: RideHudProps) {
  const { stats } = props;
  const question = useLingering(props.junction, props.routeName);
  const remainingM = props.direction === 1 ? props.routeLengthM - props.distanceM : props.distanceM;
  const wattsPerKg = props.powerW === null ? null : props.powerW / props.riderKg;
  return (
    <div class="hud">
      <section class="panel hud-effort" aria-label="Effort">
        <Reading id="hud-power" class="power" value={show(props.powerW)} unit="W" />
        <div class="hud-effort-row">
          <Reading id="hud-cadence" value={show(props.cadenceRpm)} unit="rpm" />
          <Reading id="hud-heart-rate" class="heart-rate" value={show(props.heartRateBpm)} unit="bpm" />
          <Reading id="hud-wkg" value={show(wattsPerKg, 1)} unit="W/kg" />
        </div>
        <p class="hud-average">
          <span data-testid="hud-average-power">
            <b>{show(stats.averagePowerW)}</b>
            <span>W</span>
          </span>{" "}
          on average
        </p>
      </section>

      <section class="hud-centre" aria-label="Ride">
        <div class="panel hud-bar">
          <Reading id="hud-speed" value={props.speedKph.toFixed(1)} unit="km/h" />
          <Reading id="hud-ridden" value={(stats.riddenM / 1000).toFixed(2)} unit="km" />
          <Reading id="hud-climbed" value={stats.climbedM.toFixed(0)} unit="m" />
          <div class="reading" data-testid="hud-time">
            <b>{formatDuration(props.elapsedS)}</b>
          </div>
        </div>
        <div class="panel hud-route" key={props.routeName}>
          <Profile profile={props.profile} distanceM={props.distanceM} routeLengthM={props.routeLengthM} />
          <p class="hud-route-line">
            <b data-testid="hud-route">{props.routeName}</b>
            <span data-testid="hud-elevation">{props.elevationM.toFixed(0)} m</span>
            <span data-testid="hud-remaining">
              {(remainingM / 1000).toFixed(2)} km{" "}
              {props.loop ? `left of lap ${props.lap + 1}` : `to the ${props.direction === 1 ? "top" : "bottom"}`}
            </span>
          </p>
        </div>
      </section>

      <section class="panel hud-where" aria-label="Position">
        <RouteMap key={props.routeName} outline={props.outline} distanceM={props.distanceM} routeLengthM={props.routeLengthM} />
        <div class="reading grade" data-testid="hud-grade" style={{ color: gradeColour(props.gradePct) }}>
          <b>{props.gradePct.toFixed(1)}</b>
          <span>%</span>
        </div>
      </section>

      {question.junction && (
        <Junction junction={question.junction} routeName={question.stayOn} onChoose={props.onChoose} leaving={question.leaving} />
      )}
      {props.paused && !props.junction && (
        <p class="hud-paused" role="status">
          Paused. Pedal to carry on.
        </p>
      )}

      <div class="hud-trace">
        <Trace history={stats.history} />
      </div>

      <p class="hud-hint">
        Esc to finish.
        {props.showFrameRate && ` ${props.frameMs.toFixed(1)} ms a frame, ${(1000 / props.frameMs).toFixed(0)} a second.`}
      </p>
    </div>
  );
}
