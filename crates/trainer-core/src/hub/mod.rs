//! The hub owns every device, merges their data into one telemetry stream, and controls the trainer.
//!
//! It is one actor task that owns all state. Everything slow (connecting, scanning, writing to the
//! trainer) runs in helper tasks that report back with a message, so the actor never blocks.

mod control;
mod devices;
mod telemetry;

use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tokio::sync::{broadcast, mpsc, oneshot, watch};
use tokio::time::{Instant, MissedTickBehavior};

use crate::config::{HubConfig, RememberedDevice};
use crate::gatt::ftms::{ControlCommand, MachineStatus};
use crate::gatt::uuids;
use crate::sim::SimTransport;
use crate::transport::{DeviceInfo, Notification, Transport, TransportError};
use crate::wire::{
    Capabilities, ControlMode, ControlState, Device, DeviceKind, DeviceStatus, DeviceStatusEntry, ErrorCode, Metric,
    SimulationParams, Sources, State, Telemetry,
};
use control::{ControlTracker, Target};
use devices::{Conn, Entry, Setup};

const TELEMETRY_INTERVAL: Duration = Duration::from_millis(250);
const SIM_PREFIX: &str = "sim:";
/// Seconds to wait before each reconnect attempt; the last value repeats.
const RETRY_DELAYS_S: [u64; 5] = [1, 2, 4, 8, 10];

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
#[allow(clippy::large_enum_variant)]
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
    Retry { device_id: String, generation: u64 },
    ControlDone {
        device_id: String,
        generation: u64,
        target: Target,
        waiters: Vec<Reply>,
        result: Result<(), HubError>,
    },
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
            control: ControlTracker::default(),
        };
        actor.start(config.simulator_mode);
        tokio::spawn(actor.run(rx));
        Hub { tx, events, state, config: config_rx }
    }

    /// Resolves once the request has taken effect, so `state()` already reflects it.
    pub async fn request(&self, request: Request) -> Result<(), HubError> {
        Self::answer(self.enqueue(request)?).await
    }

    /// Hands a request to the hub at once and returns what to wait on for the outcome.
    /// Requests take effect in the order they are enqueued, whoever awaits them and when.
    pub fn enqueue(&self, request: Request) -> Result<oneshot::Receiver<Result<(), HubError>>, HubError> {
        let (reply, answer) = oneshot::channel();
        self.tx.try_send(Msg::Request(request, reply)).map_err(|error| match error {
            mpsc::error::TrySendError::Full(_) => HubError::Internal("the hub is busy".into()),
            mpsc::error::TrySendError::Closed(_) => HubError::Internal("the hub has stopped".into()),
        })?;
        Ok(answer)
    }

    /// Waits for the outcome of an enqueued request.
    pub async fn answer(answer: oneshot::Receiver<Result<(), HubError>>) -> Result<(), HubError> {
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
    control: ControlTracker,
}

impl Actor {
    fn start(&mut self, simulator_mode: bool) {
        let can_reconnect = self.transports.ble.is_some();
        for device in self.remembered.clone() {
            let mut entry = Entry::discovered(DeviceInfo {
                id: device.id.clone(),
                name: device.name,
                kind: DeviceKind::Ble,
                rssi: None,
                services: device.services,
            });
            if can_reconnect {
                entry.status = DeviceStatus::Reconnecting;
                entry.retry = Some(0);
            }
            self.devices.push(entry);
            if can_reconnect {
                self.start_connect(&device.id, None);
            }
        }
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
                    self.watch_status(&device_id, &notification);
                }
            }
            Msg::LinkLost { device_id, generation } => self.link_lost(&device_id, generation),
            Msg::Retry { device_id, generation } => {
                let due = self.entry(&device_id).is_some_and(|e| e.generation == generation && e.retry.is_some());
                if due {
                    self.start_connect(&device_id, None);
                }
            }
            Msg::ControlDone { device_id, generation, target, waiters, result } => {
                self.control_done(&device_id, generation, target, waiters, result)
            }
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
            Request::SetErgTarget { watts } => {
                let watts = i16::try_from(watts).unwrap_or(i16::MAX);
                return self.request_control(Target::Erg { watts }, reply);
            }
            Request::SetSimulation(params) => return self.request_control(Target::Simulation(params), reply),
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
                entry.retry = None;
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
                self.resend_target(device_id);
            }
            Err(error) => {
                if let Some(attempt) = entry.retry {
                    // Still reconnecting: keep the device listed and try again later.
                    entry.retry = Some(attempt + 1);
                    self.schedule_retry(device_id);
                } else if entry.placeholder {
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
        let controls = self.control.device.as_deref() == Some(device_id);
        let release = controls && self.control.granted;
        let entry = self.entry(device_id).ok_or(HubError::UnknownDevice)?;
        if release && let Some(conn) = entry.conn.take() {
            // Hand the trainer back cleanly before hanging up. Best effort.
            tokio::spawn(async move {
                let _ = conn.link.write(uuids::FTMS_CONTROL_POINT, &ControlCommand::Reset.encode()).await;
                conn.link.disconnect().await;
            });
        }
        entry.close(HubError::NotConnected);
        if controls {
            self.control.reset();
        }
        self.remembered.retain(|device| device.id != device_id);
        Ok(())
    }

    /// The link dropped without anyone asking: keep the device and try to get it back.
    fn link_lost(&mut self, device_id: &str, generation: u64) {
        let Some(entry) = self.entry(device_id).filter(|entry| entry.generation == generation) else {
            return;
        };
        if entry.conn.take().is_none() {
            return;
        }
        entry.status = DeviceStatus::Reconnecting;
        entry.retry = Some(0);
        if self.control.device.as_deref() == Some(device_id) {
            // The trainer forgets control and its target with the link; `desired` is kept for the resend.
            self.control.granted = false;
            self.control.applied = None;
        }
        self.emit(HubEvent::DeviceLost { device_id: device_id.to_owned(), reconnecting: true });
        self.publish();
        self.schedule_retry(device_id);
    }

    fn schedule_retry(&mut self, device_id: &str) {
        let Some(entry) = self.entry(device_id) else { return };
        let Some(attempt) = entry.retry else { return };
        let delay = RETRY_DELAYS_S[(attempt as usize).min(RETRY_DELAYS_S.len() - 1)];
        let (generation, device_id) = (entry.generation, device_id.to_owned());
        self.spawn_task(|tx| async move {
            tokio::time::sleep(Duration::from_secs(delay)).await;
            if let Some(tx) = tx.upgrade() {
                let _ = tx.send(Msg::Retry { device_id, generation }).await;
            }
        });
    }

    // ------------------------------------------------------------------ trainer control

    fn request_control(&mut self, target: Target, reply: Reply) {
        let checked = match self.source(Metric::Control).and_then(|entry| Some((entry, entry.conn.as_ref()?))) {
            Some((entry, conn)) => {
                target.validated(conn.features, conn.power_range).map(|target| (entry.info.id.clone(), target))
            }
            None => Err(HubError::NotConnected),
        };
        let (device_id, target) = match checked {
            Ok(checked) => checked,
            Err(error) => {
                let _ = reply.send(Err(error));
                return;
            }
        };
        if self.control.device.as_deref() != Some(device_id.as_str()) {
            self.control.reset();
            self.control.device = Some(device_id);
        }
        self.control.desired = Some(target);
        if self.control.busy {
            // Only the newest waiting target is worth writing; older ones are superseded.
            if let Some((_, superseded)) = self.control.pending.replace((target, vec![reply])) {
                for waiter in superseded {
                    let _ = waiter.send(Ok(()));
                }
            }
            return;
        }
        self.start_control(target, vec![reply]);
    }

    fn start_control(&mut self, target: Target, waiters: Vec<Reply>) {
        let live = self.control.device.clone().and_then(|device_id| {
            let entry = self.devices.iter().find(|entry| entry.info.id == device_id)?;
            Some((device_id, entry.generation, entry.conn.as_ref()?.link.clone()))
        });
        let Some((device_id, generation, link)) = live else {
            for waiter in waiters {
                let _ = waiter.send(Err(HubError::NotConnected));
            }
            return;
        };
        let request_control = !self.control.granted;
        self.control.busy = true;
        self.spawn_task(|tx| async move {
            let result = control::apply(link.as_ref(), request_control, target).await;
            if let Some(tx) = tx.upgrade() {
                let _ = tx.send(Msg::ControlDone { device_id, generation, target, waiters, result }).await;
            }
        });
    }

    fn control_done(
        &mut self,
        device_id: &str,
        generation: u64,
        target: Target,
        waiters: Vec<Reply>,
        result: Result<(), HubError>,
    ) {
        self.control.busy = false;
        let live = self.control.device.as_deref() == Some(device_id) && self.live_conn(device_id, generation).is_some();
        let result = if live { result } else { Err(HubError::NotConnected) };
        match &result {
            Ok(()) => {
                self.control.applied = Some(target);
                if !std::mem::replace(&mut self.control.granted, true) {
                    self.emit(HubEvent::ControlGranted { device_id: device_id.to_owned() });
                }
            }
            Err(error) if live => {
                // The trainer said no: what it last confirmed is still what it is doing. A newer
                // target that is already waiting stays, and so does one that merely got no answer:
                // it is still what the rider wants, and a reconnect should bring it back.
                if self.control.desired == Some(target) && *error != HubError::Timeout {
                    self.control.desired = self.control.applied;
                }
                if *error == HubError::ControlDenied {
                    self.control.granted = false;
                }
            }
            Err(_) => {}
        }
        self.publish();
        for waiter in waiters {
            let _ = waiter.send(result.clone());
        }
        if let Some((target, waiters)) = self.control.pending.take() {
            self.start_control(target, waiters);
        } else if !live {
            // The link changed under the exchange; the new link may need the target again.
            self.resend_target(device_id);
        }
    }

    /// After a reconnect the trainer has forgotten everything: give it the last target again.
    fn resend_target(&mut self, device_id: &str) {
        if self.control.device.as_deref() != Some(device_id) || self.control.busy || self.control.granted {
            return;
        }
        if let Some(target) = self.control.desired {
            self.start_control(target, Vec::new());
        }
    }

    fn watch_status(&mut self, device_id: &str, notification: &Notification) {
        if notification.characteristic != uuids::FTMS_STATUS || self.control.device.as_deref() != Some(device_id) {
            return;
        }
        if let Ok(MachineStatus::ControlPermissionLost | MachineStatus::Reset) =
            MachineStatus::parse(&notification.value)
        {
            self.control.granted = false;
            self.publish();
        }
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
            if self.control.device.as_deref().is_some_and(|id| id.starts_with(SIM_PREFIX)) {
                self.control.reset();
            }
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
        let best = |dedicated_only: bool| {
            priority.iter().find_map(|kind| {
                self.devices.iter().find(|entry| {
                    offers(entry, std::slice::from_ref(kind))
                        && !(dedicated_only && entry.info.services.contains(&crate::wire::ServiceKind::Ftms))
                })
            })
        };
        // Trainers often expose power and cadence services of their own. Pedals and cadence
        // sensors measure at the rider, so they come first whatever the trainer also offers.
        if matches!(metric, Metric::Power | Metric::Cadence)
            && let Some(entry) = best(true)
        {
            return Some(entry);
        }
        best(false)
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
        let device_id = self.source(Metric::Control).map(|entry| entry.info.id.clone());
        let granted = self.control.granted && device_id.is_some() && device_id == self.control.device;
        let applied = if granted { self.control.applied } else { None };
        ControlState {
            device_id,
            granted,
            mode: match applied {
                None => ControlMode::None,
                Some(Target::Erg { .. }) => ControlMode::Erg,
                Some(Target::Simulation(_)) => ControlMode::Simulation,
            },
            erg_watts: match applied {
                Some(Target::Erg { watts }) => Some(f64::from(watts)),
                _ => None,
            },
            simulation: match applied {
                Some(Target::Simulation(params)) => Some(params),
                _ => None,
            },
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
