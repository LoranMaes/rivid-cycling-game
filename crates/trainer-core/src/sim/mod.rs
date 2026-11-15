//! Simulated devices that speak the same GATT bytes as real hardware.
//!
//! Because the simulator sits behind [`Transport`], simulator mode exercises the same parsers,
//! control logic and reconnect handling as a real trainer.

pub mod hrm;
pub mod physics;
pub mod power_meter;
pub mod trainer;

use std::collections::HashSet;
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::Duration;

use async_trait::async_trait;
use tokio::sync::{broadcast, mpsc};
use uuid::Uuid;

use crate::gatt::ftms::{Features, PowerRange};
use crate::gatt::uuids;
use crate::transport::{DeviceInfo, DeviceLink, Notification, Transport, TransportError};
use crate::wire::{DeviceKind, ServiceKind};
use hrm::SimHrm;
use power_meter::SimPowerMeter;
use trainer::SimTrainer;

pub const SIM_TRAINER_ID: &str = "sim:trainer";
pub const SIM_HRM_ID: &str = "sim:hrm";
pub const SIM_POWER_METER_ID: &str = "sim:powermeter";
/// The devices simulator mode connects by itself. The power meter is only listed.
pub const AUTO_CONNECTED: [&str; 2] = [SIM_TRAINER_ID, SIM_HRM_ID];

const STEP: Duration = Duration::from_millis(50);
/// Indoor Bike Data goes out every 5th step (4 Hz); heart rate and power every 20th (1 Hz).
const TRAINER_NOTIFY_EVERY: u64 = 5;
const SENSOR_NOTIFY_EVERY: u64 = 20;
const CONTROL_WRITE_LATENCY: Duration = Duration::from_millis(5);
const POWER_RANGE: PowerRange = PowerRange { min_w: 0, max_w: 1500, step_w: 1 };

/// Features of the default simulated trainer: cadence and power data, ERG and road simulation.
pub fn default_features() -> Features {
    Features { machine: 0x4002, target: 0x2008 }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SimMode {
    None,
    Erg { watts: i16 },
    Simulation { grade_pct: f32, wind_mps: f32, crr: f32, cw: f32 },
}

#[derive(Debug, Clone, PartialEq)]
pub struct SimTrainerSnapshot {
    pub mode: SimMode,
    pub control_granted: bool,
    pub power_w: f32,
    pub speed_kph: f32,
    pub cadence_rpm: f32,
    /// Control Point writes received since the transport was created.
    pub control_writes: u32,
    /// The most Control Point writes ever in flight at once. A well-behaved client keeps this at 1.
    pub max_concurrent_writes: u32,
}

struct DeviceState {
    info: DeviceInfo,
    reachable: bool,
    muted: bool,
    connect_attempts: u32,
    /// Bumped on every connect so a stale link cannot act on a newer connection.
    generation: u64,
    link: Option<broadcast::Sender<Notification>>,
    subscribed: HashSet<Uuid>,
}

impl DeviceState {
    fn new(id: &str, name: &str, service: ServiceKind) -> Self {
        Self {
            info: DeviceInfo {
                id: id.to_owned(),
                name: name.to_owned(),
                kind: DeviceKind::Simulated,
                rssi: None,
                services: vec![service],
            },
            reachable: true,
            muted: false,
            connect_attempts: 0,
            generation: 0,
            link: None,
            subscribed: HashSet::new(),
        }
    }

    fn notify(&self, characteristic: Uuid, value: Vec<u8>) {
        if self.muted || !self.subscribed.contains(&characteristic) {
            return;
        }
        if let Some(link) = &self.link {
            // No receivers is fine: nobody is listening yet.
            let _ = link.send(Notification { characteristic, value });
        }
    }

    fn close_link(&mut self) {
        self.link = None;
        self.subscribed.clear();
    }
}

struct Inner {
    trainer: SimTrainer,
    hrm: SimHrm,
    power_meter: SimPowerMeter,
    /// In scan order.
    devices: Vec<DeviceState>,
    control_silent: bool,
    control_writes: u32,
    writes_in_flight: u32,
    max_concurrent_writes: u32,
    steps: u64,
}

impl Inner {
    fn device(&mut self, id: &str) -> Option<&mut DeviceState> {
        self.devices.iter_mut().find(|d| d.info.id == id)
    }

    fn step(&mut self) {
        let dt = STEP.as_secs_f32();
        self.trainer.step(dt);
        self.hrm.step(dt, self.trainer.power_w());
        self.power_meter.step(dt, self.trainer.cadence_rpm());
        self.steps += 1;
        if self.steps.is_multiple_of(TRAINER_NOTIFY_EVERY) {
            let value = self.trainer.indoor_bike_data();
            self.devices[0].notify(uuids::INDOOR_BIKE_DATA, value);
        }
        if self.steps.is_multiple_of(SENSOR_NOTIFY_EVERY) {
            let heart_rate = self.hrm.measurement();
            self.devices[1].notify(uuids::HEART_RATE_MEASUREMENT, heart_rate);
            let power = self.power_meter.measurement(self.trainer.power_w());
            self.devices[2].notify(uuids::CYCLING_POWER_MEASUREMENT, power);
        }
    }
}

pub struct SimTransport {
    inner: Mutex<Inner>,
    this: Weak<SimTransport>,
}

impl SimTransport {
    /// Must be called inside a Tokio runtime: the simulation runs on a background task.
    pub fn new() -> Arc<Self> {
        Self::with_features(default_features())
    }

    pub fn with_features(features: Features) -> Arc<Self> {
        let transport = Arc::new_cyclic(|this| Self {
            inner: Mutex::new(Inner {
                trainer: SimTrainer::new(features),
                hrm: SimHrm::default(),
                power_meter: SimPowerMeter::default(),
                devices: vec![
                    DeviceState::new(SIM_TRAINER_ID, "Simulated trainer", ServiceKind::Ftms),
                    DeviceState::new(SIM_HRM_ID, "Simulated heart-rate strap", ServiceKind::HeartRate),
                    DeviceState::new(SIM_POWER_METER_ID, "Simulated power meter", ServiceKind::CyclingPower),
                ],
                control_silent: false,
                control_writes: 0,
                writes_in_flight: 0,
                max_concurrent_writes: 0,
                steps: 0,
            }),
            this: this.clone(),
        });
        let weak = Arc::downgrade(&transport);
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(STEP);
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                ticker.tick().await;
                match weak.upgrade() {
                    Some(transport) => transport.lock().step(),
                    None => break,
                }
            }
        });
        transport
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// All simulated devices, in scan order.
    pub fn devices(&self) -> Vec<DeviceInfo> {
        self.lock().devices.iter().map(|d| d.info.clone()).collect()
    }

    /// What the simulated rider does. `None` leaves a value unchanged.
    pub fn set_input(&self, power_w: Option<f32>, cadence_rpm: Option<f32>) {
        self.lock().trainer.set_input(power_w, cadence_rpm);
    }

    pub fn trainer_snapshot(&self) -> SimTrainerSnapshot {
        let inner = self.lock();
        SimTrainerSnapshot {
            mode: inner.trainer.mode(),
            control_granted: inner.trainer.control_granted(),
            power_w: inner.trainer.power_w(),
            speed_kph: inner.trainer.speed_kph(),
            cadence_rpm: inner.trainer.cadence_rpm(),
            control_writes: inner.control_writes,
            max_concurrent_writes: inner.max_concurrent_writes,
        }
    }

    /// Simulates a lost connection: the device stays reachable but its link is gone.
    pub fn drop_link(&self, device_id: &str) {
        let mut inner = self.lock();
        if let Some(device) = inner.device(device_id) {
            device.close_link();
        }
        if device_id == SIM_TRAINER_ID {
            inner.trainer.forget_control();
        }
    }

    /// An unreachable device cannot be connected, as if it were switched off.
    pub fn set_reachable(&self, device_id: &str, reachable: bool) {
        if let Some(device) = self.lock().device(device_id) {
            device.reachable = reachable;
        }
    }

    /// A muted device keeps its link but stops sending values, like a strap taken off.
    pub fn set_muted(&self, device_id: &str, muted: bool) {
        if let Some(device) = self.lock().device(device_id) {
            device.muted = muted;
        }
    }

    /// When silent, the Control Point accepts writes but never answers.
    pub fn set_control_silent(&self, silent: bool) {
        self.lock().control_silent = silent;
    }

    /// The trainer takes control away and says so on the Status characteristic.
    pub fn revoke_control(&self) {
        let mut inner = self.lock();
        inner.trainer.revoke_control();
        inner.devices[0].notify(uuids::FTMS_STATUS, vec![0xFF]);
    }

    pub fn connect_attempts(&self, device_id: &str) -> u32 {
        self.lock().device(device_id).map_or(0, |d| d.connect_attempts)
    }
}

#[async_trait]
impl Transport for SimTransport {
    async fn scan(&self, _duration: Duration, found: mpsc::Sender<DeviceInfo>) -> Result<(), TransportError> {
        let infos: Vec<DeviceInfo> =
            self.lock().devices.iter().filter(|d| d.reachable).map(|d| d.info.clone()).collect();
        for info in infos {
            let _ = found.send(info).await;
        }
        Ok(())
    }

    async fn connect(&self, device_id: &str) -> Result<Arc<dyn DeviceLink>, TransportError> {
        let transport = self.this.upgrade().ok_or(TransportError::Failed("simulator is gone".into()))?;
        let mut inner = self.lock();
        let device = inner.device(device_id).ok_or(TransportError::NotFound)?;
        device.connect_attempts += 1;
        if !device.reachable {
            return Err(TransportError::NotFound);
        }
        device.generation += 1;
        device.subscribed.clear();
        device.link = Some(broadcast::channel(64).0);
        Ok(Arc::new(SimLink { transport, info: device.info.clone(), generation: device.generation }))
    }
}

struct SimLink {
    transport: Arc<SimTransport>,
    info: DeviceInfo,
    generation: u64,
}

impl SimLink {
    /// Runs `f` on this link's device if the link is still the live one.
    fn with_live<T>(&self, f: impl FnOnce(&mut Inner) -> Result<T, TransportError>) -> Result<T, TransportError> {
        let mut inner = self.transport.lock();
        let live = inner
            .device(&self.info.id)
            .is_some_and(|d| d.generation == self.generation && d.link.is_some());
        if !live {
            return Err(TransportError::Failed("the link is closed".into()));
        }
        f(&mut inner)
    }

    fn is_trainer(&self) -> bool {
        self.info.id == SIM_TRAINER_ID
    }
}

#[async_trait]
impl DeviceLink for SimLink {
    fn info(&self) -> DeviceInfo {
        self.info.clone()
    }

    async fn read(&self, characteristic: Uuid) -> Result<Vec<u8>, TransportError> {
        self.with_live(|inner| {
            if self.is_trainer() && characteristic == uuids::FITNESS_MACHINE_FEATURE {
                Ok(inner.trainer.features().encode())
            } else if self.is_trainer() && characteristic == uuids::SUPPORTED_POWER_RANGE {
                Ok(POWER_RANGE.encode())
            } else {
                Err(TransportError::NotSupported)
            }
        })
    }

    async fn write(&self, characteristic: Uuid, value: &[u8]) -> Result<(), TransportError> {
        if !(self.is_trainer() && characteristic == uuids::FTMS_CONTROL_POINT) {
            return Err(TransportError::NotSupported);
        }
        self.with_live(|inner| {
            inner.control_writes += 1;
            inner.writes_in_flight += 1;
            inner.max_concurrent_writes = inner.max_concurrent_writes.max(inner.writes_in_flight);
            Ok(())
        })?;
        tokio::time::sleep(CONTROL_WRITE_LATENCY).await;
        let mut inner = self.transport.lock();
        inner.writes_in_flight -= 1;
        if inner.control_silent {
            return Ok(());
        }
        let response = inner.trainer.write_control(value);
        inner.devices[0].notify(uuids::FTMS_CONTROL_POINT, response);
        Ok(())
    }

    async fn subscribe(&self, characteristic: Uuid) -> Result<(), TransportError> {
        self.with_live(|inner| {
            if let Some(device) = inner.device(&self.info.id) {
                device.subscribed.insert(characteristic);
            }
            Ok(())
        })
    }

    fn notifications(&self) -> broadcast::Receiver<Notification> {
        let mut inner = self.transport.lock();
        let live = inner
            .device(&self.info.id)
            .filter(|d| d.generation == self.generation)
            .and_then(|d| d.link.as_ref().map(|link| link.subscribe()));
        // A stale link hands out a receiver whose sender is already gone, so it reads as closed.
        live.unwrap_or_else(|| broadcast::channel(1).1)
    }

    async fn disconnect(&self) {
        let _ = self.with_live(|inner| {
            if let Some(device) = inner.device(&self.info.id) {
                device.close_link();
            }
            if self.is_trainer() {
                inner.trainer.forget_control();
            }
            Ok(())
        });
    }
}
