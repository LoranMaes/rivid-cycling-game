//! Trainer and sensor logic shared by the bridge and, later, phone apps.
pub mod gatt;
pub mod wire;
pub mod sim;
pub mod transport;
pub mod config;
pub mod hub;
#[cfg(feature = "ble")]
pub mod ble;
