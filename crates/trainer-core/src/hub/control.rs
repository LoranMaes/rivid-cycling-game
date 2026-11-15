//! Trainer control: what the trainer should do, and the exchange that tells it.

use std::time::Duration;

use tokio::sync::broadcast::{self, error::RecvError};

use super::{HubError, Reply};
use crate::gatt::ftms::{ControlCommand, ControlResponse, Features, PowerRange, ResultCode, cw_from_cda};
use crate::gatt::uuids;
use crate::transport::{DeviceLink, Notification, TransportError};
use crate::wire::SimulationParams;

/// How long the trainer gets to answer a Control Point write.
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Target {
    Erg { watts: i16 },
    Simulation(SimulationParams),
}

impl Target {
    /// Checks the target against what the trainer reports and clamps ERG power to its range.
    /// Unknown features are given the benefit of the doubt; the trainer then answers for itself.
    pub(super) fn validated(self, features: Option<Features>, range: Option<PowerRange>) -> Result<Self, HubError> {
        match self {
            Self::Erg { watts } => {
                if features.is_some_and(|f| !f.supports_power_target()) {
                    return Err(HubError::Unsupported);
                }
                let watts = range.map_or(watts, |range| watts.clamp(range.min_w, range.max_w));
                Ok(Self::Erg { watts })
            }
            Self::Simulation(_) if features.is_some_and(|f| !f.supports_simulation()) => Err(HubError::Unsupported),
            Self::Simulation(_) => Ok(self),
        }
    }

    fn command(self) -> ControlCommand {
        match self {
            Self::Erg { watts } => ControlCommand::SetTargetPower { watts },
            Self::Simulation(params) => ControlCommand::SetSimulation {
                wind_mps: params.wind_mps as f32,
                grade_pct: params.grade_pct as f32,
                crr: params.crr as f32,
                cw: cw_from_cda(params.cda as f32),
            },
        }
    }
}

/// The hub's view of trainer control.
#[derive(Default)]
pub(super) struct ControlTracker {
    /// The trainer the fields below refer to.
    pub(super) device: Option<String>,
    /// The latest target asked for. Resent after a reconnect.
    pub(super) desired: Option<Target>,
    /// The target the trainer last confirmed.
    pub(super) applied: Option<Target>,
    pub(super) granted: bool,
    /// True while a Control Point exchange is in flight. Only one may run at a time.
    pub(super) busy: bool,
    /// The newest target that arrived while busy, with the requests waiting on it.
    pub(super) pending: Option<(Target, Vec<Reply>)>,
}

impl ControlTracker {
    /// Forgets the trainer. An exchange still in flight keeps `busy` until it reports back.
    pub(super) fn reset(&mut self) {
        if let Some((_, waiters)) = self.pending.take() {
            for waiter in waiters {
                let _ = waiter.send(Err(HubError::NotConnected));
            }
        }
        *self = Self { busy: self.busy, ..Self::default() };
    }
}

/// Sends one target to the trainer, requesting control first when needed.
/// A "control not permitted" answer gets one fresh control request and one retry.
pub(super) async fn apply(link: &dyn DeviceLink, mut request_control: bool, target: Target) -> Result<(), HubError> {
    let mut responses = link.notifications();
    for attempt in 0..2 {
        if request_control
            && exchange(link, &mut responses, ControlCommand::RequestControl).await? != ResultCode::Success
        {
            return Err(HubError::ControlDenied);
        }
        match exchange(link, &mut responses, target.command()).await? {
            ResultCode::Success => return Ok(()),
            ResultCode::ControlNotPermitted if attempt == 0 => request_control = true,
            ResultCode::ControlNotPermitted => return Err(HubError::ControlDenied),
            ResultCode::OpCodeNotSupported => return Err(HubError::Unsupported),
            ResultCode::InvalidParameter | ResultCode::OperationFailed => {
                return Err(HubError::Internal("the trainer rejected the command".into()));
            }
        }
    }
    Err(HubError::ControlDenied)
}

/// Writes a command and waits for the trainer's answer to it.
async fn exchange(
    link: &dyn DeviceLink,
    responses: &mut broadcast::Receiver<Notification>,
    command: ControlCommand,
) -> Result<ResultCode, HubError> {
    link.write(uuids::FTMS_CONTROL_POINT, &command.encode()).await.map_err(|error| match error {
        TransportError::Failed(_) => HubError::NotConnected,
        other => other.into(),
    })?;
    let answer = async {
        loop {
            match responses.recv().await {
                Ok(n) if n.characteristic == uuids::FTMS_CONTROL_POINT => {
                    if let Ok(response) = ControlResponse::parse(&n.value)
                        && response.request_opcode == command.opcode()
                    {
                        return Ok(response.result);
                    }
                }
                Ok(_) | Err(RecvError::Lagged(_)) => {}
                Err(RecvError::Closed) => return Err(HubError::NotConnected),
            }
        }
    };
    tokio::time::timeout(RESPONSE_TIMEOUT, answer).await.map_err(|_| HubError::Timeout)?
}
