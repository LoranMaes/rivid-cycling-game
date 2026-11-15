//! Byte-level tests for the GATT codecs, built from the Bluetooth service specifications.

use trainer_core::gatt::ftms::{
    ControlCommand, ControlResponse, Features, MachineStatus, PowerRange, ResultCode, cw_from_cda,
    encode_indoor_bike_data, parse_indoor_bike_data,
};
use trainer_core::gatt::uuids::{self, uuid16};
use trainer_core::gatt::{ParseError, RevData, cadence_rpm, csc, cycling_power, heart_rate};

fn rev(revolutions: u16, event_time_1024: u16) -> RevData {
    RevData { revolutions, event_time_1024 }
}

#[test]
fn uuid16_expands_to_the_bluetooth_base_uuid() {
    assert_eq!(uuid16(0x1826).to_string(), "00001826-0000-1000-8000-00805f9b34fb");
    assert_eq!(uuids::FTMS_SERVICE, uuid16(0x1826));
    assert_eq!(uuids::HEART_RATE_MEASUREMENT, uuid16(0x2A37));
}

#[test]
fn heart_rate_u8_and_u16_values() {
    assert_eq!(heart_rate::parse(&[0x00, 0x48]).unwrap().bpm, 72);
    assert_eq!(heart_rate::parse(&[0x01, 0x2C, 0x01]).unwrap().bpm, 300);
}

#[test]
fn heart_rate_rr_intervals() {
    let m = heart_rate::parse(&[0x10, 0x48, 0x00, 0x04]).unwrap();
    assert_eq!(m.bpm, 72);
    assert_eq!(m.rr_intervals_s, vec![1.0]);
}

#[test]
fn heart_rate_truncated_packets_are_errors() {
    assert!(matches!(heart_rate::parse(&[0x01, 0x2C]), Err(ParseError::TooShort { .. })));
    assert!(matches!(heart_rate::parse(&[]), Err(ParseError::TooShort { .. })));
}

#[test]
fn heart_rate_round_trip() {
    assert_eq!(heart_rate::parse(&heart_rate::encode(143)).unwrap().bpm, 143);
}

#[test]
fn cycling_power_with_crank_data() {
    let m = cycling_power::parse(&[0x20, 0x00, 0xFA, 0x00, 0x0A, 0x00, 0x00, 0x04]).unwrap();
    assert_eq!(m.power_w, 250);
    assert_eq!(m.crank, Some(rev(10, 1024)));
}

#[test]
fn cycling_power_skips_balance_torque_and_wheel_data() {
    let m = cycling_power::parse(&[
        0x35, 0x00, 0xFA, 0x00, 0x64, 0x10, 0x00, 0x01, 0, 0, 0, 0x00, 0x08, 0x0A, 0x00, 0x00, 0x04,
    ])
    .unwrap();
    assert_eq!(m.power_w, 250);
    assert_eq!(m.crank, Some(rev(10, 1024)));
}

#[test]
fn cycling_power_truncated_packet_is_an_error() {
    assert!(matches!(
        cycling_power::parse(&[0x20, 0x00, 0xFA, 0x00, 0x0A]),
        Err(ParseError::TooShort { .. })
    ));
}

#[test]
fn cycling_power_round_trip() {
    let m = cycling_power::parse(&cycling_power::encode(312, rev(77, 4000))).unwrap();
    assert_eq!((m.power_w, m.crank), (312, Some(rev(77, 4000))));
}

#[test]
fn cadence_from_two_crank_events() {
    assert_eq!(cadence_rpm(rev(10, 1024), rev(12, 2048)), Some(120.0));
}

#[test]
fn cadence_survives_counter_rollover() {
    assert_eq!(cadence_rpm(rev(65535, 65000), rev(1, 488)), Some(120.0));
}

#[test]
fn cadence_is_none_without_a_new_event() {
    assert_eq!(cadence_rpm(rev(10, 1024), rev(10, 1024)), None);
}

#[test]
fn csc_wheel_and_crank() {
    let m = csc::parse(&[0x03, 0x64, 0, 0, 0, 0x00, 0x08, 0x0A, 0x00, 0x00, 0x04]).unwrap();
    let wheel = m.wheel.unwrap();
    assert_eq!((wheel.revolutions, wheel.event_time_1024), (100, 2048));
    assert_eq!(m.crank, Some(rev(10, 1024)));
}

#[test]
fn csc_crank_only() {
    let m = csc::parse(&[0x02, 0x0A, 0x00, 0x00, 0x04]).unwrap();
    assert!(m.wheel.is_none());
    assert_eq!(m.crank, Some(rev(10, 1024)));
}

#[test]
fn csc_truncated_packet_is_an_error() {
    assert!(matches!(csc::parse(&[0x03, 0x64, 0, 0]), Err(ParseError::TooShort { .. })));
}

#[test]
fn indoor_bike_data_speed_cadence_power() {
    let d = parse_indoor_bike_data(&[0x44, 0x00, 0x10, 0x0E, 0xB4, 0x00, 0xC8, 0x00]).unwrap();
    assert_eq!((d.speed_kph, d.cadence_rpm, d.power_w), (Some(36.0), Some(90.0), Some(200)));
}

#[test]
fn indoor_bike_data_more_data_bit_means_no_speed() {
    let d = parse_indoor_bike_data(&[0x45, 0x00, 0xB4, 0x00, 0xC8, 0x00]).unwrap();
    assert_eq!((d.speed_kph, d.cadence_rpm, d.power_w), (None, Some(90.0), Some(200)));
}

#[test]
fn indoor_bike_data_optional_fields_in_spec_order() {
    let d = parse_indoor_bike_data(&[
        0x72, 0x02, 0x10, 0x0E, 0x00, 0x0D, 0xE8, 0x03, 0x00, 0x05, 0x00, 0xC8, 0x00, 0x8C,
    ])
    .unwrap();
    assert_eq!(d.speed_kph, Some(36.0));
    assert_eq!(
        (d.distance_m, d.resistance_level, d.power_w, d.heart_rate_bpm),
        (Some(1000), Some(5), Some(200), Some(140))
    );
}

#[test]
fn indoor_bike_data_truncated_packet_is_an_error() {
    assert!(matches!(
        parse_indoor_bike_data(&[0x44, 0x00, 0x10]),
        Err(ParseError::TooShort { .. })
    ));
    assert!(matches!(parse_indoor_bike_data(&[0x44]), Err(ParseError::TooShort { .. })));
}

#[test]
fn indoor_bike_data_round_trip() {
    let d = parse_indoor_bike_data(&encode_indoor_bike_data(31.5, 88.0, 215)).unwrap();
    assert_eq!((d.speed_kph, d.cadence_rpm, d.power_w), (Some(31.5), Some(88.0), Some(215)));
}

#[test]
fn features_report_erg_and_simulation_support() {
    let f = Features::parse(&[0x02, 0x40, 0, 0, 0x08, 0x20, 0, 0]).unwrap();
    assert_eq!((f.machine, f.target), (0x4002, 0x2008));
    assert!(f.supports_power_target() && f.supports_simulation());
    let f = Features::parse(&[0x02, 0x40, 0, 0, 0, 0, 0, 0]).unwrap();
    assert!(!f.supports_power_target() && !f.supports_simulation());
    assert!(matches!(Features::parse(&[0x02, 0x40, 0, 0]), Err(ParseError::TooShort { .. })));
}

#[test]
fn features_round_trip() {
    let f = Features { machine: 0x4002, target: 0x2008 };
    assert_eq!(Features::parse(&f.encode()).unwrap(), f);
}

#[test]
fn control_commands_encode_to_spec_bytes() {
    assert_eq!(ControlCommand::RequestControl.encode(), [0x00]);
    assert_eq!(ControlCommand::Reset.encode(), [0x01]);
    assert_eq!(ControlCommand::SetTargetPower { watts: 200 }.encode(), [0x05, 0xC8, 0x00]);
    let sim = |grade_pct| ControlCommand::SetSimulation {
        wind_mps: 0.0,
        grade_pct,
        crr: 0.004,
        cw: cw_from_cda(0.32),
    };
    assert_eq!(sim(4.5).encode(), [0x11, 0x00, 0x00, 0xC2, 0x01, 0x28, 0x14]);
    assert_eq!(sim(-3.0).encode()[3..5], [0xD4, 0xFE]);
}

#[test]
fn control_commands_parse_back() {
    assert_eq!(
        ControlCommand::parse(&[0x05, 0xC8, 0x00]).unwrap(),
        ControlCommand::SetTargetPower { watts: 200 }
    );
    assert_eq!(ControlCommand::parse(&[0x00]).unwrap(), ControlCommand::RequestControl);
    match ControlCommand::parse(&[0x11, 0x00, 0x00, 0xC2, 0x01, 0x28, 0x14]).unwrap() {
        ControlCommand::SetSimulation { wind_mps, grade_pct, crr, cw } => {
            assert_eq!(wind_mps, 0.0);
            assert!((grade_pct - 4.5).abs() < 1e-4);
            assert!((crr - 0.004).abs() < 1e-6);
            assert!((cw - 0.20).abs() < 1e-4);
        }
        other => panic!("unexpected {other:?}"),
    }
    assert!(matches!(ControlCommand::parse(&[0x05, 0xC8]), Err(ParseError::TooShort { .. })));
    assert!(matches!(ControlCommand::parse(&[0x42]), Err(ParseError::Invalid(_))));
}

#[test]
fn control_command_opcodes() {
    assert_eq!(ControlCommand::RequestControl.opcode(), 0x00);
    assert_eq!(ControlCommand::SetTargetPower { watts: 1 }.opcode(), 0x05);
}

#[test]
fn control_response_parse_and_encode() {
    let r = ControlResponse::parse(&[0x80, 0x11, 0x05]).unwrap();
    assert_eq!((r.request_opcode, r.result), (0x11, ResultCode::ControlNotPermitted));
    let r = ControlResponse::parse(&[0x80, 0x05, 0x01]).unwrap();
    assert_eq!((r.request_opcode, r.result), (0x05, ResultCode::Success));
    assert_eq!(r.encode(), [0x80, 0x05, 0x01]);
    assert!(matches!(ControlResponse::parse(&[0x05, 0x05, 0x01]), Err(ParseError::Invalid(_))));
    assert!(matches!(ControlResponse::parse(&[0x80, 0x05]), Err(ParseError::TooShort { .. })));
}

#[test]
fn machine_status_events() {
    assert_eq!(
        MachineStatus::parse(&[0x08, 0xC8, 0x00]).unwrap(),
        MachineStatus::TargetPowerChanged { watts: 200 }
    );
    assert_eq!(MachineStatus::parse(&[0xFF]).unwrap(), MachineStatus::ControlPermissionLost);
    assert_eq!(MachineStatus::parse(&[0x01]).unwrap(), MachineStatus::Reset);
    assert_eq!(MachineStatus::parse(&[0x12, 0, 0, 0, 0, 0, 0]).unwrap(), MachineStatus::SimulationParamsChanged);
    assert_eq!(MachineStatus::parse(&[0x04]).unwrap(), MachineStatus::Other(0x04));
    assert!(matches!(MachineStatus::parse(&[]), Err(ParseError::TooShort { .. })));
}

#[test]
fn power_range_parse_and_encode() {
    let p = PowerRange::parse(&[0x00, 0x00, 0xDC, 0x05, 0x01, 0x00]).unwrap();
    assert_eq!((p.min_w, p.max_w, p.step_w), (0, 1500, 1));
    assert_eq!(p.encode(), [0x00, 0x00, 0xDC, 0x05, 0x01, 0x00]);
}
