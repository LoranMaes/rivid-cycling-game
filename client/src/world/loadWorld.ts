// Loads everything the renderer needs: the island built by tools/world/build.py and the
// materials and sky prepared by tools/assets/fetch.py.

import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

/** The version of world.json this client reads. Older worlds must be rebuilt. */
export const WORLD_VERSION = 2;

/** One road to ride, as listed in world.json. */
export interface RouteInfo {
  id: string;
  name: string;
  /** A loop: the last point leads back to the first. */
  closed: boolean;
  centreline: string;
  pointCount: number;
  spacingM: number;
  lengthM: number;
  /** Where this road leaves another one. */
  startsAt?: { route: string; distanceM: number };
}

/** client/public/world/world.json */
export interface WorldInfo {
  version: number;
  island: { minX: number; minZ: number; sizeX: number; sizeZ: number; peakM: number };
  maps: { light: string; ground: string; width: number; height: number };
  terrain: {
    positions: string;
    normals: string;
    roadDistance: string;
    indices: string;
    vertexCount: number;
    triangleCount: number;
  };
  routes: RouteInfo[];
  road: { halfWidthM: number; shoulderM: number };
  props?: { rocks: string; rockCount: number; blocks: string; blockCount: number };
  sun: { azimuthDeg: number; elevationDeg: number; direction: [number, number, number] };
  seaLevelM: number;
  attribution: string;
}

/** client/public/assets/sky/sky.json */
export interface SkyInfo {
  file: string;
  source: string;
  sunElevationDeg: number;
  sunAzimuthInImageDeg: number;
  sunIrradiance: [number, number, number];
  sh9: [number, number, number][];
  horizonColour: [number, number, number];
  zenithColour: [number, number, number];
}

/** The ground materials, in the order of the layers in the texture arrays. */
export const GROUND_LAYERS = ["lava", "scree", "ash", "cinder"] as const;

export interface WorldData {
  info: WorldInfo;
  sky: SkyInfo;
  terrain: { positions: Float32Array; normals: Float32Array; roadDistance: Float32Array; indices: Uint32Array };
  /** The roads. `centreline` is x, y, z per point, evenly spaced. */
  routes: { info: RouteInfo; centreline: Float32Array }[];
  /** Loose rocks and edge blocks, as written by the world tool. Empty for an older world. */
  rocks: Float32Array;
  blocks: Float32Array;
  textures: {
    light: THREE.Texture;
    ground: THREE.Texture;
    sky: THREE.Texture;
    groundAlbedo: THREE.DataArrayTexture;
    groundNormal: THREE.DataArrayTexture;
    groundArh: THREE.DataArrayTexture;
    asphaltAlbedo: THREE.Texture;
    asphaltNormal: THREE.Texture;
    asphaltArh: THREE.Texture;
  };
}

/** The world or the assets have not been built on this machine. */
export class WorldMissingError extends Error {
  constructor(what: string) {
    super(`${what} is missing. Build it with "pnpm world:build" and "pnpm assets:fetch", then reload.`);
    this.name = "WorldMissingError";
  }
}

export type Progress = (done: number, total: number) => void;

/** Reads world.json, refusing a world built by an older version of the tool. */
export async function loadWorldInfo(): Promise<WorldInfo> {
  const info = (await (await get("/world/world.json")).json()) as WorldInfo;
  if (info.version !== WORLD_VERSION || !Array.isArray(info.routes) || info.routes.length === 0) {
    throw new WorldMissingError("An up-to-date world");
  }
  return info;
}

export async function get(url: string): Promise<Response> {
  const response = await fetch(url);
  // The dev server answers unknown paths with the app's HTML page, so check the type as well.
  if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
    throw new WorldMissingError(url);
  }
  return response;
}

async function pixels(url: string): Promise<ImageData> {
  const bitmap = await createImageBitmap(await (await get(url)).blob());
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("this browser cannot read image pixels");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

function textureArray(layers: ImageData[], colour: boolean): THREE.DataArrayTexture {
  const first = layers[0];
  if (!first) throw new Error("a texture array needs at least one layer");
  const layerBytes = first.width * first.height * 4;
  const data = new Uint8Array(layerBytes * layers.length);
  layers.forEach((layer, index) => data.set(layer.data, index * layerBytes));
  const texture = new THREE.DataArrayTexture(data, first.width, first.height, layers.length);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

async function image(url: string, options: { colour: boolean; repeat: boolean }): Promise<THREE.Texture> {
  const bitmap = await createImageBitmap(await (await get(url)).blob(), { imageOrientation: "none" });
  const texture = new THREE.Texture(bitmap);
  // Rows run from the top of the image, as written by the tools; shaders account for it.
  texture.flipY = false;
  texture.colorSpace = options.colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = options.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

export async function loadWorld(onProgress: Progress = () => {}): Promise<WorldData> {
  const info = await loadWorldInfo();
  const sky = (await (await get("/assets/sky/sky.json")).json()) as SkyInfo;

  let done = 0;
  let total = 0;
  /** Counts a download towards the progress bar. */
  const track = <T>(work: Promise<T>): Promise<T> => {
    total += 1;
    return work.then((value) => {
      done += 1;
      onProgress(done, total);
      return value;
    });
  };
  const buffer = (name: string): Promise<ArrayBuffer> =>
    track(get(`/world/${name}`).then((response) => response.arrayBuffer()));
  const material = (name: string, map: string): string => `/assets/materials/${name}/${map}.jpg`;
  const layers = (map: string): Promise<ImageData[]> =>
    Promise.all(GROUND_LAYERS.map((name) => track(pixels(material(name, map)))));

  const empty = Promise.resolve(new ArrayBuffer(0));
  const [positions, normals, roadDistance, indices, rocks, blocks, ...centrelines] = await Promise.all([
    buffer(info.terrain.positions),
    buffer(info.terrain.normals),
    buffer(info.terrain.roadDistance),
    buffer(info.terrain.indices),
    info.props ? buffer(info.props.rocks) : empty,
    info.props ? buffer(info.props.blocks) : empty,
    ...info.routes.map((route) => buffer(route.centreline)),
  ]);

  const [light, ground, skyTexture, albedo, normal, arh, asphaltAlbedo, asphaltNormal, asphaltArh] =
    await Promise.all([
      track(image(`/world/${info.maps.light}`, { colour: false, repeat: false })),
      track(image(`/world/${info.maps.ground}`, { colour: false, repeat: false })),
      track(new HDRLoader().loadAsync(`/assets/sky/${sky.file}`)),
      layers("albedo"),
      layers("normal"),
      layers("arh"),
      track(image(material("asphalt", "albedo"), { colour: true, repeat: true })),
      track(image(material("asphalt", "normal"), { colour: false, repeat: true })),
      track(image(material("asphalt", "arh"), { colour: false, repeat: true })),
    ]);

  // The sky is sampled sharp for the background and blurred, through its mip chain, for haze and reflections.
  skyTexture.flipY = false; // row 0 is the zenith, as in the file
  skyTexture.wrapS = THREE.RepeatWrapping;
  skyTexture.wrapT = THREE.ClampToEdgeWrapping;
  skyTexture.minFilter = THREE.LinearMipmapLinearFilter;
  skyTexture.magFilter = THREE.LinearFilter;
  skyTexture.generateMipmaps = true;
  skyTexture.needsUpdate = true;

  return {
    info,
    sky,
    terrain: {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      roadDistance: new Float32Array(roadDistance),
      indices: new Uint32Array(indices),
    },
    routes: info.routes.map((route, i) => ({ info: route, centreline: new Float32Array(centrelines[i] ?? new ArrayBuffer(0)) })),
    rocks: new Float32Array(rocks),
    blocks: new Float32Array(blocks),
    textures: {
      light,
      ground,
      sky: skyTexture,
      groundAlbedo: textureArray(albedo, true),
      groundNormal: textureArray(normal, false),
      groundArh: textureArray(arh, false),
      asphaltAlbedo,
      asphaltNormal,
      asphaltArh,
    },
  };
}
