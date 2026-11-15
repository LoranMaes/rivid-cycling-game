import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrainerError, type TrainerEvent, type TrainerLink } from "./link";
import type { Device, State } from "./protocol.gen";
import { createWsTrainerLink } from "./wsLink";

/** A WebSocket the test drives by hand. */
class FakeSocket {
  static instances: FakeSocket[] = [];
  static get latest(): FakeSocket {
    const socket = FakeSocket.instances.at(-1);
    if (!socket) throw new Error("no socket was opened");
    return socket;
  }

  sent: Record<string, unknown>[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.();
  }

  open(): void {
    this.onopen?.();
  }

  receive(message: object): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  get lastSent(): Record<string, unknown> {
    const message = this.sent.at(-1);
    if (!message) throw new Error("nothing was sent");
    return message;
  }
}

const trainer: Device = {
  id: "sim:trainer",
  name: "Simulated trainer",
  kind: "simulated",
  rssi: null,
  services: ["ftms"],
  status: "connected",
  remembered: false,
};

const emptySources = { power: null, cadence: null, heartRate: null, speed: null, control: null };

const state: State = {
  simulatorMode: true,
  scanning: false,
  devices: [trainer],
  sources: { ...emptySources, power: "sim:trainer" },
  sourceOverrides: emptySources,
  control: { deviceId: "sim:trainer", granted: false, mode: "none", ergWatts: null, simulation: null },
  capabilities: null,
};

function connect(): { link: TrainerLink; socket: FakeSocket } {
  const link = createWsTrainerLink({
    url: "ws://127.0.0.1:8765",
    WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
  });
  return { link, socket: FakeSocket.latest };
}

/** A link that has completed the handshake. */
function ready(): { link: TrainerLink; socket: FakeSocket } {
  const { link, socket } = connect();
  socket.open();
  socket.receive({ v: 1, type: "welcome", replyTo: socket.lastSent.id, protocolVersion: 1, bridgeVersion: "0.1.0", state });
  return { link, socket };
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.instances = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe("handshake", () => {
  it("sends hello on open and becomes open on welcome", () => {
    const { link, socket } = connect();
    expect(link.status.value).toBe("connecting");
    expect(socket.url).toBe("ws://127.0.0.1:8765");
    socket.open();
    expect(socket.sent).toHaveLength(1);
    expect(socket.lastSent).toMatchObject({ v: 1, type: "hello", client: "game", protocolVersions: [1] });
    expect(typeof socket.lastSent.id).toBe("string");
    expect(link.status.value).toBe("connecting");

    socket.receive({ v: 1, type: "welcome", replyTo: socket.lastSent.id, protocolVersion: 1, bridgeVersion: "0.1.0", state });
    expect(link.status.value).toBe("open");
    expect(link.state.value).toEqual(state);
  });

  it("goes incompatible when the bridge speaks another version", () => {
    const { link, socket } = connect();
    socket.open();
    socket.receive({ v: 1, type: "welcome", replyTo: socket.lastSent.id, protocolVersion: 2, bridgeVersion: "9.0.0", state });
    expect(link.status.value).toBe("incompatible");
    expect(socket.closed).toBe(true);
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(socket.sent).toHaveLength(1);
  });

  it("goes incompatible when the bridge rejects the client's version", () => {
    const { link, socket } = connect();
    socket.open();
    socket.receive({ v: 1, type: "error", replyTo: socket.lastSent.id, code: "unsupportedVersion", message: "no" });
    expect(link.status.value).toBe("incompatible");
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.instances).toHaveLength(1);
  });
});

describe("commands", () => {
  it("resolves a command on ack with the same replyTo", async () => {
    const { link, socket } = ready();
    const done = link.setErgTarget(200);
    expect(socket.lastSent).toMatchObject({ v: 1, type: "setErgTarget", watts: 200 });
    socket.receive({ v: 1, type: "ack", replyTo: socket.lastSent.id });
    await expect(done).resolves.toBeUndefined();
  });

  it("gives every command its own id", () => {
    const { link, socket } = ready();
    void link.setErgTarget(100);
    void link.setErgTarget(110);
    const ids = socket.sent.map((message) => message.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("sends each command in its wire form", () => {
    const { link, socket } = ready();
    const sent = (): Record<string, unknown> => {
      const { v: _v, id: _id, ...rest } = socket.lastSent;
      return rest;
    };
    void link.scanDevices();
    expect(sent()).toEqual({ type: "scanDevices" });
    void link.scanDevices(5000);
    expect(sent()).toEqual({ type: "scanDevices", durationMs: 5000 });
    void link.connectDevice("a");
    expect(sent()).toEqual({ type: "connectDevice", deviceId: "a" });
    void link.disconnectDevice("a");
    expect(sent()).toEqual({ type: "disconnectDevice", deviceId: "a" });
    void link.setSource("power", null);
    expect(sent()).toEqual({ type: "setSource", metric: "power", deviceId: null });
    void link.setSimulation({ gradePct: 4.5, windMps: 0, crr: 0.004, cda: 0.32 });
    expect(sent()).toEqual({ type: "setSimulation", gradePct: 4.5, windMps: 0, crr: 0.004, cda: 0.32 });
    void link.setSimulatorMode(true);
    expect(sent()).toEqual({ type: "setSimulatorMode", enabled: true });
    void link.setSimulatorInput({ powerW: 220 });
    expect(sent()).toEqual({ type: "setSimulatorInput", powerW: 220 });
  });

  it("rejects with the bridge error code", async () => {
    const { link, socket } = ready();
    const done = link.setSimulation({ gradePct: 5, windMps: 0, crr: 0.004, cda: 0.32 });
    socket.receive({ v: 1, type: "error", replyTo: socket.lastSent.id, code: "unsupported", message: "No simulation mode." });
    const error = await done.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TrainerError);
    expect(error).toMatchObject({ code: "unsupported", message: "No simulation mode." });
  });

  it("rejects with timeout after 5 s without a reply", async () => {
    const { link } = ready();
    const done = link.setErgTarget(200).catch((reason: unknown) => reason);
    vi.advanceTimersByTime(4_999);
    let settled = false;
    void done.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await done).toMatchObject({ code: "timeout" });
  });

  it("rejects at once when the bridge is not connected", async () => {
    const { link, socket } = connect();
    await expect(link.setErgTarget(200)).rejects.toMatchObject({ code: "notConnected" });
    expect(socket.sent).toHaveLength(0);
  });
});

describe("pushed messages", () => {
  it("updates telemetry and state signals", () => {
    const { link, socket } = ready();
    const telemetry = {
      v: 1,
      type: "telemetry",
      t: 1794310591123,
      powerW: 212,
      cadenceRpm: 88,
      heartRateBpm: 143,
      speedKph: 31.2,
      devices: [{ deviceId: "sim:trainer", status: "connected" }],
    };
    socket.receive(telemetry);
    expect(link.telemetry.value).toEqual(telemetry);

    const scanning = { ...state, scanning: true };
    socket.receive({ v: 1, type: "state", state: scanning });
    expect(link.state.value).toEqual(scanning);
  });

  it("forwards device events to listeners and stops after unsubscribe", () => {
    const { link, socket } = ready();
    const events: TrainerEvent[] = [];
    const unsubscribe = link.onEvent((event) => events.push(event));
    socket.receive({ v: 1, type: "deviceConnected", device: trainer });
    socket.receive({ v: 1, type: "deviceLost", deviceId: "sim:trainer", reconnecting: true });
    socket.receive({ v: 1, type: "controlGranted", deviceId: "sim:trainer" });
    socket.receive({ v: 1, type: "error", replyTo: null, code: "bluetoothUnavailable", message: "Bluetooth is off." });
    expect(events).toEqual([
      { type: "deviceConnected", device: trainer },
      { type: "deviceLost", deviceId: "sim:trainer", reconnecting: true },
      { type: "controlGranted", deviceId: "sim:trainer" },
      { type: "error", code: "bluetoothUnavailable", message: "Bluetooth is off." },
    ]);
    unsubscribe();
    socket.receive({ v: 1, type: "controlGranted", deviceId: "sim:trainer" });
    expect(events).toHaveLength(4);
  });

  it("ignores a message with v other than 1, and anything that is not JSON", () => {
    const { link, socket } = ready();
    socket.receive({ v: 2, type: "state", state: { ...state, scanning: true } });
    socket.onmessage?.({ data: "not json" });
    expect(link.state.value).toEqual(state);
    expect(link.status.value).toBe("open");
  });
});

describe("losing the bridge", () => {
  it("on close: status closed, data cleared, pending commands reject notConnected", async () => {
    const { link, socket } = ready();
    socket.receive({ v: 1, type: "telemetry", t: 1, powerW: 200, cadenceRpm: 90, heartRateBpm: 140, speedKph: 30, devices: [] });
    const done = link.setErgTarget(200).catch((reason: unknown) => reason);
    socket.close();
    expect(link.status.value).toBe("closed");
    expect(link.telemetry.value).toBeNull();
    expect(link.state.value).toBeNull();
    expect(await done).toMatchObject({ code: "notConnected" });
  });

  it("reconnects after 1 s and says hello again", () => {
    const { link, socket } = ready();
    socket.close();
    vi.advanceTimersByTime(999);
    expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances).toHaveLength(2);
    expect(link.status.value).toBe("connecting");

    const next = FakeSocket.latest;
    next.open();
    expect(next.lastSent).toMatchObject({ type: "hello" });
    next.receive({ v: 1, type: "welcome", replyTo: next.lastSent.id, protocolVersion: 1, bridgeVersion: "0.1.0", state });
    expect(link.status.value).toBe("open");
    expect(link.state.value).toEqual(state);
  });

  it("keeps retrying while the bridge stays down", () => {
    const { socket } = connect();
    socket.close();
    vi.advanceTimersByTime(1_000);
    FakeSocket.latest.close();
    vi.advanceTimersByTime(1_000);
    expect(FakeSocket.instances).toHaveLength(3);
  });

  it("close() stops for good", () => {
    const { link, socket } = ready();
    link.close();
    expect(socket.closed).toBe(true);
    expect(link.status.value).toBe("closed");
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.instances).toHaveLength(1);
  });
});
