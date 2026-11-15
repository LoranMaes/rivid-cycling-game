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

type Started = Option<Result<Arc<dyn Transport>, TransportError>>;

/// A transport that starts in the background.
///
/// Opening Bluetooth can take seconds, and on macOS it waits for as long as a permission
/// dialog stays open. Users of a `LazyTransport` never wait for that: until start-up has
/// finished, every request fails at once with `Unavailable`, and works as soon as it has.
pub struct LazyTransport {
    started: tokio::sync::watch::Receiver<Started>,
    not_ready: String,
}

impl LazyTransport {
    /// Runs `init` on a background task. `not_ready` is the message for requests made before it finishes.
    /// Must be called inside a Tokio runtime.
    pub fn start<F>(init: F, not_ready: impl Into<String>) -> Arc<Self>
    where
        F: Future<Output = Result<Arc<dyn Transport>, TransportError>> + Send + 'static,
    {
        let (tx, started) = tokio::sync::watch::channel(None);
        tokio::spawn(async move {
            let _ = tx.send(Some(init.await));
        });
        Arc::new(Self { started, not_ready: not_ready.into() })
    }

    fn get(&self) -> Result<Arc<dyn Transport>, TransportError> {
        match &*self.started.borrow() {
            Some(result) => result.clone(),
            None => Err(TransportError::Unavailable(self.not_ready.clone())),
        }
    }

    /// Waits up to `timeout` for start-up to finish, and reports how it went.
    pub async fn wait_ready(&self, timeout: Duration) -> Result<(), TransportError> {
        let mut started = self.started.clone();
        // An error here means start-up was dropped or timed out; `get` then gives the right answer.
        let _ = tokio::time::timeout(timeout, started.wait_for(Option::is_some)).await;
        self.get().map(|_| ())
    }
}

#[async_trait]
impl Transport for LazyTransport {
    async fn scan(&self, duration: Duration, found: mpsc::Sender<DeviceInfo>) -> Result<(), TransportError> {
        self.get()?.scan(duration, found).await
    }

    async fn connect(&self, device_id: &str) -> Result<Arc<dyn DeviceLink>, TransportError> {
        self.get()?.connect(device_id).await
    }
}
