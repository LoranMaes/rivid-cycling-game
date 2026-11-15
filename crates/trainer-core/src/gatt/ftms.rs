//! Fitness Machine Service (0x1826): Indoor Bike Data, Feature, Supported Power Range,
//! Control Point and Status.

use super::{ParseError, Reader};

// ---------------------------------------------------------------- Indoor Bike Data (0x2AD2)

const IBD_MORE_DATA: u16 = 1 << 0; // when clear, instantaneous speed is present
const IBD_AVERAGE_SPEED: u16 = 1 << 1;
const IBD_CADENCE: u16 = 1 << 2;
const IBD_AVERAGE_CADENCE: u16 = 1 << 3;
const IBD_DISTANCE: u16 = 1 << 4;
const IBD_RESISTANCE: u16 = 1 << 5;
const IBD_POWER: u16 = 1 << 6;
const IBD_AVERAGE_POWER: u16 = 1 << 7;
const IBD_ENERGY: u16 = 1 << 8;
const IBD_HEART_RATE: u16 = 1 << 9;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct IndoorBikeData {
    pub speed_kph: Option<f32>,
    pub cadence_rpm: Option<f32>,
    pub power_w: Option<i16>,
    pub heart_rate_bpm: Option<u8>,
    pub distance_m: Option<u32>,
    pub resistance_level: Option<i16>,
}

pub fn parse_indoor_bike_data(data: &[u8]) -> Result<IndoorBikeData, ParseError> {
    let mut r = Reader::new(data);
    let flags = r.u16()?;
    let mut out = IndoorBikeData::default();
    if flags & IBD_MORE_DATA == 0 {
        out.speed_kph = Some(f32::from(r.u16()?) * 0.01);
    }
    if flags & IBD_AVERAGE_SPEED != 0 {
        r.skip(2)?;
    }
    if flags & IBD_CADENCE != 0 {
        out.cadence_rpm = Some(f32::from(r.u16()?) * 0.5);
    }
    if flags & IBD_AVERAGE_CADENCE != 0 {
        r.skip(2)?;
    }
    if flags & IBD_DISTANCE != 0 {
        out.distance_m = Some(r.u24()?);
    }
    if flags & IBD_RESISTANCE != 0 {
        out.resistance_level = Some(r.i16()?);
    }
    if flags & IBD_POWER != 0 {
        out.power_w = Some(r.i16()?);
    }
    if flags & IBD_AVERAGE_POWER != 0 {
        r.skip(2)?;
    }
    if flags & IBD_ENERGY != 0 {
        r.skip(5)?;
    }
    if flags & IBD_HEART_RATE != 0 {
        out.heart_rate_bpm = Some(r.u8()?);
    }
    // Metabolic equivalent, elapsed and remaining time follow; nothing after heart rate is used.
    Ok(out)
}

/// Encodes a packet with instantaneous speed, cadence and power.
pub fn encode_indoor_bike_data(speed_kph: f32, cadence_rpm: f32, power_w: i16) -> Vec<u8> {
    let mut out = Vec::with_capacity(8);
    out.extend_from_slice(&(IBD_CADENCE | IBD_POWER).to_le_bytes());
    out.extend_from_slice(&scaled_u16(speed_kph, 0.01).to_le_bytes());
    out.extend_from_slice(&scaled_u16(cadence_rpm, 0.5).to_le_bytes());
    out.extend_from_slice(&power_w.to_le_bytes());
    out
}

fn scaled_u16(value: f32, resolution: f32) -> u16 {
    (value / resolution).round().clamp(0.0, f32::from(u16::MAX)) as u16
}

fn scaled_i16(value: f32, resolution: f32) -> i16 {
    (value / resolution).round().clamp(f32::from(i16::MIN), f32::from(i16::MAX)) as i16
}

fn scaled_u8(value: f32, resolution: f32) -> u8 {
    (value / resolution).round().clamp(0.0, f32::from(u8::MAX)) as u8
}

// ---------------------------------------------------------------- Feature (0x2ACC)

const TARGET_POWER: u32 = 1 << 3;
const TARGET_SIMULATION: u32 = 1 << 13;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Features {
    /// Fitness Machine Features bit field.
    pub machine: u32,
    /// Target Setting Features bit field.
    pub target: u32,
}

impl Features {
    pub fn parse(data: &[u8]) -> Result<Self, ParseError> {
        let mut r = Reader::new(data);
        Ok(Self { machine: r.u32()?, target: r.u32()? })
    }

    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(8);
        out.extend_from_slice(&self.machine.to_le_bytes());
        out.extend_from_slice(&self.target.to_le_bytes());
        out
    }

    /// ERG mode: the trainer accepts a target power.
    pub fn supports_power_target(&self) -> bool {
        self.target & TARGET_POWER != 0
    }

    /// The trainer accepts indoor bike simulation parameters (gradient, wind, Crr, Cw).
    pub fn supports_simulation(&self) -> bool {
        self.target & TARGET_SIMULATION != 0
    }
}

// ---------------------------------------------------------------- Supported Power Range (0x2AD8)

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PowerRange {
    pub min_w: i16,
    pub max_w: i16,
    pub step_w: u16,
}

impl PowerRange {
    pub fn parse(data: &[u8]) -> Result<Self, ParseError> {
        let mut r = Reader::new(data);
        Ok(Self { min_w: r.i16()?, max_w: r.i16()?, step_w: r.u16()? })
    }

    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(6);
        out.extend_from_slice(&self.min_w.to_le_bytes());
        out.extend_from_slice(&self.max_w.to_le_bytes());
        out.extend_from_slice(&self.step_w.to_le_bytes());
        out
    }
}

// ---------------------------------------------------------------- Control Point (0x2AD9)

const OP_REQUEST_CONTROL: u8 = 0x00;
const OP_RESET: u8 = 0x01;
const OP_SET_TARGET_POWER: u8 = 0x05;
const OP_SET_SIMULATION: u8 = 0x11;
const OP_RESPONSE: u8 = 0x80;

/// Air density used to turn a drag area (CdA) into the wind resistance coefficient FTMS expects.
const AIR_DENSITY: f32 = 1.225;

/// Wind resistance coefficient in kg/m for a drag area in m².
pub fn cw_from_cda(cda: f32) -> f32 {
    0.5 * AIR_DENSITY * cda
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ControlCommand {
    RequestControl,
    Reset,
    SetTargetPower { watts: i16 },
    SetSimulation { wind_mps: f32, grade_pct: f32, crr: f32, cw: f32 },
}

impl ControlCommand {
    pub fn opcode(&self) -> u8 {
        match self {
            Self::RequestControl => OP_REQUEST_CONTROL,
            Self::Reset => OP_RESET,
            Self::SetTargetPower { .. } => OP_SET_TARGET_POWER,
            Self::SetSimulation { .. } => OP_SET_SIMULATION,
        }
    }

    pub fn encode(&self) -> Vec<u8> {
        let mut out = vec![self.opcode()];
        match *self {
            Self::RequestControl | Self::Reset => {}
            Self::SetTargetPower { watts } => out.extend_from_slice(&watts.to_le_bytes()),
            Self::SetSimulation { wind_mps, grade_pct, crr, cw } => {
                out.extend_from_slice(&scaled_i16(wind_mps, 0.001).to_le_bytes());
                out.extend_from_slice(&scaled_i16(grade_pct, 0.01).to_le_bytes());
                out.push(scaled_u8(crr, 0.0001));
                out.push(scaled_u8(cw, 0.01));
            }
        }
        out
    }

    pub fn parse(data: &[u8]) -> Result<Self, ParseError> {
        let mut r = Reader::new(data);
        match r.u8()? {
            OP_REQUEST_CONTROL => Ok(Self::RequestControl),
            OP_RESET => Ok(Self::Reset),
            OP_SET_TARGET_POWER => Ok(Self::SetTargetPower { watts: r.i16()? }),
            OP_SET_SIMULATION => Ok(Self::SetSimulation {
                wind_mps: f32::from(r.i16()?) * 0.001,
                grade_pct: f32::from(r.i16()?) * 0.01,
                crr: f32::from(r.u8()?) * 0.0001,
                cw: f32::from(r.u8()?) * 0.01,
            }),
            _ => Err(ParseError::Invalid("unsupported control point opcode")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResultCode {
    Success,
    OpCodeNotSupported,
    InvalidParameter,
    OperationFailed,
    ControlNotPermitted,
}

impl ResultCode {
    fn from_byte(byte: u8) -> Result<Self, ParseError> {
        match byte {
            0x01 => Ok(Self::Success),
            0x02 => Ok(Self::OpCodeNotSupported),
            0x03 => Ok(Self::InvalidParameter),
            0x04 => Ok(Self::OperationFailed),
            0x05 => Ok(Self::ControlNotPermitted),
            _ => Err(ParseError::Invalid("unknown control point result code")),
        }
    }

    fn to_byte(self) -> u8 {
        match self {
            Self::Success => 0x01,
            Self::OpCodeNotSupported => 0x02,
            Self::InvalidParameter => 0x03,
            Self::OperationFailed => 0x04,
            Self::ControlNotPermitted => 0x05,
        }
    }
}

/// The indication a trainer sends on the Control Point after each command.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ControlResponse {
    pub request_opcode: u8,
    pub result: ResultCode,
}

impl ControlResponse {
    pub fn parse(data: &[u8]) -> Result<Self, ParseError> {
        let mut r = Reader::new(data);
        if r.u8()? != OP_RESPONSE {
            return Err(ParseError::Invalid("not a control point response"));
        }
        Ok(Self { request_opcode: r.u8()?, result: ResultCode::from_byte(r.u8()?)? })
    }

    pub fn encode(&self) -> Vec<u8> {
        vec![OP_RESPONSE, self.request_opcode, self.result.to_byte()]
    }
}

// ---------------------------------------------------------------- Status (0x2ADA)

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MachineStatus {
    Reset,
    TargetPowerChanged { watts: i16 },
    SimulationParamsChanged,
    ControlPermissionLost,
    Other(u8),
}

impl MachineStatus {
    pub fn parse(data: &[u8]) -> Result<Self, ParseError> {
        let mut r = Reader::new(data);
        Ok(match r.u8()? {
            0x01 => Self::Reset,
            0x08 => Self::TargetPowerChanged { watts: r.i16()? },
            0x12 => Self::SimulationParamsChanged,
            0xFF => Self::ControlPermissionLost,
            other => Self::Other(other),
        })
    }
}
