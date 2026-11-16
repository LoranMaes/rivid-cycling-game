// The island's plants: sparse, low and tough, as on any dry volcanic island. Where each one
// stands is decided by tools/world/flora.py; what each kind looks like comes from scans prepared
// by tools/assets/models.py. This file loads both and draws them.
//
//   const data = await loadFlora();            // null when the files have not been built
//   if (data) {
//     const flora = createFlora(data, worldView.uniforms);
//     worldView.add(flora.object);
//     // every frame, before worldView.render:
//     flora.update(worldView.camera, timeS, windMps);
//   }
//
// Each kind of plant is drawn in one call for all its near plants, and every plant further off
// is drawn in one call more, whatever its kind: a dozen calls for the lot.
//
// The world draws everything in it a second time, from the sun, to make its shadow map. The
// plants take part in that with their own material (the world's plain one would give every leaf
// the shadow of the square it is cut from), told by a uniform to do nothing but cut the leaf
// out, and they send only the plants near enough to cast a shadow that can be seen.

import * as THREE from "three";
import { type AssetsInfo, FLORA_VERSION, KIND_TABLE_WIDTH, type Plants, type PlantsInfo, type Shape, kindTable, readPlants, readShape } from "./floraFormat";
import { type KindLook, type Picked, type PlantIndex, createPicked, fadeOf, indexPlants, lookOf, pick } from "./floraLod";
import { FLORA_FRAGMENT, FLORA_VERTEX } from "./floraShaders";
import { get } from "./loadWorld";

/** Everything `createFlora` needs, as loaded. */
export interface FloraData {
  info: AssetsInfo;
  plants: Plants;
  /** The near shape of each kind in `info.kinds`. */
  shapes: Shape[];
  /** Every scan's own texture, one layer each: colour, and in alpha where it is leaf. */
  leaves: THREE.DataArrayTexture;
  /** The far pictures of every kind on one sheet. */
  cards: THREE.Texture;
}

export interface Flora {
  /** Add this to the world: `worldView.add(flora.object)`. */
  object: THREE.Object3D;
  /**
   * Call every frame before the world is drawn.
   * @param timeS a clock in seconds, for the swaying
   * @param windMps the wind's speed in metres a second
   */
  update(camera: THREE.PerspectiveCamera, timeS: number, windMps: number): void;
  /** What was drawn after the last update, for measuring. */
  readonly stats: { plants: number; near: number; far: number; drawCalls: number; dropped: number };
  dispose(): void;
}

/** Which plants are drawn is worked out again once the rider has moved this far, in metres. */
const REFRESH_M = 6;
/** The most plants of one kind drawn as shapes at once, and the most drawn as pictures. */
const NEAR_CAPACITY = 1024;
const FAR_CAPACITY = 16384;
/**
 * The wind on the island is the trade wind, from the north-east. The world knows which way
 * today's wind blows but `update` is only told how hard, so the plants lean with the usual one.
 */
const WIND_TOWARDS = new THREE.Vector2(-Math.SQRT1_2, Math.SQRT1_2);

async function pixels(url: string): Promise<ImageData> {
  // Colour is kept exactly as stored: the texture is told it is sRGB and the card does the rest.
  const bitmap = await createImageBitmap(await (await get(url)).blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("this browser cannot read image pixels");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** One layer per scan: its colour, with where it is leaf in the alpha channel. */
async function leafTextures(info: AssetsInfo): Promise<THREE.DataArrayTexture> {
  const size = info.layerSize;
  const data = new Uint8Array(size * size * 4 * info.layers.length);
  await Promise.all(
    info.layers.map(async (layer, index) => {
      const [colour, alpha] = await Promise.all([pixels(`/assets/flora/${layer.colour}`), pixels(`/assets/flora/${layer.alpha}`)]);
      if (colour.width !== size || colour.height !== size || alpha.width !== size || alpha.height !== size) {
        throw new Error(`${layer.colour} is not ${size} pixels square`);
      }
      const into = data.subarray(index * size * size * 4, (index + 1) * size * size * 4);
      into.set(colour.data);
      for (let i = 3; i < into.length; i += 4) into[i] = alpha.data[i - 3] ?? 255;
    }),
  );
  const texture = new THREE.DataArrayTexture(data, size, size, info.layers.length);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

async function cardTexture(info: AssetsInfo): Promise<THREE.Texture> {
  // Straight to the graphics card without passing through a canvas, which would throw away the
  // colour kept under the transparent parts: that colour is what stops every picture getting a dark rim.
  const bitmap = await createImageBitmap(await (await get(`/assets/flora/${info.cards.image}`)).blob(), {
    imageOrientation: "none",
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  const texture = new THREE.Texture(bitmap);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Loads the plants. Null when they have not been built on this machine (or were built by another
 * version of the tools): the world is then simply bare, as it was.
 */
export async function loadFlora(): Promise<FloraData | null> {
  try {
    const [info, plantsInfo] = (await Promise.all([
      get("/assets/flora/flora.json").then((response) => response.json()),
      get("/world/flora.json").then((response) => response.json()),
    ])) as [AssetsInfo, PlantsInfo];
    if (info.version !== FLORA_VERSION || plantsInfo.version !== FLORA_VERSION) return null;
    const [models, placed, leaves, cards] = await Promise.all([
      get(`/assets/flora/${info.models}`).then((response) => response.arrayBuffer()),
      get(`/world/${plantsInfo.file}`).then((response) => response.arrayBuffer()),
      leafTextures(info),
      cardTexture(info),
    ]);
    return {
      info,
      plants: readPlants(plantsInfo, placed),
      shapes: info.kinds.map((kind) => readShape(kind.mesh, models)),
      leaves,
      cards,
    };
  } catch (error) {
    console.warn("The island's plants could not be loaded; riding without them.", error);
    return null;
  }
}

/** A small table of numbers the shaders look things up in, one row per kind. */
function table(values: Float32Array, width: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(values, width, values.length / (width * 4), THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

const LOOK_TABLE_WIDTH = 3;

/** How each kind is drawn, for the shaders: the distances it changes at, then how it leans, sways, dries and is shaded. */
function lookTable(looks: KindLook[]): Float32Array {
  const values = new Float32Array(looks.length * LOOK_TABLE_WIDTH * 4);
  looks.forEach((look, row) => {
    const fade = fadeOf(look);
    values.set([fade.cardsFromM, fade.cardsFullM, fade.meshGoneM, fade.farFromM, fade.farM, look.tilt, look.sway, look.dry, look.round, look.thin, look.tone, 0], row * LOOK_TABLE_WIDTH * 4);
  });
  return values;
}

/** The numbers that differ from plant to plant, for as many plants as one draw call may hold. */
interface Instances {
  place: THREE.InstancedBufferAttribute;
  look: THREE.InstancedBufferAttribute;
  kind: THREE.InstancedBufferAttribute;
}

function createInstances(geometry: THREE.InstancedBufferGeometry, capacity: number): Instances {
  const attribute = (name: string, width: number): THREE.InstancedBufferAttribute => {
    const made = new THREE.InstancedBufferAttribute(new Float32Array(capacity * width), width);
    made.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, made);
    return made;
  };
  return { place: attribute("aPlace", 4), look: attribute("aLook", 4), kind: attribute("aKind", 2) };
}

/** Three squares: two standing crossed and one lying flat. The vertex shader gives them their size and place. */
function cardGeometry(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  const corners: number[] = [];
  const index: number[] = [];
  for (let picture = 0; picture < 3; picture++) {
    corners.push(picture, 0, 0, picture, 1, 0, picture, 1, 1, picture, 0, 1);
    const first = picture * 4;
    index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  geometry.setAttribute("aCorner", new THREE.BufferAttribute(new Float32Array(corners), 3));
  // Never read: the renderer wants every geometry to have positions.
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(12 * 3), 3));
  geometry.setIndex(index);
  return geometry;
}

function shapeGeometry(shape: Shape): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(shape.position, 3));
  geometry.setAttribute("aShade", new THREE.BufferAttribute(shape.normal, 4, true));
  geometry.setAttribute("uv", new THREE.BufferAttribute(shape.uv, 2, true));
  geometry.setIndex(new THREE.BufferAttribute(shape.triangles, 1));
  return geometry;
}

/**
 * @param uniforms the world's shared uniforms (`worldView.uniforms`): the plants are lit, shadowed and hazed by them
 * @param options `castShadows: false` keeps the plants out of the world's shadow map: they are still
 *   shadowed by the land and the rocks but cast nothing themselves, which saves their second drawing
 */
export function createFlora(data: FloraData, uniforms: Record<string, THREE.IUniform>, options: { castShadows?: boolean } = {}): Flora {
  const castShadows = options.castShadows ?? true;
  const { info, plants } = data;
  const kindLooks = info.kinds.map((kind) => lookOf(kind.name));
  // The world's file and the assets' file each list the kinds in their own order, by name.
  const rowOf = plants.kinds.map((name) => info.kinds.findIndex((kind) => kind.name === name));
  const looks = rowOf.map((row) => kindLooks[row] ?? null);
  const index: PlantIndex = indexPlants(plants, looks);
  const picked: Picked = createPicked(plants.kinds.length, NEAR_CAPACITY, FAR_CAPACITY);

  const kinds = table(kindTable(info), KIND_TABLE_WIDTH);
  const lookRows = table(lookTable(kindLooks), LOOK_TABLE_WIDTH);
  const own = {
    uKinds: { value: kinds },
    uLooks: { value: lookRows },
    uLeaves: { value: data.leaves },
    uCards: { value: data.cards },
    uEye: { value: new THREE.Vector3() },
    uWind: { value: new THREE.Vector4(WIND_TOWARDS.x, WIND_TOWARDS.y, 0, 0) },
    uDepthOnly: { value: 0 },
    // The plants' own handle on the world's shadow map, so that it can be let go of while that
    // very map is being drawn into (see onBeforeRender below).
    uShadowMap: { value: (uniforms.uShadowMap?.value ?? null) as THREE.Texture | null },
  };
  // What the shadow map's sampler holds during the shadow pass, when nothing reads it.
  const noShadowMap = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  noShadowMap.needsUpdate = true;
  const material = (card: boolean): THREE.ShaderMaterial => {
    const made = new THREE.ShaderMaterial({
      uniforms: { ...uniforms, ...own },
      vertexShader: FLORA_VERTEX,
      fragmentShader: FLORA_FRAGMENT,
      defines: card ? { FLORA_CARD: 1 } : {},
      side: THREE.DoubleSide,
      // The edge of a leaf covers part of a pixel: with four samples a pixel that is smooth, with no blending and no sorting.
      alphaToCoverage: true,
    });
    // In the world's shadow pass everything else is drawn with one plain material. A leaf needs its own, to be cut out.
    made.allowOverride = false;
    return made;
  };
  const nearMaterial = material(false);
  const farMaterial = material(true);

  const object = new THREE.Group();
  object.name = "flora";
  object.matrixAutoUpdate = false;

  /** One draw call: a geometry, the plants in it, and how many of those cast shadows. */
  interface Batch {
    mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
    instances: Instances;
    count: number;
    shadowCount: number;
  }
  const batch = (geometry: THREE.InstancedBufferGeometry, uses: THREE.ShaderMaterial, capacity: number): Batch => {
    const mesh = new THREE.Mesh(geometry, uses);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;
    const made: Batch = { mesh, instances: createInstances(geometry, capacity), count: 0, shadowCount: 0 };
    geometry.instanceCount = 0;
    // Called just before each draw, in the shadow pass and in the picture itself. The shadow
    // pass is the one in which the world has put its plain material over everything.
    mesh.onBeforeRender = (_renderer, scene) => {
      const shadows = (scene as THREE.Scene).overrideMaterial != null;
      if (own.uDepthOnly.value !== (shadows ? 1 : 0)) {
        // The pass has changed. Both materials must hear of it, and only now: sending every
        // uniform again for every draw call costs more than drawing the plants does.
        own.uDepthOnly.value = shadows ? 1 : 0;
        // A texture may not be read while it is being drawn into, even by a shader that never
        // looks at it: Chrome lets it pass, Firefox and Safari refuse the whole draw call, and the
        // plants would cast no shadows there.
        own.uShadowMap.value = shadows ? noShadowMap : ((uniforms.uShadowMap?.value ?? null) as THREE.Texture | null);
        nearMaterial.uniformsNeedUpdate = farMaterial.uniformsNeedUpdate = true;
      }
      geometry.instanceCount = shadows ? (castShadows ? made.shadowCount : 0) : made.count;
    };
    object.add(mesh);
    return made;
  };
  /** Per kind in the world's order; null for a kind there is no model of. */
  const near = rowOf.map((row) => {
    const shape = data.shapes[row];
    return shape ? batch(shapeGeometry(shape), nearMaterial, NEAR_CAPACITY) : null;
  });
  const far = batch(cardGeometry(), farMaterial, FAR_CAPACITY);

  /** Copies the plants in a list into a draw call's buffers. */
  const fill = (into: Batch, ids: Uint32Array, count: number, shadowCount: number): void => {
    const place = into.instances.place.array as Float32Array;
    const look = into.instances.look.array as Float32Array;
    const kind = into.instances.kind.array as Float32Array;
    for (let slot = 0; slot < count; slot++) {
      const plant = ids[slot] ?? 0;
      place[slot * 4] = plants.position[plant * 3] ?? 0;
      place[slot * 4 + 1] = plants.position[plant * 3 + 1] ?? 0;
      place[slot * 4 + 2] = plants.position[plant * 3 + 2] ?? 0;
      place[slot * 4 + 3] = plants.scale[plant] ?? 1;
      look[slot * 4] = plants.turn[plant] ?? 0;
      look[slot * 4 + 1] = plants.ground[plant * 2] ?? 0;
      look[slot * 4 + 2] = plants.ground[plant * 2 + 1] ?? 0;
      look[slot * 4 + 3] = plants.seed[plant] ?? 0;
      kind[slot * 2] = rowOf[plants.kind[plant] ?? 0] ?? 0;
      kind[slot * 2 + 1] = plants.lush[plant] ?? 0;
    }
    for (const attribute of [into.instances.place, into.instances.look, into.instances.kind]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
    into.count = count;
    into.shadowCount = shadowCount;
    into.mesh.visible = count > 0;
  };

  const stats = { plants: plants.count, near: 0, far: 0, drawCalls: 0, dropped: 0 };
  const shownAt = new THREE.Vector3();
  let shown = false;
  const refresh = (eye: THREE.Vector3): void => {
    const shadowRangeM = typeof uniforms.uShadowRange?.value === "number" ? uniforms.uShadowRange.value : 130;
    pick(plants, index, looks, eye, REFRESH_M + 1, shadowRangeM, picked);
    stats.near = stats.drawCalls = 0;
    near.forEach((into, kind) => {
      const list = picked.mesh[kind];
      if (!into || !list) return;
      fill(into, list.ids, list.count, list.count);
      stats.near += list.count;
      if (list.count > 0) stats.drawCalls += 1;
    });
    fill(far, picked.cards.ids, picked.cards.count, picked.cards.shadowCount);
    stats.far = picked.cards.count;
    if (picked.cards.count > 0) stats.drawCalls += 1;
    stats.dropped = picked.dropped;
  };

  return {
    object,
    stats,
    update(camera, timeS, windMps) {
      camera.getWorldPosition(own.uEye.value);
      own.uWind.value.set(WIND_TOWARDS.x, WIND_TOWARDS.y, Math.max(windMps, 0), timeS);
      if (!shown || shownAt.distanceTo(own.uEye.value) >= REFRESH_M) {
        shown = true;
        shownAt.copy(own.uEye.value);
        refresh(shownAt);
      }
    },
    dispose() {
      for (const made of [...near, far]) made?.mesh.geometry.dispose();
      nearMaterial.dispose();
      farMaterial.dispose();
      kinds.dispose();
      lookRows.dispose();
      noShadowMap.dispose();
      data.leaves.dispose();
      data.cards.dispose();
    },
  };
}
