//! Cycling Power Measurement (0x2A63).

use super::{ParseError, Reader, RevData};

const FLAG_PEDAL_BALANCE: u16 = 1 << 0;
const FLAG_ACCUMULATED_TORQUE: u16 = 1 << 2;
const FLAG_WHEEL_DATA: u16 = 1 << 4;
const FLAG_CRANK_DATA: u16 = 1 << 5;

#[derive(Debug, Clone, PartialEq)]
pub struct PowerMeasurement {
    pub power_w: i16,
    pub crank: Option<RevData>,
}

pub fn parse(data: &[u8]) -> Result<PowerMeasurement, ParseError> {
    let mut r = Reader::new(data);
    let flags = r.u16()?;
    let power_w = r.i16()?;
    if flags & FLAG_PEDAL_BALANCE != 0 {
        r.skip(1)?;
    }
    if flags & FLAG_ACCUMULATED_TORQUE != 0 {
        r.skip(2)?;
    }
    if flags & FLAG_WHEEL_DATA != 0 {
        r.skip(6)?;
    }
    let crank = if flags & FLAG_CRANK_DATA != 0 { Some(r.rev_data()?) } else { None };
    Ok(PowerMeasurement { power_w, crank })
}

/// Encodes a measurement carrying power and crank revolution data.
pub fn encode(power_w: i16, crank: RevData) -> Vec<u8> {
    let mut out = Vec::with_capacity(8);
    out.extend_from_slice(&FLAG_CRANK_DATA.to_le_bytes());
    out.extend_from_slice(&power_w.to_le_bytes());
    out.extend_from_slice(&crank.revolutions.to_le_bytes());
    out.extend_from_slice(&crank.event_time_1024.to_le_bytes());
    out
}
