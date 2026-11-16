import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { createModelLight } from "./modelLight";
import { type CockpitState, COCKPIT_VIEW, createCockpit } from "./cockpit";
import { buildCockpitParts, EYE_TO_BAR, HOOD_SPACING_M } from "./cockpitGeometry";
import {
  buzzOffsetM,
  MOTION_LIMITS,
  outOfSaddle,
  restMotion,
  rockAmplitudeRad,
  steerTargetRad,
  stepMotion,
} from "./cockpitMotion";
import { computerReadout } from "./cockpitScreen";
import { COCKPIT_VERTEX } from "./cockpitShader";
import { awaitRiderAsset, provideRiderAsset, resetRiderAsset, type RiderAsset } from "./riderAsset";
import { tinyRiderAsset } from "./riderAssetTesting";

const riding: CockpitState = {
  timeS: 0,
  speedMps: 8,
  cadenceRpm: 88,
  powerW: 210,
  heartRateBpm: 141,
  gradePct: 2.4,
  turn: 0,
  leanRad: 0,
  paused: false,
};

/** Runs the motion for a while at 60 frames a second and returns every step. */
function run(state: CockpitState, seconds: number, from = restMotion()) {
  const steps = [from];
  for (let frame = 1; frame <= seconds * 60; frame++) {
    steps.push(stepMotion(steps[steps.length - 1] ?? from, { ...state, timeS: state.timeS + frame / 60 }));
  }
  return steps;
}

describe("how hard the bike rocks", () => {
  it("does not rock when nobody is pedalling", () => {
    expect(rockAmplitudeRad(0, 0)).toBe(0);
    expect(rockAmplitudeRad(250, null)).toBe(0);
    expect(rockAmplitudeRad(null, null)).toBe(0);
  });

  it("rocks a little when seated and more with more power", () => {
    const easy = rockAmplitudeRad(120, 90);
    const firm = rockAmplitudeRad(280, 90);
    expect(easy).toBeGreaterThan(0);
    expect(firm).toBeGreaterThan(easy);
    expect(firm).toBeLessThan((1.2 * Math.PI) / 180);
  });

  it("rocks much more out of the saddle: high power at a low cadence", () => {
    expect(outOfSaddle(180, 90)).toBe(0);
    expect(outOfSaddle(600, 55)).toBe(1);
    // The same power spun fast stays seated.
    expect(outOfSaddle(330, 105)).toBeLessThan(outOfSaddle(330, 55));
    expect(rockAmplitudeRad(600, 55)).toBeGreaterThan(3 * rockAmplitudeRad(200, 90));
  });

  it("never rocks further than its limit", () => {
    for (const power of [0, 150, 400, 900, 2000]) {
      for (const cadence of [30, 50, 70, 90, 120]) {
        expect(rockAmplitudeRad(power, cadence)).toBeLessThanOrEqual(MOTION_LIMITS.rockRad);
      }
    }
  });

  it("treats pedalling without a power reading as an easy spin", () => {
    expect(rockAmplitudeRad(null, 85)).toBeGreaterThan(0);
    expect(rockAmplitudeRad(null, 85)).toBeLessThanOrEqual(rockAmplitudeRad(120, 85));
  });
});

describe("how far the bars turn", () => {
  it("keeps them straight on a straight road", () => {
    expect(steerTargetRad(0)).toBe(0);
  });

  it("turns them the way the road turns, more for a tighter bend", () => {
    expect(steerTargetRad(1 / 40)).toBeGreaterThan(0);
    expect(steerTargetRad(-1 / 40)).toBeCloseTo(-steerTargetRad(1 / 40), 10);
    expect(steerTargetRad(1 / 15)).toBeGreaterThan(steerTargetRad(1 / 40));
  });

  it("stops at a limit however tight the bend", () => {
    expect(steerTargetRad(1 / 2)).toBeCloseTo(MOTION_LIMITS.steerRad, 10);
    expect(steerTargetRad(-5)).toBeCloseTo(-MOTION_LIMITS.steerRad, 10);
    expect(MOTION_LIMITS.steerRad).toBeLessThan((8 * Math.PI) / 180);
  });
});

describe("road buzz", () => {
  it("is nothing at a standstill and tiny at speed", () => {
    expect(buzzOffsetM(0, 12.3)).toBe(0);
    for (let t = 0; t < 3; t += 0.013) {
      expect(Math.abs(buzzOffsetM(14, t))).toBeLessThanOrEqual(MOTION_LIMITS.buzzM);
    }
    expect(MOTION_LIMITS.buzzM).toBeLessThanOrEqual(0.001);
  });
});

describe("the motion over time", () => {
  it("rocks from side to side in time with the cadence, within the amplitude", () => {
    const steps = run(riding, 6);
    const rolls = steps.slice(120).map((step) => step.rockRad);
    const limit = rockAmplitudeRad(riding.powerW, riding.cadenceRpm);
    expect(Math.max(...rolls)).toBeGreaterThan(limit * 0.7);
    expect(Math.min(...rolls)).toBeLessThan(-limit * 0.7);
    expect(Math.max(...rolls.map(Math.abs))).toBeLessThanOrEqual(limit + 1e-9);
    // One sway to each side for every turn of the cranks: 88 rpm for 4 s is nearly 6 turns.
    const crossings = rolls.filter((roll, i) => i > 0 && roll > 0 !== (rolls[i - 1] ?? 0) > 0).length;
    expect(crossings).toBeGreaterThanOrEqual(10);
    expect(crossings).toBeLessThanOrEqual(13);
  });

  it("eases the bars into a bend rather than snapping", () => {
    const bend = { ...riding, turn: 1 / 25 };
    const target = steerTargetRad(bend.turn);
    const oneFrame = stepMotion(stepMotion(restMotion(), bend), { ...bend, timeS: 1 / 60 });
    expect(Math.abs(oneFrame.steerRad)).toBeLessThan(target * 0.2);
    const settled = run(bend, 3).at(-1);
    // The pedal stroke nudges the bars a touch either way around the bend's own angle.
    expect(settled?.steerRad).toBeGreaterThan(target * 0.85);
    expect(settled?.steerRad).toBeLessThan(target * 1.15);
  });

  it("turns the wheel with the distance covered", () => {
    const steps = run({ ...riding, cadenceRpm: null, powerW: null }, 2);
    const turned = (steps.at(-1)?.wheelRad ?? 0) - (steps[0]?.wheelRad ?? 0);
    // 16 m on a wheel 0.339 m in radius.
    expect(turned).toBeCloseTo(16 / 0.339, 0);
  });

  it("holds everything still while paused", () => {
    const before = run(riding, 2).at(-1) ?? restMotion();
    const later = stepMotion(before, { ...riding, timeS: 9, paused: true });
    const muchLater = stepMotion(later, { ...riding, timeS: 30, paused: true });
    for (const key of ["rockRad", "steerRad", "wheelRad", "crankRad", "bobM", "buzzM", "standing", "leanRad"] as const) {
      expect(later[key]).toBe(before[key]);
      expect(muchLater[key]).toBe(before[key]);
    }
    // And picks up from where it was, without a jump, when the ride goes on.
    const resumed = stepMotion(muchLater, { ...riding, timeS: 30 + 1 / 60 });
    expect(Math.abs(resumed.rockRad - before.rockRad)).toBeLessThan(0.004);
  });

  it("does not jump after a long gap between frames", () => {
    const before = run(riding, 1).at(-1) ?? restMotion();
    const after = stepMotion(before, { ...riding, timeS: 600 });
    expect(Math.abs(after.wheelRad - before.wheelRad)).toBeLessThan(8 * 0.11 / 0.339);
  });

  it("leans the bike further than the rider's head, within a limit", () => {
    const leaning = run({ ...riding, leanRad: 0.1 }, 3).at(-1);
    expect(leaning?.leanRad).toBeGreaterThan(0.05);
    const hard = run({ ...riding, leanRad: 0.9 }, 3).at(-1);
    expect(hard?.leanRad).toBeLessThanOrEqual(MOTION_LIMITS.leanRad + 1e-9);
  });
});

describe("what the computer shows", () => {
  it("shows speed in km/h to one decimal and whole numbers for the rest", () => {
    expect(computerReadout(riding)).toEqual({ speed: "28.8", power: "210", cadence: "88", heartRate: "141", grade: "+2.4" });
  });

  it("shows dashes for what no sensor is sending", () => {
    const readout = computerReadout({ ...riding, powerW: null, cadenceRpm: null, heartRateBpm: null });
    expect(readout.power).toBe("--");
    expect(readout.cadence).toBe("--");
    expect(readout.heartRate).toBe("--");
  });

  it("marks descents, and never shows a negative zero", () => {
    expect(computerReadout({ ...riding, gradePct: -6.26 }).grade).toBe("-6.3");
    expect(computerReadout({ ...riding, gradePct: -0.04 }).grade).toBe("0.0");
    expect(computerReadout({ ...riding, gradePct: 0.02 }).grade).toBe("0.0");
    expect(computerReadout({ ...riding, gradePct: 11.96 }).grade).toBe("+12.0");
  });

  it("copes with readings that are not numbers", () => {
    const readout = computerReadout({ ...riding, speedMps: Number.NaN, powerW: -4.2, gradePct: Number.NaN });
    expect(readout.speed).toBe("0.0");
    expect(readout.power).toBe("0");
    expect(readout.grade).toBe("0.0");
  });
});

describe("the shape of the cockpit", () => {
  const parts = buildCockpitParts("sleeves");
  const triangles = (which: typeof parts): number => (which.body.indices.length + which.wheel.indices.length) / 3;

  /** The box around every corner of a part, in the eye's space. */
  function box(positions: ArrayLike<number>) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) {
      const value = positions[i] ?? 0;
      min[i % 3] = Math.min(min[i % 3] ?? 0, value);
      max[i % 3] = Math.max(max[i % 3] ?? 0, value);
    }
    return { min, max };
  }

  it("stays within the triangle budget", () => {
    expect(triangles(parts)).toBeLessThan(60_000);
    expect(triangles(parts)).toBeGreaterThan(5_000);
  });

  it("has fewer triangles without the arms", () => {
    const bikeOnly = buildCockpitParts("none");
    expect(triangles(bikeOnly)).toBeLessThan(triangles(parts) - 2_000);
    expect(triangles(buildCockpitParts("bare"))).toBeGreaterThan(triangles(bikeOnly));
  });

  it("sits where a rider's hands and front wheel are", () => {
    const body = box(parts.body.positions);
    // Bars, hands and elbows: within arm's length, below and ahead of the eye, never behind the near plane.
    expect(body.min[0]).toBeGreaterThan(-0.55);
    expect(body.max[0]).toBeLessThan(0.55);
    expect(body.max[1]).toBeLessThan(-0.1);
    expect(body.min[2]).toBeGreaterThan(-1.3);
    const wheel = box(parts.wheel.positions);
    // A 700x28 wheel: 0.68 m across, a tyre's width wide.
    expect((wheel.max[1] ?? 0) - (wheel.min[1] ?? 0)).toBeCloseTo(0.678, 2);
    expect((wheel.max[0] ?? 0) - (wheel.min[0] ?? 0)).toBeLessThan(0.12);
    // Everything fits between the cockpit pass's near and far planes.
    for (const [part, at] of [[parts.body, [0, 0, 0]], [parts.wheel, parts.axle]] as const) {
      let nearest = Infinity;
      let furthest = 0;
      for (let i = 0; i < part.positions.length; i += 3) {
        const distance = Math.hypot((part.positions[i] ?? 0) + at[0], (part.positions[i + 1] ?? 0) + at[1], (part.positions[i + 2] ?? 0) + at[2]);
        nearest = Math.min(nearest, distance);
        furthest = Math.max(furthest, distance);
      }
      expect(nearest).toBeGreaterThan(0.05);
      expect(furthest).toBeLessThan(5);
    }
  });

  it("is a 42 cm bar, the hoods that far apart", () => {
    expect(HOOD_SPACING_M).toBeCloseTo(0.42, 3);
    const body = box(buildCockpitParts("none").body.positions);
    // Bar ends flare a little wider than the hoods; nothing on a road bar is wider than 48 cm.
    expect((body.max[0] ?? 0) - (body.min[0] ?? 0)).toBeGreaterThan(0.43);
    expect((body.max[0] ?? 0) - (body.min[0] ?? 0)).toBeLessThan(0.48);
    expect(EYE_TO_BAR[1]).toBeLessThan(0);
    expect(EYE_TO_BAR[2]).toBeLessThan(0);
  });

  it("is the same on both sides", () => {
    const { min, max } = box(parts.body.positions);
    expect((min[0] ?? 0) + (max[0] ?? 0)).toBeCloseTo(0, 2);
  });

  it("has a normal of length one at every corner, and no stray numbers", () => {
    for (const part of [parts.body, parts.wheel]) {
      expect(part.normals.length).toBe(part.positions.length);
      for (let i = 0; i < part.normals.length; i += 3) {
        const length = Math.hypot(part.normals[i] ?? 0, part.normals[i + 1] ?? 0, part.normals[i + 2] ?? 0);
        expect(length).toBeGreaterThan(0.99);
        expect(length).toBeLessThan(1.01);
      }
      expect(part.positions.every(Number.isFinite)).toBe(true);
    }
  });
});

describe("the cockpit in a scene", () => {
  it("is a handful of meshes under one object, with a view to draw it from", () => {
    const cockpit = createCockpit(createModelLight());
    let meshes = 0;
    cockpit.object.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) meshes++;
    });
    expect(meshes).toBeGreaterThan(0);
    expect(meshes).toBeLessThanOrEqual(4);
    expect(cockpit.view).toEqual(COCKPIT_VIEW);
    expect(cockpit.view.fovDeg).toBeGreaterThanOrEqual(58);
    expect(cockpit.view.fovDeg).toBeLessThanOrEqual(80);
    expect(cockpit.view.pitchDownDeg).toBeGreaterThan(0);
    expect(cockpit.view.pitchDownDeg).toBeLessThan(20);
    cockpit.dispose();
  });

  it("moves when riding and holds still when paused", () => {
    const cockpit = createCockpit(createModelLight(), { arms: "none" });
    const snapshot = (): string => {
      const values: number[] = [];
      cockpit.object.traverse((child) => {
        const material = (child as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
        for (const name of ["uRig", "uSteer"]) {
          const value = material?.uniforms?.[name]?.value as THREE.Matrix4 | undefined;
          if (value) values.push(...value.elements);
        }
      });
      return values.map((value) => value.toFixed(6)).join(",");
    };
    cockpit.update({ ...riding, timeS: 0 });
    cockpit.update({ ...riding, timeS: 0.1 });
    const moving = snapshot();
    cockpit.update({ ...riding, timeS: 0.2 });
    expect(snapshot()).not.toBe(moving);
    cockpit.update({ ...riding, timeS: 0.3, paused: true });
    const held = snapshot();
    cockpit.update({ ...riding, timeS: 5, paused: true });
    expect(snapshot()).toBe(held);
    cockpit.dispose();
  });
});

describe("where the bike is drawn", () => {
  it("is worked out from the eye, not from the island's far corner", () => {
    // Kilometres from the world's origin a 32-bit position is good to half a millimetre, and the
    // computer's glass and its screen are closer together than that: placed in the world's own
    // coordinates they fight over which is in front.
    expect(COCKPIT_VERTEX).toMatch(/gl_Position = projectionMatrix \* modelViewMatrix \* vec4\(p, 1\.0\);/);
    expect(COCKPIT_VERTEX).not.toMatch(/gl_Position = projectionMatrix \* viewMatrix/);
  });
});

describe("the cockpit with its real meshes", () => {
  const meshesOf = (object: THREE.Object3D): THREE.Mesh[] => {
    const found: THREE.Mesh[] = [];
    object.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) found.push(child as THREE.Mesh);
    });
    return found;
  };
  const uniformsOf = (mesh: THREE.Mesh) => (mesh.material as THREE.ShaderMaterial).uniforms;
  afterEach(() => resetRiderAsset());

  it("draws nothing until the files arrive, then the arms and the front of the bike, on the layer it was given", async () => {
    let arrive: (asset: RiderAsset) => void = () => undefined;
    awaitRiderAsset(new Promise((done) => (arrive = done)));
    const cockpit = createCockpit(createModelLight());
    expect(meshesOf(cockpit.object)).toHaveLength(0);
    cockpit.object.layers.set(3);
    // Riding on before they come does no harm.
    cockpit.update({ ...riding, timeS: 0.1 });

    const asset = tinyRiderAsset();
    arrive(asset);
    await Promise.resolve();
    await Promise.resolve();
    const meshes = meshesOf(cockpit.object);
    expect(meshes.map((mesh) => mesh.geometry.getAttribute("position").array)).toEqual([asset.meshes.cockpitArms.position, asset.meshes.cockpitBike.position]);
    expect(meshes[0]!.material).toBe(meshes[1]!.material);
    for (const mesh of meshes) expect(mesh.layers.mask).toBe(cockpit.object.layers.mask);
    // The computer's display is the same live picture as before.
    expect((uniformsOf(meshes[0]!).tScreen!.value as THREE.Texture).isTexture).toBe(true);
    cockpit.dispose();
  });

  it("wears long sleeves with full gloves, bare arms with short ones, or leaves the arms out", () => {
    provideRiderAsset(tinyRiderAsset());
    const wearing = (arms: "sleeves" | "bare" | "none") => {
      const cockpit = createCockpit(createModelLight(), { arms });
      const meshes = meshesOf(cockpit.object);
      const uniforms = uniformsOf(meshes[0]!);
      const worn = { meshes: meshes.length, sleeves: uniforms.uSleeves!.value as number, gloves: uniforms.uGloves!.value as number };
      cockpit.dispose();
      return worn;
    };
    expect(wearing("sleeves")).toEqual({ meshes: 2, sleeves: 1, gloves: 2 });
    expect(wearing("bare")).toEqual({ meshes: 2, sleeves: 0, gloves: 1 });
    expect(wearing("none").meshes).toBe(1);
  });

  it("takes the colours it is given, and the world's own light", () => {
    provideRiderAsset(tinyRiderAsset());
    const light = createModelLight();
    const cockpit = createCockpit(light, { colours: { frame: 0xff0000, tape: 0x0000ff } });
    const uniforms = uniformsOf(meshesOf(cockpit.object)[0]!);
    expect((uniforms.uFrame!.value as THREE.Color).r).toBeCloseTo(1, 5);
    expect((uniforms.uTape!.value as THREE.Color).b).toBeCloseTo(1, 5);
    expect(uniforms.uSunLight).toBe(light.uSunLight);
    expect(uniforms.uSh).toBe(light.uSh);
    cockpit.dispose();
  });

  it("moves when riding and holds still when paused", () => {
    provideRiderAsset(tinyRiderAsset());
    const cockpit = createCockpit(createModelLight());
    const bones = uniformsOf(meshesOf(cockpit.object)[0]!).uBones!.value as Float32Array;
    const snapshot = (): string => [...bones].map((value) => value.toFixed(6)).join(",");
    cockpit.update({ ...riding, timeS: 0 });
    cockpit.update({ ...riding, timeS: 0.1 });
    const moving = snapshot();
    cockpit.update({ ...riding, timeS: 0.2 });
    expect(snapshot()).not.toBe(moving);
    cockpit.update({ ...riding, timeS: 0.3, paused: true });
    const held = snapshot();
    cockpit.update({ ...riding, timeS: 5, paused: true });
    expect(snapshot()).toBe(held);
    cockpit.dispose();
  });

  it("keeps the rider's arms between the sun and the bike, for their shadow", () => {
    provideRiderAsset(tinyRiderAsset());
    const cockpit = createCockpit(createModelLight());
    cockpit.update({ ...riding, timeS: 0 });
    const uniforms = uniformsOf(meshesOf(cockpit.object)[0]!);
    const blockers = uniforms.uBlockA!.value as THREE.Vector4[];
    // Torso and head, then three stand-ins for each arm; all in front of the eye or about it.
    expect(blockers.filter((blocker) => blocker.w > 0)).toHaveLength(8);
    const forearm = blockers[3]!;
    expect(forearm.x).toBeLessThan(-0.2);
    expect(forearm.z).toBeLessThan(0);
    cockpit.dispose();
  });
});
