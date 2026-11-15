import { type GroupHud, GroupPanel } from "./GroupPanel";
import { useEffect, useRef, useState } from "preact/hooks";
import { type ElevationProfile, MIN_PROFILE_RANGE_M } from "../ride/profile";
import { HISTORY_SECONDS, type HistoryPoint, type RideStatsSnapshot } from "../ride/stats";
import { type MapWorld, RideMap } from "./RideMap";
import { AHEAD_M, type MapMode, type MapPosition, type MapRider } from "./rideMapView";

export const PROFILE_WIDTH = 520;
const PROFILE_HEIGHT = 74;
const GRAPH_HEIGHT = 40;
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
  /** The island and its roads, for the map. The same object for the whole ride. */
  map: MapWorld;
  /** The road being ridden, by its id. */
  routeId: string;
  /** Where the rider is on the island and which way they are going, as of this update. */
  position: MapPosition;
  /** The same, asked for every frame the map draws, so that it moves as smoothly as the world does. */
  live?: () => MapPosition;
  /** Everyone else on the island, for the map. */
  others?: readonly MapRider[];
  /** The pause menu is open over the display: the keyboard is the menu's, and nothing here can be reached. */
  menuOpen?: boolean;
  frameMs: number;
  /** Show how long a frame takes. Off unless the rider asks for it. */
  showFrameRate: boolean;
  /** The rider's own handlebars are in view, across the bottom of the picture: things move up out of their way. */
  cockpit?: boolean;
  /** Riding together: the room and who is in it. Left out or `null` when riding alone. */
  group?: GroupHud | null;
  onVoice?: () => void;
  onMute?: () => void;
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

/**
 * A reading: the number large, its unit small beside it.
 *
 * Every reading has a place of fixed width. A figure longer than its place was made for (the time
 * after an hour, a climb of a thousand metres) is set a little closer, so it still fits and
 * nothing beside it moves.
 *
 * @param room the most characters the figure may have at full size
 */
function Reading({
  id,
  value,
  unit,
  room,
  class: className,
  colour,
}: {
  id: string;
  value: string;
  unit?: string;
  room: number;
  class?: string;
  colour?: string;
}) {
  const classes = ["reading", className, value.length > room ? "tight" : null].filter(Boolean).join(" ");
  return (
    <div class={classes} data-testid={id} style={colour ? { color: colour } : undefined}>
      <b>{value}</b>
      {unit && <span>{unit}</span>}
    </div>
  );
}

/** Kilometres ridden: two decimals, and one from a hundred kilometres on, so there are never more than five characters. */
function showKm(metres: number): string {
  const km = metres / 1000;
  return km.toFixed(Number(km.toFixed(2)) >= 100 ? 1 : 2);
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

/**
 * The question at a junction: stay or turn. Large, and answered with one key, because the rider's
 * hands are on the bars. Saying nothing means staying on the road.
 */
function Junction({
  junction,
  routeName,
  onChoose,
  leaving,
  listening,
}: {
  junction: JunctionQuestion;
  routeName: string;
  onChoose: (taking: boolean) => void;
  leaving: boolean;
  /** The arrow keys answer the question. Not while a menu has the keyboard. */
  listening: boolean;
}) {
  const question = useRef<HTMLElement>(null);
  useEffect(() => {
    if (leaving || !listening) return;
    const onKey = (event: KeyboardEvent): void => {
      // Arrow keys pressed in another control are meant for it: a slider moves, a list scrolls.
      // The question's own buttons are no such thing.
      const control = event.target instanceof Element ? event.target.closest("input, select, textarea, button") : null;
      if (control && !question.current?.contains(control)) return;
      if (event.code === "ArrowRight") onChoose(true);
      if (event.code === "ArrowLeft") onChoose(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onChoose, leaving, listening]);
  const inM = Math.max(Math.round(junction.distanceM / 10) * 10, 10);
  return (
    <section ref={question} class={leaving ? "hud-junction leaving" : "hud-junction"} role="radiogroup" aria-label={`Junction in ${inM} m`} aria-hidden={leaving}>
      <p class="hud-junction-distance glass">
        Junction in <b>{inM} m</b>
      </p>
      <div class="hud-junction-choices">
        <button type="button" class="glass" role="radio" aria-checked={!junction.taking} disabled={leaving} onClick={() => onChoose(false)}>
          <kbd aria-hidden="true">←</kbd>
          <b>Stay on {routeName}</b>
        </button>
        <button type="button" class="glass" role="radio" aria-checked={junction.taking} disabled={leaving} onClick={() => onChoose(true)}>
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
  const { stats, menuOpen = false } = props;
  const question = useLingering(props.junction, props.routeName);
  /** Which view the map is in, to say beside it how much it shows. */
  const [mapView, setMapView] = useState<MapMode>("ahead");
  const remainingM = props.direction === 1 ? props.routeLengthM - props.distanceM : props.distanceM;
  const wattsPerKg = props.powerW === null ? null : props.powerW / props.riderKg;
  return (
    <div class={props.cockpit ? "hud with-cockpit" : "hud"} inert={menuOpen}>
      <section class="panel glass hud-effort" aria-label="Effort">
        <Reading id="hud-power" class="power" value={show(props.powerW)} unit="W" room={4} />
        <div class="hud-effort-row">
          <Reading id="hud-cadence" value={show(props.cadenceRpm)} unit="rpm" room={3} />
          <Reading id="hud-heart-rate" class="heart-rate" value={show(props.heartRateBpm)} unit="bpm" room={3} />
          <Reading id="hud-wkg" value={show(wattsPerKg, 1)} unit="W/kg" room={3} />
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
        <div class="panel glass hud-bar">
          <Reading id="hud-speed" value={props.speedKph.toFixed(1)} unit="km/h" room={4} />
          <Reading id="hud-ridden" value={showKm(stats.riddenM)} unit="km" room={5} />
          <Reading id="hud-climbed" value={stats.climbedM.toFixed(0)} unit="m" room={3} />
          <Reading id="hud-time" value={formatDuration(props.elapsedS)} room={5} />
        </div>
        <div class="panel glass hud-route" key={props.routeName}>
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

      <section class="panel glass hud-where" aria-label="Position">
        <RideMap
          world={props.map}
          position={props.position}
          live={props.live}
          routeId={props.routeId}
          others={props.others}
          keysOff={menuOpen}
          onMode={setMapView}
        />
        <div class="hud-where-foot">
          <Reading id="hud-grade" class="grade" value={props.gradePct.toFixed(1)} unit="%" room={4} colour={gradeColour(props.gradePct)} />
          <span data-testid="hud-map-view">{mapView === "ahead" ? `Next ${AHEAD_M} m` : "Whole route"}</span>
        </div>
      </section>

      {question.junction && (
        <Junction junction={question.junction} routeName={question.stayOn} onChoose={props.onChoose} leaving={question.leaving} listening={!menuOpen} />
      )}
      {/* Shown with the junction's question too: a rider who stops short of the turning still needs to know why the clock stands. */}
      {props.paused && !menuOpen && (
        <p class="hud-paused glass" role="status">
          Paused. Pedal to carry on.
        </p>
      )}

      {props.group && <GroupPanel group={props.group} onVoice={props.onVoice ?? (() => {})} onMute={props.onMute ?? (() => {})} />}

      <div class="hud-trace">
        <Trace history={stats.history} />
      </div>

      <p class="hud-hint">
        Esc to pause.
        {props.showFrameRate && ` ${props.frameMs.toFixed(1)} ms a frame, ${(1000 / props.frameMs).toFixed(0)} a second.`}
      </p>
    </div>
  );
}
