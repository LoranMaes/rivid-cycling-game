//! Shared helpers for the hub tests.
#![allow(dead_code)]

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Duration;

use async_trait::async_trait;
use tokio::sync::broadcast::{self, error::TryRecvError};
use tokio::sync::mpsc;
use trainer_core::config::HubConfig;
use trainer_core::hub::{Hub, HubEvent, Transports};
use trainer_core::sim::SimTransport;
use trainer_core::transport::{DeviceInfo, DeviceLink, Notification, Transport, TransportError};
use trainer_core::wire::{Device, DeviceKind, DeviceStatus, ServiceKind, State, Telemetry};
use uuid::Uuid;

pub const BLE_TRAINER_ID: &str = "ble-trainer";
pub const BLE_HRM_ID: &str = "ble-hrm";
pub const BLE_POWER_METER_ID: &str = "ble-powermeter";

/// A stand-in for real Bluetooth: the simulator's devices under `ble-` ids and kind `Ble`.
pub struct FakeBle {
    sim: Arc<SimTransport>,
    /// Services the trainer claims on top of FTMS, as real trainers often do.
    trainer_extra: Vec<ServiceKind>,
    /// When set, subscribing to anything fails, as if the device dropped out during setup.
    pub fail_subscribe: AtomicBool,
    /// How many times a link was told to disconnect.
    pub disconnects: Arc<AtomicU32>,
}

impl FakeBle {
    /// Returns the fake adapter and the simulator behind it, for driving link loss and input.
    pub fn new() -> (Arc<Self>, Arc<SimTransport>) {
        Self::with_trainer_services(Vec::new())
    }

    pub fn with_trainer_services(trainer_extra: Vec<ServiceKind>) -> (Arc<Self>, Arc<SimTransport>) {
        let sim = SimTransport::new();
        let fake = Self {
            sim: sim.clone(),
            trainer_extra,
            fail_subscribe: AtomicBool::new(false),
            disconnects: Arc::new(AtomicU32::new(0)),
        };
        (Arc::new(fake), sim)
    }

    fn as_ble(&self, mut info: DeviceInfo) -> DeviceInfo {
        info.id = info.id.replace("sim:", "ble-");
        info.kind = DeviceKind::Ble;
        info.rssi = Some(-60);
        if info.id == BLE_TRAINER_ID {
            info.services.extend(self.trainer_extra.iter().copied());
        }
        info
    }
}

#[async_trait]
impl Transport for FakeBle {
    async fn scan(&self, duration: Duration, found: mpsc::Sender<DeviceInfo>) -> Result<(), TransportError> {
        let (tx, mut rx) = mpsc::channel(8);
        self.sim.scan(duration, tx).await?;
        while let Some(info) = rx.recv().await {
            let _ = found.send(self.as_ble(info)).await;
        }
        tokio::time::sleep(duration).await;
        Ok(())
    }

    async fn connect(&self, device_id: &str) -> Result<Arc<dyn DeviceLink>, TransportError> {
        let inner = self.sim.connect(&device_id.replace("ble-", "sim:")).await?;
        Ok(Arc::new(FakeLink {
            info: self.as_ble(inner.info()),
            inner,
            fail_subscribe: self.fail_subscribe.load(Ordering::SeqCst),
            disconnects: self.disconnects.clone(),
        }))
    }
}

struct FakeLink {
    inner: Arc<dyn DeviceLink>,
    info: DeviceInfo,
    fail_subscribe: bool,
    disconnects: Arc<AtomicU32>,
}

#[async_trait]
impl DeviceLink for FakeLink {
    fn info(&self) -> DeviceInfo {
        self.info.clone()
    }
    async fn read(&self, characteristic: Uuid) -> Result<Vec<u8>, TransportError> {
        self.inner.read(characteristic).await
    }
    async fn write(&self, characteristic: Uuid, value: &[u8]) -> Result<(), TransportError> {
        self.inner.write(characteristic, value).await
    }
    async fn subscribe(&self, characteristic: Uuid) -> Result<(), TransportError> {
        if self.fail_subscribe {
            return Err(TransportError::Failed("the device stopped answering".into()));
        }
        self.inner.subscribe(characteristic).await
    }
    fn notifications(&self) -> broadcast::Receiver<Notification> {
        self.inner.notifications()
    }
    async fn disconnect(&self) {
        self.disconnects.fetch_add(1, Ordering::SeqCst);
        self.inner.disconnect().await
    }
}

/// A hub on a given fake adapter, with simulator mode off.
pub fn hub_on(fake: Arc<FakeBle>, config: HubConfig) -> Hub {
    Hub::spawn(config, Transports { ble: Some(fake), sim: SimTransport::new() })
}

/// A hub in simulator mode with no Bluetooth adapter.
pub fn sim_hub() -> (Hub, Arc<SimTransport>) {
    let sim = SimTransport::new();
    let config = HubConfig { simulator_mode: true, ..HubConfig::default() };
    let hub = Hub::spawn(config, Transports { ble: None, sim: sim.clone() });
    (hub, sim)
}

/// A hub with a fake Bluetooth adapter and simulator mode off.
/// Returns the hub and the simulator that backs the fake adapter.
pub fn ble_hub(config: HubConfig) -> (Hub, Arc<SimTransport>) {
    let (ble, backing) = FakeBle::new();
    let hub = Hub::spawn(config, Transports { ble: Some(ble), sim: SimTransport::new() });
    (hub, backing)
}

pub async fn wait(seconds: f32) {
    tokio::time::sleep(Duration::from_secs_f32(seconds)).await;
}

/// Everything received so far.
pub fn drain(rx: &mut broadcast::Receiver<HubEvent>) -> Vec<HubEvent> {
    let mut out = Vec::new();
    loop {
        match rx.try_recv() {
            Ok(event) => out.push(event),
            Err(TryRecvError::Lagged(_)) => continue,
            Err(TryRecvError::Empty | TryRecvError::Closed) => return out,
        }
    }
}

pub fn telemetry(events: &[HubEvent]) -> Vec<&Telemetry> {
    events.iter().filter_map(|e| if let HubEvent::Telemetry(t) = e { Some(t) } else { None }).collect()
}

pub fn device<'a>(state: &'a State, id: &str) -> &'a Device {
    state.devices.iter().find(|d| d.id == id).unwrap_or_else(|| panic!("no device {id} in {:?}", state.devices))
}

pub fn status(hub: &Hub, id: &str) -> DeviceStatus {
    device(&hub.state(), id).status
}

/// The latest telemetry after letting `seconds` pass.
pub async fn latest_telemetry(hub: &Hub, seconds: f32) -> Telemetry {
    let mut rx = hub.subscribe();
    wait(seconds).await;
    telemetry(&drain(&mut rx)).last().copied().cloned().expect("no telemetry received")
}
