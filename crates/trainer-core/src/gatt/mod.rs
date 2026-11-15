//! Encoders and parsers for the Bluetooth GATT characteristics the game uses.
//!
//! All multi-byte fields are little-endian. Parsers never index past the end of a packet:
//! a packet shorter than its flags imply yields [`ParseError::TooShort`].

pub mod csc;
pub mod cycling_power;
pub mod ftms;
pub mod heart_rate;
pub mod uuids;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ParseError {
    #[error("packet too short: needed {expected} bytes, got {actual}")]
    TooShort { expected: usize, actual: usize },
    #[error("invalid packet: {0}")]
    Invalid(&'static str),
}

/// Cumulative crank revolutions and the time of the last crank event, in 1/1024 s.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RevData {
    pub revolutions: u16,
    pub event_time_1024: u16,
}

/// Cumulative wheel revolutions and the time of the last wheel event, in 1/1024 s.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WheelRevData {
    pub revolutions: u32,
    pub event_time_1024: u16,
}

/// Cadence between two crank events. Both counters wrap at 16 bits.
/// Returns `None` when no time passed between the two events.
pub fn cadence_rpm(prev: RevData, next: RevData) -> Option<f32> {
    let ticks = next.event_time_1024.wrapping_sub(prev.event_time_1024);
    if ticks == 0 {
        return None;
    }
    let revolutions = next.revolutions.wrapping_sub(prev.revolutions);
    Some(f32::from(revolutions) * 60.0 * 1024.0 / f32::from(ticks))
}

/// Sequential little-endian reader that reports truncation instead of panicking.
pub(crate) struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    pub(crate) fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    fn take(&mut self, len: usize) -> Result<&'a [u8], ParseError> {
        let end = self.pos + len;
        let bytes = self
            .data
            .get(self.pos..end)
            .ok_or(ParseError::TooShort { expected: end, actual: self.data.len() })?;
        self.pos = end;
        Ok(bytes)
    }

    pub(crate) fn skip(&mut self, len: usize) -> Result<(), ParseError> {
        self.take(len).map(|_| ())
    }

    pub(crate) fn u8(&mut self) -> Result<u8, ParseError> {
        Ok(self.take(1)?[0])
    }

    pub(crate) fn u16(&mut self) -> Result<u16, ParseError> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    pub(crate) fn i16(&mut self) -> Result<i16, ParseError> {
        let b = self.take(2)?;
        Ok(i16::from_le_bytes([b[0], b[1]]))
    }

    pub(crate) fn u24(&mut self) -> Result<u32, ParseError> {
        let b = self.take(3)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], 0]))
    }

    pub(crate) fn u32(&mut self) -> Result<u32, ParseError> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub(crate) fn remaining(&self) -> usize {
        self.data.len() - self.pos
    }

    pub(crate) fn rev_data(&mut self) -> Result<RevData, ParseError> {
        Ok(RevData { revolutions: self.u16()?, event_time_1024: self.u16()? })
    }
}
