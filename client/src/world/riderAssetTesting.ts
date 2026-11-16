// A rider's files small enough to make by hand, for tests: each mesh is a single triangle.

import * as THREE from "three";
import { BONE } from "./riderModelPose";
import { MATERIAL, RIDER_ASSET_VERSION, RIDER_MESHES, type RiderAsset, type RiderAssetInfo, decodeRiderMeshes } from "./riderAsset";

/** rider.json and rider.bin for meshes of one triangle each, the way tools/assets/riders.py lays them out. */
export function tinyRiderFiles(): { info: RiderAssetInfo; buffer: ArrayBuffer } {
  const perMesh = 3 * 12 + 3 * 4 + 3 * 8 + 3 * 4 + 3 * 4 + 3 * 4 + 8;
  const buffer = new ArrayBuffer(perMesh * RIDER_MESHES.length);
  const meshes: RiderAssetInfo["meshes"] = {};
  RIDER_MESHES.forEach((name, k) => {
    let at = k * perMesh;
    const place = (bytes: number): number => {
      const from = at;
      at += bytes;
      return from;
    };
    const position = place(36);
    new Float32Array(buffer, position, 9).set([0, 1, 0, 0.5 + k, 1, 0, 0, 1.5, -0.5]);
    const normal = place(12);
    new Int8Array(buffer, normal, 12).set([0, 0, 127, 0, 0, 0, 127, 0, 0, 0, 127, 0]);
    const uv = place(24);
    new Float32Array(buffer, uv, 6).set([0, 0, 1, 0, 0, 1]);
    const bones = place(12);
    new Uint8Array(buffer, bones, 12).set([BONE.chest, BONE.pelvis, 0, 0, BONE.steer, 0, 0, 0, BONE.frontWheel, 0, 0, 0]);
    const weights = place(12);
    new Uint8Array(buffer, weights, 12).set([200, 55, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0]);
    const look = place(12);
    new Uint8Array(buffer, look, 12).set([MATERIAL.body, 255, 0, 0, MATERIAL.tape, 128, 0, 0, MATERIAL.tyre, 0, 0, 0]);
    const index = place(8);
    new Uint16Array(buffer, index, 3).set([0, 1, 2]);
    meshes[name] = { corners: 3, triangles: 1, position, normal, uv, bones, weights, look, index, wideIndex: false, low: [0, 1, -0.5], high: [0.5 + k, 1.5, 0] };
  });
  return { info: { version: RIDER_ASSET_VERSION, file: "rider.bin", bytes: buffer.byteLength, material: { ...MATERIAL }, bone: { ...BONE }, meshes }, buffer };
}

/** The same as the game holds them once loaded, with pictures of a single pixel. */
export function tinyRiderAsset(): RiderAsset {
  const { info, buffer } = tinyRiderFiles();
  const pixel = (): THREE.Texture => new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  return { meshes: decodeRiderMeshes(info, buffer), textures: { colour: pixel(), detail: pixel(), kit: pixel(), marks: pixel() }, skin: new THREE.Color(0.6, 0.3, 0.2) };
}
