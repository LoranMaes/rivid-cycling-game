// GLSL for the rider and the bike as real meshes (riderAsset.ts). One program draws every solid
// part of both, for another rider on the road and for the rider's own bars and hands alike:
//
//   each corner follows up to four of the pose solver's bones, blended on the graphics card;
//   the body takes its colour from three pictures (skin and cloth, their fine relief, and where
//   the kit is, so that a jersey can be any rider's colour);
//   everything else is told what it is made of by a number on the corner, and the detail of each
//   material (the wrap of bar tape, the tread of a tyre, the links of a chain) is drawn here from
//   where the point lies on its part, so it is sharp at any distance and costs no download.
//
// Like the world's own shaders it lights with `lightSurface` and writes linear colour.

import { MODEL_LIGHTING } from "./modelLight";
import { MATERIAL } from "./riderAsset";
import { BONE_COUNT } from "./riderModelPose";

/** How many stand-ins for the rider's own body can keep the sun off their bike: torso, head, and three for each arm. */
export const BODY_BLOCKERS = 8;

const IS = Object.entries(MATERIAL)
  .map(([name, value]) => `const int IS_${name.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()} = ${value};`)
  .join("\n");

export const RIDER_MESH_VERTEX = /* glsl */ `
uniform mat4 uBones[${BONE_COUNT}];
uniform vec3 uSunDir;
attribute vec4 aBones;     // the four bones this corner follows
attribute vec4 aWeights;   // and how much of each
attribute vec4 aLook;      // material, share of the sky seen (0..255)
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vRest;        // where the point is in the rest pose: patterns are fixed to this
varying vec3 vModel;       // where it is now, in the model's own axes
varying vec2 vUv;
varying vec2 vLook;
varying vec3 vSunModel;    // towards the sun, in the model's own axes

void main() {
  mat4 bone = uBones[int(aBones.x + 0.5)] * aWeights.x + uBones[int(aBones.y + 0.5)] * aWeights.y
    + uBones[int(aBones.z + 0.5)] * aWeights.z + uBones[int(aBones.w + 0.5)] * aWeights.w;
  vec4 moved = bone * vec4(position, 1.0);
  vec4 world = modelMatrix * moved;
  vWorld = world.xyz;
  vNormal = mat3(modelMatrix) * (mat3(bone) * normal);
  vRest = position;
  vModel = moved.xyz;
  vUv = uv;
  vLook = vec2(aLook.x, aLook.y / 255.0);
  // A vector times a matrix is the matrix's transpose at work: for a turn, its reverse.
  vSunModel = uSunDir * mat3(modelMatrix);
  // From the eye, not by way of the world: kilometres from the world's origin a position in the
  // world is only good to half a millimetre, which is enough to make close surfaces flicker.
  gl_Position = projectionMatrix * (modelViewMatrix * moved);
}
`;

/**
 * The fragment shader. With `own` it is the rider's own bike seen from the saddle: the computer
 * shows its display, and the rider's body keeps the sun off the bars.
 */
export function riderMeshFragment(own: boolean): string {
  return /* glsl */ `
${own ? "#define OWN_BIKE" : ""}
${MODEL_LIGHTING}
${IS}

uniform sampler2D tColour;   // the body: skin and cloth
uniform sampler2D tDetail;   // its relief (x, y of the normal) and roughness
uniform sampler2D tKit;      // where the jersey's colour goes, its second colour, sleeves and gloves that may be worn, and how much is skin
uniform sampler2D tMarks;    // the wordmark, white on black
uniform vec3 uJersey;
uniform vec3 uAccent;
uniform vec3 uHelmet;
uniform vec3 uFrame;
uniform vec3 uGlove;
uniform vec3 uTape;
uniform vec3 uSkinTint;      // the rider's skin colour over the picture's own
uniform float uSleeves;      // 1: long sleeves
uniform float uGloves;       // 0 none, 1 short-fingered, 2 full
uniform float uSunlit;       // share of direct sun reaching the rider: 0 in the shade of the land
uniform float uChain;        // metres of chain that have gone round
uniform float uBlur;         // 0 still, 1 the wheels turning too fast to see their tread
#ifdef OWN_BIKE
uniform sampler2D tScreen;
uniform vec4 uBlockA[${BODY_BLOCKERS}];
uniform vec4 uBlockB[${BODY_BLOCKERS}];
uniform mat4 uToEye;         // from the model's axes to the level eye's, where the stand-ins are
#endif
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vRest;
varying vec3 vModel;
varying vec2 vUv;
varying vec2 vLook;
varying vec3 vSunModel;

const vec3 REAR_LAMP = vec3(9.0, 0.1, 0.03);
const vec3 FRONT_LAMP = vec3(9.0, 8.6, 7.6);

float brightnessOf(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

/** How dark it is, from the light on level ground: 0 in daylight, 1 at dusk and at night. */
float dusk() {
  vec3 onRoad = uSunLight * max(uSunDir.y, 0.0) + skyIrradiance(vec3(0.0, 1.0, 0.0));
  return 1.0 - smoothstep(0.7, 3.2, brightnessOf(onRoad));
}

float hash3(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

// Tilts a normal by a height in metres that varies over the surface, as embossing does.
vec3 embossed(vec3 N, float height) {
  vec3 dpdx = dFdx(vWorld);
  vec3 dpdy = dFdy(vWorld);
  vec3 r1 = cross(dpdy, N);
  vec3 r2 = cross(N, dpdx);
  float det = dot(dpdx, r1);
  vec3 slope = sign(det) * (dFdx(height) * r1 + dFdy(height) * r2);
  return normalize(abs(det) * N - slope);
}

// Tilts a normal by one read from a picture laid over the surface by its texture coordinates.
vec3 fromPicture(vec3 N, vec2 tilt) {
  vec3 dpdx = dFdx(vWorld);
  vec3 dpdy = dFdy(vWorld);
  vec2 duvdx = dFdx(vUv);
  vec2 duvdy = dFdy(vUv);
  vec3 r1 = cross(dpdy, N);
  vec3 r2 = cross(N, dpdx);
  vec3 T = r1 * duvdx.x + r2 * duvdy.x;
  vec3 B = r1 * duvdx.y + r2 * duvdy.y;
  float scale = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  return normalize(T * (tilt.x * scale) + B * (tilt.y * scale) + N * sqrt(max(1.0 - dot(tilt, tilt), 0.05)));
}

// 0 below "at", 1 above, with an edge one pixel wide however far away the surface is.
float edge(float at, float x) {
  float w = max(fwidth(x), 1e-6);
  return smoothstep(at - w, at + w, x);
}
float band(float from, float to, float x) { return edge(from, x) - edge(to, x); }

#ifdef OWN_BIKE
// How much of the sun gets past one stand-in for the rider's body: 1 all of it.
float sunPast(vec3 p, vec3 L, vec4 endA, vec4 endB) {
  float radius = endA.w;
  vec3 a = endA.xyz;
  vec3 ba = endB.xyz - a;
  vec3 r = p - a;
  float e = max(dot(ba, ba), 1e-8);
  float f = dot(ba, r);
  float c = dot(L, r);
  float b = dot(L, ba);
  float t = max((b * f - c * e) / max(e - b * b, 1e-8), 0.0);
  float s = clamp((b * t + f) / e, 0.0, 1.0);
  vec3 nearest = a + ba * s;
  t = max(dot(nearest - p, L), 0.0);
  float miss = length(p + L * t - nearest);
  float soft = 0.005 + 0.11 * t;
  return mix(1.0, smoothstep(radius - soft, radius + soft, miss), smoothstep(0.0, 0.03, t) * step(1e-5, radius));
}
#endif

void main() {
  int material = int(vLook.x + 0.5);
  float open = vLook.y;
  vec3 N = normalize(vNormal);
  vec3 smoothN = N;
  vec3 V = normalize(cameraPosition - vWorld);
  // How finely the surface is seen: detail smaller than a pixel is faded out rather than left to shimmer.
  float pixel = length(fwidth(vRest));

  vec3 albedo = vec3(0.03);
  float rough = 0.45;
  float metal = 0.0;
  vec3 glow = vec3(0.0);
  float cloth = 0.0;
  float skin = 0.0;
  float coat = 0.0;

  if (material == IS_BODY) {
    vec4 colour = texture2D(tColour, vUv);
    vec4 detail = texture2D(tDetail, vUv);
    vec4 kit = texture2D(tKit, vUv);
    skin = kit.a;
    rough = detail.b;
    albedo = colour.rgb * mix(vec3(1.0), uSkinTint, skin);
    albedo = mix(albedo, colour.rgb * uJersey, kit.r);
    albedo = mix(albedo, colour.rgb * uAccent, kit.g);
    // Long sleeves and gloves are worn or not: the picture only says where they would be.
    // The picture only says where they would be: up to a half is sleeve, three quarters the fingers of a full glove, one a short glove.
    float sleeve = clamp(kit.b * 2.0, 0.0, 1.0) * step(kit.b, 0.55) * uSleeves;
    albedo = mix(albedo, uJersey * 0.93, sleeve);
    float glove = max(step(0.9, kit.b) * step(0.5, uGloves), step(0.65, kit.b) * step(1.5, uGloves));
    albedo = mix(albedo, uGlove, glove);
    float covered = max(sleeve, glove);
    skin *= 1.0 - covered;
    rough = mix(rough, 0.78, covered);
    cloth = 1.0 - skin;
    vec2 tilt = (detail.rg * 2.0 - 1.0) * mix(1.0, 0.35, covered);
    N = fromPicture(N, tilt);
    // The knit of the cloth, close to; the unevenness of skin.
    float near = 1.0 - smoothstep(0.0006, 0.0022, pixel);
    vec2 k = vUv * 2048.0 * 3.1416 * 0.9;
    float knit = sin(k.x + k.y) * sin(k.x - k.y);
    albedo *= 1.0 + cloth * near * 0.07 * knit;
    albedo *= 1.0 + skin * 0.06 * (noise3(vRest * 60.0) - 0.5);
  } else if (material == IS_PAINT || material == IS_DECAL) {
    albedo = uFrame;
    rough = 0.32;
    coat = 1.0;
    if (material == IS_DECAL && vUv.x > 0.0 && vUv.x < 1.0 && vUv.y > 0.0 && vUv.y < 1.0) {
      // The wordmark, in whichever of near-white and near-black stands out from the paint.
      float mark = texture2D(tMarks, vUv).r;
      vec3 ink = brightnessOf(uFrame) > 0.25 ? vec3(0.02) : vec3(0.82);
      albedo = mix(albedo, ink, mark);
    }
    albedo *= 0.96 + 0.08 * noise3(vRest * 900.0);
  } else if (material == IS_CARBON || material == IS_RIM) {
    albedo = vec3(0.022);
    rough = 0.36;
    coat = 0.45;
    // A faint twill under the lacquer, seen only from close.
    vec2 w = vec2(vUv.x * 96.0, vUv.y * 640.0);
    float twill = step(0.5, fract((w.x + floor(w.y)) * 0.25));
    albedo *= 0.94 + 0.14 * twill * (1.0 - smoothstep(0.0004, 0.0012, pixel)) * (1.0 - uBlur * step(float(IS_RIM) - 0.5, float(material)));
    if (material == IS_RIM) {
      // Two wordmarks a side, half way down the rim's wall; a thin line near its edge.
      float still = 1.0 - 0.85 * uBlur;
      vec2 at = vec2((fract(vUv.x * 2.0) - 0.06) / 0.3, (vUv.y - 0.3) / 0.42);
      float mark = at.x > 0.0 && at.x < 1.0 && at.y > 0.0 && at.y < 1.0 ? texture2D(tMarks, at).r : 0.0;
      albedo = mix(albedo, vec3(0.55), mark * still);
      // Spinning, the marks smear into a faint ring.
      albedo = mix(albedo, vec3(0.085), band(0.3, 0.72, vUv.y) * 0.3 * uBlur);
      // The brake track is left as it is: these are disc wheels, so the whole wall is one finish.
    }
  } else if (material == IS_TYRE) {
    albedo = vec3(0.02);
    rough = 0.82;
    // The tread is at the outside of the section: a quarter of the way round it.
    float across = abs(fract(vUv.x - 0.25 + 0.5) - 0.5) * 4.0;
    float tread = sin(vUv.y * 2600.0 + across * 30.0) * (1.0 - smoothstep(0.25, 0.5, across)) * (1.0 - uBlur);
    albedo *= 1.0 + 0.35 * tread * (1.0 - smoothstep(0.0008, 0.002, pixel));
    // Dust from the road, palest where the tyre runs on it; a tan line where the sidewall begins.
    albedo += vec3(0.02, 0.018, 0.015) * (1.0 - smoothstep(0.0, 0.6, across)) * (0.6 + 0.4 * noise3(vec3(vUv.y * 300.0 * (1.0 - uBlur), vUv.x * 20.0, 0.0)));
    N = embossed(N, 0.0002 * noise3(vRest * 500.0) * (1.0 - uBlur) * (1.0 - smoothstep(0.001, 0.003, pixel)));
  } else if (material == IS_TAPE) {
    albedo = uTape;
    rough = 0.75;
    // Bar tape is wound on at a slant, each turn lapping over the one before.
    float turn = fract(vUv.y / 0.021 + vUv.x);
    float lap = smoothstep(0.0, 0.07 + fwidth(turn) * 1.5, turn);
    float height = 0.0008 * lap * (1.0 - turn) * (1.0 - smoothstep(0.0005, 0.0016, pixel));
    // Its surface is perforated: rows of small dimples.
    vec2 cell = vec2(vUv.y / 0.0042, vUv.x * 22.0 + floor(vUv.y / 0.0042) * 0.5);
    float dimple = smoothstep(0.36, 0.2, length(fract(cell) - 0.5)) * (1.0 - smoothstep(0.0005, 0.0014, pixel));
    N = embossed(N, height - 0.00025 * dimple);
    albedo *= (0.62 + 0.38 * lap) * (1.0 - 0.35 * dimple) * (0.9 + 0.2 * noise3(vRest * 140.0));
  } else if (material == IS_HOOD || material == IS_SADDLE) {
    albedo = material == IS_HOOD ? vec3(0.018) : vec3(0.022);
    rough = material == IS_HOOD ? 0.7 : 0.55;
    float grain = noise3(vRest * 700.0) * (1.0 - smoothstep(0.001, 0.0025, pixel));
    float wear = noise3(vRest * 60.0);
    N = embossed(N, 0.00006 * grain + 0.0002 * wear);
    albedo *= 0.85 + 0.3 * wear;
    rough = clamp(rough + 0.12 * (wear - 0.5), 0.3, 1.0);
  } else if (material == IS_ALLOY) {
    albedo = vec3(0.62, 0.63, 0.65);
    rough = 0.38;
    metal = 1.0;
  } else if (material == IS_STEEL) {
    albedo = vec3(0.42, 0.42, 0.43);
    rough = 0.42;
    metal = 1.0;
  } else if (material == IS_RING) {
    // A chainring: black, bright where the chain has worn the teeth at its edge.
    float teeth = smoothstep(0.094, 0.099, length(vUv));
    albedo = mix(vec3(0.02), vec3(0.5, 0.5, 0.52), teeth);
    rough = mix(0.4, 0.36, teeth);
    metal = teeth;
  } else if (material == IS_CHAIN) {
    // Links: outer plates and inner plates by turns, a pin through every joint.
    float link = (vUv.y + uChain) / 0.0127;
    float plate = step(0.5, fract(link * 0.5));
    float pin = 1.0 - smoothstep(0.12, 0.2, abs(fract(link) - 0.5));
    float near = 1.0 - smoothstep(0.0008, 0.0025, pixel);
    albedo = mix(vec3(0.3, 0.29, 0.27), mix(vec3(0.2, 0.19, 0.18), vec3(0.42, 0.41, 0.39), plate) * (1.0 - 0.5 * pin), near);
    rough = 0.5;
    metal = 1.0;
  } else if (material == IS_CASSETTE) {
    // Eleven sprockets down the cone: bright edges with dark between, and teeth round each.
    float near = 1.0 - smoothstep(0.0006, 0.002, pixel);
    float sprocket = fract((vUv.y - 0.035) / 0.00479);
    float gap = smoothstep(0.35, 0.5, sprocket) * step(0.035, vUv.y) * step(vUv.y, 0.0877);
    albedo = mix(vec3(0.5, 0.5, 0.52), vec3(0.05), gap * (0.35 + 0.65 * near));
    rough = 0.4;
    metal = 1.0;
  } else if (material == IS_SHOE) {
    // White, with a dark closure across the instep.
    albedo = vec3(0.78, 0.78, 0.76);
    rough = 0.42;
    coat = 0.25;
  } else if (material == IS_SOLE) {
    albedo = vec3(0.02);
    rough = 0.4;
  } else if (material == IS_HELMET) {
    albedo = uHelmet;
    rough = 0.3;
    coat = 0.6;
  } else if (material == IS_VENT) {
    albedo = vec3(0.012);
    rough = 0.9;
  } else if (material == IS_LENS) {
    // A mirrored lens: the sky in it, tinted.
    albedo = vec3(0.32, 0.2, 0.12);
    rough = 0.1;
    metal = 1.0;
  } else if (material == IS_PLASTIC) {
    albedo = vec3(0.018);
    rough = 0.45;
  } else if (material == IS_GLOVE) {
    albedo = uGlove;
    rough = 0.8;
    cloth = 1.0;
  } else if (material == IS_BOTTLE) {
    // A pale bottle with a band of the rider's colour; texture coordinates run up its outline.
    albedo = mix(vec3(0.7, 0.72, 0.75), uJersey, band(0.045, 0.1, vUv.y));
    rough = 0.42;
  } else if (material == IS_REAR_LAMP) {
    albedo = vec3(0.2, 0.01, 0.01);
    rough = 0.25;
    glow = REAR_LAMP * (0.22 + 0.78 * dusk());
  } else if (material == IS_FRONT_LAMP) {
    albedo = vec3(0.4);
    rough = 0.2;
    glow = FRONT_LAMP * (0.2 + 0.8 * dusk());
  } else if (material == IS_SCREEN) {
    albedo = vec3(0.004);
    rough = 0.12;
    float daylight = brightnessOf(skyIrradiance(vec3(0.0, 1.0, 0.0)) + uSunLight * max(uSunDir.y, 0.0)) / PI;
#ifdef OWN_BIKE
    // The display lights itself. Like a real one it follows the daylight: bright enough to read
    // in sun, and never less than a glow in the dark.
    glow = texture2D(tScreen, vUv).rgb * (0.07 + 0.42 * daylight);
#else
    // Someone else's computer: too small to read, but it is on.
    glow = vec3(0.03, 0.05, 0.05) * (0.25 + daylight) * band(0.06, 0.94, vUv.x) * band(0.05, 0.95, vUv.y);
#endif
  } else if (material == IS_EYE) {
    // Texture coordinates say how far round the eyeball from where it looks: pupil, iris, white.
    albedo = mix(vec3(0.02), mix(vec3(0.16, 0.09, 0.05), vec3(0.62, 0.6, 0.58), edge(0.165, vUv.x)), edge(0.07, vUv.x));
    rough = 0.15;
  }

  // The sun's part alone, then the sky's: the sky is dimmed in the folds of the body and between
  // the parts of the bike, and so, less, is the sun, since there is no shadow map to do it properly.
  float reached = uSunlit * mix(1.0, smoothstep(0.15, 0.8, open), 0.8);
#ifdef OWN_BIKE
  if (dot(smoothN, uSunDir) > -0.1) {
    // The rider's own body keeps the sun off the bars: without that they are lit as if nobody sat behind them.
    vec3 p = (uToEye * vec4(vModel, 1.0)).xyz;
    vec3 L = normalize(mat3(uToEye) * vSunModel);
    float past = sunPast(p, L, uBlockA[0], uBlockB[0]) * sunPast(p, L, uBlockA[1], uBlockB[1]);
    // The arms shade the bike but not themselves.
    if (material != IS_BODY) {
      for (int i = 2; i < ${BODY_BLOCKERS}; i++) past *= sunPast(p, L, uBlockA[i], uBlockB[i]);
    }
    reached *= past;
  }
#endif
  // A smooth surface lit from almost behind flares white. Knitted cloth does not, so it is lit
  // as if always seen square on, where there is no flare.
  vec3 seenFrom = normalize(mix(V, N, cloth * 0.7));
  vec3 sun = lightSurface(albedo, rough, metal, N, seenFrom, 0.0);
  vec3 sky = lightSurface(albedo, rough, metal, N, seenFrom, 1.0) - sun;
  vec3 colour = sun * reached + sky * open;

  float glancing = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  // Cloth catches the sky at grazing angles: the soft bright edge that tells it from plastic.
  colour += cloth * albedo * skyIrradiance(N) * (0.3 / PI) * glancing * open;
  // Skin lets light in and out again, redder: it softens the line between lit and shaded.
  float wrap = clamp((dot(N, uSunDir) + 0.35) / 1.35, 0.0, 1.0) - clamp(dot(N, uSunDir), 0.0, 1.0);
  colour += skin * albedo * vec3(0.5, 0.16, 0.08) * uSunLight * (wrap * reached / PI);
  if (coat > 0.0) {
    // The clear coat over paint has little colour of its own.
    vec3 gloss = lightSurface(vec3(0.0), 0.1, 0.0, smoothN, V, 0.0) * reached + (lightSurface(vec3(0.0), 0.1, 0.0, smoothN, V, 1.0) - lightSurface(vec3(0.0), 0.1, 0.0, smoothN, V, 0.0)) * open;
    colour += coat * gloss;
  }
  gl_FragColor = vec4(max(colour, vec3(0.0)) + glow, 1.0);
#ifdef OWN_BIKE
  // These do nothing in the game, which tone-maps the whole frame at its end; they let the
  // cockpit be drawn straight to the screen by a plain renderer, as its preview page does.
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
#endif
}
`;
}
