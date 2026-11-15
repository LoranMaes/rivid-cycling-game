# Architecture

```
[Flux S, Assioma, HRM-Pro] --Bluetooth--> [trainer-core (Rust library)]
                                                   |
                                          [bridge (Rust program)] <--WebSocket JSON--> [client (TypeScript)]
```

Game engines and browsers are poor at Bluetooth, so all hardware talk lives outside the game. The
game is a client of a small versioned protocol and never sees a Bluetooth byte.

## trainer-core

A Rust library with no knowledge of WebSockets. A phone app can embed it later and exchange the same
messages in-process, where a separate bridge program cannot run.

- **`gatt`**: parsers and encoders for the Bluetooth characteristics: Fitness Machine (FTMS),
  Cycling Power, Heart Rate, Cycling Speed and Cadence. A truncated packet is an error, never a panic.
- **`transport`**: the `Transport` and `DeviceLink` traits, the seam between the hub and whatever
  carries the bytes. `LazyTransport` lets a slow-starting transport open in the background.
- **`ble`**: `Transport` over real Bluetooth, using btleplug.
- **`sim`**: `Transport` over simulated devices that produce the same bytes as real ones. Simulator
  mode therefore runs the real parsers, control logic and reconnect handling.
- **`hub`**: one actor task that owns every device. It merges their data into one telemetry stream,
  picks the source for each metric, controls the trainer, and reconnects dropped devices. Slow work
  (connecting, scanning, writing to the trainer) runs in helper tasks that report back, so the actor
  never blocks.
- **`wire`**: the protocol's message types.

## bridge

A thin program around the hub: a WebSocket server on `127.0.0.1:8765`, the handshake, turning
messages into hub requests and hub events into messages, and saving the config file (remembered
devices and source choices). It refuses connections from web pages on other sites.

## client

Vite, TypeScript and Preact. Everything that touches the trainer goes through the `TrainerLink`
interface (`client/src/trainer/link.ts`). The only implementation today is the WebSocket one; a
phone build can add an in-process one without touching the rest.

The client owns the ride physics (`client/src/ride/physics.ts`): speed comes from power, gradient,
mass and drag. The trainer's own speed is ignored because it depends on the gear.

## protocol

`protocol/schema/v1/protocol.schema.json` is the single source of truth. The TypeScript types are
generated from it, the Rust types are checked against it, and both sides validate the same fixtures.
See [protocol.md](protocol.md).
