# Cycling Game

An indoor cycling game: ride a photorealistic world on a smart trainer. Working title.

This repository currently holds the trainer side: a bridge that talks to the trainer and sensors
over Bluetooth, and a web client with a Devices screen and a developer overlay. The world comes next.

## Prerequisites

- [Rust](https://rustup.rs) (stable)
- Node 22 or newer, and [pnpm](https://pnpm.io)
- Chrome

```sh
pnpm install
```

## Run

| Command | What it does |
|---|---|
| `pnpm dev:sim` | Starts the bridge with a simulated trainer and heart-rate strap, and opens the client. No hardware needed. |
| `pnpm dev` | The same with real Bluetooth devices. |
| `pnpm scan` | Lists the fitness devices in Bluetooth range and exits. Use it to check Bluetooth access. |
| `pnpm test` | Runs the Rust and client tests. |
| `pnpm lint` | Runs clippy and the TypeScript type check. |

The first start compiles the bridge, which takes a minute.

In the client, press the backquote key (`` ` ``) to open the developer overlay: raw sensor values,
sliders for the ERG target and the gradient, and a physics check.

On macOS the app that starts the bridge needs Bluetooth permission. See
[docs/bluetooth-permissions.md](docs/bluetooth-permissions.md).

## Layout

| Path | What it is |
|---|---|
| `protocol/` | JSON Schema and example messages for the bridge protocol. The source of truth. |
| `crates/trainer-core/` | Rust library: Bluetooth, GATT parsing, trainer control, simulator. |
| `crates/bridge/` | Rust program: a WebSocket server on `127.0.0.1:8765` around `trainer-core`. |
| `client/` | The game client: Vite, TypeScript, Preact. |
| `docs/` | Design, plans, protocol description, architecture, licences. |

## Documents

- [Architecture](docs/architecture.md)
- [Protocol](docs/protocol.md)
- [Bluetooth permissions](docs/bluetooth-permissions.md)
- [Licences](docs/licenses.md)
- [First trainer test](docs/checkpoint-1.md)
- [Design of the free ride MVP](docs/superpowers/specs/2026-11-15-free-ride-mvp-design.md)
