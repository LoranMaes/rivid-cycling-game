// Lighting for things that are modelled rather than part of the land: the rider's own handlebars
// and hands, and other riders. They take the same sun and the same sky light as the world, so
// they sit in it, but need none of its maps.

import * as THREE from "three";
import { skyHarmonics, sunLight } from "./atmosphere";
import { sunDirection } from "./sun";

/** The uniforms a modelled thing's material needs. The scene shares its own; a preview makes its own. */
export interface ModelLight {
  /** Unit vector towards the sun, in the world's axes. */
  uSunDir: { value: THREE.Vector3 };
  /** Light arriving on a surface that faces the sun. */
  uSunLight: { value: THREE.Vector3 };
  /** The sky's light as nine spherical-harmonic colours, in the world's axes. */
  uSh: { value: THREE.Vector3[] };
}

/** Light for a preview page: the sun of a late afternoon, unless told otherwise. */
export function createModelLight(azimuthDeg = 258, elevationDeg = 19.1): ModelLight {
  const direction = sunDirection({ azimuthDeg, elevationDeg });
  return {
    uSunDir: { value: new THREE.Vector3(...direction) },
    uSunLight: { value: new THREE.Vector3(...sunLight(direction)) },
    uSh: { value: skyHarmonics(direction).map((colour) => new THREE.Vector3(...colour)) },
  };
}

/** Passes world position and normal to the fragment shader. Works for plain and skinned-free meshes. */
export const MODEL_VERTEX = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

/**
 * GLSL to include in a model's fragment shader. Gives `lightSurface`, which returns linear,
 * scene-referred colour like every other surface in the world; tone mapping happens later.
 */
export const MODEL_LIGHTING = /* glsl */ `
#define PI 3.141592653589793
uniform vec3 uSunDir;
uniform vec3 uSunLight;
uniform vec3 uSh[9];

// Light from the whole sky falling on a surface facing d (the world's own sum, see shaders.ts).
vec3 skyIrradiance(vec3 d) {
  vec3 e = PI * 0.282095 * uSh[0]
    + (2.0 * PI / 3.0) * 0.488603 * (d.y * uSh[1] + d.z * uSh[2] + d.x * uSh[3])
    + (PI / 4.0) * (
        1.092548 * (d.x * d.y * uSh[4] + d.y * d.z * uSh[5] + d.x * d.z * uSh[7])
      + 0.315392 * (3.0 * d.z * d.z - 1.0) * uSh[6]
      + 0.546274 * (d.x * d.x - d.y * d.y) * uSh[8]);
  return max(e, vec3(0.0));
}

// Light leaving a surface towards the eye.
//   metal: 0 for paint, cloth, rubber, skin; 1 for bare metal. ao: 1 open, 0 fully hidden from the sky.
vec3 lightSurface(vec3 albedo, float roughness, float metal, vec3 N, vec3 V, float ao) {
  float a = max(roughness * roughness, 0.003);
  // Clamped at both ends: rounding can push a dot product a hair past 1, and a negative number
  // raised to a power is undefined, which would show as a black or blazing pixel.
  float NoV = clamp(dot(N, V), 1e-4, 1.0);
  float NoL = clamp(dot(N, uSunDir), 0.0, 1.0);
  vec3 H = normalize(V + uSunDir);
  float NoH = clamp(dot(N, H), 0.0, 1.0);
  float VoH = clamp(dot(V, H), 0.0, 1.0);
  vec3 f0 = mix(vec3(0.04), albedo, metal);
  vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - VoH, 5.0);
  float a2 = a * a;
  float d = NoH * NoH * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * d * d);
  float vis = 0.5 / max(NoL * sqrt(NoV * NoV * (1.0 - a2) + a2) + NoV * sqrt(NoL * NoL * (1.0 - a2) + a2), 1e-5);
  vec3 diffuse = albedo * (1.0 - metal) / PI;
  vec3 sun = (diffuse * (1.0 - fresnel) + D * vis * fresnel) * uSunLight * NoL;
  vec3 sky = diffuse * skyIrradiance(N) * ao;
  // The sky mirrored in the surface, as a broad smear of it.
  vec3 mirror = skyIrradiance(reflect(-V, N)) / PI * (f0 + (1.0 - f0) * pow(1.0 - NoV, 5.0) * (1.0 - roughness)) * ao;
  return sun + sky + mirror;
}
`;
