import { useEffect, useRef, useState } from "preact/hooks";
import { cameraPose } from "../ride/camera";
import { DEFAULT_RIDE_PARAMS } from "../ride/physics";
import { createRide } from "../ride/rideLoop";
import { createRoute } from "../ride/route";
import type { TrainerLink } from "../trainer/link";
import { loadWorld } from "../world/loadWorld";
import { createWorldView, type WorldView } from "../world/scene";
import "../world/viewer"; // for the window.worldReady declaration
import { latestThrottle } from "./throttle";

/** Rider plus bike, until the profile screen exists. */
const DEFAULT_TOTAL_MASS_KG = 83;
/** The trainer is told the gradient at most this often. */
const GRADE_INTERVAL_MS = 1000;
/** Render at most this many pixels per CSS pixel; full Retina resolution costs more than it shows. */
const MAX_PIXEL_RATIO = 1.25;
const HUD_INTERVAL_MS = 120;

interface Hud {
  speedKph: number;
  powerW: number | null;
  cadenceRpm: number | null;
  heartRateBpm: number | null;
  gradePct: number;
  distanceM: number;
  frameMs: number;
}

export interface RideViewProps {
  link: TrainerLink;
  onExit: () => void;
}

/** The world, ridden from the trainer's power. Escape leaves. */
export function RideView({ link, onExit }: RideViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [message, setMessage] = useState<string | null>("Loading the world…");
  const [hud, setHud] = useState<Hud | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let stopped = false;
    let frameRequest = 0;
    let view: WorldView | null = null;
    const cleanups: (() => void)[] = [];

    const onKey = (event: KeyboardEvent): void => {
      if (event.code === "Escape") onExit();
    };
    window.addEventListener("keydown", onKey);
    cleanups.push(() => window.removeEventListener("keydown", onKey));

    void (async () => {
      let data;
      try {
        data = await loadWorld((done, total) => setMessage(`Loading the world… ${done} of ${total}`));
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error));
        return;
      }
      if (stopped) return;

      const world = createWorldView(canvas, data);
      view = world;
      const route = createRoute(data.road, data.info.road.spacingM);
      const ride = createRide(route, { ...DEFAULT_RIDE_PARAMS, massKg: DEFAULT_TOTAL_MASS_KG });

      const resize = (): void =>
        world.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
      window.addEventListener("resize", resize);
      cleanups.push(() => window.removeEventListener("resize", resize));
      resize();

      // The road's gradient goes to the trainer, so resistance follows the terrain.
      const sendGrade = latestThrottle(
        (gradePct: number) =>
          link.setSimulation({ gradePct, windMps: 0, crr: DEFAULT_RIDE_PARAMS.crr, cda: DEFAULT_RIDE_PARAMS.cda }),
        GRADE_INTERVAL_MS,
      );
      let sentGrade = Number.NaN;

      let last = performance.now();
      let hudAt = 0;
      let frameMs = 16;
      let frames = 0;
      const frame = (now: number): void => {
        if (stopped) return;
        const dt = (now - last) / 1000;
        last = now;
        frameMs += (dt * 1000 - frameMs) * 0.05;

        const telemetry = link.telemetry.value;
        ride.advance(dt, telemetry?.powerW ?? null);

        const pose = cameraPose(route, ride.state);
        world.camera.position.set(...pose.position);
        world.camera.up.set(0, 1, 0);
        world.camera.lookAt(...pose.lookAt);
        world.camera.rotateZ(-pose.rollRad);
        world.render(now / 1000);
        frames += 1;
        if (frames === 3) window.worldReady = true; // lets the screenshot script know the ride is drawn

        const grade = Math.round(ride.state.gradePct * 10) / 10;
        if (grade !== sentGrade && link.status.value === "open" && link.state.value?.sources.control) {
          sentGrade = grade;
          sendGrade(grade);
        }

        if (now - hudAt > HUD_INTERVAL_MS) {
          hudAt = now;
          setHud({
            speedKph: ride.state.speedMps * 3.6,
            powerW: telemetry?.powerW ?? null,
            cadenceRpm: telemetry?.cadenceRpm ?? null,
            heartRateBpm: telemetry?.heartRateBpm ?? null,
            gradePct: ride.state.gradePct,
            distanceM: ride.state.distanceM,
            frameMs,
          });
        }
        frameRequest = requestAnimationFrame(frame);
      };
      setMessage(null);
      frameRequest = requestAnimationFrame(frame);
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(frameRequest);
      for (const cleanup of cleanups) cleanup();
      view?.dispose();
    };
  }, [link, onExit]);

  const value = (number: number | null, digits = 0): string => (number === null ? "–" : number.toFixed(digits));

  return (
    <div class="ride">
      <canvas ref={canvasRef} class="ride-canvas" />
      {message && <p class="ride-message">{message}</p>}
      {hud && !message && (
        <>
          <dl class="hud">
            <div class="hud-main">
              <dt>km/h</dt>
              <dd>{hud.speedKph.toFixed(1)}</dd>
            </div>
            <div>
              <dt>W</dt>
              <dd>{value(hud.powerW)}</dd>
            </div>
            <div>
              <dt>rpm</dt>
              <dd>{value(hud.cadenceRpm)}</dd>
            </div>
            <div>
              <dt>bpm</dt>
              <dd>{value(hud.heartRateBpm)}</dd>
            </div>
            <div>
              <dt>%</dt>
              <dd>{hud.gradePct.toFixed(1)}</dd>
            </div>
            <div>
              <dt>m</dt>
              <dd>{hud.distanceM.toFixed(0)}</dd>
            </div>
          </dl>
          <p class="ride-hint">
            Esc to leave · {hud.frameMs.toFixed(1)} ms per frame ({(1000 / hud.frameMs).toFixed(0)} fps)
          </p>
        </>
      )}
    </div>
  );
}
