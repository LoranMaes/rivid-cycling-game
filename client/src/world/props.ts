// The solid things on the ground: loose rocks, and the painted blocks that edge the road above a drop.
// Both are placed by the world tool and drawn as instances, so thousands cost a handful of draw calls.
//
// There are far more of them along the island's roads than can be drawn at once, and most are too
// far away to see. They are sorted into cells of ground, and only the cells near the rider are
// handed to the graphics card, again each time the rider has moved a little.

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { type Chunked, chunkByCell, chunksNear } from "./chunks";
import { BLOCK_FRAGMENT, PROP_VERTEX, ROCK_FRAGMENT } from "./shaders";

/** Values per rock and per block in the files written by tools/world/build.py. */
const ROCK_STRIDE = 8;
const BLOCK_STRIDE = 4;
const ROCK_VARIANTS = 3;
const BLOCK_SIZE_M = { width: 0.42, height: 0.48 };
/** A rock larger than this gets the finer shape and is drawn from further away. */
const LARGE_ROCK_M = 0.4;
/** How far away each kind is still drawn, in metres. Beyond this they are a pixel or two. */
const REACH_M = { smallRock: 220, largeRock: 480, block: 700 };
const CELL_M = 64;
/** The near set is worked out again once the rider has moved this far. */
const REFRESH_M = 12;

/** Repeatable noise in three dimensions, about -1 to 1. */
function noise3(x: number, y: number, z: number, seed: number): number {
  const hash = (i: number, j: number, k: number): number => {
    const n = Math.sin(i * 127.1 + j * 311.7 + k * 74.7 + seed * 53.3) * 43758.5453;
    return n - Math.floor(n);
  };
  const [xi, yi, zi] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  const [u, v, w] = [smooth(x - xi), smooth(y - yi), smooth(z - zi)];
  const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
  const plane = (k: number): number =>
    mix(mix(hash(xi, yi, k), hash(xi + 1, yi, k), u), mix(hash(xi, yi + 1, k), hash(xi + 1, yi + 1, k), u), v);
  return mix(plane(zi), plane(zi + 1), w) * 2 - 1;
}

/**
 * One rock shape: a sphere pushed in and out by noise, with a few flat faces cut into it the way
 * lava blocks fracture, and a flattened underside.
 */
function rockGeometry(detail: number, seed: number): THREE.BufferGeometry {
  const sphere = new THREE.IcosahedronGeometry(1, detail);
  sphere.deleteAttribute("uv");
  sphere.deleteAttribute("normal");
  const geometry = mergeVertices(sphere);
  sphere.dispose();

  const cuts = Array.from({ length: 5 }, (_, i) => ({
    normal: new THREE.Vector3(noise3(i, 1.3, 7.1, seed), noise3(i, 9.2, 2.4, seed) * 0.7, noise3(i, 4.4, 5.9, seed)).normalize(),
    depth: 0.62 + 0.25 * Math.abs(noise3(i, 3.3, 8.8, seed)),
  }));
  const position = geometry.getAttribute("position");
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i);
    const lumps = noise3(v.x * 1.6, v.y * 1.6, v.z * 1.6, seed) * 0.26 + noise3(v.x * 3.7, v.y * 3.7, v.z * 3.7, seed + 9) * 0.1;
    v.multiplyScalar(1 + lumps);
    for (const cut of cuts) {
      const over = v.dot(cut.normal) - cut.depth;
      if (over > 0) v.addScaledVector(cut.normal, -over);
    }
    if (v.y < -0.45) v.y = -0.45 + (v.y + 0.45) * 0.25;
    position.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export interface Props {
  meshes: THREE.InstancedMesh[];
  /** Call every frame with where the camera is; keeps the things near it on the graphics card. */
  update(x: number, z: number): void;
  dispose(): void;
}

/** One kind of thing: its shape, every one of them sorted by cell, and the mesh that draws the near ones. */
interface Group {
  mesh: THREE.InstancedMesh;
  /** A 4x4 matrix and a seed for every member, in the order of `chunked.order`. */
  matrices: Float32Array;
  seeds: Float32Array;
  seedAttribute: THREE.InstancedBufferAttribute;
  chunked: Chunked;
  reachM: number;
}

/** A number from 0 to 1 that stays the same for the same item. */
const seedOf = (i: number): number => Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1);

function createGroup(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  members: number[],
  place: (member: number, into: THREE.Matrix4) => void,
  reachM: number,
): Group {
  const matrix = new THREE.Matrix4();
  const all = new Float32Array(members.length * 16);
  members.forEach((member, slot) => {
    place(member, matrix);
    matrix.toArray(all, slot * 16);
  });
  // Each member's position is in the last column of its matrix.
  const chunked = chunkByCell(members.length, (slot) => all[slot * 16 + 12] ?? 0, (slot) => all[slot * 16 + 14] ?? 0, CELL_M);
  const matrices = new Float32Array(all.length);
  const seeds = new Float32Array(members.length);
  chunked.order.forEach((slot, to) => {
    matrices.set(all.subarray(slot * 16, slot * 16 + 16), to * 16);
    seeds[to] = seedOf(members[slot] ?? 0);
  });

  const seedAttribute = new THREE.InstancedBufferAttribute(new Float32Array(members.length), 1);
  seedAttribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("aSeed", seedAttribute);
  const mesh = new THREE.InstancedMesh(geometry, material, members.length);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  return { mesh, matrices, seeds, seedAttribute, chunked, reachM };
}

/** Puts the members of the cells near a point at the front of the group's buffers, and draws only those. */
function showNear(group: Group, x: number, z: number): void {
  const { mesh, seedAttribute } = group;
  const into = mesh.instanceMatrix.array as Float32Array;
  const seedsInto = seedAttribute.array as Float32Array;
  let shown = 0;
  for (const chunk of chunksNear(group.chunked, x, z, group.reachM)) {
    into.set(group.matrices.subarray(chunk.start * 16, (chunk.start + chunk.count) * 16), shown * 16);
    seedsInto.set(group.seeds.subarray(chunk.start, chunk.start + chunk.count), shown);
    shown += chunk.count;
  }
  mesh.count = shown;
  mesh.instanceMatrix.clearUpdateRanges();
  mesh.instanceMatrix.addUpdateRange(0, shown * 16);
  mesh.instanceMatrix.needsUpdate = true;
  seedAttribute.clearUpdateRanges();
  seedAttribute.addUpdateRange(0, shown);
  seedAttribute.needsUpdate = true;
}

/**
 * @param rocks x, y, z, size, turn, squash, variant, tilt per rock
 * @param blocks x, y, z, heading per block
 * @param uniforms the world's shared uniforms plus the ground texture arrays
 */
export function createProps(
  rocks: Float32Array,
  blocks: Float32Array,
  uniforms: Record<string, THREE.IUniform>,
): Props {
  const groups: Group[] = [];
  const rotation = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();

  // --- rocks: small ones are simple, big ones get more faces
  const rockMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: PROP_VERTEX, fragmentShader: ROCK_FRAGMENT });
  const rockCount = Math.floor(rocks.length / ROCK_STRIDE);
  const isLarge = (i: number): boolean => (rocks[i * ROCK_STRIDE + 3] ?? 0) > LARGE_ROCK_M;
  const placeRock = (i: number, into: THREE.Matrix4): void => {
    const [x = 0, y = 0, z = 0, size = 0.2, turn = 0, squash = 0.7, , tilt = 0] = rocks.subarray(i * ROCK_STRIDE, (i + 1) * ROCK_STRIDE);
    rotation.setFromEuler(euler.set(tilt, turn, tilt * 0.6, "YXZ"));
    into.compose(position.set(x, y, z), rotation, scale.set(size, size * squash, size * (0.8 + squash * 0.35)));
  };
  for (let variant = 0; variant < ROCK_VARIANTS; variant++) {
    for (const large of [false, true]) {
      const members: number[] = [];
      for (let i = 0; i < rockCount; i++) {
        if (Math.round(rocks[i * ROCK_STRIDE + 6] ?? 0) === variant && isLarge(i) === large) members.push(i);
      }
      if (members.length === 0) continue;
      const geometry = rockGeometry(large ? 2 : 1, variant * 17 + (large ? 5 : 0));
      groups.push(createGroup(geometry, rockMaterial, members, placeRock, large ? REACH_M.largeRock : REACH_M.smallRock));
    }
  }

  // --- edge blocks: squat painted concrete, the kind that lines island mountain roads
  const blockCount = Math.floor(blocks.length / BLOCK_STRIDE);
  if (blockCount > 0) {
    const geometry = new RoundedBoxGeometry(BLOCK_SIZE_M.width, BLOCK_SIZE_M.height, BLOCK_SIZE_M.width, 3, 0.035);
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: PROP_VERTEX, fragmentShader: BLOCK_FRAGMENT });
    const placeBlock = (i: number, into: THREE.Matrix4): void => {
      const [x = 0, y = 0, z = 0, heading = 0] = blocks.subarray(i * BLOCK_STRIDE, (i + 1) * BLOCK_STRIDE);
      // Never quite square to the road or quite upright: they get knocked.
      const knock = Math.sin(i * 7.3) * 0.05;
      rotation.setFromEuler(euler.set(knock, -heading + knock, knock * 0.5, "YXZ"));
      into.compose(position.set(x, y + BLOCK_SIZE_M.height / 2 - 0.03, z), rotation, scale.set(1, 1, 1));
    };
    groups.push(createGroup(geometry, material, Array.from({ length: blockCount }, (_, i) => i), placeBlock, REACH_M.block));
  }

  let shownAt: { x: number; z: number } | null = null;
  return {
    meshes: groups.map((group) => group.mesh),
    update(x, z) {
      if (shownAt && Math.hypot(x - shownAt.x, z - shownAt.z) < REFRESH_M) return;
      shownAt = { x, z };
      for (const group of groups) showNear(group, x, z);
    },
    dispose() {
      const materials = new Set<THREE.Material>();
      for (const { mesh } of groups) {
        mesh.geometry.dispose();
        materials.add(mesh.material as THREE.Material);
        mesh.dispose();
      }
      for (const material of materials) material.dispose();
    },
  };
}
