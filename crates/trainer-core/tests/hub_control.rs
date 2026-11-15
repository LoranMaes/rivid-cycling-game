//! Hub behaviour for trainer control and reconnecting.

mod common;

use common::*;
use tokio::time::Instant;
use trainer_core::config::{HubConfig, RememberedDevice};
use trainer_core::gatt::ftms::Features;
use trainer_core::hub::{Hub, HubError, HubEvent, Request, Transports};
use trainer_core::sim::{SIM_HRM_ID, SIM_TRAINER_ID, SimMode, SimTransport};
use trainer_core::wire::{ControlMode, DeviceStatus, ServiceKind, SimulationParams};

fn road(grade_pct: f64) -> SimulationParams {
    SimulationParams { grade_pct, wind_mps: 0.0, crr: 0.004, cda: 0.32 }
}

fn simulation(grade_pct: f64) -> Request {
    Request::SetSimulation(road(grade_pct))
}

fn sim_grade(sim: &SimTransport) -> Option<f32> {
    match sim.trainer_snapshot().mode {
        SimMode::Simulation { grade_pct, .. } => Some(grade_pct),
        _ => None,
    }
}

fn count_granted(events: &[HubEvent]) -> usize {
    events.iter().filter(|e| matches!(e, HubEvent::ControlGranted { .. })).count()
}

async fn ready_hub() -> (Hub, std::sync::Arc<SimTransport>) {
    let (hub, sim) = sim_hub();
    wait(1.0).await;
    (hub, sim)
}

#[tokio::test(start_paused = true)]
async fn simulation_reaches_the_trainer() {
    let (hub, sim) = ready_hub().await;
    let mut rx = hub.subscribe();
    hub.request(simulation(5.0)).await.unwrap();
    assert_eq!(sim_grade(&sim), Some(5.0));
    let control = hub.state().control;
    assert_eq!(control.device_id.as_deref(), Some(SIM_TRAINER_ID));
    assert!(control.granted);
    assert_eq!(control.mode, ControlMode::Simulation);
    assert_eq!(control.simulation, Some(road(5.0)));
    assert_eq!(control.erg_watts, None);

    hub.request(simulation(6.0)).await.unwrap();
    assert_eq!(sim_grade(&sim), Some(6.0));
    assert_eq!(count_granted(&drain(&mut rx)), 1, "control is requested once");
}

#[tokio::test(start_paused = true)]
async fn erg_target_reaches_the_trainer() {
    let (hub, sim) = ready_hub().await;
    hub.request(Request::SetErgTarget { watts: 220 }).await.unwrap();
    assert_eq!(sim.trainer_snapshot().mode, SimMode::Erg { watts: 220 });
    let control = hub.state().control;
    assert_eq!(control.mode, ControlMode::Erg);
    assert_eq!(control.erg_watts, Some(220.0));
    assert_eq!(control.simulation, None);
}

#[tokio::test(start_paused = true)]
async fn erg_target_is_clamped_to_the_power_range() {
    let (hub, sim) = ready_hub().await;
    hub.request(Request::SetErgTarget { watts: 1800 }).await.unwrap();
    assert_eq!(sim.trainer_snapshot().mode, SimMode::Erg { watts: 1500 });
    assert_eq!(hub.state().control.erg_watts, Some(1500.0));
}

#[tokio::test(start_paused = true)]
async fn simulation_without_feature_is_unsupported() {
    let sim = SimTransport::with_features(Features { machine: 0x4002, target: 0x0008 });
    let config = HubConfig { simulator_mode: true, ..HubConfig::default() };
    let hub = Hub::spawn(config, Transports { ble: None, sim: sim.clone() });
    wait(1.0).await;
    assert_eq!(hub.request(simulation(5.0)).await, Err(HubError::Unsupported));
    assert_eq!(sim.trainer_snapshot().control_writes, 0);
    hub.request(Request::SetErgTarget { watts: 200 }).await.unwrap();
}

#[tokio::test(start_paused = true)]
async fn control_without_trainer_is_not_connected() {
    let hub = Hub::spawn(HubConfig::default(), Transports { ble: None, sim: SimTransport::new() });
    assert_eq!(hub.request(simulation(5.0)).await, Err(HubError::NotConnected));
    assert_eq!(hub.request(Request::SetErgTarget { watts: 200 }).await, Err(HubError::NotConnected));
}

#[tokio::test(start_paused = true)]
async fn silent_control_point_times_out() {
    let (hub, sim) = ready_hub().await;
    sim.set_control_silent(true);
    let started = Instant::now();
    assert_eq!(hub.request(simulation(5.0)).await, Err(HubError::Timeout));
    let waited = started.elapsed().as_secs_f32();
    assert!((2.0..2.5).contains(&waited), "waited {waited} s");
    assert_eq!(hub.state().control.mode, ControlMode::None);

    sim.set_control_silent(false);
    hub.request(simulation(4.0)).await.unwrap();
    assert_eq!(sim_grade(&sim), Some(4.0));
}

#[tokio::test(start_paused = true)]
async fn revoked_control_is_requested_again() {
    let (hub, sim) = ready_hub().await;
    hub.request(Request::SetErgTarget { watts: 150 }).await.unwrap();
    sim.revoke_control();
    wait(0.1).await;
    assert!(!hub.state().control.granted);
    hub.request(Request::SetErgTarget { watts: 160 }).await.unwrap();
    let snapshot = sim.trainer_snapshot();
    assert!(snapshot.control_granted);
    assert_eq!(snapshot.mode, SimMode::Erg { watts: 160 });
    assert!(hub.state().control.granted);
}

#[tokio::test(start_paused = true)]
async fn burst_is_serialised_and_last_value_wins() {
    let (hub, sim) = ready_hub().await;
    let requests = (0..20).map(|grade| hub.request(simulation(f64::from(grade))));
    let results = futures_util::future::join_all(requests).await;
    assert!(results.iter().all(Result::is_ok), "{results:?}");
    assert_eq!(sim_grade(&sim), Some(19.0));
    assert_eq!(hub.state().control.simulation, Some(road(19.0)));
    let snapshot = sim.trainer_snapshot();
    assert_eq!(snapshot.max_concurrent_writes, 1);
    assert!(snapshot.control_writes <= 4, "superseded commands are not written: {}", snapshot.control_writes);
}

#[tokio::test(start_paused = true)]
async fn target_is_resent_after_reconnect() {
    let (hub, sim) = ready_hub().await;
    hub.request(simulation(6.0)).await.unwrap();
    let mut rx = hub.subscribe();
    sim.drop_link(SIM_TRAINER_ID);
    wait(0.5).await;
    let events = drain(&mut rx);
    assert!(events.iter().any(|e| matches!(
        e,
        HubEvent::DeviceLost { device_id, reconnecting: true } if device_id == SIM_TRAINER_ID
    )));
    assert_eq!(status(&hub, SIM_TRAINER_ID), DeviceStatus::Reconnecting);
    assert!(!hub.state().control.granted);
    assert_eq!(sim_grade(&sim), None, "the trainer forgot its target with the link");

    wait(2.0).await;
    let events = drain(&mut rx);
    assert!(events.iter().any(|e| matches!(e, HubEvent::DeviceConnected(d) if d.id == SIM_TRAINER_ID)));
    assert_eq!(status(&hub, SIM_TRAINER_ID), DeviceStatus::Connected);
    assert!(sim.trainer_snapshot().control_granted);
    assert_eq!(sim_grade(&sim), Some(6.0), "the hub resent the last target by itself");
    let control = hub.state().control;
    assert!(control.granted);
    assert_eq!(control.simulation, Some(road(6.0)));
}

#[tokio::test(start_paused = true)]
async fn reconnect_backs_off() {
    let (hub, sim) = ready_hub().await;
    let base = sim.connect_attempts(SIM_TRAINER_ID);
    sim.set_reachable(SIM_TRAINER_ID, false);
    sim.drop_link(SIM_TRAINER_ID);
    let attempts = || sim.connect_attempts(SIM_TRAINER_ID) - base;
    // Retries are due 1, 3, 7, 15 and 25 s after the loss.
    for (wait_s, expected) in [(1.5, 1), (2.0, 2), (4.0, 3), (8.0, 4), (10.0, 5)] {
        wait(wait_s).await;
        assert_eq!(attempts(), expected);
        assert_eq!(status(&hub, SIM_TRAINER_ID), DeviceStatus::Reconnecting);
    }
    sim.set_reachable(SIM_TRAINER_ID, true);
    wait(10.5).await;
    assert_eq!(status(&hub, SIM_TRAINER_ID), DeviceStatus::Connected);
}

#[tokio::test(start_paused = true)]
async fn explicit_disconnect_stops_reconnecting() {
    let (hub, sim) = ready_hub().await;
    sim.set_reachable(SIM_TRAINER_ID, false);
    sim.drop_link(SIM_TRAINER_ID);
    wait(0.5).await;
    hub.request(Request::Disconnect { device_id: SIM_TRAINER_ID.into() }).await.unwrap();
    let base = sim.connect_attempts(SIM_TRAINER_ID);
    wait(30.0).await;
    assert_eq!(sim.connect_attempts(SIM_TRAINER_ID), base);
    assert_eq!(status(&hub, SIM_TRAINER_ID), DeviceStatus::Discovered);
}

#[tokio::test(start_paused = true)]
async fn disconnect_releases_the_trainer_with_a_reset() {
    let (hub, sim) = ready_hub().await;
    hub.request(Request::SetErgTarget { watts: 200 }).await.unwrap();
    let before = sim.trainer_snapshot().control_writes;
    hub.request(Request::Disconnect { device_id: SIM_TRAINER_ID.into() }).await.unwrap();
    wait(0.1).await;
    assert_eq!(sim.trainer_snapshot().control_writes, before + 1);
    let control = hub.state().control;
    assert_eq!((control.granted, control.mode), (false, ControlMode::None));

    // A later reconnect by the user must not resend the old target.
    hub.request(Request::Connect { device_id: SIM_TRAINER_ID.into() }).await.unwrap();
    wait(1.0).await;
    assert_eq!(sim.trainer_snapshot().mode, SimMode::None);
}

fn remembered_strap() -> HubConfig {
    HubConfig {
        remembered: vec![RememberedDevice {
            id: BLE_HRM_ID.into(),
            name: "HRM-Pro".into(),
            services: vec![ServiceKind::HeartRate],
        }],
        ..HubConfig::default()
    }
}

#[tokio::test(start_paused = true)]
async fn remembered_devices_reconnect_at_start() {
    let (hub, _backing) = ble_hub(remembered_strap());
    let listed = hub.state();
    assert_eq!(device(&listed, BLE_HRM_ID).status, DeviceStatus::Reconnecting);
    assert!(device(&listed, BLE_HRM_ID).remembered);
    assert_eq!(device(&listed, BLE_HRM_ID).name, "HRM-Pro");
    wait(1.0).await;
    assert_eq!(status(&hub, BLE_HRM_ID), DeviceStatus::Connected);
}

#[tokio::test(start_paused = true)]
async fn remembered_device_that_is_switched_off_keeps_being_retried() {
    let (hub, backing) = ble_hub(remembered_strap());
    backing.set_reachable(SIM_HRM_ID, false);
    wait(5.0).await;
    assert_eq!(status(&hub, BLE_HRM_ID), DeviceStatus::Reconnecting);
    assert!(hub.config().remembered.len() == 1, "a failed attempt must not forget the device");
    backing.set_reachable(SIM_HRM_ID, true);
    wait(10.0).await;
    assert_eq!(status(&hub, BLE_HRM_ID), DeviceStatus::Connected);
}

#[tokio::test(start_paused = true)]
async fn remembered_devices_without_an_adapter_are_listed_as_not_connected() {
    let hub = Hub::spawn(remembered_strap(), Transports { ble: None, sim: SimTransport::new() });
    assert_eq!(status(&hub, BLE_HRM_ID), DeviceStatus::Discovered);
}

#[tokio::test(start_paused = true)]
async fn a_failed_command_does_not_erase_a_newer_target() {
    let (hub, sim) = ready_hub().await;
    sim.set_control_silent(true);
    let first = tokio::spawn({
        let hub = hub.clone();
        async move { hub.request(simulation(3.0)).await }
    });
    wait(0.5).await;
    let second = tokio::spawn({
        let hub = hub.clone();
        async move { hub.request(simulation(7.0)).await }
    });
    wait(1.0).await;
    sim.set_control_silent(false);
    assert_eq!(first.await.unwrap(), Err(HubError::Timeout));
    second.await.unwrap().unwrap();
    assert_eq!(sim_grade(&sim), Some(7.0));

    sim.drop_link(SIM_TRAINER_ID);
    wait(3.0).await;
    assert_eq!(sim_grade(&sim), Some(7.0), "the newer target is the one resent after a reconnect");
}

#[tokio::test(start_paused = true)]
async fn a_target_that_timed_out_is_still_resent_after_a_reconnect() {
    let (hub, sim) = ready_hub().await;
    sim.set_control_silent(true);
    assert_eq!(hub.request(simulation(4.0)).await, Err(HubError::Timeout));
    sim.set_control_silent(false);
    sim.drop_link(SIM_TRAINER_ID);
    wait(3.0).await;
    assert_eq!(sim_grade(&sim), Some(4.0));
}
