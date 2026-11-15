import type { ComponentType } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import type { LinkStatus, TrainerLink } from "../trainer/link";
import { DevicesScreen } from "./DevicesScreen";
import { DevOverlay } from "./DevOverlay";
import { RideView, type RideViewProps } from "./RideView";

const BANNERS: Record<Exclude<LinkStatus, "open">, string> = {
  connecting: "Bridge offline, retrying…",
  closed: "Bridge offline, retrying…",
  incompatible: "This bridge version is not supported",
};

export interface AppProps {
  link: TrainerLink;
  /** The ride screen. Replaceable so tests need no graphics. */
  Ride?: ComponentType<RideViewProps>;
  /** Open straight into the ride (the page was loaded with ?ride). */
  startRiding?: boolean;
  /** Where on the route a ride starts (?s=metres). For development and screenshots. */
  startAtM?: number;
}

export function App({ link, Ride = RideView, startRiding = false, startAtM = 0 }: AppProps) {
  const status = link.status.value;
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [riding, setRiding] = useState(startRiding);
  const stopRiding = useCallback(() => setRiding(false), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.code === "Backquote") setOverlayOpen((open) => !open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div class="app">
      {/* The world can be ridden without the bridge, at zero power, so the banner sits above it. */}
      {status !== "open" && (
        <p class="banner" role="status">
          {BANNERS[status]}
        </p>
      )}
      {riding ? (
        <Ride link={link} onExit={stopRiding} startAtM={startAtM} />
      ) : (
        status === "open" && <DevicesScreen link={link} onRide={() => setRiding(true)} />
      )}
      {overlayOpen && <DevOverlay link={link} />}
    </div>
  );
}
