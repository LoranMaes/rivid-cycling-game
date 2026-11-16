// A bare viewer for looking at the world from fixed points on the road. Used for screenshots and
// look development: open /?world&s=300&yaw=-40 to stand 300 m along the road looking 40° left.
//
// Parameters: route (loop or climb), s (metres along the road), yaw and pitch (degrees, relative to the road), az (compass bearing),
// h (eye height in metres), haze (density multiplier), dpr (pixel ratio).
//
// The moment shown:
//   time     an hour of solar time (12 is when the sun is highest; 22.5 is night), or morning, midday,
//            afternoon, sunset, night. Left out: the island's own clock, now.
//   day      day of the year, 1 to 366 (81, the March equinox, unless the clock is followed); year
//   moon     real (the default: the Moon of that moment), full, half, new, or none
//   moonaz, moonel   where to put the Moon instead, as a compass bearing and a height in degrees
// The weather:
//   weather  clear, cloudy, overcast, drizzle, rain, or live (the real weather over Fogo now). Left out: clear.
//   cloud    cover, 0 to 1                 rain   0 (dry) to 1 (a downpour)
//   wind     metres a second               windfrom   compass bearing it blows from
//   vis      how far one can see, metres   wet    how wet the ground is, 0 to 1 (follows the rain when left out)
//   speed    the rider's speed in km/h, for the slant of the rain
//   headlight   1 on, 0 off; left out, it comes on by itself in the dark
// For measuring and scripting: bench (frame time), manual (frames drawn on request), debug (window.worldView).

import { createCockpit } from "./cockpit";
import { createFlora, loadFlora } from "./flora";
import * as THREE from "three";
import { createRoute } from "../ride/route";
import { loadWorld, WorldMissingError } from "./loadWorld";
import { type MoonPosition, islandMoon, moonAt } from "./moon";
import { type Conditions, createWorldView, DEFAULT_LOOK, type LookSettings, type WorldView } from "./scene";
import { heldSunAt, islandClock, islandSun, islandSunAt, solarInstant, type SunPosition, TIMES_OF_DAY, type TimeOfDay } from "./sun";
import { CLEAR_SKY, createWeatherSource, type Weather, WEATHER_PRESETS, type WeatherPreset } from "./weather";

declare global {
  interface Window {
    /** Set once the first frame with everything loaded has been drawn. */
    worldReady?: boolean;
    /** Milliseconds from opening the page to that frame. */
    worldReadyMs?: number;
    /**
     * With ?manual: draws one frame from `s` metres along the road at `timeS` seconds, and nothing
     * is drawn in between. For recording footage frame by frame.
     */
    worldStep?: (s: number, timeS: number) => void;
    /** With ?bench: milliseconds to draw one frame, averaged, with the GPU made to finish each one. */
    benchMs?: number;
    /** With ?debug: the view itself, to poke at from the console or a script. */
    worldView?: WorldView;
  }
}

function number(params: URLSearchParams, name: string, fallback: number): number {
  const value = Number(params.get(name));
  return params.has(name) && Number.isFinite(value) ? value : fallback;
}

export async function startViewer(root: HTMLElement): Promise<void> {
  const params = new URLSearchParams(location.search);
  const status = document.createElement("p");
  status.style.cssText = "position:fixed;left:16px;bottom:12px;margin:0;font:13px system-ui;color:#ddd;z-index:2";
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;display:block";
  root.replaceChildren(canvas, status);
  status.textContent = "Loading the world…";

  // "flora=0" leaves the plants out, to compare.
  const growing = params.get("flora") === "0" ? Promise.resolve(null) : loadFlora().catch(() => null);
  let data;
  try {
    data = await loadWorld((done, total) => {
      status.textContent = `Loading the world… ${done} of ${total}`;
    });
  } catch (error) {
    status.textContent = error instanceof WorldMissingError ? error.message : `Could not load the world: ${String(error)}`;
    return;
  }

  const look: LookSettings = { ...DEFAULT_LOOK };
  look.hazeDensity *= number(params, "haze", 1);
  if (params.has("speed")) look.riderSpeedMps = number(params, "speed", 0) / 3.6;
  const view = createWorldView(canvas, data, look);
  if (params.has("headlight")) view.headlight = params.get("headlight") === "0" ? "off" : "on";
  if (params.has("debug")) window.worldView = view;
  const grown = await growing;
  const flora = grown ? createFlora(grown, view.uniforms) : null;
  if (flora) view.add(flora.object);

  const chosen = data.routes.find((entry) => entry.info.id === params.get("route")) ?? data.routes[0];
  if (!chosen) return;
  const route = createRoute(chosen.centreline, chosen.info.spacingM, chosen.info.closed);
  const at = (s: number): THREE.Vector3 => {
    const point = route.at(s);
    return new THREE.Vector3(point.x, point.y, point.z);
  };

  let s = number(params, "s", 120);
  let yaw = number(params, "yaw", 0);
  // "cockpit" shows the rider's own bike: sleeves, bare or bike. It comes with its own lens and tilt.
  const arms = params.get("cockpit");
  const cockpit = arms ? createCockpit(view.light, { arms: arms === "bare" ? "bare" : arms === "bike" ? "none" : "sleeves" }) : null;
  if (cockpit) {
    view.setOverlay(cockpit.object);
    view.camera.fov = cockpit.view.fovDeg;
    view.camera.updateProjectionMatrix();
  }
  let pitch = number(params, "pitch", cockpit ? -cockpit.view.pitchDownDeg : -2);
  const eye = number(params, "h", 1.6);

  function place(): void {
    const here = at(s);
    const ahead = at(s + 4).sub(here).normalize();
    // "az" looks along a compass bearing instead of along the road.
    const heading = params.has("az")
      ? THREE.MathUtils.degToRad(number(params, "az", 0))
      : Math.atan2(ahead.x, -ahead.z) + THREE.MathUtils.degToRad(yaw);
    const tilt = Math.asin(ahead.y) + THREE.MathUtils.degToRad(pitch);
    view.camera.position.copy(here).add(new THREE.Vector3(0, eye, 0));
    const direction = new THREE.Vector3(Math.sin(heading) * Math.cos(tilt), Math.sin(tilt), -Math.cos(heading) * Math.cos(tilt));
    view.camera.lookAt(view.camera.position.clone().add(direction));
  }

  const resize = (): void => {
    const ratio = number(params, "dpr", Math.min(window.devicePixelRatio, 2));
    view.resize(window.innerWidth, window.innerHeight, ratio);
  };
  window.addEventListener("resize", resize);
  resize();

  window.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 50 : 5;
    if (event.code === "ArrowUp") s += step;
    if (event.code === "ArrowDown") s -= step;
    if (event.code === "ArrowLeft") yaw -= 5;
    if (event.code === "ArrowRight") yaw += 5;
    if (event.code === "KeyW") pitch += 2;
    if (event.code === "KeyS") pitch -= 2;
  });

  // --- the moment shown
  const time = params.get("time");
  const named = time !== null && time in TIMES_OF_DAY ? (time as TimeOfDay) : null;
  const hours = time !== null && named === null && Number.isFinite(Number(time)) ? Number(time) : null;
  const day = number(params, "day", 81);
  const year = number(params, "year", islandClock(new Date()).year);
  /** The moment the page stands for, when it is not simply now. Noon by the sun on the day asked for, for the named times. */
  const fixedDay = params.has("day") ? solarInstant(12, day, year) : null;
  const moment = (): Date => (hours !== null ? solarInstant(hours, day, year) : (fixedDay ?? new Date()));
  const sunNow = (): SunPosition => {
    if (hours !== null) return islandSunAt(hours, day);
    if (named !== null && named !== "clock") {
      const fixed = TIMES_OF_DAY[named].hours;
      // On a day given by number the named times work as they do in the game, for that day.
      return fixedDay ? (named === "night" ? islandSunAt(fixed, day) : heldSunAt(fixed, day)) : islandSun(new Date(), named);
    }
    return islandSun(moment(), "clock");
  };
  const moonChoice = params.get("moon") ?? "real";
  const moonNow = (sun: SunPosition): MoonPosition | null => {
    if (moonChoice === "none") return null;
    const real = hours !== null || named === null || named === "clock" ? moonAt(moment()) : islandMoon(fixedDay ?? new Date(), named);
    const lit = { full: 1, half: 0.5, new: 0 }[moonChoice];
    if (lit === undefined && !params.has("moonaz") && !params.has("moonel")) return real;
    // A Moon put there by hand: by default well up, and far enough round from the sun to suit its shape.
    const phase = lit === undefined ? real.phase : lit === 1 ? 0.5 : lit === 0.5 ? 0.25 : 0;
    return {
      azimuthDeg: number(params, "moonaz", (sun.azimuthDeg + 180 * (lit ?? 1) + 360) % 360),
      elevationDeg: number(params, "moonel", lit === 0 ? -30 : 42),
      illumination: lit ?? real.illumination,
      phase,
    };
  };

  // --- the weather
  const preset = params.get("weather");
  const live = preset === "live" ? createWeatherSource() : null;
  const chosen0: Weather = preset !== null && preset in WEATHER_PRESETS ? WEATHER_PRESETS[preset as WeatherPreset].weather : CLEAR_SKY;
  const weatherNow = (): Weather => {
    const base = live ? live.at(new Date()) : chosen0;
    const strength = Math.min(Math.max(number(params, "rain", 0), 0), 0.995);
    return {
      ...base,
      cloudCover: number(params, "cloud", base.cloudCover),
      // "rain" is a strength from 0 to 1; the game counts millimetres an hour (see rainStrength).
      rainMmPerHour: params.has("rain") ? -2.5 * Math.log(1 - strength) : base.rainMmPerHour,
      windMps: number(params, "wind", base.windMps),
      windFromDeg: number(params, "windfrom", base.windFromDeg),
      visibilityM: number(params, "vis", base.visibilityM),
    };
  };
  const conditionsAt = (timeS: number): Conditions => {
    const sun = sunNow();
    return {
      sun,
      moon: moonNow(sun),
      weather: weatherNow(),
      // A still is the same picture every time it is taken: its clouds do not depend on when.
      timeS: params.has("still") && !params.has("manual") ? number(params, "t", 0) : timeS,
      ...(params.has("wet") ? { wetness: number(params, "wet", 0) } : {}),
    };
  };

  let frames = 0;
  const frame = (now: number): void => {
    place();
    view.setConditions(conditionsAt(now / 1000));
    cockpit?.update({
      timeS: now / 1000,
      speedMps: number(params, "speed", 28) / 3.6,
      cadenceRpm: 88,
      powerW: 210,
      heartRateBpm: 141,
      gradePct: route.at(s).gradePct,
      turn: route.at(s).turn,
      leanRad: 0,
      paused: false,
    });
    flora?.update(view.camera, now / 1000, weatherNow().windMps);
    view.render(now / 1000);
    frames += 1;
    if (frames === 3) {
      if (params.has("bench")) {
        // Frames normally wait for the display. Draw a batch back to back to see what one really costs.
        // Reading a pixel back makes the GPU finish the frame before the clock is read.
        const gl = canvas.getContext("webgl2");
        const pixel = new Uint8Array(4);
        const runs = 60;
        const started = performance.now();
        for (let i = 0; i < runs; i++) {
          view.render(now / 1000 + i / 60);
          gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        }
        window.benchMs = (performance.now() - started) / runs;
        status.textContent = `${window.benchMs.toFixed(2)} ms per frame`;
      }
      window.worldReady = true;
      window.worldReadyMs = performance.now();
      document.title = "world ready";
    }
    if (!params.has("bench")) {
      status.textContent = params.has("still") ? "" : `s ${s.toFixed(0)} m · yaw ${yaw}° · ${view.triangles.toLocaleString()} triangles`;
    }
    if (params.has("manual") && frames >= 3) {
      window.worldStep = (to, timeS) => {
        s = to;
        place();
        view.setConditions(conditionsAt(timeS));
        flora?.update(view.camera, timeS, weatherNow().windMps);
        view.render(timeS);
      };
      return;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
