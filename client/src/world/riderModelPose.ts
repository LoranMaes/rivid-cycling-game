// Where every part of a rider and their bike is, for a moment of riding. No drawing happens here:
// this file is the bike fit, the skeleton and the motion, as plain geometry that can be tested.
//
// The bike is a road frame of about size 56 and the rider is 1.80 m tall. The saddle height is not
// a chosen number: it is fitted, the way a bike shop does it, so that the knee is still a little
// bent at the bottom of the pedal stroke.
//
// Axes are the model's: x to the rider's right, y up, z backwards (the bike rides towards -z),
// with the origin on the road under the bottom bracket.

import * as THREE from "three";

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;

/** What another rider is doing right now. */
export interface RiderPose {
  timeS: number;
  speedMps: number;
  /** Null or 0 while moving: coasting, cranks level. */
  cadenceRpm: number | null;
  powerW: number | null;
  gradePct: number;
  /** Positive to the right. */
  leanRad: number;
  /** Radians per metre the road turns, positive right: the front wheel and bars follow a little. */
  turn: number;
  /** Stopped: one foot down. */
  paused: boolean;
  /** Share of direct sun reaching the rider: 1 in the open, 0 in the shade of the land. Defaults to 1. */
  sunlit?: number;
}

/** The rigid pieces the model is made of. Every vertex follows one of them, or a blend of two. */
export const BONE = {
  frame: 0,
  steer: 1,
  rearWheel: 2,
  frontWheel: 3,
  crank: 4,
  pelvis: 5,
  chest: 6,
  head: 7,
  upperArmL: 8,
  upperArmR: 9,
  foreArmL: 10,
  foreArmR: 11,
  thighL: 12,
  thighR: 13,
  shinL: 14,
  shinR: 15,
  footL: 16,
  footR: 17,
  // A pedal turns with the shoe clipped into it, and stays on its crank when that foot is put down.
  pedalL: 18,
  pedalR: 19,
} as const;
export const BONE_COUNT = 20;

/**
 * A point given the way a bike is drawn, seen from its right side: metres ahead of the bottom
 * bracket, metres above the road, and metres to the rider's right.
 */
export const at = (aheadM: number, upM: number, rightM = 0): THREE.Vector3 => new THREE.Vector3(rightM, upM, -aheadM);

// ---------------------------------------------------------------------------------------------
// The bike

const SEAT_ANGLE = 73.5 * RAD;
const HEAD_ANGLE = 73 * RAD;
const WHEEL_RADIUS_M = 0.34; // a 700c rim with a 28 mm tyre
const HEAD_TUBE_M = 0.15;
const FORK_RAKE_M = 0.045;
const STEM_M = 0.11;
/** The stem rises this much from level: a -6 degree stem on this head angle. */
const STEM_RISE = 11 * RAD;

function bikeGeometry() {
  const bb = at(0, 0.27);
  const rearAxle = at(-0.405, WHEEL_RADIUS_M);
  /** Up the seat tube, and up the steerer: both lean back. */
  const seatUp = new THREE.Vector3(0, Math.sin(SEAT_ANGLE), Math.cos(SEAT_ANGLE));
  const steerUp = new THREE.Vector3(0, Math.sin(HEAD_ANGLE), Math.cos(HEAD_ANGLE));
  // Stack 565 mm and reach 385 mm put the top of the head tube here.
  const headTop = at(0.385, 0.835);
  const headBottom = headTop.clone().addScaledVector(steerUp, -HEAD_TUBE_M);
  // The front axle sits ahead of the steering axis by the fork's rake, at the height of a wheel radius.
  const rakeDir = new THREE.Vector3(0, Math.cos(HEAD_ANGLE), -Math.sin(HEAD_ANGLE));
  const forkM = (headBottom.y + rakeDir.y * FORK_RAKE_M - WHEEL_RADIUS_M) / steerUp.y;
  const frontAxle = headBottom.clone().addScaledVector(steerUp, -forkM).addScaledVector(rakeDir, FORK_RAKE_M);
  const steererTop = headTop.clone().addScaledVector(steerUp, 0.04);
  const barCentre = steererTop.clone().add(at(STEM_M * Math.cos(STEM_RISE), STEM_M * Math.sin(STEM_RISE)));
  return {
    wheelRadiusM: WHEEL_RADIUS_M,
    crankM: 0.1725,
    /** From the bike's centre line to the middle of a pedal. */
    pedalOutM: 0.125,
    /** From the centre line to the brake hoods, where the hands are. */
    hoodOutM: 0.2,
    bb,
    rearAxle,
    frontAxle,
    seatUp,
    steerUp,
    headTop,
    headBottom,
    steererTop,
    barCentre,
    wheelbaseM: rearAxle.z - frontAxle.z,
  };
}

export const BIKE = bikeGeometry();

// ---------------------------------------------------------------------------------------------
// The rider

const THIGH_M = 0.44;
const SHIN_M = 0.44;
const UPPER_ARM_M = 0.31;
const FORE_ARM_M = 0.265;
/** The knee's angle with the leg at its longest, at the bottom of the stroke. */
const KNEE_AT_FULL_REACH = 148 * RAD;
/** The hip joint sits this far above the top of the saddle. */
const HIP_ABOVE_SADDLE_M = 0.085;
const TORSO_ANGLE = 40 * RAD;
/** Hip joint to shoulder joint, with the back rounded as it is on a bike. */
const TRUNK_M = 0.5;
/** Where the ankle is in the foot's own axes: above and behind the pedal axle under the ball of the foot. */
const ANKLE_IN_FOOT = new THREE.Vector3(0, 0.11, 0.125);
/** A limb is never drawn quite straight: it reads as locked, and the solution turns unstable there. */
const LONGEST_REACH = 0.985;

/** As far as a hand is allowed to be from its shoulder. */
const ARM_REACH_M = (UPPER_ARM_M + FORE_ARM_M) * LONGEST_REACH * 0.995;

/** The crank angle, in radians, at which the pedalling legs are modelled. Both feet together: see `REST`. */
const REST_CRANK = 100 * RAD;

/** Centre of the pedal axle of a leg whose own crank is at `legRad`: 0 straight up, growing as the rider pedals. */
function legAxle(legRad: number, side: -1 | 1, into: THREE.Vector3): THREE.Vector3 {
  return into.set(side * BIKE.pedalOutM, BIKE.bb.y + BIKE.crankM * Math.cos(legRad), -BIKE.crankM * Math.sin(legRad));
}

/** Centre of a pedal axle. The crank angle is that of the right crank; the left is half a turn on. */
export function pedalAxle(crankRad: number, side: -1 | 1, into = new THREE.Vector3()): THREE.Vector3 {
  return legAxle(side === 1 ? crankRad : crankRad + Math.PI, side, into);
}

/**
 * How far the toes point down, in radians, through a turn of the cranks: "ankling". The foot is
 * closest to level pushing down through the front of the stroke and most toe-down coming back up.
 * `legRad` is the angle of that leg's own crank.
 */
export function footPitch(legRad: number): number {
  return (18 + 10 * Math.cos(legRad - 250 * RAD)) * RAD;
}

/** The ankle of a foot on its pedal. */
export function ankleOnPedal(crankRad: number, side: -1 | 1, into = new THREE.Vector3()): THREE.Vector3 {
  const pitch = footPitch(side === 1 ? crankRad : crankRad + Math.PI);
  const [up, back] = [ANKLE_IN_FOOT.y, ANKLE_IN_FOOT.z];
  pedalAxle(crankRad, side, into);
  into.y += up * Math.cos(pitch) + back * Math.sin(pitch);
  into.z += back * Math.cos(pitch) - up * Math.sin(pitch);
  return into;
}

/**
 * The middle joint of a two-bone limb (knee or elbow) from its two ends. The joint bends towards
 * `pole`, never away from it. Returns false when the far end is out of reach, in which case the
 * limb points at it as straight as it is allowed to be.
 */
export function solveTwoBone(
  from: THREE.Vector3,
  to: THREE.Vector3,
  upperM: number,
  lowerM: number,
  pole: THREE.Vector3,
  into: THREE.Vector3,
): boolean {
  const chord = scratchChord.subVectors(to, from);
  const wanted = chord.length();
  const longest = (upperM + lowerM) * LONGEST_REACH;
  const reach = Math.min(Math.max(wanted, Math.abs(upperM - lowerM) + 1e-4), longest);
  chord.divideScalar(wanted || 1);
  // The joint lies on a circle around the line between the ends; the pole picks the point on it.
  const alongM = (upperM * upperM - lowerM * lowerM + reach * reach) / (2 * reach);
  const outM = Math.sqrt(Math.max(upperM * upperM - alongM * alongM, 0));
  const bend = scratchBend.copy(pole).addScaledVector(chord, -pole.dot(chord));
  if (bend.lengthSq() < 1e-10) bend.set(0, 0, -1).addScaledVector(chord, chord.z);
  bend.normalize();
  into.copy(from).addScaledVector(chord, alongM).addScaledVector(bend, outM);
  return wanted <= longest + 1e-9;
}
const scratchChord = new THREE.Vector3();
const scratchBend = new THREE.Vector3();

/** The saddle height (bottom bracket to the top of the saddle, along the seat tube) that fits the rider's legs. */
export function fitSaddleHeightM(): number {
  const wanted = Math.sqrt(THIGH_M * THIGH_M + SHIN_M * SHIN_M - 2 * THIGH_M * SHIN_M * Math.cos(KNEE_AT_FULL_REACH));
  const hip = new THREE.Vector3();
  const ankle = new THREE.Vector3();
  const longest = (heightM: number): number => {
    hip.copy(BIKE.bb).addScaledVector(BIKE.seatUp, heightM);
    hip.y += HIP_ABOVE_SADDLE_M;
    let most = 0;
    for (let step = 0; step < 360; step++) most = Math.max(most, hip.distanceTo(ankleOnPedal(step * RAD, 1, ankle).setX(0)));
    return most;
  };
  let [low, high] = [0.5, 1.0];
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    if (longest(mid) < wanted) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

function riderFit() {
  const saddleHeightM = fitSaddleHeightM();
  const saddle = BIKE.bb.clone().addScaledVector(BIKE.seatUp, saddleHeightM);
  const hip = saddle.clone().setY(saddle.y + HIP_ABOVE_SADDLE_M);
  /** Along the trunk from the hips towards the shoulders, and out of the rider's back. */
  const trunkAlong = new THREE.Vector3(0, Math.sin(TORSO_ANGLE), -Math.cos(TORSO_ANGLE));
  const trunkBack = new THREE.Vector3(0, Math.cos(TORSO_ANGLE), Math.sin(TORSO_ANGLE));
  // Reaching for the bars rolls the shoulders a little forward and down.
  const shoulder = hip.clone().addScaledVector(trunkAlong, TRUNK_M).add(at(0.012, -0.012));
  /** A point of the trunk: metres from the hips towards the shoulders, and metres out towards the back. */
  const trunk = (alongM: number, backM: number, rightM = 0): THREE.Vector3 =>
    hip.clone().addScaledVector(trunkAlong, alongM).addScaledVector(trunkBack, backM).setX(rightM);
  // The wrist rests just behind the brake hood, a little above the bar.
  const wrist = BIKE.barCentre.clone().add(at(0.024, 0.054));
  const neck = trunk(TRUNK_M + 0.012, 0.03);
  // The neck is craned up so the rider can see down the road.
  const head = neck.clone().add(at(0.15 * Math.cos(50 * RAD), 0.15 * Math.sin(50 * RAD)));
  return {
    thighM: THIGH_M,
    shinM: SHIN_M,
    upperArmM: UPPER_ARM_M,
    foreArmM: FORE_ARM_M,
    trunkM: TRUNK_M,
    ankleInFoot: ANKLE_IN_FOOT,
    saddleHeightM,
    /** Top of the saddle, at its middle. */
    saddle,
    /** Midway between the two hip joints. */
    hip,
    hipOutM: 0.088,
    /** Midway between the two shoulder joints. */
    shoulder,
    shoulderOutM: 0.175,
    wrist,
    wristOutM: BIKE.hoodOutM + 0.004,
    /** Where the neck leaves the trunk, and the middle of the skull. */
    neck,
    head,
    trunkAlong,
    trunkBack,
    trunk,
    /** The small of the back: the chest sways about this point. */
    waist: trunk(0.12, 0.02),
  };
}

export const RIDER = riderFit();

// ---------------------------------------------------------------------------------------------
// Solving a pose

/** Everything that changes from frame to frame, already smoothed: see `stepMotion`. */
export interface PoseInput {
  crankRad: number;
  /** The left crank's own angle. Only the rest pose sets it; otherwise it is half a turn on from the right. */
  leftCrankRad?: number;
  wheelRad: number;
  /** Positive to the right. */
  leanRad: number;
  /** The bars turned, positive to the right. */
  steerRad: number;
  /** The upper body tipping to the right, sitting more upright, and twisting to the right. */
  chestRollRad: number;
  chestPitchRad: number;
  chestYawRad: number;
  /** The hips dropping on the right. */
  hipRollRad: number;
  headYawRad: number;
  /** 0 riding, 1 stopped with the left foot on the road. */
  footDown: number;
}

export const REST_INPUT: PoseInput = {
  crankRad: REST_CRANK,
  // Both feet at the same point of the stroke, so the two legs are modelled as mirror images.
  leftCrankRad: REST_CRANK,
  wheelRad: 0,
  leanRad: 0,
  steerRad: 0,
  chestRollRad: 0,
  chestPitchRad: 0,
  chestYawRad: 0,
  hipRollRad: 0,
  headYawRad: 0,
  footDown: 0,
};

const jointNames = [
  "hipL", "hipR", "kneeL", "kneeR", "ankleL", "ankleR", "axleL", "axleR",
  "shoulderL", "shoulderR", "elbowL", "elbowR", "wristL", "wristR", "neck", "head",
] as const;
export type JointName = (typeof jointNames)[number];

export interface Solved {
  /** For each bone, the move from its own axes to the leaning bike's axes. */
  readonly bones: THREE.Matrix4[];
  /** The lean of bike and rider about the line the tyres touch the road on. */
  readonly lean: THREE.Matrix4;
  /** Joint centres, in the leaning bike's axes. */
  readonly joints: Record<JointName, THREE.Vector3>;
  /** False when a hand or foot could not reach where it should be. */
  reached: boolean;
}

export function createSolved(): Solved {
  return {
    bones: Array.from({ length: BONE_COUNT }, () => new THREE.Matrix4()),
    lean: new THREE.Matrix4(),
    joints: Object.fromEntries(jointNames.map((name) => [name, new THREE.Vector3()])) as Record<JointName, THREE.Vector3>,
    reached: true,
  };
}

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
/** Knees track straight ahead; elbows hang down, out and a little back. */
const KNEE_POLE = new THREE.Vector3(0, 0.15, -1).normalize();
export const ELBOW_POLE = [new THREE.Vector3(-0.5, -0.8, 0.3).normalize(), new THREE.Vector3(0.5, -0.8, 0.3).normalize()] as const;

/** How the bike and rider stand when stopped: leant onto the left foot, toes on the road. */
const STOP = {
  leanRad: -14 * RAD,
  footPitchRad: 38 * RAD,
  footYawRad: 14 * RAD,
  /** The cleat holds the sole just off the road. */
  soleM: 0.012,
  /** Where the foot comes down, from under the hip: out to the left, and ahead. */
  outM: 0.05,
  aheadM: 0.03,
};
export const STOP_LEAN_RAD = STOP.leanRad;

const q = new THREE.Quaternion();
const m = new THREE.Matrix4();
const v = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const one = new THREE.Vector3(1, 1, 1);
const euler = new THREE.Euler();

/** A turn about a point: into = move to the point, turn, move back. */
export function turnAbout(into: THREE.Matrix4, pivot: THREE.Vector3, turn: THREE.Quaternion): THREE.Matrix4 {
  into.makeRotationFromQuaternion(turn);
  v.copy(pivot).applyMatrix4(into);
  return into.setPosition(pivot.x - v.x, pivot.y - v.y, pivot.z - v.z);
}

/**
 * Axes for a limb bone: its own y runs from one joint to the next, its z faces `front`, and x is
 * what is left, so that the same shape can be used whichever way the limb points.
 */
export function limbAxes(into: THREE.Matrix4, from: THREE.Vector3, to: THREE.Vector3, front: THREE.Vector3): void {
  const y = v.subVectors(to, from).normalize();
  const z = v2.copy(front).addScaledVector(y, -front.dot(y)).normalize();
  const x = v3.crossVectors(y, z);
  into.makeBasis(x, y, z).setPosition(from);
}

/** The foot's axes on its pedal: at the pedal axle, toes pointing down by the ankling angle. */
function footOnPedal(into: THREE.Matrix4, axle: THREE.Vector3, pitchRad: number): void {
  into.makeRotationX(-pitchRad).setPosition(axle);
}

const sides = [-1, 1] as const;
const groundFoot = new THREE.Matrix4();
const pedalPosition = new THREE.Vector3();
const groundPosition = new THREE.Vector3();
const pedalTurn = new THREE.Quaternion();
const groundTurn = new THREE.Quaternion();
const frontOfLeg = new THREE.Vector3();

/** Works out where every bone is. Nothing is allocated, so it can run for every rider every frame. */
export function solvePose(input: PoseInput, into: Solved): Solved {
  const { bones, joints, lean } = into;
  into.reached = true;
  const bone = (index: number): THREE.Matrix4 => bones[index]!;

  // Leaning right tips the top of the bike towards +x, about the line where the tyres meet the road.
  lean.makeRotationZ(-input.leanRad);
  bone(BONE.frame).identity();

  // The bars and fork turn about the steerer; turning right swings the front of the wheel to +x.
  turnAbout(bone(BONE.steer), BIKE.headTop, q.setFromAxisAngle(BIKE.steerUp, -input.steerRad));

  // A wheel rolling forwards turns the same way round as the cranks.
  q.setFromAxisAngle(X_AXIS, -input.wheelRad);
  turnAbout(bone(BONE.rearWheel), BIKE.rearAxle, q);
  turnAbout(m, BIKE.frontAxle, q);
  bone(BONE.frontWheel).multiplyMatrices(bone(BONE.steer), m);
  turnAbout(bone(BONE.crank), BIKE.bb, q.setFromAxisAngle(X_AXIS, -input.crankRad));

  // The hips rock on the saddle; the chest sways, sits up and twists about the small of the back,
  // carried by the hips; the head is carried by the chest but stays nearly level, looking ahead.
  const pelvis = turnAbout(bone(BONE.pelvis), RIDER.saddle, q.setFromAxisAngle(Z_AXIS, -input.hipRollRad));
  const chest = bone(BONE.chest);
  joints.wristL.copy(RIDER.wrist).setX(-RIDER.wristOutM).applyMatrix4(bone(BONE.steer));
  joints.wristR.copy(RIDER.wrist).setX(RIDER.wristOutM).applyMatrix4(bone(BONE.steer));
  // The hands stay on the bars, so the arms limit how far the rider can sit up or sway away from
  // them: when an arm would be pulled straight, the chest comes back down by what is missing.
  let pitchRad = input.chestPitchRad;
  for (let pass = 0; pass < 3; pass++) {
    q.setFromEuler(euler.set(pitchRad, -input.chestYawRad, -input.chestRollRad, "YXZ"));
    chest.multiplyMatrices(pelvis, turnAbout(m, RIDER.waist, q));
    joints.shoulderL.copy(RIDER.shoulder).setX(-RIDER.shoulderOutM).applyMatrix4(chest);
    joints.shoulderR.copy(RIDER.shoulder).setX(RIDER.shoulderOutM).applyMatrix4(chest);
    const shortM = Math.max(joints.shoulderL.distanceTo(joints.wristL), joints.shoulderR.distanceTo(joints.wristR)) - ARM_REACH_M;
    if (shortM <= 0) break;
    // Sitting up by a radian moves the shoulders about this far from the bars.
    pitchRad -= shortM / 0.3 + 0.002;
  }
  joints.neck.copy(RIDER.neck).applyMatrix4(chest);
  const headRoll = (input.chestRollRad + input.hipRollRad) * 0.3;
  q.setFromEuler(euler.set(pitchRad * 0.25, -input.headYawRad - input.chestYawRad * 0.3, -headRoll, "YXZ"));
  // Turned about where the neck leaves the trunk, then moved to where the chest has carried that point.
  const head = turnAbout(bone(BONE.head), RIDER.neck, q);
  head.elements[12]! += joints.neck.x - RIDER.neck.x;
  head.elements[13]! += joints.neck.y - RIDER.neck.y;
  head.elements[14]! += joints.neck.z - RIDER.neck.z;
  joints.head.copy(RIDER.head).applyMatrix4(head);

  for (const side of sides) {
    const right = side === 1;
    const pick = <T,>(left: T, rightOne: T): T => (right ? rightOne : left);
    const legRad = right ? input.crankRad : (input.leftCrankRad ?? input.crankRad + Math.PI);
    const axle = legAxle(legRad, side, pick(joints.axleL, joints.axleR));
    const foot = bone(pick(BONE.footL, BONE.footR));
    footOnPedal(foot, axle, footPitch(legRad));
    bone(pick(BONE.pedalL, BONE.pedalR)).copy(foot);

    const hip = pick(joints.hipL, joints.hipR).copy(RIDER.hip).setX(side * RIDER.hipOutM).applyMatrix4(pelvis);
    if (!right && input.footDown > 0) placeFootOnRoad(foot, hip, lean, input);
    const ankle = pick(joints.ankleL, joints.ankleR).copy(ANKLE_IN_FOOT).applyMatrix4(foot);
    const knee = pick(joints.kneeL, joints.kneeR);
    if (!solveTwoBone(hip, ankle, THIGH_M, SHIN_M, KNEE_POLE, knee)) into.reached = false;
    // The front of the thigh and of the shin both face the way the knee points.
    frontOfLeg.subVectors(knee, hip).add(v.subVectors(knee, ankle));
    limbAxes(bone(pick(BONE.thighL, BONE.thighR)), hip, knee, frontOfLeg);
    limbAxes(bone(pick(BONE.shinL, BONE.shinR)), knee, ankle, frontOfLeg);

    const shoulder = pick(joints.shoulderL, joints.shoulderR);
    const wrist = pick(joints.wristL, joints.wristR);
    const elbow = pick(joints.elbowL, joints.elbowR);
    const pole = ELBOW_POLE[right ? 1 : 0];
    if (!solveTwoBone(shoulder, wrist, UPPER_ARM_M, FORE_ARM_M, pole, elbow)) into.reached = false;
    limbAxes(bone(pick(BONE.upperArmL, BONE.upperArmR)), shoulder, elbow, pole);
    limbAxes(bone(pick(BONE.foreArmL, BONE.foreArmR)), elbow, wrist, pole);
  }
  return into;
}

/**
 * Moves the left foot from its pedal to the road beside the bike, by `input.footDown`. The road is
 * level under the model whatever the bike's lean, so the foot's place is worked out there and
 * brought back into the leaning bike's axes.
 */
function placeFootOnRoad(foot: THREE.Matrix4, hip: THREE.Vector3, lean: THREE.Matrix4, input: PoseInput): void {
  const share = input.footDown * input.footDown * (3 - 2 * input.footDown);
  const hipOnRoad = v2.copy(hip).applyMatrix4(lean);
  groundFoot
    .makeRotationFromEuler(euler.set(-STOP.footPitchRad, STOP.footYawRad, 0, "YXZ"))
    .setPosition(hipOnRoad.x - STOP.outM, STOP.soleM, hipOnRoad.z - STOP.aheadM);
  // If the leg cannot reach that far, the foot comes in under the hip until it can.
  const ankle = v3.copy(ANKLE_IN_FOOT).applyMatrix4(groundFoot);
  const longest = (THIGH_M + SHIN_M) * LONGEST_REACH * 0.985;
  const dropM = hipOnRoad.y - ankle.y;
  const flatM = Math.hypot(ankle.x - hipOnRoad.x, ankle.z - hipOnRoad.z);
  const allowedM = Math.sqrt(Math.max(longest * longest - dropM * dropM, 0));
  if (flatM > allowedM) {
    const pull = 1 - allowedM / flatM;
    groundFoot.elements[12]! += (hipOnRoad.x - ankle.x) * pull;
    groundFoot.elements[14]! += (hipOnRoad.z - ankle.z) * pull;
  }
  m.copy(lean).invert().multiply(groundFoot).decompose(groundPosition, groundTurn, v);
  foot.decompose(pedalPosition, pedalTurn, v);
  pedalPosition.lerp(groundPosition, share);
  // The foot lifts clear of the pedal on its way down rather than sliding through the crank.
  pedalPosition.x -= Math.sin(Math.PI * share) * 0.06;
  foot.compose(pedalPosition, pedalTurn.slerp(groundTurn, share), one);
}

/** The pose the shapes are modelled in: both feet at the same point of the stroke, nothing swaying. */
export const REST = solvePose(REST_INPUT, createSolved());
const restInverse = REST.bones.map((bone) => bone.clone().invert());

/**
 * Writes what the shader needs: for each bone, the move from where its vertices were modelled to
 * where they are now, in the model's axes.
 */
export function writeBones(solved: Solved, into: Float32Array): void {
  for (let i = 0; i < BONE_COUNT; i++) {
    m.multiplyMatrices(solved.lean, solved.bones[i]!).multiply(restInverse[i]!).toArray(into, i * 16);
  }
}

// ---------------------------------------------------------------------------------------------
// Motion: from what the rider is doing to the pose

/** What the model remembers of a rider between frames. */
export interface Motion {
  lastTimeS: number | null;
  crankRad: number;
  wheelRad: number;
  /** 0 riding to 1 stopped with a foot down. */
  footDown: number;
  /** 0 coasting to 1 pedalling. */
  pedalling: number;
  /** How hard the rider is working, 0 to about 1, and how much of that is a grind up a hill. */
  effort: number;
  strain: number;
  /** How much more upright than usual the rider sits, in radians. */
  uprightRad: number;
  steerRad: number;
  /** Riders differ a little, so that a group does not move as one. */
  character: number;
}

export function createMotion(seed: number): Motion {
  const unit = Math.abs((Math.sin(seed * 12.9898 + 4.1) * 43758.5453) % 1);
  return {
    lastTimeS: null,
    crankRad: unit * TAU,
    wheelRad: 0,
    footDown: 0,
    pedalling: 1,
    effort: 0.4,
    strain: 0,
    uprightRad: 0,
    steerRad: 0,
    character: 0.8 + 0.4 * Math.abs((Math.sin(seed * 78.233 + 1.7) * 12543.853) % 1),
  };
}

const wrap = (angle: number): number => ((angle % TAU) + TAU) % TAU;
/** The angle nearest to `angle` that equals `target` up to whole turns of `period`. */
const nearest = (angle: number, target: number, period: number): number => target + Math.round((angle - target) / period) * period;
const towards = (from: number, to: number, perSecond: number, dtS: number): number => from + (to - from) * (1 - Math.exp(-perSecond * dtS));
const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);

/** Slower than this, a rider who has paused is taken to be standing still. */
const STANDING_MPS = 0.5;
/** Stopped, the right pedal rests near the bottom, where the standing leg can lean on it. */
const STOPPED_CRANK = 172 * RAD;
const isPedalling = (pose: Pick<RiderPose, "cadenceRpm" | "paused">): boolean => !pose.paused && (pose.cadenceRpm ?? 0) > 1;
const isStopped = (pose: Pick<RiderPose, "speedMps" | "paused">): boolean => pose.paused && pose.speedMps < STANDING_MPS;

/** The crank angle a moment later: turning with the cadence, or easing to level when coasting. */
export function advanceCrank(crankRad: number, pose: Pick<RiderPose, "cadenceRpm" | "speedMps" | "paused">, dtS: number): number {
  if (isStopped(pose)) return wrap(towards(crankRad, nearest(crankRad, STOPPED_CRANK, TAU), 5, dtS));
  if (isPedalling(pose)) return wrap(crankRad + ((pose.cadenceRpm ?? 0) * TAU * dtS) / 60);
  // Coasting: whichever foot is nearer the front ends up forward, cranks level.
  return wrap(towards(crankRad, nearest(crankRad, Math.PI / 2, Math.PI), 6, dtS));
}

/** The wheels' angle a moment later: they roll without slipping. */
export function advanceWheel(wheelRad: number, speedMps: number, dtS: number): number {
  return wrap(wheelRad + (speedMps * dtS) / BIKE.wheelRadiusM);
}

/** The bars' angle that takes a bike round a bend of the given curvature (radians per metre, positive right). */
export function steerFor(turn: number): number {
  return Math.min(Math.max(Math.atan(BIKE.wheelbaseM * turn), -0.45), 0.45);
}

const input: PoseInput = { ...REST_INPUT, leftCrankRad: undefined };

/**
 * Moves a rider's remembered motion on to `pose.timeS` and returns the pose to solve. The returned
 * object is reused between calls.
 */
export function stepMotion(motion: Motion, pose: RiderPose): PoseInput {
  const first = motion.lastTimeS === null;
  // A long gap (the rider was hidden, or the tab was in the background) is not played back.
  const dtS = first ? 0 : Math.min(Math.max(pose.timeS - (motion.lastTimeS ?? pose.timeS), 0), 0.25);
  motion.lastTimeS = pose.timeS;
  const stopped = isStopped(pose);
  const pedalling = isPedalling(pose);

  if (first && stopped) {
    // Already stopped when first seen: no need to watch them put a foot down.
    motion.footDown = 1;
    motion.crankRad = STOPPED_CRANK;
    motion.pedalling = 0;
  }
  motion.crankRad = advanceCrank(motion.crankRad, pose, dtS);
  motion.wheelRad = advanceWheel(motion.wheelRad, pose.speedMps, dtS);
  motion.footDown = clamp01(motion.footDown + (stopped ? dtS : -dtS) / 0.7);
  motion.pedalling = towards(motion.pedalling, pedalling ? 1 : 0, 4, dtS);

  // Without a power reading, guess from the hill: easy on the flat, hard on a climb.
  const powerW = pose.powerW ?? 150 + 25 * Math.max(pose.gradePct, 0);
  const climb = clamp01(pose.gradePct / 8);
  const grind = clamp01((90 - (pose.cadenceRpm ?? 90)) / 40);
  const effort = pedalling ? Math.min(powerW / 380, 1.2) : 0;
  motion.effort = towards(motion.effort, effort, 2, dtS);
  motion.strain = towards(motion.strain, effort * climb * grind, 2, dtS);
  // On a climb, and stopped, the rider sits up a little; coasting downhill they get lower.
  const tuck = !pedalling && pose.gradePct < -2 ? clamp01(-pose.gradePct / 8) : 0;
  const upright = (3 * climb - 3 * tuck) * (1 - motion.footDown) + 2 * motion.footDown;
  motion.uprightRad = towards(motion.uprightRad, upright * RAD, 1.5, dtS);

  const { crankRad, character, strain, footDown } = motion;
  const live = motion.pedalling * (1 - footDown);
  // The shoulders tip towards the leg that is pushing down; far more when grinding up a climb.
  const rock = live * character * (0.5 + 1.3 * motion.effort + 5 * strain) * RAD;
  const stand = footDown * footDown * (3 - 2 * footDown);

  // A slow, hard climb is never ridden in a perfectly straight line.
  const weave = live * strain * 2.5 * RAD * Math.sin(crankRad - 0.3);
  motion.steerRad = towards(motion.steerRad, steerFor(pose.turn), 8, dtS);

  input.crankRad = crankRad;
  input.wheelRad = motion.wheelRad;
  // Stopped, the bike leans onto the foot on the road; the rider stays a little more upright than the bike.
  input.leanRad = pose.leanRad * (1 - stand) + STOP.leanRad * stand - rock * 0.25 * strain * Math.sin(crankRad);
  input.steerRad = motion.steerRad + weave;
  input.chestRollRad = rock * Math.sin(crankRad + 0.25) + stand * 3 * RAD;
  input.chestYawRad = rock * 0.35 * Math.cos(crankRad + 0.25);
  // The trunk dips a touch with each push: twice a turn.
  input.chestPitchRad = motion.uprightRad - live * (0.25 + 1.1 * strain) * RAD * Math.cos(2 * crankRad);
  input.hipRollRad = live * character * (0.8 + 2.2 * strain) * RAD * Math.sin(crankRad - 0.4) - stand * 5 * RAD;
  // The rider looks into the bend.
  input.headYawRad = Math.min(Math.max(pose.turn * 10, -0.5), 0.5);
  input.footDown = footDown;
  return input;
}
