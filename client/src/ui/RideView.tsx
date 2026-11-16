import { useEffect, useRef, useState } from "preact/hooks";
import { createRideAudio, type RideAudio, type RideSoundState, type SoundReport } from "../audio";
import { Logo } from "../brand/Logo";
import { iceServersFrom } from "../multiplayer/config";
import { type GroupChoice, type PlacedRider, placeRiders, riderColour, roadNamed } from "../multiplayer/group";
import { createPeerTracker } from "../multiplayer/peers";
import { createSession, type Session } from "../multiplayer/session";
import { createVoice } from "../multiplayer/voice";
import { type CameraPose, cameraPose, carryOver, easeFrom, EYE_HEIGHT_M, GAZE_AHEAD, type Gaze, type PoseCarry, SETTLE_S, TURN_ROUND_S } from "../ride/camera";
import type { Profile } from "../profile/profile";
import { createGradeSender } from "../ride/gradeSender";
import { createNavigator, type Junction, locateJunction, withRoadBeyondStart } from "../ride/junction";
import { elevationProfile, summariseRoute } from "../ride/profile";
import { createRideStats } from "../ride/stats";
import { PauseMenu, type PauseMenuProps } from "./PauseMenu";
import { RideHud, type RideHudProps } from "./RideHud";
import { ISLAND_MAP_URL, type MapWorld } from "./RideMap";
import { headingOf, type MapPosition, roadOutline } from "./rideMapView";
import { DEFAULT_RIDE_PARAMS } from "../ride/physics";
import { createRecorder, type RideSample, type RideSummary } from "../ride/recorder";
import { createResolutionGovernor } from "../ride/resolution";
import { createRide } from "../ride/rideLoop";
import { createRoute, type Route } from "../ride/route";
import { QUALITY, type Settings } from "../settings/settings";
import type { TrainerLink } from "../trainer/link";
import { createFlora, loadFlora } from "../world/flora";
import { loadWorld } from "../world/loadWorld";
import { toEarth } from "../world/geo";
import { createWorldView, type WorldView } from "../world/scene";
import { islandConditions } from "../world/conditions";
import { createCockpit } from "../world/cockpit";
import { createRiderModel, placeRider, RIDER_HIDE_M, type RiderModel } from "../world/riderModel";
import { CLEAR_SKY, rainStrength, WEATHER_PRESETS, type WeatherSource } from "../world/weather";
import "../world/viewer"; // for the window.worldReady declaration

/** A ride shorter than this is not worth a summary, and is not offered for saving. */
export const MIN_RIDE_S = 5;
const HUD_INTERVAL_MS = 120;
/** The map draws a road from a point every so many metres: fine enough for a hairpin, few enough to draw every frame. */
const MAP_ROAD_STEP_M = 4;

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

/** A change of direction sharper than this, on to another road, is a turn of the head and not a glide across. */
const HEAD_TURN_RAD = Math.PI / 3;

/** Which way a view looks over the ground, how far ahead, and how far down. */
function gazeOf(view: CameraPose): { bearing: number; reach: number; drop: number } {
  const east = view.lookAt[0] - view.position[0];
  const south = view.lookAt[2] - view.position[2];
  return { bearing: Math.atan2(east, -south), reach: Math.hypot(east, south), drop: view.lookAt[1] - view.position[1] };
}

/** The turn from one view's bearing to another's, the short way round, in radians. */
function turnBetween(from: CameraPose, to: CameraPose): number {
  const change = gazeOf(from).bearing - gazeOf(to).bearing;
  return Math.atan2(Math.sin(change), Math.cos(change));
}

/**
 * How long the view takes to settle onto a new road: the usual time for a fork, and longer the
 * further the head has to turn, up to a turn right round (off the bottom of the climb, back onto
 * the loop against its direction).
 * @param before the view just before the change
 * @param after the new road's own view at the change
 */
export function settleSeconds(before: CameraPose, after: CameraPose): number {
  const turn = Math.abs(turnBetween(before, after));
  if (turn <= HEAD_TURN_RAD) return SETTLE_S;
  return SETTLE_S + ((TURN_ROUND_S - SETTLE_S) * (turn - HEAD_TURN_RAD)) / (Math.PI - HEAD_TURN_RAD);
}

/**
 * The view a moment after changing roads.
 *
 * For a turning that forks away it is the camera's own easing: what the view had been is faded
 * out of the new road's view. Where the new road goes back the way the rider came (off the bottom
 * of the climb, onto the loop) that will not do: the point looked at would be carried in a straight
 * line from in front of the rider to behind, through the rider, and for a moment the view would be
 * the road surface seen from above. There the head is turned instead: the same easing, applied to
 * the bearing of the gaze.
 *
 * @param pose the new road's own view, now
 * @param before the view just before the change
 * @param carry `carryOver(before, the new road's view at the change)`
 * @param sinceS seconds since the change
 * @param overS seconds the settling takes: `settleSeconds(before, the new road's view at the change)`
 */
export function settleView(pose: CameraPose, before: CameraPose, carry: PoseCarry, sinceS: number, overS = SETTLE_S): CameraPose {
  const eased = easeFrom(pose, carry, sinceS, overS);
  const from = gazeOf(before);
  const to = gazeOf(pose);
  const turn = turnBetween(before, pose);
  if (Math.abs(turn) <= HEAD_TURN_RAD) return eased;
  // How much of the old view is left: the camera's own curve, with no speed at either end.
  const t = Math.min(Math.max(sinceS / overS, 0), 1);
  const left = 1 - t * t * t * (t * (t * 6 - 15) + 10);
  const bearing = to.bearing + turn * left;
  const reach = to.reach + (from.reach - to.reach) * left;
  return {
    position: eased.position,
    lookAt: [
      eased.position[0] + Math.sin(bearing) * reach,
      eased.position[1] + to.drop + (from.drop - to.drop) * left,
      eased.position[2] - Math.cos(bearing) * reach,
    ],
    rollRad: eased.rollRad,
  };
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
  /** The room to ride in with others, and the relay it is on; `null` or left out to ride alone. */
  group?: GroupChoice | null;
  /** Makes the ride's sound; `null` where there is none to be had. Replaceable so tests need no sound card. */
  createAudio?: (options: { ftpW: number }) => RideAudio | null;
  /** Joins a room on a relay. Replaceable so tests need no network. */
  joinGroup?: (options: { url: string; room: string; name: string }) => Session;
  /** The weather over the island as it really is. Left out, the sky is clear. */
  weatherSource?: WeatherSource;
}

/** No weather report: a clear sky, always. */
const CLEAR_WEATHER: WeatherSource = { at: () => CLEAR_SKY, status: () => "clear", refresh: () => Promise.resolve() };
/** Other riders lean into bends as this rider's view does: by speed and the bend, up to a limit. */
const MAX_RIDER_LEAN_RAD = 0.45;

/** A rider who has not given a name still needs one in a room. */
const NAMELESS = "Rider";

/** The game's own sound, where the browser can make any. */
const browserAudio = (options: { ftpW: number }): RideAudio | null =>
  typeof AudioContext === "undefined" ? null : createRideAudio(undefined, { ...options, diagnose: true });

declare global {
  interface Window {
    /**
     * While riding: what the sound is doing and has been doing for the last two minutes. For when
     * it goes quiet and nobody knows why: `copy(JSON.stringify(rividSound()))` in the console.
     */
    rividSound?: () => SoundReport | null;
  }
}

/** Height above the sea at which the surf can no longer be heard, and the height of the crater rim. */
const SEA_HEARD_TO_M = 170;
const RIM_M = 600;

/**
 * The world, ridden from the trainer's power.
 *
 * Escape pauses: the ride is held where it is and the pause menu opens over it, with the ride so
 * far and the ways on (carry on, save and finish, discard). While the world is still loading
 * there is no ride to pause, and Escape simply leaves.
 */
export function RideView({
  link,
  onExit,
  profile,
  settings,
  routeId = null,
  startAtM = 0,
  group = null,
  createAudio = browserAudio,
  joinGroup = createSession,
  weatherSource = CLEAR_WEATHER,
}: RideViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** Share of the world loaded, 0 to 1; `null` once the ride is running. */
  const [loaded, setLoaded] = useState<number | null>(0);
  const [hud, setHud] = useState<RideHudProps | null>(null);
  /** The pause menu and what it shows, while the rider has the ride held; `null` while riding. */
  const [menu, setMenu] = useState<PauseMenuProps | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let stopped = false;
    let frameRequest = 0;
    let view: WorldView | null = null;
    const cleanups: (() => void)[] = [];

    // Until the world is loaded there is no ride to pause or to hand back: Escape leaves.
    let onEscape = (): void => onExit();
    const onKey = (event: KeyboardEvent): void => {
      // A key held down must not open the menu and close it again; an Escape the menu has taken is the menu's.
      if (event.code === "Escape" && !event.repeat && !event.defaultPrevented) onEscape();
    };
    window.addEventListener("keydown", onKey);
    cleanups.push(() => window.removeEventListener("keydown", onKey));

    void (async () => {
      // The plants load alongside the world. A world without them, or with ones that will not load, is still one to ride.
      const growing = loadFlora().catch(() => null);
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
      const grown = await growing;
      if (stopped) return;
      const flora = grown ? createFlora(grown, world.uniforms) : null;
      if (flora) {
        world.add(flora.object);
        cleanups.push(() => {
          world.remove(flora.object);
          flora.dispose();
        });
      }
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
      // The roads as the eye follows them: a road that left another carries on, below its start,
      // along the road it left, so a rider coming down it looks on up the road and not at its end.
      const seen: Record<string, Route> = { ...routes };
      for (const junction of junctions) {
        const road = routes[junction.to];
        const left = routes[junction.from];
        if (road && left) seen[junction.to] = withRoadBeyondStart(road, left, junction.atM);
      }
      const firstRoute = routes[chosen.info.id];
      if (!firstRoute) return;
      const ride = createRide(firstRoute, { ...DEFAULT_RIDE_PARAMS, massKg: profile.riderKg + profile.bikeKg }, startAtM);
      const navigator = createNavigator(routes, junctions, ride, chosen.info.id);
      const onChoose = (taking: boolean): void => navigator.choose(taking);
      const recorder = createRecorder(new Date());
      const track: number[] = [];
      const routeNames: string[] = [facts[chosen.info.id]?.name ?? chosen.info.name];
      const stats = createRideStats();
      let elevation = elevationProfile(ride.route, 160);

      // The island for the map: its picture, every road, and where one leaves another.
      const mapWorld: MapWorld = {
        island: data.info.island,
        imageUrl: ISLAND_MAP_URL,
        roads: data.routes.map(({ info, centreline }) => ({
          id: info.id,
          closed: info.closed,
          points: roadOutline(centreline, Math.max(Math.round(MAP_ROAD_STEP_M / info.spacingM), 1)),
        })),
        junctions: junctions.flatMap((junction) => {
          const at = routes[junction.from]?.at(junction.atM);
          return at ? [{ x: at.x, z: at.z }] : [];
        }),
      };
      // Where the rider is, written every frame. The map reads it every frame it draws, so it
      // moves with the world and not at the slower pace of the rest of the display.
      const livePosition: MapPosition = { x: 0, z: 0, headingRad: 0 };
      const live = (): MapPosition => livePosition;

      // The rider's own pause. The ride is held (rideLoop's `hold`): no time, no distance and no
      // recording, whatever the pedals do, so nothing can be added to a ride from inside the menu.
      // The frame loop carries on: the world is still drawn, and the trainer is kept on the
      // gradient the rider stopped on.
      const resume = (): void => {
        ride.hold(false);
        setMenu(null);
      };
      onEscape = () => {
        // With the menu open, Escape is the menu's: it carries on, or backs out of a question.
        if (ride.held) return;
        ride.hold(true);
        const canSave = ride.state.elapsedS >= MIN_RIDE_S;
        const finished = (): RideResult => ({
          samples: recorder.samples.slice(),
          summary: recorder.summary(),
          track,
          routeNames,
          island: data.info.island,
        });
        setMenu({
          summary: recorder.summary(),
          routeNames: routeNames.slice(),
          samples: recorder.samples.slice(),
          canSave,
          map: { world: mapWorld, position: { ...livePosition }, routeId: navigator.routeId, track: track.slice() },
          onResume: resume,
          onFinish: () => onExit(canSave ? finished() : undefined),
          onDiscard: () => onExit(),
        });
      };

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

      // Sound: made as the ride goes, from what the ride is doing. Browsers only let a page make
      // sound once the rider has clicked or pressed something, so it is (re)started on those too.
      const audio = createAudio({ ftpW: profile.ftpW });
      audio?.setVolumes(settings.volumes);
      const wake = (): void => void audio?.start();
      wake();
      for (const event of ["pointerdown", "keydown", "visibilitychange"] as const) {
        window.addEventListener(event, wake);
        cleanups.push(() => window.removeEventListener(event, wake));
      }
      cleanups.push(() => audio?.stop());
      if (audio) {
        window.rividSound = () => audio.report();
        cleanups.push(() => delete window.rividSound);
      }
      const sound: RideSoundState & { altitude: number } = {
        speedMps: 0, cadenceRpm: null, powerW: null, gradePct: 0, paused: true,
        coast: 1, rain: 0, windMps: 3, night: 0, altitude: 0, event: null,
      };
      let lapsHeard = 0;
      let directionHeard: 1 | -1 = 1;

      // The rider's own bike in view: handlebars, hands, a computer on the bars. It was composed
      // for a wider lens tipped down a little, as a rider's eyes are when the bars are in sight.
      const cockpit =
        settings.cockpit === "off"
          ? null
          : createCockpit(world.light, { arms: settings.cockpit === "bike" ? "none" : settings.cockpit });
      let gaze: Gaze = GAZE_AHEAD;
      if (cockpit) {
        world.setOverlay(cockpit.object);
        world.camera.fov = cockpit.view.fovDeg;
        world.camera.updateProjectionMatrix();
        gaze = { aheadM: EYE_HEIGHT_M / Math.tan((cockpit.view.pitchDownDeg * Math.PI) / 180), heightM: 0 };
        cleanups.push(() => cockpit.dispose());
      }

      // The other riders, drawn on the road: one model each, made when they first appear.
      const riders = new Map<string, RiderModel>();
      cleanups.push(() => {
        for (const rider of riders.values()) rider.dispose();
      });

      // Riding together: this rider's place goes to the room, and the others' places come back.
      const session = group ? joinGroup({ url: group.url, room: group.room, name: profile.name || NAMELESS }) : null;
      const tracker = session ? createPeerTracker((id) => roadNamed(routes, id)) : null;
      // Voice is by distance: riders close by are heard. It asks for the microphone only when switched on.
      const voice = session ? createVoice({ session, iceServers: iceServersFrom(import.meta.env.VITE_ICE_SERVERS as string | undefined) }) : null;
      cleanups.push(() => {
        voice?.dispose();
        session?.leave();
      });
      let others: PlacedRider[] = [];
      const onVoice = (): void => void voice?.enable();
      const onMute = (): void => voice?.setMuted(!voice.muted.peek());
      const groupHud = (): RideHudProps["group"] =>
        session && group
          ? {
              room: group.room,
              status: session.status.peek(),
              problem: session.error.peek()?.message ?? null,
              riders: session.roster.peek().map((rider) => ({ id: rider.id, name: rider.name, colour: riderColour(rider.colour) })),
              voice: voice?.status.peek() ?? "unavailable",
              muted: voice?.muted.peek() ?? false,
            }
          : null;

      // Changing roads, the view swings across from where it was instead of snapping.
      let shown: CameraPose | null = null;
      let carried: { carry: PoseCarry; before: CameraPose; atMs: number; overS: number } | null = null;

      let last = performance.now();
      let hudAt = 0;
      let frameMs = 16;
      let frames = 0;
      const frame = (now: number): void => {
        if (stopped) return;
        // Asked for first, so that a frame in which something fails is not the last one.
        frameRequest = requestAnimationFrame(frame);
        const dt = (now - last) / 1000;
        last = now;
        frameMs += (dt * 1000 - frameMs) * 0.05;
        if (resolution.frame(dt * 1000)) resize();

        const telemetry = link.telemetry.value;
        // Held, the ride does not move (`advance` does nothing) and nothing is counted or recorded.
        const held = ride.held;
        ride.advance(dt, telemetry?.powerW ?? null);
        const changedRoads = !held && navigator.update();
        if (changedRoads) {
          // Onto another road: its profile.
          elevation = elevationProfile(ride.route, 160);
          routeNames.push(facts[navigator.routeId]?.name ?? navigator.routeId);
        }
        const route = ride.route;
        const here = route.at(ride.state.distanceM);
        livePosition.x = here.x;
        livePosition.z = here.z;
        livePosition.headingRad = headingOf(here.tx, here.tz, ride.state.direction);
        if (!held) {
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
        }

        if (session && tracker) {
          session.send({
            route: navigator.routeId,
            distanceM: ride.state.distanceM,
            direction: ride.state.direction,
            speedMps: ride.state.speedMps,
            powerW: telemetry?.powerW ?? 0,
            cadenceRpm: telemetry?.cadenceRpm ?? 0,
            // Heart rate stays on this computer: nothing in the room shows it.
            heartRateBpm: null,
            paused: held || ride.state.paused,
          });
          others = placeRiders(tracker.update(session.peers.peek(), session.now()), session.roster.peek(), routes, here);
          // Riders who cannot be placed (not on a road yet, or gone quiet) are not heard.
          for (const rider of session.roster.peek()) {
            voice?.setDistance(rider.id, others.find((other) => other.id === rider.id)?.distanceM ?? null);
          }

          // Each rider placed gets a model on the road; a rider no longer placed loses theirs.
          for (const [id, model] of riders) {
            if (others.some((other) => other.id === id)) continue;
            world.remove(model.object);
            model.dispose();
            riders.delete(id);
          }
          for (const other of others) {
            let model = riders.get(other.id);
            if (!model) {
              model = createRiderModel(world.light, { jersey: other.colour });
              riders.set(other.id, model);
              world.add(model.object);
            }
            // Too far to see, or fading out after going quiet: not drawn.
            model.object.visible = other.distanceM < RIDER_HIDE_M && other.opacity > 0.3;
            if (!model.object.visible) continue;
            const [x, y, z] = other.position;
            const [fx, fy, fz] = other.forward;
            placeRider(model.object, { x, y, z }, { x: fx, y: fy, z: fz });
            const reported = session.peers.peek().find((peer) => peer.id === other.id)?.state;
            const lean = Math.atan((other.speedMps * other.speedMps * other.turn) / 9.81);
            model.update({
              timeS: now / 1000,
              speedMps: other.speedMps,
              cadenceRpm: reported?.cadenceRpm ?? null,
              powerW: reported?.powerW ?? null,
              gradePct: other.gradePct,
              leanRad: Math.min(Math.max(lean, -MAX_RIDER_LEAN_RAD), MAX_RIDER_LEAN_RAD),
              turn: other.turn,
              paused: reported?.paused ?? false,
            });
          }
        }

        // The moment on the island: its own time of day (or the one chosen) and its own weather (or
        // the kind chosen). The sun, the Moon, the clouds and the rain all follow.
        const moment = new Date();
        const weather = settings.weather === "live" ? weatherSource.at(moment) : WEATHER_PRESETS[settings.weather].weather;
        const conditions = islandConditions(moment, settings.timeOfDay, weather);
        world.setConditions(conditions);
        const sun = conditions.sun;

        if (audio) {
          sound.speedMps = ride.state.speedMps;
          sound.cadenceRpm = telemetry?.cadenceRpm ?? null;
          sound.powerW = telemetry?.powerW ?? null;
          sound.gradePct = ride.state.gradePct;
          sound.paused = held || ride.state.paused;
          // The road by the sea is low; the surf fades as the climb gains height.
          sound.coast = Math.min(Math.max(1 - (here.y - 20) / (SEA_HEARD_TO_M - 20), 0), 1);
          sound.altitude = Math.min(Math.max(here.y / RIM_M, 0), 1);
          sound.night = Math.min(Math.max((6 - sun.elevationDeg) / 12, 0), 1);
          sound.rain = rainStrength(weather.rainMmPerHour);
          sound.windMps = weather.windMps;
          // A cue for the moments worth one: a change of road, a lap, the top of a climb.
          sound.event = changedRoads
            ? "junction"
            : ride.state.lap > lapsHeard
              ? "lap"
              : !route.closed && directionHeard === 1 && ride.state.direction === -1
                ? "summit"
                : null;
          lapsHeard = ride.state.lap;
          directionHeard = ride.state.direction;
          audio.update(sound, dt);
        }
        let pose = cameraPose(seen[navigator.routeId] ?? route, ride.state, gaze);
        if (changedRoads && shown) carried = { carry: carryOver(shown, pose), before: shown, atMs: now, overS: settleSeconds(shown, pose) };
        if (carried) {
          const sinceS = (now - carried.atMs) / 1000;
          pose = settleView(pose, carried.before, carried.carry, sinceS, carried.overS);
          if (sinceS >= carried.overS) carried = null;
        }
        shown = pose;
        cockpit?.update({
          timeS: now / 1000,
          speedMps: ride.state.speedMps,
          cadenceRpm: telemetry?.cadenceRpm ?? null,
          powerW: telemetry?.powerW ?? null,
          heartRateBpm: telemetry?.heartRateBpm ?? null,
          gradePct: ride.state.gradePct,
          turn: here.turn * ride.state.direction,
          leanRad: pose.rollRad,
          paused: held || ride.state.paused,
        });
        world.camera.position.set(...pose.position);
        world.camera.up.set(0, 1, 0);
        world.camera.lookAt(...pose.lookAt);
        world.camera.rotateZ(-pose.rollRad);
        flora?.update(world.camera, now / 1000, weather.windMps);
        world.render(now / 1000);
        frames += 1;
        if (frames === 3) window.worldReady = true; // lets the screenshot script know the ride is drawn

        // Held or not: while the menu is open the gradient stays what it was where the rider stopped.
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
            map: mapWorld,
            routeId: navigator.routeId,
            position: { ...livePosition },
            live,
            frameMs,
            showFrameRate: settings.showFrameRate,
            others: others.map((rider) => ({ x: rider.position[0], z: rider.position[2], colour: rider.colour, name: rider.name })),
            cockpit: cockpit !== null,
            group: groupHud(),
            onVoice,
            onMute,
          });
        }
      };
      setLoaded(null);
      frameRequest = requestAnimationFrame(frame);
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(frameRequest);
      for (const cleanup of cleanups) cleanup();
      view?.dispose();
      // The menu belongs to the ride that opened it: it must not outlive that ride and act on another.
      setMenu(null);
    };
  }, [link, onExit, startAtM, profile, routeId, settings, group, joinGroup, createAudio, weatherSource]);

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
      {hud && loaded === null && !message && <RideHud {...hud} menuOpen={menu !== null} />}
      {menu && loaded === null && !message && <PauseMenu {...menu} />}
    </div>
  );
}
