# Bridge protocol, version 1

The game talks to the bridge over a WebSocket at `ws://127.0.0.1:8765`. Every frame is one JSON
object. The JSON Schema in [`protocol/schema/v1/protocol.schema.json`](../protocol/schema/v1/protocol.schema.json)
is the source of truth, and [`protocol/fixtures/v1`](../protocol/fixtures/v1) has an example of every
message. Tests on both sides check the Rust types, the TypeScript types and this document against them.

## Rules

- Every message has `"v": 1` and a `"type"`.
- Every message from the client has an `"id"`: a string the client chooses, unique per connection.
- The bridge answers each client message with exactly one `ack` or one `error` carrying that id as
  `"replyTo"`. The exception is `hello`, which is answered with `welcome`.
- The bridge also pushes messages nobody asked for: `telemetry`, `state` and the device events.
- The bridge only accepts connections from this machine. A web page served from another site is refused.

## Handshake

1. The client connects and sends `hello` with the protocol versions it understands.
2. The bridge answers `welcome` with the version it will speak and the full state. From here on it
   pushes telemetry and events.
3. If the bridge speaks none of the client's versions it answers `error` with code
   `unsupportedVersion` and closes the connection. A client that gets a `welcome` with a version it
   does not know must stop as well.

Anything sent before `hello` gets an `error` with code `badRequest`. Nothing is pushed before `hello`.

A later, incompatible protocol gets a new version number. A message whose `v` is not 1 is answered
with `unsupportedVersion`.

## Client to bridge

| Type | Fields | Meaning |
|---|---|---|
| `hello` | `client`, `protocolVersions` | Starts the handshake. |
| `getState` | | Asks for the state. Answered with `state`, then `ack`. |
| `scanDevices` | `durationMs` (optional, 1000 to 30000, default 8000) | Scans for trainers and sensors. Found devices appear in the state. |
| `connectDevice` | `deviceId` | Connects a device and remembers it for next time. |
| `disconnectDevice` | `deviceId` | Disconnects a device and forgets it. |
| `setSource` | `metric`, `deviceId` (or `null` for automatic) | Chooses which device supplies a metric. |
| `setErgTarget` | `watts` (0 to 2000) | ERG mode: the trainer holds this power whatever the cadence. |
| `setSimulation` | `gradePct`, `windMps`, `crr`, `cda` | Simulation mode: the trainer resists as that road would. |
| `setSimulatorMode` | `enabled` | Connects or removes the simulated devices. |
| `setSimulatorInput` | `powerW`, `cadenceRpm` (both optional) | Sets what the simulated rider is doing. |

`metric` is one of `power`, `cadence`, `heartRate`, `speed`, `control`.

## Bridge to client

| Type | Fields | Meaning |
|---|---|---|
| `welcome` | `replyTo`, `protocolVersion`, `bridgeVersion`, `state` | The handshake succeeded. |
| `ack` | `replyTo` | The command took effect. |
| `error` | `replyTo` (or `null`), `code`, `message` | A command failed, or the bridge reports a problem of its own. |
| `telemetry` | `t`, `powerW`, `cadenceRpm`, `heartRateBpm`, `speedKph`, `devices` | Live rider data, four times per second. |
| `state` | `state` | The full state, sent whenever anything in it changes. |
| `deviceConnected` | `device` | A device finished connecting. |
| `deviceLost` | `deviceId`, `reconnecting` | A connection dropped. The bridge keeps trying to get it back. |
| `controlGranted` | `deviceId` | The trainer accepted the bridge as its controller. |

### Telemetry

`t` is milliseconds since the Unix epoch. Each value is a number, or `null` when no device has
supplied a fresh one: a sensor that has been silent for three seconds reads `null` rather than
staying at its last number. `speedKph` is what the device reports; the game computes its own speed
from power. `devices` lists the status of every known device.

### State

| Field | Meaning |
|---|---|
| `simulatorMode` | The simulated devices are in use. |
| `scanning` | A scan is running. |
| `devices` | Every known device: `id`, `name`, `kind` (`ble` or `simulated`), `rssi`, `services`, `status`, `remembered`. |
| `sources` | The device currently supplying each metric, or `null`. |
| `sourceOverrides` | The user's explicit choices; `null` means automatic. |
| `control` | Trainer control: `deviceId`, `granted`, `mode` (`none`, `erg`, `simulation`), `ergWatts`, `simulation`. |
| `capabilities` | What the trainer can do: `erg`, `simulation`, `powerMinW`, `powerMaxW`. `null` without a trainer. |

Device `status` is `discovered`, `connecting`, `connected` or `reconnecting`. Device `services`
are `ftms` (smart trainer), `cyclingPower`, `heartRate` and `csc` (speed and cadence).

Without an override, each metric comes from the first connected device that offers it, in this order:

| Metric | Order |
|---|---|
| Power | power meter, trainer |
| Cadence | speed and cadence sensor, power meter, trainer |
| Heart rate | heart-rate strap, trainer |
| Speed | trainer, speed and cadence sensor |
| Control | trainer |

### Error codes

| Code | Meaning |
|---|---|
| `unsupportedVersion` | The protocol version is not one this bridge speaks. |
| `badRequest` | The message is not valid: not JSON, unknown type, missing field, value out of range, or sent before `hello`. |
| `unknownDevice` | No such device. |
| `notConnected` | No connected device can do this, for example no trainer for `setErgTarget`. |
| `unsupported` | The trainer does not support this mode. |
| `controlDenied` | The trainer refused to hand over control. |
| `timeout` | The trainer did not answer within two seconds. |
| `bluetoothUnavailable` | Bluetooth is off, missing, or not permitted. See [Bluetooth permissions](bluetooth-permissions.md). |
| `internal` | Something else went wrong; `message` says what. |

## Behaviour worth knowing

- **Reconnect.** When a device drops, the bridge sends `deviceLost` with `reconnecting: true` and
  retries after 1, 2, 4 and 8 seconds, then every 10 seconds, until it is back or the client
  disconnects it. Remembered devices are reconnected the same way when the bridge starts.
- **Targets survive a reconnect.** A trainer forgets its target when the connection drops. Once it is
  back, the bridge requests control and sends the last ERG target or simulation again by itself.
- **Bursts.** Commands to the trainer are written one at a time. If several arrive while one is in
  flight, only the newest is written; the ones it replaced are acknowledged.
- **Simulated devices** have ids starting with `sim:`. They exist only while simulator mode is on
  and are never remembered.
