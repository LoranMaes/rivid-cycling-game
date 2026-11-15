import { useEffect, useRef, useState } from "preact/hooks";
import { MIN_PROFILE_RANGE_M } from "../ride/profile";
import type { RideSample, RideSummary } from "../ride/recorder";
import { formatDuration } from "./RideHud";
import { type MapWorld, RideMap } from "./RideMap";
import type { MapPosition } from "./rideMapView";
import { rideFacts } from "./RideSummaryScreen";

export interface PauseMenuProps {
  /** The ride so far. */
  summary: RideSummary;
  /** The roads ridden, in order; a road ridden twice may appear twice. */
  routeNames: readonly string[];
  /** The ride so far, a point a second: how far, and how high. */
  samples: readonly Pick<RideSample, "distanceM" | "altitudeM">[];
  /** There is enough of a ride to keep. Without it, saving is not offered. */
  canSave: boolean;
  /** The island, where the rider stands on it, and where the ride has been. Left out, no map is shown. */
  map?: { world: MapWorld; position: MapPosition; routeId: string; track: readonly number[] };
  onResume: () => void;
  /** Ends the ride and keeps it. */
  onFinish: () => void;
  /** Ends the ride and throws it away. */
  onDiscard: () => void;
}

const HEIGHT_WIDTH = 600;
const HEIGHT_HEIGHT = 64;
/** More points than this in the little graph show nothing more. */
const HEIGHT_POINTS = 240;
/** A ride that has gone up and down less than this has no shape to draw yet: the graph would be a flat line. */
const HEIGHT_WORTH_DRAWING_M = 8;

/** The roads, each once, as a phrase: "Coastal loop and Volcano climb". */
function roadsRidden(names: readonly string[]): string {
  const roads = [...new Set(names)];
  return roads.length <= 1 ? (roads[0] ?? "") : `${roads.slice(0, -1).join(", ")} and ${roads.at(-1)}`;
}

/** How high the ride has been, along its distance so far. */
function HeightSoFar({ samples }: Pick<PauseMenuProps, "samples">) {
  const every = Math.max(Math.ceil(samples.length / HEIGHT_POINTS), 1);
  const points = samples.filter((_, i) => i % every === 0 || i === samples.length - 1);
  const farthest = points.at(-1)?.distanceM ?? 0;
  if (points.length < 2 || farthest <= 0) return null;
  const heights = points.map((point) => point.altitudeM);
  const low = Math.min(...heights);
  if (Math.max(...heights) - low < HEIGHT_WORTH_DRAWING_M) return null;
  // As on the route's own profile: a ride that rose a few metres is not drawn as a mountain.
  const range = Math.max(Math.max(...heights) - low, MIN_PROFILE_RANGE_M);
  const line = points
    .map((point) => {
      const x = (point.distanceM / farthest) * HEIGHT_WIDTH;
      const y = HEIGHT_HEIGHT - 5 - ((point.altitudeM - low) / range) * (HEIGHT_HEIGHT - 12);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg class="pause-height" viewBox={`0 0 ${HEIGHT_WIDTH} ${HEIGHT_HEIGHT}`} preserveAspectRatio="none" role="img" aria-label="Height along the ride so far">
      <polygon points={`0,${HEIGHT_HEIGHT} ${line} ${HEIGHT_WIDTH},${HEIGHT_HEIGHT}`} />
      <polyline points={line} />
    </svg>
  );
}

/**
 * The menu the rider opens with Escape. The ride is held while it is up; the world stays where
 * it was behind it.
 *
 * It shows what the ride has come to so far, as the summary at the end will, and three ways on:
 * carry on, save and finish, or discard. Discarding asks once, because it cannot be taken back.
 * The keyboard stays inside the menu until it closes: arrows and Tab move between the choices,
 * Enter takes the one in focus, Escape carries on.
 */
export function PauseMenu({ summary, routeNames, samples, canSave, map, onResume, onFinish, onDiscard }: PauseMenuProps) {
  const dialog = useRef<HTMLElement>(null);
  /** `asking`: the rider chose to discard and has yet to confirm it. `asked`: they thought better of it. */
  const [step, setStep] = useState<"choices" | "asking" | "asked">("choices");
  const asking = step === "asking";
  const roads = roadsRidden(routeNames);

  // The focus comes into the menu when it opens, and goes back to where it was when it closes.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);
  // Each set of choices has one that is safe to press Enter on, and the focus starts there.
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>("[data-start]")?.focus();
  }, [step]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const choices = [...(dialog.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
      const move = (by: 1 | -1): void => {
        event.preventDefault();
        const at = choices.findIndex((choice) => choice === document.activeElement);
        // From outside the menu, either direction leads to its first choice.
        const next = at < 0 ? 0 : (at + by + choices.length) % choices.length;
        choices[next]?.focus();
      };
      switch (event.code) {
        case "Escape":
          // A key held down must not open the menu and close it again.
          if (event.repeat) return;
          event.preventDefault();
          if (asking) setStep("asked");
          else onResume();
          return;
        case "ArrowRight":
        case "ArrowDown":
          return move(1);
        case "ArrowLeft":
        case "ArrowUp":
          return move(-1);
        case "Tab":
          return move(event.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [asking, onResume]);

  return (
    <div class="pause">
      {/* The dimming is beside the menu, not around it: glass inside something filtered sees only that. */}
      <div class="pause-scrim" />
      <section ref={dialog} class="pause-menu glass" role="dialog" aria-modal="true" aria-labelledby="pause-title">
        <header class="pause-head">
          <h2 id="pause-title">Paused</h2>
          {roads && (
            <p class="pause-roads" data-testid="pause-roads">
              {roads}
            </p>
          )}
        </header>
        {map && (
          <div class="pause-map">
            <RideMap world={map.world} position={map.position} routeId={map.routeId} track={map.track} still />
          </div>
        )}
        <dl class="pause-facts">
          {rideFacts(summary).map(([id, label, value]) => {
            // The figure large and its unit small beside it, as on the display behind.
            const [figure, ...unit] = value.split(" ");
            return (
              <div key={id}>
                <dd data-testid={`pause-${id}`}>
                  <b>{figure}</b>
                  {unit.length > 0 && <span> {unit.join(" ")}</span>}
                </dd>
                <dt>{label}</dt>
              </div>
            );
          })}
        </dl>
        <HeightSoFar samples={samples} />
        {asking ? (
          <div class="pause-actions" role="group" aria-labelledby="pause-question">
            <p id="pause-question" class="pause-question">
              Discard this ride? Its {formatDuration(summary.elapsedS)} and {(summary.distanceM / 1000).toFixed(2)} km will not be saved.
            </p>
            <button type="button" class="pause-choice" data-start onClick={() => setStep("asked")}>
              Keep the ride
            </button>
            <button type="button" class="pause-choice danger" onClick={onDiscard}>
              Discard ride
            </button>
          </div>
        ) : (
          <div class="pause-actions" role="group" aria-label="What next">
            <button type="button" class="pause-choice main" data-start={step === "choices" ? true : undefined} onClick={onResume}>
              Carry on
            </button>
            {canSave ? (
              <>
                <button type="button" class="pause-choice" onClick={onFinish}>
                  Save and finish
                </button>
                <button type="button" class="pause-choice" data-start={step === "asked" ? true : undefined} onClick={() => setStep("asking")}>
                  Discard ride
                </button>
              </>
            ) : (
              <>
                <button type="button" class="pause-choice" onClick={onDiscard}>
                  Leave ride
                </button>
                <p class="pause-note">Too short to save yet.</p>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
