import type { ComponentType } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import type { RouteSummary } from "../ride/profile";
import type { LinkStatus, TrainerLink } from "../trainer/link";
import { loadRouteSummary } from "../world/loadRouteSummary";
import { DevicesScreen } from "./DevicesScreen";
import { DevOverlay } from "./DevOverlay";
import { HomeScreen } from "./HomeScreen";
import { RideView, type RideViewProps } from "./RideView";

const BANNERS: Record<Exclude<LinkStatus, "open">, string> = {
  connecting: "Bridge offline, retrying…",
  closed: "Bridge offline, retrying…",
  incompatible: "This bridge version is not supported",
};

export type Screen = "home" | "devices" | "ride";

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
}

export function App({ link, start = "home", Ride = RideView, startAtM = 0, loadSummary = loadRouteSummary }: AppProps) {
  const status = link.status.value;
  const [screen, setScreen] = useState<Screen>(start);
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
      {showing === "ride" && <Ride link={link} onExit={goHome} startAtM={startAtM} />}
      {showing === "devices" && <DevicesScreen link={link} onRide={() => setScreen("ride")} onBack={goHome} />}
      {showing === "home" && (
        <HomeScreen link={link} summary={summary} onRide={() => setScreen("ride")} onDevices={() => setScreen("devices")} />
      )}
      {overlayOpen && <DevOverlay link={link} />}
    </div>
  );
}
