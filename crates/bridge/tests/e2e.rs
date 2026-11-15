//! Drives the bridge over a real WebSocket, with the simulator behind it.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use bridge::{Origins, config_file, serve, serve_with_origins, spawn_config_saver};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::{Error as WsError, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};
use trainer_core::config::{HubConfig, RememberedDevice};
use trainer_core::hub::{Hub, Transports};
use trainer_core::sim::SimTransport;
use trainer_core::wire::{ServiceKind, Sources};

struct Bridge {
    url: String,
    hub: Hub,
    sim: Arc<SimTransport>,
}

async fn start() -> Bridge {
    let sim = SimTransport::new();
    let config = HubConfig { simulator_mode: true, ..HubConfig::default() };
    let hub = Hub::spawn(config, Transports { ble: None, sim: sim.clone() });
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    tokio::spawn(serve(listener, hub.clone()));
    Bridge { url, hub, sim }
}

struct Client {
    ws: WebSocketStream<MaybeTlsStream<TcpStream>>,
}

impl Client {
    async fn connect(url: &str) -> Self {
        Self { ws: connect_async(url).await.unwrap().0 }
    }

    /// Connects and completes the handshake.
    async fn ready(url: &str) -> Self {
        let mut client = Self::connect(url).await;
        client.send(json!({"v": 1, "type": "hello", "id": "h", "client": "test", "protocolVersions": [1]})).await;
        assert_eq!(client.recv().await["type"], "welcome");
        client
    }

    async fn send(&mut self, value: Value) {
        self.send_text(&value.to_string()).await;
    }

    async fn send_text(&mut self, text: &str) {
        self.ws.send(Message::Text(text.to_owned().into())).await.unwrap();
    }

    /// The next JSON message, or `None` once the server closed the connection.
    async fn next(&mut self) -> Option<Value> {
        loop {
            let frame = tokio::time::timeout(Duration::from_secs(5), self.ws.next())
                .await
                .expect("timed out waiting for the bridge");
            match frame {
                Some(Ok(Message::Text(text))) => return Some(serde_json::from_str(text.as_str()).unwrap()),
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return None,
                Some(Ok(_)) => {}
            }
        }
    }

    async fn recv(&mut self) -> Value {
        self.next().await.expect("the bridge closed the connection")
    }

    /// The next message matching `wanted`, skipping everything else. Gives up after 5 s in total,
    /// so a missing message fails the test instead of hanging on the telemetry stream.
    async fn recv_matching(&mut self, what: &str, wanted: impl Fn(&Value) -> bool) -> Value {
        let search = async {
            loop {
                let message = self.recv().await;
                if wanted(&message) {
                    return message;
                }
            }
        };
        tokio::time::timeout(Duration::from_secs(5), search)
            .await
            .unwrap_or_else(|_| panic!("no {what} within 5 s"))
    }

    /// The next message of one type.
    async fn recv_type(&mut self, kind: &str) -> Value {
        self.recv_matching(kind, |message| message["type"] == kind).await
    }

    /// The reply (ack or error) to the command with this id.
    async fn reply_to(&mut self, id: &str) -> Value {
        self.recv_matching(&format!("reply to {id}"), |message| message["replyTo"] == id).await
    }
}

fn schema_validator(definition: &str) -> jsonschema::Validator {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../protocol/schema/v1/protocol.schema.json");
    let mut root: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let object = root.as_object_mut().unwrap();
    object.remove("oneOf");
    object.insert("$ref".into(), Value::String(format!("#/$defs/{definition}")));
    jsonschema::validator_for(&root).unwrap()
}

#[tokio::test]
async fn hello_gets_welcome_with_state() {
    let bridge = start().await;
    let mut client = Client::connect(&bridge.url).await;
    client.send(json!({"v": 1, "type": "hello", "id": "h1", "client": "test", "protocolVersions": [1]})).await;
    let welcome = client.recv().await;
    assert_eq!(welcome["type"], "welcome");
    assert_eq!(welcome["v"], 1);
    assert_eq!(welcome["replyTo"], "h1");
    assert_eq!(welcome["protocolVersion"], 1);
    assert_eq!(welcome["bridgeVersion"], env!("CARGO_PKG_VERSION"));
    assert_eq!(welcome["state"]["simulatorMode"], true);
}

#[tokio::test]
async fn unsupported_version_is_rejected_and_closed() {
    let bridge = start().await;
    let mut client = Client::connect(&bridge.url).await;
    client.send(json!({"v": 1, "type": "hello", "id": "h1", "client": "test", "protocolVersions": [2, 3]})).await;
    let error = client.recv().await;
    assert_eq!((error["type"].as_str(), error["code"].as_str()), (Some("error"), Some("unsupportedVersion")));
    assert_eq!(error["replyTo"], "h1");
    assert_eq!(client.next().await, None, "the bridge should close the connection");
}

#[tokio::test]
async fn command_before_hello_is_bad_request() {
    let bridge = start().await;
    let mut client = Client::connect(&bridge.url).await;
    client.send(json!({"v": 1, "type": "setErgTarget", "id": "c1", "watts": 200})).await;
    let error = client.recv().await;
    assert_eq!((error["code"].as_str(), error["replyTo"].as_str()), (Some("badRequest"), Some("c1")));
    assert_eq!(bridge.hub.state().control.erg_watts, None);
}

#[tokio::test]
async fn nothing_is_pushed_before_hello() {
    let bridge = start().await;
    let mut client = Client::connect(&bridge.url).await;
    let quiet = tokio::time::timeout(Duration::from_millis(700), client.ws.next()).await;
    assert!(quiet.is_err(), "telemetry must wait for the handshake");
}

#[tokio::test]
async fn garbage_and_unknown_type_keep_connection_open() {
    let bridge = start().await;
    let mut client = Client::ready(&bridge.url).await;
    client.send_text("this is not json").await;
    let error = client.recv_type("error").await;
    assert_eq!((error["code"].as_str(), error["replyTo"].clone()), (Some("badRequest"), Value::Null));

    client.send(json!({"v": 1, "type": "selfDestruct", "id": "x1"})).await;
    let error = client.recv_type("error").await;
    assert_eq!((error["code"].as_str(), error["replyTo"].as_str()), (Some("badRequest"), Some("x1")));

    client.send(json!({"v": 1, "type": "getState", "id": "g1"})).await;
    assert_eq!(client.recv_type("state").await["state"]["simulatorMode"], true);
    assert_eq!(client.reply_to("g1").await["type"], "ack");
}

#[tokio::test]
async fn wrong_message_version_is_rejected() {
    let bridge = start().await;
    let mut client = Client::ready(&bridge.url).await;
    client.send(json!({"v": 2, "type": "getState", "id": "g1"})).await;
    let error = client.reply_to("g1").await;
    assert_eq!(error["code"], "unsupportedVersion");
    client.send(json!({"type": "getState", "id": "g2"})).await;
    assert_eq!(client.reply_to("g2").await["code"], "badRequest");
}

#[tokio::test]
async fn out_of_range_values_are_bad_requests() {
    let bridge = start().await;
    let mut client = Client::ready(&bridge.url).await;
    client.send(json!({"v": 1, "type": "setErgTarget", "id": "e1", "watts": 2500})).await;
    assert_eq!(client.reply_to("e1").await["code"], "badRequest");
    client
        .send(json!({"v": 1, "type": "setSimulation", "id": "s1", "gradePct": 2.0, "windMps": 0.0, "crr": -1.0, "cda": 0.3}))
        .await;
    assert_eq!(client.reply_to("s1").await["code"], "badRequest");
    client.send(json!({"v": 1, "type": "scanDevices", "id": "d1", "durationMs": 10})).await;
    assert_eq!(client.reply_to("d1").await["code"], "badRequest");
    assert_eq!(bridge.sim.trainer_snapshot().control_writes, 0);
}

#[tokio::test]
async fn set_simulation_is_acked_with_reply_to() {
    let bridge = start().await;
    let mut client = Client::ready(&bridge.url).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    client
        .send(json!({"v": 1, "type": "setSimulation", "id": "s1", "gradePct": 4.5, "windMps": 0.0, "crr": 0.004, "cda": 0.32}))
        .await;
    let reply = client.reply_to("s1").await;
    assert_eq!(reply, json!({"v": 1, "type": "ack", "replyTo": "s1"}));
    assert_eq!(bridge.hub.state().control.simulation.map(|s| s.grade_pct), Some(4.5));
}

#[tokio::test]
async fn hub_errors_come_back_with_their_code() {
    let bridge = start().await;
    let mut client = Client::ready(&bridge.url).await;
    client.send(json!({"v": 1, "type": "connectDevice", "id": "c1", "deviceId": "sim:nope"})).await;
    let reply = client.reply_to("c1").await;
    assert_eq!((reply["type"].as_str(), reply["code"].as_str()), (Some("error"), Some("unknownDevice")));
    assert!(reply["message"].as_str().is_some_and(|m| !m.is_empty()));
}

#[tokio::test]
async fn telemetry_streams_to_two_clients() {
    let bridge = start().await;
    let mut first = Client::ready(&bridge.url).await;
    let mut second = Client::ready(&bridge.url).await;
    let deadline = tokio::time::Instant::now() + Duration::from_millis(1500);
    for client in [&mut first, &mut second] {
        let mut seen = 0;
        while seen < 4 {
            let message = tokio::time::timeout_at(deadline, client.recv_type("telemetry"))
                .await
                .expect("fewer than 4 telemetry messages in 1.5 s");
            assert_eq!(message["v"], 1);
            seen += 1;
        }
    }
}

#[tokio::test]
async fn simulator_input_reaches_the_simulator() {
    let bridge = start().await;
    let mut client = Client::ready(&bridge.url).await;
    client.send(json!({"v": 1, "type": "setSimulatorInput", "id": "i1", "powerW": 240})).await;
    assert_eq!(client.reply_to("i1").await["type"], "ack");
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(bridge.sim.trainer_snapshot().power_w, 240.0);
}

#[tokio::test]
async fn commands_reach_the_trainer_in_the_order_they_were_sent() {
    let bridge = start().await;
    let mut client = Client::ready(&bridge.url).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    // A burst in one go: whatever the scheduling, the last one sent must be the one that stands.
    for round in 0..5 {
        for grade in 0..40 {
            let id = format!("r{round}g{grade}");
            client
                .send(json!({"v": 1, "type": "setSimulation", "id": id, "gradePct": grade, "windMps": 0.0, "crr": 0.004, "cda": 0.32}))
                .await;
        }
        assert_eq!(client.reply_to(&format!("r{round}g39")).await["type"], "ack");
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert_eq!(bridge.hub.state().control.simulation.map(|s| s.grade_pct), Some(39.0), "round {round}");
    }
}

async fn handshake_with_origin(url: &str, origin: Option<&str>) -> Result<(), WsError> {
    let mut request = url.into_client_request().unwrap();
    if let Some(origin) = origin {
        request.headers_mut().insert("Origin", origin.parse().unwrap());
    }
    connect_async(request).await.map(|_| ())
}

#[tokio::test]
async fn foreign_origin_is_refused() {
    let bridge = start().await;
    match handshake_with_origin(&bridge.url, Some("http://evil.example")).await {
        Err(WsError::Http(response)) => assert_eq!(response.status(), 403),
        other => panic!("expected HTTP 403, got {other:?}"),
    }
    assert!(handshake_with_origin(&bridge.url, Some("http://localhost.evil.example")).await.is_err());
    handshake_with_origin(&bridge.url, Some("http://localhost:5173")).await.unwrap();
    handshake_with_origin(&bridge.url, Some("http://127.0.0.1:5173")).await.unwrap();
    handshake_with_origin(&bridge.url, Some("http://localhost")).await.unwrap();
    handshake_with_origin(&bridge.url, None).await.unwrap();
}

#[tokio::test]
async fn listed_origins_replace_the_local_ones() {
    let hub = Hub::spawn(HubConfig::default(), Transports { ble: None, sim: SimTransport::new() });
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    tokio::spawn(serve_with_origins(listener, hub, Origins::only(["rivid://app"]).unwrap()));

    handshake_with_origin(&url, Some("rivid://app")).await.unwrap();
    // A program, which sends no Origin, is still let in.
    handshake_with_origin(&url, None).await.unwrap();
    for refused in ["http://localhost:5173", "http://127.0.0.1", "http://evil.example", "rivid://app.evil.example", "null"] {
        match handshake_with_origin(&url, Some(refused)).await {
            Err(WsError::Http(response)) => assert_eq!(response.status(), 403, "{refused}"),
            other => panic!("{refused} should be refused with 403, got {other:?}"),
        }
    }
}

#[tokio::test]
async fn outbound_messages_match_schema() {
    let bridge = start().await;
    let validator = schema_validator("ServerMessage");
    let mut client = Client::connect(&bridge.url).await;
    client.send(json!({"v": 1, "type": "hello", "id": "h", "client": "test", "protocolVersions": [1]})).await;
    let welcome = client.recv().await;
    assert!(validator.is_valid(&welcome), "does not match the schema: {welcome:#}");
    // Let the simulated trainer finish connecting so the commands below have something to act on.
    tokio::time::sleep(Duration::from_millis(300)).await;
    client.send(json!({"v": 1, "type": "scanDevices", "id": "a"})).await;
    client.send(json!({"v": 1, "type": "setErgTarget", "id": "b", "watts": 180})).await;
    client.send(json!({"v": 1, "type": "connectDevice", "id": "c", "deviceId": "sim:powermeter"})).await;
    client.send(json!({"v": 1, "type": "disconnectDevice", "id": "d", "deviceId": "sim:hrm"})).await;
    client.send_text("garbage").await;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    let mut kinds = std::collections::BTreeSet::new();
    while let Ok(message) = tokio::time::timeout_at(deadline, client.recv()).await {
        assert!(validator.is_valid(&message), "does not match the schema: {message:#}");
        kinds.insert(message["type"].as_str().unwrap().to_owned());
    }
    for expected in ["ack", "error", "telemetry", "state", "deviceConnected", "controlGranted"] {
        assert!(kinds.contains(expected), "never saw a {expected} message; saw {kinds:?}");
    }
}

#[tokio::test]
async fn source_choice_is_saved_and_reloaded() {
    let bridge = start().await;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("nested/bridge.toml");
    spawn_config_saver(&bridge.hub, path.clone());
    let mut client = Client::ready(&bridge.url).await;
    client.send(json!({"v": 1, "type": "setSource", "id": "s", "metric": "power", "deviceId": "sim:trainer"})).await;
    assert_eq!(client.reply_to("s").await["type"], "ack");
    tokio::time::sleep(Duration::from_millis(300)).await;
    let loaded = config_file::load(&path);
    assert_eq!(loaded.source_overrides.power.as_deref(), Some("sim:trainer"));
    assert_eq!(loaded.source_overrides.heart_rate, None);
}

#[test]
fn config_file_round_trips_and_tolerates_bad_files() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("bridge.toml");
    assert_eq!(config_file::load(&path), HubConfig::default(), "a missing file is an empty config");

    let config = HubConfig {
        simulator_mode: true,
        remembered: vec![RememberedDevice {
            id: "0f3c9a52-7d1e-4b8a-9c11-5e2f6a7b8c9d".into(),
            name: "Tacx Flux S 12345".into(),
            services: vec![ServiceKind::Ftms, ServiceKind::CyclingPower],
        }],
        source_overrides: Sources { power: Some("pedals".into()), ..Sources::default() },
    };
    config_file::save(&path, &config).unwrap();
    let loaded = config_file::load(&path);
    assert_eq!(loaded.remembered, config.remembered);
    assert_eq!(loaded.source_overrides, config.source_overrides);
    assert!(!loaded.simulator_mode, "simulator mode is never stored");

    std::fs::write(&path, "this is [not toml").unwrap();
    assert_eq!(config_file::load(&path), HubConfig::default(), "a corrupt file is an empty config");
}

#[test]
fn default_config_path_is_named_after_the_project() {
    let path = config_file::default_path();
    assert!(path.ends_with("bridge.toml"));
    assert!(path.to_string_lossy().contains("cycling-game"));
}
