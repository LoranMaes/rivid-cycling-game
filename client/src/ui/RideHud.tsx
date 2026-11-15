import type { ElevationProfile, OutlinePoint } from "../ride/profile";
import { HISTORY_SECONDS, type HistoryPoint, type RideStatsSnapshot } from "../ride/stats";

export const PROFILE_WIDTH = 520;
const PROFILE_HEIGHT = 64;
const GRAPH_HEIGHT = 46;
const MAP_SIZE = 132;
const MAP_PADDING = 12;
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
  stats: RideStatsSnapshot;
  profile: ElevationProfile;
  outline: OutlinePoint[];
  frameMs: number;
}

export function formatDuration(seconds: number): string {
  const whole = Math.floor(seconds);
  const s = String(whole % 60).padStart(2, "0");
  const m = Math.floor(whole / 60) % 60;
  const h = Math.floor(whole / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const show = (value: number | null, digits = 0): string => (value === null ? "–" : value.toFixed(digits));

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
    // The newest point sits at the right edge; the window is always the full history length wide.
    const x = PROFILE_WIDTH - (history.length - 1 - index) * (PROFILE_WIDTH / (HISTORY_SECONDS - 1));
    const share = Math.min(Math.max((reading - low) / (high - low), 0), 1);
    const y = GRAPH_HEIGHT - share * (GRAPH_HEIGHT - 4) - 2;
    path += `${drawing ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    drawing = true;
  });
  return path || null;
}

function Graph({ history }: { history: HistoryPoint[] }) {
  const peak = Math.max(MIN_POWER_SCALE_W, ...history.map((point) => point.powerW ?? 0)) * 1.1;
  const power = historyPath(history, (point) => point.powerW, 0, peak);
  const heartRate = historyPath(history, (point) => point.heartRateBpm, ...HEART_RATE_RANGE);
  return (
    <svg class="hud-graph" viewBox={`0 0 ${PROFILE_WIDTH} ${GRAPH_HEIGHT}`} role="img" aria-label="Power and heart rate, last three minutes">
      {heartRate && <path data-testid="heart-rate-line" d={heartRate} class="line-heart-rate" />}
      {power && <path data-testid="power-line" d={power} class="line-power" />}
    </svg>
  );
}

function Profile({ profile, distanceM, routeLengthM }: Pick<RideHudProps, "profile" | "distanceM" | "routeLengthM">) {
  const range = Math.max(profile.maxM - profile.minM, 1);
  const x = (d: number): number => (d / routeLengthM) * PROFILE_WIDTH;
  const y = (elevation: number): number => PROFILE_HEIGHT - 4 - ((elevation - profile.minM) / range) * (PROFILE_HEIGHT - 12);
  const line = profile.points.map((point) => `${x(point.distanceM).toFixed(1)},${y(point.elevationM).toFixed(1)}`);
  const area = `0,${PROFILE_HEIGHT} ${line.join(" ")} ${PROFILE_WIDTH},${PROFILE_HEIGHT}`;
  const riderX = x(Math.min(Math.max(distanceM, 0), routeLengthM));
  return (
    <svg class="hud-profile" viewBox={`0 0 ${PROFILE_WIDTH} ${PROFILE_HEIGHT}`} role="img" aria-label="Elevation profile of the route">
      <polygon points={area} class="profile-area" />
      <polyline points={line.join(" ")} class="profile-line" />
      <line data-testid="profile-marker" x1={riderX} x2={riderX} y1={2} y2={PROFILE_HEIGHT} class="profile-marker" />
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
    <svg class="hud-map" viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`} role="img" aria-label="Map of the route, north up">
      <polyline points={outline.map((point) => place(point).map((v) => v.toFixed(1)).join(",")).join(" ")} class="map-route" />
      {/* Positions are reported relative to the drawing area, which is what the test checks against. */}
      <circle data-testid="map-rider" data-size={inner} cx={cx - MAP_PADDING} cy={cy - MAP_PADDING} r={4.5} class="map-rider" transform={`translate(${MAP_PADDING} ${MAP_PADDING})`} />
      <text x={MAP_SIZE - 8} y={14} class="map-north">
        N
      </text>
    </svg>
  );
}

/** Everything shown over the world during a ride. Small and quiet: the world stays the picture. */
export function RideHud(props: RideHudProps) {
  const { stats } = props;
  return (
    <div class="hud">
      <div class="hud-top-left">
        <RouteMap outline={props.outline} distanceM={props.distanceM} routeLengthM={props.routeLengthM} />
      </div>

      <dl class="hud-totals">
        <div>
          <dt>Time</dt>
          <dd data-testid="hud-time">{formatDuration(props.elapsedS)}</dd>
        </div>
        <div>
          <dt>Distance</dt>
          <dd data-testid="hud-ridden">{(stats.riddenM / 1000).toFixed(2)} km</dd>
        </div>
        <div>
          <dt>Climbed</dt>
          <dd data-testid="hud-climbed">{stats.climbedM.toFixed(0)} m</dd>
        </div>
        <div>
          <dt>Average</dt>
          <dd data-testid="hud-average-power">{show(stats.averagePowerW)} W</dd>
        </div>
      </dl>

      <div class="hud-live">
        <div class="hud-reading hud-speed" data-testid="hud-speed">
          <b>{props.speedKph.toFixed(1)}</b>
          <span>km/h</span>
        </div>
        <div class="hud-reading hud-power" data-testid="hud-power">
          <b>{show(props.powerW)}</b>
          <span>W</span>
        </div>
        <div class="hud-reading" data-testid="hud-cadence">
          <b>{show(props.cadenceRpm)}</b>
          <span>rpm</span>
        </div>
        <div class="hud-reading hud-heart-rate" data-testid="hud-heart-rate">
          <b>{show(props.heartRateBpm)}</b>
          <span>bpm</span>
        </div>
        <div class="hud-reading" data-testid="hud-grade">
          <b>{props.gradePct.toFixed(1)}</b>
          <span>%</span>
        </div>
      </div>

      <div class="hud-charts">
        <div class="hud-chart-labels">
          <span class="label-power">Power</span>
          <span class="label-heart-rate">Heart rate</span>
          <span class="hud-dim">last 3 min</span>
        </div>
        <Graph history={stats.history} />
        <div class="hud-chart-labels">
          <span data-testid="hud-direction">{props.direction === 1 ? "Climbing" : "Descending"}</span>
          <span data-testid="hud-elevation">{props.elevationM.toFixed(0)} m</span>
          <span class="hud-dim">
            {props.distanceM.toFixed(0)} of {props.routeLengthM.toFixed(0)} m
          </span>
        </div>
        <Profile profile={props.profile} distanceM={props.distanceM} routeLengthM={props.routeLengthM} />
      </div>

      <p class="hud-hint">
        Esc to leave · {props.frameMs.toFixed(1)} ms ({(1000 / props.frameMs).toFixed(0)} fps)
      </p>
    </div>
  );
}
