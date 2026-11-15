//! Heart Rate Measurement (0x2A37).

use super::{ParseError, Reader};

const FLAG_U16_VALUE: u8 = 1 << 0;
const FLAG_ENERGY: u8 = 1 << 3;
const FLAG_RR: u8 = 1 << 4;

#[derive(Debug, Clone, PartialEq)]
pub struct HeartRateMeasurement {
    pub bpm: u16,
    /// Beat-to-beat intervals in seconds, oldest first.
    pub rr_intervals_s: Vec<f32>,
}

pub fn parse(data: &[u8]) -> Result<HeartRateMeasurement, ParseError> {
    let mut r = Reader::new(data);
    let flags = r.u8()?;
    let bpm = if flags & FLAG_U16_VALUE != 0 { r.u16()? } else { u16::from(r.u8()?) };
    if flags & FLAG_ENERGY != 0 {
        r.skip(2)?;
    }
    let mut rr_intervals_s = Vec::new();
    if flags & FLAG_RR != 0 {
        while r.remaining() >= 2 {
            rr_intervals_s.push(f32::from(r.u16()?) / 1024.0);
        }
    }
    Ok(HeartRateMeasurement { bpm, rr_intervals_s })
}

/// Encodes a measurement with an 8-bit value and no optional fields.
pub fn encode(bpm: u8) -> Vec<u8> {
    vec![0x00, bpm]
}
