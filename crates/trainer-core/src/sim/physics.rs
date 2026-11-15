//! Road physics for the simulated trainer.

const GRAVITY: f32 = 9.80665;

/// Lowest speed used when turning forces into work, so a stationary bike can start rolling downhill.
const MIN_RATE_MPS: f32 = 0.1;

/// Next speed in m/s after `dt_s` seconds.
///
/// Integrates kinetic energy rather than acceleration, which stays stable at a standstill:
/// `energy = ½·m·v² + (power − (f_gravity + f_roll + f_aero) · max(v, 0.1)) · dt`.
/// `cw` is the wind resistance coefficient in kg/m (½ · air density · CdA).
/// The client's ride physics uses the same method.
#[allow(clippy::too_many_arguments)]
pub fn step_speed(
    v: f32,
    wheel_power_w: f32,
    grade_pct: f32,
    wind_mps: f32,
    crr: f32,
    cw: f32,
    mass_kg: f32,
    dt_s: f32,
) -> f32 {
    let theta = (grade_pct / 100.0).atan();
    let f_gravity = mass_kg * GRAVITY * theta.sin();
    let f_roll = mass_kg * GRAVITY * theta.cos() * crr;
    let air = v + wind_mps;
    let f_aero = cw * air * air.abs();
    let rate = v.max(MIN_RATE_MPS);
    let energy = 0.5 * mass_kg * v * v + (wheel_power_w - (f_gravity + f_roll + f_aero) * rate) * dt_s;
    if energy > 0.0 { (2.0 * energy / mass_kg).sqrt() } else { 0.0 }
}
