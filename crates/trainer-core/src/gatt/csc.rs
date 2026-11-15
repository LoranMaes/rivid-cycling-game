//! Cycling Speed and Cadence Measurement (0x2A5B).

use super::{ParseError, Reader, RevData, WheelRevData};

const FLAG_WHEEL: u8 = 1 << 0;
const FLAG_CRANK: u8 = 1 << 1;

#[derive(Debug, Clone, PartialEq)]
pub struct CscMeasurement {
    pub wheel: Option<WheelRevData>,
    pub crank: Option<RevData>,
}

pub fn parse(data: &[u8]) -> Result<CscMeasurement, ParseError> {
    let mut r = Reader::new(data);
    let flags = r.u8()?;
    let wheel = if flags & FLAG_WHEEL != 0 {
        Some(WheelRevData { revolutions: r.u32()?, event_time_1024: r.u16()? })
    } else {
        None
    };
    let crank = if flags & FLAG_CRANK != 0 { Some(r.rev_data()?) } else { None };
    Ok(CscMeasurement { wheel, crank })
}
