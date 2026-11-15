// GLSL for the world. Every surface shares one lighting model and one haze function, so the
// terrain, the road and the sea agree with each other and with the sky.
//
// All shaders write linear, scene-referred colour. Tone mapping happens once, at the end of the frame.

import { AIR } from "./atmosphere";

/** Lighting, sky lookups and haze. Included by every fragment shader. */
export const COMMON = /* glsl */ `
#define PI 3.141592653589793

uniform vec3 uSunDir;      // unit vector towards the sun
uniform vec3 uSunLight;    // light arriving on a surface that faces the sun
uniform vec3 uSh[9];       // the sky's light as spherical harmonics, in the world's axes
uniform sampler2D uSky;    // the sky, equirectangular: worked out again whenever the sun has moved
// The height of the horizon towards the sun, for the sun's shadows far from the camera. The island's
// maps hold it for sixteen compass directions; these are the two either side of the sun.
uniform sampler2D uHorizonA;
uniform sampler2D uHorizonB;
uniform vec4 uHorizonPickA;   // which channel of each map
uniform vec4 uHorizonPickB;
uniform float uHorizonMix;    // 0: all A, 1: all B
uniform float uSunElevation;  // radians above the horizon
uniform vec3 uHaze;        // x: density at sea level (1/m), y: 1 / scale height (1/m), z: strength
uniform float uTime;
uniform sampler2D uNoise;        // tiling smooth noise
uniform sampler2D uShadowMap;   // depth seen from the sun, around the camera
uniform mat4 uShadowMatrix;     // world -> shadow map texture space
uniform float uShadowRange;     // metres from the camera that the shadow map covers

uniform float uShadowDepthM;    // metres between the shadow map's near and far planes
uniform float uShadowTexelM;    // metres one shadow-map texel covers

float interleavedNoise(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec2 disc(int i, float count, float turn) {
  float angle = float(i) * 2.39996323 + turn;
  return sqrt((float(i) + 0.5) / count) * vec2(cos(angle), sin(angle));
}

// Sun shadow near the camera, from the shadow map. 1 where the sun reaches.
// The baked island shadow covers everything; this adds what it is too coarse to hold: the
// shadows of rocks, blocks, banks and cuttings. A shadow is sharp where it touches the thing
// that casts it and soft far from it, as the sun's are (after Saltline's PCSS).
float nearShadow(vec3 worldPos, vec3 normal) {
  float dist = length(worldPos - cameraPosition);
  if (dist > uShadowRange) return 1.0;
  // The sun is low, so most ground is lit at a glancing angle: step off the surface further
  // the more glancing it is, or the surface shadows itself.
  float NoL = clamp(dot(normal, uSunDir), 0.05, 1.0);
  float glancing = sqrt(1.0 - NoL * NoL) / NoL;
  vec4 p = uShadowMatrix * vec4(worldPos + normal * (0.03 + 0.10 * (1.0 - NoL)), 1.0);
  vec3 q = p.xyz / p.w;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0 || q.z > 1.0) return 1.0;
  float bias = (0.04 + min(0.05 * glancing, 0.3)) / uShadowDepthM;
  vec2 texel = 1.0 / vec2(textureSize(uShadowMap, 0));
  float turn = interleavedNoise(gl_FragCoord.xy) * 6.2831853;

  // How far away is whatever stands between here and the sun?
  float blockers = 0.0;
  float blockerDepth = 0.0;
  for (int i = 0; i < 6; i++) {
    float depth = texture(uShadowMap, q.xy + disc(i, 6.0, turn) * texel * 9.0).r;
    if (depth < q.z - bias) {
      blockerDepth += depth;
      blockers += 1.0;
    }
  }
  float fade = smoothstep(uShadowRange * 0.75, uShadowRange, dist);
  if (blockers < 0.5) return 1.0;

  float gapM = (q.z - blockerDepth / blockers) * uShadowDepthM;
  float radius = clamp(gapM * 0.02 / uShadowTexelM, 1.0, 14.0);
  float lit = 0.0;
  for (int i = 0; i < 12; i++) {
    lit += step(q.z - bias, texture(uShadowMap, q.xy + disc(i, 12.0, turn + 1.7) * texel * radius).r);
  }
  return mix(lit / 12.0, 1.0, fade);
}

// Sun shadow cast by the land itself, anywhere on the island: 1 where the sun stands above the
// horizon as seen from the place, with an edge as soft as the sun is wide.
float farShadow(vec2 islandUv) {
  float a = dot(texture(uHorizonA, islandUv), uHorizonPickA);
  float b = dot(texture(uHorizonB, islandUv), uHorizonPickB);
  float stored = mix(a, b, uHorizonMix);
  float horizon = stored * stored * (PI * 0.5);
  return smoothstep(horizon - 0.012, horizon + 0.012, uSunElevation);
}

// lod is how blurred a reading is wanted, counted as for an image 4096 wide; the sky is kept at 1024.
vec3 skyRadiance(vec3 d, float lod) {
  vec2 uv = vec2(atan(d.x, -d.z) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) / PI);
  return textureLod(uSky, uv, max(lod - 2.0, 0.0)).rgb;
}

// Light from the whole sky falling on a surface with normal n (Ramamoorthi and Hanrahan).
vec3 skyIrradiance(vec3 d) {
  vec3 e = PI * 0.282095 * uSh[0]
    + (2.0 * PI / 3.0) * 0.488603 * (d.y * uSh[1] + d.z * uSh[2] + d.x * uSh[3])
    + (PI / 4.0) * (
        1.092548 * (d.x * d.y * uSh[4] + d.y * d.z * uSh[5] + d.x * d.z * uSh[7])
      + 0.315392 * (3.0 * d.z * d.z - 1.0) * uSh[6]
      + 0.546274 * (d.x * d.x - d.y * d.y) * uSh[8]);
  return max(e, vec3(0.0));
}

float ggxD(float NoH, float a) {
  float a2 = a * a;
  float d = NoH * NoH * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d);
}

float ggxV(float NoV, float NoL, float a) {
  float a2 = a * a;
  float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}

// Light leaving a surface towards the eye.
//   shadow: 1 where the sun reaches the surface. ao: small-scale occlusion from the material.
//   skyVisible: how much of the sky the place sees.
vec3 shade(vec3 albedo, float roughness, float f0, vec3 N, vec3 V, float shadow, float ao, float skyVisible) {
  float a = max(roughness * roughness, 0.002);
  float NoV = max(dot(N, V), 1e-4);
  float NoL = max(dot(N, uSunDir), 0.0);
  vec3 H = normalize(V + uSunDir);
  float NoH = max(dot(N, H), 0.0);
  float VoH = max(dot(V, H), 0.0);
  float fresnel = f0 + (1.0 - f0) * pow(1.0 - VoH, 5.0);

  vec3 diffuse = albedo / PI;
  float specular = ggxD(NoH, a) * ggxV(NoV, NoL, a) * fresnel;
  // Tiny pits and cracks hold shadow even where the sun reaches.
  float sunAo = mix(1.0, ao, 0.55);
  vec3 sun = (diffuse * (1.0 - fresnel) + specular) * uSunLight * (NoL * shadow * sunAo);

  vec3 ambient = diffuse * skyIrradiance(N) * (ao * skyVisible);

  // The sky mirrored in a rough surface is a broad smear of it, which the harmonics describe
  // well. They hold no sun, so the sun is not counted twice. (Karis' fit for the amount.)
  vec3 R = reflect(-V, N);
  vec4 r = roughness * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a004 = min(r.x * r.x, exp2(-9.28 * NoV)) * r.x + r.y;
  float amount = f0 * (-1.04 * a004 + r.z) + (1.04 * a004 + r.w);
  vec3 mirror = skyIrradiance(R) / PI * amount * (ao * skyVisible);

  return sun + ambient + mirror;
}

// Air between the eye and the surface: it dims what is behind it and adds the colour of the
// sky near the horizon in that direction. Thicker low down, and bluer with distance.
vec3 applyHaze(vec3 colour, vec3 worldPos) {
  vec3 v = worldPos - cameraPosition;
  float dist = length(v);
  vec3 dir = v / max(dist, 1e-3);
  float k = uHaze.y;
  float rise = v.y * k;
  float column = abs(rise) > 1e-3 ? (1.0 - exp(-rise)) / rise : 1.0;
  float depth = uHaze.x * uHaze.z * exp(-k * cameraPosition.y) * dist * column;
  vec3 through = exp(-depth * vec3(0.72, 1.0, 1.42));
  vec3 towardsHorizon = normalize(vec3(dir.x, 0.04 + max(dir.y, 0.0) * 0.35, dir.z));
  // Capped, so that looking towards the sun the air glows without whiting out the land.
  vec3 air = min(skyRadiance(towardsHorizon, 5.5), vec3(2.2));
  return colour * through + air * (1.0 - through);
}

float hash12(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}

// Four octaves of smooth noise, 0 to 1, read from a texture that repeats every 64 units.
// Computing it per pixel was the single largest cost of the ground.
float fbm(vec2 p) {
  return texture(uNoise, p / 64.0).r;
}
`;

// ------------------------------------------------------------------------------------ terrain

export const TERRAIN_VERTEX = /* glsl */ `
attribute float aRoad;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vRoad;

void main() {
  vWorld = position;
  vNormal = normal;
  vRoad = aRoad;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

export const TERRAIN_FRAGMENT = /* glsl */ `
${COMMON}

uniform sampler2D uLight;    // RG: normal (east, south), A: sky visibility
uniform sampler2D uGround;   // R: fresh lava, G: cinder, B: dust, A: height / 1000
uniform sampler2DArray uAlbedo;
uniform sampler2DArray uNormal;
uniform sampler2DArray uArh;   // R: occlusion, G: roughness, B: height
uniform vec4 uIsland;        // minX, minZ, 1 / sizeX, 1 / sizeZ
uniform vec3 uTint[4];       // colour correction per ground material

varying vec3 vWorld;
varying vec3 vNormal;
varying float vRoad;

// Metres covered by one repeat of each material, so stones come out their real size.
const vec4 REPEAT_M = vec4(3.0, 1.5, 2.2, 1.6);
const float FAR_SCALE = 1.0 / 41.0;

// One ground material at a point: colour, normal offset, occlusion, roughness, height.
struct Layer { vec3 albedo; vec2 bump; float ao; float rough; float height; };

const Layer NO_LAYER = Layer(vec3(0.0), vec2(0.0), 1.0, 1.0, 0.0);

// Reads one material. It is called inside branches (a material that is absent is not read at
// all), where the GPU cannot tell by itself how much detail a pixel covers, so the rate of
// change of the texture coordinates is passed in.
//   near: uv and its change per pixel at the material's own size
//   wide: the same for a repeat tens of metres across, used for patches of light and dark
Layer readLayer(float layer, vec2 uv, vec2 dx, vec2 dy, vec2 uvWide, vec2 wdx, vec2 wdy, float far, float mid) {
  Layer l;
  // The wide sample is read blurred: it gives patches of lighter and darker ground at the scale
  // of tens of metres without drawing stones the size of houses.
  vec3 colourWide = textureGrad(uAlbedo, vec3(uvWide, layer), wdx * 5.7, wdy * 5.7).rgb;
  vec3 colourMean = textureLod(uAlbedo, vec3(uv, layer), 9.0).rgb;
  vec2 bumpWide = textureGrad(uNormal, vec3(uvWide, layer), wdx * 4.0, wdy * 4.0).xy * 2.0 - 1.0;
  vec3 variation = colourWide / max(colourMean, vec3(0.02));
  l.bump = bumpWide * 0.3;
  if (far < 0.999) {
    vec3 arh = textureGrad(uArh, vec3(uv, layer), dx, dy).rgb;
    vec3 colourNear = textureGrad(uAlbedo, vec3(uv, layer), dx, dy).rgb;
    vec3 normalNear = textureGrad(uNormal, vec3(uv, layer), dx, dy).xyz * 2.0 - 1.0;
    if (mid > 0.001) {
      // In the middle distance the repeat would show as a grid of dots. A second copy, larger and
      // turned, is mixed in there so no single repeat is left standing.
      mat2 turn = mat2(0.6, 0.8, -0.8, 0.6) * 0.27;
      colourNear = mix(colourNear, textureGrad(uAlbedo, vec3(turn * uv, layer), turn * dx, turn * dy).rgb, mid);
    }
    // Far away one repeat covers less than a pixel and only its average colour is left.
    l.albedo = mix(colourNear, colourMean, far) * mix(vec3(1.0), variation, 0.55);
    l.bump += normalNear.xy * (1.0 - far);
    l.ao = mix(arh.r, 1.0, far * 0.7);
    // Bumps too small for a pixel average out in the texture; what is lost shows as a shorter
    // normal, and is put back as roughness so glancing sunlight does not sparkle.
    l.rough = sqrt(arh.g * arh.g + clamp(1.0 - length(normalNear), 0.0, 1.0) * 0.6);
    l.height = arh.b;
  } else {
    l.albedo = colourMean * mix(vec3(1.0), variation, 0.55);
    l.ao = 1.0;
    l.rough = 0.92;
    l.height = 0.5;
  }
  return l;
}

// A material seen from the side: only what is needed close up.
// These are read inside a branch, where the GPU cannot work out by itself how much texture detail
// a pixel covers and falls back to a blur. So the rate of change is measured outside and passed in.
Layer readSide(float layer, vec2 uv, vec2 dx, vec2 dy) {
  Layer l;
  vec3 arh = textureGrad(uArh, vec3(uv, layer), dx, dy).rgb;
  l.albedo = textureGrad(uAlbedo, vec3(uv, layer), dx, dy).rgb;
  l.bump = textureGrad(uNormal, vec3(uv, layer), dx, dy).xy * 2.0 - 1.0;
  l.ao = arh.r;
  l.rough = arh.g;
  l.height = arh.b;
  return l;
}

// The island-wide light map has one texel every few metres. Up close that would show as soft
// squares in the shadows; a bicubic reading (four ordinary ones) keeps the edges round.
vec4 readLight(vec2 uv) {
  vec2 size = vec2(textureSize(uLight, 0));
  vec2 st = uv * size - 0.5;
  vec2 f = fract(st);
  vec2 base = st - f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 h0 = (base - 0.5 + w1 / g0) / size;
  vec2 h1 = (base + 1.5 + w3 / g1) / size;
  return (texture(uLight, vec2(h0.x, h0.y)) * g0.x + texture(uLight, vec2(h1.x, h0.y)) * g1.x) * g0.y
       + (texture(uLight, vec2(h0.x, h1.y)) * g0.x + texture(uLight, vec2(h1.x, h1.y)) * g1.x) * g1.y;
}

void main() {
  // The sea is drawn first and without depth, so ground under it must not be drawn at all.
  if (vWorld.y < 0.0) discard;
  vec2 islandUv = (vWorld.xz - uIsland.xy) * uIsland.zw;
  vec4 ground = texture(uGround, islandUv);

  vec3 V = cameraPosition - vWorld;
  float dist = length(V);
  V /= dist;
  vec4 light = dist < 400.0 ? readLight(islandUv) : texture(uLight, islandUv);

  // The mesh is fine near the road and coarse far away; the baked normal is the reverse.
  vec3 baked;
  baked.xz = light.rg * 2.0 - 1.0;
  baked.y = sqrt(max(1.0 - dot(baked.xz, baked.xz), 0.02));
  vec3 base = normalize(mix(normalize(vNormal), baked, smoothstep(140.0, 480.0, dist)));
  float slope = 1.0 - base.y;

  // Where each material lies.
  float lump = fbm(vWorld.xz * 0.045);
  float patchy = fbm(vWorld.xz * 0.011 + 31.0);
  float steep = smoothstep(0.035, 0.16, slope + (lump - 0.5) * 0.06);
  float embankment = (1.0 - smoothstep(9.0, 46.0, vRoad)) * smoothstep(0.03, 0.12, slope);
  vec4 w;
  w.x = clamp(0.22 + ground.r * 1.3 + steep * 0.75 + (patchy - 0.5) * 0.7, 0.0, 1.0);   // lava
  w.y = clamp(0.42 + (lump - 0.5) * 0.9 + embankment * 1.5 - ground.r * 0.3, 0.0, 1.6);   // scree
  w.z = clamp(ground.b * 1.5 * (1.0 - steep) + (0.5 - patchy) * 0.5, 0.0, 1.0);           // ash
  w.w = clamp(ground.g * 2.2, 0.0, 1.0);                                                // cinder
  w.xyz *= 1.0 - w.w * 0.85;

  // The verge beside the asphalt: packed fine gravel and dust.
  float verge = 1.0 - smoothstep(3.6, 6.2, vRoad + (lump - 0.5) * 1.6);
  w = mix(w, vec4(0.0, 0.75, 0.55, w.w * 0.3), verge);

  // Loose ash and cinder slide off steep ground, leaving rock and scree.
  float bare = smoothstep(0.14, 0.30, slope);
  w.z *= 1.0 - bare;
  w.w *= 1.0 - bare;
  w.y += bare * 0.4;

  // How fast the ground's coordinates change from one pixel to the next, for every reading below.
  vec3 changeX = dFdx(vWorld);
  vec3 changeY = dFdy(vWorld);
  mat2 wide = mat2(0.93, 0.37, -0.37, 0.93) * FAR_SCALE;
  vec2 uvFar = wide * vWorld.xz;
  vec2 wdx = wide * changeX.xz;
  vec2 wdy = wide * changeY.xz;
  float far = smoothstep(30.0, 260.0, dist);
  float mid = smoothstep(25.0, 90.0, dist) * 0.5;

  // Most places hold two or three of the four materials. The others are not read at all.
  Layer lava = NO_LAYER;
  Layer scree = NO_LAYER;
  Layer ash = NO_LAYER;
  Layer cinder = NO_LAYER;
  if (w.x > 0.004) {
    lava = readLayer(0.0, vWorld.xz / REPEAT_M.x, changeX.xz / REPEAT_M.x, changeY.xz / REPEAT_M.x, uvFar, wdx, wdy, far, mid);
  }
  if (w.y > 0.004) {
    scree = readLayer(1.0, vWorld.xz / REPEAT_M.y, changeX.xz / REPEAT_M.y, changeY.xz / REPEAT_M.y, uvFar, wdx, wdy, far, mid);
    if (verge > 0.004) {
      // Beside the road the gravel is finer. That is a second reading at a fixed, smaller size,
      // mixed in: changing the size of one reading from place to place would smear it.
      float fine = REPEAT_M.y * 0.45;
      Layer gravel = readLayer(1.0, vWorld.xz / fine, changeX.xz / fine, changeY.xz / fine, uvFar, wdx, wdy, far, mid);
      scree.albedo = mix(scree.albedo, gravel.albedo, verge);
      scree.bump = mix(scree.bump, gravel.bump, verge);
      scree.ao = mix(scree.ao, gravel.ao, verge);
      scree.rough = mix(scree.rough, gravel.rough, verge);
      scree.height = mix(scree.height, gravel.height, verge);
    }
  }
  if (w.z > 0.004) {
    ash = readLayer(2.0, vWorld.xz / REPEAT_M.z, changeX.xz / REPEAT_M.z, changeY.xz / REPEAT_M.z, uvFar, wdx, wdy, far, mid);
  }
  if (w.w > 0.004) {
    cinder = readLayer(3.0, vWorld.xz / REPEAT_M.w, changeX.xz / REPEAT_M.w, changeY.xz / REPEAT_M.w, uvFar, wdx, wdy, far, mid);
  }

  // On a slope a texture laid from above is stretched into streaks. Rock and scree are therefore
  // also laid from both sides, and the three views are mixed by how squarely each faces the
  // ground. Ash and cinder do not lie on ground steep enough to need it.
  vec3 facing = pow(abs(base), vec3(6.0));
  facing /= facing.x + facing.y + facing.z;
  vec2 sides = facing.xz * (1.0 - far);
  vec3 sideNormal = vec3(0.0);
  if (sides.x + sides.y > 0.02) {
    float top = 1.0 - sides.x - sides.y;
    Layer lavaX = readSide(0.0, vWorld.zy / REPEAT_M.x, changeX.zy / REPEAT_M.x, changeY.zy / REPEAT_M.x);
    Layer lavaZ = readSide(0.0, vWorld.xy / REPEAT_M.x, changeX.xy / REPEAT_M.x, changeY.xy / REPEAT_M.x);
    Layer screeX = readSide(1.0, vWorld.zy / REPEAT_M.y, changeX.zy / REPEAT_M.y, changeY.zy / REPEAT_M.y);
    Layer screeZ = readSide(1.0, vWorld.xy / REPEAT_M.y, changeX.xy / REPEAT_M.y, changeY.xy / REPEAT_M.y);
    lava.albedo = lava.albedo * top + lavaX.albedo * sides.x + lavaZ.albedo * sides.y;
    lava.ao = lava.ao * top + lavaX.ao * sides.x + lavaZ.ao * sides.y;
    lava.rough = lava.rough * top + lavaX.rough * sides.x + lavaZ.rough * sides.y;
    lava.height = lava.height * top + lavaX.height * sides.x + lavaZ.height * sides.y;
    scree.albedo = scree.albedo * top + screeX.albedo * sides.x + screeZ.albedo * sides.y;
    scree.ao = scree.ao * top + screeX.ao * sides.x + screeZ.ao * sides.y;
    scree.rough = scree.rough * top + screeX.rough * sides.x + screeZ.rough * sides.y;
    scree.height = scree.height * top + screeX.height * sides.x + screeZ.height * sides.y;
    vec2 bx = lavaX.bump * 1.25 + screeX.bump;
    vec2 bz = lavaZ.bump * 1.25 + screeZ.bump;
    sideNormal = (vec3(0.0, bx.y, bx.x) * sides.x + vec3(bz.x, bz.y, 0.0) * sides.y) * 0.5;
    lava.bump *= top;
    scree.bump *= top;
  }

  // Blend by height so stones stand through dust instead of fading into it.
  vec4 h = vec4(lava.height, scree.height, ash.height, cinder.height) * mix(1.0, 0.2, far) + w * 1.4;
  float top = max(max(h.x, h.y), max(h.z, h.w));
  vec4 b = max(h - (top - 0.22), 0.0) * step(0.004, w);
  b /= max(b.x + b.y + b.z + b.w, 1e-4);

  vec3 albedo = lava.albedo * uTint[0] * b.x + scree.albedo * uTint[1] * b.y
              + ash.albedo * uTint[2] * b.z + cinder.albedo * uTint[3] * b.w;
  vec2 bump = lava.bump * b.x * 1.25 + scree.bump * b.y + ash.bump * b.z * 0.8 + cinder.bump * b.w;
  float ao = lava.ao * b.x + scree.ao * b.y + ash.ao * b.z + cinder.ao * b.w;
  float rough = lava.rough * b.x + scree.rough * b.y + ash.rough * b.z + cinder.rough * b.w;

  // Broad colour variation: nothing natural is one colour for a hundred metres.
  float tone = fbm(vWorld.xz * 0.0031) * 0.6 + fbm(vWorld.xz * 0.027 + 7.0) * 0.4;
  albedo *= 0.72 + 0.56 * tone;
  albedo = mix(albedo, albedo * vec3(1.12, 1.0, 0.86), ground.b * 0.5);
  // Scree below a cinder cone carries its red.
  albedo = mix(albedo, albedo * vec3(1.3, 0.82, 0.7), ground.g * bare * 0.6);
  // Younger lava is darker and greyer than the weathered ground around it. Flows are tongues
  // running downhill, here drawn from the baked flow map and from broad patches.
  float flows = clamp(ground.r * 1.2 + smoothstep(0.52, 0.68, fbm(vWorld.xz * 0.0019 + 3.0)) * 0.8, 0.0, 1.0);
  albedo = mix(albedo, vec3(dot(albedo, vec3(0.33))) * vec3(0.42, 0.42, 0.45), flows * 0.85 * (1.0 - verge));
  // A dark wet band where the sea reaches.
  float wet = 1.0 - smoothstep(0.6, 2.6, vWorld.y);
  albedo *= 1.0 - wet * 0.45;
  rough = mix(rough, 0.35, wet * 0.6);

  // Texture bumps are measured with x east and y north; fold them onto the ground normal.
  vec3 N = base + vec3(bump.x, 0.0, -bump.y) * mix(0.95, 0.5, far);
  N += sideNormal * (b.x + b.y);
  N = normalize(N);

  float shadow = min(farShadow(islandUv), nearShadow(vWorld, base));
  // Bare ground is matt: without this floor, slopes seen towards the sun take on a sheen like wet sand.
  vec3 colour = shade(albedo, clamp(rough, 0.82, 1.0), 0.02, N, V, shadow, ao, light.a);
  gl_FragColor = vec4(applyHaze(colour, vWorld), 1.0);
}
`;

// ------------------------------------------------------------------------------------ road

export const ROAD_VERTEX = /* glsl */ `
attribute vec3 aAlong;   // direction of travel
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vAlong;
varying vec2 vRoadUv;   // x: metres from the centreline, y: metres along the road

void main() {
  vWorld = position;
  vNormal = normal;
  vAlong = aAlong;
  vRoadUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

export const ROAD_FRAGMENT = /* glsl */ `
${COMMON}

uniform sampler2D uLight;
uniform sampler2D uRoadAlbedo;
uniform sampler2D uRoadNormal;
uniform sampler2D uRoadArh;
uniform vec4 uIsland;
uniform float uHalfWidth;

varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vAlong;
varying vec2 vRoadUv;

float band(float x, float centre, float halfWidth) {
  float d = abs(x - centre) - halfWidth;
  float aa = max(fwidth(x), 1e-4);
  return 1.0 - smoothstep(-aa, aa, d);
}

void main() {
  float x = vRoadUv.x;
  float s = vRoadUv.y;

  // A broken edge: asphalt never ends in a ruled line.
  float sideSeed = x > 0.0 ? 3.0 : 11.0;
  float edge = uHalfWidth + (fbm(vec2(s * 0.35, sideSeed)) - 0.5) * 0.16
             + (fbm(vec2(s * 4.0, sideSeed + x * 3.0)) - 0.5) * 0.07;
  if (abs(x) > edge) discard;

  vec3 V = normalize(cameraPosition - vWorld);
  float dist = length(cameraPosition - vWorld);
  vec2 islandUv = (vWorld.xz - uIsland.xy) * uIsland.zw;
  vec4 light = texture(uLight, islandUv);

  vec2 uv = vec2(x, s) / 2.6;
  vec2 uvWide = mat2(0.8, 0.6, -0.6, 0.8) * vec2(x, s) / 23.0;
  vec3 albedo = texture(uRoadAlbedo, uv).rgb * mix(vec3(1.0), texture(uRoadAlbedo, uvWide).rgb * 3.4, 0.45);
  vec3 arh = texture(uRoadArh, uv).rgb;
  vec3 normalMap = texture(uRoadNormal, uv).xyz * 2.0 - 1.0;
  vec2 bump = normalMap.xy;
  // Grit too fine for a pixel is put back as roughness, so low sun does not sparkle on the road.
  float rough = sqrt(arh.g * arh.g + clamp(1.0 - length(normalMap), 0.0, 1.0) * 0.6);

  // Years of tyres polish two tracks per lane.
  float lane = abs(x) - uHalfWidth * 0.5;
  float track = exp(-pow((abs(lane) - 0.78) / 0.26, 2.0));
  float worn = fbm(vec2(x * 0.7, s * 0.05)) * 0.5 + fbm(vec2(x * 2.0, s * 0.6)) * 0.5;
  albedo *= 1.0 - track * 0.10;
  rough -= track * 0.10;
  // Patches of older and newer surface, and dust near the edges.
  albedo *= 0.86 + 0.3 * worn;
  float dusty = smoothstep(uHalfWidth - 0.9, uHalfWidth, abs(x) + (worn - 0.5) * 0.5);
  albedo = mix(albedo, vec3(0.19, 0.165, 0.14), dusty * 0.55);
  rough = mix(rough, 0.95, dusty * 0.6);

  // Paint: solid lines near the edges, a dashed one in the middle, all worn through in places.
  float edgeLine = band(abs(x), uHalfWidth - 0.32, 0.06);
  float centreLine = band(x, 0.0, 0.055) * step(fract(s / 12.0), 0.25);
  float paintLeft = smoothstep(0.30, 0.52, worn + arh.b * 0.45 - track * 0.25);
  float paint = max(edgeLine, centreLine) * paintLeft;
  albedo = mix(albedo, vec3(0.62, 0.61, 0.57) * (0.8 + 0.3 * arh.b), paint);
  rough = mix(rough, 0.62, paint);

  // Road-space bumps onto the world: x across the road, y along it.
  vec3 up = normalize(vNormal);
  vec3 along = normalize(vAlong);
  vec3 across = normalize(cross(along, up));
  vec3 N = normalize(up + (across * bump.x + along * bump.y) * mix(0.8, 0.35, smoothstep(10.0, 120.0, dist)));

  float shadow = min(farShadow(islandUv), nearShadow(vWorld, up));
  vec3 colour = shade(albedo * 0.82, clamp(rough, 0.45, 1.0), 0.04, N, V, shadow, arh.r, light.a);
  gl_FragColor = vec4(applyHaze(colour, vWorld), 1.0);
}
`;

// ------------------------------------------------------------------------------------ sea

export const SEA_VERTEX = /* glsl */ `
varying vec3 vWorld;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const SEA_FRAGMENT = /* glsl */ `
${COMMON}

varying vec3 vWorld;

// Slope of a field of moving ripples, from two layers of noise drifting in different directions.
vec2 ripple(vec2 p, float scale, vec2 drift) {
  vec2 q = p * scale + drift * uTime;
  float e = 0.35;
  float c = fbm(q);
  return vec2(fbm(q + vec2(e, 0.0)) - c, fbm(q + vec2(0.0, e)) - c) / e;
}

void main() {
  vec3 V = cameraPosition - vWorld;
  float dist = length(V);
  V /= dist;

  // Ripples smaller than a pixel cannot be drawn as slopes; they turn into roughness instead.
  float footprint = max(length(fwidth(vWorld.xz)), 1e-3);
  float fine = 1.0 - smoothstep(0.15, 1.5, footprint);
  float coarse = 1.0 - smoothstep(1.2, 12.0, footprint);
  float swell = 1.0 - smoothstep(12.0, 120.0, footprint);
  vec2 slope = ripple(vWorld.xz, 0.9, vec2(0.21, 0.13)) * 0.10 * fine
             + ripple(vWorld.xz, 0.11, vec2(0.05, -0.03)) * 0.14 * coarse
             + ripple(vWorld.xz, 0.013, vec2(0.006, 0.004)) * 0.07 * swell;
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  // Wind does not blow evenly: the sea shows broad smoother and rougher patches.
  float gust = fbm(vWorld.xz * 0.00045 + vec2(uTime * 0.004, 0.0));
  float rough = mix(0.34, 0.07, fine) * (0.65 + 0.7 * gust);

  float NoV = max(dot(N, V), 1e-3);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
  // Unresolved waves tilt the surface, which stops the horizon from becoming a perfect mirror.
  fresnel = mix(fresnel, 0.02 + 0.6 * (fresnel - 0.02), 1.0 - coarse);

  vec3 R = reflect(-V, N);
  R.y = abs(R.y) + 0.02;
  // The sun itself is left out here; its reflection is the glitter below.
  vec3 mirrored = min(skyRadiance(normalize(R), 1.5 + rough * 9.0), vec3(3.0));

  // Light that went into the water and came back: deep blue-green, a little brighter towards the sun.
  vec3 body = vec3(0.010, 0.036, 0.055) * skyIrradiance(vec3(0.0, 1.0, 0.0)) / PI * 4.0;

  // The sun's glitter path.
  float a = rough * rough;
  vec3 H = normalize(V + uSunDir);
  float NoL = max(dot(N, uSunDir), 0.0);
  float glitter = ggxD(max(dot(N, H), 0.0), a) * ggxV(NoV, NoL, a) * NoL
                * (0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0));

  vec3 colour = mix(body, mirrored, fresnel) + uSunLight * glitter;
  gl_FragColor = vec4(applyHaze(colour, vWorld), 1.0);
}
`;

// ------------------------------------------------------------------------------------ sky

export const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;

void main() {
  vDir = position;
  vec4 clip = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = clip.xyww;   // always at the far plane
}
`;

export const SKY_FRAGMENT = /* glsl */ `
${COMMON}

varying vec3 vDir;

void main() {
  vec3 dir = normalize(vDir);
  // The sky has no ground; below the horizon, continue the haze so nothing shows through gaps.
  vec3 sky = skyRadiance(vec3(dir.x, max(dir.y, 0.0), dir.z), 0.0);
  // The sun's own disc, half a degree across. Far brighter than anything else; the finish turns
  // that into glow and glare.
  float fromSun = acos(clamp(dot(dir, uSunDir), -1.0, 1.0));
  sky += uSunLight * 1400.0 * (1.0 - smoothstep(0.0042, 0.0052, fromSun));
  gl_FragColor = vec4(sky, 1.0);
}
`;

// ------------------------------------------------------------------------------------ rocks and edge blocks

export const PROP_VERTEX = /* glsl */ `
attribute float aSeed;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vLocal;
varying float vSeed;

void main() {
  vec4 world = instanceMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(mat3(instanceMatrix) * normal);
  vLocal = position;
  vSeed = aSeed;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const ROCK_FRAGMENT = /* glsl */ `
${COMMON}

uniform sampler2D uLight;
uniform sampler2DArray uAlbedo;
uniform sampler2DArray uNormal;
uniform sampler2DArray uArh;
uniform vec4 uIsland;
uniform vec3 uTint[4];

varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vLocal;
varying float vSeed;

void main() {
  vec3 n = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec4 light = texture(uLight, (vWorld.xz - uIsland.xy) * uIsland.zw);

  // The lava texture laid on from three sides, each rock starting at its own place in it.
  vec3 facing = pow(abs(n), vec3(5.0));
  facing /= facing.x + facing.y + facing.z;
  vec3 p = vWorld / 1.9 + vSeed * 17.0;
  vec3 albedo = texture(uAlbedo, vec3(p.zy, 0.0)).rgb * facing.x
              + texture(uAlbedo, vec3(p.xz, 0.0)).rgb * facing.y
              + texture(uAlbedo, vec3(p.xy, 0.0)).rgb * facing.z;
  vec3 arh = texture(uArh, vec3(p.zy, 0.0)).rgb * facing.x
           + texture(uArh, vec3(p.xz, 0.0)).rgb * facing.y
           + texture(uArh, vec3(p.xy, 0.0)).rgb * facing.z;
  vec2 bx = texture(uNormal, vec3(p.zy, 0.0)).xy * 2.0 - 1.0;
  vec2 by = texture(uNormal, vec3(p.xz, 0.0)).xy * 2.0 - 1.0;
  vec2 bz = texture(uNormal, vec3(p.xy, 0.0)).xy * 2.0 - 1.0;
  vec3 N = normalize(n + (vec3(0.0, bx.y, bx.x) * facing.x + vec3(by.x, 0.0, -by.y) * facing.y + vec3(bz.x, bz.y, 0.0) * facing.z) * 0.9);

  // No two rocks are the same shade, and dust settles on their tops and around their feet.
  // Weathered basalt is brown-grey, a good deal lighter than a fresh break.
  albedo = albedo * vec3(2.3, 2.05, 1.85) * uTint[0] * (0.6 + 0.8 * fract(vSeed * 7.31)) + vec3(0.012, 0.010, 0.008);
  vec3 dust = uTint[2] * 0.5;
  float dusty = smoothstep(0.55, 0.95, n.y) * 0.45 + smoothstep(-0.1, -0.45, vLocal.y) * 0.6;
  albedo = mix(albedo, dust, clamp(dusty, 0.0, 0.8));

  float shadow = min(farShadow((vWorld.xz - uIsland.xy) * uIsland.zw), nearShadow(vWorld, n));
  // Where a rock meets the ground, little sky reaches it.
  float contact = mix(0.45, 1.0, smoothstep(-0.45, 0.1, vLocal.y));
  vec3 colour = shade(albedo, clamp(arh.g, 0.6, 1.0), 0.035, N, V, shadow, arh.r * contact, light.a);
  gl_FragColor = vec4(applyHaze(colour, vWorld), 1.0);
}
`;

export const BLOCK_FRAGMENT = /* glsl */ `
${COMMON}

uniform sampler2D uLight;
uniform vec4 uIsland;

varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vLocal;
varying float vSeed;

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  vec4 light = texture(uLight, (vWorld.xz - uIsland.xy) * uIsland.zw);

  // White paint over concrete: chipped at the corners, stained by rain, splashed with dirt low down.
  vec3 q = vLocal * 34.0 + vSeed * 31.0;
  float grain = fbm(q.xy + q.z) * 0.6 + fbm(q.zy * 2.3 - q.x) * 0.4;
  // How close to an edge: the second-largest of the three distances from the centre, each as a share of the half-size.
  vec3 reach = abs(vLocal) / vec3(0.21, 0.24, 0.21);
  float second = reach.x + reach.y + reach.z - max(max(reach.x, reach.y), reach.z) - min(min(reach.x, reach.y), reach.z);
  float corner = smoothstep(0.82, 0.97, second);
  // Paint wears through at the corners and edges, hardly anywhere else.
  float paint = 1.0 - corner * smoothstep(0.35, 0.6, grain) - smoothstep(0.78, 0.9, grain) * 0.5;
  vec3 concrete = vec3(0.30, 0.285, 0.26) * (0.75 + 0.5 * grain);
  vec3 white = vec3(0.62, 0.61, 0.57) * (0.92 + 0.16 * grain);
  vec3 albedo = mix(concrete, white, paint);
  float streak = fbm(vec2((vLocal.x + vLocal.z) * 26.0 + vSeed * 9.0, vLocal.y * 3.0));
  albedo *= 1.0 - smoothstep(0.5, 0.8, streak) * 0.22 * (1.0 - step(0.9, N.y));
  float splash = smoothstep(-0.05, -0.24, vLocal.y) * (0.5 + 0.5 * grain);
  albedo = mix(albedo, vec3(0.17, 0.145, 0.125), splash * 0.7);

  float shadow = min(farShadow((vWorld.xz - uIsland.xy) * uIsland.zw), nearShadow(vWorld, N));
  float contact = mix(0.55, 1.0, smoothstep(-0.24, 0.0, vLocal.y));
  vec3 colour = shade(albedo, 0.82, 0.04, N, V, shadow, contact, light.a);
  gl_FragColor = vec4(applyHaze(colour, vWorld), 1.0);
}
`;

// ------------------------------------------------------------------------------------ the sky, worked out

const glsl = (value: number): string => (Number.isInteger(value) ? `${value}.0` : String(value));
const vec3 = (value: readonly number[]): string => `vec3(${value.map(glsl).join(", ")})`;

export const SKY_BAKE_VERTEX = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * Draws the whole sky, equirectangular, for one position of the sun. The same sums as
 * `skyRadiance` in atmosphere.ts, from the same constants. Below the horizon it mirrors the sky
 * above, so that blurred readings near the horizon do not pick up darkness.
 */
export const SKY_BAKE_FRAGMENT = /* glsl */ `
#define PI 3.141592653589793
uniform vec3 uSunDir;
varying vec2 vUv;

const float R = ${glsl(AIR.planetRadiusM)};
const float TOP = ${glsl(AIR.topM)};
const float OBSERVER = ${glsl(AIR.observerM)};
const vec3 RAYLEIGH = ${vec3(AIR.rayleigh)};
const float RAYLEIGH_SCALE = ${glsl(AIR.rayleighScaleM)};
const float MIE_SCATTER = ${glsl(AIR.mieScatter)};
const float MIE_EXTINCTION = ${glsl(AIR.mieExtinction)};
const float MIE_SCALE = ${glsl(AIR.mieScaleM)};
const float MIE_G = ${glsl(AIR.mieG)};
const vec3 OZONE = ${vec3(AIR.ozone)};
const float OZONE_CENTRE = ${glsl(AIR.ozoneCentreM)};
const float OZONE_HALF_WIDTH = ${glsl(AIR.ozoneHalfWidthM)};
const vec3 SUN = ${vec3(AIR.sun)};
const float MULTIPLE = ${glsl(AIR.multiple)};
const float HORIZON_SHARE = ${glsl(AIR.horizonShare)};
const vec3 ZENITH_LIFT = ${vec3(AIR.zenithLift)};
const float LIFT_CURVE = ${glsl(AIR.liftCurve)};
const float LOWEST_LOOK = ${glsl(AIR.lowestLook)};
const int VIEW_STEPS = ${AIR.viewSteps};
const int LIGHT_STEPS = ${AIR.lightSteps};

// Height above the ground of the point t metres along a ray that starts h0 up, at an angle whose
// cosine from the vertical is cosUp. Written so that the planet's radius cancels before rounding.
float heightAt(float h0, float cosUp, float t) {
  float d = h0 * (2.0 * R + h0) + t * t + 2.0 * (R + h0) * t * cosUp;
  return d / (sqrt(R * R + d) + R);
}

float toTop(float h0, float cosUp) {
  float r0 = R + h0;
  float b = r0 * cosUp;
  return -b + sqrt(max(b * b + (TOP - r0) * (TOP + r0), 0.0));
}

// Air, haze and ozone at a height, relative to sea level.
vec3 densities(float h) {
  return vec3(exp(-h / RAYLEIGH_SCALE), exp(-h / MIE_SCALE), max(1.0 - abs(h - OZONE_CENTRE) / OZONE_HALF_WIDTH, 0.0));
}

vec3 through(vec3 depth) {
  return exp(-(RAYLEIGH * depth.x + vec3(MIE_EXTINCTION) * depth.y + OZONE * depth.z));
}

void main() {
  float azimuth = (vUv.x - 0.5) * 2.0 * PI;
  float cosUp = max(sin(abs(0.5 - vUv.y) * PI), LOWEST_LOOK);
  float across = sqrt(1.0 - cosUp * cosUp);
  vec3 dir = vec3(sin(azimuth) * across, cosUp, -cos(azimuth) * across);
  float mu = dot(dir, uSunDir);
  float phaseR = (3.0 / (16.0 * PI)) * (1.0 + mu * mu) + MULTIPLE / (4.0 * PI);
  float phaseM = (1.0 - MIE_G * MIE_G) / (4.0 * PI * pow(1.0 + MIE_G * MIE_G - 2.0 * MIE_G * mu, 1.5)) + MULTIPLE / (4.0 * PI);

  float len = toTop(OBSERVER, cosUp);
  float r0 = R + OBSERVER;
  vec3 sum = vec3(0.0);
  vec3 passed = vec3(0.0);
  float before = 0.0;
  for (int i = 0; i < VIEW_STEPS; i++) {
    float share = float(i + 1) / float(VIEW_STEPS);
    float end = len * share * share;
    float dt = end - before;
    float t = before + dt * 0.5;
    before = end;
    float h = heightAt(OBSERVER, cosUp, t);
    vec3 density = densities(h);
    vec3 half_ = passed + density * dt * 0.5;
    passed += density * dt;
    float sunCosUp = ((r0 + t * cosUp) * uSunDir.y + t * (dir.x * uSunDir.x + dir.z * uSunDir.z)) / (R + h);
    float sunLen = toTop(h, sunCosUp);
    float sunDt = sunLen / float(LIGHT_STEPS);
    vec3 toSun = vec3(0.0);
    for (int j = 0; j < LIGHT_STEPS; j++) {
      toSun += densities(heightAt(h, sunCosUp, (float(j) + 0.5) * sunDt)) * sunDt;
    }
    sum += through(half_ + toSun) * (RAYLEIGH * density.x * phaseR + vec3(MIE_SCATTER) * density.y * phaseM) * dt;
  }
  vec3 sky = sum * SUN * (vec3(HORIZON_SHARE) + ZENITH_LIFT * pow(cosUp, LIFT_CURVE));
  gl_FragColor = vec4(sky, 1.0);
}
`;
