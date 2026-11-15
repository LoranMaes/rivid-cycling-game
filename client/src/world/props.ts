// The solid things on the ground: loose rocks, and the painted blocks that edge the road above a drop.
// Both are placed by the world tool and drawn as instances, so thousands cost a handful of draw calls.

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { BLOCK_FRAGMENT, PROP_VERTEX, ROCK_FRAGMENT } from "./shaders";

/** Values per rock and per block in the files written by tools/world/build.py. */
const ROCK_STRIDE = 8;
const BLOCK_STRIDE = 4;
const ROCK_VARIANTS = 3;
const BLOCK_SIZE_M = { width: 0.42, height: 0.48 };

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
  dispose(): void;
}

function seeds(count: number): THREE.InstancedBufferAttribute {
  const values = new Float32Array(count);
  for (let i = 0; i < count; i++) values[i] = (Math.sin(i * 12.9898) * 43758.5453) % 1;
  return new THREE.InstancedBufferAttribute(values, 1);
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
  const meshes: THREE.InstancedMesh[] = [];
  const matrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const euler = new THREE.Euler();

  // --- rocks: small ones are simple, big ones get more faces
  const rockMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: PROP_VERTEX, fragmentShader: ROCK_FRAGMENT });
  const rockCount = Math.floor(rocks.length / ROCK_STRIDE);
  const isLarge = (i: number): boolean => (rocks[i * ROCK_STRIDE + 3] ?? 0) > 0.4;
  for (let variant = 0; variant < ROCK_VARIANTS; variant++) {
    for (const large of [false, true]) {
      const members: number[] = [];
      for (let i = 0; i < rockCount; i++) {
        if (Math.round(rocks[i * ROCK_STRIDE + 6] ?? 0) === variant && isLarge(i) === large) members.push(i);
      }
      if (members.length === 0) continue;
      const geometry = rockGeometry(large ? 2 : 1, variant * 17 + (large ? 5 : 0));
      geometry.setAttribute("aSeed", seeds(members.length));
      const mesh = new THREE.InstancedMesh(geometry, rockMaterial, members.length);
      members.forEach((i, slot) => {
        const [x = 0, y = 0, z = 0, size = 0.2, turn = 0, squash = 0.7, , tilt = 0] = rocks.subarray(i * ROCK_STRIDE, (i + 1) * ROCK_STRIDE);
        rotation.setFromEuler(euler.set(tilt, turn, tilt * 0.6, "YXZ"));
        matrix.compose(new THREE.Vector3(x, y, z), rotation, new THREE.Vector3(size, size * squash, size * (0.8 + squash * 0.35)));
        mesh.setMatrixAt(slot, matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      meshes.push(mesh);
    }
  }

  // --- edge blocks: squat painted concrete, the kind that lines island mountain roads
  const blockCount = Math.floor(blocks.length / BLOCK_STRIDE);
  if (blockCount > 0) {
    const geometry = new RoundedBoxGeometry(BLOCK_SIZE_M.width, BLOCK_SIZE_M.height, BLOCK_SIZE_M.width, 3, 0.035);
    geometry.setAttribute("aSeed", seeds(blockCount));
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader: PROP_VERTEX, fragmentShader: BLOCK_FRAGMENT });
    const mesh = new THREE.InstancedMesh(geometry, material, blockCount);
    for (let i = 0; i < blockCount; i++) {
      const [x = 0, y = 0, z = 0, heading = 0] = blocks.subarray(i * BLOCK_STRIDE, (i + 1) * BLOCK_STRIDE);
      // Never quite square to the road or quite upright: they get knocked.
      const knock = Math.sin(i * 7.3) * 0.05;
      rotation.setFromEuler(euler.set(knock, -heading + knock, knock * 0.5, "YXZ"));
      matrix.compose(new THREE.Vector3(x, y + BLOCK_SIZE_M.height / 2 - 0.03, z), rotation, new THREE.Vector3(1, 1, 1));
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    meshes.push(mesh);
  }

  return {
    meshes,
    dispose() {
      const materials = new Set<THREE.Material>();
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        materials.add(mesh.material as THREE.Material);
        mesh.dispose();
      }
      for (const material of materials) material.dispose();
    },
  };
}
