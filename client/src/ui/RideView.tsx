import { useEffect, useRef, useState } from "preact/hooks";
import { FIRST_ROUTE_NAME } from "../brand/brand";
import { Logo } from "../brand/Logo";
import { cameraPose } from "../ride/camera";
import { createGradeSender } from "../ride/gradeSender";
import { elevationProfile, routeOutline } from "../ride/profile";
import { createRideStats } from "../ride/stats";
import { RideHud, type RideHudProps } from "./RideHud";
import { DEFAULT_RIDE_PARAMS } from "../ride/physics";
import { createRide } from "../ride/rideLoop";
import { createRoute } from "../ride/route";
import type { TrainerLink } from "../trainer/link";
import { loadWorld } from "../world/loadWorld";
import { createWorldView, type WorldView } from "../world/scene";
import "../world/viewer"; // for the window.worldReady declaration

/** Rider and bike, until the profile screen exists. */
const DEFAULT_RIDER_KG = 75;
const DEFAULT_TOTAL_MASS_KG = DEFAULT_RIDER_KG + 8;
/** Render at most this many pixels per CSS pixel; full Retina resolution costs more than it shows. */
const MAX_PIXEL_RATIO = 1.25;
const HUD_INTERVAL_MS = 120;

export interface RideViewProps {
  link: TrainerLink;
  onExit: () => void;
  /** Metres along the route to start at. For development and screenshots. */
  startAtM?: number;
}

/** The world, ridden from the trainer's power. Escape leaves. */
export function RideView({ link, onExit, startAtM = 0 }: RideViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** Share of the world loaded, 0 to 1; `null` once the ride is running. */
  const [loaded, setLoaded] = useState<number | null>(0);
  const [hud, setHud] = useState<RideHudProps | null>(null);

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
        data = await loadWorld((done, total) => setLoaded(done / total));
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error));
        return;
      }
      if (stopped) return;

      const world = createWorldView(canvas, data);
      view = world;
      const route = createRoute(data.road, data.info.road.spacingM);
      const ride = createRide(route, { ...DEFAULT_RIDE_PARAMS, massKg: DEFAULT_TOTAL_MASS_KG }, startAtM);
      const stats = createRideStats();
      const profile = elevationProfile(route, 160);
      const outline = routeOutline(route, 200);

      const resize = (): void =>
        world.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
      window.addEventListener("resize", resize);
      cleanups.push(() => window.removeEventListener("resize", resize));
      resize();

      // The road's gradient goes to the trainer, so resistance follows the terrain.
      const sendGrade = createGradeSender(link);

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

        const here = route.at(ride.state.distanceM);
        stats.update(ride.state.elapsedS, ride.state.distanceM, here.y, {
          powerW: telemetry?.powerW ?? null,
          heartRateBpm: telemetry?.heartRateBpm ?? null,
        });

        const pose = cameraPose(route, ride.state);
        world.camera.position.set(...pose.position);
        world.camera.up.set(0, 1, 0);
        world.camera.lookAt(...pose.lookAt);
        world.camera.rotateZ(-pose.rollRad);
        world.render(now / 1000);
        frames += 1;
        if (frames === 3) window.worldReady = true; // lets the screenshot script know the ride is drawn

        sendGrade(ride.state.gradePct);

        if (now - hudAt > HUD_INTERVAL_MS) {
          hudAt = now;
          setHud({
            speedKph: ride.state.speedMps * 3.6,
            powerW: telemetry?.powerW ?? null,
            cadenceRpm: telemetry?.cadenceRpm ?? null,
            heartRateBpm: telemetry?.heartRateBpm ?? null,
            gradePct: ride.state.gradePct,
            distanceM: ride.state.distanceM,
            direction: ride.state.direction,
            elevationM: here.y,
            elapsedS: ride.state.elapsedS,
            routeLengthM: route.length,
            routeName: FIRST_ROUTE_NAME,
            riderKg: DEFAULT_RIDER_KG,
            stats: stats.snapshot(),
            profile,
            outline,
            frameMs,
          });
        }
        frameRequest = requestAnimationFrame(frame);
      };
      setLoaded(null);
      frameRequest = requestAnimationFrame(frame);
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(frameRequest);
      for (const cleanup of cleanups) cleanup();
      view?.dispose();
    };
  }, [link, onExit, startAtM]);

  return (
    <div class="ride">
      <canvas ref={canvasRef} class="ride-canvas" />
      {(loaded !== null || message) && (
        <div class="loading">
          <Logo size={56} />
          {message ? (
            <p class="loading-problem" role="alert">
              {message}
            </p>
          ) : (
            <>
              <p>Building {FIRST_ROUTE_NAME}</p>
              <div class="loading-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((loaded ?? 0) * 100)}>
                <i style={{ width: `${Math.round((loaded ?? 0) * 100)}%` }} />
              </div>
            </>
          )}
        </div>
      )}
      {hud && loaded === null && !message && <RideHud {...hud} />}
    </div>
  );
}
