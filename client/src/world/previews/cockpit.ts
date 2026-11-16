// A page for looking at the cockpit by itself: http://localhost:5173/?preview=cockpit
//
// It stands in for the game with as little as possible: a sky that fades to the horizon, a road
// that moves under the wheel, and the same sun and sky light on the bike as the world would give.
//
// In the address:
//   kmh, cadence, power, hr, grade   the ride (defaults: 29 km/h, 88 rpm, 210 W, 141 bpm, 2.4 %)
//   turn      how the road bends, as the radius of the bend in metres: 30 bends right, -30 left
//   lean      the rider's head, in degrees, positive to the right
//   az, el    where the sun is: compass bearing and height in degrees
//   heading   the compass bearing ridden along (default 0, north)
//   arms      sleeves, bare or none
//   frame, jersey, glove, tape   colours, as rrggbb
//   fov, pitch   the camera, in place of the cockpit's own
//   t         a fixed moment in seconds: the picture is then the same every time
//   paused    hold everything still
//   exposure  brightness, in place of the page's own guess
//   orbit     look at the bars from outside instead: bearing,height,distance (degrees, degrees, metres)
//   shift     move the whole cockpit from where it is composed: x,y,z in metres

import * as THREE from "three";
import { skyRadiance } from "../atmosphere";
import { type CockpitState, createCockpit } from "../cockpit";
import { type Arms, EYE_TO_BAR } from "../cockpitGeometry";
import { createModelLight, MODEL_LIGHTING, MODEL_VERTEX } from "../modelLight";
import { EYE_HEIGHT_M } from "../../ride/camera";
import { riderAsset } from "../riderAsset";

declare global {
  interface Window {
    previewReady?: boolean;
    /** Draw calls and triangles of the cockpit's own pass in the last frame. */
    cockpitStats?: { drawCalls: number; triangles: number };
    /**
     * What the cockpit's pass costs, in milliseconds a frame: the difference in whole-frame time
     * with and without it, over `frames` frames each way. (The graphics card's own timer is no
     * use here: on Apple's chips it times the whole frame, whatever it is put around.)
     */
    measureCockpit?: (frames?: number) => { cockpitMs: number; frameWithMs: number; frameWithoutMs: number };
  }
}

const ROAD_FRAGMENT = /* glsl */ `
${MODEL_LIGHTING}
uniform float uTravel;   // metres ridden
uniform float uTurn;     // how the road bends, radians per metre
uniform vec3 uHorizon;
uniform vec3 uAhead;     // the way the rider is heading, flat
varying vec3 vWorld;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void main() {
  // Along the road and across it, from the rider. A bend carries the road sideways with distance.
  float ahead = dot(vWorld, uAhead);
  float across = dot(vWorld, vec3(-uAhead.z, 0.0, uAhead.x)) - 0.5 * uTurn * ahead * abs(ahead);
  vec2 ground = vec2(across, ahead + uTravel);
  // The rider is 1.4 m to the right of the centre line of a road 7 m wide.
  float fromCentre = across + 1.4;
  float onRoad = 1.0 - smoothstep(3.5, 3.62, abs(fromCentre));
  float grit = noise(ground * 9.0) * 0.5 + noise(ground * 37.0) * 0.5;
  vec3 asphalt = vec3(0.075, 0.074, 0.076) * (0.8 + 0.4 * grit) * (0.92 + 0.16 * noise(ground * 0.6));
  vec3 verge = mix(vec3(0.09, 0.075, 0.05), vec3(0.06, 0.085, 0.035), noise(ground * 0.9)) * (0.7 + 0.6 * noise(ground * 6.0));
  float dash = step(0.5, fract(ground.y / 12.0)) * (1.0 - smoothstep(0.07, 0.085, abs(fromCentre)));
  float edges = 1.0 - smoothstep(0.06, 0.075, abs(abs(fromCentre) - 3.25));
  vec3 albedo = mix(verge, mix(asphalt, vec3(0.55, 0.54, 0.5), max(dash, edges) * 0.9), onRoad);
  vec3 colour = lightSurface(albedo, 0.9, 0.0, vec3(0.0, 1.0, 0.0), normalize(cameraPosition - vWorld), 1.0);
  // Haze towards the horizon.
  float far = length(vWorld.xz - cameraPosition.xz);
  colour = mix(colour, uHorizon, 1.0 - exp(-far / 900.0));
  gl_FragColor = vec4(colour, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const SKY_VERTEX = /* glsl */ `
varying vec3 vDirection;
void main() {
  vDirection = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
}
`;

const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uHorizon;
uniform vec3 uZenith;
varying vec3 vDirection;
void main() {
  float up = max(normalize(vDirection).y, 0.0);
  vec3 colour = mix(uHorizon, uZenith, pow(up, 0.55));
  gl_FragColor = vec4(colour, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export async function start(root: HTMLElement): Promise<void> {
  const query = new URLSearchParams(location.search);
  const number = (name: string, fallback: number): number => {
    const value = Number.parseFloat(query.get(name) ?? "");
    return Number.isFinite(value) ? value : fallback;
  };
  const list = (name: string): number[] | null => {
    const values = (query.get(name) ?? "").split(",").map(Number.parseFloat);
    return values.length === 3 && values.every(Number.isFinite) ? values : null;
  };
  const colour = (name: string): number | undefined => {
    const value = Number.parseInt(query.get(name) ?? "", 16);
    return Number.isFinite(value) ? value : undefined;
  };
  const optional = (name: string): number | null => (query.get(name) === "none" ? null : number(name, Number.NaN));

  const sunAzimuth = number("az", 258);
  const sunElevation = number("el", 19.1);
  const light = createModelLight(sunAzimuth, sunElevation);
  const armsAsked = query.get("arms");
  const arms: Arms = armsAsked === "bare" || armsAsked === "none" ? armsAsked : "sleeves";
  const colours = Object.fromEntries(
    (["frame", "jersey", "cuff", "glove", "tape", "accent"] as const).flatMap((name) => {
      const value = colour(name);
      return value === undefined ? [] : [[name, value]];
    }),
  );
  const cockpit = createCockpit(light, { arms, colours });
  // The bike and arms come from files: wait for them (or for word that there are none), so the first picture has them.
  await new Promise<void>((done) => riderAsset(() => done()));

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setPixelRatio(number("dpr", window.devicePixelRatio));
  root.replaceChildren(renderer.domElement);
  Object.assign(renderer.domElement.style, { display: "block", width: "100vw", height: "100vh" });
  Object.assign(document.body.style, { margin: "0", overflow: "hidden", background: "#000" });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(number("fov", cockpit.view.fovDeg), 1, 0.05, 4000);
  scene.add(camera);
  camera.add(cockpit.object);
  const shift = list("shift");
  if (shift) cockpit.object.position.set(shift[0] ?? 0, shift[1] ?? 0, shift[2] ?? 0);

  // The way the rider is heading, in the world's axes: x east, z south.
  const heading = (number("heading", 0) * Math.PI) / 180;
  const ahead = new THREE.Vector3(Math.sin(heading), 0, -Math.cos(heading));
  const sunDirection = light.uSunDir.value;
  const towards = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(...skyRadiance([x, y, z], [sunDirection.x, sunDirection.y, sunDirection.z]));
  const horizon = towards(ahead.x, 0.03, ahead.z);
  const zenith = towards(ahead.x * 0.3, 0.95, ahead.z * 0.3);

  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { ...light, uTravel: { value: 0 }, uTurn: { value: 0 }, uHorizon: { value: horizon }, uAhead: { value: ahead } },
      vertexShader: MODEL_VERTEX,
      fragmentShader: ROAD_FRAGMENT,
    }),
  );
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(3000, 32, 16),
    new THREE.ShaderMaterial({ uniforms: { uHorizon: { value: horizon }, uZenith: { value: zenith } }, vertexShader: SKY_VERTEX, fragmentShader: SKY_FRAGMENT, side: THREE.BackSide, depthWrite: false }),
  );
  sky.frustumCulled = false;
  scene.add(sky, road);

  // The game opens and closes its eye to the brightness of the scene. Here that is guessed from
  // the light falling on the road, which is most of the picture.
  const litGround = light.uSunLight.value.clone().multiplyScalar(Math.max(sunDirection.y, 0));
  const skyDown = towards(0, 1, 0).multiplyScalar(Math.PI * 0.6);
  const seen = (0.09 / Math.PI) * (0.2126 * (litGround.x + skyDown.x) + 0.7152 * (litGround.y + skyDown.y) + 0.0722 * (litGround.z + skyDown.z)) * 1.6;
  renderer.toneMappingExposure = number("exposure", 1.18 * Math.min(Math.max((0.17 / Math.max(seen, 1e-4)) ** 0.85, 0.45), 3.2));

  const turnRadius = number("turn", 0);
  const turn = turnRadius === 0 ? 0 : 1 / turnRadius;
  const state: CockpitState = {
    timeS: 0,
    speedMps: number("kmh", 29) / 3.6,
    cadenceRpm: optional("cadence") === null ? null : number("cadence", 88),
    powerW: optional("power") === null ? null : number("power", 210),
    heartRateBpm: optional("hr") === null ? null : number("hr", 141),
    gradePct: number("grade", 2.4),
    turn,
    leanRad: (number("lean", 0) * Math.PI) / 180,
    paused: query.has("paused"),
  };

  const pitch = (number("pitch", cockpit.view.pitchDownDeg) * Math.PI) / 180;
  // The cockpit is made for its own view's pitch. Looking down further here, say to see the
  // front wheel as a headset would show it, must not tip the bike with the camera.
  cockpit.object.rotation.x = pitch - (cockpit.view.pitchDownDeg * Math.PI) / 180;
  const orbit = list("orbit");
  const place = (): void => {
    camera.position.set(0, EYE_HEIGHT_M, 0);
    camera.up.set(0, 1, 0);
    camera.lookAt(ahead.x * Math.cos(pitch), EYE_HEIGHT_M - Math.sin(pitch), ahead.z * Math.cos(pitch));
    camera.rotateZ(-state.leanRad);
  };
  // Looking on from outside, the cockpit stays where the rider's eye has it and another camera circles the bars.
  const outside = new THREE.PerspectiveCamera(40, 1, 0.02, 4000);
  const placeOutside = (): void => {
    if (!orbit) return;
    camera.updateMatrixWorld(true);
    const bars = camera.localToWorld(new THREE.Vector3(...EYE_TO_BAR).applyAxisAngle(new THREE.Vector3(1, 0, 0), pitch));
    const bearing = ((orbit[0] ?? 0) * Math.PI) / 180;
    const height = ((orbit[1] ?? 0) * Math.PI) / 180;
    const distance = orbit[2] ?? 0.8;
    // Bearing 0 looks from behind the rider, 90 from the rider's right, 180 from ahead.
    const back = ahead.clone().multiplyScalar(-Math.cos(bearing)).add(new THREE.Vector3(-ahead.z, 0, ahead.x).multiplyScalar(Math.sin(bearing)));
    outside.position.copy(bars).addScaledVector(back, Math.cos(height) * distance).add(new THREE.Vector3(0, Math.sin(height) * distance, 0));
    outside.lookAt(bars);
  };

  const resize = (): void => {
    const { innerWidth: width, innerHeight: height } = window;
    renderer.setSize(width, height, false);
    for (const each of [camera, outside]) {
      each.aspect = width / height;
      each.updateProjectionMatrix();
    }
  };
  window.addEventListener("resize", resize);
  resize();

  const fixed = query.has("t") ? number("t", 0) : null;
  const uniforms = road.material.uniforms as { uTravel: THREE.IUniform<number>; uTurn: THREE.IUniform<number> };
  // As in the game, the cockpit is drawn in a pass of its own over the finished world, between
  // near and far planes that suit something an arm's length away.
  const COCKPIT_LAYER = 1;
  cockpit.object.traverse((child) => child.layers.set(COCKPIT_LAYER));
  renderer.autoClear = false;
  const world = (): void => {
    renderer.clear();
    const eye = orbit ? outside : camera;
    eye.layers.set(0);
    renderer.render(scene, eye);
  };
  const overlay = (): void => {
    const eye = orbit ? outside : camera;
    const { near, far } = eye;
    eye.layers.set(COCKPIT_LAYER);
    eye.near = 0.05;
    eye.far = 5;
    eye.updateProjectionMatrix();
    renderer.clearDepth();
    renderer.render(scene, eye);
    window.cockpitStats = { drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    eye.near = near;
    eye.far = far;
    eye.updateProjectionMatrix();
  };
  const draw = (timeS: number): void => {
    state.timeS = timeS;
    cockpit.update(state);
    uniforms.uTravel.value = state.paused ? 0 : (state.speedMps * timeS) % 6000;
    uniforms.uTurn.value = turn;
    place();
    placeOutside();
    world();
    overlay();
  };

  window.measureCockpit = (frames = 600) => {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const pixel = new Uint8Array(4);
    // Reading a pixel back is the one thing that makes the browser wait for the graphics card
    // to finish what it was given, so the time around it is the time the drawing took.
    const settle = (): void => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const batchMs = (withCockpit: boolean): number => {
      const from = performance.now();
      for (let i = 0; i < 20; i++) {
        world();
        if (withCockpit) overlay();
        settle();
      }
      return (performance.now() - from) / 20;
    };
    // Short batches each way in turn, and the middle one of each kept: other work on the machine
    // comes and goes, and this way it falls on both alike.
    const withIt: number[] = [];
    const without: number[] = [];
    batchMs(true);
    for (let round = 0; round < Math.max(Math.round(frames / 20), 3); round++) {
      without.push(batchMs(false));
      withIt.push(batchMs(true));
    }
    const middle = (values: number[]): number => values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
    const frameWithMs = middle(withIt);
    const frameWithoutMs = middle(without);

    return { cockpitMs: frameWithMs - frameWithoutMs, frameWithMs, frameWithoutMs };
  };

  // The computer's numbers are set in the product's typeface; wait for it so the first picture has them right.
  await Promise.race([document.fonts.load('800 60px "Archivo Variable"').catch(() => undefined), new Promise((done) => setTimeout(done, 1500))]);

  if (fixed !== null) {
    // The motion is worked out step by step, so a fixed moment is reached by stepping up to it.
    const steps = Math.max(Math.round(fixed * 60), 1);
    for (let i = 0; i <= steps; i++) {
      state.timeS = (fixed * i) / steps;
      cockpit.update(state);
    }
    draw(fixed);
    window.previewReady = true;
    window.addEventListener("resize", () => draw(fixed));
    return;
  }
  const from = performance.now();
  const frame = (): void => {
    draw((performance.now() - from) / 1000);
    window.previewReady = true;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
