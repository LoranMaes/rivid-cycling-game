// Another rider on the road: a road bike and the person on it, drawn in two calls.
//
// Nothing here is loaded from a file. The shapes are made in riderModelGeometry.ts, the skeleton
// and the pedalling in riderModelPose.ts, and the materials in riderModelShaders.ts. All riders
// share the same two meshes (near and far); what differs between them is where their bones are and
// the colours of their kit, both of which are uniforms.
//
//   const rider = createRiderModel(light, { jersey: "#d6332a" });
//   scene.add(rider.object);
//   placeRider(rider.object, positionOnRoad, roadTangent);
//   rider.update({ timeS, speedMps, cadenceRpm, powerW, gradePct, leanRad, turn, paused });

import * as THREE from "three";
import type { ModelLight } from "./modelLight";
import { buildOverlayGeometry, buildRiderGeometry } from "./riderModelGeometry";
import { BIKE, BONE, BONE_COUNT, RIDER, type RiderPose, createMotion, createSolved, solvePose, stepMotion, writeBones } from "./riderModelPose";
import { OVERLAY_FRAGMENT, OVERLAY_VERTEX, RIDER_FRAGMENT, RIDER_VERTEX, SHADOW_LIMBS } from "./riderModelShaders";

export type { RiderPose } from "./riderModelPose";
export { RIDER_TRIANGLE_BUDGET } from "./riderModelGeometry";

/** The colours of a rider's kit and bike, as CSS colours. Only the jersey is needed. */
export interface RiderLook {
  jersey: string;
  shorts?: string;
  helmet?: string;
  frame?: string;
  skin?: string;
}

export interface RiderModel {
  /** Origin on the road under the bottom bracket, -z ahead, +y up, metres, real size. */
  readonly object: THREE.Object3D;
  update(state: RiderPose): void;
  /** Replaces the kit colours without rebuilding geometry. */
  setLook(look: RiderLook): void;
  dispose(): void;
}

/** Beyond this distance from the camera the simpler shape is drawn. */
export const RIDER_LOW_DETAIL_M = 60;
/** Beyond this a rider is a pixel or two: hide it (`object.visible = false`) and stop updating it. */
export const RIDER_HIDE_M = 400;
/** Draw calls for one rider in view: the solid parts, then the shadow, spokes and lamp glow together. */
export const RIDER_DRAW_CALLS = 2;
/** Where to hang a name over a rider: metres above `object`'s origin, clear of the helmet. */
export const RIDER_TAG_HEIGHT_M = 1.95;

const DEFAULT_LOOK = { shorts: "#14161a", helmet: "#eeeeea", frame: "#1b1f25", skin: "#c48a68" } as const;

/**
 * Stands a rider on the road: at `position`, heading along `tangent` (which may slope with the
 * road), upright against `up`. Lean is not set here: it is part of the pose given to `update`.
 */
export function placeRider(
  object: THREE.Object3D,
  position: { x: number; y: number; z: number },
  tangent: { x: number; y: number; z: number },
  up: { x: number; y: number; z: number } = { x: 0, y: 1, z: 0 },
): void {
  const ahead = scratchA.set(tangent.x, tangent.y, tangent.z).normalize();
  const right = scratchB.crossVectors(ahead, scratchC.set(up.x, up.y, up.z)).normalize();
  const above = scratchC.crossVectors(right, ahead);
  object.quaternion.setFromRotationMatrix(scratchMatrix.makeBasis(right, above, ahead.negate()));
  object.position.set(position.x, position.y, position.z);
}
const scratchA = new THREE.Vector3();
const scratchB = new THREE.Vector3();
const scratchC = new THREE.Vector3();
const scratchMatrix = new THREE.Matrix4();

// The meshes are the same for every rider, so they are built once and kept while any rider exists.
let shared: { full: THREE.BufferGeometry; low: THREE.BufferGeometry; overlay: THREE.BufferGeometry } | null = null;
let riders = 0;

function shapes(): NonNullable<typeof shared> {
  shared ??= { full: buildRiderGeometry("full"), low: buildRiderGeometry("low"), overlay: buildOverlayGeometry() };
  return shared;
}

/** The parts of the bike that cast a shadow, as tubes between two points with a radius, in the bike's axes. */
const seatTubeTop = BIKE.bb.clone().addScaledVector(BIKE.seatUp, 0.47);
const FRAME_LIMBS: [THREE.Vector3, THREE.Vector3, number][] = [
  [seatTubeTop, BIKE.headTop.clone().addScaledVector(BIKE.steerUp, -0.036), 0.018],
  [BIKE.bb, BIKE.headBottom, 0.026],
  [BIKE.bb, RIDER.saddle.clone().addScaledVector(BIKE.seatUp, -0.03), 0.019],
  [seatTubeTop, BIKE.rearAxle, 0.012],
  [RIDER.saddle.clone().add(new THREE.Vector3(0, -0.012, 0.09)), RIDER.saddle.clone().add(new THREE.Vector3(0, -0.012, -0.1)), 0.03],
];
/** The same for the parts that turn with the bars. */
const STEER_LIMBS: [THREE.Vector3, THREE.Vector3, number][] = [
  [BIKE.steererTop, BIKE.frontAxle, 0.02],
  [BIKE.barCentre.clone().setX(-BIKE.hoodOutM), BIKE.barCentre.clone().setX(BIKE.hoodOutM), 0.016],
];
/** The front of a shoe, in the foot's own axes. */
const TOE_IN_FOOT = new THREE.Vector3(0, 0.03, -0.07);
if (FRAME_LIMBS.length + STEER_LIMBS.length + 6 !== SHADOW_LIMBS.low) throw new Error("the shadow's stand-ins do not fill their slots");

let created = 0;

export function createRiderModel(light: ModelLight, look: RiderLook = { jersey: "#d8362c" }): RiderModel {
  const { full, low, overlay } = shapes();
  riders++;

  const bones = new Float32Array(BONE_COUNT * 16);
  const limbFrom = Array.from({ length: SHADOW_LIMBS.all }, () => new THREE.Vector4());
  const limbTo = Array.from({ length: SHADOW_LIMBS.all }, () => new THREE.Vector4());
  const wheels = Array.from({ length: 4 }, () => new THREE.Vector3());
  const box = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
  const colour = () => ({ value: new THREE.Color() });
  const kit = { uJersey: colour(), uAccent: colour(), uShorts: colour(), uHelmet: colour(), uFrame: colour(), uSkin: colour() };
  const common = { ...light, uBones: { value: bones }, uSunlit: { value: 1 } };

  const bodyMaterial = new THREE.ShaderMaterial({
    uniforms: { ...common, ...kit },
    vertexShader: RIDER_VERTEX,
    fragmentShader: RIDER_FRAGMENT,
  });
  const overlayMaterial = new THREE.ShaderMaterial({
    uniforms: { ...common, uLimbFrom: { value: limbFrom }, uLimbTo: { value: limbTo }, uWheel: { value: wheels }, uBox: { value: box }, uSpin: { value: 0 } },
    vertexShader: OVERLAY_VERTEX,
    fragmentShader: OVERLAY_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    // Colour is already multiplied by its cover: a shadow covers without adding, a glow adds without covering.
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    // Wins against the road it lies on.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  // A pass that swaps in its own material for everything (the world's shadow pass does) knows
  // nothing of bones or cards, and would draw the rest pose and five loose squares. Other riders
  // are left out of such passes: they draw nothing unless it is with their own material.
  const ownMaterialOnly = (mesh: THREE.Mesh, material: THREE.Material): void => {
    mesh.onBeforeRender = (_renderer, _scene, _camera, geometry, using) => {
      if (using !== material) geometry.setDrawRange(0, 0);
    };
    mesh.onAfterRender = (_renderer, _scene, _camera, geometry) => {
      geometry.setDrawRange(0, Infinity);
    };
  };
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh => {
    const made = new THREE.Mesh(geometry, material);
    made.matrixAutoUpdate = false;
    ownMaterialOnly(made, material);
    return made;
  };

  // three.js picks the level by the distance to the camera each time the scene is drawn.
  const levels = new THREE.LOD();
  levels.addLevel(mesh(full, bodyMaterial), 0);
  // A little slack, so a rider hovering at the switching distance does not flicker between shapes.
  levels.addLevel(mesh(low, bodyMaterial), RIDER_LOW_DETAIL_M, 0.08);
  levels.matrixAutoUpdate = false;
  const cards = mesh(overlay, overlayMaterial);
  // After the road's own see-through things, before anything nearer.
  cards.renderOrder = 1;
  const object = new THREE.Group();
  object.name = "rider";
  object.add(levels, cards);

  const motion = createMotion(created++);
  const solved = createSolved();
  const point = new THREE.Vector3();
  // Two more points to work with, besides the one `setLimb` uses itself.
  const first = new THREE.Vector3();
  const second = new THREE.Vector3();
  const setLimb = (slot: number, from: THREE.Vector3, to: THREE.Vector3, radius: number, bone: THREE.Matrix4 | null): void => {
    point.copy(from);
    if (bone) point.applyMatrix4(bone);
    point.applyMatrix4(solved.lean);
    limbFrom[slot]!.set(point.x, point.y, point.z, radius);
    point.copy(to);
    if (bone) point.applyMatrix4(bone);
    point.applyMatrix4(solved.lean);
    limbTo[slot]!.set(point.x, point.y, point.z, 0);
  };
  /** Grows a box (its low corner, then its high one) to hold a ball. */
  const hold = (low: THREE.Vector3, high: THREE.Vector3, x: number, y: number, z: number, radius: number): void => {
    low.set(Math.min(low.x, x - radius), Math.min(low.y, y - radius), Math.min(low.z, z - radius));
    high.set(Math.max(high.x, x + radius), Math.max(high.y, y + radius), Math.max(high.z, z + radius));
  };
  /** A box around the limbs in slots `first` up to `last`. */
  const boxAround = (low: THREE.Vector3, high: THREE.Vector3, first: number, last: number): void => {
    low.setScalar(Infinity);
    high.setScalar(-Infinity);
    for (let i = first; i < last; i++) {
      const [from, to] = [limbFrom[i]!, limbTo[i]!];
      hold(low, high, from.x, from.y, from.z, from.w);
      hold(low, high, to.x, to.y, to.z, from.w);
    }
  };

  /**
   * The shadow on the road is cast by simple stand-ins for the bike and the body, where they are
   * now, in the model's axes: those of the bike and legs first, then those of the upper body.
   */
  const placeShadow = (): void => {
    const { joints, bones: local, lean } = solved;
    const steer = local[BONE.steer]!;
    let slot = 0;
    for (const [from, to, radius] of FRAME_LIMBS) setLimb(slot++, from, to, radius, null);
    for (const [from, to, radius] of STEER_LIMBS) setLimb(slot++, from, to, radius, steer);
    setLimb(slot++, joints.hipL, joints.kneeL, 0.068, null);
    setLimb(slot++, joints.kneeL, joints.ankleL, 0.044, null);
    setLimb(slot++, joints.ankleL, first.copy(TOE_IN_FOOT).applyMatrix4(local[BONE.footL]!), 0.036, null);
    setLimb(slot++, joints.hipR, joints.kneeR, 0.068, null);
    setLimb(slot++, joints.kneeR, joints.ankleR, 0.044, null);
    setLimb(slot++, joints.ankleR, first.copy(TOE_IN_FOOT).applyMatrix4(local[BONE.footR]!), 0.036, null);

    setLimb(slot++, first.lerpVectors(joints.hipL, joints.hipR, 0.5), second.lerpVectors(joints.shoulderL, joints.shoulderR, 0.5), 0.125, null);
    setLimb(slot++, joints.head, joints.head, 0.118, null);
    setLimb(slot++, joints.shoulderL, joints.elbowL, 0.043, null);
    setLimb(slot++, joints.elbowL, joints.wristL, 0.034, null);
    setLimb(slot++, joints.shoulderR, joints.elbowR, 0.043, null);
    setLimb(slot++, joints.elbowR, joints.wristR, 0.034, null);

    wheels[0]!.copy(BIKE.rearAxle).applyMatrix4(lean);
    wheels[1]!.set(1, 0, 0).transformDirection(lean);
    wheels[2]!.copy(BIKE.frontAxle).applyMatrix4(steer).applyMatrix4(lean);
    wheels[3]!.set(1, 0, 0).transformDirection(steer).transformDirection(lean);

    // The shadow is only looked for where the sun's light passes through the boxes around them.
    boxAround(box[0], box[1], 0, SHADOW_LIMBS.low);
    boxAround(box[2], box[3], SHADOW_LIMBS.low, SHADOW_LIMBS.all);
    hold(box[0], box[1], wheels[0]!.x, wheels[0]!.y, wheels[0]!.z, BIKE.wheelRadiusM);
    hold(box[0], box[1], wheels[2]!.x, wheels[2]!.y, wheels[2]!.z, BIKE.wheelRadiusM);
    box[0].y = 0;
  };
  const setLook = (next: RiderLook): void => {
    const jersey = kit.uJersey.value.setStyle(next.jersey);
    kit.uShorts.value.setStyle(next.shorts ?? DEFAULT_LOOK.shorts);
    kit.uHelmet.value.setStyle(next.helmet ?? DEFAULT_LOOK.helmet);
    kit.uFrame.value.setStyle(next.frame ?? DEFAULT_LOOK.frame);
    kit.uSkin.value.setStyle(next.skin ?? DEFAULT_LOOK.skin);
    // The second colour of the jersey is chosen to stand out from the first: near white on a
    // dark or strong colour, near black on a pale one.
    const brightness = 0.2126 * jersey.r + 0.7152 * jersey.g + 0.0722 * jersey.b;
    if (brightness > 0.4) kit.uAccent.value.copy(jersey).multiplyScalar(0.12);
    else kit.uAccent.value.setRGB(0.72, 0.72, 0.7);
  };
  setLook(look);

  return {
    object,
    update(state) {
      solvePose(stepMotion(motion, state), solved);
      writeBones(solved, bones);
      placeShadow();
      common.uSunlit.value = Math.min(Math.max(state.sunlit ?? 1, 0), 1);
      overlayMaterial.uniforms.uSpin!.value = state.speedMps / BIKE.wheelRadiusM;
    },
    setLook,
    dispose() {
      object.removeFromParent();
      bodyMaterial.dispose();
      overlayMaterial.dispose();
      if (--riders === 0 && shared) {
        shared.full.dispose();
        shared.low.dispose();
        shared.overlay.dispose();
        shared = null;
      }
    },
  };
}
