//! A pure model of a smart trainer: no timers, no transport.

use super::SimMode;
use super::physics::step_speed;
use crate::gatt::ftms::{ControlCommand, ControlResponse, Features, ResultCode, encode_indoor_bike_data};

const RIDER_AND_BIKE_KG: f32 = 83.0;
const DEFAULT_POWER_W: f32 = 150.0;
const DEFAULT_CADENCE_RPM: f32 = 90.0;
/// Road metres per crank revolution of the simulated rider's single gear.
const GEAR_DEVELOPMENT_M: f32 = 5.9;
const MAX_CADENCE_RPM: f32 = 130.0;
const ERG_TIME_CONSTANT_S: f32 = 1.5;
const FLAT_CRR: f32 = 0.004;
const FLAT_CW: f32 = 0.196;

pub struct SimTrainer {
    features: Features,
    input_power_w: f32,
    input_cadence_rpm: f32,
    mode: SimMode,
    control_granted: bool,
    power_w: f32,
    speed_mps: f32,
    cadence_rpm: f32,
}

impl SimTrainer {
    pub fn new(features: Features) -> Self {
        Self {
            features,
            input_power_w: DEFAULT_POWER_W,
            input_cadence_rpm: DEFAULT_CADENCE_RPM,
            mode: SimMode::None,
            control_granted: false,
            power_w: DEFAULT_POWER_W,
            speed_mps: 0.0,
            cadence_rpm: DEFAULT_CADENCE_RPM,
        }
    }

    pub fn features(&self) -> Features {
        self.features
    }

    /// What the simulated rider does. `None` leaves a value unchanged.
    pub fn set_input(&mut self, power_w: Option<f32>, cadence_rpm: Option<f32>) {
        if let Some(power) = power_w {
            self.input_power_w = power.max(0.0);
        }
        if let Some(cadence) = cadence_rpm {
            self.input_cadence_rpm = cadence.max(0.0);
        }
    }

    pub fn mode(&self) -> SimMode {
        self.mode
    }

    pub fn control_granted(&self) -> bool {
        self.control_granted
    }

    pub fn power_w(&self) -> f32 {
        self.power_w
    }

    pub fn speed_kph(&self) -> f32 {
        self.speed_mps * 3.6
    }

    pub fn cadence_rpm(&self) -> f32 {
        self.cadence_rpm
    }

    pub fn step(&mut self, dt_s: f32) {
        let (grade_pct, wind_mps, crr, cw) = match self.mode {
            SimMode::Simulation { grade_pct, wind_mps, crr, cw } => (grade_pct, wind_mps, crr, cw),
            SimMode::None | SimMode::Erg { .. } => (0.0, 0.0, FLAT_CRR, FLAT_CW),
        };
        match self.mode {
            SimMode::Erg { watts } => {
                let blend = 1.0 - (-dt_s / ERG_TIME_CONSTANT_S).exp();
                self.power_w += (f32::from(watts) - self.power_w) * blend;
            }
            SimMode::None | SimMode::Simulation { .. } => self.power_w = self.input_power_w,
        }
        self.speed_mps =
            step_speed(self.speed_mps, self.power_w, grade_pct, wind_mps, crr, cw, RIDER_AND_BIKE_KG, dt_s);
        self.cadence_rpm = match self.mode {
            // On a simulated road the fixed gear ties cadence to speed, so a climb slows the legs.
            SimMode::Simulation { .. } => (self.speed_mps / GEAR_DEVELOPMENT_M * 60.0).min(MAX_CADENCE_RPM),
            SimMode::None | SimMode::Erg { .. } => self.input_cadence_rpm,
        };
    }

    /// Handles a write to the Control Point and returns the response indication.
    pub fn write_control(&mut self, data: &[u8]) -> Vec<u8> {
        let request_opcode = data.first().copied().unwrap_or(0xFF);
        let result = match ControlCommand::parse(data) {
            Err(_) => ResultCode::OpCodeNotSupported,
            Ok(ControlCommand::RequestControl) => {
                self.control_granted = true;
                ResultCode::Success
            }
            Ok(_) if !self.control_granted => ResultCode::ControlNotPermitted,
            Ok(ControlCommand::Reset) => {
                self.forget_control();
                ResultCode::Success
            }
            Ok(ControlCommand::SetTargetPower { watts }) if self.features.supports_power_target() => {
                self.mode = SimMode::Erg { watts };
                ResultCode::Success
            }
            Ok(ControlCommand::SetSimulation { wind_mps, grade_pct, crr, cw })
                if self.features.supports_simulation() =>
            {
                self.mode = SimMode::Simulation { grade_pct, wind_mps, crr, cw };
                ResultCode::Success
            }
            Ok(_) => ResultCode::OpCodeNotSupported,
        };
        ControlResponse { request_opcode, result }.encode()
    }

    /// The trainer drops control and its target, as it does after a reset or a lost connection.
    pub fn forget_control(&mut self) {
        self.control_granted = false;
        self.mode = SimMode::None;
    }

    /// The trainer takes control back but keeps resisting as it was.
    pub fn revoke_control(&mut self) {
        self.control_granted = false;
    }

    pub fn indoor_bike_data(&self) -> Vec<u8> {
        encode_indoor_bike_data(self.speed_kph(), self.cadence_rpm, self.power_w.round() as i16)
    }
}
