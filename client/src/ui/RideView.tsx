import { useEffect, useRef, useState } from "preact/hooks";
import { Logo } from "../brand/Logo";
import { type CameraPose, cameraPose, carryOver, easeFrom, type PoseCarry, SETTLE_S } from "../ride/camera";
import type { Profile } from "../profile/profile";
import { createGradeSender } from "../ride/gradeSender";
import { createNavigator, type Junction, locateJunction } from "../ride/junction";
import { elevationProfile, routeOutline, summariseRoute } from "../ride/profile";
import { createRideStats } from "../ride/stats";
import { RideHud, type RideHudProps } from "./RideHud";
import { DEFAULT_RIDE_PARAMS } from "../ride/physics";
import { createRecorder, type RideSample, type RideSummary } from "../ride/recorder";
import { createResolutionGovernor } from "../ride/resolution";
import { createRide } from "../ride/rideLoop";
import { createRoute, type Route } from "../ride/route";
import { QUALITY, type Settings } from "../settings/settings";
import type { TrainerLink } from "../trainer/link";
import { loadWorld } from "../world/loadWorld";
import { toEarth } from "../world/geo";
import { createWorldView, type WorldView } from "../world/scene";
import { islandSun } from "../world/sun";
import "../world/viewer"; // for the window.worldReady declaration

/** A ride shorter than this is not worth a summary. */
const MIN_RIDE_S = 5;
const HUD_INTERVAL_MS = 120;

/** A finished ride: every second of it, and its totals. */
export interface RideResult {
  samples: RideSample[];
  summary: RideSummary;
  /** Where the ride went, a point a second: x, z pairs in world metres. */
  track: number[];
  /** The roads ridden, in order. */
  routeNames: string[];
  /** The island's extent in the world, for drawing the ride on its map. */
  island: { minX: number; minZ: number; sizeX: number; sizeZ: number };
}

export interface RideViewProps {
  link: TrainerLink;
  /** Called when the rider leaves, with the ride if there was enough of one to keep. */
  onExit: (result?: RideResult) => void;
  profile: Profile;
  /** Picture quality, the time of day on the island, and the frame-rate readout. */
  settings: Settings;
  /** Which of the world's routes to ride; the first when not given or not known. */
  routeId?: string | null;
  /** Metres along the route to start at. For development and screenshots. */
  startAtM?: number;
}

/** The world, ridden from the trainer's power. Escape leaves. */
export function RideView({ link, onExit, profile, settings, routeId = null, startAtM = 0 }: RideViewProps) {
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

    // Until the world is loaded there is no ride to hand back.
    let leave = (): void => onExit();
    const onKey = (event: KeyboardEvent): void => {
      if (event.code === "Escape") leave();
    };
    window.addEventListener("keydown", onKey);
    cleanups.push(() => window.removeEventListener("keydown", onKey));

    void (async () => {
      let data;
      try {
        data = await loadWorld((done, total) => {
          if (!stopped) setLoaded(done / total);
        });
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error));
        return;
      }
      if (stopped) return;

      const quality = QUALITY[settings.quality];
      const world = createWorldView(canvas, data, undefined, { shadowMapSize: quality.shadowMapSize });
      view = world;
      const chosen = data.routes.find((entry) => entry.info.id === routeId) ?? data.routes[0];
      if (!chosen) {
        setMessage("This world has no roads. Build it again with \"pnpm world:build\".");
        return;
      }
      // Every road of the island, and where one leaves another: the rider can turn off at a junction.
      const routes: Record<string, Route> = {};
      for (const { info, centreline } of data.routes) routes[info.id] = createRoute(centreline, info.spacingM, info.closed);
      const facts = Object.fromEntries(
        data.routes.flatMap(({ info }) => {
          const road = routes[info.id];
          return road ? [[info.id, summariseRoute(road, info.id, info.name)] as const] : [];
        }),
      );
      const junctions: Junction[] = data.routes.flatMap(({ info }) => {
        const from = info.startsAt && routes[info.startsAt.route];
        const to = routes[info.id];
        return info.startsAt && from && to
          ? [{ from: info.startsAt.route, atM: locateJunction(from, to, info.startsAt.distanceM), to: info.id }]
          : [];
      });
      const firstRoute = routes[chosen.info.id];
      if (!firstRoute) return;
      const ride = createRide(firstRoute, { ...DEFAULT_RIDE_PARAMS, massKg: profile.riderKg + profile.bikeKg }, startAtM);
      const navigator = createNavigator(routes, junctions, ride, chosen.info.id);
      const onChoose = (taking: boolean): void => navigator.choose(taking);
      const recorder = createRecorder(new Date());
      const track: number[] = [];
      const routeNames: string[] = [facts[chosen.info.id]?.name ?? chosen.info.name];
      leave = () =>
        onExit(
          ride.state.elapsedS >= MIN_RIDE_S
            ? { samples: recorder.samples.slice(), summary: recorder.summary(), track, routeNames, island: data.info.island }
            : undefined,
        );
      const stats = createRideStats();
      let elevation = elevationProfile(ride.route, 160);
      let outline = routeOutline(ride.route, 200);

      // Full resolution while the machine keeps up; less, in steps, if frames fall below 45 a second.
      // The governor works as a share of full resolution, so a window moved to another display keeps its share.
      const resolution = createResolutionGovernor(1);
      const resize = (): void =>
        world.resize(
          window.innerWidth,
          window.innerHeight,
          Math.min(window.devicePixelRatio, quality.maxPixelRatio) * resolution.ratio,
        );
      window.addEventListener("resize", resize);
      cleanups.push(() => window.removeEventListener("resize", resize));
      resize();

      // The road's gradient goes to the trainer, so resistance follows the terrain.
      const sendGrade = createGradeSender(link);

      /** The question for the display, if a turning is coming up. */
      const junctionQuestion = (): RideHudProps["junction"] => {
        const prompt = navigator.prompt;
        const onto = prompt && facts[prompt.to];
        return prompt && onto
          ? {
              name: onto.name,
              detail: `${(onto.lengthM / 1000).toFixed(1)} km, ${onto.climbM.toFixed(0)} m up`,
              distanceM: prompt.distanceM,
              taking: prompt.taking,
            }
          : null;
      };

      // Changing roads, the view swings across from where it was instead of snapping.
      let shown: CameraPose | null = null;
      let carried: { carry: PoseCarry; atMs: number } | null = null;

      let last = performance.now();
      let hudAt = 0;
      let frameMs = 16;
      let frames = 0;
      const frame = (now: number): void => {
        if (stopped) return;
        const dt = (now - last) / 1000;
        last = now;
        frameMs += (dt * 1000 - frameMs) * 0.05;
        if (resolution.frame(dt * 1000)) resize();

        const telemetry = link.telemetry.value;
        ride.advance(dt, telemetry?.powerW ?? null);
        const changedRoads = navigator.update();
        if (changedRoads) {
          // Onto another road: its profile and its shape on the map.
          elevation = elevationProfile(ride.route, 160);
          outline = routeOutline(ride.route, 200);
          routeNames.push(facts[navigator.routeId]?.name ?? navigator.routeId);
        }
        const route = ride.route;
        const here = route.at(ride.state.distanceM);
        stats.update(ride.state.elapsedS, ride.state.riddenM, here.y, {
          powerW: telemetry?.powerW ?? null,
          heartRateBpm: telemetry?.heartRateBpm ?? null,
        });
        const recorded = recorder.samples.length;
        recorder.add(
          ride.state.elapsedS,
          ride.state.riddenM,
          ride.state.speedMps,
          here.y,
          {
            powerW: telemetry?.powerW ?? null,
            cadenceRpm: telemetry?.cadenceRpm ?? null,
            heartRateBpm: telemetry?.heartRateBpm ?? null,
          },
          toEarth(here.x, here.z),
        );
        if (recorder.samples.length > recorded) track.push(here.x, here.z);

        // The sun stands where the rider's clock says, and moves as the ride goes on.
        world.setSun(islandSun(new Date(), settings.timeOfDay));
        let pose = cameraPose(route, ride.state);
        if (changedRoads && shown) carried = { carry: carryOver(shown, pose), atMs: now };
        if (carried) {
          const sinceS = (now - carried.atMs) / 1000;
          pose = easeFrom(pose, carried.carry, sinceS);
          if (sinceS >= SETTLE_S) carried = null;
        }
        shown = pose;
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
            routeName: facts[navigator.routeId]?.name ?? chosen.info.name,
            loop: route.closed,
            lap: ride.state.lap,
            paused: ride.state.paused,
            junction: junctionQuestion(),
            onChoose,
            riderKg: profile.riderKg,
            stats: stats.snapshot(),
            profile: elevation,
            outline,
            frameMs,
            showFrameRate: settings.showFrameRate,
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
  }, [link, onExit, startAtM, profile, routeId, settings]);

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
              <p>Building the island</p>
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
