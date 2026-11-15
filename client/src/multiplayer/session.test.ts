import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RiderState } from "./protocol";
import { CHAT_HISTORY, type Session, type SocketLike, createSession } from "./session";

/** A socket the test drives by hand. */
class FakeSocket implements SocketLike {
  sent: Record<string, unknown>[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {}

  send(data: string): void {
    if (this.closed) throw new Error("the socket is closed");
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  /** Closed by the client: a real socket's `close` event comes later, if anyone still listens. */
  close(): void {
    this.closed = true;
  }

  /** The connection dropped, or the relay closed it. */
  drop(): void {
    this.closed = true;
    this.onclose?.();
  }

  open(): void {
    this.onopen?.();
  }

  receive(message: object | string): void {
    this.onmessage?.({ data: typeof message === "string" ? message : JSON.stringify(message) });
  }

  sentOf(type: string): Record<string, unknown>[] {
    return this.sent.filter((message) => message.type === type);
  }
}

const mila = { id: "aa11", name: "Mila", colour: 0, state: null };
const jonas = { id: "bb22", name: "Jonas", colour: 2, state: null };

function riding(change: Partial<RiderState> = {}): RiderState {
  return {
    route: "loop",
    distanceM: 100,
    direction: 1,
    speedMps: 9,
    powerW: 200,
    cadenceRpm: 90,
    heartRateBpm: 140,
    paused: false,
    ...change,
  };
}

const wireState = (id: string, change: Partial<RiderState> = {}, t = 5000) => ({ v: 1, type: "state", id, t, ...riding(change) });

let sockets: FakeSocket[] = [];
let session: Session;

/** The socket most recently opened. */
function latest(): FakeSocket {
  const socket = sockets.at(-1);
  if (!socket) throw new Error("no socket was opened");
  return socket;
}

function start(options: { random?: () => number } = {}): FakeSocket {
  session = createSession({
    url: "ws://relay.test",
    room: "km7q2x",
    name: "Loran",
    socket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    now: () => Date.now(),
    random: options.random ?? (() => 0.5),
  });
  return latest();
}

function welcome(socket: FakeSocket, riders: object[] = [], id = "me00"): void {
  socket.receive({ v: 1, type: "welcome", id, name: "Loran", colour: 1, room: "KM7Q2X", t: 10_000, riders });
}

/** A session that has joined a room. */
function joined(riders: object[] = []): FakeSocket {
  const socket = start();
  socket.open();
  welcome(socket, riders);
  return socket;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  sockets = [];
});

afterEach(() => {
  session?.leave();
  vi.useRealTimers();
});

describe("joining", () => {
  it("joins the room once connected and opens on the relay's welcome", () => {
    const socket = start();
    expect(socket.url).toBe("ws://relay.test");
    expect(session.status.value).toBe("connecting");
    expect(socket.sent).toEqual([]);

    socket.open();
    expect(socket.sent).toEqual([{ v: 1, type: "join", room: "km7q2x", name: "Loran" }]);
    expect(session.status.value).toBe("connecting");

    welcome(socket, [mila]);
    expect(session.status.value).toBe("open");
    expect(session.self.value).toEqual({ id: "me00", name: "Loran", colour: 1, room: "KM7Q2X" });
    expect(session.roster.value).toEqual([{ id: "aa11", name: "Mila", colour: 0 }]);
    expect(session.peers.value).toEqual([{ ...mila, receivedAt: null }]);
  });

  it("dates a state from the roster by the relay's own clock", () => {
    const state = { t: 9_400, ...riding() };
    joined([{ ...mila, state }]);
    // The relay sent the roster at 10 000 on its clock, so the state was 600 ms old on arrival.
    expect(session.peers.value[0]).toEqual({ ...mila, state, receivedAt: session.now() - 600 });
  });

  it.each(["roomFull", "serverFull", "unsupportedVersion", "badRequest"])("stops for good when refused with %s", (code) => {
    const socket = start();
    socket.open();
    socket.receive({ v: 1, type: "error", code, message: "no" });
    expect(session.status.value).toBe("refused");
    expect(session.error.value).toEqual({ code, message: "no" });
    expect(socket.closed).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    session.leave();
    expect(session.status.value).toBe("refused");
  });

  it("ignores everything else until it has been welcomed", () => {
    const socket = start();
    socket.open();
    socket.receive({ v: 1, type: "joined", rider: mila });
    socket.receive(wireState("aa11"));
    socket.receive({ v: 1, type: "chat", id: "aa11", t: 1, text: "hi" });
    expect(session.peers.value).toEqual([]);
    expect(session.chat.value).toEqual([]);
    expect(session.status.value).toBe("connecting");
  });
});

describe("peers", () => {
  it("come and go with joined and left", () => {
    const socket = joined([mila]);
    const rosters: number[] = [];
    const stop = session.roster.subscribe((roster) => rosters.push(roster.length));

    socket.receive({ v: 1, type: "joined", rider: jonas });
    expect(session.roster.value.map((rider) => rider.name)).toEqual(["Mila", "Jonas"]);
    socket.receive({ v: 1, type: "left", id: "aa11" });
    expect(session.peers.value).toEqual([{ ...jonas, receivedAt: null }]);
    socket.receive({ v: 1, type: "left", id: "nobody" });
    expect(rosters).toEqual([1, 2, 1]);
    stop();
  });

  it("carry their last state and when it arrived", () => {
    const socket = joined([mila, jonas]);
    vi.advanceTimersByTime(250);
    socket.receive(wireState("aa11", { distanceM: 150 }, 7000));
    const [first, second] = session.peers.value;
    expect(first).toEqual({ ...mila, state: { t: 7000, ...riding({ distanceM: 150 }) }, receivedAt: 1_000_250 });
    expect(second?.state).toBeNull();

    vi.advanceTimersByTime(100);
    socket.receive(wireState("aa11", { distanceM: 151 }, 7100));
    expect(session.peers.value[0]?.state?.distanceM).toBe(151);
    expect(session.peers.value[0]?.receivedAt).toBe(1_000_350);
  });

  it("do not disturb the roster when only a state changes", () => {
    const socket = joined([mila]);
    let rosterChanges = 0;
    let peerChanges = 0;
    const stopRoster = session.roster.subscribe(() => rosterChanges++);
    const stopPeers = session.peers.subscribe(() => peerChanges++);
    socket.receive(wireState("aa11"));
    socket.receive(wireState("aa11", { distanceM: 101 }));
    expect([rosterChanges, peerChanges]).toEqual([1, 3]); // each subscription fires once on subscribing
    stopRoster();
    stopPeers();
  });

  it("are not conjured by states, chat or signals from ids the relay never introduced", () => {
    const socket = joined([mila]);
    const signals: unknown[] = [];
    session.onSignal((from, data) => signals.push([from, data]));
    socket.receive(wireState("ghost"));
    socket.receive(wireState("me00"));
    socket.receive({ v: 1, type: "chat", id: "ghost", t: 1, text: "boo" });
    socket.receive({ v: 1, type: "signal", from: "ghost", data: 1 });
    socket.receive({ v: 1, type: "joined", rider: { ...mila, id: "me00" } });
    expect(session.peers.value).toEqual([{ ...mila, receivedAt: null }]);
    expect(session.chat.value).toEqual([]);
    expect(signals).toEqual([]);
  });

  it("are unharmed by messages that fail the validator", () => {
    const socket = joined([mila]);
    socket.receive("not json");
    socket.receive({ v: 1, type: "state", id: "aa11", t: 1, ...riding({ distanceM: -40 }) });
    socket.receive({ v: 1, type: "joined", rider: { id: "cc33", name: "x".repeat(80), colour: 3, state: null } });
    socket.receive({ v: 2, type: "left", id: "aa11" });
    expect(session.peers.value).toEqual([{ ...mila, receivedAt: null }]);
  });
});

describe("send", () => {
  it("sends a moving rider's state at most ten times a second, always the latest", () => {
    const socket = joined();
    for (let frame = 0; frame < 120; frame++) {
      session.send(riding({ distanceM: 100 + frame * 0.15 }));
      vi.advanceTimersByTime(1000 / 60);
    }
    const states = socket.sentOf("state");
    expect(states.length).toBeGreaterThanOrEqual(19);
    expect(states.length).toBeLessThanOrEqual(21);
    expect(states[0]).toEqual({ v: 1, type: "state", ...riding() });
    const distances = states.map((state) => state.distanceM as number);
    expect([...distances].sort((a, b) => a - b)).toEqual(distances);
    expect(distances.at(-1)).toBeGreaterThan(117);
  });

  it("sends the last change even if no call follows it", () => {
    const socket = joined();
    session.send(riding());
    vi.advanceTimersByTime(30);
    session.send(riding({ distanceM: 100.3 }));
    session.send(riding({ distanceM: 100.4, speedMps: 0, paused: true }));
    expect(socket.sentOf("state")).toHaveLength(1);
    vi.advanceTimersByTime(70);
    expect(socket.sentOf("state")).toHaveLength(2);
    expect(socket.sentOf("state")[1]).toMatchObject({ distanceM: 100.4, paused: true });
    vi.advanceTimersByTime(5000);
    expect(socket.sentOf("state")).toHaveLength(2);
  });

  it("repeats an unchanged state once a second, so a rider standing still stays in view", () => {
    const socket = joined();
    const still = riding({ speedMps: 0, paused: true });
    for (let frame = 0; frame < 300; frame++) {
      // Heart rate and power may wander; that alone is no reason to send faster.
      session.send({ ...still, heartRateBpm: 120 + (frame % 5) });
      vi.advanceTimersByTime(1000 / 60);
    }
    const states = socket.sentOf("state");
    expect(states.length).toBeGreaterThanOrEqual(5);
    expect(states.length).toBeLessThanOrEqual(6);
  });

  it("puts the state into the protocol's ranges, and drops one with an unusable route", () => {
    const socket = joined();
    session.send(riding({ distanceM: 100.123456, speedMps: 300, powerW: 212.6, heartRateBpm: Number.NaN }));
    expect(socket.sentOf("state")).toEqual([
      { v: 1, type: "state", ...riding({ distanceM: 100.12, speedMps: 60, powerW: 213, heartRateBpm: null }) },
    ]);
    vi.advanceTimersByTime(500);
    session.send(riding({ route: "Not A Route" }));
    expect(socket.sentOf("state")).toHaveLength(1);
  });

  it("holds the state until the room is joined, then sends it at once", () => {
    const socket = start();
    session.send(riding());
    socket.open();
    session.send(riding({ distanceM: 105 }));
    expect(socket.sentOf("state")).toEqual([]);
    welcome(socket);
    expect(socket.sentOf("state")).toEqual([{ v: 1, type: "state", ...riding({ distanceM: 105 }) }]);
  });
});

describe("chat", () => {
  it("sends cleaned text and shows lines as the relay returns them", () => {
    const socket = joined([mila]);
    expect(session.sendChat("  on your\n left ")).toBe(true);
    expect(socket.sentOf("chat")).toEqual([{ v: 1, type: "chat", text: "on your left" }]);
    expect(session.chat.value).toEqual([]); // shown when the relay echoes it, not before

    socket.receive({ v: 1, type: "chat", id: "me00", t: 111, text: "on your left" });
    socket.receive({ v: 1, type: "chat", id: "aa11", t: 222, text: "thanks" });
    expect(session.chat.value).toEqual([
      { seq: 1, from: "me00", name: "Loran", colour: 1, text: "on your left", t: 111, own: true },
      { seq: 2, from: "aa11", name: "Mila", colour: 0, text: "thanks", t: 222, own: false },
    ]);
  });

  it("refuses empty lines and lines with no room to go to", () => {
    const socket = joined();
    expect(session.sendChat(" \n ")).toBe(false);
    socket.drop();
    expect(session.sendChat("hello?")).toBe(false);
    expect(socket.sentOf("chat")).toEqual([]);
  });

  it("keeps a line's name after its sender has left, and only the newest hundred lines", () => {
    const socket = joined([mila]);
    socket.receive({ v: 1, type: "chat", id: "aa11", t: 1, text: "bye" });
    socket.receive({ v: 1, type: "left", id: "aa11" });
    expect(session.chat.value[0]?.name).toBe("Mila");
    for (let n = 0; n < CHAT_HISTORY + 20; n++) socket.receive({ v: 1, type: "chat", id: "me00", t: n, text: `line ${n}` });
    expect(session.chat.value).toHaveLength(CHAT_HISTORY);
    expect(session.chat.value.at(-1)?.text).toBe(`line ${CHAT_HISTORY + 19}`);
  });

  it("reports the relay's objections without leaving the room", () => {
    const socket = joined();
    socket.receive({ v: 1, type: "error", code: "rateLimited", message: "slow down" });
    expect(session.error.value).toEqual({ code: "rateLimited", message: "slow down" });
    expect(session.status.value).toBe("open");
  });
});

describe("signalling", () => {
  it("passes data to and from peers of the room only", () => {
    const socket = joined([mila]);
    const heard: [string, unknown][] = [];
    const stop = session.onSignal((from, data) => heard.push([from, data]));

    expect(session.sendSignal("aa11", { kind: "offer" })).toBe(true);
    expect(session.sendSignal("stranger", { kind: "offer" })).toBe(false);
    expect(socket.sentOf("signal")).toEqual([{ v: 1, type: "signal", to: "aa11", data: { kind: "offer" } }]);

    socket.receive({ v: 1, type: "signal", from: "aa11", data: { kind: "answer" } });
    stop();
    socket.receive({ v: 1, type: "signal", from: "aa11", data: { kind: "ice" } });
    expect(heard).toEqual([["aa11", { kind: "answer" }]]);
  });
});

describe("reconnecting", () => {
  it("rejoins the room after the connection drops, waiting longer each time it fails", () => {
    const first = joined([mila]);
    session.send(riding());
    first.drop();
    expect(session.status.value).toBe("reconnecting");
    expect(session.self.value).toBeNull();
    expect(session.peers.value).toHaveLength(1); // still shown; they fade out for lack of news

    // 500 ms, then 1 s, 2 s, 4 s, 8 s, and from there every 10 s.
    const pauses = [500, 1000, 2000, 4000, 8000, 10_000, 10_000];
    for (const [attempt, pause] of pauses.entries()) {
      vi.advanceTimersByTime(pause - 1);
      expect(sockets).toHaveLength(attempt + 1);
      vi.advanceTimersByTime(1);
      expect(sockets).toHaveLength(attempt + 2);
      latest().drop();
    }

    vi.advanceTimersByTime(10_000);
    const again = latest();
    again.open();
    expect(again.sent).toEqual([{ v: 1, type: "join", room: "km7q2x", name: "Loran" }]);
    welcome(again, [jonas], "me99");
    expect(session.status.value).toBe("open");
    expect(session.self.value?.id).toBe("me99");
    expect(session.roster.value).toEqual([{ id: "bb22", name: "Jonas", colour: 2 }]);
    // The room hears where this rider is without waiting for the next change.
    expect(again.sentOf("state")).toEqual([{ v: 1, type: "state", ...riding() }]);

    // Back in, the next drop starts from the short pause again.
    again.drop();
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(pauses.length + 3);
  });

  it("spreads its retries out", () => {
    const early = start({ random: () => 0 });
    early.drop();
    vi.advanceTimersByTime(399);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    session.leave();

    sockets = [];
    const late = start({ random: () => 1 });
    late.drop();
    vi.advanceTimersByTime(599);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
  });

  it("tries again after a refusal that will pass", () => {
    const socket = start();
    socket.open();
    socket.receive({ v: 1, type: "error", code: "rateLimited", message: "too many attempts to join; closing" });
    expect(session.status.value).toBe("connecting");
    socket.drop();
    expect(session.status.value).toBe("reconnecting");
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(2);
  });

  it("pings the relay, and replaces a connection that has gone silent", () => {
    const socket = joined();
    vi.advanceTimersByTime(5000);
    expect(socket.sentOf("ping")).toEqual([{ v: 1, type: "ping" }]);
    socket.receive({ v: 1, type: "pong", t: 1 });
    vi.advanceTimersByTime(10_000);
    expect(session.status.value).toBe("open");
    expect(socket.sentOf("ping")).toHaveLength(3);

    // Nothing more arrives: no pong, no close event either, as when the network just stops. The
    // ping at 10 s is the first to go unanswered; more than 15 s after it the connection is given up.
    vi.advanceTimersByTime(10_000);
    expect(session.status.value).toBe("open");
    vi.advanceTimersByTime(5000);
    expect(session.status.value).toBe("reconnecting");
    expect(socket.closed).toBe(true);
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(2);
    // A late event from the abandoned socket changes nothing.
    socket.onclose?.();
    socket.receive({ v: 1, type: "left", id: "x" });
    expect(sockets).toHaveLength(2);
  });

  it("ignores an old socket once a new one is in use", () => {
    const first = joined([mila]);
    const stale = first.onmessage;
    first.drop();
    vi.advanceTimersByTime(500);
    const second = latest();
    second.open();
    welcome(second, [mila], "me99");
    stale?.({ data: JSON.stringify({ v: 1, type: "left", id: "aa11" }) });
    expect(session.roster.value).toHaveLength(1);
  });
});

describe("a connection that is quiet or slow", () => {
  it("is not given up for being quiet between two far-apart checks", () => {
    // A hidden tab: the browser runs the timer once a minute, and nobody else is in the room.
    const socket = joined();
    vi.advanceTimersByTime(5000);
    socket.receive({ v: 1, type: "pong", t: 1 });
    vi.setSystemTime(Date.now() + 60_000); // a minute passes without the timer running
    vi.advanceTimersByTime(5000);
    expect(session.status.value).toBe("open");
    expect(socket.sentOf("ping")).toHaveLength(2);
  });

  it("is replaced if it never opens", () => {
    const socket = start();
    vi.advanceTimersByTime(20_000);
    expect(session.status.value).toBe("connecting");
    vi.advanceTimersByTime(5000);
    expect(session.status.value).toBe("reconnecting");
    expect(socket.closed).toBe(true);
  });
});

describe("leave", () => {
  it("closes the connection, empties the room and stays closed", () => {
    const socket = joined([mila]);
    session.leave();
    expect(socket.closed).toBe(true);
    expect(session.status.value).toBe("closed");
    expect(session.self.value).toBeNull();
    expect(session.peers.value).toEqual([]);
    expect(session.roster.value).toEqual([]);

    session.send(riding());
    expect(session.sendChat("anyone?")).toBe(false);
    expect(session.sendSignal("aa11", 1)).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(socket.sentOf("state")).toEqual([]);
    expect(socket.sentOf("ping")).toEqual([]);
  });

  it("stops a reconnect that was waiting", () => {
    const socket = joined();
    socket.drop();
    session.leave();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(session.status.value).toBe("closed");
  });
});
