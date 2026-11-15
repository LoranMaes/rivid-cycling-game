//! The WebSocket server: one task per client, all sharing the hub.

use std::io;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::Value;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request as HttpRequest, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use trainer_core::hub::{Hub, HubEvent, Request};
use trainer_core::wire::{ClientMessage, Envelope, ErrorCode, PROTOCOL_VERSION, ServerMessage, SimulationParams};

use crate::config_file;

const DEFAULT_SCAN_MS: u32 = 8_000;
const SCAN_MS_RANGE: std::ops::RangeInclusive<u32> = 1_000..=30_000;
const MAX_ERG_WATTS: u16 = 2_000;

/// Accepts clients until the listener fails. Web pages may connect from this machine only.
pub async fn serve(listener: TcpListener, hub: Hub) -> io::Result<()> {
    serve_with_origins(listener, hub, Origins::default()).await
}

/// Like [`serve`], with a say over which web origins may connect.
pub async fn serve_with_origins(listener: TcpListener, hub: Hub, origins: Origins) -> io::Result<()> {
    let origins = Arc::new(origins);
    loop {
        let (stream, peer) = listener.accept().await?;
        let (hub, origins) = (hub.clone(), origins.clone());
        tokio::spawn(async move {
            tracing::debug!(%peer, "client connected");
            serve_client(stream, hub, &origins).await;
            tracing::debug!(%peer, "client gone");
        });
    }
}

/// Saves the hub's config to `path` every time it changes.
pub fn spawn_config_saver(hub: &Hub, path: PathBuf) {
    let mut events = hub.subscribe();
    tokio::spawn(async move {
        loop {
            match events.recv().await {
                Ok(HubEvent::ConfigChanged(config)) => {
                    if let Err(error) = config_file::save(&path, &config) {
                        tracing::warn!(path = %path.display(), %error, "cannot save the config file");
                    }
                }
                Ok(_) | Err(RecvError::Lagged(_)) => {}
                Err(RecvError::Closed) => return,
            }
        }
    });
}

/// Which web origins may open a connection.
///
/// A web page on another site must not be able to drive the trainer through the visitor's browser.
/// Programs that send no Origin header (native clients, tests) are always allowed: a program on this
/// machine can already do whatever the bridge can.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Origins {
    /// Any `http` page served from this machine (`localhost` or `127.0.0.1`, any port). The default.
    #[default]
    LocalHttp,
    /// These origins and no others, not even local pages. For an app that serves the game itself.
    Only(Vec<String>),
}

impl Origins {
    /// Exactly the origins listed, each checked with [`parse_origin`].
    pub fn only<I, S>(origins: I) -> Result<Self, String>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        origins.into_iter().map(|origin| parse_origin(origin.as_ref())).collect::<Result<_, _>>().map(Self::Only)
    }

    /// Whether a page with this Origin header may connect.
    pub fn allows(&self, origin: &str) -> bool {
        match self {
            Self::LocalHttp => local_http_origin(origin),
            // Browsers send the scheme and host in lower case; anything else is not ours.
            Self::Only(allowed) => allowed.iter().any(|entry| entry == origin),
        }
    }
}

/// Checks and normalises an origin given on the command line: `scheme://host` or `scheme://host:port`,
/// as a browser sends it in the Origin header. Wildcards, `null`, paths and credentials are refused,
/// so that a typing mistake cannot quietly open the bridge to more than was meant.
pub fn parse_origin(text: &str) -> Result<String, String> {
    let refuse = |why: &str| Err(format!("\"{text}\" is not an origin ({why}); give it as scheme://host or scheme://host:port"));
    let Some((scheme, rest)) = text.split_once("://") else { return refuse("it has no scheme") };
    let scheme_ok = scheme.starts_with(|first: char| first.is_ascii_alphabetic())
        && scheme.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'));
    if !scheme_ok {
        return refuse("the scheme is not valid");
    }
    let (host, port) = match rest.rsplit_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (rest, None),
    };
    let host_ok = !host.is_empty() && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.'));
    if !host_ok {
        return refuse("the host is not valid");
    }
    if port.is_some_and(|port| port.is_empty() || port.parse::<u16>().is_err()) {
        return refuse("the port is not a number");
    }
    Ok(text.to_ascii_lowercase())
}

fn local_http_origin(origin: &str) -> bool {
    let Some(host) = origin.strip_prefix("http://") else { return false };
    let host = host.split_once(':').map_or(host, |(name, port)| if port.parse::<u16>().is_ok() { name } else { host });
    matches!(host, "localhost" | "127.0.0.1")
}

// The large error type is dictated by tungstenite's handshake callback.
#[allow(clippy::result_large_err)]
fn check_origin(origins: &Origins, request: &HttpRequest, response: Response) -> Result<Response, ErrorResponse> {
    let origin = request.headers().get("origin");
    let allowed = match origin {
        None => true,
        Some(origin) => origin.to_str().is_ok_and(|origin| origins.allows(origin)),
    };
    tracing::debug!(?origin, allowed, "a client asked to connect");
    if allowed {
        return Ok(response);
    }
    let mut refusal = ErrorResponse::new(Some("this origin may not use the trainer bridge".into()));
    *refusal.status_mut() = StatusCode::FORBIDDEN;
    Err(refusal)
}

async fn serve_client(stream: TcpStream, hub: Hub, origins: &Origins) {
    // As for `check_origin`: the callback's large error type is tungstenite's.
    #[allow(clippy::result_large_err)]
    let check = |request: &HttpRequest, response: Response| check_origin(origins, request, response);
    let Ok(socket) = tokio_tungstenite::accept_hdr_async(stream, check).await else { return };
    let (mut sink, mut source) = socket.split();
    let mut events = hub.subscribe();
    // Replies come from request tasks, so a slow command never holds up telemetry.
    let (reply_tx, mut reply_rx) = mpsc::channel::<ServerMessage>(64);
    let mut greeted = false;

    loop {
        let outgoing = tokio::select! {
            frame = source.next() => match frame {
                Some(Ok(Message::Text(text))) => match handle_text(text.as_str(), &hub, &mut greeted, &reply_tx) {
                    Step::Continue => continue,
                    Step::Send(message) => message,
                    Step::SendAndClose(message) => {
                        let _ = send(&mut sink, &message).await;
                        break;
                    }
                },
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                Some(Ok(_)) => continue,
            },
            Some(reply) = reply_rx.recv() => reply,
            event = events.recv(), if greeted => match event {
                Ok(event) => match to_wire(event) {
                    Some(message) => message,
                    None => continue,
                },
                // This client fell behind; a fresh state brings it back in step.
                Err(RecvError::Lagged(_)) => ServerMessage::State { state: hub.state() },
                Err(RecvError::Closed) => break,
            },
        };
        if send(&mut sink, &outgoing).await.is_err() {
            break;
        }
    }
    let _ = sink.close().await;
}

async fn send<S>(sink: &mut S, message: &ServerMessage) -> Result<(), ()>
where
    S: SinkExt<Message> + Unpin,
{
    let text = serde_json::to_string(&Envelope { v: PROTOCOL_VERSION, msg: message }).map_err(|_| ())?;
    sink.send(Message::Text(text.into())).await.map_err(|_| ())
}

enum Step {
    Continue,
    Send(ServerMessage),
    SendAndClose(ServerMessage),
}

fn error(reply_to: Option<String>, code: ErrorCode, message: impl Into<String>) -> ServerMessage {
    ServerMessage::Error { reply_to, code, message: message.into() }
}

fn handle_text(text: &str, hub: &Hub, greeted: &mut bool, replies: &mpsc::Sender<ServerMessage>) -> Step {
    let Ok(value) = serde_json::from_str::<Value>(text) else {
        return Step::Send(error(None, ErrorCode::BadRequest, "the message is not valid JSON"));
    };
    let id = value.get("id").and_then(Value::as_str).map(str::to_owned);
    match value.get("v").and_then(Value::as_u64) {
        Some(version) if version == u64::from(PROTOCOL_VERSION) => {}
        Some(version) => {
            let message = format!("protocol version {version} is not supported; this bridge speaks {PROTOCOL_VERSION}");
            return Step::Send(error(id, ErrorCode::UnsupportedVersion, message));
        }
        None => return Step::Send(error(id, ErrorCode::BadRequest, "the message has no protocol version \"v\"")),
    }
    let message = match serde_json::from_value::<Envelope<ClientMessage>>(value) {
        Ok(envelope) => envelope.msg,
        Err(problem) => return Step::Send(error(id, ErrorCode::BadRequest, problem.to_string())),
    };
    let id = message.id().to_owned();

    if let ClientMessage::Hello { protocol_versions, client, .. } = &message {
        if !protocol_versions.contains(&PROTOCOL_VERSION) {
            let message = format!("this bridge only speaks protocol version {PROTOCOL_VERSION}");
            return Step::SendAndClose(error(Some(id), ErrorCode::UnsupportedVersion, message));
        }
        *greeted = true;
        tracing::debug!(?client, "client welcomed");
        return Step::Send(ServerMessage::Welcome {
            reply_to: id,
            protocol_version: PROTOCOL_VERSION,
            bridge_version: env!("CARGO_PKG_VERSION").to_owned(),
            state: hub.state(),
        });
    }
    if !*greeted {
        return Step::Send(error(Some(id), ErrorCode::BadRequest, "send hello first"));
    }

    let request = match to_request(message) {
        Ok(Some(request)) => request,
        Ok(None) => {
            // getState: the state itself, then the ack that closes the request.
            let (hub, replies) = (hub.clone(), replies.clone());
            tokio::spawn(async move {
                let _ = replies.send(ServerMessage::State { state: hub.state() }).await;
                let _ = replies.send(ServerMessage::Ack { reply_to: id }).await;
            });
            return Step::Continue;
        }
        Err(problem) => return Step::Send(error(Some(id), ErrorCode::BadRequest, problem)),
    };
    // Hand the request over here, in arrival order; only the wait for its outcome runs elsewhere.
    // Otherwise two commands read together could reach the hub the wrong way round.
    let outcome = hub.enqueue(request);
    let replies = replies.clone();
    tokio::spawn(async move {
        let result = match outcome {
            Ok(answer) => Hub::answer(answer).await,
            Err(problem) => Err(problem),
        };
        let reply = match result {
            Ok(()) => ServerMessage::Ack { reply_to: id },
            Err(problem) => error(Some(id), problem.code(), problem.to_string()),
        };
        let _ = replies.send(reply).await;
    });
    Step::Continue
}

/// Turns a command into a hub request, checking the ranges the schema promises.
/// `Ok(None)` is `getState`, which the server answers itself.
fn to_request(message: ClientMessage) -> Result<Option<Request>, String> {
    let non_negative = |name: &str, value: f64| {
        if value >= 0.0 { Ok(value) } else { Err(format!("{name} must not be negative")) }
    };
    Ok(Some(match message {
        ClientMessage::Hello { .. } | ClientMessage::GetState { .. } => return Ok(None),
        ClientMessage::ScanDevices { duration_ms, .. } => {
            let duration_ms = duration_ms.unwrap_or(DEFAULT_SCAN_MS);
            if !SCAN_MS_RANGE.contains(&duration_ms) {
                return Err(format!(
                    "durationMs must be between {} and {}",
                    SCAN_MS_RANGE.start(),
                    SCAN_MS_RANGE.end()
                ));
            }
            Request::Scan { duration: Duration::from_millis(u64::from(duration_ms)) }
        }
        ClientMessage::ConnectDevice { device_id, .. } => Request::Connect { device_id },
        ClientMessage::DisconnectDevice { device_id, .. } => Request::Disconnect { device_id },
        ClientMessage::SetSource { metric, device_id, .. } => Request::SetSource { metric, device_id },
        ClientMessage::SetErgTarget { watts, .. } => {
            if watts > MAX_ERG_WATTS {
                return Err(format!("watts must be at most {MAX_ERG_WATTS}"));
            }
            Request::SetErgTarget { watts }
        }
        ClientMessage::SetSimulation { grade_pct, wind_mps, crr, cda, .. } => {
            Request::SetSimulation(SimulationParams {
                grade_pct,
                wind_mps,
                crr: non_negative("crr", crr)?,
                cda: non_negative("cda", cda)?,
            })
        }
        ClientMessage::SetSimulatorMode { enabled, .. } => Request::SetSimulatorMode { enabled },
        ClientMessage::SetSimulatorInput { power_w, cadence_rpm, .. } => Request::SetSimulatorInput {
            power_w: power_w.map(|watts| non_negative("powerW", watts)).transpose()?.map(|watts| watts as f32),
            cadence_rpm: cadence_rpm.map(|rpm| non_negative("cadenceRpm", rpm)).transpose()?.map(|rpm| rpm as f32),
        },
    }))
}

/// The wire form of a hub event. Config changes stay inside the bridge.
fn to_wire(event: HubEvent) -> Option<ServerMessage> {
    Some(match event {
        HubEvent::Telemetry(telemetry) => ServerMessage::Telemetry(telemetry),
        HubEvent::State(state) => ServerMessage::State { state },
        HubEvent::DeviceConnected(device) => ServerMessage::DeviceConnected { device },
        HubEvent::DeviceLost { device_id, reconnecting } => ServerMessage::DeviceLost { device_id, reconnecting },
        HubEvent::ControlGranted { device_id } => ServerMessage::ControlGranted { device_id },
        HubEvent::Error { code, message } => ServerMessage::Error { reply_to: None, code, message },
        HubEvent::ConfigChanged(_) => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::{Origins, parse_origin};

    const FOREIGN: [&str; 7] = [
        "http://evil.example",
        "https://localhost",
        "http://localhost.evil.example",
        "http://localhost:5173.evil.example",
        "http://evil.example:80/http://localhost",
        "null",
        "",
    ];

    #[test]
    fn only_local_http_origins_are_allowed_by_default() {
        let origins = Origins::default();
        for origin in ["http://localhost", "http://localhost:5173", "http://127.0.0.1", "http://127.0.0.1:8080"] {
            assert!(origins.allows(origin), "{origin}");
        }
        for origin in FOREIGN.into_iter().chain(["rivid://app"]) {
            assert!(!origins.allows(origin), "{origin}");
        }
    }

    #[test]
    fn a_list_of_origins_replaces_the_default() {
        let origins = Origins::only(["rivid://app", "http://localhost:5173"]).unwrap();
        assert!(origins.allows("rivid://app"));
        assert!(origins.allows("http://localhost:5173"));
        for origin in FOREIGN.into_iter().chain([
            // Local pages are no longer let in just for being local.
            "http://localhost",
            "http://localhost:5174",
            "http://127.0.0.1:5173",
            // Near misses of the listed origin.
            "rivid://app.evil.example",
            "rivid://app:80",
            "rivid://ap",
            "rivids://app",
            "rivid://app/",
        ]) {
            assert!(!origins.allows(origin), "{origin}");
        }
    }

    #[test]
    fn an_empty_list_lets_no_page_in() {
        let origins = Origins::Only(Vec::new());
        for origin in ["http://localhost", "rivid://app", "null", ""] {
            assert!(!origins.allows(origin), "{origin}");
        }
    }

    #[test]
    fn origins_are_checked_when_given() {
        for (given, kept) in [
            ("rivid://app", "rivid://app"),
            ("RIVID://App", "rivid://app"),
            ("http://localhost:5173", "http://localhost:5173"),
            ("https://ride.example.com", "https://ride.example.com"),
        ] {
            assert_eq!(parse_origin(given).as_deref(), Ok(kept), "{given}");
        }
        for bad in [
            "",
            "*",
            "null",
            "rivid",
            "://rivid",
            "app://",
            "app://*",
            "rivid://app/",
            "rivid://app/index.html",
            "http://user@localhost",
            "http://localhost:port",
            "http://localhost:",
            "http://localhost:99999",
            "http://local host",
            "1rivid://app",
        ] {
            assert!(parse_origin(bad).is_err(), "{bad:?} should be refused");
        }
        assert!(Origins::only(["rivid://app", "*"]).is_err());
    }
}
