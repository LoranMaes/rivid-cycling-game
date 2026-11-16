// The rider and the bike as real meshes, read from the files tools/assets/riders.py writes
// (client/public/assets/riders/): rider.json says what is where, rider.bin holds the numbers, and
// three pictures colour the body.
//
// The meshes are in the pose solver's rest pose (riderModelPose.ts) and every corner says which of
// the solver's bones it follows, so nothing here knows anything about anatomy: the solver moves
// its handful of rigid pieces, and the graphics card moves the corners with them.
//
// Loading takes a moment and can fail (a checkout without the files, a dropped connection), while
// the things that draw a rider are made at once. So there is one shared `riderAsset()`: it says
// whether the files are still loading, ready, or missing, and tells whoever asked when that changes.

import * as THREE from "three";
import { BONE, BONE_COUNT } from "./riderModelPose";

export const RIDER_ASSET_VERSION = 1;
export const RIDER_ASSET_FOLDER = "/assets/riders";

/** What a surface is made of. tools/assets/rider_bike.py has the same list; `decodeRiderAsset` checks they agree. */
export const MATERIAL = {
  body: 0,
  paint: 1,
  carbon: 2,
  tyre: 3,
  tape: 4,
  hood: 5,
  alloy: 6,
  steel: 7,
  chain: 8,
  cassette: 9,
  saddle: 10,
  shoe: 11,
  sole: 12,
  helmet: 13,
  vent: 14,
  lens: 15,
  plastic: 16,
  bottle: 17,
  rearLamp: 18,
  frontLamp: 19,
  screen: 20,
  eye: 21,
  decal: 22,
  rim: 23,
  glove: 24,
  ring: 25,
} as const;

/** Where one mesh's parts are in rider.bin, as byte offsets. */
export interface RiderMeshInfo {
  corners: number;
  triangles: number;
  position: number;
  normal: number;
  uv: number;
  bones: number;
  weights: number;
  look: number;
  index: number;
  wideIndex: boolean;
  low: [number, number, number];
  high: [number, number, number];
}

export const RIDER_MESHES = ["near", "far", "cockpitArms", "cockpitBike"] as const;
export type RiderMeshName = (typeof RIDER_MESHES)[number];

/** client/public/assets/riders/rider.json */
export interface RiderAssetInfo {
  version: number;
  file: string;
  bytes: number;
  material: Record<string, number>;
  bone: Record<string, number>;
  meshes: Record<string, RiderMeshInfo>;
  /** The pictures that colour the body, by what they hold. */
  textures?: { colour: string; detail: string; kit: string; marks?: string };
  /** The colour the skin picture has on average, linear: what a rider's own skin colour is measured against. */
  skin?: [number, number, number];
}

/** One mesh as the arrays the graphics card takes. They are views of the file, not copies. */
export interface RiderMesh {
  /** x, y, z per corner, metres, in the solver's rest pose. */
  position: Float32Array;
  /** x, y, z per corner as -127..127, and a spare. */
  normal: Int8Array;
  /** The body: where on its pictures. Everything else: where on the part (round it, along it), for patterns. */
  uv: Float32Array;
  /** The four bones a corner follows, and how much of each, out of 255. */
  bones: Uint8Array;
  weights: Uint8Array;
  /** Material, how much sky the corner sees (0..255), and two spares. */
  look: Uint8Array;
  index: Uint16Array | Uint32Array;
  low: THREE.Vector3;
  high: THREE.Vector3;
}

export interface RiderTextures {
  colour: THREE.Texture;
  detail: THREE.Texture;
  kit: THREE.Texture;
  marks: THREE.Texture;
}

export interface RiderAsset {
  meshes: Record<RiderMeshName, RiderMesh>;
  textures: RiderTextures;
  skin: THREE.Color;
}

/** Checks rider.json against what this code expects and cuts the meshes out of rider.bin. */
export function decodeRiderMeshes(info: RiderAssetInfo, buffer: ArrayBuffer): Record<RiderMeshName, RiderMesh> {
  if (info.version !== RIDER_ASSET_VERSION) throw new Error(`rider.json is version ${info.version}; this game reads version ${RIDER_ASSET_VERSION}. Run tools/assets/riders.py again.`);
  for (const [name, id] of Object.entries(MATERIAL)) {
    if (info.material[name] !== id) throw new Error(`rider.json numbers the material "${name}" ${info.material[name]}; the shader numbers it ${id}`);
  }
  for (const [name, id] of Object.entries(BONE)) {
    if (info.bone[name] !== id) throw new Error(`rider.json was built for another skeleton: bone "${name}" is ${info.bone[name]} there and ${id} here`);
  }
  const meshes = {} as Record<RiderMeshName, RiderMesh>;
  for (const name of RIDER_MESHES) {
    const mesh = info.meshes[name];
    if (!mesh) throw new Error(`rider.json has no mesh called "${name}"`);
    const indexBytes = mesh.triangles * 3 * (mesh.wideIndex ? 4 : 2);
    if (mesh.index + indexBytes > buffer.byteLength) throw new Error("rider.bin is shorter than rider.json says");
    const bones = new Uint8Array(buffer, mesh.bones, mesh.corners * 4);
    for (let i = 0; i < bones.length; i++) {
      if ((bones[i] ?? 0) >= BONE_COUNT) throw new Error(`a corner of "${name}" follows bone ${bones[i]}, which does not exist`);
    }
    meshes[name] = {
      position: new Float32Array(buffer, mesh.position, mesh.corners * 3),
      normal: new Int8Array(buffer, mesh.normal, mesh.corners * 4),
      uv: new Float32Array(buffer, mesh.uv, mesh.corners * 2),
      bones,
      weights: new Uint8Array(buffer, mesh.weights, mesh.corners * 4),
      look: new Uint8Array(buffer, mesh.look, mesh.corners * 4),
      index: mesh.wideIndex ? new Uint32Array(buffer, mesh.index, mesh.triangles * 3) : new Uint16Array(buffer, mesh.index, mesh.triangles * 3),
      low: new THREE.Vector3(...mesh.low),
      high: new THREE.Vector3(...mesh.high),
    };
  }
  return meshes;
}

/** A mesh as three.js draws it. The bytes go to the graphics card as they are; the shader reads them as numbers. */
export function riderGeometry(mesh: RiderMesh): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(mesh.position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(mesh.normal, 4, true));
  geometry.setAttribute("uv", new THREE.BufferAttribute(mesh.uv, 2));
  geometry.setAttribute("aBones", new THREE.BufferAttribute(mesh.bones, 4));
  geometry.setAttribute("aWeights", new THREE.BufferAttribute(mesh.weights, 4, true));
  geometry.setAttribute("aLook", new THREE.BufferAttribute(mesh.look, 4));
  geometry.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  // Bones move the corners, so the box is that of the rest pose with room for a pedal stroke and a lean.
  const centre = mesh.low.clone().add(mesh.high).multiplyScalar(0.5);
  geometry.boundingSphere = new THREE.Sphere(centre, mesh.low.distanceTo(mesh.high) / 2 + 0.6);
  return geometry;
}

// ---------------------------------------------------------------------------------------------
// Loading, once, for everything that draws a rider

export type RiderAssetState = { status: "loading" } | { status: "ready"; asset: RiderAsset } | { status: "missing"; reason: string };

let state: RiderAssetState | null = null;
const waiting = new Set<(state: RiderAssetState) => void>();

function settle(next: RiderAssetState): void {
  state = next;
  const told = [...waiting];
  waiting.clear();
  for (const tell of told) {
    // One listener's trouble must not keep the news from the others.
    try {
      tell(next);
    } catch (error) {
      console.error(error);
    }
  }
}

async function picture(url: string, colour: boolean): Promise<THREE.Texture> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  // Kept exactly as stored, and the right way up for texture coordinates that start at the bottom.
  const bitmap = await createImageBitmap(await response.blob(), { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const texture = new THREE.Texture(bitmap);
  texture.flipY = false;
  texture.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** A picture of one flat colour, for when rider.json names none (a build of the meshes alone). */
function flat(r: number, g: number, b: number, a: number, colour: boolean): THREE.Texture {
  const texture = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
  texture.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

async function load(folder: string): Promise<RiderAsset> {
  const get = async (name: string): Promise<Response> => {
    const response = await fetch(`${folder}/${name}`);
    if (!response.ok) throw new Error(`${folder}/${name}: ${response.status}`);
    return response;
  };
  const info = (await (await get("rider.json")).json()) as RiderAssetInfo;
  const names = info.textures;
  const [buffer, colour, detail, kit, marks] = await Promise.all([
    get(info.file).then((response) => response.arrayBuffer()),
    names ? picture(`${folder}/${names.colour}`, true) : flat(200, 150, 125, 255, true),
    names ? picture(`${folder}/${names.detail}`, false) : flat(128, 128, 128, 255, false),
    names ? picture(`${folder}/${names.kit}`, false) : flat(0, 0, 0, 255, false),
    names?.marks ? picture(`${folder}/${names.marks}`, false) : flat(0, 0, 0, 0, false),
  ]);
  const skin = info.skin ?? [0.58, 0.31, 0.2];
  return { meshes: decodeRiderMeshes(info, buffer), textures: { colour, detail, kit, marks }, skin: new THREE.Color(skin[0], skin[1], skin[2]) };
}

/**
 * The shared rider files. The first call starts loading them. `then` is called once, when they
 * are ready or known to be missing; at once if that is already known.
 */
export function riderAsset(then?: (state: RiderAssetState) => void): RiderAssetState {
  if (!state) {
    if (import.meta.env.MODE === "test" || typeof fetch !== "function" || typeof createImageBitmap !== "function") {
      // Tests never reach for files: one that wants the real meshes provides them (`provideRiderAsset`).
      settle({ status: "missing", reason: "this is not a browser" });
    } else if (typeof location !== "undefined" && new URLSearchParams(location.search).get("riders") === "simple") {
      // "?riders=simple" in the address draws the stand-in shapes, to compare the two or to measure what the real ones cost.
      settle({ status: "missing", reason: "the address asks for the simple shapes" });
    } else {
      awaitRiderAsset(load(RIDER_ASSET_FOLDER));
    }
  }
  const now = state ?? { status: "loading" };
  if (then) {
    if (now.status === "loading") waiting.add(then);
    else then(now);
  }
  return now;
}

/** Takes the files from wherever `arriving` gets them: until it settles they are "loading", then ready or missing. */
export function awaitRiderAsset(arriving: Promise<RiderAsset>): void {
  const mine: RiderAssetState = { status: "loading" };
  state = mine;
  arriving.then(
    (asset) => {
      // Something else may have been put in place meanwhile.
      if (state === mine) settle({ status: "ready", asset });
    },
    (error: unknown) => {
      if (state !== mine) return;
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(`The rider's meshes could not be loaded (${reason}); drawing the simple stand-in. Build them with: uv run tools/assets/riders.py`);
      settle({ status: "missing", reason });
    },
  );
}

/** Stops waiting for news of the files (the thing that asked has gone). */
export function forgetRiderAsset(then: (state: RiderAssetState) => void): void {
  waiting.delete(then);
}

/** Puts files in place by hand, or says there are none (null): for tests and tools. Whoever is waiting is told. */
export function provideRiderAsset(asset: RiderAsset | null): void {
  settle(asset ? { status: "ready", asset } : { status: "missing", reason: "none provided" });
}

/** Forgets everything, so the next `riderAsset()` loads again: for tests. */
export function resetRiderAsset(): void {
  state = null;
  waiting.clear();
}
