//! The seam between the hub and whatever carries GATT traffic: real Bluetooth or the simulator.

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use tokio::sync::{broadcast, mpsc};
use uuid::Uuid;

use crate::wire::{DeviceKind, ServiceKind};

#[derive(Debug, Clone, PartialEq)]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    pub kind: DeviceKind,
    pub rssi: Option<i16>,
    pub services: Vec<ServiceKind>,
}

/// A value pushed by a device on a characteristic (a notification or an indication).
#[derive(Debug, Clone, PartialEq)]
pub struct Notification {
    pub characteristic: Uuid,
    pub value: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum TransportError {
    /// The transport itself cannot be used: no adapter, Bluetooth off, permission denied.
    #[error("Bluetooth is unavailable: {0}")]
    Unavailable(String),
    #[error("device not found")]
    NotFound,
    #[error("the device does not support this")]
    NotSupported,
    #[error("{0}")]
    Failed(String),
}

#[async_trait]
pub trait Transport: Send + Sync {
    /// Reports devices as they are found, then returns when the scan is over.
    async fn scan(&self, duration: Duration, found: mpsc::Sender<DeviceInfo>) -> Result<(), TransportError>;

    async fn connect(&self, device_id: &str) -> Result<Arc<dyn DeviceLink>, TransportError>;
}

#[async_trait]
pub trait DeviceLink: Send + Sync {
    fn info(&self) -> DeviceInfo;

    async fn read(&self, characteristic: Uuid) -> Result<Vec<u8>, TransportError>;

    async fn write(&self, characteristic: Uuid, value: &[u8]) -> Result<(), TransportError>;

    /// Asks the device to push values for this characteristic.
    async fn subscribe(&self, characteristic: Uuid) -> Result<(), TransportError>;

    /// Values pushed by the device. The receiver reports `Closed` when the link is lost.
    fn notifications(&self) -> broadcast::Receiver<Notification>;

    async fn disconnect(&self);
}
