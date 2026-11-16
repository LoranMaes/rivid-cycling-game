// GLSL for other riders: the overlay every rider has, and the body of the simple stand-in shapes
// (the real meshes are coloured by riderShaders.ts). Two programs draw a rider:
//
//   the body      every solid part of bike and rider, in one call. Each vertex is moved by its bone,
//                 and the fragment shader picks the material from a number on the vertex, so one
//                 mesh can be cloth, skin, paint, rubber and metal at once.
//   the overlay   the see-through things, in one more call: the rider's shadow on the road, the
//                 spokes (a blur when the wheel spins, as they are to the eye), and the glow of
//                 the lamps.
//
// Both light their surfaces with `lightSurface` from modelLight.ts and write linear colour, like
// everything else in the world.

import { MODEL_LIGHTING } from "./modelLight";
import { CARD, SURFACE } from "./riderModelGeometry";
import { BONE_COUNT } from "./riderModelPose";

/**
 * The simple round-ended shapes that stand in for bike and rider when working out the shadow on
 * the road: first those of the bike and the legs, then those of the upper body.
 */
export const SHADOW_LIMBS = { low: 13, high: 6, all: 19 } as const;

const constants = (prefix: string, values: Record<string, number>): string =>
  Object.entries(values)
    .map(([name, value]) => `const int ${prefix}_${name.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()} = ${value};`)
    .join("\n");

/** How dark it is, from the light on level ground: 0 in daylight, 1 at dusk and at night. */
const DUSK = /* glsl */ `
float dusk() {
  vec3 onRoad = uSunLight * max(uSunDir.y, 0.0) + skyIrradiance(vec3(0.0, 1.0, 0.0));
  return 1.0 - smoothstep(0.7, 3.2, dot(onRoad, vec3(0.2126, 0.7152, 0.0722)));
}
const vec3 REAR_LAMP = vec3(9.0, 0.1, 0.03);
const vec3 FRONT_LAMP = vec3(9.0, 8.6, 7.6);
`;

export const RIDER_VERTEX = /* glsl */ `
uniform mat4 uBones[${BONE_COUNT}];
attribute vec3 aBone;      // first bone, second bone, share of the second
attribute vec4 aSurface;   // material, openness to the sky, place around the sweep, place along it
varying vec3 vWorld;
varying vec3 vNormal;
varying vec4 vSurface;

void main() {
  mat4 first = uBones[int(aBone.x + 0.5)];
  mat4 second = uBones[int(aBone.y + 0.5)];
  vec4 rest = vec4(position, 1.0);
  vec3 moved = mix((first * rest).xyz, (second * rest).xyz, aBone.z);
  vec3 turned = mix(mat3(first) * normal, mat3(second) * normal, aBone.z);
  vec4 world = modelMatrix * vec4(moved, 1.0);
  vWorld = world.xyz;
  vNormal = mat3(modelMatrix) * turned;
  vSurface = aSurface;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const RIDER_FRAGMENT = /* glsl */ `
${MODEL_LIGHTING}
${DUSK}
${constants("IS", SURFACE)}

uniform vec3 uJersey;
uniform vec3 uAccent;
uniform vec3 uShorts;
uniform vec3 uHelmet;
uniform vec3 uFrame;
uniform vec3 uSkin;
uniform float uSunlit;   // share of direct sun reaching the rider: 0 in the shade of the land
varying vec3 vWorld;
varying vec3 vNormal;
varying vec4 vSurface;

// 0 below "at", 1 above, with an edge one pixel wide however far away the rider is.
float edge(float at, float x) {
  float w = max(fwidth(x), 1e-5);
  return smoothstep(at - w, at + w, x);
}
float band(float from, float to, float x) {
  return edge(from, x) - edge(to, x);
}

void main() {
  int surface = int(vSurface.x + 0.5);
  float open = vSurface.y;
  float around = vSurface.z;
  float along = vSurface.w;
  vec3 albedo = vec3(0.03);
  float roughness = 0.45;
  float metal = 0.0;
  vec3 glow = vec3(0.0);
  bool cloth = false;

  // The jersey: the rider's colour, darker panels down the sides, one hoop round the chest.
  float flank = abs(cos(around * 6.2832));
  vec3 jersey = mix(uJersey, uJersey * 0.5, edge(0.9, flank));
  const vec3 white = vec3(0.78);

  if (surface == IS_PAINT) {
    albedo = uFrame;
    roughness = 0.3;
  } else if (surface == IS_BLACK) {
    albedo = vec3(0.028);
  } else if (surface == IS_RUBBER) {
    albedo = vec3(0.022);
    roughness = 0.8;
  } else if (surface == IS_SADDLE) {
    albedo = vec3(0.03);
    roughness = 0.6;
  } else if (surface == IS_RIM) {
    albedo = vec3(0.03);
    roughness = 0.32;
  } else if (surface == IS_METAL) {
    albedo = vec3(0.56, 0.57, 0.58);
    roughness = 0.4;
    metal = 1.0;
  } else if (surface == IS_STEEL) {
    // Brake discs, chain: dull next to polished metal.
    albedo = vec3(0.3, 0.3, 0.31);
    roughness = 0.62;
    metal = 1.0;
  } else if (surface == IS_SKIN) {
    albedo = uSkin;
    roughness = 0.5;
  } else if (surface == IS_TRUNK) {
    // Bib shorts below the hem, which hangs lower over the back than at the front.
    float spine = cos((around - 0.75) * 6.2832);
    float hem = 0.21 - 0.05 * spine;
    jersey = mix(jersey, uAccent, band(0.6, 0.68, along));
    // A zip down the front, and the seams of three pockets across the small of the back.
    float seam = 1.0 - edge(0.0035, abs(around - 0.25));
    float pockets = step(0.55, spine) * max(band(0.335, 0.343, along), (1.0 - edge(0.004, abs(abs(around - 0.75) - 0.055))) * (1.0 - edge(0.339, along)));
    jersey *= 1.0 - 0.45 * max(seam, pockets);
    albedo = mix(uShorts, jersey, edge(hem, along));
    roughness = 0.8;
    cloth = true;
  } else if (surface == IS_ARM) {
    // Short sleeves with a cuff in the second colour.
    float sleeve = 1.0 - edge(0.55, along);
    albedo = mix(uSkin, mix(uJersey, uAccent, edge(0.46, along)), sleeve);
    roughness = mix(0.5, 0.8, sleeve);
    cloth = sleeve > 0.5;
  } else if (surface == IS_THIGH) {
    // Shorts to above the knee, with the gripper band a shade lighter.
    float leg = 1.0 - edge(0.63, along);
    albedo = mix(uSkin, uShorts + 0.035 * edge(0.57, along), leg);
    roughness = mix(0.5, 0.7, leg);
    cloth = leg > 0.5;
  } else if (surface == IS_SHIN) {
    float sock = edge(0.7, along);
    albedo = mix(uSkin, white, sock);
    roughness = mix(0.5, 0.85, sock);
  } else if (surface == IS_SHOE) {
    // White shoes with a dark sole: "around" is a quarter of the way round at the underside.
    float under = cos((around - 0.25) * 6.2832);
    albedo = mix(white, vec3(0.03), edge(0.72, under));
    roughness = 0.38;
  } else if (surface == IS_HELMET) {
    // Vents: dark slots running front to back over the top.
    float across = cos(around * 6.2832) * sqrt(max(1.0 - along * along, 0.0));
    float slot = abs(fract(across * 3.2 + 0.5) - 0.5);
    float w = fwidth(across * 3.2);
    float vents = (1.0 - smoothstep(0.17 - w, 0.17 + w, slot)) * band(0.3, 0.86, along);
    vents = mix(vents, 0.3 * band(0.3, 0.86, along), clamp(w * 2.5, 0.0, 1.0));
    albedo = mix(uHelmet, vec3(0.015), vents);
    roughness = mix(0.22, 0.7, vents);
  } else if (surface == IS_LENS) {
    albedo = vec3(0.1, 0.085, 0.075);
    roughness = 0.1;
    metal = 1.0;
  } else if (surface == IS_BOTTLE) {
    albedo = mix(vec3(0.7, 0.72, 0.75), uJersey, band(0.3, 0.6, along));
    roughness = 0.4;
  } else if (surface == IS_REAR_LAMP) {
    albedo = vec3(0.2, 0.01, 0.01);
    roughness = 0.25;
    glow = REAR_LAMP * (0.22 + 0.78 * dusk());
  } else if (surface == IS_FRONT_LAMP) {
    albedo = vec3(0.4);
    roughness = 0.2;
    glow = FRONT_LAMP * (0.2 + 0.8 * dusk());
  }

  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  // The sun's part alone, then the sky's: the sky is dimmed in the folds of the body and under
  // the rider, and so, less, is the sun, since there is no shadow map to do it properly.
  vec3 sun = lightSurface(albedo, roughness, metal, N, V, 0.0);
  vec3 sky = lightSurface(albedo, roughness, metal, N, V, 1.0) - sun;
  float lit = uSunlit * mix(1.0, smoothstep(0.2, 0.85, open), 0.75);
  vec3 colour = sun * lit + sky * open;
  if (cloth) {
    // Cloth catches the sky at grazing angles: the soft bright edge that tells it from plastic.
    float graze = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    colour += albedo * skyIrradiance(N) * (0.35 / PI) * graze * open;
  }
  gl_FragColor = vec4(colour + glow, 1.0);
}
`;

/** A shadow is drawn no further from the bike than this, in metres: the ground is only known to be flat nearby. */
const SHADOW_REACH = /* glsl */ `const float SHADOW_REACH = 4.2;`;

export const OVERLAY_VERTEX = /* glsl */ `
${SHADOW_REACH}
uniform mat4 uBones[${BONE_COUNT}];
uniform vec3 uSunDir;
uniform vec3 uBox[4];     // the corners of a box around bike and legs, then of one around the upper body
attribute vec2 aCorner;   // which corner of the card, -1 or 1 each way
attribute vec2 aCard;     // what the card is, and the bone it follows
varying float vCard;
varying vec2 vCorner;
varying vec3 vAt;         // road: the place on the road, in the model's axes. Spokes: in the wheel's plane, metres.
varying vec3 vWorld;
varying vec3 vFacing;     // spokes: the wheel's axle. Lamps: x is how squarely the lamp faces the eye.
varying vec3 vSun;        // towards the sun, in the model's axes

${constants("CARD", CARD)}
const float SPOKES_RADIUS = 0.305;
/** The glow is this large near to, and never smaller on screen than this angle far away. */
const float GLOW_RADIUS = 0.11;
const float GLOW_ANGLE = 0.0032;

void main() {
  int card = int(aCard.x + 0.5);
  mat4 bone = uBones[int(aCard.y + 0.5)];
  vec3 sun = uSunDir * mat3(modelMatrix);
  vCard = aCard.x;
  vCorner = aCorner;
  vSun = sun;
  vAt = vec3(0.0);
  vFacing = vec3(0.0);

  if (card == CARD_ROAD) {
    // Just large enough for the shadow: the ground under the box around the rider, stretched away
    // from the sun as far as the top of the box throws its shadow, and a margin for soft edges.
    vec2 away = -sun.xz / max(length(sun.xz), 1e-4);
    float reach = min(uBox[3].y * length(sun.xz) / max(sun.y, 0.05), SHADOW_REACH) * step(0.0, sun.y);
    vec2 low = min(uBox[0].xz, uBox[2].xz + away * reach) - 0.45;
    vec2 high = max(uBox[1].xz, uBox[3].xz + away * reach) + 0.45;
    vec2 at = mix(low, high, aCorner * 0.5 + 0.5);
    vAt = vec3(at.x, 0.0, at.y);
    // Just clear of the road, so the two do not flicker.
    vec4 world = modelMatrix * vec4(at.x, 0.012, at.y, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  } else if (card == CARD_REAR_SPOKES || card == CARD_FRONT_SPOKES) {
    vec2 at = aCorner * SPOKES_RADIUS;
    vec4 world = modelMatrix * (bone * vec4(position + vec3(0.0, at.y, at.x), 1.0));
    vAt = vec3(at, 0.0);
    vWorld = world.xyz;
    vFacing = mat3(modelMatrix) * (mat3(bone) * vec3(1.0, 0.0, 0.0));
    gl_Position = projectionMatrix * viewMatrix * world;
  } else {
    // A lamp's glow always faces the eye, and is seen from in front of the lamp only.
    vec4 world = modelMatrix * (bone * vec4(position, 1.0));
    vec3 beam = mat3(modelMatrix) * (mat3(bone) * vec3(0.0, 0.0, card == CARD_REAR_GLOW ? 1.0 : -1.0));
    vec3 toEye = cameraPosition - world.xyz;
    float range = length(toEye);
    vFacing.x = smoothstep(-0.15, 0.55, dot(beam, toEye / range));
    vec4 seen = viewMatrix * world;
    // Brought a little towards the eye, so the bike itself does not cut the glow in half.
    seen.xyz *= 1.0 - 0.07 / max(range, 0.5);
    seen.xy += aCorner * max(GLOW_RADIUS, range * GLOW_ANGLE);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * seen;
  }
}
`;

export const OVERLAY_FRAGMENT = /* glsl */ `
${MODEL_LIGHTING}
${DUSK}
${constants("CARD", CARD)}

${SHADOW_REACH}
uniform vec3 uBox[4];                      // the corners of a box around bike and legs, then of one around the upper body
uniform vec4 uLimbFrom[${SHADOW_LIMBS.all}];   // one end of each limb or tube, and its radius
uniform vec4 uLimbTo[${SHADOW_LIMBS.all}];     // the other end
uniform vec3 uWheel[4];                    // rear axle middle, rear axle direction, then the front's
uniform float uSpin;                       // radians a second the wheels turn
uniform float uSunlit;
varying float vCard;
varying vec2 vCorner;
varying vec3 vAt;
varying vec3 vWorld;
varying vec3 vFacing;
varying vec3 vSun;

/** What a dry road reflects, for tinting the shadow with the sky that still lights it. */
const float ROAD_ALBEDO = 0.09;
const float SPOKES = 24.0;
const float SPOKE_HALF_WIDTH = 0.0013;

// How much of the sun a round-ended limb hides from a point: 1 in the middle of its shadow.
// The edge is soft, and softer the further the limb is from the point, as real shadows are.
float limbShade(vec3 from, vec3 sun, vec4 a, vec3 b) {
  vec3 ab = b - a.xyz;
  vec3 ao = from - a.xyz;
  float d1 = dot(ab, sun);
  float d2 = max(dot(ab, ab), 1e-6);
  float d3 = dot(ao, sun);
  float d4 = dot(ao, ab);
  float denominator = d2 - d1 * d1;
  float s = denominator > 1e-6 ? clamp((d4 - d3 * d1) / denominator, 0.0, 1.0) : 0.0;
  float t = max(s * d1 - d3, 0.0);
  s = clamp((d4 + t * d1) / d2, 0.0, 1.0);
  float gap = length(ao + sun * t - ab * s);
  float soft = 0.008 + 0.014 * t;
  return 1.0 - smoothstep(a.w - soft, a.w + soft, gap);
}

// The same for a wheel: a ring when the sun shines across it, a line when it shines along it.
float wheelShade(vec3 from, vec3 sun, vec3 centre, vec3 axle) {
  float across = dot(sun, axle);
  float t = dot(centre - from, axle) / (across >= 0.0 ? max(across, 1e-3) : min(across, -1e-3));
  float radius = length(from + sun * max(t, 0.0) - centre);
  float soft = 0.006 + 0.014 * max(t, 0.0);
  float ring = smoothstep(0.272 - soft, 0.272 + soft, radius) - smoothstep(0.34 - soft, 0.34 + soft, radius);
  // Spokes and hub take a little light out of the middle.
  ring = max(ring, 0.14 * (1.0 - smoothstep(0.25, 0.29, radius))) * step(0.0, t);

  vec3 oc = from - centre;
  float nearest = max(-dot(oc, sun), 0.0);
  vec3 closest = oc + sun * nearest;
  float off = abs(dot(closest, axle));
  float inPlane = length(closest - axle * dot(closest, axle));
  soft = 0.006 + 0.014 * nearest;
  float line = (1.0 - smoothstep(0.014 - soft, 0.014 + soft, off)) * (1.0 - smoothstep(0.34 - soft, 0.34 + soft, inPlane));
  return mix(line, ring, smoothstep(0.04, 0.2, abs(across)));
}

// Whether the way from a point towards the sun passes through a box (with a little room for soft edges).
bool passesThrough(vec3 from, vec3 sun, vec3 low, vec3 high) {
  // A sun exactly along an axis would divide by nothing.
  vec3 way = mix(sun, vec3(1e-6), lessThan(abs(sun), vec3(1e-6)));
  vec3 enter = (low - 0.06 - from) / way;
  vec3 leave = (high + 0.06 - from) / way;
  vec3 nearSide = min(enter, leave);
  vec3 farSide = max(enter, leave);
  float leaves = min(min(farSide.x, farSide.y), farSide.z);
  return leaves >= 0.0 && max(max(nearSide.x, nearSide.y), nearSide.z) <= leaves;
}

void main() {
  int card = int(vCard + 0.5);

  if (card == CARD_ROAD) {
    // --- the shadow on the road
    vec3 sun = normalize(vSun);
    float direct = 1.0;
    // Most of the card is nowhere near the shadow. The limbs are only asked where the way to the
    // sun passes through the box that holds them: one box for bike and legs, one for the upper body.
    if (sun.y > 0.0 && uSunlit > 0.0) {
      if (passesThrough(vAt, sun, uBox[0], uBox[1])) {
        for (int i = 0; i < ${SHADOW_LIMBS.low}; i++) direct *= 1.0 - limbShade(vAt, sun, uLimbFrom[i], uLimbTo[i].xyz);
        direct *= 1.0 - wheelShade(vAt, sun, uWheel[0], uWheel[1]);
        direct *= 1.0 - wheelShade(vAt, sun, uWheel[2], uWheel[3]);
      }
      if (passesThrough(vAt, sun, uBox[2], uBox[3])) {
        for (int i = ${SHADOW_LIMBS.low}; i < ${SHADOW_LIMBS.all}; i++) direct *= 1.0 - limbShade(vAt, sun, uLimbFrom[i], uLimbTo[i].xyz);
      }
    }
    // Under the bike the sky is hidden too, most of all where the tyres touch.
    vec2 rear = vAt.xz - uWheel[0].xz;
    vec2 front = vAt.xz - uWheel[2].xz;
    float line = clamp((vAt.z - uWheel[2].z) / (uWheel[0].z - uWheel[2].z), 0.0, 1.0);
    vec2 toLine = vAt.xz - mix(uWheel[2].xz, uWheel[0].xz, line);
    float hidden = 0.55 * exp(-dot(rear, rear) / 0.004) + 0.55 * exp(-dot(front, front) / 0.004)
      + 0.2 * exp(-dot(toLine, toLine) / 0.012)
      + 0.3 * exp(-dot(toLine, toLine) / 0.16);
    float open = 1.0 - min(hidden, 0.85);

    // What the road would show, with and without the rider in the way of its light.
    vec3 fromSun = uSunLight * max(uSunDir.y, 0.0) * uSunlit;
    vec3 fromSky = skyIrradiance(vec3(0.0, 1.0, 0.0));
    vec3 whole = max(fromSun + fromSky, vec3(1e-4));
    vec3 kept = (fromSun * direct + fromSky * open) / whole;
    // A long shadow fades out before the card ends, rather than stopping at a line.
    vec2 beyond = max(max(uBox[0].xz - vAt.xz, vAt.xz - uBox[1].xz), 0.0);
    kept = mix(kept, vec3(1.0), smoothstep(0.7 * SHADOW_REACH, SHADOW_REACH, length(beyond)));
    // Blending can only dim all colours alike, so dim by the darkest and give back the rest as
    // the colour the sky's light would leave on a road.
    float least = min(kept.r, min(kept.g, kept.b));
    gl_FragColor = vec4(ROAD_ALBEDO / PI * whole * (kept - least), 1.0 - least);
    return;
  }

  if (card == CARD_REAR_SPOKES || card == CARD_FRONT_SPOKES) {
    // --- spokes: thin lines when the wheel is slow, an even veil when it is fast
    float radius = length(vAt.xy);
    float spacing = 6.2832 / SPOKES;
    float angle = atan(vAt.y, vAt.x);
    float gap = abs(fract(angle / spacing + 0.5) - 0.5) * spacing * radius;
    float pixel = max(length(fwidth(vAt.xy)) * 0.7, 1e-5);
    float sharp = clamp((SPOKE_HALF_WIDTH - gap) / pixel + 0.5, 0.0, 1.0) - clamp((-SPOKE_HALF_WIDTH - gap) / pixel + 0.5, 0.0, 1.0);
    // Spinning, each spoke is smeared round its circle: what is left is an even veil, thicker
    // towards the hub where the spokes crowd together. A trace of the spokes themselves is kept,
    // as the eye still catches them now and then.
    float veil = min(2.4 * SPOKE_HALF_WIDTH * SPOKES / (3.1416 * max(radius, 0.02)), 0.2);
    // In the time the eye takes one picture, the wheel has turned this share of the gap between spokes.
    float blur = 0.85 * smoothstep(0.15, 0.8, abs(uSpin) / 45.0 / spacing);
    float cover = mix(sharp, veil, blur) * step(0.02, radius) * (1.0 - smoothstep(0.283, 0.287, radius));
    vec3 V = normalize(cameraPosition - vWorld);
    vec3 N = normalize(vFacing);
    N = dot(N, V) < 0.0 ? -N : N;
    vec3 colour = lightSurface(vec3(0.33), 0.45, 1.0, normalize(N + V * 0.6), V, 1.0);
    gl_FragColor = vec4(colour * cover, cover);
    return;
  }

  // --- a lamp's glow: a bright heart with a faint halo, strong only when the light is low
  float r = length(vCorner);
  float shape = exp(-r * r * 26.0) + 0.1 * pow(max(1.0 - r, 0.0), 3.0);
  vec3 lamp = card == CARD_REAR_GLOW ? REAR_LAMP : FRONT_LAMP;
  gl_FragColor = vec4(lamp * shape * vFacing.x * (0.04 + 0.96 * dusk()), 0.0);
}
`;
