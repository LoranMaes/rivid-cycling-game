//! The simulator's physics and trainer model, without any transport or timers.

use trainer_core::gatt::ftms::{ControlCommand, Features, cw_from_cda};
use trainer_core::sim::physics::step_speed;
use trainer_core::sim::trainer::SimTrainer;
use trainer_core::sim::{SimMode, default_features};

const DT: f32 = 0.05;

fn run(trainer: &mut SimTrainer, seconds: f32) {
    for _ in 0..(seconds / DT) as usize {
        trainer.step(DT);
    }
}

fn simulation(grade_pct: f32) -> Vec<u8> {
    ControlCommand::SetSimulation { wind_mps: 0.0, grade_pct, crr: 0.004, cw: cw_from_cda(0.32) }.encode()
}

fn controlled_trainer() -> SimTrainer {
    let mut trainer = SimTrainer::new(default_features());
    assert_eq!(trainer.write_control(&ControlCommand::RequestControl.encode()), [0x80, 0x00, 0x01]);
    trainer
}

#[test]
fn flat_road_settles_near_33_9_kph_at_195_w() {
    let mut v = 0.0;
    for _ in 0..6000 {
        v = step_speed(v, 195.0, 0.0, 0.0, 0.004, 0.196, 83.0, 0.02);
    }
    assert!((v * 3.6 - 33.9).abs() < 0.3, "got {} km/h", v * 3.6);
}

#[test]
fn zero_power_on_a_climb_stops_and_never_goes_negative() {
    let mut v = 5.0;
    for _ in 0..6000 {
        v = step_speed(v, 0.0, 5.0, 0.0, 0.004, 0.196, 83.0, 0.02);
        assert!(v >= 0.0);
    }
    assert_eq!(v, 0.0);
}

#[test]
fn a_stationary_bike_rolls_away_downhill() {
    let mut v = 0.0;
    for _ in 0..200 {
        v = step_speed(v, 0.0, -5.0, 0.0, 0.004, 0.196, 83.0, 0.02);
    }
    assert!(v > 0.5, "got {v}");
}

#[test]
fn steeper_grade_at_same_power_lowers_speed_and_cadence() {
    let mut trainer = controlled_trainer();
    trainer.set_input(Some(200.0), None);
    assert_eq!(trainer.write_control(&simulation(0.0)), [0x80, 0x11, 0x01]);
    run(&mut trainer, 120.0);
    let (flat_speed, flat_cadence) = (trainer.speed_kph(), trainer.cadence_rpm());
    assert!((33.0..36.0).contains(&flat_speed), "flat speed {flat_speed}");

    trainer.write_control(&simulation(7.0));
    run(&mut trainer, 120.0);
    assert!(trainer.speed_kph() < flat_speed * 0.5);
    assert!(trainer.cadence_rpm() < flat_cadence);
    assert!(trainer.cadence_rpm() < 50.0, "cadence {}", trainer.cadence_rpm());
}

#[test]
fn erg_mode_reaches_target_power() {
    let mut trainer = controlled_trainer();
    assert_eq!(
        trainer.write_control(&ControlCommand::SetTargetPower { watts: 250 }.encode()),
        [0x80, 0x05, 0x01]
    );
    assert_eq!(trainer.mode(), SimMode::Erg { watts: 250 });
    run(&mut trainer, 10.0);
    assert!((245.0..=255.0).contains(&trainer.power_w()), "power {}", trainer.power_w());
    assert_eq!(trainer.cadence_rpm(), 90.0);
}

#[test]
fn commands_before_request_control_are_refused() {
    let mut trainer = SimTrainer::new(default_features());
    assert_eq!(
        trainer.write_control(&ControlCommand::SetTargetPower { watts: 200 }.encode()),
        [0x80, 0x05, 0x05]
    );
    assert_eq!(trainer.mode(), SimMode::None);
}

#[test]
fn unknown_opcode_is_not_supported() {
    let mut trainer = controlled_trainer();
    assert_eq!(trainer.write_control(&[0x02, 0x10, 0x00]), [0x80, 0x02, 0x02]);
}

#[test]
fn simulation_without_the_feature_bit_is_not_supported() {
    let mut trainer = SimTrainer::new(Features { machine: 0x4002, target: 0x0008 });
    trainer.write_control(&ControlCommand::RequestControl.encode());
    assert_eq!(trainer.write_control(&simulation(3.0)), [0x80, 0x11, 0x02]);
}

#[test]
fn reset_clears_mode_and_control() {
    let mut trainer = controlled_trainer();
    trainer.write_control(&simulation(3.0));
    assert_eq!(trainer.write_control(&ControlCommand::Reset.encode()), [0x80, 0x01, 0x01]);
    assert_eq!(trainer.mode(), SimMode::None);
    assert!(!trainer.control_granted());
}

#[test]
fn default_input_is_150_w_at_90_rpm() {
    let mut trainer = SimTrainer::new(default_features());
    run(&mut trainer, 1.0);
    assert_eq!(trainer.power_w(), 150.0);
    assert_eq!(trainer.cadence_rpm(), 90.0);
}
