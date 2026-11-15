//! Hub behaviour for devices, telemetry and source priority.

mod common;

use std::time::Duration;

use common::*;
use trainer_core::config::{HubConfig, RememberedDevice};
use trainer_core::hub::{HubError, HubEvent, Request};
use trainer_core::sim::{SIM_HRM_ID, SIM_POWER_METER_ID, SIM_TRAINER_ID};
use std::sync::atomic::Ordering;
use trainer_core::wire::{DeviceKind, DeviceStatus, Metric, ServiceKind};

fn connect(id: &str) -> Request {
    Request::Connect { device_id: id.to_owned() }
}

#[tokio::test(start_paused = true)]
async fn simulator_mode_connects_trainer_and_strap() {
    let (hub, _sim) = sim_hub();
    let mut rx = hub.subscribe();
    wait(1.0).await;
    assert_eq!(status(&hub, SIM_TRAINER_ID), DeviceStatus::Connected);
    assert_eq!(status(&hub, SIM_HRM_ID), DeviceStatus::Connected);
    assert_eq!(status(&hub, SIM_POWER_METER_ID), DeviceStatus::Discovered);
    let connected = drain(&mut rx).iter().filter(|e| matches!(e, HubEvent::DeviceConnected(_))).count();
    assert_eq!(connected, 2);
    assert!(hub.state().simulator_mode);
}

#[tokio::test(start_paused = true)]
async fn telemetry_arrives_at_4hz_with_all_metrics() {
    let (hub, _sim) = sim_hub();
    wait(3.0).await;
    let mut rx = hub.subscribe();
    wait(1.0).await;
    let events = drain(&mut rx);
    let samples = telemetry(&events);
    assert!((3..=5).contains(&samples.len()), "got {}", samples.len());
    let last = samples.last().unwrap();
    assert_eq!(last.power_w, Some(150.0));
    assert_eq!(last.cadence_rpm, Some(90.0));
    assert!(last.heart_rate_bpm.is_some_and(|bpm| bpm >= 60.0));
    assert!(last.speed_kph.is_some_and(|kph| kph > 5.0));
    assert!(last.t > 1_600_000_000_000);
    assert_eq!(last.devices.len(), 3);
}

#[tokio::test(start_paused = true)]
async fn sources_default_to_trainer_and_strap() {
    let (hub, _sim) = sim_hub();
    wait(1.0).await;
    let sources = hub.state().sources;
    assert_eq!(sources.power.as_deref(), Some(SIM_TRAINER_ID));
    assert_eq!(sources.cadence.as_deref(), Some(SIM_TRAINER_ID));
    assert_eq!(sources.speed.as_deref(), Some(SIM_TRAINER_ID));
    assert_eq!(sources.heart_rate.as_deref(), Some(SIM_HRM_ID));
    assert_eq!(sources.control.as_deref(), Some(SIM_TRAINER_ID));
}

#[tokio::test(start_paused = true)]
async fn quiet_sensor_goes_empty_after_3s() {
    let (hub, sim) = sim_hub();
    assert!(latest_telemetry(&hub, 3.0).await.heart_rate_bpm.is_some());
    sim.set_muted(SIM_HRM_ID, true);
    let after = latest_telemetry(&hub, 3.5).await;
    assert_eq!(after.heart_rate_bpm, None);
    assert_eq!(after.power_w, Some(150.0));
    assert_eq!(status(&hub, SIM_HRM_ID), DeviceStatus::Connected);
}

#[tokio::test(start_paused = true)]
async fn power_meter_takes_over_power_and_cadence() {
    let (hub, _sim) = sim_hub();
    wait(1.0).await;
    hub.request(connect(SIM_POWER_METER_ID)).await.unwrap();
    let sample = latest_telemetry(&hub, 4.0).await;
    let sources = hub.state().sources;
    assert_eq!(sources.power.as_deref(), Some(SIM_POWER_METER_ID));
    assert_eq!(sources.cadence.as_deref(), Some(SIM_POWER_METER_ID));
    assert_eq!(sources.speed.as_deref(), Some(SIM_TRAINER_ID));
    assert_eq!(sample.power_w, Some(153.0));
    assert!(sample.cadence_rpm.is_some_and(|rpm| (88.0..=92.0).contains(&rpm)), "{:?}", sample.cadence_rpm);
}

#[tokio::test(start_paused = true)]
async fn source_override_wins_and_null_restores_auto() {
    let (hub, _sim) = sim_hub();
    wait(1.0).await;
    hub.request(connect(SIM_POWER_METER_ID)).await.unwrap();
    hub.request(Request::SetSource { metric: Metric::Power, device_id: Some(SIM_TRAINER_ID.into()) })
        .await
        .unwrap();
    assert_eq!(latest_telemetry(&hub, 2.0).await.power_w, Some(150.0));
    let state = hub.state();
    assert_eq!(state.sources.power.as_deref(), Some(SIM_TRAINER_ID));
    assert_eq!(state.source_overrides.power.as_deref(), Some(SIM_TRAINER_ID));
    assert_eq!(hub.config().source_overrides.power.as_deref(), Some(SIM_TRAINER_ID));

    hub.request(Request::SetSource { metric: Metric::Power, device_id: None }).await.unwrap();
    assert_eq!(latest_telemetry(&hub, 2.0).await.power_w, Some(153.0));
    assert_eq!(hub.state().sources.power.as_deref(), Some(SIM_POWER_METER_ID));
}

#[tokio::test(start_paused = true)]
async fn override_for_a_disconnected_device_falls_back_to_auto() {
    let (hub, _sim) = sim_hub();
    wait(1.0).await;
    hub.request(Request::SetSource { metric: Metric::Power, device_id: Some(SIM_POWER_METER_ID.into()) })
        .await
        .unwrap();
    assert_eq!(hub.state().sources.power.as_deref(), Some(SIM_TRAINER_ID));
}

#[tokio::test(start_paused = true)]
async fn scan_marks_scanning_and_lists_discovered() {
    let (hub, _backing) = ble_hub(HubConfig::default());
    let mut rx = hub.subscribe();
    hub.request(Request::Scan { duration: Duration::from_secs(2) }).await.unwrap();
    wait(1.0).await;
    assert!(hub.state().scanning);
    wait(2.0).await;
    let state = hub.state();
    assert!(!state.scanning);
    assert_eq!(state.devices.len(), 3);
    assert!(state.devices.iter().all(|d| d.status == DeviceStatus::Discovered && d.kind == DeviceKind::Ble));
    assert_eq!(device(&state, BLE_TRAINER_ID).rssi, Some(-60));
    let saw_scanning = drain(&mut rx).iter().any(|e| matches!(e, HubEvent::State(s) if s.scanning));
    assert!(saw_scanning);
}

#[tokio::test(start_paused = true)]
async fn scan_without_any_transport_fails() {
    let sim = trainer_core::sim::SimTransport::new();
    let hub = trainer_core::hub::Hub::spawn(HubConfig::default(), trainer_core::hub::Transports { ble: None, sim });
    let result = hub.request(Request::Scan { duration: Duration::from_secs(1) }).await;
    assert!(matches!(result, Err(HubError::BluetoothUnavailable(_))), "{result:?}");
    assert!(!hub.state().scanning);
}

#[tokio::test(start_paused = true)]
async fn connect_unknown_device_fails() {
    let (hub, _sim) = sim_hub();
    assert_eq!(hub.request(connect("sim:nope")).await, Err(HubError::UnknownDevice));
    let (hub, _backing) = ble_hub(HubConfig::default());
    assert_eq!(hub.request(connect("abc")).await, Err(HubError::UnknownDevice));
}

#[tokio::test(start_paused = true)]
async fn bluetooth_request_without_adapter_fails() {
    let (hub, _sim) = sim_hub();
    assert!(matches!(hub.request(connect("abc")).await, Err(HubError::BluetoothUnavailable(_))));
}

#[tokio::test(start_paused = true)]
async fn connect_remembers_and_disconnect_forgets() {
    let (hub, _backing) = ble_hub(HubConfig::default());
    let mut rx = hub.subscribe();
    hub.request(connect(BLE_HRM_ID)).await.unwrap();
    assert_eq!(
        hub.config().remembered,
        [RememberedDevice {
            id: BLE_HRM_ID.into(),
            name: "Simulated heart-rate strap".into(),
            services: vec![ServiceKind::HeartRate],
        }]
    );
    assert!(device(&hub.state(), BLE_HRM_ID).remembered);
    assert!(drain(&mut rx).iter().any(|e| matches!(e, HubEvent::ConfigChanged(c) if c.remembered.len() == 1)));

    hub.request(Request::Disconnect { device_id: BLE_HRM_ID.into() }).await.unwrap();
    assert!(hub.config().remembered.is_empty());
    assert!(drain(&mut rx).iter().any(|e| matches!(e, HubEvent::ConfigChanged(c) if c.remembered.is_empty())));
    let state = hub.state();
    assert_eq!(device(&state, BLE_HRM_ID).status, DeviceStatus::Discovered);
    assert!(!device(&state, BLE_HRM_ID).remembered);
    assert_eq!(state.sources.heart_rate, None);
}

#[tokio::test(start_paused = true)]
async fn disconnect_of_an_unknown_device_fails() {
    let (hub, _sim) = sim_hub();
    assert_eq!(
        hub.request(Request::Disconnect { device_id: "sim:nope".into() }).await,
        Err(HubError::UnknownDevice)
    );
}

#[tokio::test(start_paused = true)]
async fn simulated_devices_are_never_remembered() {
    let (hub, _sim) = sim_hub();
    wait(1.0).await;
    hub.request(connect(SIM_POWER_METER_ID)).await.unwrap();
    assert!(hub.config().remembered.is_empty());
    assert!(hub.state().devices.iter().all(|d| !d.remembered));
}

#[tokio::test(start_paused = true)]
async fn capabilities_come_from_feature_flags() {
    let (hub, _sim) = sim_hub();
    assert_eq!(hub.state().capabilities, None);
    wait(1.0).await;
    let capabilities = hub.state().capabilities.unwrap();
    assert!(capabilities.erg && capabilities.simulation);
    assert_eq!(capabilities.power_min_w, Some(0.0));
    assert_eq!(capabilities.power_max_w, Some(1500.0));
}

#[tokio::test(start_paused = true)]
async fn simulator_mode_off_removes_the_simulated_devices() {
    let (hub, _sim) = sim_hub();
    wait(1.0).await;
    hub.request(Request::SetSimulatorMode { enabled: false }).await.unwrap();
    let state = hub.state();
    assert!(!state.simulator_mode);
    assert!(state.devices.is_empty());
    assert_eq!(state.sources.power, None);
    assert_eq!(state.capabilities, None);
    assert_eq!(latest_telemetry(&hub, 1.0).await.power_w, None);

    hub.request(Request::SetSimulatorMode { enabled: true }).await.unwrap();
    wait(1.0).await;
    assert_eq!(status(&hub, SIM_TRAINER_ID), DeviceStatus::Connected);
}

#[tokio::test(start_paused = true)]
async fn simulator_input_changes_reported_power() {
    let (hub, _sim) = sim_hub();
    wait(1.0).await;
    hub.request(Request::SetSimulatorInput { power_w: Some(250.0), cadence_rpm: Some(80.0) }).await.unwrap();
    let sample = latest_telemetry(&hub, 1.0).await;
    assert_eq!(sample.power_w, Some(250.0));
    assert_eq!(sample.cadence_rpm, Some(80.0));
}

#[tokio::test(start_paused = true)]
async fn state_events_follow_every_change() {
    let (hub, _sim) = sim_hub();
    wait(1.0).await;
    let mut rx = hub.subscribe();
    hub.request(connect(SIM_POWER_METER_ID)).await.unwrap();
    let events = drain(&mut rx);
    let last_state = events.iter().rev().find_map(|e| if let HubEvent::State(s) = e { Some(s) } else { None });
    assert_eq!(last_state, Some(&hub.state()));
}

#[tokio::test(start_paused = true)]
async fn pedals_supply_power_and_cadence_even_when_the_trainer_offers_them_too() {
    // Real trainers often expose Cycling Power and Speed and Cadence next to FTMS.
    let (fake, _backing) = FakeBle::with_trainer_services(vec![ServiceKind::CyclingPower, ServiceKind::Csc]);
    let hub = hub_on(fake, HubConfig::default());
    hub.request(connect(BLE_TRAINER_ID)).await.unwrap();
    let alone = hub.state().sources;
    assert_eq!(alone.power.as_deref(), Some(BLE_TRAINER_ID));

    hub.request(connect(BLE_POWER_METER_ID)).await.unwrap();
    let sources = hub.state().sources;
    assert_eq!(sources.power.as_deref(), Some(BLE_POWER_METER_ID));
    assert_eq!(sources.cadence.as_deref(), Some(BLE_POWER_METER_ID));
    assert_eq!(sources.control.as_deref(), Some(BLE_TRAINER_ID));
    assert_eq!(sources.speed.as_deref(), Some(BLE_TRAINER_ID));
}

#[tokio::test(start_paused = true)]
async fn a_device_that_fails_during_setup_is_disconnected_again() {
    let (fake, _backing) = FakeBle::new();
    fake.fail_subscribe.store(true, Ordering::SeqCst);
    let hub = hub_on(fake.clone(), HubConfig::default());
    assert!(hub.request(connect(BLE_HRM_ID)).await.is_err());
    wait(0.1).await;
    assert_eq!(fake.disconnects.load(Ordering::SeqCst), 1, "the half-open link must be closed");
    assert!(hub.state().devices.iter().all(|d| d.status != DeviceStatus::Connected));
}
