import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { EYE_TO_BAR } from "./cockpitGeometry";
import { type Motion, restMotion } from "./cockpitMotion";
import { COCKPIT_PLACE, ELBOW_FROM_EYE, createCockpitRig, poseCockpit } from "./cockpitRig";
import { BIKE, BONE, BONE_COUNT, REST, RIDER } from "./riderModelPose";

const at = (rig: ReturnType<typeof createCockpitRig>, bone: number): THREE.Matrix4 => new THREE.Matrix4().fromArray(rig.bones, bone * 16);
const moved = (rig: ReturnType<typeof createCockpitRig>, bone: number, point: THREE.Vector3): THREE.Vector3 => point.clone().applyMatrix4(at(rig, bone));
const posed = (motion: Partial<Motion>): ReturnType<typeof createCockpitRig> => poseCockpit({ ...restMotion(), ...motion }, createCockpitRig());
const identity = new THREE.Matrix4();

describe("where the rider's own bike is put", () => {
  it("has the centre of the handlebar where the view is composed around", () => {
    expect(BIKE.barCentre.clone().add(COCKPIT_PLACE).toArray()).toEqual([...EYE_TO_BAR].map((value) => expect.closeTo(value, 9)));
  });

  it("leaves the bike as it was modelled when nothing moves", () => {
    const rig = posed({});
    for (const bone of [BONE.frame, BONE.steer, BONE.frontWheel, BONE.rearWheel, BONE.crank]) {
      expect(at(rig, bone).elements.every((value, i) => Math.abs(value - identity.elements[i]!) < 1e-9)).toBe(true);
    }
    expect(rig.bones).toHaveLength(BONE_COUNT * 16);
  });
});

describe("the bars, the wheel and the sway", () => {
  const rightHood = BIKE.barCentre.clone().add(new THREE.Vector3(BIKE.hoodOutM, 0, -0.08));

  it("turn the bars about the steering axis: steering right brings the right hood back", () => {
    const rig = posed({ steerRad: 0.2 });
    expect(moved(rig, BONE.steer, rightHood).z).toBeGreaterThan(rightHood.z + 0.02);
    // A point on the steering axis stays where it is, and the frame does not turn.
    expect(moved(rig, BONE.steer, BIKE.headTop).distanceTo(BIKE.headTop)).toBeLessThan(1e-6);
    expect(moved(rig, BONE.frame, rightHood).distanceTo(rightHood)).toBeLessThan(1e-6);
  });

  it("turns the wheel about its axle, carried by the bars", () => {
    const rolling = posed({ wheelRad: 1 });
    expect(moved(rolling, BONE.frontWheel, BIKE.frontAxle).distanceTo(BIKE.frontAxle)).toBeLessThan(1e-6);
    const top = BIKE.frontAxle.clone().setY(BIKE.frontAxle.y + BIKE.wheelRadiusM);
    // Rolling forwards, the top of the wheel moves ahead.
    expect(moved(rolling, BONE.frontWheel, top).z).toBeLessThan(top.z - 0.2);
    const steered = posed({ steerRad: 0.2, wheelRad: 1 });
    expect(moved(steered, BONE.frontWheel, BIKE.frontAxle).distanceTo(moved(steered, BONE.steer, BIKE.frontAxle))).toBeLessThan(1e-6);
  });

  it("sways the whole bike about the line its tyres touch the road on", () => {
    const rig = posed({ rockRad: 0.05 });
    const onRoad = new THREE.Vector3(0, 0, -0.3);
    expect(moved(rig, BONE.frame, onRoad).distanceTo(onRoad)).toBeLessThan(1e-6);
    // Swaying to the right tips the bars to the right.
    expect(moved(rig, BONE.steer, BIKE.barCentre).x).toBeGreaterThan(0.03);
  });

  it("brings the bars lower and nearer when the rider stands on the pedals", () => {
    const rig = posed({ standing: 1 });
    const bar = moved(rig, BONE.steer, BIKE.barCentre);
    expect(bar.y).toBeLessThan(BIKE.barCentre.y - 0.01);
    expect(bar.z).toBeGreaterThan(BIKE.barCentre.z + 0.01);
  });
});

describe("the rider's own arms", () => {
  it("keep the hands on the hoods and the forearms their length, whatever the bars do", () => {
    for (const motion of [{}, { steerRad: 0.25 }, { steerRad: -0.25, rockRad: 0.06 }, { standing: 1, rockRad: -0.05 }]) {
      const rig = posed(motion);
      rig.arms.forEach((arm, k) => {
        const side = k === 0 ? -1 : 1;
        const restWrist = RIDER.wrist.clone().setX(side * RIDER.wristOutM);
        const fore = side === 1 ? BONE.foreArmR : BONE.foreArmL;
        const upper = side === 1 ? BONE.upperArmR : BONE.upperArmL;
        const [restElbow, restShoulder] = side === 1 ? [REST.joints.elbowR, REST.joints.shoulderR] : [REST.joints.elbowL, REST.joints.shoulderL];
        // The wrist goes with the bars; the forearm's own end of it arrives at the same place.
        expect(arm.wrist.distanceTo(moved(rig, BONE.steer, restWrist))).toBeLessThan(1e-6);
        expect(moved(rig, fore, restWrist).distanceTo(arm.wrist)).toBeLessThan(1e-6);
        // Forearm and upper arm meet at the elbow, and neither is stretched.
        expect(moved(rig, fore, restElbow).distanceTo(arm.elbow)).toBeLessThan(1e-6);
        expect(moved(rig, upper, restElbow).distanceTo(arm.elbow)).toBeLessThan(1e-6);
        expect(moved(rig, upper, restShoulder).distanceTo(arm.shoulder)).toBeLessThan(1e-6);
        expect(arm.elbow.distanceTo(arm.wrist)).toBeCloseTo(RIDER.foreArmM, 6);
        expect(arm.shoulder.distanceTo(arm.elbow)).toBeCloseTo(RIDER.upperArmM, 6);
      });
    }
  });

  it("come in from the sides of the view: elbows out to each side, above the hands and nearer the eye", () => {
    const [left, right] = posed({}).arms;
    for (const [arm, side] of [[left, -1], [right, 1]] as const) {
      const elbow = arm.elbow.clone().add(COCKPIT_PLACE);
      const wrist = arm.wrist.clone().add(COCKPIT_PLACE);
      expect(elbow.x * side).toBeGreaterThan(wrist.x * side + 0.05);
      expect(elbow.y).toBeGreaterThan(wrist.y);
      expect(elbow.z).toBeGreaterThan(wrist.z + 0.1);
      // As near to where it is drawn towards as a forearm of real length allows.
      const wanted = new THREE.Vector3(side * ELBOW_FROM_EYE.x, ELBOW_FROM_EYE.y, ELBOW_FROM_EYE.z);
      expect(elbow.distanceTo(wanted)).toBeLessThan(0.08);
    }
    expect(left.elbow.x).toBeCloseTo(-right.elbow.x, 9);
  });

  it("keep the forearms pointing back at where the elbows belong, so a turn of the bars pushes an elbow back rather than swinging it round", () => {
    const [straight, turned] = [posed({}), posed({ steerRad: 0.3 })];
    for (const rig of [straight, turned]) {
      const arm = rig.arms[1];
      const wanted = ELBOW_FROM_EYE.clone().sub(COCKPIT_PLACE);
      const towards = wanted.sub(arm.wrist).normalize();
      expect(arm.elbow.clone().sub(arm.wrist).normalize().distanceTo(towards)).toBeLessThan(1e-6);
    }
    // Steering right brings the right hand back; the elbow goes back with it, and less far sideways.
    const hand = turned.arms[1].wrist.clone().sub(straight.arms[1].wrist);
    const elbow = turned.arms[1].elbow.clone().sub(straight.arms[1].elbow);
    expect(hand.z).toBeGreaterThan(0.04);
    expect(elbow.z).toBeGreaterThan(0);
    expect(Math.abs(elbow.x)).toBeLessThan(0.04);
  });
});
