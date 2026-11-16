import { MIN_PROFILE_RANGE_M, type RouteSummary } from "../../ride/profile";

/** The drawing's own units; it is stretched to whatever box it is given. */
const WIDTH = 300;
const HEIGHT = 60;
/** Room above the highest point, so the line is never cut by the edge. */
const HEADROOM = 4;

/** The height difference a group of routes is drawn against: that of the one that climbs highest. */
export function sharedRangeM(routes: readonly RouteSummary[]): number {
  return Math.max(MIN_PROFILE_RANGE_M, ...routes.map((route) => route.profile.maxM - route.profile.minM));
}

export interface SilhouetteProps {
  route: RouteSummary;
  /** Metres of height the box stands for. Routes drawn against the same range can be compared by eye. */
  rangeM: number;
  /** The route the rider is on: its line is lit and draws itself, and the rider's mark stands at its start. */
  lit: boolean;
  /** What to call the drawing. Left out where the words beside it already say it. */
  label?: string;
  class?: string;
}

/** A route as its height along the way: flat roads lie flat, climbs stand up. */
export function Silhouette({ route, rangeM, lit, label, class: placement = "" }: SilhouetteProps) {
  const { points, minM } = route.profile;
  const y = (elevationM: number): number => HEIGHT - ((elevationM - minM) / rangeM) * (HEIGHT - HEADROOM);
  const line = points.map((point) => `${((point.distanceM / route.lengthM) * WIDTH).toFixed(1)},${y(point.elevationM).toFixed(1)}`).join(" ");
  const startUp = ((points[0]?.elevationM ?? minM) - minM) / rangeM;
  return (
    <span class={`relative block border-b-[1.5px] ${lit ? "border-paper/55" : "border-line"} ${placement}`}>
      <svg
        data-testid="route-profile"
        class="block size-full overflow-visible"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      >
        <polygon class={lit ? "fill-paper/16" : "fill-paper/8"} points={`0,${HEIGHT} ${line} ${WIDTH},${HEIGHT}`} />
        <polyline
          // Remade when it is lit, so that it draws itself each time the rider chooses it.
          key={lit ? "lit" : "unlit"}
          class={`fill-none [stroke-linejoin:round] [vector-effect:non-scaling-stroke] ${lit ? "animate-draw stroke-sulphur stroke-[2.5px] motion-reduce:animate-none" : "stroke-paper/45 stroke-[1.5px]"}`}
          points={line}
        />
      </svg>
      {lit && (
        <span
          class="absolute left-0 size-[0.62em] -translate-x-1/2 translate-y-1/2 rounded-full bg-sulphur shadow-[0_0_0_0.2em_var(--deep)]"
          style={{ bottom: `${(startUp * (HEIGHT - HEADROOM) * 100) / HEIGHT}%` }}
        />
      )}
    </span>
  );
}
