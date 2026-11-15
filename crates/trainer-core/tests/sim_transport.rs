//! The simulated devices seen through the same `Transport` interface as real Bluetooth.

use std::time::Duration;

use tokio::sync::broadcast::{self, error::TryRecvError};
use tokio::sync::mpsc;
use trainer_core::gatt::ftms::{ControlCommand, Features, parse_indoor_bike_data};
use trainer_core::gatt::{cycling_power, heart_rate, uuids};
use trainer_core::sim::{SIM_HRM_ID, SIM_POWER_METER_ID, SIM_TRAINER_ID, SimMode, SimTransport, default_features};
use trainer_core::transport::{Notification, Transport, TransportError};
use trainer_core::wire::{DeviceKind, ServiceKind};

/// Everything received so far; `closed` is true once the link is gone.
fn drain(rx: &mut broadcast::Receiver<Notification>) -> (Vec<Notification>, bool) {
    let mut out = Vec::new();
    loop {
        match rx.try_recv() {
            Ok(n) => out.push(n),
            Err(TryRecvError::Lagged(_)) => continue,
            Err(TryRecvError::Empty) => return (out, false),
            Err(TryRecvError::Closed) => return (out, true),
        }
    }
}

async fn wait(seconds: f32) {
    tokio::time::sleep(Duration::from_secs_f32(seconds)).await;
}

#[tokio::test(start_paused = true)]
async fn scan_lists_three_simulated_devices() {
    let sim = SimTransport::new();
    let (tx, mut rx) = mpsc::channel(8);
    sim.scan(Duration::from_secs(1), tx).await.unwrap();
    let mut found = Vec::new();
    while let Some(info) = rx.recv().await {
        found.push(info);
    }
    let ids: Vec<&str> = found.iter().map(|d| d.id.as_str()).collect();
    assert_eq!(ids, [SIM_TRAINER_ID, SIM_HRM_ID, SIM_POWER_METER_ID]);
    assert!(found.iter().all(|d| d.kind == DeviceKind::Simulated));
    assert_eq!(found[0].services, [ServiceKind::Ftms]);
    assert_eq!(found[1].services, [ServiceKind::HeartRate]);
    assert_eq!(found[2].services, [ServiceKind::CyclingPower]);
}

#[tokio::test(start_paused = true)]
async fn trainer_notifies_indoor_bike_data_at_4hz() {
    let sim = SimTransport::new();
    let link = sim.connect(SIM_TRAINER_ID).await.unwrap();
    let mut rx = link.notifications();
    link.subscribe(uuids::INDOOR_BIKE_DATA).await.unwrap();
    wait(1.0).await;
    let (notes, closed) = drain(&mut rx);
    assert!(!closed);
    assert!((3..=5).contains(&notes.len()), "got {}", notes.len());
    for note in notes {
        assert_eq!(note.characteristic, uuids::INDOOR_BIKE_DATA);
        let data = parse_indoor_bike_data(&note.value).unwrap();
        assert_eq!(data.power_w, Some(150));
        assert!(data.speed_kph.is_some() && data.cadence_rpm.is_some());
    }
}

#[tokio::test(start_paused = true)]
async fn nothing_is_notified_without_a_subscription() {
    let sim = SimTransport::new();
    let link = sim.connect(SIM_TRAINER_ID).await.unwrap();
    let mut rx = link.notifications();
    wait(1.0).await;
    assert!(drain(&mut rx).0.is_empty());
}

#[tokio::test(start_paused = true)]
async fn feature_and_power_range_are_readable() {
    let sim = SimTransport::new();
    let link = sim.connect(SIM_TRAINER_ID).await.unwrap();
    let features = Features::parse(&link.read(uuids::FITNESS_MACHINE_FEATURE).await.unwrap()).unwrap();
    assert_eq!(features, default_features());
    assert_eq!(link.read(uuids::SUPPORTED_POWER_RANGE).await.unwrap(), [0x00, 0x00, 0xDC, 0x05, 0x01, 0x00]);
    assert!(matches!(link.read(uuids::HEART_RATE_MEASUREMENT).await, Err(TransportError::NotSupported)));
}

#[tokio::test(start_paused = true)]
async fn control_point_answers_with_an_indication() {
    let sim = SimTransport::new();
    let link = sim.connect(SIM_TRAINER_ID).await.unwrap();
    let mut rx = link.notifications();
    link.subscribe(uuids::FTMS_CONTROL_POINT).await.unwrap();
    link.write(uuids::FTMS_CONTROL_POINT, &ControlCommand::RequestControl.encode()).await.unwrap();
    link.write(uuids::FTMS_CONTROL_POINT, &ControlCommand::SetTargetPower { watts: 220 }.encode()).await.unwrap();
    wait(0.1).await;
    let responses: Vec<Vec<u8>> = drain(&mut rx)
        .0
        .into_iter()
        .filter(|n| n.characteristic == uuids::FTMS_CONTROL_POINT)
        .map(|n| n.value)
        .collect();
    assert_eq!(responses, [vec![0x80, 0x00, 0x01], vec![0x80, 0x05, 0x01]]);
    let snapshot = sim.trainer_snapshot();
    assert_eq!(snapshot.mode, SimMode::Erg { watts: 220 });
    assert!(snapshot.control_granted);
    assert_eq!(snapshot.control_writes, 2);
    assert_eq!(snapshot.max_concurrent_writes, 1);
}

#[tokio::test(start_paused = true)]
async fn silent_control_point_accepts_writes_but_never_answers() {
    let sim = SimTransport::new();
    sim.set_control_silent(true);
    let link = sim.connect(SIM_TRAINER_ID).await.unwrap();
    let mut rx = link.notifications();
    link.subscribe(uuids::FTMS_CONTROL_POINT).await.unwrap();
    link.write(uuids::FTMS_CONTROL_POINT, &ControlCommand::RequestControl.encode()).await.unwrap();
    wait(5.0).await;
    assert!(drain(&mut rx).0.is_empty());
}

#[tokio::test(start_paused = true)]
async fn revoke_control_sends_permission_lost_status() {
    let sim = SimTransport::new();
    let link = sim.connect(SIM_TRAINER_ID).await.unwrap();
    let mut rx = link.notifications();
    link.subscribe(uuids::FTMS_STATUS).await.unwrap();
    link.write(uuids::FTMS_CONTROL_POINT, &ControlCommand::RequestControl.encode()).await.unwrap();
    sim.revoke_control();
    wait(0.1).await;
    let statuses: Vec<Vec<u8>> = drain(&mut rx).0.into_iter().map(|n| n.value).collect();
    assert!(statuses.contains(&vec![0xFF]));
    assert!(!sim.trainer_snapshot().control_granted);
}

#[tokio::test(start_paused = true)]
async fn hrm_settles_near_150_bpm_at_200_w() {
    let sim = SimTransport::new();
    sim.set_input(Some(200.0), None);
    let link = sim.connect(SIM_HRM_ID).await.unwrap();
    let mut rx = link.notifications();
    link.subscribe(uuids::HEART_RATE_MEASUREMENT).await.unwrap();
    wait(180.0).await;
    let (notes, _) = drain(&mut rx);
    let bpm = heart_rate::parse(&notes.last().unwrap().value).unwrap().bpm;
    assert!((145..=155).contains(&bpm), "got {bpm}");
}

#[tokio::test(start_paused = true)]
async fn power_meter_reports_power_and_crank_data() {
    let sim = SimTransport::new();
    sim.set_input(Some(200.0), None);
    let link = sim.connect(SIM_POWER_METER_ID).await.unwrap();
    let mut rx = link.notifications();
    link.subscribe(uuids::CYCLING_POWER_MEASUREMENT).await.unwrap();
    wait(5.0).await;
    let (notes, _) = drain(&mut rx);
    assert!((4..=6).contains(&notes.len()), "got {}", notes.len());
    let first = cycling_power::parse(&notes[notes.len() - 2].value).unwrap();
    let last = cycling_power::parse(&notes[notes.len() - 1].value).unwrap();
    assert_eq!(last.power_w, 204);
    let cadence = trainer_core::gatt::cadence_rpm(first.crank.unwrap(), last.crank.unwrap()).unwrap();
    assert!((88.0..=92.0).contains(&cadence), "cadence {cadence}");
}

#[tokio::test(start_paused = true)]
async fn dropped_link_closes_notifications_and_forgets_control() {
    let sim = SimTransport::new();
    let link = sim.connect(SIM_TRAINER_ID).await.unwrap();
    let mut rx = link.notifications();
    link.write(uuids::FTMS_CONTROL_POINT, &ControlCommand::RequestControl.encode()).await.unwrap();
    sim.drop_link(SIM_TRAINER_ID);
    wait(0.5).await;
    assert!(drain(&mut rx).1, "receiver should report closed");
    assert!(!sim.trainer_snapshot().control_granted);
    assert!(link.write(uuids::FTMS_CONTROL_POINT, &[0x00]).await.is_err());
    assert!(drain(&mut link.notifications()).1, "a stale link hands out closed receivers");
}

#[tokio::test(start_paused = true)]
async fn unreachable_device_is_not_found() {
    let sim = SimTransport::new();
    sim.set_reachable(SIM_TRAINER_ID, false);
    assert!(matches!(sim.connect(SIM_TRAINER_ID).await, Err(TransportError::NotFound)));
    assert!(matches!(sim.connect(SIM_TRAINER_ID).await, Err(TransportError::NotFound)));
    assert_eq!(sim.connect_attempts(SIM_TRAINER_ID), 2);
    assert!(matches!(sim.connect("sim:nope").await, Err(TransportError::NotFound)));
    sim.set_reachable(SIM_TRAINER_ID, true);
    assert!(sim.connect(SIM_TRAINER_ID).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn muted_device_stops_notifying_but_stays_connected() {
    let sim = SimTransport::new();
    let link = sim.connect(SIM_HRM_ID).await.unwrap();
    let mut rx = link.notifications();
    link.subscribe(uuids::HEART_RATE_MEASUREMENT).await.unwrap();
    wait(2.0).await;
    assert!(!drain(&mut rx).0.is_empty());
    sim.set_muted(SIM_HRM_ID, true);
    wait(3.0).await;
    let (notes, closed) = drain(&mut rx);
    assert!(notes.is_empty() && !closed);
}

#[tokio::test(start_paused = true)]
async fn explicit_disconnect_closes_the_link() {
    let sim = SimTransport::new();
    let link = sim.connect(SIM_HRM_ID).await.unwrap();
    let mut rx = link.notifications();
    link.disconnect().await;
    assert!(drain(&mut rx).1);
}
