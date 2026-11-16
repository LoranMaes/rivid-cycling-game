// GLSL for the plants. One vertex shader and one fragment shader serve both ways a plant is
// drawn: as its own shape close by, and as three flat pictures of itself further off (with
// FLORA_CARD defined). The fragment shader lights them with the land's own functions (COMMON), so
// a plant stands in the same sun, sky, shadow, haze, lamp and rain as the ground it grows in.

import { CLOUD_FIELD } from "./clouds";
import { COMMON } from "./shaders";

export const FLORA_VERTEX = /* glsl */ `
// One of each per plant.
attribute vec4 aPlace;    // xyz: where its foot is, w: its size, in times the model's own
attribute vec4 aLook;     // x: which way it faces (radians), yz: the ground's normal under it (east, south), w: a number of its own, 0 to 1
attribute vec2 aKind;     // x: its kind's row in the tables below, y: how lush the place is, 0 to 1

#ifdef FLORA_CARD
attribute vec3 aCorner;   // x: which picture (0 and 1 stand crossed, 2 lies flat), yz: where on it, 0 to 1 each way
#else
attribute vec4 aShade;    // xyz: the corner's normal, w: how much sky it sees from inside the plant
#endif

uniform sampler2D uKinds;   // per kind: its box, its texture, its stem, where its pictures are (floraFormat.ts, kindTable)
uniform sampler2D uLooks;   // per kind: the distances it changes at, and how it leans, sways and is shaded (flora.ts, lookTable)
uniform sampler2D uLight;   // the island's light map; A: how much sky the place sees
uniform vec4 uIsland;       // minX, minZ, 1 / sizeX, 1 / sizeZ
uniform vec3 uEye;          // where the rider's eye is: not cameraPosition, which in the shadow pass is the sun's
uniform vec4 uWind;         // xy: the direction the wind blows towards (east, south), z: its speed (m/s), w: time (s)

// Whether the sun reaches the place a plant stands in, past the land far off and the clouds, is
// the same for the whole plant, so it is worked out here once per corner and not for every pixel
// of every leaf. These are the land's own uniforms and the land's own sums (shaders.ts,
// farShadow and sunShadow): if those change, this must follow.
uniform vec3 uSunDir;
uniform vec3 uKeyLight;
uniform sampler2D uHorizonA;
uniform sampler2D uHorizonB;
uniform vec4 uHorizonPickA;
uniform vec4 uHorizonPickB;
uniform float uHorizonMix;
uniform float uSunElevation;
uniform sampler2D uNoise;
${CLOUD_FIELD}

float sunReaches(vec2 islandUv, vec3 place) {
  if (uKeyLight.r + uKeyLight.g + uKeyLight.b <= 0.0) return 0.0;
  float stored = mix(dot(texture(uHorizonA, islandUv), uHorizonPickA), dot(texture(uHorizonB, islandUv), uHorizonPickB), uHorizonMix);
  float horizon = stored * stored * 1.5707963;
  return smoothstep(horizon - 0.012, horizon + 0.012, uSunElevation) * cloudShadow(place, uSunDir);
}

varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec4 vShade;    // x: sky seen from inside the plant, y: sky seen by the place, z: how much of it is there (the fade), w: metres above its foot
varying vec4 vTone;     // x: how lush, y: its own number, z: which leaf texture, w: roughness
varying vec4 vCentre;   // xyz: the middle of the plant, for shading it as one round thing, w: how far to do so
varying vec4 vLeaf;     // x: how far towards straw it dries, y: how much light passes through its leaves, z: what its colour is multiplied by, w: how much of the sun reaches the place

void main() {
  int row = int(aKind.x + 0.5);
  vec4 low = texelFetch(uKinds, ivec2(0, row), 0);     // xyz: low corner of its box, w: its height
  vec4 high = texelFetch(uKinds, ivec2(1, row), 0);    // xyz: high corner, w: leaf texture
  vec4 stem = texelFetch(uKinds, ivec2(2, row), 0);    // xy: where the stem stands (x, z), z: height of the top picture, w: roughness
  vec4 reach = texelFetch(uLooks, ivec2(0, row), 0);   // pictures come in from x to y; shape gone by z; pictures go from w...
  vec4 manner = texelFetch(uLooks, ivec2(1, row), 0);  // ...to x; y: lean with the ground, z: sway, w: dry
  vec4 shading = texelFetch(uLooks, ivec2(2, row), 0); // x: round, y: thin, z: tone

  vec3 foot = aPlace.xyz;
  float size = aPlace.w;
  float dist = distance(foot, uEye);

#ifdef FLORA_CARD
  vec4 picture = texelFetch(uKinds, ivec2(3 + int(aCorner.x + 0.5), row), 0);
  vec3 local;
  if (aCorner.x < 0.5) local = vec3(mix(low.x, high.x, aCorner.y), mix(low.y, high.y, aCorner.z), stem.y);
  else if (aCorner.x < 1.5) local = vec3(stem.x, mix(low.y, high.y, aCorner.z), mix(low.z, high.z, aCorner.y));
  else local = vec3(mix(low.x, high.x, aCorner.y), stem.z, mix(low.z, high.z, 1.0 - aCorner.z));
  vUv = picture.xy + picture.zw * vec2(aCorner.y, 1.0 - aCorner.z);
  vec3 normal0 = vec3(0.0, 1.0, 0.0);
  float fade = smoothstep(reach.x, reach.y, dist) * (1.0 - smoothstep(reach.w, manner.x, dist));
  // The flat picture is for looking down on a plant, the standing ones for looking across at it.
  // Something that lies flat on the ground is nothing but its flat picture, from anywhere.
  float steep = abs(uEye.y - foot.y - low.w * size * 0.5) / max(dist, 0.1);
  float lying = clamp(((high.x - low.x) / max(high.y - low.y, 1e-3) - 1.5) / 1.5, 0.0, 1.0);
  fade *= aCorner.x > 1.5 ? max(lying, smoothstep(0.1, 0.35, steep)) : 1.0 - smoothstep(0.75, 0.95, steep);
  vShade.x = 1.0;
#else
  vec3 local = position;
  vUv = uv;
  vec3 normal0 = aShade.xyz;
  float fade = 1.0 - smoothstep(reach.y, reach.z, dist);
  vShade.x = aShade.w;
#endif

  if (fade <= 0.0) {
    // Not there at all from this distance: put it where nothing is drawn.
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Stand it on its stem, turn it to face its own way, and lean it with the ground.
  local.xz -= stem.xy;
  float c = cos(aLook.x);
  float s = sin(aLook.x);
  vec3 p = vec3(c * local.x + s * local.z, local.y, c * local.z - s * local.x) * size;
  vec3 n = vec3(c * normal0.x + s * normal0.z, normal0.y, c * normal0.z - s * normal0.x);
  vec3 ground = vec3(aLook.y, sqrt(max(1.0 - dot(aLook.yz, aLook.yz), 0.05)), aLook.z);
  vec3 up = normalize(mix(vec3(0.0, 1.0, 0.0), ground, manner.y));
  vec3 east = normalize(vec3(up.y, -up.x, 0.0));
  vec3 south = cross(east, up);
  p = east * p.x + up * p.y + south * p.z;
  n = east * n.x + up * n.y + south * n.z;
  vec3 world = foot + p;

  // The wind: the whole plant leans with it and swings as gusts pass over, most at its tip, and
  // its leaves shiver. There is a little of this even in still air.
  float height = low.w * size;
  float tip = clamp(local.y / max(low.w, 1e-3), 0.0, 1.0);
  float bend = tip * tip * manner.z * height;
  float speed = uWind.z;
  float phase = dot(foot.xz, uWind.xy) * 0.21 - uWind.w * (0.9 + 0.12 * speed) + aLook.w * 6.2832;
  float gust = sin(phase) * 0.6 + sin(phase * 2.3 + 1.7) * 0.4;
  vec2 push = uWind.xy * ((0.035 + 0.018 * speed) * (0.45 + 0.55 * speed / (speed + 3.0)) + gust * (0.012 + 0.006 * speed));
  push += vec2(sin(uWind.w * 6.1 + world.x * 9.0 + aLook.w * 40.0), cos(uWind.w * 5.3 + world.z * 8.0 + aLook.w * 23.0)) * (0.003 + 0.0012 * speed);
  world.xz += push * bend;

  vWorld = world;
  vNormal = n;
  vec2 islandUv = (foot.xz - uIsland.xy) * uIsland.zw;
  vShade.y = texture(uLight, islandUv).a;
  vShade.z = fade;
  vShade.w = p.y;
  vTone = vec4(aKind.y, aLook.w, high.w, stem.w);
  vCentre = vec4(foot + up * (height * 0.3), shading.x);
  vLeaf = vec4(manner.w, shading.y, shading.z, sunReaches(islandUv, foot + up * (height * 0.5)));
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

export const FLORA_FRAGMENT = /* glsl */ `
${COMMON}

uniform float uDepthOnly;   // 1 while the world draws its shadow map: only where the plant is matters then
#ifdef FLORA_CARD
uniform sampler2D uCards;
#else
uniform highp sampler2DArray uLeaves;
#endif

varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec4 vShade;
varying vec4 vTone;
varying vec4 vCentre;
varying vec4 vLeaf;

// The shadows of things near by, from the world's shadow map: 1 where the sun reaches. The
// land's own function reads the map up to eighteen times to make an edge that is soft far from
// what casts it. A bush is leaves behind leaves, each drawn in turn, so its pixels are worked
// out many times over, and the softness of a shadow's edge across it cannot be seen: four
// readings for a near plant, one for a far picture, which is a few dozen pixels of dark leaves.
float nearShadowOnLeaves(vec3 worldPos, vec3 normal) {
  float dist = length(worldPos - cameraPosition);
  if (dist > uShadowRange) return 1.0;
  // Stepped off the leaf towards the light, or a leaf would shadow itself.
  vec4 p = uShadowMatrix * vec4(worldPos + normal * 0.07 + uSunDir * 0.05, 1.0);
  vec3 q = p.xyz / p.w;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0 || q.z > 1.0) return 1.0;
  float limit = q.z - 0.1 / uShadowDepthM;
#ifdef FLORA_CARD
  float lit = step(limit, texture(uShadowMap, q.xy).r);
#else
  vec2 texel = 1.0 / vec2(textureSize(uShadowMap, 0));
  float turn = interleavedNoise(gl_FragCoord.xy) * 6.2831853;
  float lit = 0.0;
  for (int i = 0; i < 4; i++) {
    lit += step(limit, texture(uShadowMap, q.xy + disc(i, 4.0, turn) * texel * 1.8).r);
  }
  lit *= 0.25;
#endif
  return mix(lit, 1.0, smoothstep(uShadowRange * 0.75, uShadowRange, dist));
}

void main() {
#ifdef FLORA_CARD
  vec4 leaf = texture(uCards, vUv);
  vec2 texels = fwidth(vUv) * vec2(textureSize(uCards, 0));
#else
  vec4 leaf = texture(uLeaves, vec3(vUv, vTone.z));
  vec2 texels = fwidth(vUv) * vec2(textureSize(uLeaves, 0).xy);
#endif

  if (uDepthOnly > 0.5) {
    // A plant that is half faded out casts as the half that is taking over, not twice.
    if (leaf.a < 0.5 || vShade.z < 0.5) discard;
    gl_FragColor = vec4(1.0);
    return;
  }

  // The edge of a leaf. Seen large, the texture's soft edge is narrowed to a pixel, which the
  // multisampling then smooths. Seen small, many leaves share a pixel and the texture's own
  // value is the share of the pixel they cover: used as it is, so thin leaves do not vanish
  // with distance and do not sparkle either.
  float small = smoothstep(0.7, 2.0, max(texels.x, texels.y));
  float sharp = clamp((leaf.a - 0.5) / max(fwidth(leaf.a), 1e-4) + 0.5, 0.0, 1.0);
#ifdef FLORA_CARD
  // A bush of bare twigs covers little of its own outline, and its picture seen small would be
  // a faint smear. A real one is twigs behind twigs and reads as a dark mass: thicken it.
  // (A picture is never seen close enough for the softness of its edge to show.)
  float alpha = clamp(leaf.a * 1.7 - 0.06, 0.0, 1.0);
#else
  float alpha = mix(sharp, min(leaf.a * 1.25, 1.0), small);
#endif
  // While one way of drawing the plant hands over to the other, each covers a share of its pixels.
  // A little noise turns the four steps that four samples give into a smooth change.
  if (vShade.z < 0.999) alpha = alpha * clamp(vShade.z + (interleavedNoise(gl_FragCoord.xy) - 0.5) * 0.25, 0.0, 1.0);
  if (alpha < 0.04) discard;

  // Colour: dried towards straw where the place is parched, no two plants quite the same, and
  // dust on whatever is close to the ground, so the plant does not end in a line.
  vec3 albedo = leaf.rgb;
  float weight = dot(albedo, vec3(0.3, 0.55, 0.15));
  float dry = clamp(vLeaf.x * (1.2 - vTone.x * 0.8) + (fract(vTone.y * 5.37) - 0.5) * 0.3 * vLeaf.x, 0.0, 1.0);
  albedo = mix(albedo, weight * vec3(1.2, 1.0, 0.62), dry);
  albedo *= vLeaf.z * (0.8 + 0.4 * fract(vTone.y * 7.31));
  float dusty = 1.0 - smoothstep(0.0, 0.14, vShade.w);
  albedo = mix(albedo, vec3(0.15, 0.127, 0.108), dusty * 0.6);
  albedo *= 1.0 - uWet.x * 0.28;
  // Dry leaves are matt. Anything glossier and every tuft between the rider and a low sun glints white.
  float rough = mix(max(vTone.w, 0.85), 0.5, uWet.x * 0.6);

  // A leaf is lit from whichever side is looked at; and a mass of leaves is lit more like the
  // round thing they make together than like each leaf, which is also what its pictures show.
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 round = normalize(normalize(vWorld - vCentre.xyz) + vec3(0.0, 0.55, 0.0));
#ifdef FLORA_CARD
  vec3 N = round;
#else
  vec3 n = normalize(vNormal);
  if (dot(n, V) < 0.0) n = -n;
  vec3 N = normalize(mix(n, round, vCentre.w));
#endif

  // The sun: what reaches the place (worked out once for the plant) less the shadows of things near by.
  float shadow = vLeaf.w > 0.0 ? vLeaf.w * nearShadowOnLeaves(vWorld, N) : 0.0;
  // Low down and deep inside, less of the sky is seen.
  float ao = vShade.x * mix(0.55, 1.0, smoothstep(0.0, 0.2, vShade.w));
#ifdef FLORA_CARD
  // A picture cannot shade itself as the shape does, leaf over leaf: it is given the average of
  // that, which is darkest for the plants whose shape is lit leaf by leaf (succulents, a trunk).
  ao *= 0.56 + 0.24 * vCentre.w;
#endif
  // The sky's light as the land takes it (skyIrradiance), and the sun's as plain matt light. The
  // land's own lighting also gives every surface a sheen when the sun is low and ahead, which
  // suits bare ground and makes a bush look as if it were in blossom.
  vec3 colour = albedo * skyIrradiance(N) * (ao * vShade.y / PI);
  float facing = clamp((dot(N, uSunDir) + 0.2) / 1.2, 0.0, 1.0);
#ifdef FLORA_CARD
  // In the shape, half the leaves are turned from the sun and half of the rest are in the shade
  // of others. Its picture, lit as one round thing, has to be told.
  facing *= 0.82;
#endif
  colour += albedo * uKeyLight * (facing * shadow * mix(1.0, ao, 0.55) / PI);
  // Sun from behind shines through thin leaves, yellower than it went in.
  float behind = max(dot(-N, uSunDir), 0.0);
  colour += albedo * vec3(1.15, 1.0, 0.5) * uKeyLight * (behind * shadow * ao * vLeaf.y * 0.3 / PI);
  colour += lamp(vWorld, albedo, rough, 0.025, N, V, ao, 0.0);
  gl_FragColor = vec4(applyHaze(colour, vWorld), alpha);
}
`;
