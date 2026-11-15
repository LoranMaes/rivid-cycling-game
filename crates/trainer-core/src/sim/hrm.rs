//! A simulated heart-rate strap whose reading follows power with a lag.

use crate::gatt::heart_rate;

const RESTING_BPM: f32 = 60.0;
const MAX_BPM: f32 = 190.0;
const BPM_PER_WATT: f32 = 0.45;
const TIME_CONSTANT_S: f32 = 30.0;

pub struct SimHrm {
    bpm: f32,
}

impl Default for SimHrm {
    fn default() -> Self {
        Self { bpm: RESTING_BPM }
    }
}

impl SimHrm {
    pub fn step(&mut self, dt_s: f32, power_w: f32) {
        let target = (RESTING_BPM + BPM_PER_WATT * power_w).clamp(RESTING_BPM, MAX_BPM);
        self.bpm += (target - self.bpm) * (1.0 - (-dt_s / TIME_CONSTANT_S).exp());
    }

    pub fn measurement(&self) -> Vec<u8> {
        heart_rate::encode(self.bpm.round() as u8)
    }
}
