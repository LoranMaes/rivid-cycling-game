import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { createModelLight } from "./modelLight";
import { RIDER_DRAW_CALLS, RIDER_LOW_DETAIL_M, createRiderModel, placeRider } from "./riderModel";
import { awaitRiderAsset, provideRiderAsset, resetRiderAsset, type RiderAsset } from "./riderAsset";
import { tinyRiderAsset } from "./riderAssetTesting";
import { RIDER_TRIANGLE_BUDGET, buildOverlayGeometry, buildRiderGeometry } from "./riderModelGeometry";
import {
  BIKE,
  BONE,
  BONE_COUNT,
  REST,
  REST_INPUT,
  RIDER,
  STOP_LEAN_RAD,
  advanceCrank,
  advanceWheel,
  ankleOnPedal,
  createMotion,
  createSolved,
  fitSaddleHeightM,
  pedalAxle,
  solvePose,
  solveTwoBone,
  steerFor,
  stepMotion,
  writeBones,
  type PoseInput,
  type RiderPose,
} from "./riderModelPose";

const RAD = Math.PI / 180;
const riding: RiderPose = { timeS: 0, speedMps: 8, cadenceRpm: 90, powerW: 200, gradePct: 0, leanRad: 0, turn: 0, paused: false };
const still: PoseInput = { ...REST_INPUT, leftCrankRad: undefined };

/** The angle at the knee between thigh and shin: 180 degrees is a straight leg. */
function kneeAngle(hip: THREE.Vector3, knee: THREE.Vector3, ankle: THREE.Vector3): number {
  return hip.clone().sub(knee).angleTo(ankle.clone().sub(knee));
}

describe("the bike", () => {
  it("has a road bike's wheelbase and wheels", () => {
    expect(BIKE.wheelbaseM).toBeGreaterThan(0.97);
    expect(BIKE.wheelbaseM).toBeLessThan(1.02);
    expect(BIKE.wheelRadiusM * 2).toBeCloseTo(0.68, 2);
    expect(BIKE.frontAxle.y).toBeCloseTo(BIKE.wheelRadiusM, 6);
    expect(BIKE.rearAxle.y).toBeCloseTo(BIKE.wheelRadiusM, 6);
  });

  it("fits the saddle to the rider's legs", () => {
    const heightM = fitSaddleHeightM();
    // A 1.80 m rider sits somewhere around 75 cm above the bottom bracket.
    expect(heightM).toBeGreaterThan(0.72);
    expect(heightM).toBeLessThan(0.79);
    expect(RIDER.saddle.y).toBeGreaterThan(BIKE.barCentre.y + 0.04);
  });
});

describe("the legs", () => {
  it("put the foot on the pedal at every crank angle, without ever stretching or shrinking", () => {
    const solved = createSolved();
    for (let degrees = 0; degrees < 360; degrees += 3) {
      solvePose({ ...still, crankRad: degrees * RAD }, solved);
      expect(solved.reached, `crank at ${degrees}`).toBe(true);
      const { hipL, hipR, kneeL, kneeR, ankleL, ankleR } = solved.joints;
      for (const [hip, knee, ankle, side] of [[hipL, kneeL, ankleL, -1], [hipR, kneeR, ankleR, 1]] as const) {
        expect(hip.distanceTo(knee)).toBeCloseTo(RIDER.thighM, 6);
        expect(knee.distanceTo(ankle)).toBeCloseTo(RIDER.shinM, 6);
        expect(ankle.distanceTo(ankleOnPedal(degrees * RAD, side))).toBeLessThan(1e-6);
      }
    }
  });

  it("never bend the knee backwards, lock it straight or fold it shut", () => {
    const solved = createSolved();
    let straightest = 0;
    let tightest = Math.PI;
    for (let degrees = 0; degrees < 360; degrees += 3) {
      const { hipR, kneeR, ankleR } = solvePose({ ...still, crankRad: degrees * RAD }, solved).joints;
      // The knee stays ahead of the line from hip to ankle.
      const chord = ankleR.clone().sub(hipR);
      const out = kneeR.clone().sub(hipR);
      const ahead = out.sub(chord.multiplyScalar(out.dot(chord) / chord.lengthSq()));
      expect(-ahead.z, `crank at ${degrees}`).toBeGreaterThan(0.05);
      const angle = kneeAngle(hipR, kneeR, ankleR);
      straightest = Math.max(straightest, angle);
      tightest = Math.min(tightest, angle);
    }
    // What a bike fitter looks for: 140 to 150 degrees at the bottom, about 70 at the top.
    expect(straightest / RAD).toBeGreaterThan(142);
    expect(straightest / RAD).toBeLessThan(152);
    expect(tightest / RAD).toBeGreaterThan(62);
    expect(tightest / RAD).toBeLessThan(80);
  });

  it("keep the knee over the pedal with the crank forward and level", () => {
    const { kneeR, axleR, kneeL, hipR } = solvePose({ ...still, crankRad: 90 * RAD }, createSolved()).joints;
    expect(Math.abs(kneeR.z - axleR.z)).toBeLessThan(0.05);
    // Knees track straight ahead, between hip and foot, and the two legs are half a turn apart.
    expect(kneeR.x).toBeGreaterThan(hipR.x - 0.005);
    expect(kneeR.x).toBeLessThan(BIKE.pedalOutM + 0.005);
    expect(kneeL.x).toBeLessThan(0);
    expect(kneeL.y).not.toBeCloseTo(kneeR.y, 2);
  });

  it("solve a limb that cannot reach by pointing at the target, at full length", () => {
    const knee = new THREE.Vector3();
    const reached = solveTwoBone(new THREE.Vector3(), new THREE.Vector3(0, -2, 0), 0.4, 0.4, new THREE.Vector3(0, 0, -1), knee);
    expect(reached).toBe(false);
    expect(knee.length()).toBeCloseTo(0.4, 6);
    expect(knee.z).toBeLessThan(0);
  });
});

describe("the arms and trunk", () => {
  it("reach the hoods with the elbows a little bent", () => {
    const solved = solvePose(still, createSolved());
    const { shoulderR, elbowR, wristR, elbowL } = solved.joints;
    expect(solved.reached).toBe(true);
    expect(shoulderR.distanceTo(elbowR)).toBeCloseTo(RIDER.upperArmM, 6);
    expect(elbowR.distanceTo(wristR)).toBeCloseTo(RIDER.foreArmM, 6);
    const elbow = kneeAngle(shoulderR, elbowR, wristR) / RAD;
    expect(elbow).toBeGreaterThan(130);
    expect(elbow).toBeLessThan(165);
    // Elbows hang below the line from shoulder to wrist and out to the sides.
    expect(elbowR.y).toBeLessThan((shoulderR.y + wristR.y) / 2);
    expect(elbowR.x).toBeGreaterThan(0);
    expect(elbowL.x).toBeCloseTo(-elbowR.x, 6);
  });

  it("sits at about forty degrees with the head up", () => {
    const rise = RIDER.shoulder.y - RIDER.hip.y;
    const run = RIDER.hip.z - RIDER.shoulder.z;
    expect(Math.atan2(rise, run) / RAD).toBeGreaterThan(36);
    expect(Math.atan2(rise, run) / RAD).toBeLessThan(42);
    expect(RIDER.head.y).toBeGreaterThan(RIDER.shoulder.y + 0.12);
    expect(RIDER.head.z).toBeLessThan(RIDER.shoulder.z);
  });

  it("keeps the hands on the bars when they turn", () => {
    const solved = solvePose({ ...still, steerRad: 0.3 }, createSolved());
    expect(solved.reached).toBe(true);
    // Turning right brings the right hand back and sends the left forward.
    expect(solved.joints.wristR.z).toBeGreaterThan(solved.joints.wristL.z);
  });
});

describe("turning cadence and speed into angles", () => {
  it("turns the cranks once a second at 60 rpm", () => {
    let angle = 0;
    for (let i = 0; i < 30; i++) angle = advanceCrank(angle, riding, 1 / 60);
    // Half a second at 90 rpm: three quarters of a turn.
    expect(angle).toBeCloseTo(1.5 * Math.PI, 5);
    expect(advanceCrank(0, { ...riding, cadenceRpm: 60 }, 0.25)).toBeCloseTo(Math.PI / 2, 6);
  });

  it("rolls the wheels without slipping", () => {
    const circumference = 2 * Math.PI * BIKE.wheelRadiusM;
    // Half a wheel's circumference in one second: half a turn.
    expect(advanceWheel(0, circumference / 2, 1)).toBeCloseTo(Math.PI, 6);
    expect(advanceWheel(1, 0, 1)).toBeCloseTo(1, 6);
  });

  it("brings the cranks level when coasting, whichever foot is nearer the front", () => {
    for (const [from, level] of [[20, 90], [170, 90], [200, 270], [350, 270]] as const) {
      let angle = from * RAD;
      for (let i = 0; i < 180; i++) angle = advanceCrank(angle, { cadenceRpm: null, speedMps: 9, paused: false }, 1 / 60);
      expect(angle / RAD).toBeCloseTo(level, 1);
    }
    let zero = 40 * RAD;
    for (let i = 0; i < 180; i++) zero = advanceCrank(zero, { cadenceRpm: 0, speedMps: 9, paused: false }, 1 / 60);
    expect(zero / RAD).toBeCloseTo(90, 1);
  });

  it("steers into a bend, more the tighter it is, and never absurdly", () => {
    expect(steerFor(0)).toBe(0);
    expect(steerFor(0.05)).toBeGreaterThan(0.03);
    expect(steerFor(0.05)).toBeLessThan(0.08);
    expect(steerFor(-0.05)).toBeCloseTo(-steerFor(0.05), 9);
    expect(steerFor(50)).toBeLessThanOrEqual(0.45);
  });
});

describe("motion", () => {
  const run = (pose: RiderPose, seconds: number, motion = createMotion(1)): { motion: ReturnType<typeof createMotion>; input: PoseInput } => {
    let input = stepMotion(motion, pose);
    const start = motion.lastTimeS ?? 0;
    for (let i = 1; i <= seconds * 60; i++) input = stepMotion(motion, { ...pose, timeS: start + i / 60 });
    return { motion, input };
  };

  it("pedals at the cadence and rolls at the speed", () => {
    const motion = createMotion(3);
    const from = { crank: motion.crankRad, wheel: motion.wheelRad };
    stepMotion(motion, riding);
    stepMotion(motion, { ...riding, timeS: 0.1 });
    expect(motion.crankRad - from.crank).toBeCloseTo(((90 * 2 * Math.PI) / 60) * 0.1, 6);
    expect(motion.wheelRad - from.wheel).toBeCloseTo((8 * 0.1) / BIKE.wheelRadiusM, 6);
  });

  it("does not play back a long gap", () => {
    const motion = createMotion(3);
    stepMotion(motion, riding);
    const before = motion.wheelRad;
    stepMotion(motion, { ...riding, timeS: 100 });
    expect(motion.wheelRad - before).toBeLessThan((8 * 0.26) / BIKE.wheelRadiusM);
  });

  it("holds the cranks level and the body still when coasting", () => {
    const { input } = run({ ...riding, cadenceRpm: null }, 4);
    expect(Math.abs(Math.sin(input.crankRad))).toBeCloseTo(1, 2);
    expect(Math.abs(input.chestRollRad)).toBeLessThan(0.002);
    expect(input.footDown).toBe(0);
    const solved = solvePose(input, createSolved());
    expect(solved.joints.axleL.y).toBeCloseTo(solved.joints.axleR.y, 2);
  });

  it("rocks far more grinding up a climb than spinning on the flat", () => {
    const sway = (pose: RiderPose): number => {
      const motion = createMotion(1);
      run(pose, 3, motion);
      let most = 0;
      for (let i = 0; i < 120; i++) {
        most = Math.max(most, Math.abs(stepMotion(motion, { ...pose, timeS: (motion.lastTimeS ?? 0) + 1 / 60 }).chestRollRad));
      }
      return most;
    };
    const flat = sway(riding);
    const climb = sway({ ...riding, speedMps: 3, cadenceRpm: 55, powerW: 330, gradePct: 10 });
    expect(flat).toBeGreaterThan(0.2 * RAD);
    expect(flat).toBeLessThan(2.5 * RAD);
    expect(climb).toBeGreaterThan(flat * 2.5);
    expect(climb).toBeLessThan(9 * RAD);
  });

  it("puts the left foot on the road when stopped, with the bike leant onto it", () => {
    const stopped: RiderPose = { ...riding, speedMps: 0, cadenceRpm: null, powerW: null, paused: true };
    const moving = createMotion(2);
    run(riding, 1, moving);
    const { input } = run({ ...stopped, timeS: moving.lastTimeS ?? 0 }, 3, moving);
    expect(input.footDown).toBe(1);
    expect(input.leanRad).toBeCloseTo(STOP_LEAN_RAD, 3);

    const solved = solvePose(input, createSolved());
    expect(solved.reached).toBe(true);
    // The foot's own origin is under the ball of the foot: on the road, out to the left of the bike.
    const sole = new THREE.Vector3().setFromMatrixPosition(solved.lean.clone().multiply(solved.bones[BONE.footL]!));
    expect(sole.y).toBeGreaterThan(0);
    expect(sole.y).toBeLessThan(0.03);
    expect(sole.x).toBeLessThan(-0.2);
    // The right foot stays on its pedal.
    expect(solved.joints.ankleR.distanceTo(ankleOnPedal(input.crankRad, 1))).toBeLessThan(1e-6);
    expect(solved.joints.hipL.distanceTo(solved.joints.kneeL)).toBeCloseTo(RIDER.thighM, 6);
  });

  it("keeps each pedal under its shoe while riding, and on its crank when the foot goes down", () => {
    const solved = solvePose({ ...still, crankRad: 1.1 }, createSolved());
    expect(solved.bones[BONE.pedalL]!.equals(solved.bones[BONE.footL]!)).toBe(true);
    expect(solved.bones[BONE.pedalR]!.equals(solved.bones[BONE.footR]!)).toBe(true);

    const down = solvePose({ ...still, crankRad: 3, footDown: 1, leanRad: STOP_LEAN_RAD }, createSolved());
    const pedal = new THREE.Vector3().setFromMatrixPosition(down.bones[BONE.pedalL]!);
    expect(pedal.distanceTo(pedalAxle(3, -1))).toBeLessThan(1e-9);
    expect(pedal.distanceTo(new THREE.Vector3().setFromMatrixPosition(down.bones[BONE.footL]!))).toBeGreaterThan(0.1);
  });

  it("is already standing when first seen stopped, and still while paused at speed zero", () => {
    const motion = createMotion(5);
    const input = stepMotion(motion, { ...riding, speedMps: 0, cadenceRpm: 0, paused: true });
    expect(input.footDown).toBe(1);
    const wheel = motion.wheelRad;
    stepMotion(motion, { ...riding, timeS: 1, speedMps: 0, cadenceRpm: 0, paused: true });
    expect(motion.wheelRad).toBe(wheel);
  });
});

describe("bones", () => {
  it("leave every vertex where it was modelled, in the rest pose", () => {
    const bones = new Float32Array(BONE_COUNT * 16);
    writeBones(REST, bones);
    const identity = new THREE.Matrix4().toArray();
    for (let i = 0; i < bones.length; i++) expect(bones[i]).toBeCloseTo(identity[i % 16] ?? 0, 5);
  });

  it("lean the whole bike about the tyres' line on the road", () => {
    const bones = new Float32Array(BONE_COUNT * 16);
    writeBones(solvePose({ ...REST_INPUT, leanRad: 0.3 }, createSolved()), bones);
    const frame = new THREE.Matrix4().fromArray(bones, BONE.frame * 16);
    const contact = new THREE.Vector3(0, 0, 0.4).applyMatrix4(frame);
    expect(contact.length()).toBeCloseTo(0.4, 6);
    // Leaning right moves the saddle to the right.
    expect(RIDER.saddle.clone().applyMatrix4(frame).x).toBeGreaterThan(0.25);
  });

  it("turn the pedals with the crank", () => {
    const solved = solvePose({ ...still, crankRad: 90 * RAD }, createSolved());
    const top = pedalAxle(0, 1).applyMatrix4(solved.bones[BONE.crank]!);
    expect(top.distanceTo(pedalAxle(90 * RAD, 1))).toBeLessThan(1e-6);
    // Forward and level, the right pedal is ahead of the bottom bracket.
    expect(top.z).toBeCloseTo(-BIKE.crankM, 6);
  });
});

describe("the shapes", () => {
  const full = buildRiderGeometry("full");
  const low = buildRiderGeometry("low");
  const triangles = (geometry: THREE.BufferGeometry): number => (geometry.getIndex()?.count ?? 0) / 3;

  it("stay inside the triangle budgets", () => {
    expect(triangles(full)).toBeLessThanOrEqual(RIDER_TRIANGLE_BUDGET.full);
    expect(triangles(full)).toBeGreaterThan(8000);
    expect(triangles(low)).toBeLessThanOrEqual(RIDER_TRIANGLE_BUDGET.low);
    expect(triangles(low)).toBeGreaterThan(1000);
    expect(RIDER_TRIANGLE_BUDGET).toEqual({ full: 25_000, low: 4_000 });
  });

  it("are the size of a real rider on a real bike, standing on the road", () => {
    for (const geometry of [full, low]) {
      geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      expect(box.min.y).toBeGreaterThan(-0.005);
      expect(box.min.y).toBeLessThan(0.01);
      // Helmet top: a rider on the hoods is about 1.6 to 1.75 m tall.
      expect(box.max.y).toBeGreaterThan(1.58);
      expect(box.max.y).toBeLessThan(1.78);
      // Tyre to tyre: wheelbase plus a wheel's diameter.
      expect(box.max.z - box.min.z).toBeGreaterThan(1.62);
      expect(box.max.z - box.min.z).toBeLessThan(1.72);
      // Shoulders and bars are the widest part.
      expect(box.max.x - box.min.x).toBeGreaterThan(0.4);
      expect(box.max.x - box.min.x).toBeLessThan(0.56);
      expect(box.max.x).toBeCloseTo(-box.min.x, 2);
    }
  });

  it("carry unit normals, bones that exist and shading between 0 and 1", () => {
    for (const geometry of [full, low]) {
      const normal = geometry.getAttribute("normal");
      const bone = geometry.getAttribute("aBone");
      const surface = geometry.getAttribute("aSurface");
      const v = new THREE.Vector3();
      for (let i = 0; i < normal.count; i++) {
        expect(v.fromBufferAttribute(normal, i).length()).toBeCloseTo(1, 3);
        expect(bone.getX(i)).toBeLessThan(BONE_COUNT);
        expect(bone.getY(i)).toBeLessThan(BONE_COUNT);
        expect(bone.getZ(i)).toBeGreaterThanOrEqual(0);
        expect(bone.getZ(i)).toBeLessThanOrEqual(1);
        expect(surface.getY(i)).toBeGreaterThan(0);
        expect(surface.getY(i)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("face outwards: the surface encloses a positive volume", () => {
    // Summing signed volumes of the triangles against the origin gives the enclosed volume when
    // faces wind outwards, and its negative when they are inside out.
    const position = full.getAttribute("position");
    const index = full.getIndex()!;
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    let volume = 0;
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(position, index.getX(i));
      b.fromBufferAttribute(position, index.getX(i + 1));
      c.fromBufferAttribute(position, index.getX(i + 2));
      volume += a.dot(b.cross(c)) / 6;
    }
    // A rider is about 70 litres; the bike adds a few.
    expect(volume).toBeGreaterThan(0.05);
    expect(volume).toBeLessThan(0.13);
  });

  it("has a road shadow, two wheels of spokes and two lamps to draw over the rest", () => {
    const overlay = buildOverlayGeometry();
    expect((overlay.getIndex()?.count ?? 0) / 6).toBe(5);
  });
});

describe("the model", () => {
  const light = createModelLight();
  const meshesOf = (object: THREE.Object3D): THREE.Mesh[] => {
    const meshes: THREE.Mesh[] = [];
    object.traverse((child) => child instanceof THREE.Mesh && meshes.push(child));
    return meshes;
  };
  const uniformsOf = (mesh: THREE.Mesh): Record<string, THREE.IUniform> => (mesh.material as THREE.ShaderMaterial).uniforms;

  it("is two draw calls: one shape near or far, and one overlay", () => {
    const rider = createRiderModel(light);
    const levels = rider.object.children.find((child): child is THREE.LOD => child instanceof THREE.LOD)!;
    expect(levels.levels.map((level) => level.distance)).toEqual([0, RIDER_LOW_DETAIL_M]);
    const overlays = rider.object.children.filter((child) => child instanceof THREE.Mesh);
    // Only one of the two levels is ever visible, so a rider in view is the level plus the overlay.
    expect(overlays.length + 1).toBe(RIDER_DRAW_CALLS);
    expect(new Set(meshesOf(rider.object).map((mesh) => mesh.material)).size).toBe(2);
    rider.dispose();
  });

  it("shares its shapes between riders and its light with the world", () => {
    const [one, two] = [createRiderModel(light), createRiderModel(light, { jersey: "#00ff00" })];
    const [a, b] = [meshesOf(one.object), meshesOf(two.object)];
    a.forEach((mesh, i) => expect(mesh.geometry).toBe(b[i]!.geometry));
    expect(a[0]!.material).not.toBe(b[0]!.material);
    for (const mesh of [...a, ...b]) expect(uniformsOf(mesh).uSunDir).toBe(light.uSunDir);
    one.dispose();
    two.dispose();
  });

  it("changes its colours without touching the shapes", () => {
    const rider = createRiderModel(light, { jersey: "#ff0000" });
    const body = meshesOf(rider.object)[0]!;
    const geometry = body.geometry;
    const jersey = uniformsOf(body).uJersey!.value as THREE.Color;
    expect(jersey.r).toBeCloseTo(1, 5);
    rider.setLook({ jersey: "#0000ff", helmet: "#000000", frame: "#ffffff" });
    expect(jersey.r).toBeCloseTo(0, 5);
    expect(jersey.b).toBeCloseTo(1, 5);
    expect((uniformsOf(body).uHelmet!.value as THREE.Color).r).toBe(0);
    expect((uniformsOf(body).uFrame!.value as THREE.Color).g).toBeCloseTo(1, 5);
    expect(body.geometry).toBe(geometry);
    // The jersey's second colour always stands out from the first.
    const accent = uniformsOf(body).uAccent!.value as THREE.Color;
    expect(accent.g).toBeGreaterThan(0.5);
    rider.setLook({ jersey: "#ffffff" });
    expect(accent.g).toBeLessThan(0.2);
    rider.dispose();
  });

  it("moves its bones and the shadow's stand-ins when updated", () => {
    const rider = createRiderModel(light);
    const [body, overlay] = [meshesOf(rider.object)[0]!, meshesOf(rider.object).at(-1)!];
    const bones = uniformsOf(body).uBones!.value as Float32Array;
    rider.update(riding);
    const before = Float32Array.from(bones);
    rider.update({ ...riding, timeS: 0.1, leanRad: 0.2, sunlit: 0.25 });
    expect(bones.every(Number.isFinite)).toBe(true);
    expect(bones).not.toEqual(before);
    expect(uniformsOf(body).uSunlit!.value).toBe(0.25);
    expect(uniformsOf(overlay).uSpin!.value).toBeCloseTo(8 / BIKE.wheelRadiusM, 6);
    // The boxes the shadow is looked for in hold the whole rider: tyres on the road, helmet on top.
    const [low, high, upperLow, upperHigh] = uniformsOf(overlay).uBox!.value as THREE.Vector3[];
    expect(low!.y).toBe(0);
    expect(high!.z - low!.z).toBeGreaterThan(1.6);
    expect(upperHigh!.y).toBeGreaterThan(1.6);
    expect(upperHigh!.y).toBeLessThan(1.85);
    expect(upperLow!.y).toBeGreaterThan(0.7);
    for (const end of uniformsOf(overlay).uLimbFrom!.value as THREE.Vector4[]) expect(end.w).toBeGreaterThan(0);
    rider.dispose();
  });

  it("stands on the road facing along it", () => {
    const object = new THREE.Object3D();
    // A road heading east and climbing at 10%.
    placeRider(object, { x: 5, y: 2, z: -3 }, { x: 1, y: 0.1, z: 0 });
    object.updateMatrixWorld();
    const ahead = new THREE.Vector3(0, 0, -1).transformDirection(object.matrixWorld);
    const up = new THREE.Vector3(0, 1, 0).transformDirection(object.matrixWorld);
    const right = new THREE.Vector3(1, 0, 0).transformDirection(object.matrixWorld);
    expect(ahead.x).toBeCloseTo(1 / Math.hypot(1, 0.1), 6);
    expect(ahead.y).toBeCloseTo(0.1 / Math.hypot(1, 0.1), 6);
    expect(up.y).toBeGreaterThan(0.99);
    // Facing east, the rider's right is south (+z).
    expect(right.z).toBeCloseTo(1, 6);
    expect(object.position.toArray()).toEqual([5, 2, -3]);
  });
});

describe("the model with its real meshes", () => {
  const light = createModelLight();
  const levelsOf = (object: THREE.Object3D): THREE.LOD => object.children.find((child): child is THREE.LOD => child instanceof THREE.LOD)!;
  const bodyOf = (object: THREE.Object3D): THREE.Mesh => levelsOf(object).levels[0]!.object as THREE.Mesh;
  const uniformsOf = (mesh: THREE.Mesh) => (mesh.material as THREE.ShaderMaterial).uniforms;
  afterEach(() => resetRiderAsset());

  it("draws only its shadow and lamps until the files arrive, then the meshes from the files", async () => {
    let arrive: (asset: RiderAsset) => void = () => undefined;
    awaitRiderAsset(new Promise((done) => (arrive = done)));
    const rider = createRiderModel(light, { jersey: "#ff0000", skin: "#996633" });
    expect(levelsOf(rider.object).levels).toHaveLength(0);
    expect(rider.object.children.filter((child) => child instanceof THREE.Mesh)).toHaveLength(1);
    // It can be posed all the same: the shadow moves with it.
    rider.update({ ...riding, timeS: 0.5 });

    const asset = tinyRiderAsset();
    arrive(asset);
    await Promise.resolve();
    await Promise.resolve();
    const levels = levelsOf(rider.object);
    expect(levels.levels.map((level) => level.distance)).toEqual([0, RIDER_LOW_DETAIL_M]);
    const [near, far] = levels.levels.map((level) => level.object as THREE.Mesh);
    expect(near!.geometry.getAttribute("position").array).toBe(asset.meshes.near.position);
    expect(far!.geometry.getAttribute("position").array).toBe(asset.meshes.far.position);
    expect(near!.geometry.getAttribute("aBones")).toBeDefined();
    expect(near!.material).toBe(far!.material);
    const uniforms = uniformsOf(near!);
    expect(uniforms.tColour!.value).toBe(asset.textures.colour);
    expect(uniforms.uSunDir).toBe(light.uSunDir);
    // The colours asked for before the files came are the ones it wears.
    expect((uniforms.uJersey!.value as THREE.Color).r).toBeCloseTo(1, 5);
    const skin = new THREE.Color("#996633");
    expect((uniforms.uSkinTint!.value as THREE.Vector3).x).toBeCloseTo(skin.r / asset.skin.r, 6);
    expect((uniforms.uSkinTint!.value as THREE.Vector3).z).toBeCloseTo(skin.b / asset.skin.b, 6);
    // Still two draw calls: one level, and the overlay.
    expect(rider.object.children.filter((child) => child instanceof THREE.Mesh).length + 1).toBe(RIDER_DRAW_CALLS);
    rider.dispose();
  });

  it("falls back to the simple shapes when the files cannot be had", async () => {
    awaitRiderAsset(Promise.reject(new Error("no such file")));
    const warn = console.warn;
    console.warn = () => undefined;
    const rider = createRiderModel(light);
    expect(levelsOf(rider.object).levels).toHaveLength(0);
    await Promise.resolve();
    await Promise.resolve();
    console.warn = warn;
    expect(levelsOf(rider.object).levels).toHaveLength(2);
    expect(bodyOf(rider.object).geometry.getAttribute("aBone")).toBeDefined();
    rider.dispose();
  });

  it("shares meshes and pictures between riders, who differ in colours, bones and gloves", () => {
    const asset = tinyRiderAsset();
    provideRiderAsset(asset);
    const riders = [0, 1, 2, 3].map((k) => createRiderModel(light, { jersey: k % 2 ? "#00ff00" : "#0000ff" }));
    const bodies = riders.map((rider) => bodyOf(rider.object));
    for (const body of bodies) {
      expect(body.geometry).toBe(bodies[0]!.geometry);
      expect(uniformsOf(body).tKit!.value).toBe(asset.textures.kit);
    }
    expect(bodies[0]!.material).not.toBe(bodies[1]!.material);
    expect(uniformsOf(bodies[0]!).uBones!.value).not.toBe(uniformsOf(bodies[1]!).uBones!.value);
    expect(new Set(bodies.map((body) => uniformsOf(body).uGloves!.value)).size).toBe(2);
    for (const rider of riders) rider.dispose();
  });

  it("changes colour, turns its chain with the cranks and blurs its wheels with speed", () => {
    provideRiderAsset(tinyRiderAsset());
    const rider = createRiderModel(light, { jersey: "#ff0000" });
    const uniforms = uniformsOf(bodyOf(rider.object));
    rider.setLook({ jersey: "#0000ff", frame: "#ffffff" });
    expect((uniforms.uJersey!.value as THREE.Color).b).toBeCloseTo(1, 5);
    expect((uniforms.uFrame!.value as THREE.Color).g).toBeCloseTo(1, 5);

    rider.update({ ...riding, timeS: 0 });
    const [chain, bones] = [uniforms.uChain!.value as number, [...(uniforms.uBones!.value as Float32Array)]];
    rider.update({ ...riding, timeS: 0.1 });
    expect(uniforms.uChain!.value).not.toBe(chain);
    // A whole number of links goes round with each turn of the cranks, so the pattern never jumps.
    expect(uniforms.uChain!.value as number).toBeLessThanOrEqual(50 * 0.0127);
    expect([...(uniforms.uBones!.value as Float32Array)]).not.toEqual(bones);
    expect(uniforms.uBlur!.value).toBe(1);
    rider.update({ ...riding, timeS: 0.2, speedMps: 0.5 });
    expect(uniforms.uBlur!.value).toBe(0);
    rider.dispose();
  });

  it("stays as it is if it is done with before the files arrive", async () => {
    let arrive: (asset: RiderAsset) => void = () => undefined;
    awaitRiderAsset(new Promise((done) => (arrive = done)));
    const rider = createRiderModel(light);
    rider.dispose();
    arrive(tinyRiderAsset());
    await Promise.resolve();
    await Promise.resolve();
    expect(levelsOf(rider.object).levels).toHaveLength(0);
  });
});
