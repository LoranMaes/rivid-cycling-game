//! Service and characteristic UUIDs.

use uuid::Uuid;

/// Expands a 16-bit Bluetooth SIG id to the full base UUID
/// `0000xxxx-0000-1000-8000-00805f9b34fb`.
pub const fn uuid16(short: u16) -> Uuid {
    Uuid::from_u128(((short as u128) << 96) | 0x0000_0000_0000_1000_8000_0080_5f9b_34fb)
}

pub const FTMS_SERVICE: Uuid = uuid16(0x1826);
pub const INDOOR_BIKE_DATA: Uuid = uuid16(0x2AD2);
pub const FITNESS_MACHINE_FEATURE: Uuid = uuid16(0x2ACC);
pub const FTMS_CONTROL_POINT: Uuid = uuid16(0x2AD9);
pub const FTMS_STATUS: Uuid = uuid16(0x2ADA);
pub const SUPPORTED_POWER_RANGE: Uuid = uuid16(0x2AD8);

pub const CYCLING_POWER_SERVICE: Uuid = uuid16(0x1818);
pub const CYCLING_POWER_MEASUREMENT: Uuid = uuid16(0x2A63);

pub const HEART_RATE_SERVICE: Uuid = uuid16(0x180D);
pub const HEART_RATE_MEASUREMENT: Uuid = uuid16(0x2A37);

pub const CSC_SERVICE: Uuid = uuid16(0x1816);
pub const CSC_MEASUREMENT: Uuid = uuid16(0x2A5B);
