// GLSL for the cockpit's stand-in shapes (the real meshes are coloured by riderShaders.ts). One program draws every part: each corner of the mesh carries its own
// paint, and the fine detail of each material (the wrap of the tape, the knit of a sleeve) is
// worked out here from where the point is on the part, so no pictures have to be loaded.
//
// Like the world's shaders it writes linear, scene-referred colour.

import { MODEL_LIGHTING } from "./modelLight";
import { PATTERN } from "./cockpitGeometry";

/** How many stand-ins for the rider's body can shadow the bike: torso, head, and three per arm. */
export const BLOCKERS = 8;

/**
 * As `MODEL_VERTEX`, plus the cockpit's own motion. A point follows the bars' turn and the bike's
 * sway by the shares it was given: the bars fully, the frame only the sway, a forearm less and
 * less towards the elbow. That is what lets the hands move with the bars while the elbows stay
 * with the body, with nothing to animate on the processor.
 */
export const COCKPIT_VERTEX = /* glsl */ `
attribute vec4 aPaint;
attribute vec4 aPaint2;
attribute vec4 aMisc;
attribute vec2 aMisc2;
attribute vec2 aFollow;

uniform mat4 uRig;     // the bike's sway and shake, in the eye's space
uniform mat4 uSteer;   // the bars' turn about the steering axis
uniform mat4 uWheel;   // the same, and the wheel's own turning about its axle
uniform vec3 uSunDir;

varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec3 vRest;    // where the point is on the part at rest: patterns are fixed to this
varying vec3 vEye;     // where it is now, in the eye's space
varying vec3 vSunEye;  // towards the sun, in the eye's space
varying vec4 vPaint;
varying vec4 vPaint2;
varying vec4 vMisc;
varying vec2 vMisc2;

void main() {
  vec3 p = position;
  vec3 n = normal;
  // The wheel is made about its own axle; a share above one marks it out.
  mat4 steer = aFollow.y > 1.5 ? uWheel : uSteer;
  float steered = min(aFollow.y, 1.0);
  p = mix(p, (steer * vec4(p, 1.0)).xyz, steered);
  n = mix(n, mat3(steer) * n, steered);
  p = mix(p, (uRig * vec4(p, 1.0)).xyz, aFollow.x);
  n = mix(n, mat3(uRig) * n, aFollow.x);

  vRest = position;
  vEye = p;
  vec4 world = modelMatrix * vec4(p, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * n);
  // A vector times a matrix is the matrix's transpose at work: for a turn, its reverse.
  vSunEye = uSunDir * mat3(modelMatrix);
  vUv = uv;
  vPaint = aPaint;
  vPaint2 = aPaint2;
  vMisc = aMisc;
  vMisc2 = aMisc2;
  // From the eye, not by way of the world: the bike hangs from the camera, so this keeps its
  // fractions of a millimetre however far the island's origin is.
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

export const COCKPIT_FRAGMENT = /* glsl */ `
${MODEL_LIGHTING}

uniform sampler2D uScreen;   // the computer's display
uniform float uBlur;         // 0 still, 1 the wheel turning too fast to see its tread
uniform vec4 uBlockA[${BLOCKERS}];  // one end of each stand-in for the rider's body, and its radius
uniform vec4 uBlockB[${BLOCKERS}];  // the other end

varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec3 vRest;
varying vec3 vEye;
varying vec3 vSunEye;
varying vec4 vPaint;
varying vec4 vPaint2;
varying vec4 vMisc;
varying vec2 vMisc2;

float hash3(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

// Smooth noise, 0 to 1.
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

// How much of the sun gets past one stand-in for the rider's body: 1 all of it.
float sunPast(vec3 p, vec3 L, vec4 endA, vec4 endB) {
  // The nearest the ray towards the sun passes to the line between the stand-in's two ends.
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
  // A shadow's edge is softer the further it has fallen.
  float soft = 0.005 + 0.11 * t;
  return mix(1.0, smoothstep(radius - soft, radius + soft, miss), smoothstep(0.0, 0.03, t) * step(1e-5, radius));
}

// How much of the sun reaches a point past the rider's own body.
// The world's shadows do not fall on the cockpit, but the rider's do, and without them the bars
// are lit as if nobody were sitting behind them.
float sunPastBody(vec3 p, vec3 L, float armsToo) {
  // Torso and head shade everything; the arms shade the bike but not themselves.
  float lit = sunPast(p, L, uBlockA[0], uBlockB[0]) * sunPast(p, L, uBlockA[1], uBlockB[1]);
  if (armsToo > 0.5) {
    for (int i = 2; i < ${BLOCKERS}; i++) lit *= sunPast(p, L, uBlockA[i], uBlockB[i]);
  }
  return lit;
}

float brightnessOf(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);

  // Two paints can meet on one part. The line between them is found per pixel, so it is crisp
  // however coarse the mesh, and a hair of shadow is drawn along it: a hem, a seam.
  float split = vMisc.w;
  float edge = fwidth(split) + 1e-5;
  float first = smoothstep(-edge, edge, split);
  vec3 albedo = mix(vPaint2.rgb, vPaint.rgb, first);
  float rough = mix(vPaint2.a, vPaint.a, first);
  float metal = vMisc.x * first;
  int pattern = int((first > 0.5 ? vMisc.y : vMisc2.x) + 0.5);
  float open = vMisc.z;
  open *= 1.0 - 0.6 * (1.0 - smoothstep(0.0, edge * 1.5 + 0.0006, abs(split)));

  // How finely the surface is seen: detail smaller than a pixel is faded out rather than left to shimmer.
  float pixel = length(fwidth(vRest));
  vec3 glow = vec3(0.0);
  vec3 sheen = vec3(0.0);
  float coat = 0.0;
  float matte = 0.0;

  if (pattern == ${PATTERN.tape}) {
    // Bar tape is wound on at a slant, each turn lapping over the one before.
    float turn = fract(vUv.x / 0.021 + vUv.y);
    float lap = smoothstep(0.0, 0.07 + fwidth(turn) * 1.5, turn);
    // From far off the ridge of each lap is thinner than a pixel, and would glitter in low sun.
    float height = 0.0008 * lap * (1.0 - turn) * (1.0 - smoothstep(0.0005, 0.0016, pixel));
    // Its surface is perforated: rows of small dimples.
    vec2 cell = vec2(vUv.x / 0.0042, vUv.y * 22.0 + floor(vUv.x / 0.0042) * 0.5);
    float dimple = smoothstep(0.36, 0.2, length(fract(cell) - 0.5)) * (1.0 - smoothstep(0.0005, 0.0014, pixel));
    N = embossed(N, height - 0.00025 * dimple);
    albedo *= (0.62 + 0.38 * lap) * (1.0 - 0.35 * dimple);
    albedo *= 0.9 + 0.2 * noise3(vRest * 140.0);
    sheen = vec3(0.02);
  } else if (pattern == ${PATTERN.cloth} || pattern == ${PATTERN.glove}) {
    // Knitted cloth: fine ribs, and the unevenness of something worn.
    float rib = pattern == ${PATTERN.glove} ? 0.0021 : 0.0015;
    vec2 k = vec2(dot(vRest, vec3(0.62, 0.71, 0.33)), dot(vRest, vec3(-0.55, 0.2, 0.81))) / rib * 6.2832;
    float knit = sin(k.x) * sin(k.y) * (1.0 - smoothstep(rib * 0.12, rib * 0.4, pixel));
    float worn = noise3(vRest * 42.0) - 0.5;
    N = embossed(N, 0.00009 * knit + 0.0007 * worn);
    albedo *= 1.0 + 0.07 * knit + 0.12 * worn;
    // Cloth catches light at glancing angles: the fuzz on its surface. It has no hard shine.
    sheen = albedo * 0.55 + vec3(0.025);
    matte = 1.0;
  } else if (pattern == ${PATTERN.rubber}) {
    float grain = noise3(vRest * 700.0) * (1.0 - smoothstep(0.001, 0.0025, pixel));
    float wear = noise3(vRest * 60.0);
    N = embossed(N, 0.00006 * grain + 0.0002 * wear);
    albedo *= 0.85 + 0.3 * wear;
    rough = clamp(rough + 0.12 * (wear - 0.5), 0.3, 1.0);
  } else if (pattern == ${PATTERN.skin}) {
    float blotch = noise3(vRest * 55.0) - 0.5;
    albedo *= vec3(1.0 + 0.1 * blotch, 1.0 + 0.04 * blotch, 1.0 - 0.03 * blotch);
    N = embossed(N, 0.00012 * noise3(vRest * 420.0) * (1.0 - smoothstep(0.001, 0.003, pixel)));
    sheen = vec3(0.03, 0.022, 0.02);
  } else if (pattern == ${PATTERN.tyre}) {
    // A fine file tread across the middle of the tyre, gone to a blur once the wheel is turning.
    float across = abs(vUv.y - 0.5) * 2.0;
    float tread = sin(vUv.x * 2600.0 + (vUv.y - 0.5) * 60.0) * (1.0 - smoothstep(0.25, 0.5, across)) * (1.0 - uBlur);
    albedo *= 1.0 + 0.35 * tread * (1.0 - smoothstep(0.0008, 0.002, pixel));
    // Dust from the road, palest where the tyre runs on it.
    albedo += vec3(0.02, 0.018, 0.015) * (1.0 - smoothstep(0.0, 0.6, across)) * (0.6 + 0.4 * noise3(vec3(vUv.x * 300.0 * (1.0 - uBlur), vUv.y * 20.0, 0.0)));
  } else if (pattern == ${PATTERN.lacquer}) {
    // Paint under a clear coat: a second, sharper shine on top.
    coat = 1.0;
    albedo *= 0.94 + 0.12 * noise3(vRest * 900.0);
  } else if (pattern == ${PATTERN.weave}) {
    // Carbon: a faint twill under the lacquer.
    vec2 w = vUv * vec2(520.0, 26.0);
    float twill = step(0.5, fract((w.x + floor(w.y)) * 0.25)) * (1.0 - uBlur);
    albedo *= 0.9 + 0.25 * twill * (1.0 - smoothstep(0.0015, 0.004, pixel));
    coat = 0.6;
  } else if (pattern == ${PATTERN.screen}) {
    // The display lights itself. Like a real one it follows the daylight: bright enough to read
    // in sun, and never less than a glow in the dark.
    float daylight = brightnessOf(skyIrradiance(vec3(0.0, 1.0, 0.0)) + uSunLight * max(uSunDir.y, 0.0)) / PI;
    glow = texture2D(uScreen, vUv).rgb * (0.07 + 0.42 * daylight);
  }

  // How much of the sun gets past the rider's body. Only asked where the sun could fall at all.
  float reached = 1.0;
  if (dot(normalize(vNormal), uSunDir) > -0.1) {
    reached = sunPastBody(vEye, normalize(vSunEye), vMisc2.y) * smoothstep(0.08, 0.5, open);
  }
  // A smooth surface lit from almost behind flares white. Knitted cloth does not, so it is lit
  // as if always seen square on, where there is no flare.
  vec3 seenFrom = matte > 0.5 ? N : V;
  vec3 colour = lightSurface(albedo, rough, metal, N, seenFrom, open);
  if (reached < 0.995) {
    // Called again with the sky shut out, the same function gives the sun's share alone, which
    // is the only part the rider's shadow takes away.
    colour -= lightSurface(albedo, rough, metal, N, seenFrom, 0.0) * (1.0 - reached);
  }

  float glancing = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  // The sky's light averaged over every direction is enough for so faint a thing.
  colour += sheen * glancing * 0.282095 * uSh[0] * open;
  if (coat > 0.0) {
    // The clear coat over paint has little colour of its own; the rider's shadow dims it with the rest.
    colour += coat * lightSurface(vec3(0.0), 0.12, 0.0, normalize(vNormal), V, open) * (0.35 + 0.65 * reached);
  }
  colour += glow;

  gl_FragColor = vec4(max(colour, vec3(0.0)), 1.0);
  // These do nothing in the game, which tone-maps the whole frame at its end; they let the
  // cockpit be drawn straight to the screen by a plain renderer, as its preview page does.
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
