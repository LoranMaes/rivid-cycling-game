import type { ComponentType } from "preact";
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import { DEFAULT_RELAY_URL } from "../multiplayer/config";
import { normaliseRoomCode } from "../multiplayer/protocol";
import { CLEAR_SKY, WEATHER_PRESETS, type WeatherSource } from "../world/weather";
import { createLocalProfileStore, type Profile, type ProfileStore } from "../profile/profile";
import type { RouteSummary } from "../ride/profile";
import type { LinkStatus, TrainerLink } from "../trainer/link";
import { findWorld, type World, type Worlds, WORLDS } from "../world/worlds";
import { createLocalSettingsStore, type Settings, type SettingsStore } from "../settings/settings";
import { DevicesScreen } from "./DevicesScreen";
import { DisplayScreen } from "./DisplayScreen";
import { SettingsShell } from "./SettingsShell";
import { DevOverlay } from "./DevOverlay";
import { HomeScreen } from "./HomeScreen";
import { ProfileScreen } from "./ProfileScreen";
import { downloadFile, RideSummaryScreen } from "./RideSummaryScreen";
import { type RideResult, RideView, type RideViewProps } from "./RideView";

const BANNERS: Record<Exclude<LinkStatus, "open">, string> = {
  connecting: "Bridge offline, retrying…",
  closed: "Bridge offline, retrying…",
  incompatible: "This bridge version is not supported",
};

export type Screen = "home" | "devices" | "profile" | "display" | "ride" | "summary";

export interface AppProps {
  link: TrainerLink;
  /** The screen to open on. The page's address can choose it: ?ride or ?devices. */
  start?: Screen;
  /** The ride screen. Replaceable so tests need no graphics. */
  Ride?: ComponentType<RideViewProps>;
  /** Where on the route a ride starts (?s=metres). For development and screenshots. */
  startAtM?: number;
  /** The route to ride (?route=id). The rider can choose another on the start screen. */
  routeId?: string | null;
  /** The worlds there are to ride in; the first is where a rider starts. */
  worlds?: Worlds;
  /** Reads a world's routes' facts for the start screen. Replaceable for tests. */
  loadSummaries?: (world: World) => Promise<RouteSummary[]>;
  /** Where the rider's profile is kept. */
  profileStore?: ProfileStore;
  /** Where the display settings are kept. */
  settingsStore?: SettingsStore;
  /** The relay through which riders in the same room see each other. */
  relayUrl?: string;
  /** The room to start in (?room=CODE), so riders can pass a link on. */
  room?: string | null;
  /** The weather over the island as it really is. Left out, the sky is clear. */
  weatherSource?: WeatherSource;
  /** Hands a finished file to the browser to save. */
  saveFile?: (name: string, bytes: Uint8Array) => void;
}

const defaultProfileStore = createLocalProfileStore();
const defaultSettingsStore = createLocalSettingsStore();
const loadWorldsOwnRoutes = (world: World): Promise<RouteSummary[]> => world.loadRoutes();
export { DEFAULT_RELAY_URL };

export function App({
  link,
  start = "home",
  Ride = RideView,
  startAtM = 0,
  routeId: firstRouteId = null,
  worlds = WORLDS,
  loadSummaries = loadWorldsOwnRoutes,
  profileStore = defaultProfileStore,
  settingsStore = defaultSettingsStore,
  relayUrl = DEFAULT_RELAY_URL,
  room: firstRoom = null,
  weatherSource,
  saveFile = downloadFile,
}: AppProps) {
  const status = link.status.value;
  const [screen, setScreen] = useState<Screen>(start);
  const [profile, setProfile] = useState<Profile>(() => profileStore.load());
  const [settings, setSettings] = useState<Settings>(() => settingsStore.load());
  const changeSettings = (next: Settings): void => {
    settingsStore.save(next);
    setSettings(next);
  };
  /** The room being ridden in with others, or `null` alone. */
  const [room, setRoom] = useState<string | null>(() => normaliseRoomCode(firstRoom));
  const [result, setResult] = useState<RideResult | null>(null);
  /** Leaving a ride: to its summary if there is one worth showing, otherwise home. */
  const leaveRide = useCallback((finished?: RideResult) => {
    setResult(finished ?? null);
    setScreen(finished ? "summary" : "home");
  }, []);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [worldId, setWorldId] = useState<string | null>(null);
  const world = findWorld(worlds, worldId);
  /** Each world's routes, once read: an Error for a world that has not been built. */
  const [routesByWorld, setRoutesByWorld] = useState<Record<string, RouteSummary[] | Error>>({});
  const routes = routesByWorld[world.id] ?? null;
  const [routeId, setRouteId] = useState<string | null>(firstRouteId);
  /** Another world has other routes: the choice of route starts again at that world's first. */
  const chooseWorld = (id: string): void => {
    setWorldId(id);
    setRouteId(null);
  };
  /** The route to ride: the one chosen if the world has it, otherwise the world's first. */
  const known = Array.isArray(routes) ? routes : [];
  const ridingId = known.find((route) => route.id === routeId)?.id ?? known[0]?.id ?? routeId;
  /**
   * Starting a ride settles which route it is. The ride is given that and nothing later: if the
   * routes' facts arrive after it has begun, it must not be thrown away and started again.
   */
  const startRide = (): void => {
    setRouteId(ridingId);
    setScreen("ride");
  };
  const goHome = useCallback(() => setScreen("home"), []);
  // Kept the same object from render to render: a new one would look to the ride like a new room.
  const group = useMemo(() => (room ? { url: relayUrl, room } : null), [room, relayUrl]);

  useEffect(() => {
    let current = true;
    const keep = (found: RouteSummary[] | Error): void => {
      if (current) setRoutesByWorld((known) => ({ ...known, [world.id]: found }));
    };
    loadSummaries(world).then(keep, (error: unknown) => keep(error instanceof Error ? error : new Error(String(error))));
    return () => {
      current = false;
    };
  }, [world, loadSummaries]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.code === "Backquote") setOverlayOpen((open) => !open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The devices screen needs the bridge; without it, fall back to the start screen.
  const showing: Screen = screen === "devices" && status !== "open" ? "home" : screen;

  return (
    <div class="app">
      {status !== "open" && (
        <p class="banner" role="status">
          {BANNERS[status]}
        </p>
      )}
      {showing === "ride" && <Ride
          link={link}
          onExit={leaveRide}
          startAtM={startAtM}
          profile={profile}
          settings={settings}
          routeId={routeId}
          group={group}
          {...(weatherSource ? { weatherSource } : {})}
        />}
      {showing === "summary" && result && <RideSummaryScreen result={result} saveFile={saveFile} onDone={goHome} />}
      {(showing === "devices" || showing === "profile" || showing === "display") && (
        <SettingsShell tab={showing} onTab={setScreen} onBack={goHome} devicesAvailable={status === "open"}>
          {showing === "devices" && <DevicesScreen link={link} onRide={startRide} />}
          {showing === "profile" && (
            <ProfileScreen
              profile={profile}
              onSave={(next) => {
                profileStore.save(next);
                setProfile(next);
                setScreen("home");
              }}
            />
          )}
          {showing === "display" && <DisplayScreen settings={settings} onChange={changeSettings} />}
        </SettingsShell>
      )}
      {showing === "home" && (
        <HomeScreen
          link={link}
          worlds={worlds}
          world={world}
          onChooseWorld={chooseWorld}
          routes={routes}
          routeId={ridingId}
          onChooseRoute={setRouteId}
          profile={profile}
          onRide={startRide}
          onDevices={() => setScreen("devices")}
          onProfile={() => setScreen("profile")}
          onSettings={() => setScreen("display")}
          timeOfDay={settings.timeOfDay}
          weather={settings.weather === "live" ? (weatherSource?.at(new Date()) ?? CLEAR_SKY) : WEATHER_PRESETS[settings.weather].weather}
          room={room}
          onRoom={setRoom}
        />
      )}
      {overlayOpen && <DevOverlay link={link} />}
    </div>
  );
}
