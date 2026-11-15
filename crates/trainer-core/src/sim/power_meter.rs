//! A simulated crank power meter: reads slightly higher than the trainer and counts crank revolutions.

use crate::gatt::{RevData, cycling_power};

/// Pedal power meters read a little above a trainer, which measures after drivetrain losses.
const POWER_FACTOR: f32 = 1.02;

#[derive(Default)]
pub struct SimPowerMeter {
    clock_s: f64,
    crank_phase: f64,
    revolutions: u64,
    last_event_s: f64,
}

impl SimPowerMeter {
    pub fn step(&mut self, dt_s: f32, cadence_rpm: f32) {
        let revs_per_s = f64::from(cadence_rpm) / 60.0;
        self.clock_s += f64::from(dt_s);
        self.crank_phase += revs_per_s * f64::from(dt_s);
        if self.crank_phase >= 1.0 {
            let whole = self.crank_phase.floor();
            self.crank_phase -= whole;
            self.revolutions += whole as u64;
            // The last whole revolution finished a fraction of a turn ago.
            self.last_event_s = self.clock_s - self.crank_phase / revs_per_s;
        }
    }

    pub fn measurement(&self, trainer_power_w: f32) -> Vec<u8> {
        let crank = RevData {
            revolutions: (self.revolutions % 65_536) as u16,
            event_time_1024: ((self.last_event_s * 1024.0).round() as u64 % 65_536) as u16,
        };
        cycling_power::encode((trainer_power_w * POWER_FACTOR).round() as i16, crank)
    }
}
