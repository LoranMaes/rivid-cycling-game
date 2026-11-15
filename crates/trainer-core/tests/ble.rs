//! The parts of the Bluetooth transport that can be checked without a radio.
#![cfg(feature = "ble")]

use trainer_core::ble::service_kinds;
use trainer_core::gatt::uuids::{self, uuid16};
use trainer_core::wire::ServiceKind;

#[test]
fn known_services_are_recognised_and_others_ignored() {
    let device_information = uuid16(0x180A);
    assert_eq!(
        service_kinds(&[uuids::FTMS_SERVICE, uuids::HEART_RATE_SERVICE, device_information]),
        vec![ServiceKind::Ftms, ServiceKind::HeartRate]
    );
    assert_eq!(service_kinds(&[device_information]), vec![]);
    assert_eq!(service_kinds(&[]), vec![]);
}

#[test]
fn services_come_out_in_a_fixed_order_without_duplicates() {
    assert_eq!(
        service_kinds(&[
            uuids::CSC_SERVICE,
            uuids::CYCLING_POWER_SERVICE,
            uuids::FTMS_SERVICE,
            uuids::CYCLING_POWER_SERVICE,
        ]),
        vec![ServiceKind::Ftms, ServiceKind::CyclingPower, ServiceKind::Csc]
    );
}
