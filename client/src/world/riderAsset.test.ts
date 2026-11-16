import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MATERIAL,
  RIDER_MESHES,
  type RiderAssetInfo,
  type RiderAssetState,
  awaitRiderAsset,
  decodeRiderMeshes,
  forgetRiderAsset,
  provideRiderAsset,
  resetRiderAsset,
  riderAsset,
  riderGeometry,
} from "./riderAsset";
import { tinyRiderAsset, tinyRiderFiles } from "./riderAssetTesting";
import { RIDER_TRIANGLE_BUDGET } from "./riderModelGeometry";
import { BIKE, BONE, BONE_COUNT, REST } from "./riderModelPose";
import { RIDER_MESH_VERTEX, riderMeshFragment } from "./riderShaders";

afterEach(() => resetRiderAsset());

describe("reading the rider's files", () => {
  it("cuts every mesh out of the file as arrays of the right length", () => {
    const { info, buffer } = tinyRiderFiles();
    const meshes = decodeRiderMeshes(info, buffer);
    for (const name of RIDER_MESHES) {
      const mesh = meshes[name];
      expect(mesh.position).toHaveLength(9);
      expect(mesh.normal).toHaveLength(12);
      expect(mesh.uv).toHaveLength(6);
      expect(mesh.bones).toHaveLength(12);
      expect(mesh.weights).toHaveLength(12);
      expect([...mesh.index]).toEqual([0, 1, 2]);
    }
    expect(meshes.far.position[3]).toBeCloseTo(1.5, 6);
    expect([...meshes.near.bones.slice(0, 2)]).toEqual([BONE.chest, BONE.pelvis]);
    expect(meshes.near.look[4]).toBe(MATERIAL.tape);
    // Views of the file, not copies of it.
    expect(meshes.near.position.buffer).toBe(buffer);
  });

  it("refuses files made for another version, another skeleton or another list of materials", () => {
    const { info, buffer } = tinyRiderFiles();
    expect(() => decodeRiderMeshes({ ...info, version: info.version + 1 }, buffer)).toThrow(/version/);
    expect(() => decodeRiderMeshes({ ...info, material: { ...info.material, tape: 99 } }, buffer)).toThrow(/tape/);
    expect(() => decodeRiderMeshes({ ...info, bone: { ...info.bone, steer: 0 } }, buffer)).toThrow(/skeleton/);
  });

  it("refuses a file that is cut short, lacks a mesh, or names a bone that does not exist", () => {
    const { info, buffer } = tinyRiderFiles();
    expect(() => decodeRiderMeshes(info, buffer.slice(0, buffer.byteLength - 16))).toThrow(/shorter/);
    const { far: _far, ...rest } = info.meshes;
    expect(() => decodeRiderMeshes({ ...info, meshes: rest }, buffer)).toThrow(/far/);
    new Uint8Array(buffer, info.meshes.near!.bones, 1)[0] = BONE_COUNT;
    expect(() => decodeRiderMeshes(info, buffer)).toThrow(/does not exist/);
  });

  it("hands the bytes to the graphics card as they are, for the shader to read as numbers", () => {
    const geometry = riderGeometry(tinyRiderAsset().meshes.near);
    expect(geometry.getAttribute("aBones").normalized).toBe(false);
    expect(geometry.getAttribute("aWeights").normalized).toBe(true);
    expect(geometry.getAttribute("normal").normalized).toBe(true);
    expect(geometry.getAttribute("aWeights").getX(0)).toBeCloseTo(200 / 255, 6);
    expect(geometry.index?.count).toBe(3);
    // Bones move the corners after this is worked out, so the ball round the mesh has room to spare.
    expect(geometry.boundingSphere!.radius).toBeGreaterThan(0.6);
    geometry.dispose();
  });
});

describe("waiting for the rider's files", () => {
  it("never reaches for files in a test: they are missing unless provided", () => {
    const told: RiderAssetState[] = [];
    expect(riderAsset((state) => told.push(state)).status).toBe("missing");
    expect(told.map((state) => state.status)).toEqual(["missing"]);
  });

  it("tells everyone who asked, once, when the files arrive", async () => {
    let arrive: (asset: ReturnType<typeof tinyRiderAsset>) => void = () => undefined;
    awaitRiderAsset(new Promise((done) => (arrive = done)));
    const told: string[] = [];
    expect(riderAsset((state) => told.push(`a:${state.status}`)).status).toBe("loading");
    riderAsset((state) => told.push(`b:${state.status}`));
    expect(told).toEqual([]);
    arrive(tinyRiderAsset());
    await Promise.resolve();
    await Promise.resolve();
    expect(told).toEqual(["a:ready", "b:ready"]);
    // Whoever asks afterwards is told at once.
    riderAsset((state) => told.push(`c:${state.status}`));
    expect(told).toEqual(["a:ready", "b:ready", "c:ready"]);
  });

  it("says the files are missing when they cannot be had, and why", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    awaitRiderAsset(Promise.reject(new Error("404")));
    const told: RiderAssetState[] = [];
    riderAsset((state) => told.push(state));
    await Promise.resolve();
    await Promise.resolve();
    expect(told).toEqual([{ status: "missing", reason: "404" }]);
    expect(warned.mock.calls[0]?.[0]).toMatch(/riders\.py/);
  });

  it("does not tell someone who has stopped waiting, and one listener's trouble does not silence the rest", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    awaitRiderAsset(new Promise(() => undefined));
    const gone = vi.fn();
    const heard = vi.fn();
    riderAsset(gone);
    riderAsset(() => {
      throw new Error("broken listener");
    });
    riderAsset(heard);
    forgetRiderAsset(gone);
    provideRiderAsset(tinyRiderAsset());
    expect(gone).not.toHaveBeenCalled();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("ignores files that arrive after others were put in place by hand", async () => {
    let arrive: (asset: ReturnType<typeof tinyRiderAsset>) => void = () => undefined;
    awaitRiderAsset(new Promise((done) => (arrive = done)));
    provideRiderAsset(null);
    arrive(tinyRiderAsset());
    await Promise.resolve();
    await Promise.resolve();
    expect(riderAsset().status).toBe("missing");
  });
});

describe("the shader for the real meshes", () => {
  it("places corners from the eye, not by way of the world", () => {
    // Kilometres from the world's origin a 32-bit world position is good to half a millimetre:
    // enough for the computer's glass to fight with its case, and for a near rider to shimmer.
    expect(RIDER_MESH_VERTEX).toMatch(/gl_Position = projectionMatrix \* \(modelViewMatrix \* moved\);/);
    expect(RIDER_MESH_VERTEX).not.toMatch(/projectionMatrix \* viewMatrix/);
  });

  it("knows every material the files can name", () => {
    for (const own of [false, true]) {
      const fragment = riderMeshFragment(own);
      for (const name of Object.keys(MATERIAL)) {
        const constant = `IS_${name.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`;
        expect(fragment, name).toMatch(new RegExp(`material == ${constant}\\b`));
      }
    }
  });

  it("shows the computer's display and the rider's own shadow only on the rider's own bike", () => {
    expect(riderMeshFragment(true)).toMatch(/#define OWN_BIKE/);
    expect(riderMeshFragment(false)).not.toMatch(/#define OWN_BIKE/);
  });
});

// The files themselves, when they have been built (they are not kept in the repository).
const folder = resolve(process.cwd(), "public/assets/riders");
const built = existsSync(resolve(folder, "rider.json")) && existsSync(resolve(folder, "rider.bin"));

describe.skipIf(!built)("the files tools/assets/riders.py wrote", () => {
  const info = built ? (JSON.parse(readFileSync(resolve(folder, "rider.json"), "utf8")) as RiderAssetInfo) : null;
  const read = () => {
    const bytes = readFileSync(resolve(folder, "rider.bin"));
    return decodeRiderMeshes(info!, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  };

  it("fit this game's skeleton and materials, and stay inside the triangle budgets", () => {
    const meshes = read();
    expect(meshes.near.index.length / 3).toBeLessThanOrEqual(RIDER_TRIANGLE_BUDGET.full);
    expect(meshes.far.index.length / 3).toBeLessThanOrEqual(RIDER_TRIANGLE_BUDGET.low);
    // The rider's own view is one rider's worth at most.
    expect((meshes.cockpitArms.index.length + meshes.cockpitBike.index.length) / 3).toBeLessThanOrEqual(RIDER_TRIANGLE_BUDGET.full);
  });

  it("are a rider of real size on a bike of real size, standing on the road", () => {
    const { near, far } = read();
    for (const mesh of [near, far]) {
      expect(mesh.low.y).toBeGreaterThan(-0.005);
      expect(mesh.low.y).toBeLessThan(0.01);
      expect(mesh.high.y).toBeGreaterThan(1.55);
      expect(mesh.high.y).toBeLessThan(1.75);
      // From the back of the rear tyre to the front of the front one.
      expect(mesh.high.z).toBeCloseTo(BIKE.rearAxle.z + BIKE.wheelRadiusM, 1);
      expect(mesh.low.z).toBeCloseTo(BIKE.frontAxle.z - BIKE.wheelRadiusM, 1);
      expect(mesh.high.x).toBeLessThan(0.35);
      expect(mesh.low.x).toBeCloseTo(-mesh.high.x, 1);
    }
  });

  it("give every corner weights that add up to one, and put the body's joints where the solver has them", () => {
    const { near } = read();
    for (let corner = 0; corner < near.weights.length / 4; corner++) {
      const sum = near.weights[corner * 4]! + near.weights[corner * 4 + 1]! + near.weights[corner * 4 + 2]! + near.weights[corner * 4 + 3]!;
      if (sum !== 255) throw new Error(`corner ${corner} has weights adding up to ${sum}`);
    }
    // Skin that follows only the shin lies round the line from knee to ankle, and so on for each limb.
    const limbs = [
      // The line between the joints runs down the front of a leg; a strong calf stands well behind it.
      [BONE.shinR, REST.joints.kneeR, REST.joints.ankleR, 0.13],
      [BONE.thighL, REST.joints.hipL, REST.joints.kneeL, 0.15],
      [BONE.foreArmR, REST.joints.elbowR, REST.joints.wristR, 0.07],
      [BONE.upperArmL, REST.joints.shoulderL, REST.joints.elbowL, 0.09],
    ] as const;
    for (const [bone, from, to, reachM] of limbs) {
      let seen = 0;
      const along = to.clone().sub(from);
      const length = along.length();
      along.normalize();
      for (let corner = 0; corner < near.bones.length / 4; corner++) {
        if (near.look[corner * 4] !== MATERIAL.body || near.bones[corner * 4] !== bone || near.weights[corner * 4]! < 250) continue;
        const [x, y, z] = [near.position[corner * 3]! - from.x, near.position[corner * 3 + 1]! - from.y, near.position[corner * 3 + 2]! - from.z];
        const t = x * along.x + y * along.y + z * along.z;
        const off = Math.hypot(x - t * along.x, y - t * along.y, z - t * along.z);
        expect(t).toBeGreaterThan(-0.06);
        expect(t).toBeLessThan(length + 0.06);
        expect(off).toBeLessThan(reachM);
        seen++;
      }
      expect(seen).toBeGreaterThan(20);
    }
  });

  it("are a small download", () => {
    const names = [info!.file, ...Object.values(info!.textures ?? {})];
    const bytes = names.reduce((total, name) => total + readFileSync(resolve(folder, name)).byteLength, 0);
    expect(bytes).toBeLessThan(8_000_000);
  });
});
