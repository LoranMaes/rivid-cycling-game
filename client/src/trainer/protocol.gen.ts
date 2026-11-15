// Generated from protocol/schema/v1/protocol.schema.json by scripts/gen-protocol.mjs.
// Do not edit by hand: change the schema, then run `pnpm --filter client protocol:gen`.

/**
 * Trainer bridge protocol, version 1.
 */
export type ProtocolMessage = (ClientMessage | ServerMessage)
/**
 * Any message a client may send.
 */
export type ClientMessage = (ClientHello | ClientGetState | ClientScanDevices | ClientConnectDevice | ClientDisconnectDevice | ClientSetSource | ClientSetErgTarget | ClientSetSimulation | ClientSetSimulatorMode | ClientSetSimulatorInput)
/**
 * A value that can come from more than one device.
 */
export type Metric = ("power" | "cadence" | "heartRate" | "speed" | "control")
/**
 * Any message the bridge may send.
 */
export type ServerMessage = (ServerWelcome | ServerAck | ServerError | ServerTelemetry | ServerState | ServerDeviceConnected | ServerDeviceLost | ServerControlGranted)
/**
 * Real Bluetooth device or simulated one.
 */
export type DeviceKind = ("ble" | "simulated")
/**
 * A Bluetooth service the bridge understands.
 */
export type ServiceKind = ("ftms" | "cyclingPower" | "heartRate" | "csc")
/**
 * Connection status of a device.
 */
export type DeviceStatus = ("discovered" | "connecting" | "connected" | "reconnecting")
/**
 * What the trainer is currently told to do.
 */
export type ControlMode = ("none" | "erg" | "simulation")
/**
 * Why a command failed.
 */
export type ErrorCode = ("unsupportedVersion" | "badRequest" | "unknownDevice" | "notConnected" | "unsupported" | "controlDenied" | "timeout" | "bluetoothUnavailable" | "internal")

/**
 * First message on every connection. Starts the version handshake.
 */
export interface ClientHello {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "hello"
/**
 * Client-chosen id, unique per connection. Echoed back as replyTo.
 */
id: string
/**
 * Name of the connecting client, for logs.
 */
client: string
/**
 * Protocol versions the client understands.
 * 
 * @minItems 1
 */
protocolVersions: [number, ...(number)[]]
}
/**
 * Asks for the current state. Answered with a state message.
 */
export interface ClientGetState {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "getState"
/**
 * Client-chosen id, unique per connection. Echoed back as replyTo.
 */
id: string
}
/**
 * Starts a scan for trainers and sensors.
 */
export interface ClientScanDevices {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "scanDevices"
/**
 * Client-chosen id, unique per connection. Echoed back as replyTo.
 */
id: string
/**
 * How long to scan. Defaults to 8000.
 */
durationMs?: number
}
/**
 * Connects a device and remembers it.
 */
export interface ClientConnectDevice {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "connectDevice"
/**
 * Client-chosen id, unique per connection. Echoed back as replyTo.
 */
id: string
/**
 * Id of a device from the state.
 */
deviceId: string
}
/**
 * Disconnects a device and forgets it.
 */
export interface ClientDisconnectDevice {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "disconnectDevice"
/**
 * Client-chosen id, unique per connection. Echoed back as replyTo.
 */
id: string
/**
 * Id of a device from the state.
 */
deviceId: string
}
/**
 * Chooses which device supplies a metric.
 */
export interface ClientSetSource {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "setSource"
/**
 * Client-chosen id, unique per connection. Echoed back as replyTo.
 */
id: string
metric: Metric
/**
 * Device to use, or null for automatic choice.
 */
deviceId: (string | null)
}
/**
 * ERG mode: the trainer holds this power whatever the cadence.
 */
export interface ClientSetErgTarget {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "setErgTarget"
/**
 * Client-chosen id, unique per connection. Echoed back as replyTo.
 */
id: string
/**
 * Target power in watts.
 */
watts: number
}
/**
 * Simulation mode: the trainer resists as the given road would.
 */
export interface ClientSetSimulation {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "setSimulation"
/**
 * Client-chosen id, unique per connection. Echoed back as replyTo.
 */
id: string
/**
 * Road gradient in percent. Negative is downhill.
 */
gradePct: number
/**
 * Headwind in metres per second. Negative is a tailwind.
 */
windMps: number
/**
 * Rolling resistance coefficient.
 */
crr: number
/**
 * Drag area in square metres.
 */
cda: number
}
/**
 * Turns the simulated trainer and heart-rate strap on or off.
 */
export interface ClientSetSimulatorMode {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "setSimulatorMode"
/**
 * Client-chosen id, unique per connection. Echoed back as replyTo.
 */
id: string
/**
 * True to connect the simulated devices.
 */
enabled: boolean
}
/**
 * Sets what the simulated rider is doing.
 */
export interface ClientSetSimulatorInput {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "setSimulatorInput"
/**
 * Client-chosen id, unique per connection. Echoed back as replyTo.
 */
id: string
/**
 * Rider power in watts.
 */
powerW?: number
/**
 * Rider cadence in rpm.
 */
cadenceRpm?: number
}
/**
 * Answer to hello. The connection is ready.
 */
export interface ServerWelcome {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "welcome"
/**
 * The id of the command this message answers.
 */
replyTo: string
/**
 * The version the bridge will speak.
 */
protocolVersion: 1
/**
 * Version of the bridge program.
 */
bridgeVersion: string
state: State
}
/**
 * Everything a client needs to draw the devices screen.
 */
export interface State {
/**
 * True when the simulated devices are in use.
 */
simulatorMode: boolean
/**
 * True while a scan runs.
 */
scanning: boolean
/**
 * All known devices.
 */
devices: Device[]
sources: Sources
sourceOverrides: Sources1
control: ControlState
/**
 * Capabilities of the control device, or null without one.
 */
capabilities: (Capabilities | null)
}
/**
 * A trainer or sensor.
 */
export interface Device {
/**
 * Stable id of the device on this machine.
 */
id: string
/**
 * Advertised name.
 */
name: string
kind: DeviceKind
/**
 * Signal strength in dBm, or null when unknown.
 */
rssi: (number | null)
/**
 * Services the device offers.
 */
services: ServiceKind[]
status: DeviceStatus
/**
 * True when the bridge reconnects to it automatically.
 */
remembered: boolean
}
/**
 * The device currently supplying each metric.
 */
export interface Sources {
/**
 * Device id for power, or null.
 */
power: (string | null)
/**
 * Device id for cadence, or null.
 */
cadence: (string | null)
/**
 * Device id for heartRate, or null.
 */
heartRate: (string | null)
/**
 * Device id for speed, or null.
 */
speed: (string | null)
/**
 * Device id for control, or null.
 */
control: (string | null)
}
/**
 * The user's explicit choices; null means automatic.
 */
export interface Sources1 {
/**
 * Device id for power, or null.
 */
power: (string | null)
/**
 * Device id for cadence, or null.
 */
cadence: (string | null)
/**
 * Device id for heartRate, or null.
 */
heartRate: (string | null)
/**
 * Device id for speed, or null.
 */
speed: (string | null)
/**
 * Device id for control, or null.
 */
control: (string | null)
}
/**
 * Trainer control as the bridge last set it.
 */
export interface ControlState {
/**
 * The trainer being controlled, or null.
 */
deviceId: (string | null)
/**
 * True once the trainer accepted control.
 */
granted: boolean
mode: ControlMode
/**
 * ERG target, or null outside ERG mode.
 */
ergWatts: (number | null)
/**
 * Simulation parameters, or null outside simulation mode.
 */
simulation: (SimulationParams | null)
}
/**
 * Road simulation parameters.
 */
export interface SimulationParams {
/**
 * Road gradient in percent.
 */
gradePct: number
/**
 * Headwind in metres per second.
 */
windMps: number
/**
 * Rolling resistance coefficient.
 */
crr: number
/**
 * Drag area in square metres.
 */
cda: number
}
/**
 * What the control device can do.
 */
export interface Capabilities {
/**
 * Accepts a target power.
 */
erg: boolean
/**
 * Accepts road simulation parameters.
 */
simulation: boolean
/**
 * Lowest settable power, or null when not reported.
 */
powerMinW: (number | null)
/**
 * Highest settable power, or null when not reported.
 */
powerMaxW: (number | null)
}
/**
 * The command succeeded.
 */
export interface ServerAck {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "ack"
/**
 * The id of the command this message answers.
 */
replyTo: string
}
/**
 * A command failed, or the bridge has a problem to report.
 */
export interface ServerError {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "error"
/**
 * The id of the failed command, or null when no command caused it.
 */
replyTo: (string | null)
code: ErrorCode
/**
 * Human-readable explanation.
 */
message: string
}
/**
 * Live rider data, sent four times per second.
 */
export interface ServerTelemetry {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "telemetry"
/**
 * Milliseconds since the Unix epoch.
 */
t: number
/**
 * Power in watts, or null when no source has a fresh value.
 */
powerW: (number | null)
/**
 * Cadence in rpm, or null.
 */
cadenceRpm: (number | null)
/**
 * Heart rate in beats per minute, or null.
 */
heartRateBpm: (number | null)
/**
 * Speed reported by the device in km/h, or null. The game computes its own speed.
 */
speedKph: (number | null)
/**
 * Status of each known device.
 */
devices: DeviceStatusEntry[]
}
/**
 * Status of one device.
 */
export interface DeviceStatusEntry {
/**
 * Device id.
 */
deviceId: string
status: DeviceStatus
}
/**
 * The full state, sent whenever anything in it changes.
 */
export interface ServerState {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "state"
state: State
}
/**
 * A device finished connecting.
 */
export interface ServerDeviceConnected {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "deviceConnected"
device: Device
}
/**
 * A device connection dropped.
 */
export interface ServerDeviceLost {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "deviceLost"
/**
 * Id of the lost device.
 */
deviceId: string
/**
 * True when the bridge keeps trying to reconnect.
 */
reconnecting: boolean
}
/**
 * The trainer accepted the bridge as its controller.
 */
export interface ServerControlGranted {
/**
 * Protocol version. Always 1 for this schema.
 */
v: 1
type: "controlGranted"
/**
 * Id of the trainer.
 */
deviceId: string
}
