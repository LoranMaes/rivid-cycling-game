import type { ComponentType } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { createLocalProfileStore, type Profile, type ProfileStore } from "../profile/profile";
import type { RouteSummary } from "../ride/profile";
import type { LinkStatus, TrainerLink } from "../trainer/link";
import { loadRouteSummary } from "../world/loadRouteSummary";
import { DevicesScreen } from "./DevicesScreen";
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

export type Screen = "home" | "devices" | "profile" | "ride" | "summary";

export interface AppProps {
  link: TrainerLink;
  /** The screen to open on. The page's address can choose it: ?ride or ?devices. */
  start?: Screen;
  /** The ride screen. Replaceable so tests need no graphics. */
  Ride?: ComponentType<RideViewProps>;
  /** Where on the route a ride starts (?s=metres). For development and screenshots. */
  startAtM?: number;
  /** Reads the route's facts for the start screen. Replaceable for tests. */
  loadSummary?: () => Promise<RouteSummary>;
  /** Where the rider's profile is kept. */
  profileStore?: ProfileStore;
  /** Hands a finished file to the browser to save. */
  saveFile?: (name: string, bytes: Uint8Array) => void;
}

const defaultProfileStore = createLocalProfileStore();

export function App({
  link,
  start = "home",
  Ride = RideView,
  startAtM = 0,
  loadSummary = loadRouteSummary,
  profileStore = defaultProfileStore,
  saveFile = downloadFile,
}: AppProps) {
  const status = link.status.value;
  const [screen, setScreen] = useState<Screen>(start);
  const [profile, setProfile] = useState<Profile>(() => profileStore.load());
  const [result, setResult] = useState<RideResult | null>(null);
  /** Leaving a ride: to its summary if there is one worth showing, otherwise home. */
  const leaveRide = useCallback((finished?: RideResult) => {
    setResult(finished ?? null);
    setScreen(finished ? "summary" : "home");
  }, []);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [summary, setSummary] = useState<RouteSummary | Error | null>(null);
  const goHome = useCallback(() => setScreen("home"), []);

  useEffect(() => {
    let current = true;
    loadSummary().then(
      (loaded) => current && setSummary(loaded),
      (error: unknown) => current && setSummary(error instanceof Error ? error : new Error(String(error))),
    );
    return () => {
      current = false;
    };
  }, [loadSummary]);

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
      {showing === "ride" && <Ride link={link} onExit={leaveRide} startAtM={startAtM} profile={profile} />}
      {showing === "summary" && result && <RideSummaryScreen result={result} saveFile={saveFile} onDone={goHome} />}
      {showing === "profile" && (
        <ProfileScreen
          profile={profile}
          onBack={goHome}
          onSave={(next) => {
            profileStore.save(next);
            setProfile(next);
            setScreen("home");
          }}
        />
      )}
      {showing === "devices" && <DevicesScreen link={link} onRide={() => setScreen("ride")} onBack={goHome} />}
      {showing === "home" && (
        <HomeScreen
          link={link}
          summary={summary}
          profile={profile}
          onRide={() => setScreen("ride")}
          onDevices={() => setScreen("devices")}
          onProfile={() => setScreen("profile")}
        />
      )}
      {overlayOpen && <DevOverlay link={link} />}
    </div>
  );
}
