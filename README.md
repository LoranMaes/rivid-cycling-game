# Caldera

An indoor cycling game: ride a photorealistic world on a smart trainer. "Caldera" is a working name;
it lives in `client/src/brand/brand.ts`.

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
pnpm world:build    # builds the island from elevation data (about 90 seconds)
```

The world and the assets are not in the repository; these two commands rebuild them.

## Run

| Command | What it does |
|---|---|
| `pnpm dev:sim` | Starts the bridge with a simulated trainer and heart-rate strap, and opens the client. No hardware needed. |
| `pnpm dev` | The same with real Bluetooth devices. |
| `pnpm scan` | Lists the fitness devices in Bluetooth range and exits. Use it to check Bluetooth access. |
| `pnpm world:build` | Rebuilds the island in `client/public/world/`. |
| `pnpm assets:fetch` | Downloads and prepares the sky and materials in `client/public/assets/`. |
| `pnpm shots` | Captures the review viewpoints into `docs/look/`. Needs the dev server running. |
| `pnpm flow` | Captures every step from start-up to riding into `docs/flow/`. Needs the dev server and a bridge started with `--no-ble` and without `--sim`. |
| `pnpm test` | Runs the Rust and client tests. |
| `pnpm lint` | Runs clippy and the TypeScript type check. |

The first start compiles the bridge, which takes a minute.

On the start screen, choose a route and press **Start riding**. Power from the trainer (or the
simulator) moves you along the road, and the road's gradient is sent back to the trainer. The loop
is ridden round and round; the climb up and back down. Esc leaves the ride.
`http://localhost:5173/?ride&route=climb` opens a ride directly (`route=loop` for the loop, `s=4000`
to start 4 km along it).

The ride is drawn at up to 1.5 times the window's size in pixels. If frames fall below 45 a second
the resolution comes down in steps, and goes back up when there is room.

Leaving a ride after more than a few seconds shows its totals, with a button to save it as a .FIT file
for Garmin Connect or Strava. Your weight, bike weight and FTP are set under the profile button on the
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
