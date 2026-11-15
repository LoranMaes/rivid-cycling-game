//! The relay protocol's messages and limits. `fixtures/v1` holds an example of each message; the
//! client's validator and `docs/multiplayer.md` are tested against the same files.

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const PROTOCOL_VERSION: u8 = 1;

/// The largest frame the relay reads. Only signalling comes near it (a session description is a
/// few kilobytes); everything else must fit in `MAX_PLAIN_MESSAGE_BYTES`.
pub const MAX_MESSAGE_BYTES: usize = 16 * 1024;
pub const MAX_PLAIN_MESSAGE_BYTES: usize = 2 * 1024;

pub const MAX_ROOM_RIDERS: usize = 16;
pub const ROOM_CODE_MIN_CHARS: usize = 4;
pub const ROOM_CODE_MAX_CHARS: usize = 12;
pub const NAME_MAX_CHARS: usize = 24;
pub const CHAT_MAX_CHARS: usize = 200;
pub const ROUTE_ID_MAX_CHARS: usize = 32;

/// States a rider may send per second. The relay allows a little more so that a timer running
/// slightly fast does not lose updates.
pub const STATE_HZ: f64 = 10.0;

pub const MAX_DISTANCE_M: f64 = 1_000_000.0;
pub const MAX_SPEED_MPS: f64 = 60.0;
pub const MAX_POWER_W: u16 = 3_000;
pub const MAX_CADENCE_RPM: u16 = 300;
pub const MAX_HEART_RATE_BPM: u16 = 260;

/// Wraps a message with the protocol version every frame carries.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Envelope<T> {
    pub v: u8,
    #[serde(flatten)]
    pub msg: T,
}

/// Where a rider is and what they are doing, as they report it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RiderState {
    /// The road being ridden, by the id the clients share ("loop", "climb").
    pub route: String,
    /// Metres from the start of that road.
    pub distance_m: f64,
    /// 1 riding out, -1 riding back.
    pub direction: i8,
    pub speed_mps: f64,
    pub power_w: u16,
    pub cadence_rpm: u16,
    /// `null` or absent without a heart-rate strap.
    #[serde(default)]
    pub heart_rate_bpm: Option<u16>,
    pub paused: bool,
}

impl RiderState {
    /// Checks every value against the protocol's ranges. The relay does not know the roads, so it
    /// can only refuse what no road could produce.
    pub fn validate(&self) -> Result<(), &'static str> {
        let route_ok = !self.route.is_empty()
            && self.route.len() <= ROUTE_ID_MAX_CHARS
            && self.route.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_');
        if !route_ok {
            return Err("route must be 1 to 32 characters of a-z, 0-9, '-' and '_'");
        }
        if !(self.distance_m.is_finite() && (0.0..=MAX_DISTANCE_M).contains(&self.distance_m)) {
            return Err("distanceM is out of range");
        }
        if self.direction != 1 && self.direction != -1 {
            return Err("direction must be 1 or -1");
        }
        if !(self.speed_mps.is_finite() && (0.0..=MAX_SPEED_MPS).contains(&self.speed_mps)) {
            return Err("speedMps is out of range");
        }
        if self.power_w > MAX_POWER_W {
            return Err("powerW is out of range");
        }
        if self.cadence_rpm > MAX_CADENCE_RPM {
            return Err("cadenceRpm is out of range");
        }
        if self.heart_rate_bpm.is_some_and(|bpm| bpm > MAX_HEART_RATE_BPM) {
            return Err("heartRateBpm is out of range");
        }
        Ok(())
    }
}

/// A rider's state with the relay's clock on it: milliseconds since the Unix epoch.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StampedState {
    pub t: u64,
    #[serde(flatten)]
    pub state: RiderState,
}

/// One rider as the others see them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Rider {
    pub id: String,
    pub name: String,
    /// Index into the clients' palette, 0 to 15, unique within the room.
    pub colour: u8,
    /// The last state they sent, or `null` if they have sent none yet.
    pub state: Option<StampedState>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ClientMessage {
    Join {
        room: String,
        name: String,
    },
    State(RiderState),
    Chat {
        text: String,
    },
    /// `data` belongs to the two clients; the relay passes it on unread.
    Signal {
        to: String,
        data: Value,
    },
    Ping,
}

impl ClientMessage {
    pub fn is_signal(&self) -> bool {
        matches!(self, Self::Signal { .. })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorCode {
    BadRequest,
    UnsupportedVersion,
    NotJoined,
    AlreadyJoined,
    RoomFull,
    ServerFull,
    RateLimited,
    UnknownRider,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ServerMessage {
    Welcome {
        id: String,
        /// The newcomer's own name as the others see it, after cleaning.
        name: String,
        colour: u8,
        room: String,
        t: u64,
        riders: Vec<Rider>,
    },
    Joined {
        rider: Rider,
    },
    Left {
        id: String,
    },
    State {
        id: String,
        #[serde(flatten)]
        state: StampedState,
    },
    Chat {
        id: String,
        t: u64,
        text: String,
    },
    Signal {
        from: String,
        data: Value,
    },
    Pong {
        t: u64,
    },
    Error {
        code: ErrorCode,
        message: String,
    },
}

impl ServerMessage {
    /// The frame to put on the wire.
    pub fn encode(&self) -> String {
        // Every field is a string, a number or plain JSON, so this cannot fail.
        serde_json::to_string(&Envelope { v: PROTOCOL_VERSION, msg: self }).expect("server messages serialise")
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    fn fixtures(side: &str) -> Vec<(String, Value)> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/v1").join(side);
        let mut found: Vec<(String, Value)> = std::fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .map(|path| {
                let name = path.file_stem().unwrap().to_string_lossy().into_owned();
                (name, serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap())
            })
            .collect();
        found.sort_by(|a, b| a.0.cmp(&b.0));
        found
    }

    #[test]
    fn every_server_fixture_is_exactly_what_the_relay_writes() {
        let all = fixtures("server");
        let names: Vec<&str> = all.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(names, ["chat", "error", "joined", "left", "pong", "signal", "state", "welcome"]);
        for (name, fixture) in all {
            let parsed: Envelope<ServerMessage> = serde_json::from_value(fixture.clone()).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(parsed.v, PROTOCOL_VERSION);
            assert_eq!(fixture["type"], name.as_str());
            let written: Value = serde_json::from_str(&parsed.msg.encode()).unwrap();
            assert_eq!(written, fixture, "{name}");
        }
    }

    #[test]
    fn every_client_fixture_is_understood() {
        let all = fixtures("client");
        let names: Vec<&str> = all.iter().map(|(name, _)| name.as_str()).collect();
        assert_eq!(names, ["chat", "join", "ping", "signal", "state"]);
        for (name, fixture) in all {
            let parsed: Envelope<ClientMessage> = serde_json::from_value(fixture.clone()).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(fixture["type"], name.as_str());
            if let ClientMessage::State(state) = &parsed.msg {
                assert_eq!(state.validate(), Ok(()));
            }
            let written = serde_json::to_value(&parsed).unwrap();
            assert_eq!(written, fixture, "{name}");
        }
    }

    fn state() -> RiderState {
        RiderState {
            route: "loop".into(),
            distance_m: 10.0,
            direction: 1,
            speed_mps: 8.0,
            power_w: 200,
            cadence_rpm: 90,
            heart_rate_bpm: None,
            paused: false,
        }
    }

    #[test]
    fn heart_rate_may_be_left_out() {
        let text = r#"{"route":"loop","distanceM":1,"direction":-1,"speedMps":0,"powerW":0,"cadenceRpm":0,"paused":true}"#;
        let parsed: RiderState = serde_json::from_str(text).unwrap();
        assert_eq!(parsed.heart_rate_bpm, None);
        assert_eq!(parsed.validate(), Ok(()));
    }

    #[test]
    fn values_no_road_could_produce_are_refused() {
        type Spoil = Box<dyn Fn(&mut RiderState)>;
        let bad: Vec<Spoil> = vec![
            Box::new(|s| s.route = String::new()),
            Box::new(|s| s.route = "Loop".into()),
            Box::new(|s| s.route = "a".repeat(33)),
            Box::new(|s| s.route = "loop/../x".into()),
            Box::new(|s| s.distance_m = -0.1),
            Box::new(|s| s.distance_m = f64::NAN),
            Box::new(|s| s.distance_m = 2_000_000.0),
            Box::new(|s| s.direction = 0),
            Box::new(|s| s.direction = 2),
            Box::new(|s| s.speed_mps = -1.0),
            Box::new(|s| s.speed_mps = f64::INFINITY),
            Box::new(|s| s.speed_mps = 61.0),
            Box::new(|s| s.power_w = 3001),
            Box::new(|s| s.cadence_rpm = 301),
            Box::new(|s| s.heart_rate_bpm = Some(261)),
        ];
        for (index, spoil) in bad.iter().enumerate() {
            let mut spoilt = state();
            spoil(&mut spoilt);
            assert!(spoilt.validate().is_err(), "case {index}");
        }
        assert_eq!(state().validate(), Ok(()));
    }
}
