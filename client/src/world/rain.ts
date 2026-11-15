// Falling rain around the camera.
//
// A fixed number of drops fill a box that travels with the camera. Each drop falls and blows
// through the box and re-enters on the opposite side, so the rain is everywhere without anything
// being created or destroyed. A drop is drawn as a streak: the path it travels, as the rider sees
// it, in the time the eye takes to form a picture. Riding into rain therefore slants it towards
// the rider, and wind slants it sideways.

import * as THREE from "three";
import { LAMP_BEAM } from "./shaders";

/** Most drops ever drawn, in the heaviest rain. */
const DROPS = 10_000;
/** The box of rain around the camera, in metres. */
const BOX = new THREE.Vector3(26, 16, 26);
/** The eye smears what moves over about this long. */
const SMEAR_S = 1 / 28;
/** How fast drops fall: drizzle drifts down, big drops of heavy rain fall at nine metres a second. */
const FALL_MPS = { drizzle: 3.5, heavy: 9 };
/** A raindrop's width, in metres. */
const DROP_WIDTH_M = 0.0018;

const VERTEX = /* glsl */ `
${LAMP_BEAM}
uniform vec3 uSh[9];
uniform vec3 uRainBox;
uniform vec3 uRainShift;    // how far the rain has fallen and the camera has moved, wrapped into the box
uniform vec3 uRainStreak;   // the path a drop is seen to travel while the eye forms its picture
uniform vec2 uRainPixel;    // the size of one pixel in clip space
uniform vec2 uRainLook;     // x: pixels that a metre covers at one metre away, y: brightness

attribute vec2 aCorner;     // x: -1 or 1 across the streak, y: 0 at its head, 1 at its tail
varying vec3 vLight;
varying float vAcross;

void main() {
  // "position" is where in the box the drop started, 0 to 1 each way.
  vec3 local = mod(position * uRainBox + uRainShift, uRainBox) - 0.5 * uRainBox;
  vec3 head = cameraPosition + local;
  vec3 tail = head - uRainStreak;
  vec4 a = projectionMatrix * viewMatrix * vec4(head, 1.0);
  vec4 b = projectionMatrix * viewMatrix * vec4(tail, 1.0);
  vAcross = aCorner.x;
  if (a.w < 0.4 || b.w < 0.4) {
    // Behind the eye or in it: drop the streak.
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    vLight = vec3(0.0);
    return;
  }
  vec2 along = (b.xy / b.w - a.xy / a.w) / uRainPixel;
  vec2 across = normalize(vec2(-along.y, along.x) + 1e-5);
  vec4 at = mix(a, b, aCorner.y);
  // A drop is thinner than a pixel beyond arm's length. It is drawn a pixel wide and that much fainter.
  float width = ${DROP_WIDTH_M} * uRainLook.x / at.w;
  float drawn = max(width, 1.2);
  at.xy += across * uRainPixel * (drawn * 0.5 * aCorner.x * at.w);
  gl_Position = at;

  // Drops fade in near the eye, so none appears out of nothing in the rider's face, and fade out
  // towards the edge of the box, so the box has no edge.
  float fade = smoothstep(0.4, 1.6, at.w) * (1.0 - smoothstep(0.34, 0.5, length(local / uRainBox)));
  // A drop bends light towards the eye from all round: it shows as a line of the sky's average
  // brightness, and it flares when the rider's lamp catches it.
  vec3 light = uSh[0] * (0.282095 * 1.5);
  if (uHeadPos.w > 0.0) light += lampBeam(mix(head, tail, aCorner.y) - uHeadPos.xyz) * 0.022;
  vLight = light * (min(width / drawn, 1.0) * fade * uRainLook.y);
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vLight;
varying float vAcross;

void main() {
  gl_FragColor = vec4(vLight * (1.0 - abs(vAcross)), 1.0);
}
`;

export interface Rain {
  readonly mesh: THREE.Mesh;
  /**
   * @param amount 0 dry to 1 a downpour
   * @param wind metres a second the air moves, x east and z south
   * @param rider metres a second the camera moves through the world
   * @param heightPx height of the picture in device pixels
   */
  update(camera: THREE.PerspectiveCamera, dtS: number, amount: number, wind: THREE.Vector2, rider: THREE.Vector3, widthPx: number, heightPx: number): void;
  dispose(): void;
}

/** @param shared the world's shared uniforms: the lamp and the sky's light are read from them */
export function createRain(shared: Record<string, THREE.IUniform>): Rain {
  // Four corners per drop. Always the same drops: the pattern must not change between frames.
  let seed = 7_919;
  const random = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const position = new Float32Array(DROPS * 4 * 3);
  const corner = new Float32Array(DROPS * 4 * 2);
  const index = new Uint32Array(DROPS * 6);
  for (let i = 0; i < DROPS; i++) {
    const [x, y, z] = [random(), random(), random()];
    for (let c = 0; c < 4; c++) {
      position.set([x, y, z], (i * 4 + c) * 3);
      corner.set([c % 2 === 0 ? -1 : 1, c < 2 ? 0 : 1], (i * 4 + c) * 2);
    }
    index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("aCorner", new THREE.BufferAttribute(corner, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));

  const uniforms = {
    uSh: shared.uSh,
    uHeadPos: shared.uHeadPos,
    uHeadDir: shared.uHeadDir,
    uHeadColour: shared.uHeadColour,
    uRainBox: { value: BOX },
    uRainShift: { value: new THREE.Vector3() },
    uRainStreak: { value: new THREE.Vector3(0, -0.3, 0) },
    uRainPixel: { value: new THREE.Vector2(0.001, 0.001) },
    uRainLook: { value: new THREE.Vector2(1000, 1) },
  } as Record<string, THREE.IUniform>;
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10; // after everything solid
  mesh.visible = false;

  /** How far the rain has fallen and blown, wrapped into the box. Kept in doubles: it grows without end. */
  const fallen = new THREE.Vector3();
  const wrap = (value: number, size: number): number => ((value % size) + size) % size;
  const velocity = new THREE.Vector3();

  return {
    mesh,
    update(camera, dtS, amount, wind, rider, widthPx, heightPx) {
      mesh.visible = amount > 0.01;
      if (!mesh.visible) return;
      const fall = FALL_MPS.drizzle + (FALL_MPS.heavy - FALL_MPS.drizzle) * amount;
      // Light drops are carried along by the wind; heavy ones a little less.
      velocity.set(wind.x * 0.8, -fall, wind.y * 0.8);
      fallen.addScaledVector(velocity, dtS);
      fallen.set(wrap(fallen.x, BOX.x), wrap(fallen.y, BOX.y), wrap(fallen.z, BOX.z));
      // The box follows the camera, the drops do not: taking the camera's position off again
      // (wrapped, so the numbers stay small) leaves each drop where it was in the world.
      uniforms.uRainShift!.value.set(
        wrap(fallen.x - camera.position.x, BOX.x),
        wrap(fallen.y - camera.position.y, BOX.y),
        wrap(fallen.z - camera.position.z, BOX.z),
      );
      uniforms.uRainStreak!.value.copy(velocity).sub(rider).multiplyScalar(SMEAR_S);
      uniforms.uRainPixel!.value.set(2 / widthPx, 2 / heightPx);
      uniforms.uRainLook!.value.set((heightPx / 2) * (camera.projectionMatrix.elements[5] ?? 1), 0.55);
      geometry.setDrawRange(0, Math.round(DROPS * (0.12 + 0.88 * amount)) * 6);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
