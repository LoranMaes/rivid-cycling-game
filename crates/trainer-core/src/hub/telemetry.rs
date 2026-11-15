//! Latest values per device, and which device supplies which metric.

use std::time::Duration;

use tokio::time::Instant;

use crate::gatt::{self, RevData, WheelRevData, csc, cycling_power, ftms, heart_rate, uuids};
use crate::transport::Notification;
use crate::wire::{Metric, ServiceKind};

/// A value older than this counts as absent, so a silent sensor reads empty instead of frozen.
pub(super) const STALE_AFTER: Duration = Duration::from_secs(3);

/// Wheel circumference assumed for speed sensors, in metres (700x25c).
const WHEEL_CIRCUMFERENCE_M: f64 = 2.105;

#[derive(Clone, Copy)]
struct Sample {
    value: f64,
    at: Instant,
}

#[derive(Default)]
pub(super) struct DeviceData {
    power: Option<Sample>,
    cadence: Option<Sample>,
    heart_rate: Option<Sample>,
    speed: Option<Sample>,
    last_crank: Option<RevData>,
    last_wheel: Option<WheelRevData>,
}

impl DeviceData {
    /// Folds one notification into the latest values. Malformed packets are logged and dropped.
    pub(super) fn apply(&mut self, notification: &Notification, now: Instant) {
        let sample = |value: f64| Some(Sample { value, at: now });
        let characteristic = notification.characteristic;
        let result = if characteristic == uuids::INDOOR_BIKE_DATA {
            ftms::parse_indoor_bike_data(&notification.value).map(|data| {
                if let Some(speed) = data.speed_kph {
                    self.speed = sample(f64::from(speed));
                }
                if let Some(cadence) = data.cadence_rpm {
                    self.cadence = sample(f64::from(cadence));
                }
                if let Some(power) = data.power_w {
                    self.power = sample(f64::from(power));
                }
                if let Some(bpm) = data.heart_rate_bpm {
                    self.heart_rate = sample(f64::from(bpm));
                }
            })
        } else if characteristic == uuids::CYCLING_POWER_MEASUREMENT {
            cycling_power::parse(&notification.value).map(|measurement| {
                self.power = sample(f64::from(measurement.power_w));
                if let Some(crank) = measurement.crank {
                    self.update_cadence(crank, now);
                }
            })
        } else if characteristic == uuids::HEART_RATE_MEASUREMENT {
            heart_rate::parse(&notification.value)
                .map(|measurement| self.heart_rate = sample(f64::from(measurement.bpm)))
        } else if characteristic == uuids::CSC_MEASUREMENT {
            csc::parse(&notification.value).map(|measurement| {
                if let Some(crank) = measurement.crank {
                    self.update_cadence(crank, now);
                }
                if let Some(wheel) = measurement.wheel {
                    self.update_wheel_speed(wheel, now);
                }
            })
        } else {
            Ok(())
        };
        if let Err(error) = result {
            tracing::warn!(%characteristic, %error, "dropping malformed packet");
        }
    }

    fn update_cadence(&mut self, crank: RevData, now: Instant) {
        if let Some(previous) = self.last_crank.replace(crank)
            && let Some(rpm) = gatt::cadence_rpm(previous, crank)
        {
            self.cadence = Some(Sample { value: f64::from(rpm), at: now });
        }
    }

    fn update_wheel_speed(&mut self, wheel: WheelRevData, now: Instant) {
        if let Some(previous) = self.last_wheel.replace(wheel) {
            let ticks = wheel.event_time_1024.wrapping_sub(previous.event_time_1024);
            if ticks > 0 {
                let revolutions = f64::from(wheel.revolutions.wrapping_sub(previous.revolutions));
                let mps = revolutions * WHEEL_CIRCUMFERENCE_M * 1024.0 / f64::from(ticks);
                self.speed = Some(Sample { value: mps * 3.6, at: now });
            }
        }
    }

    /// The value for a metric if it arrived recently enough, rounded to one decimal.
    pub(super) fn fresh(&self, metric: Metric, now: Instant) -> Option<f64> {
        let sample = match metric {
            Metric::Power => self.power,
            Metric::Cadence => self.cadence,
            Metric::HeartRate => self.heart_rate,
            Metric::Speed => self.speed,
            Metric::Control => None,
        }?;
        (now.duration_since(sample.at) <= STALE_AFTER).then(|| (sample.value * 10.0).round() / 10.0)
    }
}

/// Services that can supply a metric, best first.
pub(super) fn priority(metric: Metric) -> &'static [ServiceKind] {
    match metric {
        Metric::Power => &[ServiceKind::CyclingPower, ServiceKind::Ftms],
        Metric::Cadence => &[ServiceKind::Csc, ServiceKind::CyclingPower, ServiceKind::Ftms],
        Metric::HeartRate => &[ServiceKind::HeartRate, ServiceKind::Ftms],
        Metric::Speed => &[ServiceKind::Ftms, ServiceKind::Csc],
        Metric::Control => &[ServiceKind::Ftms],
    }
}

pub(super) const ALL_METRICS: [Metric; 5] =
    [Metric::Power, Metric::Cadence, Metric::HeartRate, Metric::Speed, Metric::Control];
