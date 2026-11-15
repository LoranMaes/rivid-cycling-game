import { BRAND } from "../brand/brand";
import { Logo } from "../brand/Logo";
import type { Profile } from "../profile/profile";
import { MIN_PROFILE_RANGE_M, type RouteSummary } from "../ride/profile";
import type { Metric, TrainerLink } from "../trainer/link";

export interface HomeScreenProps {
  link: TrainerLink;
  /** The routes' facts; `null` while loading; an Error when the world has not been built. */
  routes: RouteSummary[] | Error | null;
  /** The route that Start riding will open. */
  routeId: string | null;
  onChooseRoute: (id: string) => void;
  profile: Profile;
  onRide: () => void;
  onDevices: () => void;
  onProfile: () => void;
}

const READINESS: { metric: Metric; label: string; id: string }[] = [
  { metric: "control", label: "Trainer", id: "trainer" },
  { metric: "power", label: "Power", id: "power" },
  { metric: "heartRate", label: "Heart rate", id: "heart-rate" },
];

function ProfileStrip({ summary }: { summary: RouteSummary }) {
  const { points, minM, maxM } = summary.profile;
  const width = 600;
  const height = 70;
  const range = Math.max(maxM - minM, MIN_PROFILE_RANGE_M);
  const line = points.map(
    (point) =>
      `${((point.distanceM / summary.lengthM) * width).toFixed(1)},${(height - 4 - ((point.elevationM - minM) / range) * (height - 12)).toFixed(1)}`,
  );
  return (
    <svg class="route-profile" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Elevation profile">
      <polygon points={`0,${height} ${line.join(" ")} ${width},${height}`} />
      <polyline points={line.join(" ")} />
    </svg>
  );
}

/** The first screen: what you are about to ride, whether your devices are ready, and one way in. */
export function HomeScreen({ link, routes, routeId, onChooseRoute, profile, onRide, onDevices, onProfile }: HomeScreenProps) {
  const state = link.state.value;
  const online = link.status.value === "open";
  const list = Array.isArray(routes) ? routes : [];
  const route = list.find((entry) => entry.id === routeId) ?? list[0] ?? null;
  const deviceName = (id: string | null | undefined): string | null =>
    id ? (state?.devices.find((device) => device.id === id)?.name ?? id) : null;

  return (
    <main class="home">
      <header class="home-header">
        <Logo size={44} />
        <button type="button" class="quiet" onClick={onProfile}>
          {profile.name ? `${profile.name}, ${profile.riderKg} kg` : "Set up your profile"}
        </button>
      </header>

      <section class="home-route">
        <p class="home-line">{BRAND.line}</p>
        <h1>{route?.name ?? "The island"}</h1>
        {route && (
          <>
            <dl class="route-facts">
              <div>
                <dd data-testid="route-length">{(route.lengthM / 1000).toFixed(1)} km</dd>
                <dt>long</dt>
              </div>
              <div>
                <dd data-testid="route-climb">{route.climbM.toFixed(0)} m</dd>
                <dt>of climbing</dt>
              </div>
              <div>
                {/* A loop ends where it starts, so its average says nothing; its steepest ramp does. */}
                <dd data-testid="route-grade">{(route.closed ? route.maxGradePct : route.averageGradePct).toFixed(1)}%</dd>
                <dt>{route.closed ? "at the steepest" : "on average"}</dt>
              </div>
            </dl>
            <ProfileStrip summary={route} />
          </>
        )}
        {list.length > 1 && (
          <div class="route-choice" role="radiogroup" aria-label="Route">
            {list.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="radio"
                aria-checked={entry.id === route?.id}
                onClick={() => onChooseRoute(entry.id)}
              >
                <b>{entry.name}</b>
                <span>
                  {(entry.lengthM / 1000).toFixed(1)} km, {entry.closed ? "a loop by the sea" : `${entry.climbM.toFixed(0)} m up`}
                </span>
              </button>
            ))}
          </div>
        )}
        {routes instanceof Error && (
          <p class="home-problem" role="alert">
            The world has not been built on this computer. Run <code>pnpm assets:fetch</code> and{" "}
            <code>pnpm world:build</code>, then reload.
          </p>
        )}
        <div class="home-actions">
          <button type="button" class="cta" disabled={routes instanceof Error} onClick={onRide}>
            Start riding
          </button>
          <button type="button" class="quiet" onClick={onDevices} disabled={!online}>
            Set up devices
          </button>
        </div>
      </section>

      <aside class="home-ready" aria-label="Devices">
        {READINESS.filter(
          // A trainer measures power itself. A power row is shown only for a separate power meter in use.
          ({ metric }) => metric !== "power" || (online && !!state?.sources.power && state.sources.power !== state.sources.control),
        ).map(({ metric, label, id }) => {
          const name = online ? deviceName(state?.sources[metric]) : null;
          return (
            <p key={id} class={name ? "ready on" : "ready"} data-testid={`ready-${id}`}>
              <span>{label}</span>
              <b>{name ?? (online ? "Not connected" : "Bridge not running")}</b>
            </p>
          );
        })}
      </aside>
    </main>
  );
}
