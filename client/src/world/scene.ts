// Builds the world from loaded data and draws it.

import * as THREE from "three";
import { AIR, harmonicsOfSky, moonLight, type Rgb, skyHarmonics, skyRadiance, sunLight, sunLightAt, type Vec3 } from "./atmosphere";
import { CLOUDS, cloudFieldAt, cloudShape, directThrough, fieldQuantiles, meanDirect, thicknessOf } from "./clouds";
import type { WorldData } from "./loadWorld";
import { type MoonPosition, moonBrightness, moonDirection } from "./moon";
import { NOISE_REPEAT, NOISE_SIZE, noiseData } from "./noise";
import { createFinish } from "./post";
import { createProps } from "./props";
import { createRain } from "./rain";
import { tileTriangles } from "./tiles";
import { ISLAND_LATITUDE_DEG, type SunPosition, sunDirection } from "./sun";
import {
  ROAD_FRAGMENT,
  ROAD_VERTEX,
  SEA_FRAGMENT,
  SEA_VERTEX,
  SKY_BAKE_FRAGMENT,
  SKY_BAKE_VERTEX,
  SKY_CLOUDS_FRAGMENT,
  SKY_FRAGMENT,
  SKY_SHRINK_FRAGMENT,
  SKY_VERTEX,
  TERRAIN_FRAGMENT,
  TERRAIN_VERTEX,
} from "./shaders";
import { CLEAR_SKY, rainStrength, type Weather } from "./weather";

const NEAR_M = 0.4;
const FAR_M = 160_000;
/** Vertical field of view, in degrees. */
const FIELD_OF_VIEW = 58;
/** The asphalt mesh is a little wider than the road so its broken edge can be cut in the shader. */
const ROAD_EDGE_MARGIN_M = 0.3;
const CROSSFALL = 0.015;
/** Sun shadows are drawn live within this distance of the camera; beyond it the baked ones serve. */
const SHADOW_RANGE_M = 130;
const DEFAULT_SHADOW_MAP_SIZE = 3072;
/** The shadow camera stands this far towards the sun and sees this deep a slab of the world. */
const SHADOW_DISTANCE_M = 450;
const SHADOW_DEPTH_M = 400;
/** The picture of the sky is worked out again once the sun has moved this far, in degrees; the Moon may move further. */
const SKY_REFRESH_DEG = 0.1;
const MOON_REFRESH_DEG = 0.25;
const SKY_SIZE = { width: 1024, height: 512 };
/**
 * The light falling from the sky is worked out from its picture read back this small: the top
 * half of the sky at 11 degrees a pixel, which is the picture's own sixth blurred copy.
 */
const SKY_READ = { width: 32, height: 8, lod: 5 };
/** With clouds moving, the sky's picture is redrawn at most this often (seconds), and only once they have moved this far (metres). */
const CLOUD_REFRESH_S = 0.4;
const CLOUD_REFRESH_M = 40;
/** The cloud layer moves faster than the wind near the ground. */
const WIND_ALOFT = 1.6;
/** The light the look was tuned under, used until the ride sets the sun. */
const FIRST_SUN: SunPosition = { azimuthDeg: 258, elevationDeg: 19.1 };
/** The sun stops lighting the air over the island somewhere below this. */
const SUN_GONE_DEG = -20;
/** The Moon is drawn this many times its true size: at its true half a degree it is a dozen pixels and its shape is lost. */
const MOON_SIZE = 2.6;
const MOON_RADIUS_RAD = 0.00452 * MOON_SIZE;
/**
 * The rider's lamp. It sits on the handlebars, below and ahead of the eye, and points along the
 * road: the eye looks slightly down at the road, the lamp does not.
 */
const LAMP = {
  strength: 420,
  colour: [1, 0.97, 0.91] as const,
  aheadM: 0.5,
  belowM: 0.55,
  raisedDeg: 1.3,
  /** It comes on when the light falling on level ground drops below the first, and goes off above the second. */
  onBelow: 0.25,
  offAbove: 0.42,
  fadeS: 0.6,
};
/** Seconds for dry ground to get wet in the rain, and for wet ground to dry once it stops. */
const WETTING_S = 45;
const DRYING_S = 600;
/** The look's own haze is that of air you can see 35 km through; thicker air than this is not drawn, so the road stays visible. */
const CLEAR_AIR_M = 35_000;
const THICKEST_AIR_M = 1_500;

export interface LookSettings {
  /** Haze: density at sea level per metre, and the height over which it thins out. */
  hazeDensity: number;
  hazeScaleHeightM: number;
  /**
   * How fast the rider moves, in metres a second, for the slant of the rain. Normally left out:
   * the scene sees for itself how the camera moves. A still picture has no movement to see.
   */
  riderSpeedMps?: number;
}

/** Everything about the moment being shown that the world's look depends on. */
export interface Conditions {
  sun: SunPosition;
  /** Left out or null: no Moon. */
  moon?: MoonPosition | null;
  /** Left out: dry, under a clear sky. */
  weather?: Weather;
  /**
   * A clock in seconds that runs on from call to call; the clouds drift by it. Left out: they
   * stand still. A jump of more than half a minute is taken as a new moment, not as drift.
   */
  timeS?: number;
  /**
   * How wet the ground is, 0 dry to 1 soaked. Normally left out: the ground gets wet when it
   * rains and dries again afterwards, by itself.
   */
  wetness?: number;
}

/** "auto": on when it is dark enough to need it. */
export type HeadlightMode = "auto" | "on" | "off";

export const DEFAULT_LOOK: LookSettings = {
  hazeDensity: 0.000038,
  hazeScaleHeightM: 1400,
};

/** The shared noise as a texture for the shaders (see noise.ts). */
function noiseTexture(data: Uint8Array): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, NOISE_SIZE, NOISE_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const RAD = Math.PI / 180;
const luminance = (c: readonly number[]): number => 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);
const smooth = (from: number, to: number, value: number): number => {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};
const angleDeg = (a: Vec3, b: Vec3): number => Math.acos(Math.min(Math.max(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1), 1)) / RAD;

export interface WorldView {
  readonly camera: THREE.PerspectiveCamera;
  readonly look: LookSettings;
  /**
   * Sets the moment being shown: where the sun and the Moon stand, and the weather. Light,
   * shadows, the sky, the clouds, the rain and the wet road all follow. Cheap to call every frame.
   */
  setConditions(conditions: Conditions): void;
  /** Puts the sun somewhere in the sky, under a clear, dry, moonless sky. The same as `setConditions({ sun })`. */
  setSun(sun: SunPosition): void;
  /** The rider's lamp. "auto" by default: it comes on by itself when it gets dark. */
  headlight: HeadlightMode;
  /**
   * The light of the moment, for things modelled outside the world (see modelLight.ts): the sun
   * or the Moon as it reaches the rider, clouds included, and the light of the sky.
   */
  readonly light: { uSunDir: { value: THREE.Vector3 }; uSunLight: { value: THREE.Vector3 }; uSh: { value: THREE.Vector3[] } };
  /**
   * Every uniform the world's own surfaces share (sun, sky, haze, shadows, the lamp, rain, the
   * island's maps), for things that should be lit and hazed exactly as the land is: give them to a
   * material whose fragment shader includes `COMMON` from shaders.ts. Used by reference, so they
   * follow the moment by themselves.
   */
  readonly uniforms: Record<string, THREE.IUniform>;
  /** Puts something of the caller's own into the world, and takes it out again. It casts a shadow like everything else. */
  add(object: THREE.Object3D): void;
  remove(object: THREE.Object3D): void;
  /**
   * Shows something from the eye itself, over the world: the rider's own handlebars and hands.
   * The object is in the eye's space (origin at the eye, -z ahead, +y up, metres) and is drawn in
   * a pass of its own, because it is closer than the world's near plane. `null` takes it away.
   */
  setOverlay(object: THREE.Object3D | null): void;
  /** Draws one frame. `timeS` drives the sea and the rain. */
  render(timeS: number): void;
  resize(width: number, height: number, pixelRatio: number): void;
  /** Milliseconds the last frame took to submit. */
  readonly triangles: number;
  dispose(): void;
}

/**
 * A strip of asphalt along the centreline, with what the road shader needs at each vertex.
 * A loop gets one more row of vertices, on top of the first, to close it.
 */
function buildRoadGeometry(centre: Float32Array, halfWidth: number, spacing: number, closed: boolean): THREE.BufferGeometry {
  const points = Math.floor(centre.length / 3);
  const count = closed ? points + 1 : points;
  const edge = halfWidth + ROAD_EDGE_MARGIN_M;
  const offsets = [-edge, -halfWidth * 0.5, 0, halfWidth * 0.5, edge];
  const across = offsets.length;
  const position = new Float32Array(count * across * 3);
  const normal = new Float32Array(count * across * 3);
  const along = new Float32Array(count * across * 3);
  const uv = new Float32Array(count * across * 2);
  const point = (i: number): THREE.Vector3 => {
    const k = closed ? ((i % points) + points) % points : Math.min(Math.max(i, 0), points - 1);
    return new THREE.Vector3(centre[k * 3], centre[k * 3 + 1], centre[k * 3 + 2]);
  };
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < count; i++) {
    const here = point(i);
    const tangent = point(i + 1).sub(point(i - 1)).normalize();
    const side = new THREE.Vector3().crossVectors(up, tangent).normalize();
    const surface = new THREE.Vector3().crossVectors(tangent, side).normalize();
    offsets.forEach((offset, j) => {
      const k = i * across + j;
      const p = here.clone().addScaledVector(side, offset);
      p.y -= Math.abs(offset) * CROSSFALL;
      position.set([p.x, p.y, p.z], k * 3);
      normal.set([surface.x, surface.y, surface.z], k * 3);
      along.set([tangent.x, tangent.y, tangent.z], k * 3);
      uv.set([offset, i * spacing], k * 2);
    });
  }

  const index: number[] = [];
  for (let i = 0; i < count - 1; i++) {
    for (let j = 0; j < across - 1; j++) {
      const a = i * across + j;
      const b = a + across;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute("aAlong", new THREE.BufferAttribute(along, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

export interface WorldViewOptions {
  /** Width and height of the near-shadow map, in texels. Larger is crisper and costs more. */
  shadowMapSize?: number;
}

export function createWorldView(
  canvas: HTMLCanvasElement,
  data: WorldData,
  look: LookSettings = { ...DEFAULT_LOOK },
  options: WorldViewOptions = {},
): WorldView {
  const SHADOW_MAP_SIZE = options.shadowMapSize ?? DEFAULT_SHADOW_MAP_SIZE;
  const { info, textures } = data;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, NEAR_M, FAR_M);
  // What is drawn from the eye over the world (the rider's own bike): its own scene and its own
  // camera, the same eye with a near plane a hand's breadth away.
  const overlayScene = new THREE.Scene();
  const overlayCamera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 1, 0.05, 5);
  overlayScene.add(overlayCamera);
  let overlay: THREE.Object3D | null = null;

  // The sky is a picture worked out for where the sun and the Moon stand (see atmosphere.ts). It is
  // kept twice: the clear sky alone, and the same with the cloud layer drawn over it. The second
  // has blurred copies and is what hazes, lights and is mirrored by the land. The sky that is
  // seen is the first, with the clouds drawn over it sharply, pixel by pixel.
  const picture = (mips: boolean): THREE.WebGLRenderTarget =>
    new THREE.WebGLRenderTarget(SKY_SIZE.width, SKY_SIZE.height, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: mips,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
    });
  const airTarget = picture(false);
  const skyTarget = picture(true);
  const readTarget = new THREE.WebGLRenderTarget(SKY_READ.width, SKY_READ.height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
  });
  const noise = noiseData();
  const cloudQuantile = fieldQuantiles(noise, NOISE_SIZE);

  const shared = {
    uSunDir: { value: new THREE.Vector3() },
    uSunLight: { value: new THREE.Vector3() },
    uKeyLight: { value: new THREE.Vector3() },
    uSh: { value: Array.from({ length: 9 }, () => new THREE.Vector3()) },
    uSky: { value: skyTarget.texture as THREE.Texture },
    uAir: { value: airTarget.texture as THREE.Texture },
    uHorizonA: { value: textures.horizon[0] ?? null },
    uHorizonB: { value: textures.horizon[0] ?? null },
    uHorizonPickA: { value: new THREE.Vector4(1, 0, 0, 0) },
    uHorizonPickB: { value: new THREE.Vector4(1, 0, 0, 0) },
    uHorizonMix: { value: 0 },
    uSunElevation: { value: 0 },
    uHaze: { value: new THREE.Vector3(look.hazeDensity, 1 / look.hazeScaleHeightM, 1) },
    uTime: { value: 0 },
    uNoise: { value: noiseTexture(noise) },
    uShadowDepthM: { value: SHADOW_DEPTH_M },
    uShadowTexelM: { value: (SHADOW_RANGE_M * 2) / SHADOW_MAP_SIZE },
    uShadowMap: { value: null as THREE.Texture | null },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uShadowRange: { value: SHADOW_RANGE_M },
    uLight: { value: textures.light },
    uIsland: {
      value: new THREE.Vector4(info.island.minX, info.island.minZ, 1 / info.island.sizeX, 1 / info.island.sizeZ),
    },
    // weather
    uWet: { value: new THREE.Vector4() },
    uCloudShape: { value: new THREE.Vector4(1, 1, 0, CLOUDS.heightM) },
    uCloudDrift: { value: new THREE.Vector2() },
    uCloudLight: { value: new THREE.Vector3() },
    uCloudLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uCloudAmbient: { value: new THREE.Vector3() },
    uCloudOrigin: { value: new THREE.Vector3() },
    uCloudDeck: { value: 0 },
    // the rider's lamp
    uHeadPos: { value: new THREE.Vector4() },
    uHeadDir: { value: new THREE.Vector3(0, 0, -1) },
    uHeadColour: { value: new THREE.Vector3(...LAMP.colour) },
    // what the sky shows beyond the air
    uSunDiscDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunDisc: { value: new THREE.Vector3() },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uMoonLit: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDisc: { value: new THREE.Vector4() },
    uStars: { value: 0 },
    uStarTurn: { value: new THREE.Matrix3() },
  };

  // --- the sky's pictures
  const fullScreen = new THREE.PlaneGeometry(2, 2);
  const flatCamera = new THREE.Camera();
  const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>): { scene: THREE.Scene; material: THREE.ShaderMaterial } => {
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: SKY_BAKE_VERTEX, fragmentShader, depthTest: false, depthWrite: false });
    const quad = new THREE.Mesh(fullScreen, material);
    quad.frustumCulled = false;
    const holder = new THREE.Scene();
    holder.add(quad);
    return { scene: holder, material };
  };
  const airUniforms = {
    uSunDir: { value: new THREE.Vector3() },
    uSunPower: { value: 1 },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uMoonPower: { value: 0 },
    uNightSky: { value: new THREE.Vector3(...AIR.nightSky).multiply(new THREE.Vector3(...AIR.sun)) },
  };
  const airPass = pass(SKY_BAKE_FRAGMENT, airUniforms);
  const cloudsPass = pass(SKY_CLOUDS_FRAGMENT, shared);
  const readPass = pass(SKY_SHRINK_FRAGMENT, { uSky: shared.uSky, uLod: { value: SKY_READ.lod } });
  const draw = (from: { scene: THREE.Scene }, into: THREE.WebGLRenderTarget): void => {
    renderer.setRenderTarget(into);
    renderer.render(from.scene, flatCamera);
    renderer.setRenderTarget(null);
  };

  // --- the moment being shown
  let conditions: Conditions = { sun: FIRST_SUN };
  /** Where the sun and the Moon stand, as unit vectors, and what each sends down. */
  let sunDir: Vec3 = sunDirection(FIRST_SUN);
  let moonDir: Vec3 = [0, -1, 0];
  /** Whichever of the two lights the land, before any cloud. Black on a moonless night. */
  let keyDir: Vec3 = sunDir;
  let keyLight: Rgb = [0, 0, 0];
  /** The share of that light reaching the ground on average, under the clouds of the moment. */
  let directShare = 1;
  /** 0 by day to 1 once it is fully dark. */
  let night = 0;
  /** 0 dry to 1 a downpour. */
  let rain = 0;
  const wind = new THREE.Vector2();
  /** How wet the ground is, 0 to 1. It has a memory: see `settle`. */
  let wetness = 0;
  let wetnessKnown = false;
  let lastCloudClockS: number | null = null;
  let headlight: HeadlightMode = "auto";
  /** 0 off to 1 fully on: the lamp fades up and down. */
  let lampLevel = 0;
  let lampWanted = false;

  /** What the clear sky's picture was last drawn for. */
  let airDrawnFor: { sun: Vec3; sunPower: number; moon: Vec3; moonPower: number } | null = null;
  /** What the picture with clouds was last drawn for. */
  let cloudsDrawnFor: { shape: THREE.Vector4; deck: number; drift: THREE.Vector2; origin: THREE.Vector3; atMs: number } | null = null;
  let skyStale = true;
  let reading = false;
  let lightKnown = false;
  /** The zenith's light for the sun and the Moon of the moment, kept so it is not worked out every frame. */
  let overheadFor: { sun: Vec3; moon: Vec3; moonPower: number; light: Rgb } | null = null;

  /** Works out everything that follows from the conditions alone. The sky's pictures follow in `drawSky`. */
  function applyConditions(): void {
    const { sun, moon = null, weather = CLEAR_SKY } = conditions;
    sunDir = sunDirection(sun);
    moonDir = moon ? moonDirection(moon) : [0, -1, 0];
    const sunDirect = sunLight(sunDir);
    const moonPower = moon ? moonBrightness(moon) : 0;
    const moonDirect = moonLight(moonDir, moonPower);

    // One of the two lights the land and casts its shadows: the brighter. As one hands over to
    // the other both are faint, and the light is taken down to nothing at the moment itself, so
    // the shadows do not swing across the land in one frame.
    const fromSun = luminance(sunDirect);
    const fromMoon = luminance(moonDirect);
    const byMoon = fromMoon > fromSun;
    const stronger = Math.max(fromSun, fromMoon);
    const share = stronger > 0 ? 1 - (Math.min(fromSun, fromMoon) / stronger) ** 2 : 0;
    const key = byMoon && moon ? moon : sun;
    keyDir = byMoon ? moonDir : sunDir;
    keyLight = (byMoon ? moonDirect : sunDirect).map((value) => value * share) as Rgb;
    // The shadow camera cannot look along the ground; by then there is no light left to shadow.
    const held = sunDirection({ azimuthDeg: key.azimuthDeg, elevationDeg: Math.max(key.elevationDeg, 1.5) });
    shared.uSunDir.value.set(...held);
    shared.uKeyLight.value.set(...keyLight);
    shared.uSunElevation.value = key.elevationDeg * RAD;

    // The two recorded horizons either side of its bearing.
    const directions = info.maps.horizonDirections;
    const at = ((((key.azimuthDeg % 360) + 360) % 360) / 360) * directions;
    const first = Math.floor(at) % directions;
    const second = (first + 1) % directions;
    const pick = (index: number, into: THREE.Vector4): THREE.Texture | null => {
      into.set(0, 0, 0, 0).setComponent(index % 4, 1);
      return textures.horizon[Math.floor(index / 4)] ?? null;
    };
    shared.uHorizonA.value = pick(first, shared.uHorizonPickA.value);
    shared.uHorizonB.value = pick(second, shared.uHorizonPickB.value);
    shared.uHorizonMix.value = at - Math.floor(at);

    // Night falls between sunset and the end of civil twilight, and a little beyond.
    night = smooth(0.5, -8, sun.elevationDeg);

    // --- what the sky shows beyond the air
    shared.uSunDiscDir.value.set(...sunDir);
    shared.uSunDisc.value.set(...sunDirect).multiplyScalar(1400);
    shared.uStars.value = smooth(-2, -8, sun.elevationDeg);
    // The stars turn about the pole with the sun: they keep their places relative to it through
    // the night. (Which stars are up in which season is not modelled; they are not real stars.)
    const lat = ISLAND_LATITUDE_DEG * RAD;
    const pole = new THREE.Vector3(0, Math.sin(lat), -Math.cos(lat));
    const south = new THREE.Vector3(0, Math.cos(lat), Math.sin(lat));
    const hourAngle = Math.atan2(-sunDir[0], south.dot(new THREE.Vector3(...sunDir)));
    shared.uStarTurn.value.setFromMatrix4(new THREE.Matrix4().makeRotationAxis(pole, -hourAngle));

    shared.uMoonDir.value.set(...moonDir);
    if (moon && moon.elevationDeg > -1.5) {
      // Its face is sunlit rock, as bright by night as by day. Here it is drawn fainter at night,
      // or it would be a white hole in a picture exposed for moonlight, with no seas to see.
      const level = 0.4 + (0.03 - 0.4) * night;
      const tint = sunLightAt(moonDir, AIR.observerM);
      shared.uMoonDisc.value.set((tint[0] / AIR.sun[0]) * level, (tint[1] / AIR.sun[1]) * level, (tint[2] / AIR.sun[2]) * level, MOON_RADIUS_RAD);
      // The lit side faces the sun. How far round the lit half is turned towards us follows from
      // the share of the disc that is lit, so a caller can ask for any phase.
      const towardsSun = new THREE.Vector3(...sunDir);
      const towardsMoon = new THREE.Vector3(...moonDir);
      const sideways = towardsSun.clone().addScaledVector(towardsMoon, -towardsSun.dot(towardsMoon));
      if (sideways.lengthSq() < 1e-6) sideways.set(0, 1, 0).addScaledVector(towardsMoon, -towardsMoon.y);
      sideways.normalize();
      const phaseAngle = Math.acos(Math.min(Math.max(2 * moon.illumination - 1, -1), 1));
      shared.uMoonLit.value.copy(towardsMoon).multiplyScalar(-Math.cos(phaseAngle)).addScaledVector(sideways, Math.sin(phaseAngle));
    } else {
      shared.uMoonDisc.value.set(0, 0, 0, 0);
    }

    // --- the clear sky's picture: which lights it
    const sunPower = sun.elevationDeg > SUN_GONE_DEG ? 1 : 0;
    // By day the Moon adds nothing anyone could see, and is left out; it comes in as the sun goes.
    const moonInAir = moon ? AIR.moonShare * moonPower * smooth(3, -3, sun.elevationDeg) : 0;
    airUniforms.uSunDir.value.set(...sunDir);
    airUniforms.uSunPower.value = sunPower;
    airUniforms.uMoonDir.value.set(...moonDir);
    airUniforms.uMoonPower.value = moonInAir;

    // --- weather
    rain = rainStrength(weather.rainMmPerHour);
    const cover = Math.min(Math.max(weather.cloudCover, 0), 1);
    const shape = cloudShape(cover, rain, cloudQuantile);
    shared.uCloudShape.value.set(shape.threshold, shape.sharpness, shape.thickness, CLOUDS.heightM);
    shared.uCloudDeck.value = shape.thickness > 0 ? smooth(0.6, 0.97, cover) : 0;
    directShare = meanDirect(shape, cloudQuantile);
    // Up at the clouds the sun is still shining for some minutes after it has set below.
    const sunAtClouds = sunLightAt(sunDir, CLOUDS.heightM);
    const cloudsBySun = luminance(sunAtClouds) >= fromMoon;
    shared.uCloudLight.value.set(...(cloudsBySun ? sunAtClouds : moonDirect));
    shared.uCloudLightDir.value.set(...(cloudsBySun ? sunDir : moonDir));
    if (shape.thickness > 0) {
      // The blue of the sky overhead also lights the clouds, from all round.
      if (!overheadFor || angleDeg(overheadFor.sun, sunDir) > 0.2 || angleDeg(overheadFor.moon, moonDir) > 0.5 || overheadFor.moonPower !== moonInAir) {
        const up: Vec3 = [0, 1, 0];
        const light: Rgb = [AIR.nightSky[0] * AIR.sun[0], AIR.nightSky[1] * AIR.sun[1], AIR.nightSky[2] * AIR.sun[2]];
        const add = (from: Rgb, by: number): void => from.forEach((value, c) => (light[c] = (light[c] ?? 0) + value * by));
        if (sunPower > 0) add(skyRadiance(up, sunDir), 0.9);
        if (moonInAir > 0) add(skyRadiance(up, moonDir), 0.9 * moonInAir);
        overheadFor = { sun: sunDir, moon: moonDir, moonPower: moonInAir, light };
      }
      shared.uCloudAmbient.value.set(...overheadFor.light);
    }

    // The wind carries the cloud layer. It blows from a bearing, so the clouds travel the other way.
    const from = weather.windFromDeg * RAD;
    wind.set(-Math.sin(from), Math.cos(from)).multiplyScalar(Math.max(weather.windMps, 0));
    const drift = shared.uCloudDrift.value;
    const clock = conditions.timeS;
    if (clock !== undefined) {
      // The pattern repeats after this far, so the numbers can be kept small without a jump.
      const repeat = CLOUDS.unitM * NOISE_REPEAT * 5;
      if (lastCloudClockS === null) {
        // Where the layer starts depends on the clock, so no two rides begin under the same sky.
        drift.set((clock * 7.31) % repeat, (clock * 3.17) % repeat);
      } else if (Math.abs(clock - lastCloudClockS) < 30) {
        // The shaders add the drift to the place they look up, so the pattern moves the other way.
        drift.addScaledVector(wind, -(clock - lastCloudClockS) * WIND_ALOFT);
        drift.set(drift.x % repeat, drift.y % repeat);
      }
      lastCloudClockS = clock;
    }
  }

  function setConditions(next: Conditions): void {
    conditions = next;
    applyConditions();
  }

  /**
   * The light falling from the sky, from its picture read back small, clouds and all.
   * The first time it is read at once, because the first frame needs it; after that the reading
   * is left to arrive when the graphics card has it, a frame or two later, which costs nothing.
   */
  function readSkyLight(): void {
    const direct = keyLight.map((value) => value * directShare) as Rgb;
    const towards = keyDir;
    const use = (halves: Uint16Array): void => {
      const pixels = Float32Array.from(halves, (half) => THREE.DataUtils.fromHalfFloat(half));
      harmonicsOfSky(pixels, SKY_READ.width, SKY_READ.height, direct, towards).forEach((colour, i) => shared.uSh.value[i]?.set(...colour));
      lightKnown = true;
    };
    draw(readPass, readTarget);
    const buffer = new Uint16Array(SKY_READ.width * SKY_READ.height * 4);
    try {
      if (!lightKnown) {
        renderer.readRenderTargetPixels(readTarget, 0, 0, SKY_READ.width, SKY_READ.height, buffer);
        use(buffer);
      } else if (!reading) {
        reading = true;
        renderer
          .readRenderTargetPixelsAsync(readTarget, 0, 0, SKY_READ.width, SKY_READ.height, buffer)
          .then(() => use(buffer))
          .catch(() => {})
          .finally(() => {
            reading = false;
          });
      } else {
        // The last reading has not come back yet; ask again next frame.
        skyStale = true;
      }
    } catch {
      // A graphics card that will not give its picture back: fall back on the sky model followed
      // ray by ray, which knows the sun but neither clouds nor night.
      skyHarmonics(sunDir).forEach((colour, i) => shared.uSh.value[i]?.set(...colour));
      lightKnown = true;
    }
  }

  /** Redraws the sky's pictures if what they show has changed enough to see. */
  function drawSky(nowMs: number): void {
    const sunPower = airUniforms.uSunPower.value;
    const moonPower = airUniforms.uMoonPower.value;
    const airStale =
      !airDrawnFor ||
      airDrawnFor.sunPower !== sunPower ||
      (sunPower > 0 && angleDeg(airDrawnFor.sun, sunDir) >= SKY_REFRESH_DEG) ||
      (moonPower > 0 && angleDeg(airDrawnFor.moon, moonDir) >= MOON_REFRESH_DEG) ||
      Math.abs(airDrawnFor.moonPower - moonPower) > 0.03 * Math.max(airDrawnFor.moonPower, moonPower, 1e-9);
    if (airStale) {
      draw(airPass, airTarget);
      airDrawnFor = { sun: sunDir, sunPower, moon: moonDir, moonPower };
    }

    // The picture with clouds: again when the clear sky changed, and, while there are clouds,
    // a few times a second as they drift, thicken or thin.
    const shape = shared.uCloudShape.value;
    const drift = shared.uCloudDrift.value;
    const origin = shared.uCloudOrigin.value.copy(camera.position);
    const was = cloudsDrawnFor;
    let cloudsStale = airStale || !was;
    if (was && !cloudsStale && (shape.z > 0 || was.shape.z > 0) && nowMs - was.atMs > CLOUD_REFRESH_S * 1000) {
      cloudsStale =
        Math.abs(was.shape.x - shape.x) > 0.002 ||
        Math.abs(was.shape.z - shape.z) > 0.4 ||
        Math.abs(was.deck - shared.uCloudDeck.value) > 0.01 ||
        was.drift.distanceTo(drift) > CLOUD_REFRESH_M ||
        was.origin.distanceTo(origin) > CLOUD_REFRESH_M * 2;
    }
    if (cloudsStale) {
      draw(cloudsPass, skyTarget);
      cloudsDrawnFor = { shape: shape.clone(), deck: shared.uCloudDeck.value, drift: drift.clone(), origin: origin.clone(), atMs: nowMs };
      skyStale = true;
    }
    if (skyStale) {
      skyStale = false;
      readSkyLight();
    }
  }

  /** How much of the direct light the clouds let through to one place on the ground, as the shaders work it out. */
  function directAt(position: THREE.Vector3): number {
    const shape = shared.uCloudShape.value;
    if (shape.z <= 0) return 1;
    const towards = shared.uSunDir.value;
    const reach = (CLOUDS.heightM - position.y) / Math.max(towards.y, 0.14);
    const drift = shared.uCloudDrift.value;
    const field = cloudFieldAt(noise, NOISE_SIZE, position.x + towards.x * reach + drift.x, position.z + towards.z * reach + drift.y);
    return directThrough(thicknessOf(field, { threshold: shape.x, sharpness: shape.y, thickness: shape.z }));
  }

  /** Everything that changes with time rather than with the conditions: the ground getting wet, the lamp coming on. */
  function settle(dtS: number): void {
    // Rain wets the ground in under a minute; it takes ten to dry. Drizzle already makes a road shine.
    const target = conditions.wetness ?? (rain > 0.02 ? 0.55 + 0.45 * rain : 0);
    if (!wetnessKnown || conditions.wetness !== undefined) {
      wetness = target;
      wetnessKnown = true;
    } else {
      wetness += (target - wetness) * (1 - Math.exp(-dtS / (target > wetness ? WETTING_S : DRYING_S)));
    }
    if (wetness < 0.004) wetness = 0;
    shared.uWet.value.set(wetness, rain, wetness * wetness, 0);

    // The lamp: by the light falling on level ground, from the sun or the Moon and from the sky.
    const sh = shared.uSh.value;
    const fromSky = Math.PI * 0.282095 * luminance(sh[0]?.toArray() ?? []) + ((2 * Math.PI) / 3) * 0.488603 * luminance(sh[1]?.toArray() ?? []);
    const onGround = luminance(keyLight) * Math.max(keyDir[1], 0) * directShare + Math.max(fromSky, 0);
    if (onGround < LAMP.onBelow) lampWanted = true;
    else if (onGround > LAMP.offAbove) lampWanted = false;
    const on = headlight === "on" || (headlight === "auto" && lampWanted);
    lampLevel = Math.min(Math.max(lampLevel + ((on ? 1 : -1) * dtS) / LAMP.fadeS, 0), 1);
    if (dtS === 0) lampLevel = on ? 1 : 0;
  }

  setConditions({ sun: FIRST_SUN });

  // --- sky: drawn first, behind everything
  const skyMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 24),
    new THREE.ShaderMaterial({
      uniforms: shared,
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
    }),
  );
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -2;
  scene.add(skyMesh);

  // --- sea: drawn before the land without touching depth. The land hides it wherever it stands
  // above sea level, and the terrain shader drops everything below, so the shoreline is exact at
  // any distance instead of depending on depth precision.
  const seaMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: shared,
      vertexShader: SEA_VERTEX,
      fragmentShader: SEA_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    }),
  );
  seaMesh.scale.set(300_000, 1, 300_000);
  seaMesh.position.set(info.island.minX + info.island.sizeX / 2, info.seaLevelM, info.island.minZ + info.island.sizeZ / 2);
  seaMesh.frustumCulled = false;
  seaMesh.renderOrder = -1;
  scene.add(seaMesh);

  // --- terrain: one set of vertices, drawn as tiles so that ground out of view is skipped,
  // both here and in the shadow pass, and so that near ground is drawn before far ground.
  const tiling = tileTriangles(data.terrain.positions, data.terrain.indices);
  const terrainAttributes = {
    position: new THREE.BufferAttribute(data.terrain.positions, 3),
    normal: new THREE.BufferAttribute(data.terrain.normals, 3),
    aRoad: new THREE.BufferAttribute(data.terrain.roadDistance, 1),
  };
  const terrainIndex = new THREE.BufferAttribute(tiling.indices, 1);
  const terrainMaterial = new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        uGround: { value: textures.ground },
        uAlbedo: { value: textures.groundAlbedo },
        uNormal: { value: textures.groundNormal },
        uArh: { value: textures.groundArh },
        // Scanned colours pulled towards volcanic ground: black basalt, dark scoria, brown ash, red cinder.
        uTint: {
          value: [
            new THREE.Vector3(0.62, 0.59, 0.57),
            new THREE.Vector3(0.19, 0.175, 0.165),
            new THREE.Vector3(0.2, 0.17, 0.145),
            new THREE.Vector3(0.25, 0.125, 0.095),
          ],
        },
      },
      vertexShader: TERRAIN_VERTEX,
      fragmentShader: TERRAIN_FRAGMENT,
      // Every triangle of the ground faces up, and the camera is always above it.
      side: THREE.FrontSide,
  });
  const terrainTiles = tiling.tiles.map((tile) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", terrainAttributes.position);
    geometry.setAttribute("normal", terrainAttributes.normal);
    geometry.setAttribute("aRoad", terrainAttributes.aRoad);
    geometry.setIndex(terrainIndex);
    geometry.setDrawRange(tile.start, tile.count);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(...tile.centre), tile.radius);
    const mesh = new THREE.Mesh(geometry, terrainMaterial);
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
    return mesh;
  });

  // --- roads. Where one leaves another they overlap; the later one gives way by a hair of depth,
  // so the join does not flicker. Only a constant hair: an offset that grows with the slope of the
  // surface would sink distant road, seen at a shallow angle, into the ground under it.
  const roadUniforms = {
    ...shared,
    uRoadAlbedo: { value: textures.asphaltAlbedo },
    uRoadNormal: { value: textures.asphaltNormal },
    uRoadArh: { value: textures.asphaltArh },
    uHalfWidth: { value: info.road.halfWidthM },
  };
  const roads = data.routes.map((route, order) => {
    const mesh = new THREE.Mesh(
      buildRoadGeometry(route.centreline, info.road.halfWidthM, route.info.spacingM, route.info.closed),
      new THREE.ShaderMaterial({
        uniforms: roadUniforms,
        vertexShader: ROAD_VERTEX,
        fragmentShader: ROAD_FRAGMENT,
        side: THREE.DoubleSide,
        polygonOffset: order > 0,
        polygonOffsetFactor: 0,
        polygonOffsetUnits: order * 2,
      }),
    );
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    scene.add(mesh);
    return mesh;
  });

  // --- rocks and edge blocks. They share the ground's textures and cast into the near shadows.
  const terrainUniforms = terrainMaterial.uniforms;
  const props = createProps(data.rocks, data.blocks, terrainUniforms);
  for (const mesh of props.meshes) scene.add(mesh);

  // --- near shadows: the ground around the camera, seen from the sun
  const shadowTarget = new THREE.WebGLRenderTarget(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  const shadowDepth = new THREE.DepthTexture(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE, THREE.UnsignedIntType);
  shadowDepth.minFilter = shadowDepth.magFilter = THREE.NearestFilter;
  shadowTarget.depthTexture = shadowDepth;
  shared.uShadowMap.value = shadowDepth;
  const shadowCamera = new THREE.OrthographicCamera(
    -SHADOW_RANGE_M,
    SHADOW_RANGE_M,
    SHADOW_RANGE_M,
    -SHADOW_RANGE_M,
    SHADOW_DISTANCE_M - SHADOW_DEPTH_M / 2,
    SHADOW_DISTANCE_M + SHADOW_DEPTH_M / 2,
  );
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  const toTexture = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  /** Towards whatever casts the shadows: the sun, or the Moon. */
  const lightDir = shared.uSunDir.value;

  // --- rain: drawn last, over everything, and never into the shadows
  const rainfall = createRain(shared);
  scene.add(rainfall.mesh);
  const riderVelocity = new THREE.Vector3();
  const cameraWas = new THREE.Vector3();
  let cameraKnown = false;
  const size = { width: 1, height: 1 };

  function renderShadows(): void {
    // Move in whole texels, or the shadow edges crawl as the camera moves.
    const texel = (SHADOW_RANGE_M * 2) / SHADOW_MAP_SIZE;
    shadowCamera.position.copy(lightDir).multiplyScalar(SHADOW_DISTANCE_M);
    shadowCamera.lookAt(0, 0, 0);
    shadowCamera.updateMatrixWorld();
    const local = camera.position.clone().applyMatrix4(shadowCamera.matrixWorldInverse);
    local.x = Math.round(local.x / texel) * texel;
    local.y = Math.round(local.y / texel) * texel;
    local.z = -SHADOW_DISTANCE_M;
    shadowCamera.position.copy(local.applyMatrix4(shadowCamera.matrixWorld)).addScaledVector(lightDir, SHADOW_DISTANCE_M);
    shadowCamera.updateMatrixWorld();
    shadowCamera.updateProjectionMatrix();
    shared.uShadowMatrix.value
      .copy(toTexture)
      .multiply(shadowCamera.projectionMatrix)
      .multiply(shadowCamera.matrixWorldInverse);

    const raining = rainfall.mesh.visible;
    skyMesh.visible = seaMesh.visible = rainfall.mesh.visible = false;
    for (const road of roads) road.visible = false;
    scene.overrideMaterial = depthOnly;
    renderer.setRenderTarget(shadowTarget);
    renderer.clear();
    renderer.render(scene, shadowCamera);
    renderer.setRenderTarget(null);
    scene.overrideMaterial = null;
    skyMesh.visible = seaMesh.visible = true;
    rainfall.mesh.visible = raining;
    for (const road of roads) road.visible = true;
  }

  // --- finish: bloom, the eye's adaptation, tone mapping and grain (see post.ts)
  const finish = createFinish(renderer);
  let lastTimeS: number | null = null;
  const forward = new THREE.Vector3();
  const trueSun = new THREE.Vector3();

  return {
    camera,
    look,
    get triangles() {
      return renderer.info.render.triangles;
    },
    setConditions,
    setSun(sun) {
      setConditions({ sun });
    },
    get headlight() {
      return headlight;
    },
    set headlight(mode) {
      headlight = mode;
    },
    light: shared,
    uniforms: shared,
    add(object) {
      scene.add(object);
    },
    remove(object) {
      scene.remove(object);
    },
    setOverlay(object) {
      if (overlay) overlayCamera.remove(overlay);
      overlay = object;
      if (object) overlayCamera.add(object);
    },
    render(timeS) {
      // A frame that took a quarter of a second or more is a pause, not movement.
      const dtS = lastTimeS === null ? 0 : Math.min(Math.max(timeS - lastTimeS, 0), 0.25);
      shared.uTime.value = timeS;
      camera.updateMatrixWorld();
      // The sky first: the lamp decides by the light that falls from it.
      drawSky(performance.now());
      settle(dtS);

      // Haze: the look's own, thickened by what the weather says about how far one can see, and by rain.
      const weather = conditions.weather ?? CLEAR_SKY;
      const thicker = (CLEAR_AIR_M / Math.min(Math.max(weather.visibilityM, THICKEST_AIR_M), CLEAR_AIR_M * 1.4)) ** 0.7 * (1 + 1.5 * rain);
      shared.uHaze.value.set(look.hazeDensity * thicker, 1 / look.hazeScaleHeightM, 1);

      // The lamp, on the handlebars.
      camera.getWorldDirection(forward);
      shared.uHeadPos.value.set(
        camera.position.x + forward.x * LAMP.aheadM,
        camera.position.y + forward.y * LAMP.aheadM - LAMP.belowM,
        camera.position.z + forward.z * LAMP.aheadM,
        LAMP.strength * lampLevel * lampLevel,
      );
      shared.uHeadDir.value.set(forward.x, forward.y + Math.tan(LAMP.raisedDeg * RAD), forward.z).normalize();

      // The handlebars and other riders have no cloud shadows of their own: they take the sun as
      // it reaches the camera, and dim when a cloud passes over the rider.
      const reaching = directAt(camera.position);
      shared.uSunLight.value.set(keyLight[0] * reaching, keyLight[1] * reaching, keyLight[2] * reaching);

      // How the rider moves, for the slant of the rain.
      if (look.riderSpeedMps !== undefined) {
        riderVelocity.copy(forward).multiplyScalar(look.riderSpeedMps);
      } else if (cameraKnown && dtS > 0 && camera.position.distanceTo(cameraWas) < 40 * dtS) {
        riderVelocity.lerp(forward.copy(camera.position).sub(cameraWas).divideScalar(dtS), 0.2);
      } else if (dtS > 0) {
        riderVelocity.set(0, 0, 0);
      }
      cameraWas.copy(camera.position);
      cameraKnown = true;
      rainfall.update(camera, dtS, rain, wind, riderVelocity, size.width, size.height);

      props.update(camera.position.x, camera.position.z);
      // On a night without a Moon nothing casts a shadow, and the shadow pass is skipped.
      if (keyLight[0] + keyLight[1] + keyLight[2] > 0) renderShadows();
      // The sun's glare: none once it has set, and none through cloud.
      const sunShows = smooth(-0.8, 0.3, conditions.sun.elevationDeg) * (keyDir === sunDir ? reaching : 0);
      if (overlay) {
        // The same eye and the same lens, focused on what is within arm's reach.
        overlayCamera.fov = camera.fov;
        overlayCamera.aspect = camera.aspect;
        overlayCamera.updateProjectionMatrix();
        overlayCamera.position.copy(camera.position);
        overlayCamera.quaternion.copy(camera.quaternion);
        overlayCamera.updateMatrixWorld(true);
      }
      finish.render(scene, camera, dtS, timeS, trueSun.set(...sunDir), night, sunShows, overlay ? { scene: overlayScene, camera: overlayCamera } : null);
      lastTimeS = timeS;
    },
    resize(width, height, pixelRatio) {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      size.width = Math.round(width * pixelRatio);
      size.height = Math.round(height * pixelRatio);
      finish.setSize(size.width, size.height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    dispose() {
      // Everything on the GPU, then the context itself: each ride starts with a new canvas, and
      // the browser only allows a handful of live contexts.
      finish.dispose();
      shared.uNoise.value.dispose();
      shadowTarget.dispose();
      shadowDepth.dispose();
      depthOnly.dispose();
      props.dispose();
      rainfall.dispose();
      for (const mesh of [skyMesh, seaMesh, ...roads]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      for (const tile of terrainTiles) tile.geometry.dispose();
      terrainMaterial.dispose();
      for (const target of [airTarget, skyTarget, readTarget]) target.dispose();
      fullScreen.dispose();
      for (const used of [airPass, cloudsPass, readPass]) used.material.dispose();
      for (const texture of Object.values(textures).flat()) texture.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
