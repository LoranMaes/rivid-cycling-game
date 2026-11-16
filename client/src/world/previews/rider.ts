// A page for looking at other riders by themselves: http://localhost:5173/?preview=rider
//
// (Add riders=simple to see the stand-in shapes that are drawn when the riders' files are missing.)
//
// One or more riders on a strip of road under a plain sky, lit by the same light the world uses
// and drawn the way the world draws: linear colour into a multisampled floating-point picture,
// tone mapped (ACES) on the way to the screen.
//
// Everything is set from the address:
//   view     behind | side | left | front | quarter | quarterfront | top     (default quarter)
//   dist     metres from the camera to the first rider (default 5)
//   h        the camera's height above the road, metres (default 1.5: a rider's eye)
//   off      metres the camera stands to the right of the rider's line, for behind and front
//   fov      degrees (default 58, the world's)
//   kph, cadence, power, grade, lean (degrees, + right), turn (radians per metre, + right), paused
//            what the riders are doing; cadence=0 is coasting; stopat: the moment, in seconds, they stop
//   sunlit   0 to 1: how much direct sun reaches the riders
//   jersey, shorts, helmet, frame, skin    CSS colours for the first rider, without the #
//   az, el   where the sun is, degrees (default the world's late afternoon); night for no sun at all
//   count    how many riders (default 1), spacing: metres between rows of two
//   detail   low: show the far shape whatever the distance
//   part     body | overlay: draw only the solid parts, or only the shadow, spokes and lamp glow
//   t        the moment to show, seconds; still: hold that moment instead of riding on
//   exp      exposure, instead of the one worked out from the light
//   dpr      pixels per CSS pixel
//   bench    sixteen riders, and how long a frame takes with and without them; rounds: how many times to compare
//
// When a frame has been drawn, `window.previewReady` is true; after a bench, `window.previewBench`
// holds the numbers.

import * as THREE from "three";
import { MODEL_LIGHTING, MODEL_VERTEX, type ModelLight, createModelLight } from "../modelLight";
import { riderAsset } from "../riderAsset";
import { RIDER_DRAW_CALLS, type RiderLook, type RiderModel, type RiderPose, createRiderModel, placeRider } from "../riderModel";

declare global {
  interface Window {
    previewReady?: boolean;
    previewBench?: Record<string, number>;
  }
}

const RAD = Math.PI / 180;

const ROAD_FRAGMENT = /* glsl */ `
${MODEL_LIGHTING}
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
uniform vec2 uSize;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec2 at = (vUv - 0.5) * uSize;
  float across = abs(at.x);
  float grit = hash(floor(at * 90.0)) * 0.5 + hash(floor(at * 23.0)) * 0.5;
  vec3 albedo = vec3(0.075 + 0.03 * grit);
  // A white line down each edge and dashes down the middle.
  float w = fwidth(at.x);
  float edgeLine = smoothstep(2.9 - w, 2.9 + w, across) - smoothstep(3.02 - w, 3.02 + w, across);
  float dashes = (1.0 - smoothstep(0.06 - w, 0.06 + w, across)) * step(0.5, fract(at.y / 8.0));
  albedo = mix(albedo, vec3(0.5), max(edgeLine, dashes) * (0.8 + 0.2 * grit));
  // Beyond the road, dry ground.
  float verge = smoothstep(3.3, 3.5, across + (grit - 0.5) * 0.15);
  albedo = mix(albedo, vec3(0.2, 0.17, 0.11) * (0.65 + 0.6 * grit), verge);

  vec3 toEye = cameraPosition - vWorld;
  vec3 V = normalize(toEye);
  vec3 colour = lightSurface(albedo, 0.9, 0.0, normalize(vNormal), V, 1.0);
  // The far ground fades into the sky at the horizon.
  vec3 horizon = skyIrradiance(normalize(vec3(-V.x, 0.05, -V.z))) / PI;
  gl_FragColor = vec4(mix(horizon, colour, exp(-length(toEye) / 700.0)), 1.0);
}
`;

const SKY_FRAGMENT = /* glsl */ `
${MODEL_LIGHTING}
varying vec3 vWorld;
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  // The sky's own light, looked up by direction: a soft gradient that follows the time of day.
  vec3 colour = skyIrradiance(normalize(vec3(dir.x, max(dir.y, 0.0) + 0.05, dir.z))) / PI;
  float towardsSun = max(dot(dir, uSunDir), 0.0);
  colour += uSunLight * (0.05 * pow(towardsSun, 60.0) + 4.0 * smoothstep(0.99985, 0.99995, towardsSun));
  gl_FragColor = vec4(colour, 1.0);
}
`;

const FINISH_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
const FINISH_FRAGMENT = /* glsl */ `
uniform sampler2D tScene;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(texture2D(tScene, vUv).rgb, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const JERSEYS = ["#d8362c", "#1f6fd1", "#f2c230", "#1d8a4b", "#f07a1a", "#7a3fc4", "#e9e9e6", "#16181c", "#12a3a3", "#c22b6b", "#8fc93a", "#5a6b7c"];
const SKINS = ["#c48a68", "#8d5a3b", "#e0b294", "#6b4028", "#d19c7a"];
const FRAMES = ["#1b1f25", "#b9bcc0", "#7a1e1e", "#1d3557", "#e7e4dc"];

/** The light of the preview: the world's for a sun above the horizon, twilight below it, or none at all. */
function previewLight(azimuthDeg: number, elevationDeg: number, night: boolean): ModelLight {
  const light = createModelLight(azimuthDeg, elevationDeg);
  if (elevationDeg <= 0 || night) light.uSunLight.value.set(0, 0, 0);
  if (night) {
    // A clear moonless night: almost nothing, and blue.
    light.uSh.value.forEach((colour, i) => colour.set(0.004, 0.006, 0.011).multiplyScalar(i === 0 ? 1 / 0.282095 : 0));
  }
  return light;
}

export function start(root: HTMLElement): void {
  const params = new URLSearchParams(location.search);
  const number = (name: string, fallback: number): number => {
    const value = params.get(name);
    return value === null || value === "" || Number.isNaN(Number(value)) ? fallback : Number(value);
  };
  const colourOf = (name: string): string | undefined => {
    const value = params.get(name);
    return value ? (/^[0-9a-f]{3,8}$/i.test(value) ? `#${value}` : value) : undefined;
  };
  const bench = params.has("bench");
  const still = params.has("still");
  const view = params.get("view") ?? (bench ? "behind" : "quarter");
  const count = bench ? 16 : Math.max(1, Math.round(number("count", 1)));
  const distM = number("dist", bench ? 5 : 5);
  const spacingM = number("spacing", 1.95);
  const gradePct = number("grade", 0);

  root.style.cssText = "position:fixed;inset:0;margin:0;background:#000;overflow:hidden";
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%";
  root.replaceChildren(canvas);
  const note = document.createElement("pre");
  note.style.cssText = "position:absolute;left:12px;bottom:10px;margin:0;font:12px/1.4 ui-monospace,monospace;color:#fff;text-shadow:0 1px 2px #000;white-space:pre-wrap";
  if (!params.has("clean")) root.append(note);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setPixelRatio(number("dpr", Math.min(window.devicePixelRatio, 2)));
  const picture = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthBuffer: true });

  const elevationDeg = number("el", 19.1);
  const night = params.has("night");
  const light = previewLight(number("az", 258), elevationDeg, night);
  // The eye opens in dim light, as the world's does (see post.ts), within the same limits.
  const sun = light.uSunLight.value;
  const onRoad = 0.7152 * (sun.y * Math.max(light.uSunDir.value.y, 0) + Math.PI * 0.282095 * (light.uSh.value[0]?.y ?? 0));
  renderer.toneMappingExposure = number("exp", 1.18 * Math.min(Math.max((0.17 / Math.max((onRoad * 0.2) / Math.PI, 1e-4)) ** 0.85, 0.45), 3.2));

  // --- the stage: road and riders tilt together with the gradient; the sky does not
  const scene = new THREE.Scene();
  const stage = new THREE.Group();
  stage.rotation.x = Math.atan(gradePct / 100);
  scene.add(stage);
  const roadSize = new THREE.Vector2(600, 1600);
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(roadSize.x, roadSize.y).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({ uniforms: { ...light, uSize: { value: roadSize } }, vertexShader: MODEL_VERTEX, fragmentShader: ROAD_FRAGMENT }),
  );
  stage.add(road);
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(4000, 32, 16),
    new THREE.ShaderMaterial({ uniforms: { ...light }, vertexShader: MODEL_VERTEX, fragmentShader: SKY_FRAGMENT, side: THREE.BackSide, depthWrite: false }),
  );
  scene.add(sky);

  // --- the riders
  const firstLook: RiderLook = {
    jersey: colourOf("jersey") ?? JERSEYS[0]!,
    shorts: colourOf("shorts"),
    helmet: colourOf("helmet"),
    frame: colourOf("frame"),
    skin: colourOf("skin"),
  };
  const riders: RiderModel[] = [];
  const pose: RiderPose = {
    timeS: 0,
    speedMps: number("kph", 30) / 3.6,
    cadenceRpm: number("cadence", 88),
    powerW: params.has("power") ? number("power", 200) : null,
    gradePct,
    leanRad: number("lean", 0) * RAD,
    turn: number("turn", 0),
    paused: params.has("paused"),
    sunlit: number("sunlit", 1),
  };
  if (pose.paused) pose.speedMps = 0;
  for (let i = 0; i < count; i++) {
    const look: RiderLook =
      i === 0
        ? firstLook
        : { jersey: JERSEYS[i % JERSEYS.length]!, skin: SKINS[i % SKINS.length], frame: FRAMES[i % FRAMES.length], helmet: i % 3 === 1 ? "#15171a" : i % 3 === 2 ? JERSEYS[i % JERSEYS.length] : undefined };
    const rider = createRiderModel(light, look);
    // Two abreast, the first rider where the camera looks and the rest strung out ahead of it.
    const row = Math.floor(i / 2);
    const across = count === 1 ? 0 : (i % 2 === 0 ? -0.5 : 0.5) + Math.sin(i * 2.4) * 0.08;
    placeRider(rider.object, { x: across - (count === 1 ? 0 : -0.5), y: 0, z: -row * spacingM - (i % 2) * 0.35 }, { x: 0, y: 0, z: -1 });
    stage.add(rider.object);
    riders.push(rider);
  }

  // --- the camera, on the stage so that it looks along the road whatever the gradient
  // detail=low shows the far shape close to, where it can be judged.
  // The levels are filled in when the riders' files have arrived, so this waits for them.
  riderAsset(() => {
    if (params.get("detail") !== "low") return;
    for (const rider of riders) {
      const levels = rider.object.children.find((child): child is THREE.LOD => child instanceof THREE.LOD);
      if (!levels) continue;
      levels.autoUpdate = false;
      levels.levels.forEach((level, i) => (level.object.visible = i === 1));
    }
  });

  // part=body or part=overlay draws only that half of each rider, to see what each costs.
  const part = params.get("part");
  if (part === "body" || part === "overlay") {
    for (const rider of riders) for (const child of rider.object.children) child.visible = child instanceof THREE.LOD === (part === "body");
  }

  const camera = new THREE.PerspectiveCamera(number("fov", 58), 1, 0.2, 9000);
  const eyeM = number("h", 1.5);
  const offM = number("off", bench ? 2.2 : 0);
  const place: Record<string, [x: number, z: number]> = {
    behind: [offM, distM],
    front: [offM, -distM],
    side: [distM, -0.1],
    left: [-distM, -0.1],
    quarter: [distM * Math.sin(35 * RAD), distM * Math.cos(35 * RAD)],
    quarterfront: [distM * Math.sin(40 * RAD), -distM * Math.cos(40 * RAD)],
    top: [0.01, 0.3],
  };
  const [eyeX, eyeZ] = place[view] ?? place.quarter!;
  camera.position.set(eyeX, view === "top" ? distM : eyeM, eyeZ);
  const sideOn = view === "side" || view === "left";
  camera.lookAt(0, number("aim", 0.95), sideOn ? -0.1 : view === "top" ? 0 : 0);
  stage.add(camera);

  const finish = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({ uniforms: { tScene: { value: picture.texture } }, vertexShader: FINISH_VERTEX, fragmentShader: FINISH_FRAGMENT, depthTest: false, depthWrite: false }),
  );
  finish.frustumCulled = false;
  const finishCamera = new THREE.Camera();

  const resize = (): void => {
    const [width, height] = [root.clientWidth || window.innerWidth, root.clientHeight || window.innerHeight];
    renderer.setSize(width, height, false);
    const pixels = renderer.getDrawingBufferSize(new THREE.Vector2());
    picture.setSize(pixels.x, pixels.y);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  resize();
  window.addEventListener("resize", resize);

  const stopAtS = number("stopat", Infinity);
  /** Moves every rider to a moment. Riders in a group pedal at slightly different rates. */
  const updateAll = (timeS: number): void => {
    const stopped = pose.paused || timeS >= stopAtS;
    riders.forEach((rider, i) => {
      const cadenceRpm = pose.cadenceRpm && i > 0 ? pose.cadenceRpm + ((i * 37) % 11) - 5 : pose.cadenceRpm;
      rider.update({ ...pose, timeS, cadenceRpm: cadenceRpm === 0 || stopped ? null : cadenceRpm, speedMps: stopped ? 0 : pose.speedMps, paused: stopped });
    });
  };
  const draw = (): void => {
    sky.position.setFromMatrixPosition(camera.matrixWorld);
    renderer.setRenderTarget(picture);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(finish, finishCamera);
  };

  // Ride up to the moment asked for, so that the sway has settled into what the rider is doing.
  const fromS = number("t", 0);
  for (let step = -240; step <= Math.round(fromS * 60); step++) updateAll(step / 60);

  const describe = (extra = ""): void => {
    note.textContent =
      `rider preview: ${count} rider${count > 1 ? "s" : ""}, view ${view} at ${distM} m, sun ${night ? "none (night)" : `${elevationDeg}° up`}\n` +
      `${(pose.speedMps * 3.6).toFixed(0)} km/h, ${pose.cadenceRpm || "no"} rpm, ${pose.powerW ?? "no"} W, ${gradePct}% grade, lean ${(pose.leanRad / RAD).toFixed(0)}°, turn ${pose.turn}${pose.paused ? ", paused" : ""}${extra}`;
  };
  describe();

  if (bench) {
    void runBench();
    return;
  }

  const began = performance.now();
  const frame = (): void => {
    if (!still) updateAll(Math.round(fromS * 60) / 60 + (performance.now() - began) / 1000);
    draw();
    // The riders' meshes come from files: the picture is not ready until they have (or are known to be missing).
    window.previewReady = riderAsset().status !== "loading";
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  /**
   * Times a frame of sixteen riders against the same frame without them. Many frames are drawn
   * back to back and a pixel is read back at the end, which makes the graphics card finish, so the
   * figure includes its work as well as the browser's.
   */
  async function runBench(): Promise<void> {
    await new Promise<void>((done) => riderAsset(() => done()));
    const gl = renderer.getContext();
    const pixel = new Uint8Array(4);
    const nextFrame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()));
    renderer.info.autoReset = false;
    let timeS = fromS;
    type Sample = { frameMs: number; updateMs: number; submitMs: number; calls: number; triangles: number };
    /** A handful of frames back to back, with or without the riders. */
    const batch = async (shown: boolean): Promise<Sample> => {
      for (const rider of riders) rider.object.visible = shown;
      await nextFrame();
      const frames = 12;
      const startedAt = performance.now();
      let [updateMs, submitMs, calls, triangles] = [0, 0, 0, 0];
      for (let i = 0; i < frames; i++) {
        timeS += 1 / 60;
        const before = performance.now();
        if (shown) updateAll(timeS);
        const posed = performance.now();
        renderer.info.reset();
        draw();
        updateMs += posed - before;
        submitMs += performance.now() - posed;
        calls = renderer.info.render.calls;
        triangles = renderer.info.render.triangles;
      }
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return { frameMs: (performance.now() - startedAt) / frames, updateMs: updateMs / frames, submitMs: submitMs / frames, calls, triangles };
    };
    // With and without take turns many times, and the middle value of each is kept: other work
    // on the machine comes in bursts, and would otherwise land on one side or the other.
    const samples: { with: Sample[]; without: Sample[] } = { with: [], without: [] };
    const rounds = Math.round(number("rounds", 60));
    for (let round = 0; round < rounds + 6; round++) {
      const [a, b] = [await batch(true), await batch(false)];
      // The first rounds warm up shaders and buffers.
      if (round >= 6) {
        samples.with.push(a);
        samples.without.push(b);
      }
    }
    const middle = (of: Sample[], pick: (sample: Sample) => number): number => of.map(pick).sort((x, y) => x - y)[Math.floor(of.length / 2)] ?? 0;
    const withRiders = { frameMs: middle(samples.with, (x) => x.frameMs), updateMs: middle(samples.with, (x) => x.updateMs), submitMs: middle(samples.with, (x) => x.submitMs), ...{ calls: samples.with[0]?.calls ?? 0, triangles: samples.with[0]?.triangles ?? 0 } };
    const without = { frameMs: middle(samples.without, (x) => x.frameMs), submitMs: middle(samples.without, (x) => x.submitMs), calls: samples.without[0]?.calls ?? 0, triangles: samples.without[0]?.triangles ?? 0 };
    const emptyMs = without.frameMs;
    // What the riders add, round by round, leaving out the quarter of rounds at each extreme.
    const added = samples.with.map((sample, i) => sample.frameMs - (samples.without[i]?.frameMs ?? 0)).sort((x, y) => x - y);
    const kept = added.slice(Math.floor(added.length / 4), Math.ceil((added.length * 3) / 4));
    const ridersMs = kept.reduce((sum, value) => sum + value, 0) / Math.max(kept.length, 1);
    const result = {
      riders: riders.length,
      // Everything sixteen riders add to a frame, the graphics card's work included.
      ridersMs,
      // Of that, the time spent in this thread: posing them, and handing them to the graphics card.
      updateMs: withRiders.updateMs,
      submitMs: withRiders.submitMs - without.submitMs,
      frameWithRidersMs: withRiders.frameMs,
      frameWithoutMs: emptyMs,
      drawCallsPerRider: (withRiders.calls - without.calls) / riders.length,
      trianglesPerRider: (withRiders.triangles - without.triangles) / riders.length,
      pixelsWide: picture.width,
      pixelsHigh: picture.height,
    };
    window.previewBench = result;
    describe(
      `\nbench: ${riders.length} riders add ${result.ridersMs.toFixed(2)} ms a frame, graphics card included (${withRiders.frameMs.toFixed(2)} with, ${emptyMs.toFixed(2)} without)\n` +
        `in this thread: ${result.updateMs.toFixed(3)} ms posing them + ${result.submitMs.toFixed(3)} ms drawing them; ` +
        `${result.drawCallsPerRider} draw calls and ${Math.round(result.trianglesPerRider)} triangles a rider (${RIDER_DRAW_CALLS} calls expected); ${picture.width}x${picture.height}`,
    );
    for (const rider of riders) rider.object.visible = true;
    draw();
    window.previewReady = true;
  }
}
