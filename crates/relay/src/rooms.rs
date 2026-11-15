//! Who is in which room, and what each connection still has to be sent.
//!
//! Nothing here waits: every operation is a short stretch under one lock, and delivery is a push
//! into the receiving connection's outbox, which that connection's task empties when it can.

use std::collections::{HashMap, VecDeque};
use std::hash::{BuildHasher, Hasher, RandomState};
use std::sync::{Arc, Mutex};

use serde_json::Value;
use tokio::sync::Notify;
use tokio_tungstenite::tungstenite::{Message, Utf8Bytes};

use crate::wire::{ErrorCode, MAX_ROOM_RIDERS, Rider, RiderState, ServerMessage, StampedState};

/// Messages that may wait for one connection before it is given up on as not reading. Joins,
/// leaves, chat and signalling must not be lost, so they queue; a client that lets this many pile
/// up is gone or stuck.
pub const MAX_QUEUED_EVENTS: usize = 256;

/// What one connection still has to be sent.
#[derive(Default)]
pub struct Outbox {
    inner: Mutex<Pending>,
    wake: Notify,
}

#[derive(Default)]
struct Pending {
    /// Sent in order, none skipped.
    events: VecDeque<Message>,
    /// The newest unsent state of each other rider. A newer one replaces it, so a slow connection
    /// gets fewer, fresher states instead of a growing queue of old ones.
    states: Vec<(Arc<str>, Utf8Bytes)>,
    overflowed: bool,
}

/// Everything waiting in an outbox, taken out in one go.
pub struct Batch {
    pub frames: Vec<Message>,
    /// The connection fell too far behind and must be closed.
    pub overflowed: bool,
}

impl Outbox {
    pub fn push(&self, message: &ServerMessage) {
        self.push_frame(Message::Text(message.encode().into()));
    }

    pub fn push_frame(&self, frame: Message) {
        {
            let mut pending = self.inner.lock().expect("outbox lock");
            if pending.events.len() >= MAX_QUEUED_EVENTS {
                pending.overflowed = true;
            } else {
                pending.events.push_back(frame);
            }
        }
        self.wake.notify_one();
    }

    fn push_state(&self, from: &Arc<str>, text: Utf8Bytes) {
        {
            let mut pending = self.inner.lock().expect("outbox lock");
            match pending.states.iter_mut().find(|(id, _)| id == from) {
                Some(slot) => slot.1 = text,
                None => pending.states.push((from.clone(), text)),
            }
        }
        self.wake.notify_one();
    }

    /// Forgets the unsent state of a rider who has left, so it cannot arrive after their `left`.
    fn drop_state(&self, from: &str) {
        self.inner.lock().expect("outbox lock").states.retain(|(id, _)| &**id != from);
    }

    /// Takes everything waiting: the events in order, then the states.
    pub fn take(&self) -> Batch {
        let mut pending = self.inner.lock().expect("outbox lock");
        let mut frames: Vec<Message> = pending.events.drain(..).collect();
        frames.extend(pending.states.drain(..).map(|(_, text)| Message::Text(text)));
        Batch { frames, overflowed: pending.overflowed }
    }

    /// Resolves once something has been pushed since the last time this resolved.
    pub async fn wait(&self) {
        self.wake.notified().await;
    }
}

struct Member {
    id: Arc<str>,
    name: String,
    colour: u8,
    state: Option<StampedState>,
    outbox: Arc<Outbox>,
}

impl Member {
    fn rider(&self) -> Rider {
        Rider { id: self.id.to_string(), name: self.name.clone(), colour: self.colour, state: self.state.clone() }
    }
}

#[derive(Default)]
struct Room {
    members: Vec<Member>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum JoinError {
    RoomFull,
    ServerFull,
}

impl JoinError {
    pub fn code(&self) -> ErrorCode {
        match self {
            Self::RoomFull => ErrorCode::RoomFull,
            Self::ServerFull => ErrorCode::ServerFull,
        }
    }

    pub fn message(&self) -> String {
        match self {
            Self::RoomFull => format!("this room already has {MAX_ROOM_RIDERS} riders"),
            Self::ServerFull => "this relay has no space for another room".to_owned(),
        }
    }
}

/// What a connection keeps after joining.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Seat {
    pub room: String,
    pub id: Arc<str>,
    pub colour: u8,
    /// Riders in the room, this one included.
    pub riders: usize,
}

pub struct Rooms {
    rooms: HashMap<String, Room>,
    max_rooms: usize,
    /// Seeds the rider ids, so they cannot be guessed from one process to the next.
    ids: RandomState,
    issued: u64,
}

impl Rooms {
    pub fn new(max_rooms: usize) -> Self {
        Self { rooms: HashMap::new(), max_rooms, ids: RandomState::new(), issued: 0 }
    }

    #[cfg(test)]
    fn room_count(&self) -> usize {
        self.rooms.len()
    }

    /// An id nobody in `room` has. Ids are the relay's own: a client never chooses one.
    fn new_id(&mut self, room: &str) -> Arc<str> {
        loop {
            self.issued += 1;
            let mut hasher = self.ids.build_hasher();
            hasher.write_u64(self.issued);
            let id = format!("{:08x}", hasher.finish() as u32);
            let taken = self.rooms.get(room).is_some_and(|room| room.members.iter().any(|member| *member.id == *id));
            if !taken {
                return id.into();
            }
        }
    }

    /// Seats a rider in `room` (already normalised), creating it if need be. The newcomer's outbox
    /// gets the `welcome` before anything else from the room; everyone else gets a `joined`.
    pub fn join(&mut self, room: &str, name: String, outbox: Arc<Outbox>, now_ms: u64) -> Result<Seat, JoinError> {
        match self.rooms.get(room) {
            Some(existing) if existing.members.len() >= MAX_ROOM_RIDERS => return Err(JoinError::RoomFull),
            None if self.rooms.len() >= self.max_rooms => return Err(JoinError::ServerFull),
            _ => {}
        }
        let id = self.new_id(room);
        let members = &mut self.rooms.entry(room.to_owned()).or_default().members;
        // The lowest colour nobody in the room wears; there are as many colours as seats.
        let colour = (0..MAX_ROOM_RIDERS as u8)
            .find(|colour| members.iter().all(|member| member.colour != *colour))
            .expect("a room with a free seat has a free colour");

        outbox.push(&ServerMessage::Welcome {
            id: id.to_string(),
            name: name.clone(),
            colour,
            room: room.to_owned(),
            t: now_ms,
            riders: members.iter().map(Member::rider).collect(),
        });
        let newcomer = Member { id: id.clone(), name, colour, state: None, outbox };
        let joined = ServerMessage::Joined { rider: newcomer.rider() };
        for member in members.iter() {
            member.outbox.push(&joined);
        }
        members.push(newcomer);
        Ok(Seat { room: room.to_owned(), id, colour, riders: members.len() })
    }

    /// Removes a rider and tells the rest. An empty room is forgotten. Returns how many remain.
    pub fn leave(&mut self, room: &str, id: &str) -> usize {
        let Some(found) = self.rooms.get_mut(room) else { return 0 };
        let before = found.members.len();
        found.members.retain(|member| &*member.id != id);
        if found.members.len() < before {
            let left = ServerMessage::Left { id: id.to_owned() };
            for member in &found.members {
                member.outbox.drop_state(id);
                member.outbox.push(&left);
            }
        }
        let remaining = found.members.len();
        if remaining == 0 {
            self.rooms.remove(room);
        }
        remaining
    }

    /// Records a rider's state and offers it to everyone else in the room.
    pub fn state(&mut self, room: &str, id: &Arc<str>, state: RiderState, now_ms: u64) {
        let Some(found) = self.rooms.get_mut(room) else { return };
        let stamped = StampedState { t: now_ms, state };
        let text: Utf8Bytes = ServerMessage::State { id: id.to_string(), state: stamped.clone() }.encode().into();
        for member in &mut found.members {
            if member.id == *id {
                member.state = Some(stamped.clone());
            } else {
                member.outbox.push_state(id, text.clone());
            }
        }
    }

    /// Sends a chat line to the whole room, the sender included: the echo is the sender's proof
    /// that it went out, and carries the text as everyone else sees it.
    pub fn chat(&self, room: &str, id: &str, text: String, now_ms: u64) {
        let Some(found) = self.rooms.get(room) else { return };
        let frame = Message::Text(ServerMessage::Chat { id: id.to_owned(), t: now_ms, text }.encode().into());
        for member in &found.members {
            member.outbox.push_frame(frame.clone());
        }
    }

    /// Passes signalling data to one other rider of the same room. `false` if there is no such rider.
    pub fn signal(&self, room: &str, from: &str, to: &str, data: Value) -> bool {
        let target = self.rooms.get(room).and_then(|room| room.members.iter().find(|member| &*member.id == to));
        let Some(target) = target else { return false };
        target.outbox.push(&ServerMessage::Signal { from: from.to_owned(), data });
        true
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn drain(outbox: &Outbox) -> Vec<Value> {
        outbox
            .take()
            .frames
            .into_iter()
            .map(|frame| match frame {
                Message::Text(text) => serde_json::from_str(text.as_str()).unwrap(),
                other => panic!("unexpected frame {other:?}"),
            })
            .collect()
    }

    fn state(distance_m: f64) -> RiderState {
        RiderState {
            route: "loop".into(),
            distance_m,
            direction: 1,
            speed_mps: 8.0,
            power_w: 200,
            cadence_rpm: 90,
            heart_rate_bpm: Some(140),
            paused: false,
        }
    }

    fn seat(rooms: &mut Rooms, room: &str, name: &str) -> (Seat, Arc<Outbox>) {
        let outbox = Arc::new(Outbox::default());
        let seat = rooms.join(room, name.to_owned(), outbox.clone(), 1000).unwrap();
        (seat, outbox)
    }

    #[test]
    fn a_newcomer_gets_the_roster_and_the_others_hear_of_it() {
        let mut rooms = Rooms::new(4);
        let (first, first_out) = seat(&mut rooms, "ABCD", "Mila");
        assert_eq!(drain(&first_out), [json!({"v": 1, "type": "welcome", "id": &*first.id, "name": "Mila", "colour": 0, "room": "ABCD", "t": 1000, "riders": []})]);
        rooms.state("ABCD", &first.id, state(50.0), 1500);

        let (second, second_out) = seat(&mut rooms, "ABCD", "Jonas");
        assert_ne!(first.id, second.id);
        assert_eq!((second.colour, second.riders), (1, 2));
        let welcome = &drain(&second_out)[0];
        assert_eq!(welcome["riders"][0]["id"], &*first.id);
        assert_eq!(welcome["riders"][0]["name"], "Mila");
        assert_eq!(welcome["riders"][0]["state"]["t"], 1500);
        assert_eq!(welcome["riders"][0]["state"]["distanceM"], 50.0);
        assert_eq!(
            drain(&first_out),
            [json!({"v": 1, "type": "joined", "rider": {"id": &*second.id, "name": "Jonas", "colour": 1, "state": null}})]
        );
    }

    #[test]
    fn only_the_newest_unsent_state_of_each_rider_is_kept() {
        let mut rooms = Rooms::new(4);
        let (a, a_out) = seat(&mut rooms, "ABCD", "A");
        let (b, b_out) = seat(&mut rooms, "ABCD", "B");
        let (_c, c_out) = seat(&mut rooms, "ABCD", "C");
        for outbox in [&a_out, &b_out, &c_out] {
            drain(outbox);
        }
        for step in 0..50 {
            rooms.state("ABCD", &a.id, state(f64::from(step)), 2000 + step as u64);
        }
        rooms.state("ABCD", &b.id, state(7.0), 3000);

        let to_c = drain(&c_out);
        assert_eq!(to_c.len(), 2, "one state per other rider, however many were sent");
        assert_eq!((to_c[0]["id"].as_str(), to_c[0]["distanceM"].as_f64()), (Some(&*a.id), Some(49.0)));
        assert_eq!((to_c[1]["id"].as_str(), to_c[1]["t"].as_u64()), (Some(&*b.id), Some(3000)));
        assert_eq!(drain(&a_out).len(), 1, "a rider is not sent their own state");
    }

    #[test]
    fn leaving_tells_the_rest_frees_the_colour_and_forgets_empty_rooms() {
        let mut rooms = Rooms::new(4);
        let (a, a_out) = seat(&mut rooms, "ABCD", "A");
        let (b, b_out) = seat(&mut rooms, "ABCD", "B");
        drain(&a_out);
        drain(&b_out);
        // A state of A's that B has not been sent yet must not arrive after A has left.
        rooms.state("ABCD", &a.id, state(1.0), 2000);
        assert_eq!(rooms.leave("ABCD", &a.id), 1);
        assert_eq!(drain(&b_out), [json!({"v": 1, "type": "left", "id": &*a.id})]);

        let (c, _) = seat(&mut rooms, "ABCD", "C");
        assert_eq!(c.colour, 0, "the colour A wore is free again");
        assert_eq!(rooms.leave("ABCD", &b.id), 1);
        assert_eq!(rooms.leave("ABCD", &c.id), 0);
        assert_eq!(rooms.room_count(), 0);
        assert_eq!(rooms.leave("ABCD", &c.id), 0, "leaving twice is harmless");
    }

    #[test]
    fn rooms_and_seats_are_capped() {
        let mut rooms = Rooms::new(2);
        let mut seats = Vec::new();
        for n in 0..MAX_ROOM_RIDERS {
            seats.push(seat(&mut rooms, "FULL", &format!("R{n}")));
        }
        let mut colours: Vec<u8> = seats.iter().map(|(seat, _)| seat.colour).collect();
        colours.sort_unstable();
        assert_eq!(colours, (0..16).collect::<Vec<u8>>(), "every rider has a colour of their own");
        let outbox = Arc::new(Outbox::default());
        assert_eq!(rooms.join("FULL", "late".into(), outbox.clone(), 0), Err(JoinError::RoomFull));
        assert!(drain(&outbox).is_empty(), "a refused rider is told nothing about the room");

        seat(&mut rooms, "OTHER", "x");
        assert_eq!(rooms.join("THIRD", "y".into(), outbox, 0), Err(JoinError::ServerFull));
    }

    #[test]
    fn chat_reaches_the_whole_room_and_signals_only_their_addressee() {
        let mut rooms = Rooms::new(4);
        let (a, a_out) = seat(&mut rooms, "ABCD", "A");
        let (b, b_out) = seat(&mut rooms, "ABCD", "B");
        let (_c, c_out) = seat(&mut rooms, "ABCD", "C");
        let (elsewhere, elsewhere_out) = seat(&mut rooms, "WXYZ", "E");
        for outbox in [&a_out, &b_out, &c_out, &elsewhere_out] {
            drain(outbox);
        }

        rooms.chat("ABCD", &a.id, "hello".into(), 5000);
        let line = json!({"v": 1, "type": "chat", "id": &*a.id, "t": 5000, "text": "hello"});
        for outbox in [&a_out, &b_out, &c_out] {
            assert_eq!(drain(outbox), std::slice::from_ref(&line));
        }
        assert!(drain(&elsewhere_out).is_empty());

        assert!(rooms.signal("ABCD", &a.id, &b.id, json!({"kind": "offer", "sdp": "x"})));
        assert_eq!(drain(&b_out), [json!({"v": 1, "type": "signal", "from": &*a.id, "data": {"kind": "offer", "sdp": "x"}})]);
        assert!(drain(&c_out).is_empty());
        assert!(!rooms.signal("ABCD", &a.id, &elsewhere.id, json!(1)), "riders of other rooms cannot be reached");
        assert!(!rooms.signal("ABCD", &a.id, "nobody", json!(1)));
        assert!(drain(&elsewhere_out).is_empty());
    }

    #[test]
    fn an_outbox_that_is_never_emptied_overflows_instead_of_growing() {
        let outbox = Outbox::default();
        for _ in 0..MAX_QUEUED_EVENTS + 10 {
            outbox.push(&ServerMessage::Pong { t: 0 });
        }
        let batch = outbox.take();
        assert_eq!(batch.frames.len(), MAX_QUEUED_EVENTS);
        assert!(batch.overflowed);
    }
}
