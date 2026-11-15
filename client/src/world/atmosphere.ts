// The colour of the sky and of sunlight for any position of the sun.
//
// Light from the sun is followed through the air once (single scattering by air molecules and by
// haze, with ozone taking out some orange), plus a flat allowance for light scattered more than
// once. The same model exists twice: as GLSL (`SKY_BAKE_FRAGMENT`, built from the constants
// below), which draws the picture of the sky the world is lit and hazed by, and here, for the
// light of the sun and the Moon themselves and for things lit outside the world (preview pages).
//
// The world's ambient light is read back from the drawn picture (`harmonicsOfSky`), so clouds,
// twilight and moonlight reach the ground without a second copy of them here.

export type Rgb = [r: number, g: number, b: number];
export type Vec3 = [x: number, y: number, z: number];

export const AIR = {
  planetRadiusM: 6_371_000,
  topM: 6_431_000, // 60 km up: above this there is too little air to matter
  observerM: 250,
  /** Scattering by air molecules, per metre at sea level, and the height over which it thins by e. */
  rayleigh: [5.802e-6, 13.558e-6, 33.1e-6] as Rgb,
  rayleighScaleM: 8000,
  /** Scattering and total loss by haze. The island's air is a little hazy, as sea air is. */
  mieScatter: 9.0e-6,
  mieExtinction: 10.0e-6,
  mieScaleM: 1200,
  mieG: 0.78,
  /** Absorption by ozone, in a layer centred 25 km up. */
  ozone: [0.65e-6, 1.881e-6, 0.085e-6] as Rgb,
  ozoneCentreM: 25_000,
  ozoneHalfWidthM: 15_000,
  /** Sunlight above the air, in the scene's units. Set so that late afternoon matches the look's reference. */
  sun: [11.4, 11.4, 11.4] as Rgb,
  /** Light scattered more than once, as a share added evenly in all directions. */
  multiple: 0.42,
  /**
   * Following the light only once leaves the sky overhead too dark and too blue, and the horizon
   * too bright. These bring it to what a photographed late-afternoon sky measures: the horizon is
   * multiplied by `horizonShare`, the zenith by `horizonShare` plus `zenithLift`, with
   * (height above the horizon) to the power `liftCurve` in between.
   */
  horizonShare: 0.72,
  zenithLift: [2.2, 1.7, 1.3] as Rgb,
  liftCurve: 0.7,
  /**
   * The sky is not followed lower than this (the sine of about two degrees). Right at the horizon
   * light followed only once comes out a dull orange line, which real skies do not have.
   */
  lowestLook: 0.035,
  viewSteps: 16,
  lightSteps: 6,
  /**
   * A full Moon overhead, as a share of the sun. The true figure is one part in 400,000, far
   * beyond what a screen or this renderer's numbers can span, and the eye does not see it that
   * way either: it opens up. So the night is kept within reach of the day, and the finish
   * (post.ts) opens the exposure the rest of the way.
   */
  moonShare: 0.004,
  /**
   * Moonlight is sunlight off grey rock and, measured, a little warmer than the sun's. Nobody
   * sees it so: in the dark the eye's rods take over and the world goes silver-blue. The
   * renderer's Moon gives the light the eye believes in.
   */
  moonTint: [0.86, 0.97, 1.16] as Rgb,
  /**
   * At dusk and dawn: the light that reaches a piece of air from the rest of the sky rather than
   * straight from the sun, as a share of the sun's, when the sun is on the horizon. Only the
   * drawn sky (the GLSL) has it; it is what turns the sky deep blue after sunset instead of black.
   */
  twilight: [0.0005, 0.0007, 0.0008] as Rgb,
  /** The sky's own light on a moonless night: airglow and the stars too faint to draw. Per unit of `sun`. */
  nightSky: [0.9e-5, 1.15e-5, 1.75e-5] as Rgb,
} as const;

/** How much air, haze and ozone a ray passes, from a height and at an angle, over a length. */
function depths(heightM: number, cosUp: number, lengthM: number, steps: number): Vec3 {
  const r0 = AIR.planetRadiusM + heightM;
  let rayleigh = 0;
  let mie = 0;
  let ozone = 0;
  const dt = lengthM / steps;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) * dt;
    const h = Math.sqrt(r0 * r0 + t * t + 2 * r0 * t * cosUp) - AIR.planetRadiusM;
    rayleigh += Math.exp(-h / AIR.rayleighScaleM) * dt;
    mie += Math.exp(-h / AIR.mieScaleM) * dt;
    ozone += Math.max(1 - Math.abs(h - AIR.ozoneCentreM) / AIR.ozoneHalfWidthM, 0) * dt;
  }
  return [rayleigh, mie, ozone];
}

/** Distance from a height to the top of the air along a ray. */
function toTop(heightM: number, cosUp: number): number {
  const r0 = AIR.planetRadiusM + heightM;
  const b = r0 * cosUp;
  return -b + Math.sqrt(Math.max(b * b - r0 * r0 + AIR.topM * AIR.topM, 0));
}

const through = ([rayleigh, mie, ozone]: Vec3): Rgb =>
  [0, 1, 2].map((c) =>
    Math.exp(-((AIR.rayleigh[c] ?? 0) * rayleigh + AIR.mieExtinction * mie + (AIR.ozone[c] ?? 0) * ozone)),
  ) as Rgb;

/** The sine of the sun's height at which the last of its disc goes under the horizon, and at which all of it is clear. */
const DISC_GONE = -0.012;
const DISC_CLEAR = 0.004;

/**
 * A ray towards the sun that comes down to between these heights on its way is partly in the
 * Earth's shadow: the sun is half a degree wide, so the edge of the shadow is soft. The upper
 * figure is below the observer, so that a sun on the horizon still counts as clear.
 */
export const SHADOW_EDGE_M = [-500, 200] as const;

const smooth = (from: number, to: number, value: number): number => {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * Light arriving on a surface that faces the sun. Nothing once the sun has set: what lights the
 * land then is the sky (see `skyRadiance`), and the Moon.
 */
export function sunLight(sun: Vec3): Rgb {
  const up = smooth(DISC_GONE, DISC_CLEAR, sun[1]);
  if (up <= 0) return [0, 0, 0];
  const cosUp = Math.max(sun[1], 0.01);
  const t = through(depths(AIR.observerM, cosUp, toTop(AIR.observerM, cosUp), 24));
  return [AIR.sun[0] * t[0] * up, AIR.sun[1] * t[1] * up, AIR.sun[2] * t[2] * up];
}

/**
 * Sunlight arriving at a height above the ground, from a sun that may be below the horizon there:
 * a cloud two kilometres up is still lit, from underneath and deep red, minutes after the sun
 * has set for the rider. Nothing where the Earth itself is in the way.
 */
export function sunLightAt(sun: Vec3, heightM: number): Rgb {
  const r0 = AIR.planetRadiusM + heightM;
  const cosUp = Math.min(Math.max(sun[1], -1), 1);
  // The lowest the ray comes to the ground on its way out to the sun.
  const lowestM = cosUp >= 0 ? heightM : r0 * Math.sqrt(1 - cosUp * cosUp) - AIR.planetRadiusM;
  // The sun is half a degree wide: it goes behind the edge of the Earth over a few hundred metres of that.
  const clear = smooth(SHADOW_EDGE_M[0], SHADOW_EDGE_M[1], lowestM);
  if (clear <= 0) return [0, 0, 0];
  // Steps as long as `sunLight` takes, so that the two agree wherever both apply: the look was
  // tuned with that sum, coarse as it is.
  const length = toTop(heightM, cosUp);
  const steps = Math.max(24, Math.round((24 * length) / toTop(heightM, 0.01)));
  const t = through(depths(heightM, cosUp, length, steps));
  return [AIR.sun[0] * t[0] * clear, AIR.sun[1] * t[1] * clear, AIR.sun[2] * t[2] * clear];
}

/**
 * Light arriving on a surface that faces the Moon.
 * @param brightness 1 for a full Moon, less for a part of one (see `moonBrightness` in moon.ts)
 */
export function moonLight(moon: Vec3, brightness: number): Rgb {
  const up = smooth(DISC_GONE, 0.03, moon[1]);
  if (up <= 0 || brightness <= 0) return [0, 0, 0];
  const cosUp = Math.max(moon[1], 0.01);
  const t = through(depths(AIR.observerM, cosUp, toTop(AIR.observerM, cosUp), 24));
  const share = AIR.moonShare * brightness * up;
  return [0, 1, 2].map((c) => (AIR.sun[c] ?? 0) * (t[c] ?? 0) * (AIR.moonTint[c] ?? 1) * share) as Rgb;
}

/** Light arriving from a direction in the sky. Directions below the horizon give the horizon's light. */
export function skyRadiance(direction: Vec3, sun: Vec3): Rgb {
  const size = Math.hypot(...direction) || 1;
  // Directions near or below the horizon are lifted to just above it.
  const cosUp = Math.max(direction[1] / size, AIR.lowestLook);
  const flat = Math.hypot(direction[0], direction[2]) || 1;
  const across = Math.sqrt(1 - cosUp * cosUp) / flat;
  const dir: Vec3 = [direction[0] * across, cosUp, direction[2] * across];
  const mu = dir[0] * sun[0] + dir[1] * sun[1] + dir[2] * sun[2];
  const phaseR = (3 / (16 * Math.PI)) * (1 + mu * mu) + AIR.multiple / (4 * Math.PI);
  const g = AIR.mieG;
  const phaseM = (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * mu) ** 1.5) + AIR.multiple / (4 * Math.PI);

  const length = toTop(AIR.observerM, cosUp);
  const r0 = AIR.planetRadiusM + AIR.observerM;
  const sum: Rgb = [0, 0, 0];
  let passed: Vec3 = [0, 0, 0];
  let before = 0;
  // Steps grow with distance: the dense air near the ground needs the fine ones.
  for (let i = 0; i < AIR.viewSteps; i++) {
    const end = length * ((i + 1) / AIR.viewSteps) ** 2;
    const dt = end - before;
    const t = before + dt / 2;
    before = end;
    const r = Math.sqrt(r0 * r0 + t * t + 2 * r0 * t * cosUp);
    const h = r - AIR.planetRadiusM;
    const densityR = Math.exp(-h / AIR.rayleighScaleM);
    const densityM = Math.exp(-h / AIR.mieScaleM);
    const densityO = Math.max(1 - Math.abs(h - AIR.ozoneCentreM) / AIR.ozoneHalfWidthM, 0);
    const half: Vec3 = [passed[0] + (densityR * dt) / 2, passed[1] + (densityM * dt) / 2, passed[2] + (densityO * dt) / 2];
    passed = [passed[0] + densityR * dt, passed[1] + densityM * dt, passed[2] + densityO * dt];
    // The sun as seen from this point: the cosine of its angle from the local vertical.
    const sunCosUp = ((r0 + t * cosUp) * sun[1] + t * (dir[0] * sun[0] + dir[2] * sun[2])) / r;
    // After sunset the Earth stands between the sun and the lower air: no light reaches this
    // point if the ray towards the sun comes down to the ground on its way.
    const lowestM = sunCosUp >= 0 ? h : r * Math.sqrt(Math.max(1 - sunCosUp * sunCosUp, 0)) - AIR.planetRadiusM;
    const clear = smooth(SHADOW_EDGE_M[0], SHADOW_EDGE_M[1], lowestM);
    if (clear <= 0) continue;
    const toSun = depths(h, sunCosUp, toTop(h, sunCosUp), AIR.lightSteps);
    const reach = through([half[0] + toSun[0], half[1] + toSun[1], half[2] + toSun[2]]);
    for (let c = 0; c < 3; c++) {
      sum[c] =
        (sum[c] ?? 0) + (reach[c] ?? 0) * clear * ((AIR.rayleigh[c] ?? 0) * densityR * phaseR + AIR.mieScatter * densityM * phaseM) * dt;
    }
  }
  const lift = cosUp ** AIR.liftCurve;
  return [0, 1, 2].map(
    (c) => (sum[c] ?? 0) * (AIR.sun[c] ?? 0) * (AIR.horizonShare + (AIR.zenithLift[c] ?? 0) * lift),
  ) as Rgb;
}

/** How dark the island's ground is, for the light it sends back up. */
const GROUND_ALBEDO = 0.1;

/**
 * The light of the whole sky as nine spherical-harmonic colours, in the order the shaders read
 * them (see `skyIrradiance`), in the world's axes. Below the horizon it is the lit ground.
 */
export function skyHarmonics(sun: Vec3, samples = 500): Rgb[] {
  const out: Rgb[] = Array.from({ length: 9 }, () => [0, 0, 0]);
  const direct = sunLight(sun);
  let down: Rgb = [0, 0, 0];
  const add = (dir: Vec3, light: Rgb, weight: number): void => {
    const [x, y, z] = dir;
    const basis = [
      0.282095,
      0.488603 * y,
      0.488603 * z,
      0.488603 * x,
      1.092548 * x * y,
      1.092548 * y * z,
      0.315392 * (3 * z * z - 1),
      1.092548 * x * z,
      0.546274 * (x * x - y * y),
    ];
    basis.forEach((b, i) => {
      const colour = out[i];
      if (colour) for (let c = 0; c < 3; c++) colour[c] = (colour[c] ?? 0) + (light[c] ?? 0) * b * weight;
    });
  };
  const weight = (4 * Math.PI) / samples;
  const golden = Math.PI * (3 - Math.sqrt(5));
  const upper: { dir: Vec3; light: Rgb }[] = [];
  const lower: Vec3[] = [];
  for (let i = 0; i < samples; i++) {
    const y = 1 - (2 * (i + 0.5)) / samples;
    const ring = Math.sqrt(1 - y * y);
    const dir: Vec3 = [Math.cos(golden * i) * ring, y, Math.sin(golden * i) * ring];
    if (y >= 0) {
      const light = skyRadiance(dir, sun);
      upper.push({ dir, light });
      down = [down[0] + light[0] * y * weight, down[1] + light[1] * y * weight, down[2] + light[2] * y * weight];
    } else {
      lower.push(dir);
    }
  }
  // The ground sends back a little of what falls on it, from the sun and from the sky.
  const sunOnGround = Math.max(sun[1], 0);
  const ground = [0, 1, 2].map((c) => (GROUND_ALBEDO * ((direct[c] ?? 0) * sunOnGround + (down[c] ?? 0))) / Math.PI) as Rgb;
  for (const { dir, light } of upper) add(dir, light, weight);
  for (const dir of lower) add(dir, ground, weight);
  return out;
}

/** The nine spherical-harmonic weights of a direction, in the order the shaders read them. */
function harmonicBasis([x, y, z]: Vec3): number[] {
  return [
    0.282095,
    0.488603 * y,
    0.488603 * z,
    0.488603 * x,
    1.092548 * x * y,
    1.092548 * y * z,
    0.315392 * (3 * z * z - 1),
    1.092548 * x * z,
    0.546274 * (x * x - y * y),
  ];
}

/**
 * The same nine colours as `skyHarmonics`, but worked out from a picture of the sky: the one the
 * renderer has drawn, clouds, Moon glow and all, read back small. That makes the drawn sky the
 * only source of the light that falls from it.
 *
 * @param pixels the upper half of the sky, `width` by `height`, red, green, blue and one more
 *   value per pixel. Rows run from the zenith (first) down to the horizon; columns run once round
 *   the compass, the middle of the picture looking north and bearings growing to the right.
 * @param direct light arriving on a surface facing the sun or the Moon, whichever lights the land
 * @param towardsLight unit vector towards it
 */
export function harmonicsOfSky(pixels: ArrayLike<number>, width: number, height: number, direct: Rgb, towardsLight: Vec3): Rgb[] {
  const out: Rgb[] = Array.from({ length: 9 }, () => [0, 0, 0]);
  const add = (dir: Vec3, light: Rgb, weight: number): void => {
    harmonicBasis(dir).forEach((b, i) => {
      const colour = out[i];
      if (colour) for (let c = 0; c < 3; c++) colour[c] = (colour[c] ?? 0) + (light[c] ?? 0) * b * weight;
    });
  };
  const down: Rgb = [0, 0, 0];
  const rowAngle = Math.PI / 2 / height;
  const columnAngle = (2 * Math.PI) / width;
  for (let row = 0; row < height; row++) {
    // Each row is a ring of sky; how much sky it holds is exact, not just its middle times its width.
    const top = Math.PI / 2 - row * rowAngle;
    const elevation = top - rowAngle / 2;
    const ring = (Math.sin(top) - Math.sin(top - rowAngle)) * columnAngle;
    const y = Math.sin(elevation);
    const flat = Math.cos(elevation);
    for (let column = 0; column < width; column++) {
      const azimuth = ((column + 0.5) / width - 0.5) * 2 * Math.PI;
      const at = (row * width + column) * 4;
      const light: Rgb = [pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0];
      add([Math.sin(azimuth) * flat, y, -Math.cos(azimuth) * flat], light, ring);
      for (let c = 0; c < 3; c++) down[c] = (down[c] ?? 0) + (light[c] ?? 0) * y * ring;
    }
  }
  // Below the horizon is the ground, sending back a little of what falls on it.
  const onGround = Math.max(towardsLight[1], 0);
  const ground = [0, 1, 2].map((c) => (GROUND_ALBEDO * ((direct[c] ?? 0) * onGround + (down[c] ?? 0))) / Math.PI) as Rgb;
  const samples = 250;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < samples; i++) {
    const y = -(i + 0.5) / samples;
    const flat = Math.sqrt(1 - y * y);
    add([Math.cos(golden * i) * flat, y, Math.sin(golden * i) * flat], ground, (2 * Math.PI) / samples);
  }
  return out;
}
