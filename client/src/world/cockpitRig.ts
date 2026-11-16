// How the real meshes of the rider's own bike and arms move, seen from the saddle.
//
// The meshes are the same ones other riders are drawn with (riderAsset.ts): the front of the bike
// and a pair of arms, in the pose solver's rest pose, every corner following the solver's bones.
// Here those bones are placed for the rider's own view: the bike sways and shakes under the eye,
// the bars and the front wheel turn, the hands stay on the hoods, and the forearms run back from
// them to elbows that stay with the body.
//
// Everything is in the model's own axes (x right, y up, z back, origin on the road under the
// bottom bracket). `COCKPIT_PLACE` is where that origin goes in the space of an eye that looks level.

import * as THREE from "three";
import { EYE_TO_BAR } from "./cockpitGeometry";
import type { Motion } from "./cockpitMotion";
import { BIKE, BONE, BONE_COUNT, ELBOW_POLE, REST, RIDER, limbAxes, turnAbout } from "./riderModelPose";

/** The model's origin, in the level eye's space: it puts the centre of the handlebar where the cockpit is composed around. */
export const COCKPIT_PLACE = new THREE.Vector3(EYE_TO_BAR[0] - BIKE.barCentre.x, EYE_TO_BAR[1] - BIKE.barCentre.y, EYE_TO_BAR[2] - BIKE.barCentre.z);

/**
 * Where the right elbow is drawn towards, from the eye, and the way the upper arm runs on from it
 * to the shoulder. A rider's true elbows are nearly under their eyes; the eye of a flat screen
 * sits lower and further back (see `EYE_TO_BAR`), so the elbows are set out to the sides of it,
 * a little above the hands, and the arms come in from the lower corners of the picture as they
 * do in a photograph taken from the chest.
 */
export const ELBOW_FROM_EYE = new THREE.Vector3(0.31, -0.25, -0.25);
const TOWARDS_SHOULDER = new THREE.Vector3(-0.22, 0.5, 0.84).normalize();

const X_AXIS = new THREE.Vector3(1, 0, 0);
const restInverse = REST.bones.map((bone) => bone.clone().invert());
const q = new THREE.Quaternion();
const rig = new THREE.Matrix4();
const steer = new THREE.Matrix4();
const m = new THREE.Matrix4();
const limb = new THREE.Matrix4();

export interface CockpitArm {
  shoulder: THREE.Vector3;
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
}

export interface CockpitRig {
  /** For each of the solver's bones, the move from where its corners were modelled to where they are now. */
  readonly bones: Float32Array;
  /** The two arms, left then right, in the model's axes: for the shadow they cast on the bike. */
  readonly arms: readonly [CockpitArm, CockpitArm];
}

export function createCockpitRig(): CockpitRig {
  const arm = (): CockpitArm => ({ shoulder: new THREE.Vector3(), elbow: new THREE.Vector3(), wrist: new THREE.Vector3() });
  return { bones: new Float32Array(BONE_COUNT * 16), arms: [arm(), arm()] };
}

/** Places every bone for a moment of the cockpit's motion. Nothing is allocated. */
export function poseCockpit(motion: Motion, into: CockpitRig): CockpitRig {
  // The bike sways about the line its tyres touch the road on; out of the saddle the rider is
  // higher and further forward, so the bars sit lower and nearer.
  rig.makeRotationZ(-motion.rockRad).setPosition(0, motion.bobM + motion.buzzM - 0.022 * motion.standing, 0.03 * motion.standing);
  steer.multiplyMatrices(rig, turnAbout(m, BIKE.headTop, q.setFromAxisAngle(BIKE.steerUp, -motion.steerRad)));
  for (let bone = 0; bone < BONE_COUNT; bone++) rig.toArray(into.bones, bone * 16);
  steer.toArray(into.bones, BONE.steer * 16);
  m.multiplyMatrices(steer, turnAbout(limb, BIKE.frontAxle, q.setFromAxisAngle(X_AXIS, -motion.wheelRad))).toArray(into.bones, BONE.frontWheel * 16);

  for (const side of [-1, 1] as const) {
    const right = side === 1;
    const { shoulder, elbow, wrist } = into.arms[right ? 1 : 0];
    // The hand holds the hood, so the wrist goes where the bars take it.
    wrist.copy(RIDER.wrist).setX(side * RIDER.wristOutM).applyMatrix4(steer);
    // The elbow stays with the body, as near to where it is drawn towards as the forearm's length allows.
    elbow.set(side * ELBOW_FROM_EYE.x, ELBOW_FROM_EYE.y, ELBOW_FROM_EYE.z).sub(COCKPIT_PLACE);
    elbow.sub(wrist).setLength(RIDER.foreArmM).add(wrist);
    shoulder.set(side * TOWARDS_SHOULDER.x, TOWARDS_SHOULDER.y, TOWARDS_SHOULDER.z).multiplyScalar(RIDER.upperArmM).add(elbow);
    const pole = ELBOW_POLE[right ? 1 : 0];
    const upper = right ? BONE.upperArmR : BONE.upperArmL;
    const fore = right ? BONE.foreArmR : BONE.foreArmL;
    limbAxes(limb, shoulder, elbow, pole);
    m.multiplyMatrices(limb, restInverse[upper]!).toArray(into.bones, upper * 16);
    limbAxes(limb, elbow, wrist, pole);
    m.multiplyMatrices(limb, restInverse[fore]!).toArray(into.bones, fore * 16);
  }
  return into;
}
