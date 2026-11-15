// GLSL for the world. Every surface shares one lighting model and one haze function, so the
// terrain, the road and the sea agree with each other and with the sky.
//
// All shaders write linear, scene-referred colour. Tone mapping happens once, at the end of the frame.

/** Lighting, sky lookups and haze. Included by every fragment shader. */
export const COMMON = /* glsl */ `
#define PI 3.141592653589793

uniform vec3 uSunDir;      // unit vector towards the sun
uniform vec3 uSunLight;    // light arriving on a surface that faces the sun
uniform vec3 uSh[9];       // the sky's light as spherical harmonics, in the sky image's frame
uniform vec2 uSkyTurn;     // cos and sin of the angle between the world and the sky image
uniform sampler2D uSky;    // the sky image, equirectangular
uniform vec3 uHaze;        // x: density at sea level (1/m), y: 1 / scale height (1/m), z: strength
uniform float uTime;
uniform sampler2D uShadowMap;   // depth seen from the sun, around the camera
uniform mat4 uShadowMatrix;     // world -> shadow map texture space
uniform float uShadowRange;     // metres from the camera that the shadow map covers

// Sun shadow near the camera, from the shadow map. 1 where the sun reaches.
// The baked island shadow covers everything; this adds what it is too coarse to hold:
// the shadows of road cuttings, banks and boulders.
float nearShadow(vec3 worldPos, vec3 normal) {
  float dist = length(worldPos - cameraPosition);
  if (dist > uShadowRange) return 1.0;
  // Step off the surface a little so it does not shadow itself at this low sun.
  vec4 p = uShadowMatrix * vec4(worldPos + normal * 0.22, 1.0);
  vec3 q = p.xyz / p.w;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0 || q.z > 1.0) return 1.0;
  vec2 texel = 1.0 / vec2(textureSize(uShadowMap, 0));
  float lit = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      float depth = texture(uShadowMap, q.xy + vec2(float(x), float(y)) * texel * 1.5).r;
      lit += step(q.z - 0.0009, depth);
    }
  }
  return mix(lit / 9.0, 1.0, smoothstep(uShadowRange * 0.75, uShadowRange, dist));
}

// World direction -> direction in the sky image's frame.
vec3 toSky(vec3 d) {
  return vec3(uSkyTurn.x * d.x + uSkyTurn.y * d.z, d.y, uSkyTurn.x * d.z - uSkyTurn.y * d.x);
}

vec3 skyRadiance(vec3 worldDir, float lod) {
  vec3 d = toSky(worldDir);
  vec2 uv = vec2(atan(d.x, -d.z) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) / PI);
  return textureLod(uSky, uv, lod).rgb;
}

// Light from the whole sky falling on a surface with normal n (Ramamoorthi and Hanrahan).
vec3 skyIrradiance(vec3 n) {
  vec3 d = toSky(n);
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

float fbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * valueNoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    amp *= 0.5;
  }
  return sum;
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

uniform sampler2D uLight;    // RG: normal (east, south), B: sun shadow, A: sky visibility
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

Layer readLayer(float layer, vec2 uvNear, vec2 uvFar, float far, float mid) {
  Layer l;
  vec3 arh = texture(uArh, vec3(uvNear, layer)).rgb;
  vec3 colourNear = texture(uAlbedo, vec3(uvNear, layer)).rgb;
  // The wide sample is read blurred: it gives patches of lighter and darker ground at the scale
  // of tens of metres without drawing stones the size of houses.
  vec3 colourFar = texture(uAlbedo, vec3(uvFar, layer), 2.5).rgb;
  vec3 colourMean = textureLod(uAlbedo, vec3(uvNear, layer), 9.0).rgb;
  vec2 bumpNear = texture(uNormal, vec3(uvNear, layer)).xy * 2.0 - 1.0;
  vec2 bumpFar = texture(uNormal, vec3(uvFar, layer), 2.0).xy * 2.0 - 1.0;
  vec3 variation = colourFar / max(colourMean, vec3(0.02));
  // In the middle distance the repeat would show as a grid of dots. A second copy, larger and
  // turned, is mixed in there so no single repeat is left standing.
  vec3 colourMid = texture(uAlbedo, vec3(mat2(0.6, 0.8, -0.8, 0.6) * uvNear * 0.27, layer)).rgb;
  colourNear = mix(colourNear, colourMid, mid);
  // Far away one repeat covers less than a pixel and only its average colour is left.
  l.albedo = mix(colourNear, colourMean, far) * mix(vec3(1.0), variation, 0.55);
  l.bump = mix(bumpNear, vec2(0.0), far) + bumpFar * 0.3;
  l.ao = mix(arh.r, 1.0, far * 0.7);
  l.rough = arh.g;
  l.height = arh.b;
  return l;
}

void main() {
  // The sea is drawn first and without depth, so ground under it must not be drawn at all.
  if (vWorld.y < 0.0) discard;
  vec2 islandUv = (vWorld.xz - uIsland.xy) * uIsland.zw;
  vec4 light = texture(uLight, islandUv);
  vec4 ground = texture(uGround, islandUv);

  vec3 V = cameraPosition - vWorld;
  float dist = length(V);
  V /= dist;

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
  w.w *= 1.0 - bare * 0.7;
  w.y += bare * 0.4;

  vec2 uvFar = mat2(0.93, 0.37, -0.37, 0.93) * vWorld.xz * FAR_SCALE;
  float far = smoothstep(30.0, 260.0, dist);

  float mid = smoothstep(25.0, 90.0, dist) * 0.5;
  Layer lava = readLayer(0.0, vWorld.xz / REPEAT_M.x, uvFar, far, mid);
  Layer scree = readLayer(1.0, vWorld.xz / (REPEAT_M.y * mix(1.0, 0.45, verge)), uvFar, far, mid);
  Layer ash = readLayer(2.0, vWorld.xz / REPEAT_M.z, uvFar, far, mid);
  Layer cinder = readLayer(3.0, vWorld.xz / REPEAT_M.w, uvFar, far, mid);

  // On steep ground a texture laid from above is stretched into streaks. There, rock and scree
  // are laid from the side instead. Ash and cinder do not lie on ground that steep.
  // Only where the ground is steeper than 45 degrees does the side view beat the view from above.
  // The switch is kept narrow: half of each view at once looks like a double exposure.
  float side = smoothstep(0.36, 0.44, slope) * (1.0 - far);
  bool faceX = abs(base.x) > abs(base.z);
  vec2 sideBump = vec2(0.0);
  if (side > 0.001) {
    vec2 uvSide = faceX ? vWorld.zy : vWorld.xy;
    Layer lavaSide = readLayer(0.0, uvSide / REPEAT_M.x, uvFar, far, mid);
    Layer screeSide = readLayer(1.0, uvSide / REPEAT_M.y, uvFar, far, mid);
    lava.albedo = mix(lava.albedo, lavaSide.albedo, side);
    lava.ao = mix(lava.ao, lavaSide.ao, side);
    lava.rough = mix(lava.rough, lavaSide.rough, side);
    lava.height = mix(lava.height, lavaSide.height, side);
    scree.albedo = mix(scree.albedo, screeSide.albedo, side);
    scree.ao = mix(scree.ao, screeSide.ao, side);
    scree.rough = mix(scree.rough, screeSide.rough, side);
    scree.height = mix(scree.height, screeSide.height, side);
    sideBump = lavaSide.bump * 1.25 + screeSide.bump;   // weighted below with the materials' shares
    lava.bump *= 1.0 - side;
    scree.bump *= 1.0 - side;
  }

  // Blend by height so stones stand through dust instead of fading into it.
  vec4 h = vec4(lava.height, scree.height, ash.height, cinder.height) * mix(1.0, 0.2, far) + w * 1.4;
  float top = max(max(h.x, h.y), max(h.z, h.w));
  vec4 b = max(h - (top - 0.22), 0.0) * step(0.001, w);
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
  // Younger lava is darker and greyer than the weathered ground around it. Flows are tongues
  // running downhill, here drawn from the baked flow map and from broad patches.
  float flows = clamp(ground.r * 1.2 + smoothstep(0.52, 0.68, fbm(vWorld.xz * 0.0019 + 3.0)) * 0.8, 0.0, 1.0);
  albedo = mix(albedo, vec3(dot(albedo, vec3(0.33))) * vec3(0.52, 0.52, 0.55), flows * 0.75 * (1.0 - verge));
  // A dark wet band where the sea reaches.
  float wet = 1.0 - smoothstep(0.6, 2.6, vWorld.y);
  albedo *= 1.0 - wet * 0.45;
  rough = mix(rough, 0.35, wet * 0.6);

  // Texture bumps are measured with x east and y north; fold them onto the ground normal.
  vec3 N = base + vec3(bump.x, 0.0, -bump.y) * mix(0.95, 0.5, far);
  vec2 sb = sideBump * side * (b.x + b.y) * 0.5;
  N += faceX ? vec3(0.0, sb.y, sb.x) : vec3(sb.x, sb.y, 0.0);
  N = normalize(N);

  float shadow = min(light.b, nearShadow(vWorld, base));
  vec3 colour = shade(albedo, clamp(rough, 0.55, 1.0), 0.035, N, V, shadow, ao, light.a);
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
  vec2 bump = texture(uRoadNormal, uv).xy * 2.0 - 1.0;
  float rough = arh.g;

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

  float shadow = min(light.b, nearShadow(vWorld, up));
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
  // The image has no ground; below the horizon, continue the haze so nothing shows through gaps.
  vec3 sky = skyRadiance(vec3(dir.x, max(dir.y, 0.0), dir.z), 0.0);
  gl_FragColor = vec4(sky, 1.0);
}
`;
