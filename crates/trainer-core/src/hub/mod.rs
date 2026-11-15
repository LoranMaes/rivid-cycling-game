//! The hub owns every device, merges their data into one telemetry stream, and controls the trainer.
//!
//! It is one actor task that owns all state. Everything slow (connecting, scanning, writing to the
//! trainer) runs in helper tasks that report back with a message, so the actor never blocks.

mod devices;
mod telemetry;

use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tokio::sync::{broadcast, mpsc, oneshot, watch};
use tokio::time::{Instant, MissedTickBehavior};

use crate::config::{HubConfig, RememberedDevice};
use crate::sim::SimTransport;
use crate::transport::{DeviceInfo, Notification, Transport, TransportError};
use crate::wire::{
    Capabilities, ControlState, Device, DeviceKind, DeviceStatus, DeviceStatusEntry, ErrorCode, Metric,
    SimulationParams, Sources, State, Telemetry,
};
use devices::{Conn, Entry, Setup};

const TELEMETRY_INTERVAL: Duration = Duration::from_millis(250);
const SIM_PREFIX: &str = "sim:";

pub struct Transports {
    /// Real Bluetooth, or `None` when there is no usable adapter.
    pub ble: Option<Arc<dyn Transport>>,
    pub sim: Arc<SimTransport>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Request {
    Scan { duration: Duration },
    Connect { device_id: String },
    Disconnect { device_id: String },
    SetSource { metric: Metric, device_id: Option<String> },
    SetErgTarget { watts: u16 },
    SetSimulation(SimulationParams),
    SetSimulatorMode { enabled: bool },
    SetSimulatorInput { power_w: Option<f32>, cadence_rpm: Option<f32> },
}

#[derive(Debug, Clone, PartialEq)]
pub enum HubEvent {
    Telemetry(Telemetry),
    State(State),
    DeviceConnected(Device),
    DeviceLost { device_id: String, reconnecting: bool },
    ControlGranted { device_id: String },
    /// A problem no request is waiting on, such as a scan that failed after it was acknowledged.
    Error { code: ErrorCode, message: String },
    ConfigChanged(HubConfig),
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum HubError {
    #[error("unknown device")]
    UnknownDevice,
    #[error("no connected device can do this")]
    NotConnected,
    #[error("the trainer does not support this")]
    Unsupported,
    #[error("the trainer refused control")]
    ControlDenied,
    #[error("the trainer did not answer in time")]
    Timeout,
    #[error("Bluetooth is unavailable: {0}")]
    BluetoothUnavailable(String),
    #[error("{0}")]
    Internal(String),
}

impl HubError {
    pub fn code(&self) -> ErrorCode {
        match self {
            Self::UnknownDevice => ErrorCode::UnknownDevice,
            Self::NotConnected => ErrorCode::NotConnected,
            Self::Unsupported => ErrorCode::Unsupported,
            Self::ControlDenied => ErrorCode::ControlDenied,
            Self::Timeout => ErrorCode::Timeout,
            Self::BluetoothUnavailable(_) => ErrorCode::BluetoothUnavailable,
            Self::Internal(_) => ErrorCode::Internal,
        }
    }
}

impl From<TransportError> for HubError {
    fn from(error: TransportError) -> Self {
        match error {
            TransportError::NotFound => Self::UnknownDevice,
            TransportError::Unavailable(message) => Self::BluetoothUnavailable(message),
            TransportError::NotSupported => Self::Unsupported,
            TransportError::Failed(message) => Self::Internal(message),
        }
    }
}

type Reply = oneshot::Sender<Result<(), HubError>>;

enum Msg {
    Request(Request, Reply),
    ScanFound(DeviceInfo),
    ScanDone(Result<(), TransportError>),
    Connected { device_id: String, generation: u64, result: Result<Setup, TransportError> },
    Notification { device_id: String, generation: u64, notification: Notification },
    LinkLost { device_id: String, generation: u64 },
}

/// A cheap handle to the hub. The hub stops when the last handle is dropped.
#[derive(Clone)]
pub struct Hub {
    tx: mpsc::Sender<Msg>,
    events: broadcast::Sender<HubEvent>,
    state: watch::Receiver<State>,
    config: watch::Receiver<HubConfig>,
}

impl Hub {
    /// Starts the hub. Must be called inside a Tokio runtime.
    pub fn spawn(config: HubConfig, transports: Transports) -> Hub {
        let (tx, rx) = mpsc::channel(256);
        let (events, _) = broadcast::channel(1024);
        let (state_tx, state) = watch::channel(State::default());
        let (config_tx, config_rx) = watch::channel(config.clone());
        let mut actor = Actor {
            tx: tx.downgrade(),
            events: events.clone(),
            state_tx,
            config_tx,
            transports,
            simulator_mode: false,
            scans_running: 0,
            devices: Vec::new(),
            overrides: config.source_overrides.clone(),
            remembered: config.remembered.clone(),
        };
        actor.start(config.simulator_mode);
        tokio::spawn(actor.run(rx));
        Hub { tx, events, state, config: config_rx }
    }

    /// Resolves once the request has taken effect, so `state()` already reflects it.
    pub async fn request(&self, request: Request) -> Result<(), HubError> {
        let (reply, answer) = oneshot::channel();
        self.tx
            .send(Msg::Request(request, reply))
            .await
            .map_err(|_| HubError::Internal("the hub has stopped".into()))?;
        answer.await.map_err(|_| HubError::Internal("the hub dropped the request".into()))?
    }

    pub fn subscribe(&self) -> broadcast::Receiver<HubEvent> {
        self.events.subscribe()
    }

    pub fn state(&self) -> State {
        self.state.borrow().clone()
    }

    /// What should be saved to disk: remembered devices and source choices.
    pub fn config(&self) -> HubConfig {
        self.config.borrow().clone()
    }
}

struct Actor {
    tx: mpsc::WeakSender<Msg>,
    events: broadcast::Sender<HubEvent>,
    state_tx: watch::Sender<State>,
    config_tx: watch::Sender<HubConfig>,
    transports: Transports,
    simulator_mode: bool,
    scans_running: u32,
    /// In the order they were first seen.
    devices: Vec<Entry>,
    overrides: Sources,
    remembered: Vec<RememberedDevice>,
}

impl Actor {
    fn start(&mut self, simulator_mode: bool) {
        if simulator_mode {
            self.set_simulator_mode(true);
        }
        self.publish();
    }

    async fn run(mut self, mut rx: mpsc::Receiver<Msg>) {
        let mut ticker = tokio::time::interval(TELEMETRY_INTERVAL);
        ticker.set_missed_tick_behavior(MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                msg = rx.recv() => match msg {
                    Some(msg) => self.handle(msg),
                    None => break,
                },
                _ = ticker.tick() => self.emit(HubEvent::Telemetry(self.telemetry())),
            }
        }
    }

    fn handle(&mut self, msg: Msg) {
        match msg {
            Msg::Request(request, reply) => self.handle_request(request, reply),
            Msg::ScanFound(info) => self.scan_found(info),
            Msg::ScanDone(result) => self.scan_done(result),
            Msg::Connected { device_id, generation, result } => self.connected(&device_id, generation, result),
            Msg::Notification { device_id, generation, notification } => {
                if let Some(conn) = self.live_conn(&device_id, generation) {
                    conn.data.apply(&notification, Instant::now());
                }
            }
            Msg::LinkLost { device_id, generation } => self.link_lost(&device_id, generation),
        }
    }

    fn handle_request(&mut self, request: Request, reply: Reply) {
        let result = match request {
            Request::Connect { device_id } => return self.start_connect(&device_id, Some(reply)),
            Request::Scan { duration } => self.start_scan(duration),
            Request::Disconnect { device_id } => self.disconnect(&device_id),
            Request::SetSource { metric, device_id } => {
                self.overrides.set(metric, device_id);
                Ok(())
            }
            Request::SetSimulatorMode { enabled } => {
                self.set_simulator_mode(enabled);
                Ok(())
            }
            Request::SetSimulatorInput { power_w, cadence_rpm } => {
                if self.simulator_mode {
                    self.transports.sim.set_input(power_w, cadence_rpm);
                    Ok(())
                } else {
                    Err(HubError::NotConnected)
                }
            }
            Request::SetErgTarget { .. } | Request::SetSimulation(_) => {
                Err(HubError::Internal("not implemented".into()))
            }
        };
        self.publish();
        let _ = reply.send(result);
    }

    // ------------------------------------------------------------------ messaging helpers

    fn emit(&self, event: HubEvent) {
        // No subscribers is fine.
        let _ = self.events.send(event);
    }

    /// Runs a helper task that may send messages back to the actor.
    fn spawn_task<F, Fut>(&self, task: F)
    where
        F: FnOnce(mpsc::WeakSender<Msg>) -> Fut,
        Fut: Future<Output = ()> + Send + 'static,
    {
        tokio::spawn(task(self.tx.clone()));
    }

    // ------------------------------------------------------------------ devices

    fn entry(&mut self, device_id: &str) -> Option<&mut Entry> {
        self.devices.iter_mut().find(|entry| entry.info.id == device_id)
    }

    fn live_conn(&mut self, device_id: &str, generation: u64) -> Option<&mut Conn> {
        self.entry(device_id).filter(|entry| entry.generation == generation)?.conn.as_mut()
    }

    fn transport_for(&self, device_id: &str) -> Result<Arc<dyn Transport>, HubError> {
        if device_id.starts_with(SIM_PREFIX) {
            if self.simulator_mode {
                Ok(self.transports.sim.clone())
            } else {
                Err(HubError::UnknownDevice)
            }
        } else {
            self.transports
                .ble
                .clone()
                .ok_or_else(|| HubError::BluetoothUnavailable("no Bluetooth adapter is available".into()))
        }
    }

    fn start_connect(&mut self, device_id: &str, reply: Option<Reply>) {
        let transport = match self.transport_for(device_id) {
            Ok(transport) => transport,
            Err(error) => {
                if let Some(reply) = reply {
                    let _ = reply.send(Err(error));
                }
                return;
            }
        };
        if self.entry(device_id).is_none() {
            self.devices.push(Entry::placeholder(device_id));
        }
        let entry = self.entry(device_id).expect("entry was just ensured");
        if entry.status == DeviceStatus::Connected {
            if let Some(reply) = reply {
                let _ = reply.send(Ok(()));
            }
            return;
        }
        entry.waiters.extend(reply);
        if entry.attempt_in_flight {
            return;
        }
        entry.attempt_in_flight = true;
        entry.generation += 1;
        if entry.status == DeviceStatus::Discovered {
            entry.status = DeviceStatus::Connecting;
        }
        let (generation, device_id) = (entry.generation, device_id.to_owned());
        self.spawn_task(|tx| async move {
            let result = devices::connect_and_setup(transport.as_ref(), &device_id).await;
            if let Some(tx) = tx.upgrade() {
                let _ = tx.send(Msg::Connected { device_id, generation, result }).await;
            }
        });
        self.publish();
    }

    fn connected(&mut self, device_id: &str, generation: u64, result: Result<Setup, TransportError>) {
        let Some(entry) = self.entry(device_id).filter(|entry| entry.generation == generation) else {
            // The device was disconnected or removed while the attempt ran.
            if let Ok(setup) = result {
                tokio::spawn(async move { setup.link.disconnect().await });
            }
            return;
        };
        entry.attempt_in_flight = false;
        let waiters = std::mem::take(&mut entry.waiters);
        match result {
            Ok(setup) => {
                let Setup { link, mut info, notifications, features, power_range } = setup;
                info.rssi = info.rssi.or(entry.info.rssi);
                entry.info = info;
                entry.placeholder = false;
                entry.status = DeviceStatus::Connected;
                entry.conn = Some(Conn { link, features, power_range, data: Default::default() });
                let (kind, id) = (entry.info.kind, device_id.to_owned());
                self.spawn_task(|tx| devices::forward_notifications(tx, id, generation, notifications));
                if kind == DeviceKind::Ble {
                    self.remember(device_id);
                }
                if let Some(device) = self.device(device_id) {
                    self.emit(HubEvent::DeviceConnected(device));
                }
                self.publish();
                for waiter in waiters {
                    let _ = waiter.send(Ok(()));
                }
            }
            Err(error) => {
                if entry.placeholder {
                    self.devices.retain(|entry| entry.info.id != device_id);
                } else {
                    entry.status = DeviceStatus::Discovered;
                }
                self.publish();
                let error = HubError::from(error);
                for waiter in waiters {
                    let _ = waiter.send(Err(error.clone()));
                }
            }
        }
    }

    fn disconnect(&mut self, device_id: &str) -> Result<(), HubError> {
        let entry = self.entry(device_id).ok_or(HubError::UnknownDevice)?;
        entry.close(HubError::NotConnected);
        self.remembered.retain(|device| device.id != device_id);
        Ok(())
    }

    fn link_lost(&mut self, device_id: &str, generation: u64) {
        let Some(entry) = self.entry(device_id).filter(|entry| entry.generation == generation) else {
            return;
        };
        if entry.conn.take().is_none() {
            return;
        }
        entry.status = DeviceStatus::Discovered;
        self.emit(HubEvent::DeviceLost { device_id: device_id.to_owned(), reconnecting: false });
        self.publish();
    }

    fn remember(&mut self, device_id: &str) {
        if self.remembered.iter().any(|device| device.id == device_id) {
            return;
        }
        if let Some(entry) = self.entry(device_id) {
            let device = RememberedDevice {
                id: entry.info.id.clone(),
                name: entry.info.name.clone(),
                services: entry.info.services.clone(),
            };
            self.remembered.push(device);
        }
    }

    fn set_simulator_mode(&mut self, enabled: bool) {
        self.simulator_mode = enabled;
        if enabled {
            for info in self.transports.sim.devices() {
                if self.entry(&info.id).is_none() {
                    self.devices.push(Entry::discovered(info));
                }
            }
            for device_id in crate::sim::AUTO_CONNECTED {
                self.start_connect(device_id, None);
            }
        } else {
            for entry in self.devices.iter_mut().filter(|entry| entry.info.kind == DeviceKind::Simulated) {
                entry.close(HubError::NotConnected);
            }
            self.devices.retain(|entry| entry.info.kind != DeviceKind::Simulated);
        }
    }

    // ------------------------------------------------------------------ scanning

    fn start_scan(&mut self, duration: Duration) -> Result<(), HubError> {
        let mut transports: Vec<Arc<dyn Transport>> = self.transports.ble.iter().cloned().collect();
        if self.simulator_mode {
            transports.push(self.transports.sim.clone());
        }
        if transports.is_empty() {
            return Err(HubError::BluetoothUnavailable("no Bluetooth adapter is available".into()));
        }
        // Devices that were only seen in an earlier scan may be gone by now.
        self.devices
            .retain(|entry| !(entry.status == DeviceStatus::Discovered && entry.info.kind == DeviceKind::Ble));
        for transport in transports {
            self.scans_running += 1;
            self.spawn_task(|tx| devices::run_scan(tx, transport, duration));
        }
        Ok(())
    }

    fn scan_found(&mut self, info: DeviceInfo) {
        match self.entry(&info.id) {
            Some(entry) => {
                entry.info.rssi = info.rssi.or(entry.info.rssi);
                if entry.conn.is_none() {
                    entry.info.name = info.name;
                    entry.info.services = info.services;
                    entry.placeholder = false;
                }
            }
            None => self.devices.push(Entry::discovered(info)),
        }
        self.publish();
    }

    fn scan_done(&mut self, result: Result<(), TransportError>) {
        self.scans_running = self.scans_running.saturating_sub(1);
        if let Err(error) = result {
            let error = HubError::from(error);
            self.emit(HubEvent::Error { code: error.code(), message: error.to_string() });
        }
        self.publish();
    }

    // ------------------------------------------------------------------ state

    fn device(&self, device_id: &str) -> Option<Device> {
        let entry = self.devices.iter().find(|entry| entry.info.id == device_id)?;
        Some(self.describe(entry))
    }

    fn describe(&self, entry: &Entry) -> Device {
        Device {
            id: entry.info.id.clone(),
            name: entry.info.name.clone(),
            kind: entry.info.kind,
            rssi: entry.info.rssi,
            services: entry.info.services.clone(),
            status: entry.status,
            remembered: self.remembered.iter().any(|device| device.id == entry.info.id),
        }
    }

    /// The connected device that supplies a metric: the user's choice if usable, else the best available.
    fn source(&self, metric: Metric) -> Option<&Entry> {
        let offers = |entry: &&Entry, kinds: &[crate::wire::ServiceKind]| {
            entry.conn.is_some() && entry.info.services.iter().any(|service| kinds.contains(service))
        };
        let priority = telemetry::priority(metric);
        if let Some(chosen) = self.overrides.get(metric)
            && let Some(entry) = self.devices.iter().find(|entry| entry.info.id == chosen)
            && offers(&entry, priority)
        {
            return Some(entry);
        }
        priority
            .iter()
            .find_map(|kind| self.devices.iter().find(|entry| offers(entry, std::slice::from_ref(kind))))
    }

    fn sources(&self) -> Sources {
        let mut sources = Sources::default();
        for metric in telemetry::ALL_METRICS {
            sources.set(metric, self.source(metric).map(|entry| entry.info.id.clone()));
        }
        sources
    }

    fn capabilities(&self) -> Option<Capabilities> {
        let conn = self.source(Metric::Control)?.conn.as_ref()?;
        let features = conn.features?;
        Some(Capabilities {
            erg: features.supports_power_target(),
            simulation: features.supports_simulation(),
            power_min_w: conn.power_range.map(|range| f64::from(range.min_w)),
            power_max_w: conn.power_range.map(|range| f64::from(range.max_w)),
        })
    }

    fn control_state(&self) -> ControlState {
        ControlState {
            device_id: self.source(Metric::Control).map(|entry| entry.info.id.clone()),
            ..ControlState::default()
        }
    }

    fn state(&self) -> State {
        State {
            simulator_mode: self.simulator_mode,
            scanning: self.scans_running > 0,
            devices: self.devices.iter().map(|entry| self.describe(entry)).collect(),
            sources: self.sources(),
            source_overrides: self.overrides.clone(),
            control: self.control_state(),
            capabilities: self.capabilities(),
        }
    }

    fn config(&self) -> HubConfig {
        HubConfig {
            simulator_mode: self.simulator_mode,
            remembered: self.remembered.clone(),
            source_overrides: self.overrides.clone(),
        }
    }

    /// Announces the state and the config if either changed since the last call.
    fn publish(&mut self) {
        let state = self.state();
        if *self.state_tx.borrow() != state {
            self.state_tx.send_replace(state.clone());
            self.emit(HubEvent::State(state));
        }
        let config = self.config();
        let stored = |config: &HubConfig| (config.remembered.clone(), config.source_overrides.clone());
        let changed = stored(&self.config_tx.borrow()) != stored(&config);
        self.config_tx.send_replace(config.clone());
        if changed {
            self.emit(HubEvent::ConfigChanged(config));
        }
    }

    fn telemetry(&self) -> Telemetry {
        let now = Instant::now();
        let value = |metric: Metric| self.source(metric)?.conn.as_ref()?.data.fresh(metric, now);
        Telemetry {
            t: SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_millis() as u64),
            power_w: value(Metric::Power),
            cadence_rpm: value(Metric::Cadence),
            heart_rate_bpm: value(Metric::HeartRate),
            speed_kph: value(Metric::Speed),
            devices: self
                .devices
                .iter()
                .map(|entry| DeviceStatusEntry { device_id: entry.info.id.clone(), status: entry.status })
                .collect(),
        }
    }
}
