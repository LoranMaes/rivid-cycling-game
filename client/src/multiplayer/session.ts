// One rider's place in a room on the relay: who else is there, where they are, what is said.
//
// The session owns the WebSocket. It joins the room, keeps the list of peers up to date, sends this
// rider's state no faster than the protocol allows, and when the connection drops it reconnects and
// joins again by itself. Rendering and UI read its signals; nothing here draws anything.

import { type ReadonlySignal, batch, signal } from "@preact/signals";
import {
  type ClientMessage,
  type ErrorCode,
  LIMITS,
  type Rider,
  type RiderState,
  type ServerMessage,
  type StampedState,
  chatMessage,
  cleanChatText,
  joinMessage,
  parseServerMessage,
  pingMessage,
  signalMessage,
  stateMessage,
  toWireState,
} from "./protocol";

/**
 * A function-typed property that accepts handlers taking a narrower or a wider event, as the DOM's
 * own `on...` properties do. Declared through a method because TypeScript checks only methods this
 * leniently; it is what lets a real `WebSocket` and a test's fake both fit `SocketLike`.
 */
type Handler<E> = { handle(event: E): void }["handle"];

/** The part of a WebSocket the session uses. The browser's and Node's `WebSocket` both fit. */
export interface SocketLike {
  send(data: string): void;
  close(): void;
  onopen: Handler<unknown> | null;
  onmessage: Handler<{ data: unknown }> | null;
  onclose: Handler<unknown> | null;
  onerror: Handler<unknown> | null;
}

export interface SessionOptions {
  /** The relay, for example `ws://127.0.0.1:8787`. */
  url: string;
  /** The room code: 4 to 12 letters and digits. See `generateRoomCode` and `normaliseRoomCode`. */
  room: string;
  /** This rider's display name. The relay cleans it; `self` holds the result. */
  name: string;
  /** Opens the socket. For tests; defaults to the platform's `WebSocket`. */
  socket?: (url: string) => SocketLike;
  /** The clock `receivedAt` is read from, in milliseconds. Defaults to `performance.now()`. */
  now?: () => number;
  /** First pause before reconnecting; it doubles with every failed try. Default 500. */
  reconnectMinMs?: number;
  /** The longest pause between tries. Default 10 000. */
  reconnectMaxMs?: number;
  /** How often the relay is pinged, which is also how often the connection is checked. Default 5000. */
  pingMs?: number;
  /** A connection that delivers nothing for this long after a ping is taken for dead and replaced. Default 15 000. */
  silenceMs?: number;
  /** Spreads reconnects out so that a restarted relay is not hit by everyone at once. Default `Math.random`. */
  random?: () => number;
}

/**
 * - `connecting`: reaching the relay and joining, for the first time.
 * - `open`: in the room.
 * - `reconnecting`: the connection dropped; the session is getting back in by itself.
 * - `refused`: the relay will not have this rider (room full, relay full, wrong version, bad code).
 *   `error` says why. The session has stopped; make a new one to try again.
 * - `closed`: `leave()` was called.
 */
export type SessionStatus = "connecting" | "open" | "reconnecting" | "refused" | "closed";

export interface SessionError {
  code: ErrorCode;
  message: string;
}

/** This rider as the room sees them. The id changes with every reconnect. */
export interface Self {
  id: string;
  name: string;
  colour: number;
  room: string;
}

/** Who a peer is. Changes only when someone joins or leaves. */
export interface RosterEntry {
  id: string;
  name: string;
  /** Index into the palette, 0 to 15, unique within the room. */
  colour: number;
}

export interface Peer extends RosterEntry {
  /** The last state they sent, or `null` if none has arrived yet. `t` is the relay's clock. */
  state: StampedState | null;
  /** When that state arrived, on the session's clock (`session.now()`); `null` with no state. */
  receivedAt: number | null;
}

export interface ChatLine {
  /** Counts up; unique within the session, for use as a list key. */
  seq: number;
  /** The sender's rider id. */
  from: string;
  /** The sender's name and colour at the time; they may have left since. */
  name: string;
  colour: number;
  text: string;
  /** The relay's clock: milliseconds since the Unix epoch. */
  t: number;
  /** Sent by this rider. */
  own: boolean;
}

export interface Session {
  readonly status: ReadonlySignal<SessionStatus>;
  /** Why the relay refused, or the last thing it objected to (such as chatting too fast). */
  readonly error: ReadonlySignal<SessionError | null>;
  /** `null` until joined, and again while reconnecting. */
  readonly self: ReadonlySignal<Self | null>;
  /**
   * The other riders with their last states. A new array on every state received, so many times a
   * second: read it from the render loop, and give lists on screen `roster` instead.
   */
  readonly peers: ReadonlySignal<readonly Peer[]>;
  /** The other riders, without their states. Changes only when someone joins or leaves. */
  readonly roster: ReadonlySignal<readonly RosterEntry[]>;
  /** The chat so far, oldest first, at most `CHAT_HISTORY` lines. */
  readonly chat: ReadonlySignal<readonly ChatLine[]>;

  /** The clock `Peer.receivedAt` is read from. Pass its value to `peers.ts` as `nowMs`. */
  now(): number;
  /**
   * Reports this rider's state. Call it every frame: the session sends at most ten a second while
   * the rider moves and one a second while they stand still, always the latest.
   */
  send(state: RiderState): void;
  /** Sends a chat line. `false` if there was nothing to send or no room to send it to. */
  sendChat(text: string): boolean;
  /** Sends signalling data to one peer. `false` if not in a room or the peer is not in it. */
  sendSignal(to: string, data: unknown): boolean;
  /** Subscribes to signalling data from peers. Returns the function that unsubscribes. */
  onSignal(listener: (from: string, data: unknown) => void): () => void;
  /** Leaves the room for good and closes the connection. */
  leave(): void;
}

/** Chat lines kept; older ones are dropped. */
export const CHAT_HISTORY = 100;
/** The shortest time between two states sent. */
export const STATE_INTERVAL_MS = 1000 / LIMITS.stateHz;
/** How often an unchanged state is repeated, so that a rider standing still is not taken for gone. */
export const IDLE_STATE_INTERVAL_MS = 1000;

/** Refusals that trying again will not change. */
const FINAL_REFUSALS: readonly ErrorCode[] = ["roomFull", "serverFull", "unsupportedVersion", "badRequest"];

/** Whether two states put the rider in the same place doing the same thing, as far as drawing goes. */
function sameMotion(a: RiderState, b: RiderState): boolean {
  return (
    a.route === b.route &&
    a.distanceM === b.distanceM &&
    a.direction === b.direction &&
    a.speedMps === b.speedMps &&
    a.paused === b.paused
  );
}

export function createSession(options: SessionOptions): Session {
  const openSocket = options.socket ?? ((url: string): SocketLike => new WebSocket(url));
  const now = options.now ?? (() => performance.now());
  const random = options.random ?? Math.random;
  const reconnectMinMs = options.reconnectMinMs ?? 500;
  const reconnectMaxMs = options.reconnectMaxMs ?? 10_000;
  const pingMs = options.pingMs ?? 5000;
  const silenceMs = options.silenceMs ?? 15_000;

  const status = signal<SessionStatus>("connecting");
  const error = signal<SessionError | null>(null);
  const self = signal<Self | null>(null);
  const peers = signal<readonly Peer[]>([]);
  const roster = signal<readonly RosterEntry[]>([]);
  const chat = signal<readonly ChatLine[]>([]);

  /** The peers by id, in the order they joined. The signals are views of this. */
  const known = new Map<string, Peer>();
  const signalListeners = new Set<(from: string, data: unknown) => void>();

  let socket: SocketLike | null = null;
  let failedTries = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  /** When the oldest ping still without any sign of life after it was sent; `null` if there is none. */
  let unansweredSince: number | null = null;
  let nextChatSeq = 1;

  /** The newest state handed to `send`, ready for the wire; what was last sent, and when. */
  let latest: RiderState | null = null;
  let sent: RiderState | null = null;
  let sentAt = Number.NEGATIVE_INFINITY;
  let sendTimer: ReturnType<typeof setTimeout> | null = null;

  const stopped = (): boolean => status.value === "closed" || status.value === "refused";

  function publishPeers(rosterChanged: boolean): void {
    batch(() => {
      peers.value = [...known.values()];
      if (rosterChanged) roster.value = peers.value.map(({ id, name, colour }) => ({ id, name, colour }));
    });
  }

  function toPeer(rider: Rider, relayNow: number | null): Peer {
    if (rider.state === null) return { id: rider.id, name: rider.name, colour: rider.colour, state: null, receivedAt: null };
    // A state in the roster was sent some time ago. Both stamps are the relay's, so their
    // difference is its true age whatever this computer's clock says.
    const ageMs = relayNow === null ? 0 : Math.max(0, relayNow - rider.state.t);
    return { id: rider.id, name: rider.name, colour: rider.colour, state: rider.state, receivedAt: now() - ageMs };
  }

  function transmit(message: ClientMessage): void {
    try {
      socket?.send(JSON.stringify(message));
    } catch {
      // A socket that is closing throws; its `close` event is what gets handled.
    }
  }

  // ---- Connecting ------------------------------------------------------------------------------

  function connect(): void {
    reconnectTimer = null;
    let ws: SocketLike;
    try {
      ws = openSocket(options.url);
    } catch {
      // A URL the platform will not open. Treated like a failed try: the caller sees
      // "reconnecting" rather than an exception out of a timer.
      scheduleReconnect();
      return;
    }
    socket = ws;
    unansweredSince = null;
    ws.onopen = () => {
      if (socket === ws) transmit(joinMessage(options.room, options.name));
    };
    ws.onmessage = (event) => {
      if (socket === ws) receive(event.data);
    };
    ws.onclose = () => {
      if (socket === ws) lost();
    };
    // A failed connection also fires `close`, which is where it is handled.
    ws.onerror = () => {};
    pingTimer = setInterval(checkConnection, pingMs);
  }

  /** Lets go of the socket without reacting to its `close`. */
  function dropSocket(): void {
    const ws = socket;
    socket = null;
    if (pingTimer !== null) clearInterval(pingTimer);
    if (sendTimer !== null) clearTimeout(sendTimer);
    pingTimer = null;
    sendTimer = null;
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
    try {
      ws.close();
    } catch {
      // Already closed.
    }
  }

  /** The connection is gone and nobody asked for that: get back in. */
  function lost(): void {
    dropSocket();
    if (stopped()) return;
    // The peers stay as they were: if the room is still there in a moment they carry on without a
    // flicker, and if not they fade out for lack of news like anyone else who goes quiet.
    batch(() => {
      self.value = null;
      status.value = "reconnecting";
    });
    scheduleReconnect();
  }

  function scheduleReconnect(): void {
    const pause = Math.min(reconnectMaxMs, reconnectMinMs * 2 ** failedTries);
    failedTries += 1;
    // 80% to 120% of the pause.
    reconnectTimer = setTimeout(connect, pause * (0.8 + 0.4 * random()));
  }

  function checkConnection(): void {
    // A dead network can take minutes to produce a `close`. Silence is the quicker sign: the relay
    // answers every ping, so a live connection is never quiet for long after one. The silence is
    // measured from a ping, not from the last message: a hidden tab's timers may run only once a
    // minute, and a quiet minute alone in a room is no reason to reconnect.
    if (unansweredSince !== null && now() - unansweredSince > silenceMs) return lost();
    unansweredSince ??= now();
    transmit(pingMessage());
  }

  function refuse(code: ErrorCode, message: string): void {
    batch(() => {
      error.value = { code, message };
      status.value = "refused";
      self.value = null;
    });
    dropSocket();
    known.clear();
    publishPeers(true);
  }

  // ---- Receiving -------------------------------------------------------------------------------

  function receive(data: unknown): void {
    const message = parseServerMessage(data);
    if (message === null) return;
    unansweredSince = null;
    if (self.value === null) return beforeJoined(message);

    switch (message.type) {
      case "joined": {
        if (message.rider.id === self.value.id) return;
        known.set(message.rider.id, toPeer(message.rider, null));
        return publishPeers(true);
      }
      case "left":
        if (known.delete(message.id)) publishPeers(true);
        return;
      case "state": {
        const peer = known.get(message.id);
        if (!peer) return;
        const { v: _v, type: _type, id: _id, ...state } = message;
        known.set(message.id, { ...peer, state, receivedAt: now() });
        return publishPeers(false);
      }
      case "chat":
        return addChat(message.id, message.text, message.t);
      case "signal":
        if (!known.has(message.from)) return;
        for (const listener of signalListeners) listener(message.from, message.data);
        return;
      case "error":
        error.value = { code: message.code, message: message.message };
        return;
      case "welcome":
      case "pong":
        return;
    }
  }

  /** Until the relay's `welcome`, only that or a refusal means anything. */
  function beforeJoined(message: ServerMessage): void {
    if (message.type === "error") {
      // Anything else (too many tries, say) passes: the relay hangs up and the session tries again.
      if (FINAL_REFUSALS.includes(message.code)) refuse(message.code, message.message);
      return;
    }
    if (message.type !== "welcome") return;

    failedTries = 0;
    known.clear();
    for (const rider of message.riders) known.set(rider.id, toPeer(rider, message.t));
    batch(() => {
      self.value = { id: message.id, name: message.name, colour: message.colour, room: message.room };
      status.value = "open";
      error.value = null;
      publishPeers(true);
    });
    // Tell the room where this rider is straight away, not at the next change.
    sent = null;
    sentAt = Number.NEGATIVE_INFINITY;
    if (latest !== null) sendLatest();
  }

  function addChat(from: string, text: string, t: number): void {
    const me = self.value;
    const author = me && from === me.id ? me : known.get(from);
    if (!me || !author) return;
    const line: ChatLine = { seq: nextChatSeq++, from, name: author.name, colour: author.colour, text, t, own: from === me.id };
    chat.value = [...chat.value, line].slice(-CHAT_HISTORY);
  }

  // ---- Sending state ---------------------------------------------------------------------------

  function sendLatest(): void {
    if (sendTimer !== null) clearTimeout(sendTimer);
    sendTimer = null;
    if (latest === null || status.value !== "open") return;
    sent = latest;
    sentAt = now();
    transmit(stateMessage(latest));
  }

  function send(state: RiderState): void {
    const wire = toWireState(state);
    if (wire === null || stopped()) return;
    latest = wire;
    // Not in the room right now: the latest state goes out with the next `welcome`.
    if (status.value !== "open") return;

    const unchanged = sent !== null && sameMotion(sent, wire);
    const wait = sentAt + (unchanged ? IDLE_STATE_INTERVAL_MS : STATE_INTERVAL_MS) - now();
    if (wait <= 0) return sendLatest();
    // A change that came too soon after the last send still goes out, as soon as it may. This
    // matters for the last state before a stop: without it the room would never hear of the stop.
    if (!unchanged && sendTimer === null) sendTimer = setTimeout(sendLatest, wait);
  }

  connect();

  return {
    status,
    error,
    self,
    peers,
    roster,
    chat,
    now,
    send,
    sendChat(text) {
      const cleaned = cleanChatText(text);
      if (cleaned === "" || status.value !== "open") return false;
      transmit(chatMessage(cleaned));
      return true;
    },
    sendSignal(to, data) {
      if (status.value !== "open" || !known.has(to)) return false;
      transmit(signalMessage(to, data));
      return true;
    },
    onSignal(listener) {
      signalListeners.add(listener);
      return () => signalListeners.delete(listener);
    },
    leave() {
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      dropSocket();
      latest = null;
      known.clear();
      batch(() => {
        // A refusal stays on show: it is the reason the session ended.
        if (status.value !== "refused") status.value = "closed";
        self.value = null;
        publishPeers(true);
      });
    },
  };
}
