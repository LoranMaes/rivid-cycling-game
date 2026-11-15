// TrainerLink over a WebSocket to the desktop bridge.

import { signal } from "@preact/signals";
import { type LinkStatus, type Telemetry, TrainerError, type TrainerEvent, type TrainerLink } from "./link";
import type { ClientMessage, ServerMessage, State } from "./protocol.gen";

const PROTOCOL_VERSION = 1;

export interface WsTrainerLinkOptions {
  url: string;
  /** For tests. Defaults to the platform WebSocket. */
  WebSocketImpl?: typeof WebSocket;
  /** Pause before trying to reach the bridge again. Default 1000. */
  reconnectMs?: number;
  /** How long a command may wait for its reply. Default 5000. */
  requestTimeoutMs?: number;
}

/** A command without the envelope fields the link fills in. */
type Command = ClientMessage extends infer M ? (M extends ClientMessage ? Omit<M, "v" | "id"> : never) : never;

interface Pending {
  resolve: () => void;
  reject: (error: TrainerError) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function createWsTrainerLink(options: WsTrainerLinkOptions): TrainerLink {
  const WebSocketImpl = options.WebSocketImpl ?? WebSocket;
  const reconnectMs = options.reconnectMs ?? 1000;
  const requestTimeoutMs = options.requestTimeoutMs ?? 5000;

  const status = signal<LinkStatus>("connecting");
  const state = signal<State | null>(null);
  const telemetry = signal<Telemetry | null>(null);
  const listeners = new Set<(event: TrainerEvent) => void>();
  const pending = new Map<string, Pending>();

  let socket: WebSocket | null = null;
  let helloId: string | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let nextId = 1;
  let stopped = false;

  const newId = (): string => `c${nextId++}`;

  function emit(event: TrainerEvent): void {
    for (const listener of listeners) listener(event);
  }

  function failPending(error: () => TrainerError): void {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(error());
    }
    pending.clear();
  }

  function open(): void {
    status.value = "connecting";
    const ws = new WebSocketImpl(options.url);
    socket = ws;
    ws.onopen = () => {
      helloId = newId();
      ws.send(
        JSON.stringify({ v: PROTOCOL_VERSION, type: "hello", id: helloId, client: "game", protocolVersions: [PROTOCOL_VERSION] }),
      );
    };
    ws.onmessage = (event: MessageEvent) => {
      if (socket === ws && typeof event.data === "string") receive(event.data);
    };
    ws.onclose = () => {
      if (socket === ws) lost();
    };
    // A failed connection also fires `close`, which is where it is handled.
    ws.onerror = () => {};
  }

  /** The bridge went away: clear everything that came from it and try again later. */
  function lost(): void {
    socket = null;
    telemetry.value = null;
    state.value = null;
    failPending(() => new TrainerError("notConnected", "The connection to the bridge was lost."));
    if (status.value === "incompatible") return;
    status.value = "closed";
    if (!stopped) reconnectTimer = setTimeout(open, reconnectMs);
  }

  function incompatible(): void {
    status.value = "incompatible";
    socket?.close();
  }

  function receive(text: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(text) as ServerMessage;
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null || message.v !== PROTOCOL_VERSION) return;

    switch (message.type) {
      case "welcome":
        if ((message.protocolVersion as number) !== PROTOCOL_VERSION) return incompatible();
        state.value = message.state;
        status.value = "open";
        return;
      case "ack":
        return settle(message.replyTo, null);
      case "error":
        if (message.replyTo !== null && message.replyTo === helloId) {
          if (message.code === "unsupportedVersion") incompatible();
          return;
        }
        if (message.replyTo !== null && pending.has(message.replyTo)) {
          return settle(message.replyTo, new TrainerError(message.code, message.message));
        }
        return emit({ type: "error", code: message.code, message: message.message });
      case "telemetry":
        telemetry.value = message;
        return;
      case "state":
        state.value = message.state;
        return;
      case "deviceConnected":
        return emit({ type: "deviceConnected", device: message.device });
      case "deviceLost":
        return emit({ type: "deviceLost", deviceId: message.deviceId, reconnecting: message.reconnecting });
      case "controlGranted":
        return emit({ type: "controlGranted", deviceId: message.deviceId });
    }
  }

  function settle(id: string, error: TrainerError | null): void {
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    clearTimeout(request.timer);
    if (error) request.reject(error);
    else request.resolve();
  }

  function request(command: Command): Promise<void> {
    const ws = socket;
    if (status.value !== "open" || !ws) {
      return Promise.reject(new TrainerError("notConnected", "The bridge is not connected."));
    }
    const id = newId();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new TrainerError("timeout", "The bridge did not answer in time."));
      }, requestTimeoutMs);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ v: PROTOCOL_VERSION, id, ...command }));
    });
  }

  open();

  return {
    status,
    state,
    telemetry,
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    scanDevices: (durationMs) =>
      request(durationMs === undefined ? { type: "scanDevices" } : { type: "scanDevices", durationMs }),
    connectDevice: (deviceId) => request({ type: "connectDevice", deviceId }),
    disconnectDevice: (deviceId) => request({ type: "disconnectDevice", deviceId }),
    setSource: (metric, deviceId) => request({ type: "setSource", metric, deviceId }),
    setErgTarget: (watts) => request({ type: "setErgTarget", watts }),
    setSimulation: (params) => request({ type: "setSimulation", ...params }),
    setSimulatorMode: (enabled) => request({ type: "setSimulatorMode", enabled }),
    setSimulatorInput: (input) => request({ type: "setSimulatorInput", ...input }),
    close() {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
      status.value = "closed";
    },
  };
}
