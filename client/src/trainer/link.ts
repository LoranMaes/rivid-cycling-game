// The one interface the game uses to reach trainers and sensors.
//
// Today the only implementation speaks WebSocket to the desktop bridge (wsLink.ts). A phone build
// can add one that calls the trainer library in-process; nothing else in the client needs to change.

import type { ReadonlySignal } from "@preact/signals";
import type { Device, ErrorCode, Metric, ServerTelemetry, SimulationParams, State } from "./protocol.gen";

export type { Device, ErrorCode, Metric, SimulationParams, State };

/** Live rider data as the bridge sends it, four times per second. */
export type Telemetry = ServerTelemetry;

/**
 * - `connecting`: reaching the bridge or shaking hands.
 * - `open`: ready for commands.
 * - `closed`: the bridge is not reachable; the link retries by itself.
 * - `incompatible`: the bridge speaks a protocol version this client does not; no retry.
 */
export type LinkStatus = "connecting" | "open" | "closed" | "incompatible";

export class TrainerError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "TrainerError";
  }
}

export type TrainerEvent =
  | { type: "deviceConnected"; device: Device }
  | { type: "deviceLost"; deviceId: string; reconnecting: boolean }
  | { type: "controlGranted"; deviceId: string }
  | { type: "error"; code: ErrorCode; message: string };

export interface TrainerLink {
  readonly status: ReadonlySignal<LinkStatus>;
  /** Devices, sources and control. `null` until connected and again while the bridge is away. */
  readonly state: ReadonlySignal<State | null>;
  /** The latest sample, or `null` while there is none. */
  readonly telemetry: ReadonlySignal<Telemetry | null>;

  /** Subscribes to one-off events. Returns the function that unsubscribes. */
  onEvent(listener: (event: TrainerEvent) => void): () => void;

  // Every command resolves when the bridge confirms it and rejects with a TrainerError otherwise.
  scanDevices(durationMs?: number): Promise<void>;
  connectDevice(deviceId: string): Promise<void>;
  disconnectDevice(deviceId: string): Promise<void>;
  /** `deviceId: null` returns the metric to automatic choice. */
  setSource(metric: Metric, deviceId: string | null): Promise<void>;
  setErgTarget(watts: number): Promise<void>;
  setSimulation(params: SimulationParams): Promise<void>;
  setSimulatorMode(enabled: boolean): Promise<void>;
  setSimulatorInput(input: { powerW?: number; cadenceRpm?: number }): Promise<void>;

  /** Stops the link for good. */
  close(): void;
}
