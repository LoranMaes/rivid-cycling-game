// The rider's own view of their bike: handlebars, hands and forearms, the computer, the front
// wheel. Real shapes at real size in the space of the rider's eye, so the same thing serves a
// flat screen now and a headset later.
//
// The pieces: cockpitGeometry.ts makes the shapes, cockpitShader.ts paints and lights them with
// the world's sun and sky, cockpitMotion.ts says how they move, cockpitScreen.ts draws the
// computer's display. This file puts them in a scene.

import * as THREE from "three";
import type { ModelLight } from "./modelLight";
import { type Arms, buildCockpitParts, type CockpitColours, type PartArrays } from "./cockpitGeometry";
import { type CockpitState, restMotion, stepMotion } from "./cockpitMotion";
import { createComputerScreen } from "./cockpitScreen";
import { BLOCKERS, COCKPIT_FRAGMENT, COCKPIT_VERTEX } from "./cockpitShader";

export type { CockpitState } from "./cockpitMotion";
export type { CockpitColours } from "./cockpitGeometry";

export interface CockpitOptions {
  /** Long sleeves and full gloves, bare forearms and short-fingered gloves, or the bike alone. */
  arms?: Arms;
  /** Paint for the frame, jersey, gloves and tape, as 0xRRGGBB. Anything left out keeps Rivid's own. */
  colours?: Partial<CockpitColours>;
}

export interface Cockpit {
  /** In the eye's own space: origin at the rider's eye, -z ahead, +y up, metres. The integrator adds it under the camera. */
  readonly object: THREE.Object3D;
  /** The camera this was composed for; the integrator applies it when the cockpit is shown. */
  readonly view: { fovDeg: number; pitchDownDeg: number };
  update(state: CockpitState): void;
  dispose(): void;
}

/**
 * The camera the cockpit is composed for.
 *
 * Looking level up the road a rider sees none of their bars. Wider than the ride's own 58 degrees
 * and tipped down a little, the bars and hands fill the bottom third of a 16:10 picture while
 * the horizon stays above the middle and the road still takes most of it. Any wider or steeper
 * and it starts to look like an action camera, with the horizon near the top and the edges stretched.
 */
export const COCKPIT_VIEW = { fovDeg: 66, pitchDownDeg: 9 } as const;

/** Where the rider's chest and head are, from the eye: they keep the sun off the bars when it is behind. */
const TORSO = { left: [-0.17, -0.42, 0.2], right: [0.17, -0.42, 0.2], radius: 0.21 } as const;
const HEAD = { centre: [0, 0.03, 0.08], radius: 0.12 } as const;

/** One geometry from several parts, so the whole cockpit is a single draw. */
function geometryOf(parts: PartArrays[]): THREE.BufferGeometry {
  const joined = (pick: (part: PartArrays) => Float32Array): Float32Array => {
    const out = new Float32Array(parts.reduce((total, part) => total + pick(part).length, 0));
    let at = 0;
    for (const part of parts) {
      out.set(pick(part), at);
      at += pick(part).length;
    }
    return out;
  };
  const indices = new Uint32Array(parts.reduce((total, part) => total + part.indices.length, 0));
  let at = 0;
  let corners = 0;
  for (const part of parts) {
    for (let i = 0; i < part.indices.length; i++) indices[at + i] = (part.indices[i] ?? 0) + corners;
    at += part.indices.length;
    corners += part.positions.length / 3;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(joined((part) => part.positions), 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(joined((part) => part.normals), 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(joined((part) => part.uvs), 2));
  geometry.setAttribute("aPaint", new THREE.BufferAttribute(joined((part) => part.paint), 4));
  geometry.setAttribute("aPaint2", new THREE.BufferAttribute(joined((part) => part.paint2), 4));
  geometry.setAttribute("aMisc", new THREE.BufferAttribute(joined((part) => part.misc), 4));
  geometry.setAttribute("aMisc2", new THREE.BufferAttribute(joined((part) => part.misc2), 2));
  geometry.setAttribute("aFollow", new THREE.BufferAttribute(joined((part) => part.follow), 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}

export function createCockpit(light: ModelLight, options: CockpitOptions = {}): Cockpit {
  const parts = buildCockpitParts(options.arms ?? "sleeves", options.colours);

  const screen = createComputerScreen();
  const picture = screen.canvas ? new THREE.CanvasTexture(screen.canvas) : new THREE.Texture();
  picture.colorSpace = THREE.SRGBColorSpace;
  // The screen is seen at a slant; this keeps its numbers sharp.
  picture.anisotropy = 8;

  // The rider's body, for the sun's shadow on the bike: torso, head, then the arms.
  const blockA = Array.from({ length: BLOCKERS }, () => new THREE.Vector4(0, 0, 0, 0));
  const blockB = Array.from({ length: BLOCKERS }, () => new THREE.Vector4(0, 0, 0, 0));
  blockA[0]?.set(...TORSO.left, TORSO.radius);
  blockB[0]?.set(...TORSO.right, 0);
  blockA[1]?.set(...HEAD.centre, HEAD.radius);
  blockB[1]?.set(...HEAD.centre, 0);
  // The thumbs are too slight to matter; hand, fingers and forearm of each side are kept.
  parts.armBlockers
    .filter((blocker) => blocker.radius > 0.02)
    .slice(0, BLOCKERS - 2)
    .forEach((blocker, i) => {
      blockA[i + 2]?.set(...blocker.a, blocker.radius);
      blockB[i + 2]?.set(...blocker.b, 0);
    });

  const uniforms = {
    // The world's own light, shared rather than copied, so the cockpit follows the time of day.
    uSunDir: light.uSunDir,
    uSunLight: light.uSunLight,
    uSh: light.uSh,
    uRig: { value: new THREE.Matrix4() },
    uSteer: { value: new THREE.Matrix4() },
    uWheel: { value: new THREE.Matrix4() },
    uScreen: { value: picture },
    uBlur: { value: 0 },
    uBlockA: { value: blockA },
    uBlockB: { value: blockB },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: COCKPIT_VERTEX, fragmentShader: COCKPIT_FRAGMENT });
  const mesh = new THREE.Mesh(geometryOf([parts.body, parts.wheel]), material);
  // Its points are moved in the shader, so its box on the processor is not where it is drawn.
  mesh.frustumCulled = false;

  // The bike leans with the rider's body, which turns about the eye; everything hangs from that.
  const leaning = new THREE.Group();
  leaning.add(mesh);
  // The shapes are laid out around an eye that looks level. The camera looks down by the view's
  // pitch, so the bike is tipped back up by as much and stays upright on the road.
  const level = new THREE.Group();
  level.rotation.x = THREE.MathUtils.degToRad(COCKPIT_VIEW.pitchDownDeg);
  level.add(leaning);
  const object = new THREE.Group();
  object.name = "cockpit";
  object.add(level);

  const steerPoint = new THREE.Vector3(...parts.steerPoint);
  const steerAxis = new THREE.Vector3(...parts.steerAxis).normalize();
  const ground = new THREE.Vector3(...parts.ground);
  const axle = new THREE.Matrix4().makeTranslation(...parts.axle);
  const back = new THREE.Matrix4();
  const turn = new THREE.Matrix4();
  const shift = new THREE.Matrix4();
  /** A turn about an axis that passes through a point, written into `into`. */
  const about = (into: THREE.Matrix4, point: THREE.Vector3, axis: THREE.Vector3, angle: number): THREE.Matrix4 =>
    into
      .makeTranslation(point.x, point.y, point.z)
      .multiply(turn.makeRotationAxis(axis, angle))
      .multiply(back.makeTranslation(-point.x, -point.y, -point.z));
  const TOWARDS_RIDER = new THREE.Vector3(0, 0, 1);
  const ACROSS = new THREE.Vector3(1, 0, 0);

  let motion = restMotion();
  const pose = (): void => {
    // To the right is a turn the other way about an axis that points up, and likewise for the lean.
    const steer = about(uniforms.uSteer.value, steerPoint, steerAxis, -motion.steerRad);
    const rig = about(uniforms.uRig.value, ground, TOWARDS_RIDER, -motion.rockRad);
    // Out of the saddle the rider is higher and further forward, so the bars sit lower and nearer.
    rig.premultiply(shift.makeTranslation(0, motion.bobM + motion.buzzM - 0.022 * motion.standing, 0.03 * motion.standing));
    uniforms.uWheel.value.copy(steer).multiply(axle).multiply(turn.makeRotationAxis(ACROSS, -motion.wheelRad));
    leaning.rotation.z = -motion.leanRad;
  };
  pose();

  let rollingMps = 0;
  return {
    object,
    view: COCKPIT_VIEW,
    update(state) {
      motion = stepMotion(motion, state);
      pose();
      if (!state.paused) rollingMps = Number.isFinite(state.speedMps) ? Math.max(state.speedMps, 0) : 0;
      uniforms.uBlur.value = THREE.MathUtils.smoothstep(rollingMps, 1.5, 8);
      if (screen.update(state)) picture.needsUpdate = true;
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
      picture.dispose();
      object.removeFromParent();
    },
  };
}
