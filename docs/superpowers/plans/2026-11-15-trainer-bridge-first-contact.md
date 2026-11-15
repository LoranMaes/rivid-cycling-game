# Trainer Bridge and First Contact Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One command starts a Rust bridge and a web client in which Loran can connect his Tacx Flux S and HRM-Pro (or simulated devices), see live data, and change resistance with a gradient slider.

**Architecture:** `trainer-core` is a Rust library that speaks Bluetooth GATT through a `Transport` trait with two implementations: real Bluetooth (btleplug) and a simulator that emulates the same GATT bytes. A `Hub` in the library owns devices, telemetry, source priority, trainer control and reconnect. `bridge` is a thin WebSocket server around the Hub. The client (Vite, TypeScript, Preact) reaches it only through a `TrainerLink` interface.

**Tech Stack:** Rust stable (tokio, btleplug, serde, tokio-tungstenite, clap, tracing), TypeScript, Vite, Preact with `@preact/signals`, vitest, Ajv, pnpm workspaces. Use the latest stable version of each and check its current docs for API details.

**Spec:** `docs/superpowers/specs/2026-11-15-free-ride-mvp-design.md` (sections 5, 6, 7, 9, 12 and Checkpoint 1 of section 13). Original bridge scope: `docs/original-prompt-fase1.md`.

**This is plan 1 of 3.** Plan 2 is the look review stretch (world, renderer, ride loop). Plan 3 is the full island, heads-up display, profile, .FIT export. They are written when this one is done.

## Global Constraints

- Code, comments and docs in English.
- Every dependency must allow commercial use. Record anything that is not MIT, Apache-2.0, BSD or ISC in `docs/licenses.md` and stop to ask if it is copyleft or non-commercial.
- Built and tested on macOS only. Do not add macOS-only dependencies to the Rust crates.
- The bridge listens on `127.0.0.1` only.
- Every protocol message carries `"v": 1`.
- Telemetry is sent at 4 Hz.
- Working name for packages and the config folder is `cycling-game`. Do not use "Zwift" in any name.
- Commit after each task with the commit steps shown. End commit messages with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- All timing in `trainer-core` uses `tokio::time`, so tests can run with paused time.

## Review Focus

1. **Trainer drops while a gradient or ERG target is active.** After reconnect the last target must be sent again without the client asking, otherwise resistance is stuck at the trainer's default. Test in Task 5.
2. **Truncated or malformed Bluetooth packets.** A packet shorter than its flags imply must return an error, never panic or read garbage. Tests in Task 1.
3. **Bridge not running, or restarted, while the client is open.** The client shows it is offline, retries, handshakes again, and clears stale numbers. Test in Task 8.
4. **A sensor goes quiet while its link stays up** (strap taken off, trainer idle). Values become empty after 3 s instead of freezing at the last number. Test in Task 4.
5. **A burst of control commands** (dragging the gradient slider). Writes to the trainer are serialised, and the last value always wins. Tests in Task 5 (Hub) and Task 10 (client throttle).

## File Structure

```
Cargo.toml                      workspace
rust-toolchain.toml             stable
package.json                    root scripts: dev, dev:sim, test
pnpm-workspace.yaml
protocol/schema/v1/protocol.schema.json     single source of truth for messages
protocol/fixtures/v1/{client,server,invalid}/*.json
crates/trainer-core/src/
  lib.rs
  gatt/{mod.rs,uuids.rs,heart_rate.rs,cycling_power.rs,csc.rs,ftms.rs}   byte codecs
  wire.rs                       serde types for protocol v1
  transport.rs                  Transport and DeviceLink traits
  sim/{mod.rs,physics.rs,trainer.rs,hrm.rs,power_meter.rs}   virtual GATT devices
  hub/{mod.rs,devices.rs,telemetry.rs,control.rs,reconnect.rs}
  config.rs                     HubConfig
  ble.rs                        btleplug Transport
crates/bridge/src/{lib.rs,main.rs,server.rs,config_file.rs}
crates/bridge/tests/e2e.rs
client/src/trainer/{protocol.gen.ts,link.ts,wsLink.ts}
client/src/ride/physics.ts
client/src/ui/{App.tsx,DevicesScreen.tsx,DevOverlay.tsx,throttle.ts,styles.css}
client/src/main.tsx
client/scripts/gen-protocol.mjs
docs/{protocol.md,architecture.md,bluetooth-permissions.md,licenses.md,checkpoint-1.md}
README.md
```

---

### Task 1: Workspace and GATT byte codecs

**Files:**
- Create: `Cargo.toml`, `rust-toolchain.toml`, `.gitignore` (`target/`, `node_modules/`, `dist/`)
- Create: `crates/trainer-core/Cargo.toml`, `src/lib.rs`, `src/gatt/{mod.rs,uuids.rs,heart_rate.rs,cycling_power.rs,csc.rs,ftms.rs}`
- Test: unit tests inside each `gatt` file

**Interfaces:**
- Produces (all under `trainer_core::gatt`):

```rust
pub enum ParseError { TooShort { expected: usize, actual: usize }, Invalid(&'static str) }
pub struct RevData { pub revolutions: u16, pub event_time_1024: u16 }
pub struct WheelRevData { pub revolutions: u32, pub event_time_1024: u16 }
/// None when no time passed between the two events.
pub fn cadence_rpm(prev: RevData, next: RevData) -> Option<f32>;

pub mod uuids {
    pub const fn uuid16(short: u16) -> Uuid; // 0000xxxx-0000-1000-8000-00805f9b34fb
    // FTMS_SERVICE 0x1826, INDOOR_BIKE_DATA 0x2AD2, FITNESS_MACHINE_FEATURE 0x2ACC,
    // FTMS_CONTROL_POINT 0x2AD9, FTMS_STATUS 0x2ADA, SUPPORTED_POWER_RANGE 0x2AD8,
    // CYCLING_POWER_SERVICE 0x1818, CYCLING_POWER_MEASUREMENT 0x2A63,
    // HEART_RATE_SERVICE 0x180D, HEART_RATE_MEASUREMENT 0x2A37,
    // CSC_SERVICE 0x1816, CSC_MEASUREMENT 0x2A5B
}
pub mod heart_rate {
    pub struct HeartRateMeasurement { pub bpm: u16, pub rr_intervals_s: Vec<f32> }
    pub fn parse(data: &[u8]) -> Result<HeartRateMeasurement, ParseError>;
    pub fn encode(bpm: u8) -> Vec<u8>;
}
pub mod cycling_power {
    pub struct PowerMeasurement { pub power_w: i16, pub crank: Option<RevData> }
    pub fn parse(data: &[u8]) -> Result<PowerMeasurement, ParseError>;
    pub fn encode(power_w: i16, crank: RevData) -> Vec<u8>;
}
pub mod csc {
    pub struct CscMeasurement { pub wheel: Option<WheelRevData>, pub crank: Option<RevData> }
    pub fn parse(data: &[u8]) -> Result<CscMeasurement, ParseError>;
}
pub mod ftms {
    pub struct IndoorBikeData { pub speed_kph: Option<f32>, pub cadence_rpm: Option<f32>,
        pub power_w: Option<i16>, pub heart_rate_bpm: Option<u8>,
        pub distance_m: Option<u32>, pub resistance_level: Option<i16> }
    pub fn parse_indoor_bike_data(data: &[u8]) -> Result<IndoorBikeData, ParseError>;
    pub fn encode_indoor_bike_data(speed_kph: f32, cadence_rpm: f32, power_w: i16) -> Vec<u8>;
    pub struct Features { pub machine: u32, pub target: u32 }
    impl Features { pub fn parse(&[u8]) -> Result<Self, ParseError>; pub fn encode(&self) -> Vec<u8>;
        pub fn supports_power_target(&self) -> bool;   // target bit 3
        pub fn supports_simulation(&self) -> bool; }   // target bit 13
    pub struct PowerRange { pub min_w: i16, pub max_w: i16, pub step_w: u16 }  // parse + encode
    pub enum ControlCommand { RequestControl, Reset, SetTargetPower { watts: i16 },
        SetSimulation { wind_mps: f32, grade_pct: f32, crr: f32, cw: f32 } }
    impl ControlCommand { pub fn encode(&self) -> Vec<u8>; pub fn parse(&[u8]) -> Result<Self, ParseError>;
        pub fn opcode(&self) -> u8; }
    pub fn cw_from_cda(cda: f32) -> f32;   // 0.5 * 1.225 * cda, in kg/m
    pub enum ResultCode { Success, OpCodeNotSupported, InvalidParameter, OperationFailed, ControlNotPermitted }
    pub struct ControlResponse { pub request_opcode: u8, pub result: ResultCode }  // parse + encode
    pub enum MachineStatus { Reset, TargetPowerChanged { watts: i16 }, SimulationParamsChanged,
        ControlPermissionLost, Other(u8) }   // parse
}
```

Field layouts the implementer needs (all little-endian):

- **Heart Rate 0x2A37:** flags u8. Bit 0: value is u16 (else u8). Bit 3: skip u16 energy. Bit 4: RR intervals, u16 each, unit 1/1024 s, to end of packet.
- **Cycling Power 0x2A63:** flags u16, power i16. Then in order, when the bit is set: bit 0 balance u8, bit 2 torque u16, bit 4 wheel data (u32 + u16), bit 5 crank data (u16 revolutions, u16 time in 1/1024 s).
- **CSC 0x2A5B:** flags u8. Bit 0: wheel u32 + u16 time. Bit 1: crank u16 + u16 time.
- **Indoor Bike Data 0x2AD2:** flags u16. Fields in this order: instantaneous speed u16 ×0.01 km/h (present when bit 0 is **clear**), bit 1 average speed u16, bit 2 cadence u16 ×0.5 rpm, bit 3 average cadence u16, bit 4 distance u24 m, bit 5 resistance i16, bit 6 power i16 W, bit 7 average power i16, bit 8 energy (u16, u16, u8), bit 9 heart rate u8, bit 10 metabolic equivalent u8, bit 11 elapsed u16, bit 12 remaining u16.
- **Feature 0x2ACC:** two u32: machine features, target setting features.
- **Control Point 0x2AD9:** `0x00` request control, `0x01` reset, `0x05` target power i16 W, `0x11` simulation: wind i16 ×0.001 m/s, grade i16 ×0.01 %, crr u8 ×0.0001, cw u8 ×0.01 kg/m. Response: `0x80, request opcode, result` with result `0x01` success, `0x02` not supported, `0x03` invalid parameter, `0x04` failed, `0x05` control not permitted.
- **Status 0x2ADA:** `0x01` reset, `0x08` target power changed (i16), `0x12` simulation parameters changed, `0xFF` control permission lost.

- [ ] **Step 1: Install Rust if `cargo` is missing**

Run: `command -v cargo || curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y`
Then: `source "$HOME/.cargo/env" && cargo --version`
Expected: a version line.

- [ ] **Step 2: Create the workspace and an empty `trainer-core` crate, then write the failing tests**

```rust
// heart_rate.rs
assert_eq!(parse(&[0x00, 0x48]).unwrap().bpm, 72);
assert_eq!(parse(&[0x01, 0x2C, 0x01]).unwrap().bpm, 300);
assert_eq!(parse(&[0x10, 0x48, 0x00, 0x04]).unwrap().rr_intervals_s, vec![1.0]);
assert!(matches!(parse(&[0x01, 0x2C]), Err(ParseError::TooShort { .. })));
assert!(matches!(parse(&[]), Err(ParseError::TooShort { .. })));
assert_eq!(parse(&encode(143)).unwrap().bpm, 143);

// cycling_power.rs
let m = parse(&[0x20, 0x00, 0xFA, 0x00, 0x0A, 0x00, 0x00, 0x04]).unwrap();
assert_eq!((m.power_w, m.crank), (250, Some(RevData { revolutions: 10, event_time_1024: 1024 })));
let m = parse(&[0x35, 0x00, 0xFA, 0x00, 0x64, 0x10, 0x00, 0x01, 0, 0, 0, 0x00, 0x08, 0x0A, 0x00, 0x00, 0x04]).unwrap();
assert_eq!((m.power_w, m.crank.unwrap().revolutions), (250, 10));
assert!(matches!(parse(&[0x20, 0x00, 0xFA, 0x00, 0x0A]), Err(ParseError::TooShort { .. })));

// mod.rs
let r = |revolutions, event_time_1024| RevData { revolutions, event_time_1024 };
assert_eq!(cadence_rpm(r(10, 1024), r(12, 2048)), Some(120.0));
assert_eq!(cadence_rpm(r(65535, 65000), r(1, 488)), Some(120.0)); // both counters roll over
assert_eq!(cadence_rpm(r(10, 1024), r(10, 1024)), None);

// csc.rs
let m = parse(&[0x03, 0x64, 0, 0, 0, 0x00, 0x08, 0x0A, 0x00, 0x00, 0x04]).unwrap();
assert_eq!(m.wheel.unwrap().revolutions, 100);
assert_eq!(m.crank.unwrap().event_time_1024, 1024);
assert!(parse(&[0x02, 0x0A, 0x00, 0x00, 0x04]).unwrap().wheel.is_none());

// ftms.rs
let d = parse_indoor_bike_data(&[0x44, 0x00, 0x10, 0x0E, 0xB4, 0x00, 0xC8, 0x00]).unwrap();
assert_eq!((d.speed_kph, d.cadence_rpm, d.power_w), (Some(36.0), Some(90.0), Some(200)));
let d = parse_indoor_bike_data(&[0x45, 0x00, 0xB4, 0x00, 0xC8, 0x00]).unwrap();
assert_eq!((d.speed_kph, d.cadence_rpm, d.power_w), (None, Some(90.0), Some(200)));
let d = parse_indoor_bike_data(&[0x72, 0x02, 0x10, 0x0E, 0x00, 0x0D, 0xE8, 0x03, 0x00, 0x05, 0x00, 0xC8, 0x00, 0x8C]).unwrap();
assert_eq!((d.distance_m, d.resistance_level, d.power_w, d.heart_rate_bpm), (Some(1000), Some(5), Some(200), Some(140)));
assert!(matches!(parse_indoor_bike_data(&[0x44, 0x00, 0x10]), Err(ParseError::TooShort { .. })));
let d = parse_indoor_bike_data(&encode_indoor_bike_data(31.5, 88.0, 215)).unwrap();
assert_eq!((d.speed_kph, d.cadence_rpm, d.power_w), (Some(31.5), Some(88.0), Some(215)));

let f = Features::parse(&[0x02, 0x40, 0, 0, 0x08, 0x20, 0, 0]).unwrap();
assert!(f.supports_power_target() && f.supports_simulation());
let f = Features::parse(&[0x02, 0x40, 0, 0, 0, 0, 0, 0]).unwrap();
assert!(!f.supports_power_target() && !f.supports_simulation());

assert_eq!(ControlCommand::RequestControl.encode(), [0x00]);
assert_eq!(ControlCommand::SetTargetPower { watts: 200 }.encode(), [0x05, 0xC8, 0x00]);
let sim = |grade_pct| ControlCommand::SetSimulation { wind_mps: 0.0, grade_pct, crr: 0.004, cw: cw_from_cda(0.32) };
assert_eq!(sim(4.5).encode(), [0x11, 0x00, 0x00, 0xC2, 0x01, 0x28, 0x14]);
assert_eq!(sim(-3.0).encode()[3..5], [0xD4, 0xFE]);
assert_eq!(ControlCommand::parse(&[0x05, 0xC8, 0x00]).unwrap(), ControlCommand::SetTargetPower { watts: 200 });
let r = ControlResponse::parse(&[0x80, 0x11, 0x05]).unwrap();
assert_eq!((r.request_opcode, r.result), (0x11, ResultCode::ControlNotPermitted));
assert_eq!(MachineStatus::parse(&[0x08, 0xC8, 0x00]).unwrap(), MachineStatus::TargetPowerChanged { watts: 200 });
assert_eq!(MachineStatus::parse(&[0xFF]).unwrap(), MachineStatus::ControlPermissionLost);
let p = PowerRange::parse(&[0x00, 0x00, 0xDC, 0x05, 0x01, 0x00]).unwrap();
assert_eq!((p.min_w, p.max_w, p.step_w), (0, 1500, 1));
```

- [ ] **Step 3: Run the tests and see them fail**

Run: `cargo test -p trainer-core gatt`
Expected: compile errors for the missing items.

- [ ] **Step 4: Implement the codecs to the interfaces and layouts above**

Use one small private byte reader that returns `ParseError::TooShort` when it runs out; no indexing that can panic.

- [ ] **Step 5: Run the tests and see them pass**

Run: `cargo test -p trainer-core gatt && cargo clippy -p trainer-core -- -D warnings`
Expected: all pass, no warnings.

- [ ] **Step 6: Commit**

```bash
git add Cargo.toml Cargo.lock rust-toolchain.toml .gitignore crates/trainer-core
git commit -m "feat(core): workspace and GATT byte codecs"
```

---

### Task 2: Wire protocol v1

**Files:**
- Create: `protocol/schema/v1/protocol.schema.json`, `protocol/fixtures/v1/client/*.json`, `protocol/fixtures/v1/server/*.json`, `protocol/fixtures/v1/invalid/*.json`
- Create: `crates/trainer-core/src/wire.rs`
- Test: `crates/trainer-core/tests/wire_fixtures.rs` (dev-dependency: `jsonschema`)

**Interfaces:**
- Produces: `trainer_core::wire::{Envelope<T>, ClientMessage, ServerMessage, State, Device, DeviceStatus, DeviceKind, ServiceKind, Metric, Sources, ControlState, ControlMode, SimulationParams, Capabilities, Telemetry, DeviceStatusEntry, ErrorCode, PROTOCOL_VERSION}`. JSON is camelCase, tagged by `"type"`. `Envelope<T> { v: u32, #[serde(flatten)] msg: T }`.

Messages. Every message has `v` and `type`. Client commands have a client-chosen string `id`; replies carry it as `replyTo`.

| Client → bridge | Fields besides `v`, `type`, `id` |
|---|---|
| `hello` | `client: string`, `protocolVersions: number[]` |
| `getState` | none |
| `scanDevices` | `durationMs?: integer` 1000 to 30000, default 8000 |
| `connectDevice`, `disconnectDevice` | `deviceId: string` |
| `setSource` | `metric: Metric`, `deviceId: string \| null` (null means automatic) |
| `setErgTarget` | `watts: integer` 0 to 2000 |
| `setSimulation` | `gradePct`, `windMps`, `crr`, `cda`: numbers |
| `setSimulatorMode` | `enabled: boolean` |
| `setSimulatorInput` | `powerW?: number`, `cadenceRpm?: number` |

| Bridge → client | Fields besides `v`, `type` |
|---|---|
| `welcome` | `replyTo`, `protocolVersion: 1`, `bridgeVersion: string`, `state: State` |
| `ack` | `replyTo` |
| `error` | `replyTo: string \| null`, `code: ErrorCode`, `message: string` |
| `telemetry` | `t: integer` (ms since epoch), `powerW`, `cadenceRpm`, `heartRateBpm`, `speedKph`: number or null, `devices: {deviceId, status}[]` |
| `state` | `state: State` |
| `deviceConnected` | `device: Device` |
| `deviceLost` | `deviceId`, `reconnecting: boolean` |
| `controlGranted` | `deviceId` |

```
State        { simulatorMode: boolean, scanning: boolean, devices: Device[],
               sources: Sources, sourceOverrides: Sources,
               control: ControlState, capabilities: Capabilities | null }
Device       { id, name, kind: "ble" | "simulated", rssi: number | null,
               services: ServiceKind[], status: DeviceStatus, remembered: boolean }
ServiceKind  "ftms" | "cyclingPower" | "heartRate" | "csc"
DeviceStatus "discovered" | "connecting" | "connected" | "reconnecting"
Metric       "power" | "cadence" | "heartRate" | "speed" | "control"
Sources      { power, cadence, heartRate, speed, control: string | null }
ControlState { deviceId: string | null, granted: boolean, mode: "none" | "erg" | "simulation",
               ergWatts: number | null, simulation: SimulationParams | null }
SimulationParams { gradePct, windMps, crr, cda }
Capabilities { erg: boolean, simulation: boolean, powerMinW: number | null, powerMaxW: number | null }
ErrorCode    "unsupportedVersion" | "badRequest" | "unknownDevice" | "notConnected" | "unsupported"
             | "controlDenied" | "timeout" | "bluetoothUnavailable" | "internal"
```

- [ ] **Step 1: Write the schema, with `$defs` for every type above plus `ClientMessage` and `ServerMessage` as `oneOf` unions. Give every message and field a `description`.** Set `additionalProperties: false` on every object.

- [ ] **Step 2: Write one valid fixture per message type, and invalid fixtures: `missing-v.json`, `wrong-v.json` (`"v": 2`), `erg-negative.json` (`watts: -5`), `unknown-type.json`, `connect-missing-device-id.json`.**

- [ ] **Step 3: Write the failing tests**

```rust
#[test] fn valid_fixtures_match_schema()          // every file in client/ and server/ validates
#[test] fn invalid_fixtures_are_rejected_by_schema()
#[test] fn client_fixtures_round_trip()           // from_value::<Envelope<ClientMessage>> then to_value == original
#[test] fn server_fixtures_round_trip()
#[test] fn unknown_type_fails_to_deserialize()
#[test] fn every_message_type_has_a_fixture()     // schema "type" consts == fixture file stems
```

- [ ] **Step 4: Run and see them fail**

Run: `cargo test -p trainer-core --test wire_fixtures`
Expected: compile errors for `wire`.

- [ ] **Step 5: Implement `wire.rs`**

- [ ] **Step 6: Run and see them pass**

Run: `cargo test -p trainer-core --test wire_fixtures`
Expected: 6 passed.

- [ ] **Step 7: Commit**

```bash
git add protocol crates/trainer-core
git commit -m "feat(protocol): v1 schema, fixtures and wire types"
```

---

### Task 3: Transport traits and simulated devices

**Files:**
- Create: `crates/trainer-core/src/transport.rs`, `src/sim/{mod.rs,physics.rs,trainer.rs,hrm.rs,power_meter.rs}`
- Test: unit tests in `sim/physics.rs` and `sim/trainer.rs`; `crates/trainer-core/tests/sim_transport.rs`

**Interfaces:**
- Consumes: `gatt::*` (Task 1), `wire::{DeviceKind, ServiceKind}` (Task 2).
- Produces:

```rust
// transport.rs
pub struct DeviceInfo { pub id: String, pub name: String, pub kind: DeviceKind,
                        pub rssi: Option<i16>, pub services: Vec<ServiceKind> }
pub struct Notification { pub characteristic: Uuid, pub value: Vec<u8> }
pub enum TransportError { Unavailable(String), NotFound, NotSupported, Failed(String) }
#[async_trait] pub trait Transport: Send + Sync {
    async fn scan(&self, duration: Duration, found: mpsc::Sender<DeviceInfo>) -> Result<(), TransportError>;
    async fn connect(&self, device_id: &str) -> Result<Arc<dyn DeviceLink>, TransportError>;
}
#[async_trait] pub trait DeviceLink: Send + Sync {
    fn info(&self) -> DeviceInfo;
    async fn read(&self, characteristic: Uuid) -> Result<Vec<u8>, TransportError>;
    async fn write(&self, characteristic: Uuid, value: &[u8]) -> Result<(), TransportError>;
    async fn subscribe(&self, characteristic: Uuid) -> Result<(), TransportError>;
    /// The receiver reports Closed when the link is lost.
    fn notifications(&self) -> broadcast::Receiver<Notification>;
    async fn disconnect(&self);
}

// sim/mod.rs
pub const SIM_TRAINER_ID: &str = "sim:trainer";      // FTMS
pub const SIM_HRM_ID: &str = "sim:hrm";              // Heart Rate
pub const SIM_POWER_METER_ID: &str = "sim:powermeter"; // Cycling Power
pub enum SimMode { None, Erg { watts: i16 }, Simulation { grade_pct: f32, wind_mps: f32, crr: f32, cw: f32 } }
pub struct SimTrainerSnapshot { pub mode: SimMode, pub control_granted: bool, pub power_w: f32,
    pub speed_kph: f32, pub cadence_rpm: f32, pub control_writes: u32, pub max_concurrent_writes: u32 }
impl SimTransport {   // implements Transport
    pub fn new() -> Arc<Self>;
    pub fn with_features(features: gatt::ftms::Features) -> Arc<Self>;
    pub fn set_input(&self, power_w: Option<f32>, cadence_rpm: Option<f32>);
    pub fn trainer_snapshot(&self) -> SimTrainerSnapshot;
    pub fn drop_link(&self, device_id: &str);                  // simulate a lost connection
    pub fn set_reachable(&self, device_id: &str, reachable: bool);
    pub fn set_muted(&self, device_id: &str, muted: bool);     // link stays up, notifications stop
    pub fn set_control_silent(&self, silent: bool);            // control point stops answering
    pub fn revoke_control(&self);                              // sends status 0xFF
    pub fn connect_attempts(&self, device_id: &str) -> u32;
}
// sim/physics.rs
/// Next speed in m/s. Integrates kinetic energy so it is stable at v = 0:
/// energy = 0.5*m*v^2 + (power - (f_gravity + f_roll + f_aero) * max(v, 0.1)) * dt; v = sqrt(2*energy/m), or 0 if energy <= 0.
/// f_aero = cw * (v + wind) * |v + wind|. Task 9 uses the same method in the client.
pub fn step_speed(v: f32, wheel_power_w: f32, grade_pct: f32, wind_mps: f32, crr: f32, cw: f32, mass_kg: f32, dt_s: f32) -> f32;
```

Simulator behaviour:

- **Trainer:** rider mass 83 kg. Default input 150 W and 90 rpm. Features `machine = 0x4002`, `target = 0x2008`, power range 0 to 1500 step 1. Sends Indoor Bike Data at 4 Hz.
  - No mode: power is the input power; speed from `step_speed` on the flat with crr 0.004 and cw 0.196.
  - Simulation mode: power is the input power; speed from `step_speed` with the given parameters; cadence is `speed_mps / 5.9 * 60`, capped at 130.
  - ERG mode: power approaches the target with a 1.5 s time constant; cadence is the input cadence.
  - Control point: answers `0x05` control-not-permitted until `0x00` request control has succeeded; unknown opcodes get `0x02`.
- **Heart-rate strap:** approaches `clamp(60 + 0.45 * power, 60, 190)` with a 30 s time constant, notifies at 1 Hz.
- **Power meter:** reports trainer power × 1.02 with crank data at 1 Hz. It appears in scans but is not connected automatically.
- `scan` reports all three devices immediately.

- [ ] **Step 1: Write the failing tests** (use `#[tokio::test(start_paused = true)]` where time passes)

```rust
// physics: 195 W at the wheel, flat, 83 kg settles near 33.9 km/h
let mut v = 0.0; for _ in 0..6000 { v = step_speed(v, 195.0, 0.0, 0.0, 0.004, 0.196, 83.0, 0.02); }
assert!((v * 3.6 - 33.9).abs() < 0.3);
// zero power on a 5% climb never goes negative
let mut v = 5.0; for _ in 0..6000 { v = step_speed(v, 0.0, 5.0, 0.0, 0.004, 0.196, 83.0, 0.02); }
assert_eq!(v, 0.0);

// trainer model
#[test] fn steeper_grade_at_same_power_lowers_speed_and_cadence()  // 200 W: 0% then 7%, 120 s each; cadence at 7% < 50
#[test] fn erg_mode_reaches_target_power()                         // target 250 → within 245..=255 after 10 s
#[test] fn commands_before_request_control_are_refused()           // 0x05 write → response [0x80, 0x05, 0x05]
#[test] fn unknown_opcode_is_not_supported()                       // [0x02, ..] → result 0x02

// tests/sim_transport.rs
#[tokio::test] async fn scan_lists_three_simulated_devices()
#[tokio::test] async fn trainer_notifies_indoor_bike_data_at_4hz() // 1 s → 3..=5 notifications, each parses
#[tokio::test] async fn hrm_settles_near_150_bpm_at_200_w()        // after 180 s, 145..=155
#[tokio::test] async fn dropped_link_closes_notifications()
#[tokio::test] async fn unreachable_device_is_not_found()          // and connect_attempts increments
#[tokio::test] async fn muted_device_stops_notifying_but_stays_connected()
```

- [ ] **Step 2: Run and see them fail**

Run: `cargo test -p trainer-core sim`
Expected: compile errors.

- [ ] **Step 3: Implement the traits and the simulator**

Keep the trainer as a pure model (`SimTrainer::step(dt_s)`, `SimTrainer::write_control(&[u8]) -> Vec<u8>`) with a thin task that steps it on a `tokio::time::interval`.

- [ ] **Step 4: Run and see them pass**

Run: `cargo test -p trainer-core sim && cargo test -p trainer-core --test sim_transport`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add crates/trainer-core
git commit -m "feat(core): transport traits and simulated GATT devices"
```

---

### Task 4: Hub: devices, telemetry and sources

**Files:**
- Create: `crates/trainer-core/src/hub/{mod.rs,devices.rs,telemetry.rs}`, `src/config.rs`
- Test: `crates/trainer-core/tests/hub_devices.rs`

**Interfaces:**
- Consumes: `Transport`, `DeviceLink`, `SimTransport` (Task 3), wire types (Task 2), codecs (Task 1).
- Produces:

```rust
// config.rs
#[derive(Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct HubConfig { pub simulator_mode: bool, pub remembered: Vec<RememberedDevice>, pub source_overrides: Sources }
pub struct RememberedDevice { pub id: String, pub name: String, pub services: Vec<ServiceKind> }

// hub/mod.rs
pub struct Transports { pub ble: Option<Arc<dyn Transport>>, pub sim: Arc<SimTransport> }
#[derive(Clone)] pub struct Hub { /* Arc inner */ }
impl Hub {
    pub fn spawn(config: HubConfig, transports: Transports) -> Hub;
    pub async fn request(&self, request: Request) -> Result<(), HubError>;
    pub fn subscribe(&self) -> broadcast::Receiver<HubEvent>;
    pub fn state(&self) -> State;
    pub fn config(&self) -> HubConfig;
}
pub enum Request { Scan { duration: Duration }, Connect { device_id: String }, Disconnect { device_id: String },
    SetSource { metric: Metric, device_id: Option<String> }, SetErgTarget { watts: u16 },
    SetSimulation(SimulationParams), SetSimulatorMode { enabled: bool },
    SetSimulatorInput { power_w: Option<f32>, cadence_rpm: Option<f32> } }
pub enum HubEvent { Telemetry(Telemetry), State(State), DeviceConnected(Device),
    DeviceLost { device_id: String, reconnecting: bool }, ControlGranted { device_id: String },
    ConfigChanged(HubConfig) }
pub enum HubError { UnknownDevice, NotConnected, Unsupported, ControlDenied, Timeout,
    BluetoothUnavailable(String), Internal(String) }
impl HubError { pub fn code(&self) -> ErrorCode; }
```

Rules:

- Device ids starting with `sim:` go to the simulator transport, all others to `ble`. With `ble: None`, Bluetooth requests fail with `BluetoothUnavailable`.
- Turning simulator mode on connects `sim:trainer` and `sim:hrm`; turning it off disconnects all `sim:` devices. `Hub::spawn` applies `config.simulator_mode`.
- On connect, subscribe to the measurement characteristics of each service the device has. For FTMS also read Feature and, if readable, Supported Power Range, and fill `State.capabilities`.
- A successful connect adds the device to `remembered`. An explicit disconnect removes it. Both emit `ConfigChanged`.
- Each metric keeps the latest value per device with its arrival time. A value older than 3 s counts as absent.
- Automatic source order, first connected device that has the service: power: `cyclingPower`, `ftms`. Cadence: `csc`, `cyclingPower` (from crank data via `cadence_rpm`), `ftms`. Heart rate: `heartRate`, `ftms`. Speed: `ftms`, `csc` (wheel revolutions × 2.105 m circumference). Control: `ftms`. An override in `source_overrides` wins while that device is connected.
- `HubEvent::Telemetry` every 250 ms. `HubEvent::State` on every state change.
- Request handlers for `SetErgTarget` and `SetSimulation` come in Task 5; until then they return `HubError::Internal("not implemented")`.

- [ ] **Step 1: Write the failing tests** (paused time, `ble: None`, simulator mode on unless stated)

```rust
#[tokio::test] async fn simulator_mode_connects_trainer_and_strap()   // within 1 s both "connected"; two DeviceConnected events
#[tokio::test] async fn telemetry_arrives_at_4hz_with_all_metrics()   // 1 s → 3..=5 events; power, cadence, heartRate, speed are Some
#[tokio::test] async fn sources_default_to_trainer_and_strap()        // sources.power == "sim:trainer", heartRate == "sim:hrm", control == "sim:trainer"
#[tokio::test] async fn quiet_sensor_goes_empty_after_3s()            // set_muted("sim:hrm", true); advance 3.5 s → heart_rate_bpm == None, status still "connected"
#[tokio::test] async fn power_meter_takes_over_power_and_cadence()    // connect sim:powermeter → sources.power and cadence == "sim:powermeter"
#[tokio::test] async fn source_override_wins_and_null_restores_auto() // SetSource{power, Some("sim:trainer")} then None
#[tokio::test] async fn scan_marks_scanning_and_lists_discovered()    // simulator mode off: three devices with status "discovered"
#[tokio::test] async fn connect_unknown_device_fails()                // Err(HubError::UnknownDevice)
#[tokio::test] async fn bluetooth_request_without_adapter_fails()     // Connect{"abc"} → Err(BluetoothUnavailable(_))
#[tokio::test] async fn connect_remembers_and_disconnect_forgets()    // config().remembered and ConfigChanged events
#[tokio::test] async fn capabilities_come_from_feature_flags()        // erg && simulation true, power_max_w == Some(1500)
```

- [ ] **Step 2: Run and see them fail**

Run: `cargo test -p trainer-core --test hub_devices`
Expected: compile errors.

- [ ] **Step 3: Implement the Hub as one actor task that owns all state, fed by an mpsc of requests and of device notifications.** `state()` and `config()` read a snapshot kept in a `watch` channel.

- [ ] **Step 4: Run and see them pass**

Run: `cargo test -p trainer-core --test hub_devices`
Expected: 11 passed.

- [ ] **Step 5: Commit**

```bash
git add crates/trainer-core
git commit -m "feat(core): hub with devices, telemetry and source priority"
```

---

### Task 5: Hub: trainer control and reconnect

**Files:**
- Create: `crates/trainer-core/src/hub/{control.rs,reconnect.rs}`
- Modify: `crates/trainer-core/src/hub/mod.rs`
- Test: `crates/trainer-core/tests/hub_control.rs`

**Interfaces:**
- Consumes: everything from Task 4; `gatt::ftms::{ControlCommand, ControlResponse, cw_from_cda, MachineStatus}`.
- Produces: working `Request::SetErgTarget` and `Request::SetSimulation`; `State.control` kept current; `HubEvent::ControlGranted`, `HubEvent::DeviceLost`.

Rules:

- Before the first control command to a device, subscribe to Control Point and Status, write Request Control and wait for success. Emit `ControlGranted` once per grant.
- Check `Features` before writing. Without the needed bit return `Unsupported` and write nothing.
- Wait up to 2 s for the Control Point response. No response: `Timeout`. Result `ControlNotPermitted`: request control once more and retry once, then `ControlDenied`.
- Writes are strictly one at a time. While one is in flight, a newer command replaces any command still waiting; the replaced request resolves `Ok`.
- `SetSimulation` converts `cda` with `cw_from_cda`. `SetErgTarget` clamps to the power range when it is known.
- A Status notification of `ControlPermissionLost` marks control as not granted, so the next command requests it again.
- An explicit disconnect of the control device first writes Reset, best effort, so the trainer is released cleanly.
- When a link is lost without an explicit disconnect: status `reconnecting`, emit `DeviceLost { reconnecting: true }`, retry connect after 1, 2, 4, 8 s and then every 10 s until it succeeds or the device is disconnected.
- After a reconnect of the control device, request control again and resend the last ERG target or simulation parameters.
- At spawn, remembered Bluetooth devices start in `reconnecting` and use the same loop.

- [ ] **Step 1: Write the failing tests** (paused time, simulator mode on)

```rust
#[tokio::test] async fn simulation_reaches_the_trainer()
// SetSimulation{grade 5.0, wind 0, crr 0.004, cda 0.32} → Ok; sim mode == Simulation{grade_pct: 5.0, ..};
// state.control.mode == Simulation; exactly one ControlGranted event
#[tokio::test] async fn erg_target_reaches_the_trainer()              // SetErgTarget{220} → sim mode == Erg{watts: 220}
#[tokio::test] async fn simulation_without_feature_is_unsupported()   // SimTransport::with_features(target = 0x0008) → Err(Unsupported), control_writes == 0
#[tokio::test] async fn control_without_trainer_is_not_connected()    // simulator mode off → Err(NotConnected)
#[tokio::test] async fn silent_control_point_times_out()              // set_control_silent(true) → Err(Timeout) after 2 s
#[tokio::test] async fn revoked_control_is_requested_again()          // revoke_control(); SetErgTarget{150} → Ok
#[tokio::test] async fn burst_is_serialised_and_last_value_wins()
// 20 concurrent SetSimulation with grade 0.0..=19.0 → all Ok; final sim grade == 19.0; max_concurrent_writes == 1
#[tokio::test] async fn target_is_resent_after_reconnect()
// SetSimulation{grade 6.0}; drop_link("sim:trainer") → DeviceLost{reconnecting: true}, status "reconnecting";
// advance 2 s → DeviceConnected; sim control_granted && mode == Simulation{grade_pct: 6.0, ..}
#[tokio::test] async fn reconnect_backs_off()
// set_reachable(false); drop_link; connect_attempts after 1.5 s == 1, 3.5 s == 2, 7.5 s == 3, 15.5 s == 4, 25.5 s == 5;
// set_reachable(true) → connected within 10 s
#[tokio::test] async fn explicit_disconnect_stops_reconnecting()
```

- [ ] **Step 2: Run and see them fail**

Run: `cargo test -p trainer-core --test hub_control`
Expected: failures from the `not implemented` stubs.

- [ ] **Step 3: Implement control and reconnect**

- [ ] **Step 4: Run the whole crate's tests**

Run: `cargo test -p trainer-core && cargo clippy -p trainer-core -- -D warnings`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add crates/trainer-core
git commit -m "feat(core): trainer control, reconnect and target resend"
```

---

### Task 6: Bridge WebSocket server

**Files:**
- Create: `crates/bridge/Cargo.toml`, `src/{lib.rs,main.rs,server.rs,config_file.rs}`
- Test: `crates/bridge/tests/e2e.rs`

**Interfaces:**
- Consumes: `Hub`, `Request`, `HubEvent`, `HubConfig`, `Transports`, `SimTransport`, wire types.
- Produces:

```rust
// lib.rs
pub async fn serve(listener: tokio::net::TcpListener, hub: Hub) -> std::io::Result<()>;
pub mod config_file {
    pub fn default_path() -> PathBuf;                 // ProjectDirs("", "", "cycling-game") config dir + "bridge.toml"
    pub fn load(path: &Path) -> HubConfig;            // missing or unreadable file → HubConfig::default(), logged
    pub fn save(path: &Path, config: &HubConfig) -> std::io::Result<()>;
}
```

Command line: `bridge [--port <u16>, default 8765] [--sim] [--no-ble] [--config <path>]`. `--sim` forces `simulator_mode = true`.

Rules:

- Bind `127.0.0.1:<port>`. Reject a WebSocket handshake whose `Origin` header is present and is not `http://localhost[:port]` or `http://127.0.0.1[:port]`, with HTTP 403.
- The first message must be `hello`. If `protocolVersions` does not contain 1, send `error unsupportedVersion` and close. Any other first message: `error badRequest`.
- A message with `v` other than 1: `error unsupportedVersion`. Unparseable JSON or an unknown type: `error badRequest` with `replyTo: null`; the connection stays open.
- Each command maps to a `Request`. Reply `ack`, or `error` with `HubError::code()`. `getState` replies with `state`.
- Forward every `HubEvent` except `ConfigChanged` to every connected client. A slow client that lags the broadcast gets a fresh `state` and continues.
- On `ConfigChanged`, save the config file.

- [ ] **Step 1: Write the failing tests** (real time, `127.0.0.1:0`, simulator mode on, temp config path)

```rust
#[tokio::test] async fn hello_gets_welcome_with_state()               // protocolVersion == 1, state.simulatorMode == true
#[tokio::test] async fn unsupported_version_is_rejected_and_closed()  // protocolVersions [2]
#[tokio::test] async fn command_before_hello_is_bad_request()
#[tokio::test] async fn garbage_and_unknown_type_keep_connection_open() // two errors with replyTo null, then getState works
#[tokio::test] async fn set_simulation_is_acked_with_reply_to()
#[tokio::test] async fn telemetry_streams_to_two_clients()            // each gets >= 4 telemetry within 1.5 s
#[tokio::test] async fn foreign_origin_is_refused()                   // "http://evil.example" → 403; "http://localhost:5173" and no Origin → ok
#[tokio::test] async fn outbound_messages_match_schema()              // every message received in a 2 s session validates
#[tokio::test] async fn connected_device_is_saved_and_reloaded()      // connectDevice sim:powermeter → file lists it; load() returns it
```

- [ ] **Step 2: Run and see them fail**

Run: `cargo test -p bridge`
Expected: compile errors.

- [ ] **Step 3: Implement the server, the config file and `main.rs`**

`main.rs` with `--no-ble`, or when Bluetooth setup fails, passes `ble: None` and logs why. The Bluetooth transport arrives in Task 7; until then always pass `None`.

- [ ] **Step 4: Run and see them pass, then try it by hand**

Run: `cargo test -p bridge`
Expected: 9 passed.
Run: `cargo run -p bridge -- --sim --no-ble` and, in another shell, `npx wscat -c ws://127.0.0.1:8765 -x '{"v":1,"type":"hello","id":"1","client":"cli","protocolVersions":[1]}' -w 2`
Expected: a `welcome` line followed by `telemetry` lines.

- [ ] **Step 5: Commit**

```bash
git add crates/bridge Cargo.toml Cargo.lock
git commit -m "feat(bridge): WebSocket server, handshake and config file"
```

---

### Task 7: Bluetooth transport

**Files:**
- Create: `crates/trainer-core/src/ble.rs`, `docs/bluetooth-permissions.md`
- Modify: `crates/trainer-core/Cargo.toml` (feature `ble`, on by default, pulling in `btleplug`), `crates/bridge/src/main.rs`

**Interfaces:**
- Consumes: `Transport`, `DeviceLink`, `DeviceInfo`, `TransportError`, `gatt::uuids`.
- Produces: `pub struct BleTransport; impl BleTransport { pub async fn new() -> Result<Arc<Self>, TransportError>; }` implementing `Transport`, and `pub fn service_kinds(uuids: &[Uuid]) -> Vec<ServiceKind>`.

Rules:

- Scan with a filter for the four service UUIDs. Device id is the peripheral id as a string. Name falls back to `"Unknown device"`.
- `connect` uses a cached peripheral, or scans up to 10 s for the id, then connects and discovers services. `info().services` reflects the discovered services.
- Control Point writes use write-with-response. `subscribe` enables notifications or indications, whichever the characteristic offers.
- A disconnect event for the peripheral drops the notification sender, which is how the Hub sees link loss.
- No adapter, Bluetooth off, or permission denied: `TransportError::Unavailable` with a message that names the fix.
- `bridge --scan` scans for 10 s, prints id, name, signal and services per device, and exits.

- [ ] **Step 1: Write the failing test**

```rust
assert_eq!(service_kinds(&[uuids::FTMS_SERVICE, uuids::HEART_RATE_SERVICE, uuid16(0x180A)]),
           vec![ServiceKind::Ftms, ServiceKind::HeartRate]);
```

- [ ] **Step 2: Run and see it fail**

Run: `cargo test -p trainer-core ble`
Expected: compile error.

- [ ] **Step 3: Implement `BleTransport` and wire it into `main.rs`**

- [ ] **Step 4: Verify**

Run: `cargo test --workspace && cargo clippy --workspace -- -D warnings`
Expected: all pass.
Run: `cargo run -p bridge -- --scan`
Expected: either a table of nearby fitness devices (possibly empty) or a clear message about Bluetooth permission. Both are a pass; a panic or a hang is not.

- [ ] **Step 5: Write `docs/bluetooth-permissions.md`**

Cover: on macOS the app that launches the bridge (Terminal, iTerm, the editor) needs Bluetooth access under System Settings, Privacy and Security, Bluetooth, and must be restarted after granting it. A trainer or strap already connected to another app (Garmin Connect, Tacx Training, Zwift) may not show up. Windows: Bluetooth on, no extra permission for desktop programs; mark this section as untested.

- [ ] **Step 6: Commit**

```bash
git add crates docs/bluetooth-permissions.md Cargo.lock
git commit -m "feat(core): Bluetooth transport and scan diagnostic"
```

---

### Task 8: Client scaffold and trainer link

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`
- Create: `client/{package.json,vite.config.ts,tsconfig.json,index.html}`, `client/src/main.tsx`
- Create: `client/scripts/gen-protocol.mjs`, `client/src/trainer/{protocol.gen.ts,link.ts,wsLink.ts}`
- Test: `client/src/trainer/{wsLink.test.ts,protocol.test.ts}`

**Interfaces:**
- Consumes: `protocol/schema/v1/protocol.schema.json` and fixtures (Task 2).
- Produces:

```ts
// protocol.gen.ts: generated by `pnpm --filter client protocol:gen` with json-schema-to-typescript, committed.
// Exports ClientMessage, ServerMessage, State, Device, Telemetry, Metric, SimulationParams, ErrorCode, ...

// link.ts
export type LinkStatus = "connecting" | "open" | "closed" | "incompatible";
export class TrainerError extends Error { constructor(public code: ErrorCode | "timeout" | "notConnected", message: string) }
export type TrainerEvent =
  | { type: "deviceConnected"; device: Device }
  | { type: "deviceLost"; deviceId: string; reconnecting: boolean }
  | { type: "controlGranted"; deviceId: string }
  | { type: "error"; code: ErrorCode; message: string };
export interface TrainerLink {
  readonly status: ReadonlySignal<LinkStatus>;
  readonly state: ReadonlySignal<State | null>;
  readonly telemetry: ReadonlySignal<Telemetry | null>;
  onEvent(cb: (e: TrainerEvent) => void): () => void;
  scanDevices(durationMs?: number): Promise<void>;
  connectDevice(deviceId: string): Promise<void>;
  disconnectDevice(deviceId: string): Promise<void>;
  setSource(metric: Metric, deviceId: string | null): Promise<void>;
  setErgTarget(watts: number): Promise<void>;
  setSimulation(params: SimulationParams): Promise<void>;
  setSimulatorMode(enabled: boolean): Promise<void>;
  setSimulatorInput(input: { powerW?: number; cadenceRpm?: number }): Promise<void>;
  close(): void;
}
// wsLink.ts
export function createWsTrainerLink(opts: {
  url: string; WebSocketImpl?: typeof WebSocket; reconnectMs?: number; requestTimeoutMs?: number;
}): TrainerLink;   // defaults: reconnectMs 1000, requestTimeoutMs 5000
```

Signals come from `@preact/signals-core`. Nothing outside `client/src/trainer/` may import `wsLink.ts` except `main.tsx`.

- [ ] **Step 1: Scaffold the pnpm workspace and the Vite client (Preact, TypeScript strict, vitest with fake timers available)**

- [ ] **Step 2: Write `gen-protocol.mjs`, add the `protocol:gen` script, run it and commit the output**

- [ ] **Step 3: Write the failing tests** (a fake `WebSocket` class the test drives by hand)

```ts
// wsLink.test.ts
it("sends hello on open and becomes open on welcome")
// first frame == {v:1,type:"hello",id:<string>,client:"game",protocolVersions:[1]}; status "open"; state == welcome.state
it("goes incompatible when the bridge speaks another version")       // welcome.protocolVersion 2 → status "incompatible", nothing more sent
it("resolves a command on ack with the same replyTo")                // setErgTarget(200) → frame {type:"setErgTarget",watts:200}
it("rejects with the bridge error code")                             // error code "unsupported" → TrainerError.code === "unsupported"
it("rejects with timeout after 5 s without a reply")
it("updates telemetry and state signals from pushed messages")
it("forwards device events to onEvent listeners and stops after unsubscribe")
it("on close: status closed, telemetry null, pending commands reject notConnected")
it("reconnects after 1 s and says hello again")
it("ignores a message with v other than 1")

// protocol.test.ts
it("every server and client fixture validates against the schema")   // Ajv
it("every invalid fixture is rejected")
it("protocol.gen.ts is up to date")                                  // regenerate in memory, compare to the committed file
```

- [ ] **Step 4: Run and see them fail**

Run: `pnpm --filter client test`
Expected: failures for the missing module.

- [ ] **Step 5: Implement `link.ts` and `wsLink.ts`**

- [ ] **Step 6: Run and see them pass**

Run: `pnpm --filter client test && pnpm --filter client exec tsc --noEmit`
Expected: all pass, no type errors.

- [ ] **Step 7: Commit**

```bash
git add package.json pnpm-workspace.yaml pnpm-lock.yaml client
git commit -m "feat(client): scaffold, generated protocol types and WebSocket trainer link"
```

---

### Task 9: Ride physics

**Files:**
- Create: `client/src/ride/physics.ts`
- Test: `client/src/ride/physics.test.ts`

**Interfaces:**
- Produces:

```ts
export interface RideParams { massKg: number; cda: number; crr: number; drivetrainEff: number; airDensity: number }
export const DEFAULT_RIDE_PARAMS = { cda: 0.32, crr: 0.004, drivetrainEff: 0.975, airDensity: 1.225 } as const;
export const GRAVITY = 9.80665;
/** Next speed in m/s after dt seconds. Never negative. */
export function stepSpeed(v: number, powerW: number, gradePct: number, windMps: number, p: RideParams, dt: number): number;
/** Speed in m/s at which the forces balance for this power and grade. */
export function steadyStateSpeed(powerW: number, gradePct: number, windMps: number, p: RideParams): number;
```

The algorithm, since the tests alone do not pin it. Integrate kinetic energy so that standing still is stable:

```ts
const theta = Math.atan(gradePct / 100);
const fGravity = p.massKg * GRAVITY * Math.sin(theta);
const fRoll = p.massKg * GRAVITY * Math.cos(theta) * p.crr;
const air = v + windMps;
const fAero = 0.5 * p.airDensity * p.cda * air * Math.abs(air);
const rate = Math.max(v, 0.1); // lets a stationary bike start rolling downhill
const energy = 0.5 * p.massKg * v * v + (powerW * p.drivetrainEff - (fGravity + fRoll + fAero) * rate) * dt;
return energy > 0 ? Math.sqrt((2 * energy) / p.massKg) : 0;
```

`steadyStateSpeed` solves the force balance by bisection between 0 and 40 m/s.

- [ ] **Step 1: Write the failing tests**

```ts
const p = { ...DEFAULT_RIDE_PARAMS, massKg: 83 };
const kph = (v: number) => v * 3.6;
it("200 W on the flat is about 33.9 km/h", () => {
  expect(kph(steadyStateSpeed(200, 0, 0, p))).toBeGreaterThan(33.7);
  expect(kph(steadyStateSpeed(200, 0, 0, p))).toBeLessThan(34.2);
});
it("250 W on 7% is about 13.9 km/h")            // between 13.7 and 14.1
it("coasting down 5% settles near 49.7 km/h")   // steadyStateSpeed(0, -5, 0, p) between 49.2 and 50.2
it("stepping converges on the steady-state speed")
// from v = 0, 15000 steps of 0.02 s at 200 W flat → within 1% of steadyStateSpeed(200, 0, 0, p)
it("a stationary bike on a descent starts rolling")   // v = 0, 0 W, -5%: after 100 steps v > 0
it("zero power uphill decays to exactly 0 and stays there")
it("a headwind lowers speed")                   // steadyStateSpeed(200, 0, 5, p) < steadyStateSpeed(200, 0, 0, p)
```

- [ ] **Step 2: Run and see them fail**

Run: `pnpm --filter client test physics`
Expected: failures for the missing module.

- [ ] **Step 3: Implement `physics.ts`**

- [ ] **Step 4: Run and see them pass**

Run: `pnpm --filter client test physics`
Expected: 7 passed.

- [ ] **Step 5: Commit**

```bash
git add client/src/ride
git commit -m "feat(client): ride physics"
```

---

### Task 10: Devices screen and developer overlay

**Files:**
- Create: `client/src/ui/{App.tsx,DevicesScreen.tsx,DevOverlay.tsx,throttle.ts,styles.css}`, `client/src/ui/testing/fakeLink.ts`
- Modify: `client/src/main.tsx`
- Test: `client/src/ui/{throttle.test.ts,DevicesScreen.test.tsx,DevOverlay.test.tsx}` (`@testing-library/preact`, `happy-dom`)

**Interfaces:**
- Consumes: `TrainerLink`, `TrainerError` (Task 8); `steadyStateSpeed`, `stepSpeed`, `DEFAULT_RIDE_PARAMS` (Task 9).
- Produces:

```ts
// throttle.ts: at most one call per interval; the last value given is always delivered.
export function latestThrottle<T>(fn: (value: T) => Promise<void> | void, minIntervalMs: number): (value: T) => void;
// testing/fakeLink.ts
export function createFakeLink(initial?: Partial<State>): TrainerLink & { calls: Array<{ method: string; args: unknown[] }>;
  push(state: Partial<State>): void; pushTelemetry(t: Telemetry): void; setStatus(s: LinkStatus): void };
export function App(props: { link: TrainerLink }): JSX.Element;
```

Behaviour:

- **App:** a banner when `link.status` is not `open`: "Bridge offline, retrying…" for `connecting` and `closed`, "This bridge version is not supported" for `incompatible`. Otherwise the Devices screen. The backquote key toggles the developer overlay.
- **Devices screen:**
  - A Scan button, disabled while `state.scanning`.
  - One row per device: name, service labels, status, and a Connect or Disconnect button.
  - A sources table: for power, cadence, heart rate, speed and control, the active device name and a select with "Automatic" plus each connected device that offers the metric.
  - A simulator mode switch.
  - A rejected command shows its message inline until the next action.
- **Developer overlay:**
  - Raw telemetry and the control state.
  - Trainer capabilities: ERG, simulation, power range. Loran reads these off at Checkpoint 1.
  - ERG slider, 0 to 600 W in steps of 5: `setErgTarget`.
  - Gradient slider, −10 to +15 % in steps of 0.1: `setSimulation({ gradePct, windMps: 0, crr: 0.004, cda: 0.32 })`.
  - Simulator power slider, 0 to 600 W, shown only in simulator mode: `setSimulatorInput({ powerW })`.
  - Physics check: rider weight (default 75 kg) and bike weight (default 8 kg) inputs, the steady-state speed for the current power and slider gradient, and a live speed integrated with `stepSpeed` every 20 ms.
  - All three sliders go through `latestThrottle` at 250 ms.
  - Frame time, which the spec also lists for the overlay, is added in plan 2 together with the renderer.
- Keep the styling plain and dark. The final menu look is decided in plan 3.

- [ ] **Step 1: Write the failing tests**

```ts
// throttle.test.ts (fake timers)
it("delivers the first value at once and the last value after the interval")
// 10 calls with 1..10 inside 100 ms, interval 250 → fn called with 1, then with 10; twice in total
it("delivers a single call without delay")

// DevicesScreen.test.tsx
it("lists devices with their status")
it("clicking Connect calls connectDevice with the device id")
it("the Scan button is disabled while scanning")
it("switching simulator mode calls setSimulatorMode(true)")
it("choosing a source calls setSource, and Automatic passes null")
it("shows the message of a rejected command")
it("shows the offline banner when the link is closed")

// DevOverlay.test.tsx
it("is hidden until the backquote key is pressed")
it("moving the gradient slider calls setSimulation with that gradePct")
it("hides the simulator power slider when simulator mode is off")
it("shows a steady-state speed near 33.9 km/h for 200 W, 0% and 83 kg")
```

- [ ] **Step 2: Run and see them fail**

Run: `pnpm --filter client test ui`
Expected: failures for the missing modules.

- [ ] **Step 3: Implement `throttle.ts`, `fakeLink.ts`, the two screens and `App`, and mount `App` in `main.tsx` with `createWsTrainerLink({ url: "ws://127.0.0.1:8765" })`**

- [ ] **Step 4: Run and see them pass**

Run: `pnpm --filter client test && pnpm --filter client exec tsc --noEmit`
Expected: all pass.

- [ ] **Step 5: Check it live**

Run `cargo run -p bridge -- --sim --no-ble` and `pnpm --filter client dev`, open the page in Chrome.
Expected: the simulated trainer and strap show as connected, power is near 150 W, and with the overlay open, raising the gradient slider makes speed and cadence fall within a few seconds. Stop the bridge: the offline banner appears and the numbers clear. Start it again: the screen recovers by itself.

- [ ] **Step 6: Commit**

```bash
git add client
git commit -m "feat(client): devices screen and developer overlay"
```

---

### Task 11: One-command start, docs and Checkpoint 1

**Files:**
- Modify: `package.json` (root scripts)
- Create: `README.md`, `docs/{protocol.md,architecture.md,licenses.md,checkpoint-1.md}`
- Test: `client/src/trainer/protocolDocs.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces: root scripts
  - `pnpm dev`: bridge with Bluetooth plus the client, opening Chrome.
  - `pnpm dev:sim`: the same with `--sim --no-ble`.
  - `pnpm test`: `cargo test --workspace` then `pnpm --filter client test`.
  - `pnpm scan`: `cargo run -p bridge -- --scan`.

- [ ] **Step 1: Write the failing test**

```ts
it("docs/protocol.md names every message type in the schema")   // each "type" const appears as `code` in the doc
```

- [ ] **Step 2: Run and see it fail**

Run: `pnpm --filter client test protocolDocs`
Expected: fails, file missing.

- [ ] **Step 3: Write the docs and scripts**

- `README.md`: prerequisites (Rust via rustup, Node, pnpm), `pnpm install`, the four scripts, a pointer to the Bluetooth note.
- `docs/protocol.md`: handshake, the two message tables and the type list from Task 2, error codes, the version rule.
- `docs/architecture.md`: the diagram from spec section 6 and one paragraph per component.
- `docs/licenses.md`: a table of asset or dataset, source, licence, attribution (empty for now), and the output of a licence listing for Rust and npm dependencies with anything non-permissive called out.
- `docs/checkpoint-1.md`: the steps below, each with a line for Loran's result.

Checkpoint 1 steps for Loran:

1. Close Garmin Connect, Tacx Training and any other app that may hold the trainer or strap.
2. Grant Bluetooth access to the terminal app (see `docs/bluetooth-permissions.md`).
3. Run `pnpm dev`. Plug in the Flux S and put on the HRM-Pro.
4. Scan. Connect the Flux S and the HRM-Pro.
5. Pedal. Power, cadence and heart rate should show and follow your effort.
6. Open the overlay with the backquote key. Note the capabilities it lists: ERG, simulation, power range.
7. Gradient 0%, then 4%, then 8%, then 10%, then 12%, about 20 s each at steady cadence. Note where it stops getting harder.
8. Gradient −5%. Resistance should drop to very light.
9. ERG slider to 150 W, then 200 W. The trainer should hold those regardless of cadence.
10. Set gradient 6%, pull the trainer's power plug for 10 s, plug it back in. The device should show as reconnecting, come back by itself, and the resistance should return to the 6% feel without touching the slider.
11. Note anything that felt late, jumpy or wrong.

- [ ] **Step 4: Run everything**

Run: `pnpm test`
Expected: all Rust and client tests pass.
Run: `pnpm dev:sim`
Expected: Chrome opens on the Devices screen with live simulated data.

- [ ] **Step 5: Commit**

```bash
git add package.json README.md docs client/src/trainer/protocolDocs.test.ts
git commit -m "docs: one-command start, protocol docs and checkpoint 1 script"
```

- [ ] **Step 6: Hand over to Loran for Checkpoint 1**

Stop here. Ask Loran to run `docs/checkpoint-1.md` and report the results. Fix what he finds before plan 2 starts.
