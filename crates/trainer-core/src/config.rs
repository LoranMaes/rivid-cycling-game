//! What the hub keeps between runs.

use serde::{Deserialize, Serialize};

use crate::wire::{ServiceKind, Sources};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct HubConfig {
    /// Never stored: each run starts with real devices unless the bridge is started with `--sim`.
    #[serde(skip)]
    pub simulator_mode: bool,
    /// Bluetooth devices to reconnect to automatically.
    pub remembered: Vec<RememberedDevice>,
    /// The user's explicit choice of device per metric.
    pub source_overrides: Sources,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RememberedDevice {
    pub id: String,
    pub name: String,
    pub services: Vec<ServiceKind>,
}
