//! Real Bluetooth, through btleplug.

use std::collections::HashMap;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use btleplug::api::{
    Central, CentralEvent, CentralState, CharPropFlags, Characteristic, Manager as _, Peripheral as _, ScanFilter,
    ValueNotification, WriteType,
};
use btleplug::platform::{Adapter, Manager, Peripheral, PeripheralId};
use futures_util::{Stream, StreamExt};
use tokio::sync::{broadcast, mpsc};
use tokio::task::AbortHandle;
use tokio::time::Instant;
use uuid::Uuid;

use crate::gatt::uuids;
use crate::transport::{DeviceInfo, DeviceLink, LazyTransport, Notification, Transport, TransportError};
use crate::wire::{DeviceKind, ServiceKind};

/// How long `connect` looks for a device that no scan has reported yet.
const FIND_TIMEOUT: Duration = Duration::from_secs(10);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const DISCOVER_TIMEOUT: Duration = Duration::from_secs(10);
const POLL_INTERVAL: Duration = Duration::from_millis(500);
/// How long to wait for the adapter to report that it is switched on.
const POWER_ON_TIMEOUT: Duration = Duration::from_secs(2);

const NOT_READY: &str = "Bluetooth is not ready. Check that Bluetooth is switched on and that the app that \
    started the bridge is allowed to use it (macOS: System Settings > Privacy & Security > Bluetooth).";

const SERVICES: [(Uuid, ServiceKind); 4] = [
    (uuids::FTMS_SERVICE, ServiceKind::Ftms),
    (uuids::CYCLING_POWER_SERVICE, ServiceKind::CyclingPower),
    (uuids::HEART_RATE_SERVICE, ServiceKind::HeartRate),
    (uuids::CSC_SERVICE, ServiceKind::Csc),
];

/// The services the game understands among a device's service UUIDs, in a fixed order.
pub fn service_kinds(uuids: &[Uuid]) -> Vec<ServiceKind> {
    SERVICES.iter().filter(|(uuid, _)| uuids.contains(uuid)).map(|(_, kind)| *kind).collect()
}

fn transport_error(error: btleplug::Error) -> TransportError {
    match error {
        btleplug::Error::PermissionDenied => TransportError::Unavailable(NOT_READY.to_owned()),
        btleplug::Error::NoAdapterAvailable => TransportError::Unavailable("no Bluetooth adapter found".to_owned()),
        btleplug::Error::DeviceNotFound => TransportError::NotFound,
        btleplug::Error::NotSupported(_) | btleplug::Error::NoSuchCharacteristic => TransportError::NotSupported,
        other => TransportError::Failed(other.to_string()),
    }
}

pub struct BleTransport {
    adapter: Adapter,
    /// Scans in progress. The radio scans while this is above zero.
    scans: tokio::sync::Mutex<u32>,
}

impl BleTransport {
    /// Opens the first Bluetooth adapter. Fails when the machine has none.
    pub async fn new() -> Result<Arc<Self>, TransportError> {
        let manager = Manager::new().await.map_err(transport_error)?;
        let adapter = manager
            .adapters()
            .await
            .map_err(transport_error)?
            .into_iter()
            .next()
            .ok_or_else(|| TransportError::Unavailable("no Bluetooth adapter found".to_owned()))?;
        Ok(Arc::new(Self { adapter, scans: tokio::sync::Mutex::new(0) }))
    }

    /// Opens Bluetooth in the background. Requests fail with "not ready" until it is open, which
    /// on macOS can take as long as the permission dialog stays on screen.
    pub fn lazy() -> Arc<LazyTransport> {
        LazyTransport::start(
            async {
                let transport: Arc<dyn Transport> = Self::new().await?;
                Ok(transport)
            },
            NOT_READY,
        )
    }

    /// The adapter reports "unknown" for a moment after start-up, and for as long as it is
    /// off or the app lacks permission, so give it a short while before giving up.
    async fn ensure_powered_on(&self) -> Result<(), TransportError> {
        let deadline = Instant::now() + POWER_ON_TIMEOUT;
        loop {
            match self.adapter.adapter_state().await.map_err(transport_error)? {
                CentralState::PoweredOn => return Ok(()),
                CentralState::PoweredOff => {
                    return Err(TransportError::Unavailable("Bluetooth is switched off".to_owned()));
                }
                CentralState::Unknown if Instant::now() >= deadline => {
                    return Err(TransportError::Unavailable(NOT_READY.to_owned()));
                }
                CentralState::Unknown => tokio::time::sleep(Duration::from_millis(100)).await,
            }
        }
    }

    async fn begin_scan(&self) -> Result<(), TransportError> {
        let mut scans = self.scans.lock().await;
        if *scans == 0 {
            self.ensure_powered_on().await?;
            let filter = ScanFilter { services: SERVICES.iter().map(|(uuid, _)| *uuid).collect() };
            self.adapter.start_scan(filter).await.map_err(transport_error)?;
        }
        *scans += 1;
        Ok(())
    }

    async fn end_scan(&self) {
        let mut scans = self.scans.lock().await;
        *scans = scans.saturating_sub(1);
        if *scans == 0 {
            let _ = self.adapter.stop_scan().await;
        }
    }

    async fn known_peripheral(&self, device_id: &str) -> Option<Peripheral> {
        let peripherals = self.adapter.peripherals().await.ok()?;
        peripherals.into_iter().find(|peripheral| peripheral.id().to_string() == device_id)
    }

    /// A peripheral seen earlier, or one found by scanning for a little while.
    async fn find(&self, device_id: &str) -> Result<Peripheral, TransportError> {
        if let Some(peripheral) = self.known_peripheral(device_id).await {
            return Ok(peripheral);
        }
        self.begin_scan().await?;
        let deadline = Instant::now() + FIND_TIMEOUT;
        let found = loop {
            if let Some(peripheral) = self.known_peripheral(device_id).await {
                break Some(peripheral);
            }
            if Instant::now() >= deadline {
                break None;
            }
            tokio::time::sleep(POLL_INTERVAL).await;
        };
        self.end_scan().await;
        found.ok_or(TransportError::NotFound)
    }
}

/// What a peripheral advertises, if it offers a service the game understands.
async fn advertised(peripheral: &Peripheral) -> Option<DeviceInfo> {
    let properties = peripheral.properties().await.ok()??;
    let services = service_kinds(&properties.services);
    if services.is_empty() {
        return None;
    }
    Some(DeviceInfo {
        id: peripheral.id().to_string(),
        name: properties.local_name.or(properties.advertisement_name).unwrap_or_else(|| "Unknown device".to_owned()),
        kind: DeviceKind::Ble,
        rssi: properties.rssi,
        services,
    })
}

#[async_trait]
impl Transport for BleTransport {
    async fn scan(&self, duration: Duration, found: mpsc::Sender<DeviceInfo>) -> Result<(), TransportError> {
        self.begin_scan().await?;
        let deadline = Instant::now() + duration;
        // Report a device when it first appears and again when its name or services change.
        // Signal strength alone changes constantly and is not worth a report.
        let mut reported: HashMap<String, (String, Vec<ServiceKind>)> = HashMap::new();
        loop {
            for peripheral in self.adapter.peripherals().await.unwrap_or_default() {
                let Some(info) = advertised(&peripheral).await else { continue };
                let summary = (info.name.clone(), info.services.clone());
                if reported.get(&info.id) != Some(&summary) {
                    reported.insert(info.id.clone(), summary);
                    let _ = found.send(info).await;
                }
            }
            if Instant::now() >= deadline {
                break;
            }
            tokio::time::sleep(POLL_INTERVAL).await;
        }
        self.end_scan().await;
        Ok(())
    }

    async fn connect(&self, device_id: &str) -> Result<Arc<dyn DeviceLink>, TransportError> {
        let peripheral = self.find(device_id).await?;
        if let Err(error) = peripheral.connect_with_timeout(CONNECT_TIMEOUT).await {
            // Giving up on our side does not cancel the system's own pending connection.
            hang_up(&peripheral).await;
            return Err(transport_error(error));
        }
        if let Err(error) = peripheral.discover_services_with_timeout(DISCOVER_TIMEOUT).await {
            hang_up(&peripheral).await;
            return Err(transport_error(error));
        }

        let service_uuids: Vec<Uuid> = peripheral.services().iter().map(|service| service.uuid).collect();
        let properties = peripheral.properties().await.ok().flatten();
        let info = DeviceInfo {
            id: device_id.to_owned(),
            name: properties
                .as_ref()
                .and_then(|p| p.local_name.clone().or(p.advertisement_name.clone()))
                .unwrap_or_else(|| "Unknown device".to_owned()),
            kind: DeviceKind::Ble,
            rssi: properties.and_then(|p| p.rssi),
            services: service_kinds(&service_uuids),
        };
        let mut characteristics = HashMap::new();
        for characteristic in peripheral.characteristics() {
            characteristics.entry(characteristic.uuid).or_insert(characteristic);
        }

        let streams = async { Ok((peripheral.notifications().await?, self.adapter.events().await?)) };
        let (values, events) = match streams.await {
            Ok(streams) => streams,
            Err(error) => {
                hang_up(&peripheral).await;
                return Err(transport_error(error));
            }
        };
        let sender = Arc::new(Mutex::new(Some(broadcast::channel(256).0)));
        let pump = tokio::spawn(pump(values, events, peripheral.id(), sender.clone())).abort_handle();
        Ok(Arc::new(BleLink { peripheral, info, characteristics, sender, pump }))
    }
}

/// Disconnects without waiting for long: a device that has gone away may never answer.
async fn hang_up(peripheral: &Peripheral) {
    let _ = tokio::time::timeout(Duration::from_secs(3), peripheral.disconnect()).await;
}

type SharedSender = Arc<Mutex<Option<broadcast::Sender<Notification>>>>;

fn take_sender(sender: &SharedSender) {
    sender.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).take();
}

/// Forwards the device's values until it disconnects, then drops the sender so that
/// every receiver sees the link as closed.
async fn pump(
    mut values: Pin<Box<dyn Stream<Item = ValueNotification> + Send>>,
    mut events: Pin<Box<dyn Stream<Item = CentralEvent> + Send>>,
    id: PeripheralId,
    sender: SharedSender,
) {
    loop {
        tokio::select! {
            value = values.next() => match value {
                Some(value) => {
                    let guard = sender.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                    if let Some(sender) = guard.as_ref() {
                        let _ = sender.send(Notification { characteristic: value.uuid, value: value.value });
                    }
                }
                None => break,
            },
            event = events.next() => match event {
                Some(CentralEvent::DeviceDisconnected(lost)) if lost == id => break,
                Some(_) => {}
                None => break,
            },
        }
    }
    take_sender(&sender);
}

struct BleLink {
    peripheral: Peripheral,
    info: DeviceInfo,
    characteristics: HashMap<Uuid, Characteristic>,
    sender: SharedSender,
    pump: AbortHandle,
}

impl BleLink {
    fn characteristic(&self, uuid: Uuid) -> Result<&Characteristic, TransportError> {
        self.characteristics.get(&uuid).ok_or(TransportError::NotSupported)
    }
}

#[async_trait]
impl DeviceLink for BleLink {
    fn info(&self) -> DeviceInfo {
        self.info.clone()
    }

    async fn read(&self, characteristic: Uuid) -> Result<Vec<u8>, TransportError> {
        self.peripheral.read(self.characteristic(characteristic)?).await.map_err(transport_error)
    }

    async fn write(&self, characteristic: Uuid, value: &[u8]) -> Result<(), TransportError> {
        let characteristic = self.characteristic(characteristic)?;
        // The FTMS Control Point is written with a response; fall back only if the device cannot.
        let write_type = if characteristic.properties.contains(CharPropFlags::WRITE) {
            WriteType::WithResponse
        } else {
            WriteType::WithoutResponse
        };
        self.peripheral.write(characteristic, value, write_type).await.map_err(transport_error)
    }

    async fn subscribe(&self, characteristic: Uuid) -> Result<(), TransportError> {
        let characteristic = self.characteristic(characteristic)?;
        if !characteristic.properties.intersects(CharPropFlags::NOTIFY | CharPropFlags::INDICATE) {
            return Err(TransportError::NotSupported);
        }
        self.peripheral.subscribe(characteristic).await.map_err(transport_error)
    }

    fn notifications(&self) -> broadcast::Receiver<Notification> {
        let guard = self.sender.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        match guard.as_ref() {
            Some(sender) => sender.subscribe(),
            // The link is already gone: hand out a receiver that reads as closed.
            None => broadcast::channel(1).1,
        }
    }

    async fn disconnect(&self) {
        self.pump.abort();
        take_sender(&self.sender);
        hang_up(&self.peripheral).await;
    }
}

impl Drop for BleLink {
    fn drop(&mut self) {
        self.pump.abort();
    }
}
