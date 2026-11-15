# Riding together

Riders who share a **room code** see each other on the road, can chat, and can talk: the closer two
riders are, the louder they hear each other.

```
[client A] --WebSocket JSON--> [relay] <--WebSocket JSON-- [client B]
     \______________ voice, directly (WebRTC) ______________/
```

- **The relay** (`crates/relay`) is a small WebSocket server. It keeps a list of who is in which
  room and passes messages between them. It has no accounts and stores nothing: a room exists while
  someone is in it, and everything is forgotten when the relay stops.
- **The client modules** (`client/src/multiplayer/`) hold a rider's place in a room (`session.ts`),
  work out where to draw the others (`peers.ts`) and run voice (`voice.ts`). They draw nothing and
  have no UI.
- **Voice does not pass through the relay.** The relay only carries the handful of messages two
  browsers need to find each other; the audio then flows between them directly.

Positions are whatever each client reports. Nothing checks them, which is fine for riding with
friends and not enough for racing.

## Run it locally

```sh
cargo run -p relay            # listens on ws://127.0.0.1:8787
pnpm dev:sim                  # the game on http://localhost:5173
```

| Flag | Environment | Default | Meaning |
|---|---|---|---|
| `--port` | `RELAY_PORT` | `8787` | Port to listen on. `0` picks a free one; the "relay ready" log line says which. |
| `--bind` | `RELAY_BIND` | `127.0.0.1` | Address to listen on. The default accepts connections from this machine only. |
| `--allow-origin` | `RELAY_ALLOWED_ORIGINS` | `http://localhost:5173`, `http://127.0.0.1:5173`, `rivid://app` | Web origins that may connect: the Vite dev server and the desktop app. Repeat the flag, or separate with commas. Giving any replaces the whole list. `*` allows every origin. |
| `--max-rooms` | `RELAY_MAX_ROOMS` | `64` | Rooms that may exist at once. |

`RUST_LOG=debug` shows more. Ctrl-C (or a TERM signal) closes every connection with code 1001 and
exits.

### Two browser tabs

There is no UI for this yet. Until there is, a session can be started from the browser's console.
With the relay and the dev server running, open `http://localhost:5173` in two tabs and paste this
into the console of each, with a different name:

```js
const { createSession } = await import("/src/multiplayer/session.ts");
const session = createSession({ url: "ws://127.0.0.1:8787", room: "TEST01", name: "Tab one" });
session.roster.subscribe((riders) => console.log("in the room:", riders));
session.chat.subscribe((lines) => console.log("chat:", lines.at(-1)));
```

Each tab logs the other. `session.sendChat("hello")` in one shows up in both;
`session.send({ route: "loop", distanceM: 1200, direction: 1, speedMps: 8, powerW: 200, cadenceRpm: 90, heartRateBpm: null, paused: false })`
in one changes `session.peers.value` in the other. For voice, click once anywhere in the page (a
browser plays no sound before that) and then:

```js
const { createVoice } = await import("/src/multiplayer/voice.ts");
const voice = createVoice({ session });
await voice.enable(); // asks for the microphone
```

Wear headphones: two tabs on one computer hear each other's speakers.

### Tests

```sh
cargo test -p relay                                # the relay, over real WebSockets
pnpm --filter client exec vitest run src/multiplayer   # the client modules
```

`client/src/multiplayer/relay.e2e.test.ts` starts the real relay binary (`target/debug/relay`) and
drives real sessions against it from Node. It is skipped when the binary has not been built.

## The protocol, version 1

One WebSocket, one JSON object per text frame. Every message carries `"v": 1` and a `"type"`. The
examples below are the files in `crates/relay/fixtures/v1`; the relay, the client and this page are
all tested against them.

A client connects, sends `join`, and gets `welcome`. From then on it sends `state` as it rides and
receives everyone else's. Closing the connection is leaving; there is no message for it. To change
rooms, open a new connection.

Fields the relay does not know are ignored. In particular a client cannot choose or forge a rider
id: ids are the relay's, and every message it passes on carries the id of the connection it came
from.

### Client to relay

**`join`**: enter a room, creating it if it does not exist. Answered with `welcome`, or with an
`error`.

```json
{ "v": 1, "type": "join", "room": "KM7Q2X", "name": "Loran" }
```

- `room`: 4 to 12 letters and digits. Case does not matter (`km7q2x` is the same room).
- `name`: the display name. The relay removes control and invisible characters, turns runs of
  whitespace into one space and cuts it to 24 characters; a name with nothing left becomes "Rider".
  Two riders may have the same name.

**`state`**: where the rider is and what they are doing. At most ten a second.

```json
{
  "v": 1,
  "type": "state",
  "route": "loop",
  "distanceM": 4210.5,
  "direction": 1,
  "speedMps": 9.4,
  "powerW": 212,
  "cadenceRpm": 88,
  "heartRateBpm": 147,
  "paused": false
}
```

| Field | Values | Meaning |
|---|---|---|
| `route` | 1 to 32 of `a-z`, `0-9`, `-`, `_` | The road being ridden: `loop`, `climb`. The relay does not know the roads; the clients must agree on the ids. |
| `distanceM` | 0 to 1 000 000 | Metres from the start of that road. |
| `direction` | `1` or `-1` | Riding out, or riding back. |
| `speedMps` | 0 to 60 | Metres per second. |
| `powerW` | whole number, 0 to 3000 | |
| `cadenceRpm` | whole number, 0 to 300 | |
| `heartRateBpm` | whole number, 0 to 260, or `null`, or left out | `null` without a heart-rate strap. |
| `paused` | `true` or `false` | The rider has stopped. |

A state with a value out of range is refused with `badRequest`. States sent faster than the limit
are dropped without an error: the next one replaces them anyway.

**`chat`**: a line of text for the room.

```json
{ "v": 1, "type": "chat", "text": "Turning onto the climb, anyone coming?" }
```

Cleaned like a name, cut to 200 characters. An empty line is refused.

**`signal`**: data for one other rider of the same room. The relay passes `data` on without looking
at it. Voice uses this to set up calls (see [Voice](#voice)).

```json
{ "v": 1, "type": "signal", "to": "5e0c91aa", "data": { "kind": "offer", "sdp": "v=0\r\no=- 46117317 2 IN IP4 127.0.0.1\r\n" } }
```

`to` must be the id of another rider in the room, or the answer is `unknownRider`.

**`ping`**: answered with `pong`. The client sends one every five seconds, so that a connection
that has died without saying so is noticed.

```json
{ "v": 1, "type": "ping" }
```

### Relay to client

**`welcome`**: the join succeeded.

```json
{
  "v": 1,
  "type": "welcome",
  "id": "9b1d04c7",
  "name": "Loran",
  "colour": 1,
  "room": "KM7Q2X",
  "t": 1794744000000,
  "riders": [
    {
      "id": "5e0c91aa",
      "name": "Mila",
      "colour": 0,
      "state": {
        "t": 1794743999950,
        "route": "climb",
        "distanceM": 1312.25,
        "direction": 1,
        "speedMps": 4.6,
        "powerW": 238,
        "cadenceRpm": 74,
        "heartRateBpm": null,
        "paused": false
      }
    }
  ]
}
```

- `id`: this rider's id, chosen by the relay. A rider who reconnects gets a new one.
- `name`: this rider's name as the others see it, after cleaning.
- `colour`: 0 to 15, the lowest number nobody else in the room has. The clients share a palette of
  sixteen colours; which colours is up to them.
- `room`: the code in the form the relay uses (upper case).
- `t`: the relay's clock, in milliseconds since the Unix epoch.
- `riders`: everyone else in the room, each with the last state they sent (`null` if none yet). The
  state's `t` is when the relay received it.

**`joined`**: someone entered the room.

```json
{ "v": 1, "type": "joined", "rider": { "id": "c41f7e02", "name": "Jonas", "colour": 2, "state": null } }
```

**`left`**: someone left, or their connection was closed.

```json
{ "v": 1, "type": "left", "id": "c41f7e02" }
```

**`state`**: another rider's state, with their id and the relay's time stamp. A rider is never sent
their own.

```json
{
  "v": 1,
  "type": "state",
  "id": "5e0c91aa",
  "t": 1794744000050,
  "route": "climb",
  "distanceM": 1312.75,
  "direction": 1,
  "speedMps": 4.6,
  "powerW": 240,
  "cadenceRpm": 75,
  "heartRateBpm": 151,
  "paused": false
}
```

**`chat`**: a line of chat. It goes to the whole room, the sender included: the echo is the proof
that it went out, and carries the text as everyone else sees it.

```json
{ "v": 1, "type": "chat", "id": "5e0c91aa", "t": 1794744003210, "text": "Turning onto the climb, anyone coming?" }
```

**`signal`**: data from another rider of the room. `from` is set by the relay.

```json
{ "v": 1, "type": "signal", "from": "9b1d04c7", "data": { "kind": "offer", "sdp": "v=0\r\no=- 46117317 2 IN IP4 127.0.0.1\r\n" } }
```

**`pong`**: the answer to `ping`.

```json
{ "v": 1, "type": "pong", "t": 1794744005000 }
```

**`error`**: the relay refused something. `message` is for a developer, not for the screen.

```json
{ "v": 1, "type": "error", "code": "roomFull", "message": "this room already has 16 riders" }
```

| Code | Meaning | Connection |
|---|---|---|
| `badRequest` | Not JSON, no `v`, unknown type, missing field, value out of range, bad room code, empty chat line, binary frame, a `signal` to oneself, or a message other than `signal` over 2 kB. | stays open |
| `unsupportedVersion` | `v` is not 1. | stays open |
| `notJoined` | `state`, `chat` or `signal` before `join`. | stays open |
| `alreadyJoined` | A second `join` on the same connection. | stays open |
| `roomFull` | The room has 16 riders. | stays open |
| `serverFull` | The relay has as many rooms as it allows, and this would be a new one. | stays open |
| `rateLimited` | Chat or signalling faster than allowed: the message is dropped. Too many messages altogether, or too many attempts to join: the relay closes the connection. | see left |
| `unknownRider` | A `signal` to someone who is not in the room. | stays open |

## Limits

| What | Limit | Past it |
|---|---|---|
| Riders in a room | 16 | `roomFull` |
| Rooms | 64 (`--max-rooms`) | `serverFull` |
| Connections | 1024, or 32 per room allowed if that is more | the connection is dropped at once |
| Message size | 16 kB for `signal`, 2 kB for anything else | `badRequest`; over 16 kB the connection is closed (code 1009) |
| `state` | 10 a second (a burst of 5, then 12 a second, to forgive a timer that runs fast) | dropped silently |
| `chat` | 5 at once, then one every 2 seconds | `rateLimited`, dropped |
| `signal` | 300 at once, then 20 a second; and in bytes, 256 kB at once, then 16 kB a second | `rateLimited`, dropped |
| `join` attempts | 5, then one every 5 seconds | `rateLimited`, connection closed |
| All messages together | 400 at once, then 60 a second | `rateLimited`, connection closed |
| Time to join | about 10 seconds after connecting | connection closed (code 1008) |
| Silence | 25 seconds without a frame; the relay pings every 10 seconds and a browser answers by itself | connection closed (code 1008) |
| A client that does not read | 256 messages waiting, or 5 seconds stuck on one write | connection closed (code 1008) |

A slow client never makes the relay queue states. For each connection the relay keeps only the
newest unsent state of every other rider; a newer one replaces it. Joins, leaves, chat and
signalling are queued in order, up to the limit above.

## The client modules

| File | What it is |
|---|---|
| `protocol.ts` | The message types, the limits, and `parseServerMessage`, which checks every field of everything the relay sends before the game sees it. Also `normaliseRoomCode`, `generateRoomCode`, `toWireState`. |
| `session.ts` | `createSession({ url, room, name })`: joins, keeps `status`, `self`, `peers`, `roster` and `chat` as signals, throttles `send(state)`, reconnects with backoff and rejoins, `leave()`. |
| `peers.ts` | Pure functions that turn a peer's last state into where to draw them now. |
| `voice.ts` | `createVoice({ session })`: proximity voice. |

### Where a peer is drawn

A state is a tenth of a second old at best, and states do not arrive evenly. `peers.ts` therefore:

- **carries a rider forward** at their reported speed from their last state. In full for half a
  second; after that the speed falls away over two seconds, so a rider whose connection has dropped
  coasts to a stop rather than riding on for ever. They are never carried more than 1.5 seconds'
  worth of travel;
- **works off disagreements gradually.** When a new state puts a rider somewhere other than where
  they were drawn, about two thirds of the difference is closed every 0.3 seconds. A rider drawn too
  far ahead waits for the truth to catch up; nobody is ever rolled backwards;
- **places instead of sliding** on a first sighting, a change of road, a difference of more than
  20 m, or a gap of more than a second between frames;
- **wraps on a loop and stops at the ends of an open road**, so a rider crossing the start line of
  the loop is a few metres ahead, not a lap behind;
- **fades a silent rider out**: solid for 3 seconds without news, gone at 5. A rider who has paused
  keeps reporting once a second, so they stay.

### Voice

Voice is a mesh: every pair of riders with voice on has a WebRTC connection of its own. That is
simple and needs no media server, and it is fine for a handful of riders. Each connection costs an
audio encoder and an upload, so `createVoice` keeps at most 8 (`maxLinks`); in a fuller room the
riders beyond that are not heard. A room of sixteen all talking needs a media server, which this is
not.

- Nothing happens before `enable()`: no microphone prompt, no connection, no answer to anyone
  else's attempt to connect. The UI must call it from a click.
- Two riders connect only when both have voice on. Of the two, the one whose id sorts first makes
  the offer, so they can never offer at each other at once.
- Each peer's audio goes through a volume control of its own, set from `proximityGain(distanceM)`:
  full volume up to 10 m, falling to silence at 150 m.
- `setMuted(true)` stops this rider's microphone being sent. `disable()` closes every connection
  and releases the microphone.

The messages voice sends through `signal` all carry `"voice": 1`:

| `kind` | Fields | Meaning |
|---|---|---|
| `hello` | `reply` | "I have voice on." Sent to everyone in the room on `enable()`, and to anyone who joins later. `reply: true` marks the answer to someone else's hello. |
| `offer` | `call`, `sdp` | A WebRTC offer. `call` numbers the attempt; answers and candidates for another attempt are dropped. |
| `answer` | `call`, `sdp` | The answer to it. |
| `ice` | `call`, `candidate` | A network address to try. |
| `bye` | | "My end is closed": voice switched off, or no room for another connection. |

## Privacy

What a rider gives away by joining a room, and to whom:

- **To everyone in the room:** the display name, and many times a second the road, position, speed,
  power and cadence. Heart rate is health data and nothing in the room shows it, so the game always
  sends `null` for it; the field stays in the protocol for a later, opt-in use.
- **To the relay:** all of the above, the chat, and the rider's IP address. The relay writes none of
  it to disk. Its log lines carry the rider id and a per-run tag for the room; never the display
  name, the room code, the chat, positions or IP addresses. A proxy in front of it will usually log
  IP addresses of its own accord.
- **Which relay:** the one the build was made for (`VITE_RELAY_URL`), or one on this computer. A
  link can name a relay with `?relay=` only if it is on this computer (`127.0.0.1`, `localhost`),
  so a link passed on cannot send a rider's name and ride to somebody else's server. Development
  builds take any relay from the address.
- **With voice on:** the rider's IP address goes **to every other rider in the room who has voice
  on**. That is how two browsers connect directly, and an IP address gives away roughly where
  someone is. Voice uses no STUN or TURN server unless the build names one in `VITE_ICE_SERVERS`
  (a JSON list, as WebRTC takes it); without one, voice connects riders on the same network only.
  With one, the rider's IP address is sent to that STUN server too. The audio itself is encrypted
  between the two browsers and never reaches the relay. A rider who does not switch voice on
  reveals no address to other riders.
- **On the wire:** `ws://` is not encrypted. That is fine on one machine; over the internet the
  relay must sit behind TLS (`wss://`), see below.

The chat is not stored. Someone who joins later does not see what was said before.

## No accounts: what that means

**Anyone who has the code can join the room**, see everyone in it, read and write chat, and connect
to the voice of those who have it on. There is nothing to prove who someone is: a name is whatever
its owner typed, and two riders can use the same one. There is no way to remove someone from a
room, and no moderation.

A code is therefore a secret shared among friends. `generateRoomCode()` makes six characters from
an alphabet of 31, about 900 million codes, and every guess costs a new connection: a `join` always
lands in some room, and a connection cannot change rooms. That keeps strangers out of a room nobody
has told them about. It does not stop someone determined with many connections, and it does not
help once a code has been posted somewhere public. If a room is spoiled, everyone leaves and meets
under a new code.

Rooms are also free to make: each `join` with an unused code makes one. Someone who opens 64
connections with 64 codes fills the relay, and until they go nobody else can start a room.

What the relay does guard against is being knocked over or abused as a megaphone: sizes, rates,
rooms and connections are all capped (see [Limits](#limits)), text is cleaned, ids cannot be
forged, and the client checks everything the relay sends before using it.

## Hosting it for friends

The relay is one small program with no database. A handful of friends needs:

1. **A machine the others can reach**: the smallest virtual server will do. The relay uses a few
   megabytes of memory. A full room of sixteen moves about half a megabyte a second in total; four
   friends, about 25 kB a second.
2. **TLS in front of it.** A page served over `https://` may only open `wss://` connections, and
   nobody should send their rides over the internet unencrypted. The relay does not do TLS itself.
   Run it on `127.0.0.1` and put a reverse proxy that does (Caddy, nginx) in front, passing
   WebSocket connections through. With Caddy that is the whole configuration:

   ```
   relay.example.com {
       reverse_proxy 127.0.0.1:8787
   }
   ```

   The clients then use `wss://relay.example.com`. The relay pings every 10 seconds, which keeps a
   proxy from closing quiet connections.
3. **The right origins.** Start the relay with the origin the game is served from, and the desktop
   app's if it is used:
   `relay --allow-origin https://ride.example --allow-origin rivid://app`. The origin check stops
   other websites from using the relay through a visitor's browser. It is not a lock: a program
   that is not a browser can claim any origin, or none.
4. **A way to keep it running**: a systemd unit or a container. It exits cleanly on TERM.
5. **For voice, a STUN server, and often a TURN server.** The game names no outside server by
   itself. Two riders at home behind ordinary routers can connect directly once a STUN server tells
   each browser its public address; behind stricter networks (some mobile and company networks,
   carrier-grade NAT) a direct connection is impossible and voice needs a **TURN server** that
   carries the audio. Run coturn next to the relay (it does both) and build the game with
   `VITE_ICE_SERVERS='[{"urls":"stun:turn.example.com:3478"},{"urls":"turn:turn.example.com:3478","username":"...","credential":"..."}]'`.
   A TURN server carries real traffic (around 30 to 50 kbit/s per talking pair) and needs
   credentials that are not baked into a public page.

### What a public deployment would need on top

This relay is built for people who know each other. Opening it to strangers needs, at least:

- **Identity**: accounts, or join tokens signed by something that knows who is asking, so that a
  room can be closed to people who were not invited and a person can be kept out.
- **Moderation**: removing and blocking riders, muting, reporting, and someone to act on reports.
- **Limits per person, not per connection**: the caps here are per connection, and behind a proxy
  the relay sees only the proxy's address. Per-address limits belong in the proxy, or the relay has
  to be taught to trust the proxy's forwarded address.
- **TURN with short-lived credentials** handed out by a server, and the bandwidth to pay for it. Or
  a media server instead of a mesh, which also hides riders' addresses from each other.
- **More than one process**: rooms live in the memory of one relay. Running several needs
  connections for the same room routed to the same one, or shared state.
- **Operations**: monitoring, a health check (there is none; a load balancer can only check that the
  port is open), log retention and a privacy policy that covers names, health data and IP addresses.
- **Checking what clients claim**: positions and power are taken on trust.
