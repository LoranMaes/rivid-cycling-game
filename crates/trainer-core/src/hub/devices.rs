//! Per-device bookkeeping and the helper tasks that connect, listen and scan.

use std::sync::Arc;
use std::time::Duration;

use tokio::sync::broadcast::{self, error::RecvError};
use tokio::sync::mpsc;

use super::telemetry::DeviceData;
use super::{HubError, Msg, Reply, SIM_PREFIX};
use crate::gatt::ftms::{Features, PowerRange};
use crate::gatt::uuids;
use crate::transport::{DeviceInfo, DeviceLink, Notification, Transport, TransportError};
use crate::wire::{DeviceKind, DeviceStatus, ServiceKind};

/// A device the hub knows about, connected or not.
pub(super) struct Entry {
    pub(super) info: DeviceInfo,
    pub(super) status: DeviceStatus,
    /// Bumped on every connect attempt and every close, so late messages from an older
    /// attempt or link can be recognised and ignored.
    pub(super) generation: u64,
    pub(super) conn: Option<Conn>,
    pub(super) attempt_in_flight: bool,
    /// While reconnecting: how many attempts have failed so far. `None` otherwise.
    pub(super) retry: Option<u32>,
    /// Connect requests waiting for the attempt in flight.
    pub(super) waiters: Vec<Reply>,
    /// True for an entry created by a connect request for a device no scan has reported.
    pub(super) placeholder: bool,
}

/// The live side of a connected device.
pub(super) struct Conn {
    pub(super) link: Arc<dyn DeviceLink>,
    pub(super) features: Option<Features>,
    pub(super) power_range: Option<PowerRange>,
    pub(super) data: DeviceData,
}

impl Entry {
    pub(super) fn discovered(info: DeviceInfo) -> Self {
        Self {
            info,
            status: DeviceStatus::Discovered,
            generation: 0,
            conn: None,
            attempt_in_flight: false,
            retry: None,
            waiters: Vec::new(),
            placeholder: false,
        }
    }

    pub(super) fn placeholder(device_id: &str) -> Self {
        let kind = if device_id.starts_with(SIM_PREFIX) { DeviceKind::Simulated } else { DeviceKind::Ble };
        let info = DeviceInfo {
            id: device_id.to_owned(),
            name: "Unknown device".to_owned(),
            kind,
            rssi: None,
            services: Vec::new(),
        };
        Self { placeholder: true, ..Self::discovered(info) }
    }

    /// Ends any connection or attempt on purpose. Pending connect requests fail with `reason`.
    pub(super) fn close(&mut self, reason: HubError) {
        self.generation += 1;
        self.attempt_in_flight = false;
        self.retry = None;
        self.status = DeviceStatus::Discovered;
        if let Some(conn) = self.conn.take() {
            tokio::spawn(async move { conn.link.disconnect().await });
        }
        for waiter in self.waiters.drain(..) {
            let _ = waiter.send(Err(reason.clone()));
        }
    }
}

/// Everything a successful connect hands back to the actor.
pub(super) struct Setup {
    pub(super) link: Arc<dyn DeviceLink>,
    pub(super) info: DeviceInfo,
    pub(super) notifications: broadcast::Receiver<Notification>,
    pub(super) features: Option<Features>,
    pub(super) power_range: Option<PowerRange>,
}

/// Connects and subscribes to everything the hub reads from the device's services.
pub(super) async fn connect_and_setup(transport: &dyn Transport, device_id: &str) -> Result<Setup, TransportError> {
    let link = transport.connect(device_id).await?;
    match setup(link.clone()).await {
        Ok(setup) => Ok(setup),
        Err(error) => {
            // Left connected, the device would stop advertising and could not be found again.
            link.disconnect().await;
            Err(error)
        }
    }
}

async fn setup(link: Arc<dyn DeviceLink>) -> Result<Setup, TransportError> {
    let info = link.info();
    // Listen before subscribing so no early value is missed.
    let notifications = link.notifications();
    let (mut features, mut power_range) = (None, None);
    for service in &info.services {
        match service {
            ServiceKind::Ftms => {
                link.subscribe(uuids::INDOOR_BIKE_DATA).await?;
                link.subscribe(uuids::FTMS_CONTROL_POINT).await?;
                // Status and the power range are optional in the FTMS specification.
                let _ = link.subscribe(uuids::FTMS_STATUS).await;
                features = Features::parse(&link.read(uuids::FITNESS_MACHINE_FEATURE).await?).ok();
                power_range = match link.read(uuids::SUPPORTED_POWER_RANGE).await {
                    Ok(bytes) => PowerRange::parse(&bytes).ok(),
                    Err(_) => None,
                };
            }
            ServiceKind::CyclingPower => link.subscribe(uuids::CYCLING_POWER_MEASUREMENT).await?,
            ServiceKind::HeartRate => link.subscribe(uuids::HEART_RATE_MEASUREMENT).await?,
            ServiceKind::Csc => link.subscribe(uuids::CSC_MEASUREMENT).await?,
        }
    }
    Ok(Setup { link, info, notifications, features, power_range })
}

/// Passes a link's notifications to the actor until the link closes, then reports the loss.
pub(super) async fn forward_notifications(
    tx: mpsc::WeakSender<Msg>,
    device_id: String,
    generation: u64,
    mut notifications: broadcast::Receiver<Notification>,
) {
    loop {
        let msg = match notifications.recv().await {
            Ok(notification) => Msg::Notification { device_id: device_id.clone(), generation, notification },
            Err(RecvError::Lagged(_)) => continue,
            Err(RecvError::Closed) => Msg::LinkLost { device_id: device_id.clone(), generation },
        };
        let lost = matches!(msg, Msg::LinkLost { .. });
        let Some(tx) = tx.upgrade() else { return };
        if tx.send(msg).await.is_err() || lost {
            return;
        }
    }
}

/// Runs one transport's scan and relays what it finds.
pub(super) async fn run_scan(tx: mpsc::WeakSender<Msg>, transport: Arc<dyn Transport>, duration: Duration) {
    let (found_tx, mut found_rx) = mpsc::channel(32);
    let relay = {
        let tx = tx.clone();
        async move {
            while let Some(info) = found_rx.recv().await {
                let Some(tx) = tx.upgrade() else { return };
                if tx.send(Msg::ScanFound(info)).await.is_err() {
                    return;
                }
            }
        }
    };
    let (result, ()) = tokio::join!(transport.scan(duration, found_tx), relay);
    if let Some(tx) = tx.upgrade() {
        let _ = tx.send(Msg::ScanDone(result)).await;
    }
}
