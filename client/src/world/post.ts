// What happens to the picture after the world is drawn: glare, the eye getting used to the light,
// film-style tone mapping, and grain. This is where most of the "photograph" in the image comes from.
//
// The world is drawn in linear light into a floating-point target with multisampling. Then:
//   1. bloom: the picture is blurred over six ever-smaller copies and a little of that wide blur
//      is mixed back over everything, as a lens does. There is no threshold.
//   2. adaptation: the scene's average brightness is followed over a second or two, and the
//      exposure moves against it, so riding towards the sun and away from it both read well.
//      At night the eye opens much further, but not all the way: a night must look like one.
//   3. grade: exposure, vignette, tone mapping, a gentle contrast curve, conversion to the
//      display, then grain and dither.

import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

const BLOOM_LEVELS = 6;

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const DOWN = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;       // one texel of the source
uniform float uFirst;      // 1 on the first step, which also tames single very bright pixels
varying vec2 vUv;

vec3 tap(float x, float y) { return min(texture2D(tSource, vUv + vec2(x, y) * uTexel).rgb, vec3(64.0)); }
float calm(vec3 c) { return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)) * 0.08); }

void main() {
  vec3 a = tap(-2.0, 2.0), b = tap(0.0, 2.0), c = tap(2.0, 2.0);
  vec3 d = tap(-2.0, 0.0), e = tap(0.0, 0.0), f = tap(2.0, 0.0);
  vec3 g = tap(-2.0, -2.0), h = tap(0.0, -2.0), i = tap(2.0, -2.0);
  vec3 j = tap(-1.0, 1.0), k = tap(1.0, 1.0), l = tap(-1.0, -1.0), m = tap(1.0, -1.0);
  vec3 colour;
  if (uFirst > 0.5) {
    // Weighted so one blazing pixel (the sun, a glint) cannot flicker the whole blur.
    vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25;
    vec3 g3 = (e + f + h + i) * 0.25, g4 = (j + k + l + m) * 0.25;
    float w0 = calm(g0) * 0.125, w1 = calm(g1) * 0.125, w2 = calm(g2) * 0.125, w3 = calm(g3) * 0.125, w4 = calm(g4) * 0.5;
    colour = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
  } else {
    colour = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  gl_FragColor = vec4(max(colour, vec3(0.0)), 1.0);
}
`;

const UP = /* glsl */ `
uniform sampler2D tSmaller;   // the blur built so far, one size down
uniform sampler2D tSame;      // this size's own copy
uniform vec2 uTexel;          // one texel of the smaller one
uniform float uSpread;        // how much of the wider blur to keep at each step
varying vec2 vUv;

vec3 tap(float x, float y) { return texture2D(tSmaller, vUv + vec2(x, y) * uTexel).rgb; }

void main() {
  vec3 wide = (tap(-1.0, 1.0) + tap(1.0, 1.0) + tap(-1.0, -1.0) + tap(1.0, -1.0)
            + 2.0 * (tap(0.0, 1.0) + tap(0.0, -1.0) + tap(-1.0, 0.0) + tap(1.0, 0.0))
            + 4.0 * tap(0.0, 0.0)) / 16.0;
  gl_FragColor = vec4(mix(texture2D(tSame, vUv).rgb, wide, uSpread), 1.0);
}
`;

const ADAPT = /* glsl */ `
uniform sampler2D tSmall;     // the smallest bloom copy: the scene in a few dozen pixels
uniform sampler2D tPrevious;  // the brightness the eye had settled on
uniform float uBlend;         // how far to move towards what is seen now
varying vec2 vUv;

void main() {
  // The geometric mean of the picture, weighted towards the middle, where the rider looks.
  float sum = 0.0;
  float weights = 0.0;
  for (int y = 0; y < 5; y++) {
    for (int x = 0; x < 7; x++) {
      vec2 uv = (vec2(float(x), float(y)) + 0.5) / vec2(7.0, 5.0);
      float weight = 1.0 - 0.7 * smoothstep(0.1, 0.7, length(uv - 0.5));
      float l = dot(texture2D(tSmall, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
      sum += log(max(l, 1e-7)) * weight;
      weights += weight;
    }
  }
  float seen = exp(sum / weights);
  gl_FragColor = vec4(mix(texture2D(tPrevious, vec2(0.5)).r, seen, uBlend));
}
`;

const GRADE = /* glsl */ `
// three.js already gives every shader its colour-space functions; the tone mapping ones are added here.
#include <tonemapping_pars_fragment>

uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tAdapt;
uniform float uExposure, uKey, uMinExposure, uMaxExposure;
uniform float uBloom, uVignette, uGrain, uAgx, uAspect, uTime;
uniform vec2 uSunUv;      // where the sun is on screen, 0 to 1 (may lie outside)
uniform float uSunAhead;  // 1 when the sun is in front of the camera
uniform float uGlare;
uniform float uNight;     // 0 by day to 1 at night
varying vec2 vUv;

float brightness(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// How much of the sun is in view: the sun's disc is far brighter than anything else, so the
// picture itself says whether a hill or a bank is in the way.
float sunInView() {
  if (uSunAhead < 0.5) return 0.0;
  vec2 inside = step(vec2(0.0), uSunUv) * step(uSunUv, vec2(1.0));
  if (inside.x * inside.y < 0.5) {
    // Just off screen its glare still spills in, fading with distance from the edge.
    vec2 out2 = max(max(-uSunUv, uSunUv - 1.0), 0.0);
    return 1.0 - smoothstep(0.0, 0.22, length(out2));
  }
  float seen = 0.0;
  for (int i = 0; i < 5; i++) {
    vec2 offset = vec2(float(i == 1) - float(i == 2), float(i == 3) - float(i == 4)) * 0.004;
    seen += smoothstep(4.0, 24.0, brightness(texture2D(tScene, uSunUv + offset).rgb));
  }
  return seen / 5.0;
}

// What a lens does with the sun in frame: a veil of light around it, a faint streak across,
// and two small reflections on the line through the centre of the picture.
vec3 sunGlare() {
  float seen = sunInView();
  if (seen <= 0.001) return vec3(0.0);
  vec2 d = (vUv - uSunUv) * vec2(uAspect, 1.0);
  float r = length(d);
  float veil = 0.55 / (1.0 + r * r * 26.0) + 0.9 * exp(-r * 11.0);
  float streak = exp(-abs(d.y) * 70.0) * exp(-abs(d.x) * 1.8) * 0.35;
  vec3 glare = vec3(1.0, 0.86, 0.66) * (veil + streak);
  vec2 axis = vec2(0.5) - uSunUv;
  for (int i = 0; i < 2; i++) {
    float along = i == 0 ? 1.45 : 1.9;
    float size = i == 0 ? 0.045 : 0.09;
    vec2 g = (vUv - (uSunUv + axis * along)) * vec2(uAspect, 1.0);
    glare += (i == 0 ? vec3(0.5, 0.75, 1.0) : vec3(1.0, 0.7, 0.45)) * 0.05 * smoothstep(size, size * 0.55, length(g));
  }
  return glare * seen * uGlare;
}

float hash12(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec3 colour = texture2D(tScene, vUv).rgb;
  colour = mix(colour, texture2D(tBloom, vUv).rgb, uBloom);

  // A bright scene closes the eye down, a dark one opens it, within limits.
  float seen = texture2D(tAdapt, vec2(0.5)).r;
  colour *= uExposure * clamp(pow(uKey / max(seen, 1e-7), 0.85), uMinExposure, uMaxExposure);

  // In the dark the eye sees with its rods: little colour, and what there is leans to blue.
  // Whatever is properly lit, by the lamp or by the last of the dusk, keeps its colour.
  if (uNight > 0.0) {
    float dim = brightness(colour);
    colour = mix(colour, dim * vec3(0.66, 0.9, 1.34), uNight * 0.72 * (1.0 - smoothstep(0.03, 0.4, dim)));
  }

  colour += sunGlare();

  vec2 fromCentre = (vUv - 0.5) * vec2(uAspect, 1.0);
  colour *= 1.0 - uVignette * smoothstep(0.15, 1.05, dot(fromCentre, fromCentre) * 2.2);

  // ACES alone pushes low warm sun towards orange; a share of AgX lets bright things go to white.
  colour = mix(ACESFilmicToneMapping(colour), AgXToneMapping(colour), uAgx);

  // Shadows lean a little to the blue of the sky that lights them, highlights to the sun.
  float l = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  colour *= mix(vec3(0.955, 1.0, 1.055), vec3(1.04, 1.0, 0.95), smoothstep(0.03, 0.55, l));
  colour = mix(colour, colour * colour * (3.0 - 2.0 * colour), 0.2);

  colour = sRGBTransferOETF(vec4(clamp(colour, 0.0, 1.0), 1.0)).rgb;

  // Grain, strongest in the mid-tones, and half a level of dither so skies and haze never band.
  float lum = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  float grain = hash12(gl_FragCoord.xy + fract(uTime) * 311.0) - 0.5;
  colour += grain * uGrain * mix(1.0, 0.3, smoothstep(0.25, 0.9, lum)) * (0.35 + 0.65 * smoothstep(0.0, 0.08, lum));
  colour += (hash12(gl_FragCoord.xy * 1.37 + 11.0) + hash12(gl_FragCoord.xy * 0.71 + 3.0) - 1.0) / 255.0;

  gl_FragColor = vec4(colour, 1.0);
}
`;

export interface FinishSettings {
  /** Overall brightness, before the eye's adaptation. */
  exposure: number;
  /** The average brightness the eye aims for, and how far it may open or close. */
  key: number;
  minExposure: number;
  maxExposure: number;
  /** Seconds for the eye to get most of the way to a new brightness. */
  adaptSeconds: number;
  /** Share of the wide blur mixed over the picture. */
  bloom: number;
  vignette: number;
  grain: number;
  /** Share of AgX in the tone mapping; the rest is ACES. */
  agx: number;
  /** Strength of the glare around the sun when it is in or near the frame. */
  glare: number;
  /**
   * At night: the average brightness the eye aims for, lower than by day so that night looks like
   * night, and how far it may open. The second is what keeps a moonless night dark: the land is a
   * black shape under the stars, and the rider sees by the lamp.
   */
  nightKey: number;
  nightMaxExposure: number;
  /**
   * At dusk the land is lit by the sky alone and would be a black shape against it. The eye is
   * opened this much further half-way between day and night, so the land stays readable and the
   * sky goes paler, as in a photograph of a landscape taken at dusk.
   */
  duskLift: number;
}

export const DEFAULT_FINISH: FinishSettings = {
  exposure: 1.18,
  key: 0.17,
  minExposure: 0.45,
  maxExposure: 3.2,
  adaptSeconds: 1.5,
  bloom: 0.055,
  vignette: 0.24,
  grain: 0.018,
  agx: 0.25,
  glare: 0.42,
  nightKey: 0.075,
  nightMaxExposure: 170,
  duskLift: 0.7,
};

export interface Finish {
  readonly settings: FinishSettings;
  /**
   * Draws the scene and finishes the picture onto the screen.
   * @param sunDirection unit vector towards the sun, for the glare around it
   * @param night 0 by day to 1 once it is fully dark: opens the eye and drains the colour from what is dim
   * @param sunShows 1 with the sun in a clear sky, down to 0 when it has set or is behind cloud: scales its glare
   */
  /**
   * @param over drawn after the world into the same picture, with the depth cleared first: the
   *   rider's own bike, which is closer to the eye than the world's near plane allows
   */
  render(
    scene: THREE.Scene,
    camera: THREE.Camera,
    dtS: number,
    timeS: number,
    sunDirection: THREE.Vector3,
    night?: number,
    sunShows?: number,
    over?: { scene: THREE.Scene; camera: THREE.Camera } | null,
  ): void;
  /** Sizes in device pixels. */
  setSize(width: number, height: number): void;
  dispose(): void;
}

const material = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false });

const floatTarget = (samples = 0, depth = false): THREE.WebGLRenderTarget =>
  new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples, depthBuffer: depth });

export function createFinish(renderer: THREE.WebGLRenderer, settings: FinishSettings = { ...DEFAULT_FINISH }): Finish {
  const sceneTarget = floatTarget(4, true);
  const down = Array.from({ length: BLOOM_LEVELS }, () => floatTarget());
  const up = Array.from({ length: BLOOM_LEVELS - 1 }, () => floatTarget());
  let adapt = [floatTarget(), floatTarget()] as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  let adapted = false;

  const downMaterial = material(DOWN, { tSource: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
  const upMaterial = material(UP, {
    tSmaller: { value: null },
    tSame: { value: null },
    uTexel: { value: new THREE.Vector2() },
    uSpread: { value: 0.62 },
  });
  const adaptMaterial = material(ADAPT, { tSmall: { value: null }, tPrevious: { value: null }, uBlend: { value: 1 } });
  const gradeMaterial = material(GRADE, {
    tScene: { value: sceneTarget.texture },
    tBloom: { value: null },
    tAdapt: { value: null },
    uExposure: { value: 1 },
    uKey: { value: 0.16 },
    uMinExposure: { value: 0.5 },
    uMaxExposure: { value: 2 },
    uBloom: { value: 0 },
    uVignette: { value: 0 },
    uGrain: { value: 0 },
    uAgx: { value: 0 },
    uAspect: { value: 1 },
    uTime: { value: 0 },
    uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
    uSunAhead: { value: 0 },
    uGlare: { value: 0 },
    uNight: { value: 0 },
    toneMappingExposure: { value: 1 },
  });
  const quad = new FullScreenQuad(downMaterial);
  const sunFrom = new THREE.Vector3();

  const pass = (use: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void => {
    quad.material = use;
    renderer.setRenderTarget(target);
    quad.render(renderer);
  };
  const texel = (target: THREE.WebGLRenderTarget): THREE.Vector2 => new THREE.Vector2(1 / target.width, 1 / target.height);

  return {
    settings,
    render(scene, camera, dtS, timeS, sunDirection, night = 0, sunShows = 1, over = null) {
      // The picture is tone mapped here, once, not by the renderer.
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(sceneTarget);
      renderer.render(scene, camera);
      if (over) {
        // Over the finished world, in front of everything: only the depth is cleared.
        const autoClear = renderer.autoClear;
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(over.scene, over.camera);
        renderer.autoClear = autoClear;
      }

      // Bloom: down six sizes, then back up, keeping some of each wider blur.
      let source: THREE.WebGLRenderTarget = sceneTarget;
      down.forEach((target, level) => {
        downMaterial.uniforms.tSource!.value = source.texture;
        downMaterial.uniforms.uTexel!.value.copy(texel(source));
        downMaterial.uniforms.uFirst!.value = level === 0 ? 1 : 0;
        pass(downMaterial, target);
        source = target;
      });
      let smaller: THREE.WebGLRenderTarget = down[BLOOM_LEVELS - 1]!;
      for (let level = BLOOM_LEVELS - 2; level >= 0; level--) {
        upMaterial.uniforms.tSmaller!.value = smaller.texture;
        upMaterial.uniforms.tSame!.value = down[level]!.texture;
        upMaterial.uniforms.uTexel!.value.copy(texel(smaller));
        pass(upMaterial, up[level]!);
        smaller = up[level]!;
      }

      // Adaptation: move the remembered brightness towards what is on screen now.
      adaptMaterial.uniforms.tSmall!.value = down[BLOOM_LEVELS - 1]!.texture;
      adaptMaterial.uniforms.tPrevious!.value = adapt[0].texture;
      adaptMaterial.uniforms.uBlend!.value = adapted ? 1 - Math.exp(-Math.max(dtS, 0) / settings.adaptSeconds) : 1;
      pass(adaptMaterial, adapt[1]);
      adapt = [adapt[1], adapt[0]];
      adapted = true;

      const u = gradeMaterial.uniforms;
      u.tBloom!.value = smaller.texture;
      u.tAdapt!.value = adapt[0].texture;
      u.uExposure!.value = settings.exposure;
      u.uKey!.value = (settings.key + (settings.nightKey - settings.key) * night) * (1 + settings.duskLift * 4 * night * (1 - night));
      u.uMinExposure!.value = settings.minExposure;
      // The limit moves in stops, not in multiples, and most of the way early: at dusk the land has
      // already lost the sun and is lit by the sky alone, long before the sky itself is dark.
      u.uMaxExposure!.value = settings.maxExposure * (settings.nightMaxExposure / settings.maxExposure) ** (night ** 0.6);
      u.uNight!.value = night;
      u.uBloom!.value = settings.bloom;
      u.uVignette!.value = settings.vignette;
      u.uGrain!.value = settings.grain;
      u.uAgx!.value = settings.agx;
      u.uAspect!.value = sceneTarget.width / sceneTarget.height;
      u.uTime!.value = timeS;
      // Where the sun falls on screen. It is so far away that only its direction matters.
      const towards = sunDirection.clone().transformDirection(camera.matrixWorldInverse);
      const projected = sunDirection.clone().multiplyScalar(1e5).add(sunFrom.setFromMatrixPosition(camera.matrixWorld)).project(camera);
      u.uSunUv!.value.set(projected.x * 0.5 + 0.5, projected.y * 0.5 + 0.5);
      u.uSunAhead!.value = towards.z < 0 ? 1 : 0;
      u.uGlare!.value = settings.glare * sunShows;
      pass(gradeMaterial, null);
    },
    setSize(width, height) {
      sceneTarget.setSize(width, height);
      let w = width;
      let h = height;
      for (let level = 0; level < BLOOM_LEVELS; level++) {
        w = Math.max(1, Math.round(w / 2));
        h = Math.max(1, Math.round(h / 2));
        down[level]!.setSize(w, h);
        up[level]?.setSize(w, h);
      }
    },
    dispose() {
      for (const target of [sceneTarget, ...down, ...up, ...adapt]) target.dispose();
      for (const used of [downMaterial, upMaterial, adaptMaterial, gradeMaterial]) used.dispose();
      quad.dispose();
    },
  };
}
