//! The WebSocket server: one task per connection, all sharing the rooms.

use std::future::Future;
use std::hash::{BuildHasher, RandomState};
use std::io;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use futures_util::{Sink, SinkExt, Stream, StreamExt};
use serde::Deserialize;
use serde_json::Value;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;
use tokio::task::JoinSet;
use tokio::time::{MissedTickBehavior, interval_at, timeout};
use tokio_tungstenite::accept_hdr_async_with_config;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request as HttpRequest, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::{CloseFrame, WebSocketConfig};
use tokio_tungstenite::tungstenite::{Error as WsError, Message};

use crate::rate::Bucket;
use crate::rooms::{Outbox, Rooms, Seat};
use crate::text::{clean_chat, clean_name, room_code};
use crate::wire::{
    ClientMessage, ErrorCode, MAX_MESSAGE_BYTES, MAX_PLAIN_MESSAGE_BYTES, MAX_ROOM_RIDERS, PROTOCOL_VERSION, STATE_HZ,
    ServerMessage,
};

/// The web origins allowed by default: the Vite dev server, and the origin the desktop app serves
/// the game from (`ORIGIN` in `desktop/src/static.js`).
pub const DEFAULT_ALLOWED_ORIGINS: [&str; 3] = ["http://localhost:5173", "http://127.0.0.1:5173", "rivid://app"];

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(5);
/// A client that takes longer than this to accept what it is sent is not reading at all.
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
/// How long connections get to close cleanly when the relay stops.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(2);

// Per-connection allowances, as (burst, per second). The state allowance sits a little above the
// protocol's rate so a client timer running fast does not lose updates. Signalling comes in
// bursts (a dozen or more candidates per peer when a call starts), hence the deep bucket.
const STATE_ALLOWANCE: (f64, f64) = (5.0, STATE_HZ * 1.2);
const CHAT_ALLOWANCE: (f64, f64) = (5.0, 0.5);
const SIGNAL_ALLOWANCE: (f64, f64) = (300.0, 20.0);
/// Signalling in bytes, as (burst, per second). Starting calls with a full room is well under
/// 100 kB (an audio offer or answer is a few kB, a candidate a few hundred bytes); without this, the
/// message allowance alone would let one rider push megabytes at another.
const SIGNAL_BYTES_ALLOWANCE: (f64, f64) = (256.0 * 1024.0, 16.0 * 1024.0);
/// Joins are slow on purpose: each failed one is a guess at a room code.
const JOIN_ALLOWANCE: (f64, f64) = (5.0, 0.2);
/// Everything a connection sends counts against this one; going over it ends the connection.
const TOTAL_ALLOWANCE: (f64, f64) = (400.0, 60.0);

#[derive(Debug, Clone)]
pub struct Config {
    /// Web origins that may connect. `*` allows any. Clients that send no `Origin` header
    /// (anything that is not a browser) are always allowed: the check protects riders' browsers
    /// from other sites' pages, it does not authenticate anyone.
    pub allowed_origins: Vec<String>,
    pub max_rooms: usize,
    /// Connections served at once, joined or not.
    pub max_connections: usize,
    /// How often a quiet connection is pinged.
    pub ping_interval: Duration,
    /// A connection heard nothing from for this long is closed.
    pub idle_timeout: Duration,
    /// A connection that has not joined a room after this long is closed.
    pub join_timeout: Duration,
}

impl Default for Config {
    fn default() -> Self {
        let max_rooms = 64;
        Self {
            allowed_origins: DEFAULT_ALLOWED_ORIGINS.iter().map(|origin| (*origin).to_owned()).collect(),
            max_rooms,
            max_connections: max_rooms * MAX_ROOM_RIDERS,
            ping_interval: Duration::from_secs(10),
            idle_timeout: Duration::from_secs(25),
            join_timeout: Duration::from_secs(10),
        }
    }
}

struct Shared {
    config: Config,
    rooms: Mutex<Rooms>,
    /// Turns a room code into the tag the logs show. The code is the only key to a room, so it
    /// never goes into the logs itself; the tag changes with every start of the relay.
    room_tags: RandomState,
}

impl Shared {
    fn room_tag(&self, room: &str) -> String {
        format!("{:08x}", self.room_tags.hash_one(room) as u32)
    }
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_millis() as u64)
}

/// Serves riders until `shutdown` resolves, then closes every connection and returns.
pub async fn serve(listener: TcpListener, config: Config, shutdown: impl Future<Output = ()>) -> io::Result<()> {
    let rooms = Mutex::new(Rooms::new(config.max_rooms));
    let shared = Arc::new(Shared { config, rooms, room_tags: RandomState::new() });
    let (stop, stopped) = watch::channel(false);
    let mut connections = JoinSet::new();
    let mut next_conn = 0u64;
    tokio::pin!(shutdown);

    loop {
        tokio::select! {
            accepted = listener.accept() => match accepted {
                Ok((stream, _)) => {
                    if connections.len() >= shared.config.max_connections {
                        tracing::warn!(limit = shared.config.max_connections, "connection refused: the relay is full");
                        continue;
                    }
                    next_conn += 1;
                    connections.spawn(serve_client(stream, shared.clone(), next_conn, stopped.clone()));
                }
                Err(error) => {
                    // Running out of file descriptors and the like passes; stopping the relay
                    // over it would drop everyone who is riding.
                    tracing::warn!(%error, "cannot accept a connection");
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            },
            Some(_) = connections.join_next(), if !connections.is_empty() => {}
            () = &mut shutdown => break,
        }
    }

    drop(listener);
    let _ = stop.send(true);
    let open = connections.len();
    let all_closed = async { while connections.join_next().await.is_some() {} };
    if timeout(SHUTDOWN_GRACE, all_closed).await.is_err() {
        connections.shutdown().await;
    }
    tracing::info!(connections = open, "relay stopped");
    Ok(())
}

/// Whether a web page from `origin` may connect.
pub fn origin_allowed(allowed: &[String], origin: Option<&str>) -> bool {
    match origin {
        None => true,
        Some(origin) => allowed.iter().any(|entry| entry == "*" || entry.trim_end_matches('/').eq_ignore_ascii_case(origin)),
    }
}

// The signature, including the large error type, is dictated by tungstenite's handshake callback.
#[allow(clippy::result_large_err)]
fn check_origin(allowed: &[String], request: &HttpRequest, response: Response) -> Result<Response, ErrorResponse> {
    let permitted = match request.headers().get("origin") {
        None => true,
        Some(origin) => origin.to_str().is_ok_and(|origin| origin_allowed(allowed, Some(origin))),
    };
    if permitted {
        return Ok(response);
    }
    tracing::info!(origin = ?request.headers().get("origin"), "connection refused: origin not allowed");
    let mut refusal = ErrorResponse::new(Some("this origin may not use the relay".into()));
    *refusal.status_mut() = StatusCode::FORBIDDEN;
    Err(refusal)
}

/// Why a connection ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum End {
    /// The client closed, or the network did.
    Gone,
    Silent,
    NeverJoined,
    Flooding,
    TooSlow,
    TooLarge,
    ShuttingDown,
}

impl End {
    fn close_frame(self) -> Option<CloseFrame> {
        let (code, reason) = match self {
            Self::Gone => return None,
            Self::Silent => (CloseCode::Policy, "nothing heard from this connection"),
            Self::NeverJoined => (CloseCode::Policy, "no room was joined"),
            Self::Flooding => (CloseCode::Policy, "too many messages"),
            Self::TooSlow => (CloseCode::Policy, "not reading fast enough"),
            Self::TooLarge => (CloseCode::Size, "message too large"),
            Self::ShuttingDown => (CloseCode::Away, "the relay is stopping"),
        };
        Some(CloseFrame { code, reason: reason.into() })
    }
}

// The handshake callback's large error type is tungstenite's choice.
#[allow(clippy::result_large_err)]
async fn serve_client(stream: TcpStream, shared: Arc<Shared>, conn: u64, mut stopped: watch::Receiver<bool>) {
    // Small frames many times a second: waiting to batch them would only add delay.
    let _ = stream.set_nodelay(true);
    let limits = WebSocketConfig::default()
        .read_buffer_size(4 * 1024)
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES));
    let origins = &shared.config.allowed_origins;
    let handshake = accept_hdr_async_with_config(
        stream,
        |request: &HttpRequest, response: Response| check_origin(origins, request, response),
        Some(limits),
    );
    let Ok(Ok(socket)) = timeout(HANDSHAKE_TIMEOUT, handshake).await else { return };
    let (mut sink, mut source) = socket.split();

    let mut client = Client::new(&shared, Instant::now());
    let end = client.run(&mut sink, &mut source, &mut stopped).await;
    if let Some(frame) = end.close_frame() {
        let _ = timeout(WRITE_TIMEOUT, sink.send(Message::Close(Some(frame)))).await;
    }
    if let Some(seat) = client.seat.take() {
        let remaining = shared.rooms.lock().expect("rooms lock").leave(&seat.room, &seat.id);
        tracing::info!(conn, rider = %seat.id, room = %shared.room_tag(&seat.room), riders = remaining, reason = ?end, "rider left");
    } else if end != End::Gone {
        tracing::debug!(conn, reason = ?end, "connection closed before joining");
    }
}

/// Writes frames and flushes. The flush also carries the pongs the socket owes for pings it read.
async fn write<S>(sink: &mut S, frames: Vec<Message>) -> Result<(), ()>
where
    S: Sink<Message> + Unpin,
{
    let send = async {
        for frame in frames {
            sink.feed(frame).await?;
        }
        sink.flush().await
    };
    match timeout(WRITE_TIMEOUT, send).await {
        Ok(Ok(())) => Ok(()),
        _ => Err(()),
    }
}

/// One connection: its seat once it has joined, its allowances, and what it is owed.
struct Client<'a> {
    shared: &'a Shared,
    outbox: Arc<Outbox>,
    seat: Option<Seat>,
    opened: Instant,
    heard: Instant,
    total: Bucket,
    states: Bucket,
    chats: Bucket,
    signals: Bucket,
    signal_bytes: Bucket,
    joins: Bucket,
}

impl<'a> Client<'a> {
    fn new(shared: &'a Shared, now: Instant) -> Self {
        let bucket = |(burst, per_second): (f64, f64)| Bucket::new(burst, per_second, now);
        Self {
            shared,
            outbox: Arc::new(Outbox::default()),
            seat: None,
            opened: now,
            heard: now,
            total: bucket(TOTAL_ALLOWANCE),
            states: bucket(STATE_ALLOWANCE),
            chats: bucket(CHAT_ALLOWANCE),
            signals: bucket(SIGNAL_ALLOWANCE),
            signal_bytes: bucket(SIGNAL_BYTES_ALLOWANCE),
            joins: bucket(JOIN_ALLOWANCE),
        }
    }

    async fn run<W, R>(&mut self, sink: &mut W, source: &mut R, stopped: &mut watch::Receiver<bool>) -> End
    where
        W: Sink<Message> + Unpin,
        R: Stream<Item = Result<Message, WsError>> + Unpin,
    {
        let period = self.shared.config.ping_interval;
        let mut ticker = interval_at(tokio::time::Instant::now() + period, period);
        ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);

        loop {
            let end = tokio::select! {
                frame = source.next() => match frame {
                    Some(Ok(frame)) => {
                        self.heard = Instant::now();
                        self.on_frame(frame)
                    }
                    Some(Err(WsError::Capacity(_))) => Some(End::TooLarge),
                    Some(Err(_)) | None => Some(End::Gone),
                },
                () = self.outbox.wait() => None,
                _ = ticker.tick() => self.on_tick(),
                _ = stopped.changed() => Some(End::ShuttingDown),
            };
            // Written even when the connection is ending, so the error that explains a close
            // arrives before the close does.
            let batch = self.outbox.take();
            if write(sink, batch.frames).await.is_err() {
                return End::Gone;
            }
            match end {
                Some(end) => return end,
                None if batch.overflowed => return End::TooSlow,
                None => {}
            }
        }
    }

    fn on_tick(&mut self) -> Option<End> {
        let now = Instant::now();
        if now.duration_since(self.heard) >= self.shared.config.idle_timeout {
            return Some(End::Silent);
        }
        if self.seat.is_none() && now.duration_since(self.opened) >= self.shared.config.join_timeout {
            return Some(End::NeverJoined);
        }
        // A browser answers this by itself; the answer is what `heard` waits for.
        self.outbox.push_frame(Message::Ping(Default::default()));
        None
    }

    fn error(&self, code: ErrorCode, message: impl Into<String>) {
        self.outbox.push(&ServerMessage::Error { code, message: message.into() });
    }

    fn on_frame(&mut self, frame: Message) -> Option<End> {
        match frame {
            Message::Text(text) => self.on_text(text.as_str()),
            Message::Binary(_) => {
                self.error(ErrorCode::BadRequest, "messages are JSON text, not binary");
                None
            }
            Message::Close(_) => Some(End::Gone),
            Message::Ping(_) | Message::Pong(_) | Message::Frame(_) => None,
        }
    }

    fn on_text(&mut self, text: &str) -> Option<End> {
        let now = Instant::now();
        if !self.total.take(now) {
            self.error(ErrorCode::RateLimited, "too many messages; closing");
            return Some(End::Flooding);
        }
        let Ok(value) = serde_json::from_str::<Value>(text) else {
            self.error(ErrorCode::BadRequest, "the message is not valid JSON");
            return None;
        };
        match value.get("v").and_then(Value::as_u64) {
            Some(version) if version == u64::from(PROTOCOL_VERSION) => {}
            Some(version) => {
                let message = format!("protocol version {version} is not supported; this relay speaks {PROTOCOL_VERSION}");
                self.error(ErrorCode::UnsupportedVersion, message);
                return None;
            }
            None => {
                self.error(ErrorCode::BadRequest, "the message has no protocol version \"v\"");
                return None;
            }
        }
        let message = match ClientMessage::deserialize(value) {
            Ok(message) => message,
            Err(problem) => {
                self.error(ErrorCode::BadRequest, problem.to_string());
                return None;
            }
        };
        let size = text.len();
        if size > MAX_PLAIN_MESSAGE_BYTES && !message.is_signal() {
            self.error(ErrorCode::BadRequest, format!("only signal messages may exceed {MAX_PLAIN_MESSAGE_BYTES} bytes"));
            return None;
        }

        match message {
            ClientMessage::Ping => self.outbox.push(&ServerMessage::Pong { t: now_ms() }),
            ClientMessage::Join { room, name } => return self.on_join(&room, &name, now),
            ClientMessage::State(state) => {
                let Some(seat) = &self.seat else { return self.not_joined() };
                if let Err(problem) = state.validate() {
                    self.error(ErrorCode::BadRequest, problem);
                    return None;
                }
                // Over the rate, the update is simply dropped: the next one replaces it anyway.
                if self.states.take(now) {
                    self.shared.rooms.lock().expect("rooms lock").state(&seat.room, &seat.id, state, now_ms());
                }
            }
            ClientMessage::Chat { text } => {
                let Some(seat) = &self.seat else { return self.not_joined() };
                let Some(text) = clean_chat(&text) else {
                    self.error(ErrorCode::BadRequest, "the chat message is empty");
                    return None;
                };
                if !self.chats.take(now) {
                    self.error(ErrorCode::RateLimited, "chat messages are limited to one every two seconds");
                    return None;
                }
                self.shared.rooms.lock().expect("rooms lock").chat(&seat.room, &seat.id, text, now_ms());
            }
            ClientMessage::Signal { to, data } => {
                let Some(seat) = &self.seat else { return self.not_joined() };
                if *to == *seat.id {
                    self.error(ErrorCode::BadRequest, "a signal cannot be addressed to its sender");
                    return None;
                }
                if !self.signals.take(now) || !self.signal_bytes.take_n(size as f64, now) {
                    self.error(ErrorCode::RateLimited, "too much signalling");
                    return None;
                }
                let delivered = self.shared.rooms.lock().expect("rooms lock").signal(&seat.room, &seat.id, &to, data);
                if !delivered {
                    self.error(ErrorCode::UnknownRider, "no such rider in this room");
                }
            }
        }
        None
    }

    fn not_joined(&self) -> Option<End> {
        self.error(ErrorCode::NotJoined, "join a room first");
        None
    }

    fn on_join(&mut self, room: &str, name: &str, now: Instant) -> Option<End> {
        if self.seat.is_some() {
            self.error(ErrorCode::AlreadyJoined, "this connection is already in a room; open another to change rooms");
            return None;
        }
        if !self.joins.take(now) {
            self.error(ErrorCode::RateLimited, "too many attempts to join; closing");
            return Some(End::Flooding);
        }
        let Some(room) = room_code(room) else {
            self.error(ErrorCode::BadRequest, "a room code is 4 to 12 letters and digits");
            return None;
        };
        let name = clean_name(name);
        let joined = self.shared.rooms.lock().expect("rooms lock").join(&room, name.clone(), self.outbox.clone(), now_ms());
        match joined {
            Ok(seat) => {
                // The name stays out of the log: it is the rider's, not the relay's to keep.
                tracing::info!(rider = %seat.id, room = %self.shared.room_tag(&room), riders = seat.riders, "rider joined");
                self.seat = Some(seat);
            }
            Err(refusal) => self.error(refusal.code(), refusal.message()),
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_listed_origins_are_allowed() {
        let allowed: Vec<String> = DEFAULT_ALLOWED_ORIGINS.iter().map(|origin| (*origin).to_owned()).collect();
        for origin in ["http://localhost:5173", "http://127.0.0.1:5173", "rivid://app"] {
            assert!(origin_allowed(&allowed, Some(origin)), "{origin}");
        }
        for origin in ["http://evil.example", "http://localhost:5173.evil.example", "http://localhost", "https://localhost:5173", "rivid://other", "null", ""] {
            assert!(!origin_allowed(&allowed, Some(origin)), "{origin}");
        }
        assert!(origin_allowed(&allowed, None), "programs that are not browsers send no origin");
    }

    #[test]
    fn a_star_allows_every_origin_and_a_trailing_slash_is_forgiven() {
        assert!(origin_allowed(&["*".to_owned()], Some("https://anything.example")));
        assert!(origin_allowed(&["https://ride.example/".to_owned()], Some("https://ride.example")));
        assert!(!origin_allowed(&[], Some("https://ride.example")));
    }
}
