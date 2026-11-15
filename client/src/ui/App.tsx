import { useEffect, useState } from "preact/hooks";
import type { LinkStatus, TrainerLink } from "../trainer/link";
import { DevicesScreen } from "./DevicesScreen";
import { DevOverlay } from "./DevOverlay";

const BANNERS: Record<Exclude<LinkStatus, "open">, string> = {
  connecting: "Bridge offline, retrying…",
  closed: "Bridge offline, retrying…",
  incompatible: "This bridge version is not supported",
};

export function App({ link }: { link: TrainerLink }) {
  const status = link.status.value;
  const [overlayOpen, setOverlayOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.code === "Backquote") setOverlayOpen((open) => !open);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div class="app">
      {status === "open" ? (
        <DevicesScreen link={link} />
      ) : (
        <p class="banner" role="status">
          {BANNERS[status]}
        </p>
      )}
      {overlayOpen && <DevOverlay link={link} />}
    </div>
  );
}
