# Rivid

An indoor cycling game: ride a photorealistic world on a smart trainer. "Rivid" (ride, vivid) is a
working name; it lives in `client/src/brand/brand.ts`. It has not been checked against trademarks.

This repository holds the trainer side (a bridge that talks to the trainer and sensors over
Bluetooth) and a web client with a start screen, a Devices screen, a developer overlay, and the
world: a volcanic island 14 km across with two roads to ride from the trainer or the simulator.

- **Coastal loop**: 9.3 km round, close to level (within 2% for nine tenths of it, 3.5% at most).
- **Volcano climb**: 8.5 km from the loop to the crater rim, 568 m up at 6.7% on average and 9.5% at
  most, with six hairpins. At the top the rider turns round and descends.

## Prerequisites

- [Rust](https://rustup.rs) (stable)
- Node 22 or newer, and [pnpm](https://pnpm.io)
- Chrome
- [uv](https://docs.astral.sh/uv/), to run the Python tools that build the world

```sh
pnpm install
pnpm assets:fetch   # downloads the sky and the scanned materials (about 120 MB, once)
pnpm assets:models  # downloads the scanned plants (about 40 MB, once; the first run compiles a small library, so it needs a C++ compiler)
pnpm assets:riders  # builds the rider and the bike (the first run downloads about 500 MB of tools, then about 30 seconds)
pnpm world:build    # builds the island from elevation data (about 4 minutes)
pnpm world:flora    # places the plants on the island (about 40 seconds; after world:build)
```

The world and the assets are not in the repository; these commands rebuild them. Without the two
plant commands the island is simply bare, and without the riders command bike and riders are
drawn as plain stand-in shapes.

## Run

| Command | What it does |
|---|---|
| `pnpm dev:sim` | Starts the bridge with a simulated trainer and heart-rate strap, and opens the client. No hardware needed. |
| `pnpm dev` | The same with real Bluetooth devices. |
| `pnpm scan` | Lists the fitness devices in Bluetooth range and exits. Use it to check Bluetooth access. |
| `pnpm world:build` | Rebuilds the island in `client/public/world/`. |
| `pnpm assets:fetch` | Downloads and prepares the sky and materials in `client/public/assets/`. |
| `pnpm assets:models` | Downloads the scanned plants and prepares them in `client/public/assets/flora/`. |
| `pnpm assets:riders` | Builds the rider's body, kit and bike into `client/public/assets/riders/`. |
| `pnpm world:flora` | Places the plants on the island. Run it again after every `pnpm world:build`. |
| `pnpm shots` | Captures the review viewpoints into `docs/look/`. Needs the dev server running. |
| `pnpm --filter client footage` | Records the loops of riding that play behind the start screen, from the game, into `client/public/brand/routes/`. Needs the dev server. |
| `pnpm --filter client demo` | Records a demo video of the whole flow into `docs/demo/demo.mp4`. Needs the dev server and a bridge started with `--no-ble` and without `--sim`. |
| `pnpm flow` | Captures every step from start-up to riding into `docs/flow/`. Needs the dev server and a bridge started with `--no-ble` and without `--sim`. |
| `pnpm desktop:build` | Builds the desktop app (`desktop/dist/mac-arm64/Rivid.app`, a .dmg and a .zip), with the bridge inside. See [docs/desktop.md](docs/desktop.md). |
| `pnpm desktop:smoke` | Starts the packaged app and checks that it loads the game, reaches its bridge and draws the world. |
| `cargo run -p relay` | The relay for riding together (port 8787). See [docs/multiplayer.md](docs/multiplayer.md). |
| `pnpm test` | Runs the Rust and client tests. |
| `pnpm lint` | Runs clippy and the TypeScript type check. |

The first start compiles the bridge, which takes a minute.

On the start screen, choose a route and press **Start riding**. Power from the trainer (or the
simulator) moves you along the road, and the road's gradient is sent back to the trainer. The loop
is ridden round and round; the climb up and back down.
`http://localhost:5173/?ride&route=climb` opens a ride directly (`route=loop` for the loop, `s=4000`
to start 4 km along it).

Coming up to the junction on the loop you are asked whether to turn onto the climb: right arrow to
turn, left to stay, or click. At the bottom of the climb you are back on the loop.

The ride pauses three seconds after you stop, and waits for your first pedal stroke at the start.
**Esc** pauses it yourself and opens a menu: the ride so far, and Carry on, Save and finish, or
Discard ride. **M** switches the map between the road ahead and the whole route.

Sound and music are made as you ride (wind, tyres, chain and freewheel, sea, birds, rain, and an
ambient score that follows your effort); nothing is recorded. Their volumes, and what of your own
bike is in view, are under **Settings, Display**.

### Riding together

Riders who share a room code see each other on the road and on the map, and can talk: voice is by
distance, so you hear the riders near you. It needs the relay, a small server:

```sh
cargo run -p relay            # on this computer, port 8787
```

On the start screen choose **New room** and pass the code on, or type a code and **Join**. A link
works too: `http://localhost:5173/?room=K7QF2M` (add `&relay=ws://127.0.0.1:9000` for a
relay on another port of this computer; a relay elsewhere is set when building, with
`VITE_RELAY_URL=wss://your.host`). See [docs/multiplayer.md](docs/multiplayer.md) for the protocol, privacy notes and what
hosting a relay for friends needs.

The island keeps the real time and weather of the place it is modelled on, Fogo in Cape Verde
(UTC-1): the sun sets there when it sets there, and after dark you ride by moonlight and a lamp
that comes on by itself. Cloud, rain and wind come from Open-Meteo for the island's coordinates.
**Settings, Display** fixes a time of day or a kind of weather instead, chooses what of your own
bike is in view (handlebars and hands, bare arms, the bike alone, or nothing), sets the volume of
sound and music, and the picture quality: Sharpest, Balanced or Fastest. Whatever the choice, if
frames fall below 45 a second the resolution comes down in steps, and goes back up when there is
room.

Leaving a ride after more than a few seconds shows its totals, with a button to save it as a .FIT file
for Garmin Connect or Strava. The file carries positions (the island is placed in open Atlantic,
west of Cape Verde), so the ride shows a map there. The same screen offers a picture of the ride on
the island's map, a title and a description to post with it. Your weight, bike weight and FTP are set under the profile button on the
start screen and stay on this computer.

Press the backquote key (`` ` ``) to open the developer overlay: raw sensor values, sliders for the
ERG target, the gradient and the simulator's power, and a physics check.

`http://localhost:5173/?world&s=300&az=205` shows the world alone from a fixed point, for judging
the look: `s` is metres along the road, `az` a compass bearing, and the arrow keys move and turn.

On macOS the app that starts the bridge needs Bluetooth permission. See
[docs/bluetooth-permissions.md](docs/bluetooth-permissions.md).

## Layout

| Path | What it is |
|---|---|
| `protocol/` | JSON Schema and example messages for the bridge protocol. The source of truth. |
| `crates/trainer-core/` | Rust library: Bluetooth, GATT parsing, trainer control, simulator. |
| `crates/bridge/` | Rust program: a WebSocket server on `127.0.0.1:8765` around `trainer-core`. |
| `client/` | The game client: Vite, TypeScript, Preact, three.js. |
| `tools/` | Python tools that build the island and fetch the assets. |
| `docs/` | Design, plans, protocol description, architecture, licences. |

## Documents

- [Architecture](docs/architecture.md)
- [Protocol](docs/protocol.md)
- [Bluetooth permissions](docs/bluetooth-permissions.md)
- [Licences](docs/licenses.md)
- [First trainer test](docs/checkpoint-1.md)
- [Design of the free ride MVP](docs/superpowers/specs/2026-11-15-free-ride-mvp-design.md)

## Licence

Rivid's own code and content are released under the [PolyForm Noncommercial License 1.0.0](LICENSE.md):
you may read, run and change it for personal, hobby, research or educational use, but not use it
commercially. All commercial rights stay with Loran Maes. Third-party assets and dependencies keep their
own licences, listed in [docs/licenses.md](docs/licenses.md).
