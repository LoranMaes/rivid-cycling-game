//! Protocol version 1 message types.
//!
//! The JSON Schema in `protocol/schema/v1/protocol.schema.json` is the source of truth;
//! `tests/wire_fixtures.rs` checks these types against it.

use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u32 = 1;

/// Every message is an envelope carrying the protocol version next to the message fields.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Envelope<T> {
    pub v: u32,
    #[serde(flatten)]
    pub msg: T,
}

impl<T> Envelope<T> {
    pub fn new(msg: T) -> Self {
        Self { v: PROTOCOL_VERSION, msg }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ClientMessage {
    Hello {
        id: String,
        client: String,
        protocol_versions: Vec<u32>,
    },
    GetState {
        id: String,
    },
    ScanDevices {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        duration_ms: Option<u32>,
    },
    ConnectDevice {
        id: String,
        device_id: String,
    },
    DisconnectDevice {
        id: String,
        device_id: String,
    },
    SetSource {
        id: String,
        metric: Metric,
        device_id: Option<String>,
    },
    SetErgTarget {
        id: String,
        watts: u16,
    },
    SetSimulation {
        id: String,
        grade_pct: f64,
        wind_mps: f64,
        crr: f64,
        cda: f64,
    },
    SetSimulatorMode {
        id: String,
        enabled: bool,
    },
    SetSimulatorInput {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        power_w: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cadence_rpm: Option<f64>,
    },
}

impl ClientMessage {
    /// The client-chosen id that replies echo back as `replyTo`.
    pub fn id(&self) -> &str {
        match self {
            Self::Hello { id, .. }
            | Self::GetState { id }
            | Self::ScanDevices { id, .. }
            | Self::ConnectDevice { id, .. }
            | Self::DisconnectDevice { id, .. }
            | Self::SetSource { id, .. }
            | Self::SetErgTarget { id, .. }
            | Self::SetSimulation { id, .. }
            | Self::SetSimulatorMode { id, .. }
            | Self::SetSimulatorInput { id, .. } => id,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ServerMessage {
    Welcome {
        reply_to: String,
        protocol_version: u32,
        bridge_version: String,
        state: State,
    },
    Ack {
        reply_to: String,
    },
    Error {
        reply_to: Option<String>,
        code: ErrorCode,
        message: String,
    },
    Telemetry(Telemetry),
    State {
        state: State,
    },
    DeviceConnected {
        device: Device,
    },
    DeviceLost {
        device_id: String,
        reconnecting: bool,
    },
    ControlGranted {
        device_id: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Metric {
    Power,
    Cadence,
    HeartRate,
    Speed,
    Control,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ServiceKind {
    Ftms,
    CyclingPower,
    HeartRate,
    Csc,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceStatus {
    Discovered,
    Connecting,
    Connected,
    Reconnecting,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceKind {
    Ble,
    Simulated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ControlMode {
    #[default]
    None,
    Erg,
    Simulation,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorCode {
    UnsupportedVersion,
    BadRequest,
    UnknownDevice,
    NotConnected,
    Unsupported,
    ControlDenied,
    Timeout,
    BluetoothUnavailable,
    Internal,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub name: String,
    pub kind: DeviceKind,
    pub rssi: Option<i16>,
    pub services: Vec<ServiceKind>,
    pub status: DeviceStatus,
    pub remembered: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceStatusEntry {
    pub device_id: String,
    pub status: DeviceStatus,
}

/// A device id per metric. `None` means "no device" in `State::sources`
/// and "choose automatically" in `State::source_overrides`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sources {
    pub power: Option<String>,
    pub cadence: Option<String>,
    pub heart_rate: Option<String>,
    pub speed: Option<String>,
    pub control: Option<String>,
}

impl Sources {
    pub fn get(&self, metric: Metric) -> Option<&str> {
        match metric {
            Metric::Power => self.power.as_deref(),
            Metric::Cadence => self.cadence.as_deref(),
            Metric::HeartRate => self.heart_rate.as_deref(),
            Metric::Speed => self.speed.as_deref(),
            Metric::Control => self.control.as_deref(),
        }
    }

    pub fn set(&mut self, metric: Metric, device_id: Option<String>) {
        match metric {
            Metric::Power => self.power = device_id,
            Metric::Cadence => self.cadence = device_id,
            Metric::HeartRate => self.heart_rate = device_id,
            Metric::Speed => self.speed = device_id,
            Metric::Control => self.control = device_id,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulationParams {
    pub grade_pct: f64,
    pub wind_mps: f64,
    pub crr: f64,
    pub cda: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlState {
    pub device_id: Option<String>,
    pub granted: bool,
    pub mode: ControlMode,
    pub erg_watts: Option<f64>,
    pub simulation: Option<SimulationParams>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub erg: bool,
    pub simulation: bool,
    pub power_min_w: Option<f64>,
    pub power_max_w: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub simulator_mode: bool,
    pub scanning: bool,
    pub devices: Vec<Device>,
    pub sources: Sources,
    pub source_overrides: Sources,
    pub control: ControlState,
    pub capabilities: Option<Capabilities>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Telemetry {
    /// Milliseconds since the Unix epoch.
    pub t: u64,
    pub power_w: Option<f64>,
    pub cadence_rpm: Option<f64>,
    pub heart_rate_bpm: Option<f64>,
    pub speed_kph: Option<f64>,
    pub devices: Vec<DeviceStatusEntry>,
}
