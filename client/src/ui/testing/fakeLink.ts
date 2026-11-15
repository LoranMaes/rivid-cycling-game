// A TrainerLink for component tests: records every command and lets the test push data.

import { signal } from "@preact/signals";
import { type LinkStatus, type State, type Telemetry, TrainerError, type TrainerEvent, type TrainerLink } from "../../trainer/link";

const noSources = { power: null, cadence: null, heartRate: null, speed: null, control: null };

export const emptyState: State = {
  simulatorMode: false,
  scanning: false,
  devices: [],
  sources: noSources,
  sourceOverrides: noSources,
  control: { deviceId: null, granted: false, mode: "none", ergWatts: null, simulation: null },
  capabilities: null,
};

export interface FakeLink extends TrainerLink {
  /** Every command sent, in order. */
  calls: { method: string; args: unknown[] }[];
  /** The arguments of each call to one command. */
  callsTo(method: string): unknown[][];
  push(change: Partial<State>): void;
  pushTelemetry(change: Partial<Telemetry>): void;
  setStatus(status: LinkStatus): void;
  emit(event: TrainerEvent): void;
  /** Makes the next command reject with this message. */
  failNext(message: string): void;
}

export function createFakeLink(initial: Partial<State> = {}): FakeLink {
  const status = signal<LinkStatus>("open");
  const state = signal<State | null>({ ...emptyState, ...initial });
  const telemetry = signal<Telemetry | null>(null);
  const listeners = new Set<(event: TrainerEvent) => void>();
  const calls: FakeLink["calls"] = [];
  let failure: string | null = null;

  const command =
    (method: string) =>
    (...args: unknown[]): Promise<void> => {
      calls.push({ method, args });
      if (failure === null) return Promise.resolve();
      const error = new TrainerError("internal", failure);
      failure = null;
      return Promise.reject(error);
    };

  return {
    status,
    state,
    telemetry,
    calls,
    callsTo: (method) => calls.filter((call) => call.method === method).map((call) => call.args),
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    scanDevices: command("scanDevices"),
    connectDevice: command("connectDevice"),
    disconnectDevice: command("disconnectDevice"),
    setSource: command("setSource"),
    setErgTarget: command("setErgTarget"),
    setSimulation: command("setSimulation"),
    setSimulatorMode: command("setSimulatorMode"),
    setSimulatorInput: command("setSimulatorInput"),
    close: () => {},
    push(change) {
      state.value = { ...(state.value ?? emptyState), ...change };
    },
    pushTelemetry(change) {
      telemetry.value = {
        v: 1,
        type: "telemetry",
        t: 0,
        powerW: null,
        cadenceRpm: null,
        heartRateBpm: null,
        speedKph: null,
        devices: [],
        ...change,
      };
    },
    setStatus(next) {
      status.value = next;
    },
    emit(event) {
      for (const listener of listeners) listener(event);
    },
    failNext(message) {
      failure = message;
    },
  };
}
