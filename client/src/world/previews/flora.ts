// A page for looking at the island's plants in the world itself:
//   http://localhost:5173/?preview=flora&route=climb&s=3033&time=16.6
//
// It is the world viewer (../viewer.ts) with the plants added, and takes the same parameters:
//   route (loop or climb), s (metres along the road), yaw and pitch (degrees, relative to the road),
//   az (compass bearing to look along), h (eye height), haze, dpr
//   time (an hour of solar time, or morning, midday, afternoon, sunset, night), day, year
//   moon (real, full, half, new, none), moonaz, moonel
//   weather (clear, cloudy, overcast, drizzle, rain), cloud, rain, wind, windfrom, vis, wet, speed, headlight
//   still (the same picture every time), t (the moment of a still, seconds), bench (frame time),
//   manual (frames drawn on request with window.worldStep), debug (window.worldView)
// and of its own:
//   flora=0   leave the plants out, to compare
//   florashadows=0   the plants cast no shadows, to see what their shadows cost
//
// As in the viewer, `window.worldReady` is set once a frame with everything loaded has been drawn
// and `window.benchMs` holds the frame time after a bench; `window.floraBench` holds it with the
// plants and without them, measured turn about (rounds: how many times). `window.floraStats` says what was drawn.

import * as THREE from "three";
import { createRoute } from "../../ride/route";
import { type Flora, createFlora, loadFlora } from "../flora";
import { loadWorld, WorldMissingError } from "../loadWorld";
import { type MoonPosition, islandMoon, moonAt } from "../moon";
import { type Conditions, createWorldView, DEFAULT_LOOK, type LookSettings } from "../scene";
import { heldSunAt, islandClock, islandSun, islandSunAt, solarInstant, type SunPosition, TIMES_OF_DAY, type TimeOfDay } from "../sun";
import { CLEAR_SKY, type Weather, WEATHER_PRESETS, type WeatherPreset } from "../weather";

declare global {
  interface Window {
    /** What the plants drew in the last frame; null when they are left out or not built. */
    floraStats?: Flora["stats"] | null;
    /**
     * With ?bench: milliseconds a frame with the plants and without them, measured turn about: the
     * middle one of the rounds, the middle one of each round's own difference (what the plants
     * cost), and the best round of each (the least disturbed by whatever else is running).
     */
    floraBench?: { withMs: number; withoutMs: number; costMs: number; bestWithMs: number; bestWithoutMs: number } | null;
  }
}

function number(params: URLSearchParams, name: string, fallback: number): number {
  const value = Number(params.get(name));
  return params.has(name) && Number.isFinite(value) ? value : fallback;
}

export async function start(root: HTMLElement): Promise<void> {
  const params = new URLSearchParams(location.search);
  const status = document.createElement("p");
  status.style.cssText = "position:fixed;left:16px;bottom:12px;margin:0;font:13px system-ui;color:#ddd;z-index:2";
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;display:block";
  root.replaceChildren(canvas, status);
  status.textContent = "Loading the world…";

  let data;
  let plants;
  try {
    [data, plants] = await Promise.all([
      loadWorld((done, total) => {
        status.textContent = `Loading the world… ${done} of ${total}`;
      }),
      params.get("flora") === "0" ? null : loadFlora(),
    ]);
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

  const flora = plants ? createFlora(plants, view.uniforms, { castShadows: params.get("florashadows") !== "0" }) : null;
  if (flora) view.add(flora.object);
  window.floraStats = flora?.stats ?? null;

  const chosen = data.routes.find((entry) => entry.info.id === params.get("route")) ?? data.routes[0];
  if (!chosen) return;
  const route = createRoute(chosen.centreline, chosen.info.spacingM, chosen.info.closed);
  const at = (s: number): THREE.Vector3 => {
    const point = route.at(s);
    return new THREE.Vector3(point.x, point.y, point.z);
  };

  let s = number(params, "s", 120);
  let yaw = number(params, "yaw", 0);
  let pitch = number(params, "pitch", -2);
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

  // --- the moment shown, as in the viewer
  const time = params.get("time");
  const named = time !== null && time in TIMES_OF_DAY ? (time as TimeOfDay) : null;
  const hours = time !== null && named === null && Number.isFinite(Number(time)) ? Number(time) : null;
  const day = number(params, "day", 81);
  const year = number(params, "year", islandClock(new Date()).year);
  const fixedDay = params.has("day") ? solarInstant(12, day, year) : null;
  const moment = (): Date => (hours !== null ? solarInstant(hours, day, year) : (fixedDay ?? new Date()));
  const sunNow = (): SunPosition => {
    if (hours !== null) return islandSunAt(hours, day);
    if (named !== null && named !== "clock") {
      const fixed = TIMES_OF_DAY[named].hours;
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
  const base: Weather = preset !== null && preset in WEATHER_PRESETS ? WEATHER_PRESETS[preset as WeatherPreset].weather : CLEAR_SKY;
  const strength = Math.min(Math.max(number(params, "rain", 0), 0), 0.995);
  const weather: Weather = {
    ...base,
    cloudCover: number(params, "cloud", base.cloudCover),
    rainMmPerHour: params.has("rain") ? -2.5 * Math.log(1 - strength) : base.rainMmPerHour,
    windMps: number(params, "wind", base.windMps),
    windFromDeg: number(params, "windfrom", base.windFromDeg),
    visibilityM: number(params, "vis", base.visibilityM),
  };
  const still = params.has("still") && !params.has("manual");
  const conditionsAt = (timeS: number): Conditions => {
    const sun = sunNow();
    return {
      sun,
      moon: moonNow(sun),
      weather,
      timeS: still ? number(params, "t", 0) : timeS,
      ...(params.has("wet") ? { wetness: number(params, "wet", 0) } : {}),
    };
  };
  /** One frame: the world's moment, the plants for where the eye is, and the picture. */
  const draw = (timeS: number): void => {
    view.setConditions(conditionsAt(timeS));
    flora?.update(view.camera, still ? number(params, "t", 0) : timeS, weather.windMps);
    view.render(timeS);
  };

  let frames = 0;
  const frame = (now: number): void => {
    place();
    draw(now / 1000);
    frames += 1;
    if (frames === 3) {
      if (params.has("bench")) {
        // Frames normally wait for the display. Draw a batch back to back to see what one really costs.
        // Reading a pixel back makes the GPU finish the frame before the clock is read.
        const gl = canvas.getContext("webgl2");
        const pixel = new Uint8Array(4);
        const timed = (runs: number): number => {
          const started = performance.now();
          for (let i = 0; i < runs; i++) {
            draw(now / 1000 + i / 60);
            gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          }
          return (performance.now() - started) / runs;
        };
        // With the plants and without them, turn about, so that whatever else the machine is doing
        // falls on both alike. The middle one of each is kept.
        const rounds = flora ? number(params, "rounds", 7) : 1;
        const withPlants: number[] = [];
        const without: number[] = [];
        for (let round = 0; round < rounds; round++) {
          withPlants.push(timed(flora ? 16 : 60));
          if (!flora) break;
          flora.object.visible = false;
          without.push(timed(16));
          flora.object.visible = true;
        }
        const middle = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
        window.benchMs = middle(withPlants);
        window.floraBench = flora
          ? {
              withMs: window.benchMs,
              withoutMs: middle(without),
              // Each round's own difference: the two halves of a round are a quarter of a second
              // apart, so whatever is slowing the machine just then slows both.
              costMs: middle(withPlants.map((ms, round) => ms - (without[round] ?? ms))),
              bestWithMs: Math.min(...withPlants),
              bestWithoutMs: Math.min(...without),
            }
          : null;
        status.textContent = `${window.benchMs.toFixed(2)} ms per frame` + (flora ? `, ${middle(without).toFixed(2)} ms without the plants` : "");
      }
      window.worldReady = true;
      window.worldReadyMs = performance.now();
      document.title = "world ready";
    }
    if (!params.has("bench")) {
      const drawn = flora ? ` · ${flora.stats.near} plants near, ${flora.stats.far} far, ${flora.stats.drawCalls} calls` : " · no plants";
      status.textContent = params.has("still") ? "" : `s ${s.toFixed(0)} m · yaw ${yaw}° · ${view.triangles.toLocaleString()} triangles${drawn}`;
    }
    if (params.has("manual") && frames >= 3) {
      window.worldStep = (to, timeS) => {
        s = to;
        place();
        draw(timeS);
      };
      return;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
