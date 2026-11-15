//! Drives the relay over real WebSockets.

use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use relay::{Config, serve};
use serde_json::{Value, json};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::{Error as WsError, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

const WAIT: Duration = Duration::from_secs(5);

struct Relay {
    url: String,
    stop: Option<oneshot::Sender<()>>,
    served: JoinHandle<std::io::Result<()>>,
}

async fn start_with(config: Config) -> Relay {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    let (stop, stopped) = oneshot::channel::<()>();
    let served = tokio::spawn(serve(listener, config, async {
        let _ = stopped.await;
    }));
    Relay { url, stop: Some(stop), served }
}

async fn start() -> Relay {
    start_with(Config::default()).await
}

struct Client {
    ws: WebSocketStream<MaybeTlsStream<TcpStream>>,
    id: String,
}

/// What came off the socket: a JSON message, or the end of the connection with its close code.
#[derive(Debug, PartialEq)]
enum Got {
    Message(Value),
    Closed(Option<u16>),
}

impl Client {
    async fn connect(url: &str) -> Self {
        let (ws, _) = tokio::time::timeout(WAIT, connect_async(url)).await.expect("timed out connecting").unwrap();
        Self { ws, id: String::new() }
    }

    /// Connects, joins, and returns the client with its `welcome`.
    async fn join(url: &str, room: &str, name: &str) -> (Self, Value) {
        let mut client = Self::connect(url).await;
        client.send(json!({"v": 1, "type": "join", "room": room, "name": name})).await;
        let welcome = client.recv().await;
        assert_eq!(welcome["type"], "welcome", "{welcome}");
        client.id = welcome["id"].as_str().unwrap().to_owned();
        (client, welcome)
    }

    async fn send(&mut self, value: Value) {
        self.send_text(value.to_string()).await;
    }

    async fn send_text(&mut self, text: String) {
        tokio::time::timeout(WAIT, self.ws.send(Message::Text(text.into()))).await.expect("timed out sending").unwrap();
    }

    async fn got(&mut self) -> Got {
        loop {
            let frame = tokio::time::timeout(WAIT, self.ws.next()).await.expect("timed out waiting for the relay");
            match frame {
                Some(Ok(Message::Text(text))) => return Got::Message(serde_json::from_str(text.as_str()).unwrap()),
                Some(Ok(Message::Close(frame))) => return Got::Closed(frame.map(|frame| frame.code.into())),
                Some(Err(_)) | None => return Got::Closed(None),
                Some(Ok(_)) => {}
            }
        }
    }

    async fn recv(&mut self) -> Value {
        match self.got().await {
            Got::Message(message) => message,
            Got::Closed(code) => panic!("the relay closed the connection (code {code:?})"),
        }
    }

    /// The next message of one type, skipping everything else, within 5 s in total.
    async fn recv_type(&mut self, kind: &str) -> Value {
        let search = async {
            loop {
                let message = self.recv().await;
                if message["type"] == kind {
                    return message;
                }
            }
        };
        tokio::time::timeout(WAIT, search).await.unwrap_or_else(|_| panic!("no {kind} within 5 s"))
    }

    /// Everything that arrives in the next `window`.
    async fn collect(&mut self, window: Duration) -> Vec<Value> {
        let deadline = tokio::time::Instant::now() + window;
        let mut seen = Vec::new();
        while let Ok(frame) = tokio::time::timeout_at(deadline, self.ws.next()).await {
            match frame {
                Some(Ok(Message::Text(text))) => seen.push(serde_json::from_str(text.as_str()).unwrap()),
                Some(Ok(_)) => {}
                Some(Err(_)) | None => break,
            }
        }
        seen
    }

    /// Reads until the relay closes the connection; gives the close code.
    async fn closed(&mut self) -> Option<u16> {
        let search = async {
            loop {
                if let Got::Closed(code) = self.got().await {
                    return code;
                }
            }
        };
        tokio::time::timeout(WAIT, search).await.expect("the relay did not close the connection within 5 s")
    }
}

fn state(distance_m: f64) -> Value {
    json!({
        "v": 1, "type": "state", "route": "loop", "distanceM": distance_m, "direction": 1,
        "speedMps": 9.5, "powerW": 210, "cadenceRpm": 88, "heartRateBpm": 150, "paused": false
    })
}

#[tokio::test]
async fn two_riders_in_a_room_see_each_other() {
    let relay = start().await;
    let (mut mila, welcome) = Client::join(&relay.url, "km7q2x", "  Mila\n de   Vries ").await;
    assert_eq!(welcome["v"], 1);
    assert_eq!(welcome["room"], "KM7Q2X", "codes are compared without regard to case");
    assert_eq!(welcome["name"], "Mila de Vries", "the name comes back cleaned");
    assert_eq!(welcome["colour"], 0);
    assert_eq!(welcome["riders"], json!([]));
    assert!(welcome["t"].as_u64().is_some_and(|t| t > 1_700_000_000_000));

    let (jonas, welcome) = Client::join(&relay.url, "KM7Q2X", "Jonas").await;
    assert_eq!(welcome["colour"], 1);
    assert_eq!(
        welcome["riders"],
        json!([{"id": mila.id, "name": "Mila de Vries", "colour": 0, "state": null}]),
        "the name arrives cleaned"
    );
    assert_ne!(mila.id, jonas.id);
    assert_eq!(
        mila.recv().await,
        json!({"v": 1, "type": "joined", "rider": {"id": jonas.id, "name": "Jonas", "colour": 1, "state": null}})
    );
}

#[tokio::test]
async fn riders_in_other_rooms_stay_unseen() {
    let relay = start().await;
    let (mut a, _) = Client::join(&relay.url, "ROOMA", "A").await;
    let (mut b, welcome) = Client::join(&relay.url, "ROOMB", "B").await;
    assert_eq!(welcome["riders"], json!([]));
    b.send(state(10.0)).await;
    b.send(json!({"v": 1, "type": "chat", "text": "anyone?"})).await;
    assert_eq!(b.recv_type("chat").await["text"], "anyone?");
    assert_eq!(a.collect(Duration::from_millis(300)).await, Vec::<Value>::new());
}

#[tokio::test]
async fn a_state_is_stamped_and_sent_to_the_others_under_the_relays_id() {
    let relay = start().await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    let (mut b, _) = Client::join(&relay.url, "ABCD", "B").await;
    a.recv_type("joined").await;

    // An id of the client's own making is ignored, and so is any other field the relay does not know.
    let mut spoofed = state(4210.5);
    spoofed["id"] = json!(b.id);
    spoofed["t"] = json!(1);
    spoofed["admin"] = json!(true);
    a.send(spoofed).await;

    let seen = b.recv_type("state").await;
    let stamp = seen["t"].as_u64().unwrap();
    assert!(stamp > 1_700_000_000_000, "the relay's clock, not the client's");
    assert_eq!(
        seen,
        json!({
            "v": 1, "type": "state", "id": a.id, "t": stamp, "route": "loop", "distanceM": 4210.5, "direction": 1,
            "speedMps": 9.5, "powerW": 210, "cadenceRpm": 88, "heartRateBpm": 150, "paused": false
        })
    );
    // The sender gets nothing back, and a later arrival gets the last state in the roster.
    assert_eq!(a.collect(Duration::from_millis(200)).await, Vec::<Value>::new());
    let (_, welcome) = Client::join(&relay.url, "ABCD", "C").await;
    let riders = welcome["riders"].as_array().unwrap();
    assert_eq!(riders.len(), 2);
    assert_eq!(riders[0]["state"]["distanceM"], 4210.5);
    assert_eq!(riders[1]["state"], Value::Null);
}

#[tokio::test]
async fn states_flow_both_ways_without_a_heart_rate() {
    let relay = start().await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    let (mut b, _) = Client::join(&relay.url, "ABCD", "B").await;
    let quiet = json!({"v": 1, "type": "state", "route": "climb", "distanceM": 0, "direction": -1, "speedMps": 0, "powerW": 0, "cadenceRpm": 0, "paused": true});
    b.send(quiet).await;
    let seen = a.recv_type("state").await;
    assert_eq!((seen["id"].as_str(), seen["heartRateBpm"].clone(), seen["paused"].clone()), (Some(b.id.as_str()), Value::Null, json!(true)));
    a.send(state(5.0)).await;
    assert_eq!(b.recv_type("state").await["id"], a.id.as_str());
}

#[tokio::test]
async fn a_burst_of_states_is_thinned_to_the_protocols_rate() {
    let relay = start().await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    let (mut b, _) = Client::join(&relay.url, "ABCD", "B").await;
    a.recv_type("joined").await;
    for step in 0..100 {
        a.send(state(f64::from(step))).await;
    }
    let seen = b.collect(Duration::from_millis(400)).await;
    assert!(seen.iter().all(|message| message["type"] == "state"));
    assert!((1..=12).contains(&seen.len()), "100 states in a burst came through as {}", seen.len());
    // The sender is not punished for it: the next state, a moment later, goes through.
    tokio::time::sleep(Duration::from_millis(200)).await;
    a.send(state(999.0)).await;
    assert_eq!(b.recv_type("state").await["distanceM"], 999.0);
}

#[tokio::test]
async fn chat_is_cleaned_sent_to_the_whole_room_and_rate_limited() {
    let relay = start().await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    let (mut b, _) = Client::join(&relay.url, "ABCD", "B").await;
    a.send(json!({"v": 1, "type": "chat", "text": format!("  on your\n left \u{202E}{}", "!".repeat(400))})).await;
    let sender = a.id.clone();
    for client in [&mut a, &mut b] {
        let line = client.recv_type("chat").await;
        let text = line["text"].as_str().unwrap();
        assert!(text.starts_with("on your left !!!"), "{text}");
        assert_eq!(text.chars().count(), 200);
        assert_eq!(line["id"], sender.as_str());
        assert!(line["t"].as_u64().is_some());
    }

    a.send(json!({"v": 1, "type": "chat", "text": " \n "})).await;
    assert_eq!(a.recv_type("error").await["code"], "badRequest");

    // Four more use up the burst; the next is refused, and the connection stays.
    for n in 0..6 {
        a.send(json!({"v": 1, "type": "chat", "text": format!("line {n}")})).await;
    }
    assert_eq!(a.recv_type("error").await["code"], "rateLimited");
    a.send(json!({"v": 1, "type": "ping"})).await;
    assert!(a.recv_type("pong").await["t"].as_u64().is_some());
    let lines = b.collect(Duration::from_millis(300)).await;
    assert_eq!(lines.iter().filter(|message| message["type"] == "chat").count(), 4);
}

#[tokio::test]
async fn a_signal_reaches_only_the_rider_it_is_addressed_to() {
    let relay = start().await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    let (mut b, _) = Client::join(&relay.url, "ABCD", "B").await;
    let (mut c, _) = Client::join(&relay.url, "ABCD", "C").await;
    let (mut elsewhere, _) = Client::join(&relay.url, "WXYZ", "E").await;
    a.collect(Duration::from_millis(200)).await;
    b.collect(Duration::from_millis(100)).await;

    // The payload is the clients' business: whatever JSON goes in comes out.
    let payload = json!({"kind": "offer", "sdp": "v=0\r\n", "nested": [1, {"x": null}], "from": "forged"});
    a.send(json!({"v": 1, "type": "signal", "to": b.id, "from": c.id, "data": payload})).await;
    assert_eq!(b.recv().await, json!({"v": 1, "type": "signal", "from": a.id, "data": payload}));

    a.send(json!({"v": 1, "type": "signal", "to": elsewhere.id, "data": 1})).await;
    assert_eq!(a.recv_type("error").await["code"], "unknownRider");
    a.send(json!({"v": 1, "type": "signal", "to": a.id, "data": 1})).await;
    assert_eq!(a.recv_type("error").await["code"], "badRequest");
    a.send(json!({"v": 1, "type": "signal", "to": "nobody", "data": 1})).await;
    assert_eq!(a.recv_type("error").await["code"], "unknownRider");

    assert_eq!(c.collect(Duration::from_millis(300)).await, Vec::<Value>::new());
    assert_eq!(elsewhere.collect(Duration::from_millis(100)).await, Vec::<Value>::new());
}

#[tokio::test]
async fn bad_messages_get_an_error_and_the_connection_stays() {
    let relay = start().await;
    let mut client = Client::connect(&relay.url).await;
    let cases: Vec<(String, &str)> = vec![
        ("this is not json".into(), "badRequest"),
        (json!({"type": "ping"}).to_string(), "badRequest"),
        (json!({"v": 2, "type": "ping"}).to_string(), "unsupportedVersion"),
        (json!({"v": 1, "type": "selfDestruct"}).to_string(), "badRequest"),
        (json!({"v": 1, "type": "join", "room": "ABCD"}).to_string(), "badRequest"),
        (json!({"v": 1, "type": "join", "room": "a b", "name": "x"}).to_string(), "badRequest"),
        (state(1.0).to_string(), "notJoined"),
        (json!({"v": 1, "type": "chat", "text": "hi"}).to_string(), "notJoined"),
        (json!({"v": 1, "type": "signal", "to": "x", "data": 1}).to_string(), "notJoined"),
    ];
    for (text, code) in cases {
        client.send_text(text.clone()).await;
        let error = client.recv().await;
        assert_eq!((error["type"].as_str(), error["code"].as_str()), (Some("error"), Some(code)), "{text}");
        assert!(error["message"].as_str().is_some_and(|message| !message.is_empty()));
    }
    tokio::time::timeout(WAIT, client.ws.send(Message::Binary(vec![1, 2, 3].into()))).await.unwrap().unwrap();
    assert_eq!(client.recv().await["code"], "badRequest");

    client.send(json!({"v": 1, "type": "join", "room": "ABCD", "name": ""})).await;
    assert_eq!(client.recv().await["type"], "welcome");
    client.send(json!({"v": 1, "type": "join", "room": "EFGH", "name": "x"})).await;
    assert_eq!(client.recv().await["code"], "alreadyJoined");

    for (field, value) in [
        ("distanceM", json!(-1)),
        ("distanceM", json!("far")),
        ("direction", json!(0)),
        ("speedMps", json!(400)),
        ("powerW", json!(99999)),
        ("powerW", json!(210.5)),
        ("cadenceRpm", json!(-3)),
        ("heartRateBpm", json!(900)),
        ("route", json!("Not A Route")),
        ("paused", json!("no")),
    ] {
        let mut bad = state(1.0);
        bad[field] = value.clone();
        client.send(bad).await;
        assert_eq!(client.recv().await["code"], "badRequest", "{field} = {value}");
    }
}

#[tokio::test]
async fn an_empty_name_becomes_rider() {
    let relay = start().await;
    let (_first, _) = Client::join(&relay.url, "ABCD", " \u{200B} ").await;
    let (_second, welcome) = Client::join(&relay.url, "ABCD", &"N".repeat(80)).await;
    assert_eq!(welcome["riders"][0]["name"], "Rider");
    let (_third, welcome) = Client::join(&relay.url, "ABCD", "C").await;
    assert_eq!(welcome["riders"][1]["name"], "N".repeat(24));
}

#[tokio::test]
async fn a_room_takes_sixteen_riders_and_a_relay_only_so_many_rooms() {
    let relay = start_with(Config { max_rooms: 1, ..Config::default() }).await;
    let mut riders = Vec::new();
    for n in 0..16 {
        riders.push(Client::join(&relay.url, "FULL", &format!("R{n}")).await.0);
    }
    let mut late = Client::connect(&relay.url).await;
    late.send(json!({"v": 1, "type": "join", "room": "FULL", "name": "late"})).await;
    assert_eq!(late.recv().await["code"], "roomFull");
    late.send(json!({"v": 1, "type": "join", "room": "OTHER", "name": "late"})).await;
    assert_eq!(late.recv().await["code"], "serverFull");

    // A seat that comes free can be taken, with the colour that came free.
    let leaver = riders.remove(3);
    drop(leaver);
    riders[0].recv_type("left").await;
    late.send(json!({"v": 1, "type": "join", "room": "FULL", "name": "late"})).await;
    let welcome = late.recv().await;
    assert_eq!((welcome["type"].as_str(), welcome["colour"].as_u64()), (Some("welcome"), Some(3)));
    assert_eq!(welcome["riders"].as_array().map(Vec::len), Some(15));
}

#[tokio::test]
async fn closing_the_connection_is_leaving() {
    let relay = start().await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    let (mut b, _) = Client::join(&relay.url, "ABCD", "B").await;
    a.recv_type("joined").await;
    tokio::time::timeout(WAIT, b.ws.close(None)).await.unwrap().unwrap();
    assert_eq!(a.recv().await, json!({"v": 1, "type": "left", "id": b.id}));
    let (_, welcome) = Client::join(&relay.url, "ABCD", "C").await;
    assert_eq!(welcome["riders"].as_array().map(Vec::len), Some(1));
}

fn impatient() -> Config {
    Config {
        ping_interval: Duration::from_millis(100),
        idle_timeout: Duration::from_millis(350),
        join_timeout: Duration::from_millis(350),
        ..Config::default()
    }
}

#[tokio::test]
async fn a_connection_that_falls_silent_is_dropped_and_the_others_are_told() {
    let relay = start_with(impatient()).await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    // B joins and then never reads again, so it never answers a ping: a rider whose network died.
    let (b, _) = Client::join(&relay.url, "ABCD", "B").await;
    a.recv_type("joined").await;
    let left = a.recv_type("left").await;
    assert_eq!(left["id"], b.id.as_str());
    drop(b);
}

#[tokio::test]
async fn a_quiet_rider_who_answers_pings_is_kept() {
    let relay = start_with(impatient()).await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    // Reading is what lets the client library answer pings; nothing else is sent for a second.
    assert_eq!(a.collect(Duration::from_secs(1)).await, Vec::<Value>::new());
    a.send(json!({"v": 1, "type": "ping"})).await;
    assert_eq!(a.recv().await["type"], "pong");
}

#[tokio::test]
async fn a_connection_that_never_joins_is_closed() {
    let relay = start_with(impatient()).await;
    let mut idler = Client::connect(&relay.url).await;
    assert_eq!(idler.closed().await, Some(1008));
}

#[tokio::test]
async fn oversized_messages_are_refused() {
    let relay = start().await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    let (mut b, _) = Client::join(&relay.url, "ABCD", "B").await;
    a.recv_type("joined").await;

    // Signalling may be large; anything else may not.
    let big = "s".repeat(10_000);
    a.send(json!({"v": 1, "type": "signal", "to": b.id, "data": {"sdp": big}})).await;
    assert_eq!(b.recv().await["data"]["sdp"].as_str().map(str::len), Some(10_000));
    a.send(json!({"v": 1, "type": "chat", "text": "c".repeat(3_000)})).await;
    assert_eq!(a.recv().await["code"], "badRequest");

    // Past the frame limit the relay stops listening altogether.
    a.send(json!({"v": 1, "type": "signal", "to": b.id, "data": "x".repeat(20_000)})).await;
    assert_eq!(a.closed().await, Some(1009));
    assert_eq!(b.recv().await, json!({"v": 1, "type": "left", "id": a.id}));
}

#[tokio::test]
async fn signalling_has_a_budget_in_bytes_so_one_rider_cannot_swamp_another() {
    let relay = start().await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    let (mut b, _) = Client::join(&relay.url, "ABCD", "B").await;
    a.recv_type("joined").await;

    // Forty large signals in a row: far fewer messages than the allowance, far more bytes than a call needs.
    let big = "s".repeat(12_000);
    for _ in 0..40 {
        a.send(json!({"v": 1, "type": "signal", "to": b.id, "data": {"sdp": big}})).await;
    }
    assert_eq!(a.recv_type("error").await["code"], "rateLimited");
    let delivered = b.collect(Duration::from_millis(500)).await;
    let bytes: usize = delivered.iter().map(|message| message.to_string().len()).sum();
    assert!(bytes <= 300_000, "{bytes} bytes got through");
    assert!(delivered.len() >= 10, "an ordinary call's worth must still pass, only {} did", delivered.len());

    // Being over the budget is not being thrown out: small signals pass again once it refills.
    tokio::time::sleep(Duration::from_millis(1200)).await;
    a.collect(Duration::from_millis(100)).await;
    a.send(json!({"v": 1, "type": "signal", "to": b.id, "data": {"candidate": "c"}})).await;
    assert_eq!(b.recv().await["data"]["candidate"], "c");
}

#[tokio::test]
async fn a_flood_ends_the_connection() {
    let relay = start().await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    let (mut flooder, _) = Client::join(&relay.url, "ABCD", "F").await;
    a.recv_type("joined").await;
    for _ in 0..600 {
        // The relay may hang up part-way through; that is the point.
        if flooder.ws.send(Message::Text(json!({"v": 1, "type": "ping"}).to_string().into())).await.is_err() {
            break;
        }
    }
    let search = async {
        loop {
            match flooder.got().await {
                Got::Message(message) if message["type"] == "error" => break message,
                Got::Message(_) => {}
                Got::Closed(code) => panic!("closed (code {code:?}) without saying why"),
            }
        }
    };
    let error = tokio::time::timeout(WAIT, search).await.expect("no error within 5 s");
    assert_eq!(error["code"], "rateLimited");
    assert_eq!(a.recv_type("left").await["id"], flooder.id.as_str());
}

#[tokio::test]
async fn guessing_room_codes_is_slow_and_then_over() {
    let relay = start_with(Config { max_rooms: 1, ..Config::default() }).await;
    let (_holder, _) = Client::join(&relay.url, "TAKEN", "A").await;
    let mut guesser = Client::connect(&relay.url).await;
    for guess in 0..5 {
        guesser.send(json!({"v": 1, "type": "join", "room": format!("GUESS{guess}"), "name": "g"})).await;
        assert_eq!(guesser.recv().await["code"], "serverFull");
    }
    guesser.send(json!({"v": 1, "type": "join", "room": "GUESS5", "name": "g"})).await;
    assert_eq!(guesser.recv().await["code"], "rateLimited");
    assert_eq!(guesser.closed().await, Some(1008));
}

async fn handshake_with_origin(url: &str, origin: Option<&str>) -> Result<(), WsError> {
    let mut request = url.into_client_request().unwrap();
    if let Some(origin) = origin {
        request.headers_mut().insert("Origin", origin.parse().unwrap());
    }
    tokio::time::timeout(WAIT, connect_async(request)).await.expect("timed out connecting").map(|_| ())
}

#[tokio::test]
async fn only_listed_origins_may_connect() {
    let relay = start().await;
    match handshake_with_origin(&relay.url, Some("http://evil.example")).await {
        Err(WsError::Http(response)) => assert_eq!(response.status(), 403),
        other => panic!("expected HTTP 403, got {other:?}"),
    }
    assert!(handshake_with_origin(&relay.url, Some("http://localhost:5173.evil.example")).await.is_err());
    handshake_with_origin(&relay.url, Some("http://localhost:5173")).await.unwrap();
    handshake_with_origin(&relay.url, Some("rivid://app")).await.unwrap();
    handshake_with_origin(&relay.url, None).await.unwrap();

    let own = start_with(Config { allowed_origins: vec!["https://ride.example".into()], ..Config::default() }).await;
    handshake_with_origin(&own.url, Some("https://ride.example")).await.unwrap();
    assert!(handshake_with_origin(&own.url, Some("http://localhost:5173")).await.is_err());
}

#[tokio::test]
async fn shutdown_closes_every_connection_and_returns() {
    let mut relay = start().await;
    let (mut a, _) = Client::join(&relay.url, "ABCD", "A").await;
    let mut unjoined = Client::connect(&relay.url).await;
    relay.stop.take().unwrap().send(()).unwrap();
    assert_eq!(a.closed().await, Some(1001));
    assert_eq!(unjoined.closed().await, Some(1001));
    let result = tokio::time::timeout(WAIT, &mut relay.served).await.expect("serve did not return").unwrap();
    assert!(result.is_ok());
    // Nothing is listening any more.
    let refused = tokio::time::timeout(WAIT, connect_async(&relay.url)).await.expect("timed out connecting");
    assert!(refused.is_err());
}
