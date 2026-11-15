// @vitest-environment node
//
// Real sessions against the real relay: this starts the `relay` binary on a free port and drives
// it from Node, whose built-in WebSocket stands in for the browser's.
//
// It needs the binary, which `cargo build -p relay` (or `cargo test`) leaves in target/debug. If
// it is not there the tests are skipped, so the client's tests still run on a machine without
// Rust. `RELAY_BIN` points at another build.

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { RiderState } from "./protocol";
import { type Session, type SocketLike, createSession } from "./session";

const ROOT = join(import.meta.dirname, "../../..");
const BINARY = process.env.RELAY_BIN ?? join(ROOT, "target/debug/relay");

interface Relay {
  url: string;
  port: number;
  process: ChildProcess;
  /** Resolves with the exit code once the process has ended. */
  exited: Promise<number | null>;
}

/** Starts the relay and waits for the line that says where it listens. */
function startRelay(port = 0): Promise<Relay> {
  return new Promise((resolve, reject) => {
    const child = spawn(BINARY, ["--port", String(port)], {
      env: { ...process.env, NO_COLOR: "1", RUST_LOG: "info" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const exited = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`the relay did not say it was ready:\n${output}`));
    }, 10_000);
    let output = "";
    const read = (chunk: Buffer): void => {
      output += chunk.toString();
      const found = /relay ready.*ws:\/\/127\.0\.0\.1:(\d+)/.exec(output) ?? /ws:\/\/127\.0\.0\.1:(\d+).*relay ready/.exec(output);
      if (!found) return;
      clearTimeout(timer);
      const listening = Number(found[1]);
      resolve({ url: `ws://127.0.0.1:${listening}`, port: listening, process: child, exited });
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.once("error", (problem) => {
      clearTimeout(timer);
      reject(problem);
    });
  });
}

async function stopRelay(relay: Relay, signal: NodeJS.Signals = "SIGTERM"): Promise<number | null> {
  relay.process.kill(signal);
  const forced = setTimeout(() => relay.process.kill("SIGKILL"), 5000);
  const code = await relay.exited;
  clearTimeout(forced);
  return code;
}

/** Polls until `check` holds; fails with `what` after `timeoutMs`. */
async function until(what: string, check: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface Rider {
  session: Session;
  /** Every socket the session has opened, newest last. */
  sockets: WebSocket[];
  signals: { from: string; data: unknown }[];
}

const riding = (distanceM: number, change: Partial<RiderState> = {}): RiderState => ({
  route: "loop",
  distanceM,
  direction: 1,
  speedMps: 9.5,
  powerW: 210,
  cadenceRpm: 88,
  heartRateBpm: 150,
  paused: false,
  ...change,
});

describe.skipIf(!existsSync(BINARY))("two sessions and the real relay", () => {
  let relay: Relay;
  let riders: Rider[] = [];

  function join(name: string, room = "E2EROOM"): Rider {
    const sockets: WebSocket[] = [];
    const signals: Rider["signals"] = [];
    const session = createSession({
      url: relay.url,
      room,
      name,
      // Quick retries, so the reconnect tests do not sit waiting.
      reconnectMinMs: 50,
      reconnectMaxMs: 200,
      socket: (url): SocketLike => {
        const socket = new WebSocket(url);
        sockets.push(socket);
        return socket;
      },
    });
    session.onSignal((from, data) => signals.push({ from, data }));
    const rider = { session, sockets, signals };
    riders.push(rider);
    return rider;
  }

  /** Two riders in a room, each knowing of the other. */
  async function pair(room?: string): Promise<[Rider, Rider]> {
    const a = join("Mila", room);
    await until("Mila to be in the room", () => a.session.status.value === "open");
    const b = join("Jonas", room);
    await until("both to see each other", () => a.session.roster.value.length === 1 && b.session.roster.value.length === 1);
    return [a, b];
  }

  beforeAll(async () => {
    relay = await startRelay();
  });

  afterEach(() => {
    for (const rider of riders) rider.session.leave();
    riders = [];
  });

  afterAll(async () => {
    await stopRelay(relay);
  });

  it("see each other, with the names and colours the relay gave them", async () => {
    const [a, b] = await pair();
    const [selfA, selfB] = [a.session.self.value, b.session.self.value];
    expect(selfA).toMatchObject({ name: "Mila", colour: 0, room: "E2EROOM" });
    expect(selfB).toMatchObject({ name: "Jonas", colour: 1, room: "E2EROOM" });
    expect(selfA?.id).not.toBe(selfB?.id);
    expect(a.session.roster.value).toEqual([{ id: selfB?.id, name: "Jonas", colour: 1 }]);
    expect(b.session.roster.value).toEqual([{ id: selfA?.id, name: "Mila", colour: 0 }]);
  });

  it("exchange states both ways, no faster than ten a second", async () => {
    const [a, b] = await pair();
    const seenByB: number[] = [];
    const seenByA: number[] = [];
    const stopB = b.session.peers.subscribe((peers) => {
      const state = peers[0]?.state;
      if (state && state.distanceM !== seenByB.at(-1)) seenByB.push(state.distanceM);
    });
    const stopA = a.session.peers.subscribe((peers) => {
      const state = peers[0]?.state;
      if (state && state.distanceM !== seenByA.at(-1)) seenByA.push(state.distanceM);
    });

    // Both ride for a second and a half, reporting every frame as the ride loop will.
    const started = Date.now();
    let frame = 0;
    while (Date.now() - started < 1500) {
      a.session.send(riding(100 + frame * 0.16));
      b.session.send(riding(5000 + frame * 0.16, { route: "climb", direction: -1, heartRateBpm: null }));
      frame += 1;
      await pause(16);
    }
    await pause(150);
    stopA();
    stopB();

    for (const seen of [seenByA, seenByB]) {
      // 1.5 s at ten a second is 15, give or take the edges; far fewer than the ~90 frames sent.
      expect(seen.length).toBeGreaterThanOrEqual(10);
      expect(seen.length).toBeLessThanOrEqual(17);
      expect([...seen].sort((x, y) => x - y)).toEqual(seen);
    }
    const mila = b.session.peers.value[0];
    expect(mila?.state).toMatchObject({ route: "loop", direction: 1, speedMps: 9.5, powerW: 210, cadenceRpm: 88, heartRateBpm: 150, paused: false });
    expect(mila?.state?.distanceM).toBeGreaterThan(100 + (frame - 12) * 0.16);
    expect(mila?.state?.t).toBeGreaterThan(Date.now() - 5000); // the relay's stamp
    expect(mila?.receivedAt).toBeGreaterThan(b.session.now() - 1000);
    expect(a.session.peers.value[0]?.state).toMatchObject({ route: "climb", direction: -1, heartRateBpm: null });
  });

  it("chat with each other", async () => {
    const [a, b] = await pair();
    expect(a.session.sendChat("  on your\n left ")).toBe(true);
    await until("the line to reach both", () => a.session.chat.value.length === 1 && b.session.chat.value.length === 1);
    expect(b.session.chat.value[0]).toMatchObject({ from: a.session.self.value?.id, name: "Mila", colour: 0, text: "on your left", own: false });
    expect(a.session.chat.value[0]).toMatchObject({ text: "on your left", own: true });
    b.session.sendChat("thanks");
    await until("the reply", () => a.session.chat.value.length === 2);
    expect(a.session.chat.value[1]).toMatchObject({ name: "Jonas", text: "thanks", own: false });
  });

  it("signal one another, and nobody else", async () => {
    const [a, b] = await pair();
    const c = join("Third");
    const elsewhere = join("Elsewhere", "OTHERROOM");
    await until("everyone to be in", () => a.session.roster.value.length === 2 && c.session.roster.value.length === 2 && elsewhere.session.status.value === "open");

    const toB = b.session.self.value?.id ?? "";
    const offer = { voice: 1, kind: "offer", call: 1, sdp: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n" };
    expect(a.session.sendSignal(toB, offer)).toBe(true);
    await until("the signal", () => b.signals.length === 1);
    expect(b.signals).toEqual([{ from: a.session.self.value?.id, data: offer }]);
    b.session.sendSignal(a.session.self.value?.id ?? "", { voice: 1, kind: "answer", call: 1, sdp: "v=0" });
    await until("the answer", () => a.signals.length === 1);

    // A rider of another room cannot even be addressed.
    expect(a.session.sendSignal(elsewhere.session.self.value?.id ?? "", offer)).toBe(false);
    await pause(200);
    expect(c.signals).toEqual([]);
    expect(elsewhere.signals).toEqual([]);
    expect(b.signals).toHaveLength(1);
  });

  it("notice a dropped connection, which then rejoins by itself", async () => {
    const [a, b] = await pair();
    const firstId = a.session.self.value?.id;
    a.session.send(riding(250));
    await until("Mila's state", () => b.session.peers.value[0]?.state?.distanceM === 250);

    // The connection goes away under the session; nobody called leave().
    a.sockets.at(-1)?.close();
    await until("Jonas to see Mila gone", () => b.session.roster.value.length === 0);
    await until("Mila to notice", () => a.session.status.value !== "open" || a.session.self.value?.id !== firstId);

    await until("Mila to be back", () => a.session.status.value === "open" && b.session.roster.value.length === 1);
    expect(a.sockets.length).toBeGreaterThanOrEqual(2);
    expect(a.session.self.value?.id).not.toBe(firstId);
    expect(b.session.roster.value[0]).toMatchObject({ id: a.session.self.value?.id, name: "Mila" });
    expect(a.session.roster.value).toEqual([{ id: b.session.self.value?.id, name: "Jonas", colour: 1 }]);
    // Back in the room, she is where she was without having to move first.
    await until("her state to be resent", () => b.session.peers.value[0]?.state?.distanceM === 250);
  });

  it("leave for good when asked to", async () => {
    const [a, b] = await pair();
    a.session.leave();
    await until("Jonas to see Mila gone", () => b.session.roster.value.length === 0);
    await pause(400);
    expect(a.session.status.value).toBe("closed");
    expect(a.sockets).toHaveLength(1);
    expect(b.session.roster.value).toEqual([]);
  });

  it("are told when the room is full", async () => {
    const full: Rider[] = [];
    for (let n = 0; n < 16; n++) full.push(join(`R${n}`, "FULLROOM"));
    await until("sixteen riders", () => full.every((rider) => rider.session.status.value === "open"));
    const late = join("Late", "FULLROOM");
    await until("the refusal", () => late.session.status.value === "refused");
    expect(late.session.error.value?.code).toBe("roomFull");
    expect(new Set(full.map((rider) => rider.session.self.value?.colour)).size).toBe(16);
  });
});

describe.skipIf(!existsSync(BINARY))("a relay that stops and starts again", () => {
  it("is rejoined by everyone who was in the room, and exits cleanly when told to stop", async () => {
    let relay = await startRelay();
    const { port } = relay;
    const open = (name: string): Session => createSession({ url: relay.url, room: "RESTART", name, reconnectMinMs: 50, reconnectMaxMs: 200 });
    const a = open("Mila");
    await until("Mila in", () => a.status.value === "open");
    const b = open("Jonas");
    await until("both in", () => a.roster.value.length === 1 && b.roster.value.length === 1);
    const before = [a.self.value?.id, b.self.value?.id];

    try {
      // A polite stop: the relay closes its connections and ends by itself.
      expect(await stopRelay(relay, "SIGTERM")).toBe(0);
      await until("both to notice", () => a.status.value === "reconnecting" && b.status.value === "reconnecting");
      await pause(300); // a few failed tries against nothing

      relay = await startRelay(port);
      await until("both back and seeing each other", () => a.status.value === "open" && b.status.value === "open" && a.roster.value.length === 1 && b.roster.value.length === 1, 10_000);
      expect(a.roster.value[0]?.name).toBe("Jonas");
      expect(b.roster.value[0]?.name).toBe("Mila");
      expect([a.self.value?.id, b.self.value?.id]).not.toEqual(before);
    } finally {
      a.leave();
      b.leave();
      await stopRelay(relay);
    }
  }, 30_000);
});
