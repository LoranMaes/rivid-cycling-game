// A bare viewer for looking at the world from fixed points on the road. Used for screenshots and
// look development: open /?world&s=300&yaw=-40 to stand 300 m along the road looking 40° left.
//
// Parameters: route (loop or climb), s (metres along the road), yaw and pitch (degrees, relative to the road), az (compass bearing),
// h (eye height in metres), exp (exposure), haze (density multiplier), dpr (pixel ratio),
// time (hour of the day, or morning, midday, afternoon, sunset; the clock when left out), day (day of the year).

import * as THREE from "three";
import { createRoute } from "../ride/route";
import { loadWorld, WorldMissingError } from "./loadWorld";
import { createWorldView, DEFAULT_LOOK } from "./scene";
import { islandSun, islandSunAt, type SunPosition, TIMES_OF_DAY, type TimeOfDay } from "./sun";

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

  let data;
  try {
    data = await loadWorld((done, total) => {
      status.textContent = `Loading the world… ${done} of ${total}`;
    });
  } catch (error) {
    status.textContent = error instanceof WorldMissingError ? error.message : `Could not load the world: ${String(error)}`;
    return;
  }

  const look = { ...DEFAULT_LOOK };
  look.hazeDensity *= number(params, "haze", 1);
  const view = createWorldView(canvas, data, look);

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

  const time = params.get("time");
  const sunNow = (): SunPosition => {
    if (time !== null && time in TIMES_OF_DAY) return islandSun(new Date(), time as TimeOfDay);
    if (time !== null && Number.isFinite(Number(time))) return islandSunAt(Number(time), number(params, "day", 81));
    return islandSun(new Date(), "clock");
  };

  let frames = 0;
  const frame = (now: number): void => {
    place();
    view.setSun(sunNow());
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
        view.setSun(sunNow());
        view.render(timeS);
      };
      return;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
