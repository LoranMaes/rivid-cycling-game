// The colour of the sky and of sunlight for any position of the sun.
//
// Light from the sun is followed through the air once (single scattering by air molecules and by
// haze, with ozone taking out some orange), plus a flat allowance for light scattered more than
// once. The same model exists twice: here, for the light falling on surfaces, and as GLSL
// (`SKY_BAKE_FRAGMENT`, built from the constants below) for the picture of the sky itself.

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

/** Light arriving on a surface that faces the sun. */
export function sunLight(sun: Vec3): Rgb {
  const cosUp = Math.max(sun[1], 0.01);
  const t = through(depths(AIR.observerM, cosUp, toTop(AIR.observerM, cosUp), 24));
  return [AIR.sun[0] * t[0], AIR.sun[1] * t[1], AIR.sun[2] * t[2]];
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
    const toSun = depths(h, sunCosUp, toTop(h, sunCosUp), AIR.lightSteps);
    const reach = through([half[0] + toSun[0], half[1] + toSun[1], half[2] + toSun[2]]);
    for (let c = 0; c < 3; c++) {
      sum[c] = (sum[c] ?? 0) + (reach[c] ?? 0) * ((AIR.rayleigh[c] ?? 0) * densityR * phaseR + AIR.mieScatter * densityM * phaseM) * dt;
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
