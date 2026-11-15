import { BRAND } from "../brand/brand";
import { Logo } from "../brand/Logo";
import type { Profile } from "../profile/profile";
import { MIN_PROFILE_RANGE_M, type RouteSummary } from "../ride/profile";
import { useState } from "preact/hooks";
import { generateRoomCode, normaliseRoomCode } from "../multiplayer/protocol";
import type { Metric, TrainerLink } from "../trainer/link";
import { describeConditions } from "../world/conditions";
import type { TimeOfDay } from "../world/sun";
import type { Weather } from "../world/weather";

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
  onSettings: () => void;
  /** The time of day the rider has chosen for the island. */
  timeOfDay: TimeOfDay;
  /** The weather that will be ridden in. */
  weather: Weather;
  /** The room to ride in with others, or `null` to ride alone. */
  room: string | null;
  onRoom: (room: string | null) => void;
}

/** Choosing who to ride with: a room is a short code, and whoever has it rides in the same world. */
function Together({ room, onRoom }: { room: string | null; onRoom: (room: string | null) => void }) {
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState(false);
  const join = (): void => {
    const code = normaliseRoomCode(typed);
    setProblem(code === null);
    if (code) onRoom(code);
  };
  if (room) {
    return (
      <div class="together">
        <span>Riding together in room</span>
        <b data-testid="room">{room}</b>
        <button type="button" class="quiet" onClick={() => onRoom(null)}>
          Leave room
        </button>
      </div>
    );
  }
  return (
    <div class="together">
      <span>Ride together</span>
      <input
        type="text"
        aria-label="Room code"
        placeholder="Room code"
        maxLength={14}
        value={typed}
        onInput={(event) => setTyped(event.currentTarget.value)}
        onKeyDown={(event) => event.key === "Enter" && join()}
      />
      <button type="button" onClick={join}>
        Join
      </button>
      <button type="button" class="quiet" onClick={() => onRoom(generateRoomCode())}>
        New room
      </button>
      {problem && (
        <p class="together-problem" role="alert">
          A room code is 4 to 12 letters and digits.
        </p>
      )}
    </div>
  );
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
      {/* pathLength lets the line draw itself in, whatever its real length. */}
      <polyline points={line.join(" ")} pathLength={1} />
    </svg>
  );
}

/** The first screen: what you are about to ride, whether your devices are ready, and one way in. */
/**
 * Footage of each route, recorded from the game, behind the page. Only the chosen route's plays;
 * the others wait, faded out. A still stands in until a video loads, and for riders who have asked
 * their system for less motion.
 */
function Backdrop({ routes, chosen }: { routes: RouteSummary[]; chosen: string | null }) {
  return (
    <div class="home-backdrop" aria-hidden="true">
      {routes.map((route) => (
        <video
          key={route.id}
          data-route={route.id}
          class={route.id === chosen ? "on" : ""}
          src={`/brand/routes/${route.id}.mp4`}
          poster={`/brand/routes/${route.id}.jpg`}
          muted
          loop
          playsInline
          preload={route.id === chosen ? "auto" : "metadata"}
          ref={(video) => {
            if (!video) return;
            const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
            if (route.id === chosen && !still) void video.play?.()?.catch(() => {});
            else video.pause?.();
          }}
        />
      ))}
    </div>
  );
}

export function HomeScreen({
  link,
  routes,
  routeId,
  onChooseRoute,
  profile,
  onRide,
  onDevices,
  onProfile,
  onSettings,
  timeOfDay,
  weather,
  room,
  onRoom,
}: HomeScreenProps) {
  const state = link.state.value;
  const online = link.status.value === "open";
  const list = Array.isArray(routes) ? routes : [];
  const route = list.find((entry) => entry.id === routeId) ?? list[0] ?? null;
  const deviceName = (id: string | null | undefined): string | null =>
    id ? (state?.devices.find((device) => device.id === id)?.name ?? id) : null;

  return (
    <main class="home">
      <Backdrop routes={list} chosen={route?.id ?? null} />
      <header class="home-header">
        <Logo size={44} />
        <nav class="home-nav" aria-label="Rider and settings">
          <button type="button" class="quiet" onClick={onProfile}>
            {profile.name ? `${profile.name}, ${profile.riderKg} kg` : "Set up your profile"}
          </button>
          <button type="button" class="quiet" onClick={onSettings}>
            Settings
          </button>
        </nav>
      </header>

      <section class="home-route">
        <p class="home-light" data-testid="island-light">
          {describeConditions(new Date(), timeOfDay, weather)} on the island
        </p>
        <h1 key={route?.id ?? "none"}>{route?.name ?? "The island"}</h1>
        <p class="home-line" data-testid="route-about" key={`about-${route?.id ?? "none"}`}>
          {route?.about || BRAND.line}
        </p>
        {route && (
          <>
            <dl class="route-facts" key={`facts-${route.id}`}>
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
            <ProfileStrip summary={route} key={`profile-${route.id}`} />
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
        <Together room={room} onRoom={onRoom} />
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
