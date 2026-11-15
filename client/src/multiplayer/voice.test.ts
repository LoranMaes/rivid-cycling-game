import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RosterEntry, Self } from "./session";
import {
  type AudioContextLike,
  type AudioNodeLike,
  DEFAULT_ICE_SERVERS,
  type GainNodeLike,
  type MediaStreamLike,
  type PeerConnectionLike,
  VOICE_FULL_M,
  VOICE_SILENT_M,
  type Voice,
  type VoiceEnv,
  type VoiceSignalling,
  createVoice,
  parseVoiceSignal,
  proximityGain,
} from "./voice";

describe("proximityGain", () => {
  it("is full close by and silent from 150 m", () => {
    expect(proximityGain(0)).toBe(1);
    expect(proximityGain(VOICE_FULL_M)).toBe(1);
    expect(proximityGain(VOICE_SILENT_M)).toBe(0);
    expect(proximityGain(151)).toBe(0);
    expect(proximityGain(5000)).toBe(0);
    expect(proximityGain(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("falls steadily in between, never rising, never jumping", () => {
    let last = 1;
    for (let distance = VOICE_FULL_M; distance <= VOICE_SILENT_M; distance += 0.5) {
      const gain = proximityGain(distance);
      expect(gain).toBeLessThanOrEqual(last);
      expect(last - gain).toBeLessThan(0.01);
      expect(gain).toBeGreaterThanOrEqual(0);
      last = gain;
    }
    expect(proximityGain(80)).toBeCloseTo(0.25, 5); // half-way is a quarter: about half as loud to the ear
    expect(proximityGain(149)).toBeGreaterThan(0);
    expect(proximityGain(149)).toBeLessThan(0.001);
  });

  it("takes nonsense for far away or right here, never for louder than full", () => {
    expect(proximityGain(Number.NaN)).toBe(0);
    expect(proximityGain(-20)).toBe(1);
  });
});

describe("parseVoiceSignal", () => {
  it("accepts the five messages and nothing else", () => {
    expect(parseVoiceSignal({ voice: 1, kind: "hello" })).toEqual({ voice: 1, kind: "hello", reply: false });
    expect(parseVoiceSignal({ voice: 1, kind: "hello", reply: true, extra: 1 })).toEqual({ voice: 1, kind: "hello", reply: true });
    expect(parseVoiceSignal({ voice: 1, kind: "offer", call: 3, sdp: "v=0" })).toEqual({ voice: 1, kind: "offer", call: 3, sdp: "v=0" });
    expect(parseVoiceSignal({ voice: 1, kind: "answer", call: 3, sdp: "v=0" })).toEqual({ voice: 1, kind: "answer", call: 3, sdp: "v=0" });
    expect(parseVoiceSignal({ voice: 1, kind: "bye" })).toEqual({ voice: 1, kind: "bye" });
    expect(
      parseVoiceSignal({ voice: 1, kind: "ice", call: 1, candidate: { candidate: "candidate:1 1 udp 1 192.0.2.1 5 typ host", sdpMid: "0", sdpMLineIndex: 0, junk: {} } }),
    ).toEqual({ voice: 1, kind: "ice", call: 1, candidate: { candidate: "candidate:1 1 udp 1 192.0.2.1 5 typ host", sdpMid: "0", sdpMLineIndex: 0 } });

    for (const junk of [
      null,
      "hello",
      7,
      [],
      {},
      { kind: "hello" },
      { voice: 2, kind: "hello" },
      { voice: 1, kind: "dance" },
      { voice: 1, kind: "offer", call: 1 },
      { voice: 1, kind: "offer", call: 0, sdp: "v=0" },
      { voice: 1, kind: "offer", call: 1.5, sdp: "v=0" },
      { voice: 1, kind: "offer", call: 1, sdp: "" },
      { voice: 1, kind: "offer", call: 1, sdp: "x".repeat(20_000) },
      { voice: 1, kind: "answer", call: "1", sdp: "v=0" },
      { voice: 1, kind: "ice", call: 1 },
      { voice: 1, kind: "ice", call: 1, candidate: "candidate:..." },
      { voice: 1, kind: "ice", call: 1, candidate: { candidate: 5 } },
    ]) {
      expect(parseVoiceSignal(junk)).toBeNull();
    }
  });
});

// ---- A browser made of fakes -----------------------------------------------------------------------

class FakeTrack {
  enabled = true;
  stopped = false;
  stop(): void {
    this.stopped = true;
  }
}

class FakeStream implements MediaStreamLike {
  readonly tracks = [new FakeTrack()];
  constructor(readonly label: string) {}
  getTracks(): FakeTrack[] {
    return this.tracks;
  }
}

class FakeNode implements AudioNodeLike {
  connectedTo: AudioNodeLike | null = null;
  constructor(readonly of: string) {}
  connect(destination: AudioNodeLike): void {
    this.connectedTo = destination;
  }
  disconnect(): void {
    this.connectedTo = null;
  }
}

class FakeGain extends FakeNode implements GainNodeLike {
  /** Every volume asked for after the first, with how quickly it was to take hold. */
  ramps: { target: number; at: number; timeConstant: number }[] = [];
  readonly gain = {
    value: 1,
    setTargetAtTime: (target: number, at: number, timeConstant: number): void => {
      this.ramps.push({ target, at, timeConstant });
      this.gain.value = target;
    },
  };
}

class FakeAudioContext implements AudioContextLike {
  currentTime = 12;
  resumed = false;
  closed = false;
  readonly destination = new FakeNode("speakers");
  readonly sources: { stream: MediaStreamLike; node: FakeNode }[] = [];
  readonly gains: FakeGain[] = [];
  resume(): Promise<void> {
    this.resumed = true;
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
  createGain(): FakeGain {
    const gain = new FakeGain("gain");
    this.gains.push(gain);
    return gain;
  }
  createMediaStreamSource(stream: MediaStreamLike): FakeNode {
    const node = new FakeNode("source");
    this.sources.push({ stream, node });
    return node;
  }
}

/** A peer connection that records what is asked of it, and is as strict about order as a real one. */
class FakePeerConnection implements PeerConnectionLike {
  connectionState = "new";
  onicecandidate: ((event: { candidate: { toJSON(): RTCIceCandidateInit } | null }) => void) | null = null;
  ontrack: ((event: { streams: readonly MediaStreamLike[] }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;

  tracks: FakeTrack[] = [];
  local: RTCSessionDescriptionInit | null = null;
  remote: RTCSessionDescriptionInit | null = null;
  candidates: string[] = [];
  closed = false;
  /** Makes the next description fail to apply, as a garbled one would. */
  rejectRemote = false;

  constructor(
    readonly owner: string,
    readonly number: number,
    readonly configuration: RTCConfiguration,
  ) {}

  addTrack(track: FakeTrack): void {
    this.tracks.push(track);
  }
  createOffer(): Promise<RTCSessionDescriptionInit> {
    return Promise.resolve({ type: "offer", sdp: `offer ${this.owner}#${this.number}` });
  }
  createAnswer(): Promise<RTCSessionDescriptionInit> {
    if (this.remote?.type !== "offer") return Promise.reject(new Error("no offer to answer"));
    return Promise.resolve({ type: "answer", sdp: `answer ${this.owner}#${this.number} to ${this.remote.sdp}` });
  }
  setLocalDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.local = description;
    return Promise.resolve();
  }
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    if (this.rejectRemote) return Promise.reject(new Error("bad description"));
    if (description.type === "answer" && this.local?.type !== "offer") return Promise.reject(new Error("no offer was made"));
    if (this.remote?.type === "answer") return Promise.reject(new Error("already answered"));
    this.remote = description;
    return Promise.resolve();
  }
  addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.remote) return Promise.reject(new Error("a candidate before the remote description"));
    this.candidates.push(candidate.candidate ?? "");
    return Promise.resolve();
  }
  close(): void {
    this.closed = true;
    this.connectionState = "closed";
  }

  // What the test makes happen.
  found(candidate: string): void {
    this.onicecandidate?.({ candidate: { toJSON: () => ({ candidate, sdpMid: "0", sdpMLineIndex: 0 }) } });
  }
  becomes(state: string): void {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
  hears(stream: MediaStreamLike): void {
    this.ontrack?.({ streams: [stream] });
  }
}

interface FakeEnv extends VoiceEnv {
  readonly connections: FakePeerConnection[];
  /** Connections not yet closed. */
  readonly open: FakePeerConnection[];
  readonly contexts: FakeAudioContext[];
  readonly microphones: FakeStream[];
  readonly held: MediaStreamLike[];
  micRequests: number;
  /** What the next request for the microphone does. */
  microphone: "granted" | "denied" | "missing" | "pending";
  /** Answers a `pending` request. */
  grant(): void;
}

function fakeEnv(owner: string): FakeEnv {
  let waiting: ((stream: FakeStream) => void) | null = null;
  const env: FakeEnv = {
    connections: [],
    get open() {
      return env.connections.filter((connection) => !connection.closed);
    },
    contexts: [],
    microphones: [],
    held: [],
    micRequests: 0,
    microphone: "granted",
    grant() {
      const stream = new FakeStream(`mic of ${owner}`);
      env.microphones.push(stream);
      waiting?.(stream);
    },
    getUserMedia() {
      env.micRequests += 1;
      if (env.microphone === "denied") return Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" }));
      if (env.microphone === "missing") return Promise.reject(Object.assign(new Error("none"), { name: "NotFoundError" }));
      if (env.microphone === "pending") return new Promise((resolve) => (waiting = resolve));
      const stream = new FakeStream(`mic of ${owner}`);
      env.microphones.push(stream);
      return Promise.resolve(stream);
    },
    createPeerConnection(configuration) {
      const connection = new FakePeerConnection(owner, env.connections.length + 1, configuration);
      env.connections.push(connection);
      return connection;
    },
    createAudioContext() {
      const context = new FakeAudioContext();
      env.contexts.push(context);
      return context;
    },
    holdStream(stream) {
      env.held.push(stream);
      return () => {
        env.held.splice(env.held.indexOf(stream), 1);
      };
    },
  };
  return env;
}

/** A room whose riders reach each other's signal listeners the way the relay would let them. */
class FakeRoom {
  readonly riders = new Map<string, FakeRider>();
  /** Every signal sent, in order. */
  readonly log: { from: string; to: string; data: Record<string, unknown> }[] = [];

  join(id: string): FakeRider {
    const rider = new FakeRider(this, id);
    for (const other of this.riders.values()) {
      other.roster.value = [...other.roster.value, { id, name: id, colour: 0 }];
      rider.roster.value = [...rider.roster.value, { id: other.id, name: other.id, colour: 0 }];
    }
    this.riders.set(id, rider);
    return rider;
  }

  leave(id: string): void {
    this.riders.get(id)?.voice.dispose();
    this.riders.delete(id);
    for (const other of this.riders.values()) other.roster.value = other.roster.value.filter((rider) => rider.id !== id);
  }

  kinds(from: string, to: string): string[] {
    return this.log.filter((entry) => entry.from === from && entry.to === to).map((entry) => String(entry.data.kind));
  }
}

class FakeRider implements VoiceSignalling {
  readonly self = signal<Self | null>(null);
  readonly roster = signal<readonly RosterEntry[]>([]);
  readonly listeners = new Set<(from: string, data: unknown) => void>();
  readonly env: FakeEnv;
  readonly voice: Voice;
  /** Holds back the signals addressed to this rider until `deliver()` is called. */
  holding: { from: string; data: unknown }[] | null = null;

  constructor(
    readonly room: FakeRoom,
    readonly id: string,
  ) {
    this.self.value = { id, name: id, colour: 0, room: "ROOM" };
    this.env = fakeEnv(id);
    this.voice = createVoice({ session: this, env: this.env });
  }

  sendSignal(to: string, data: unknown): boolean {
    const target = this.room.riders.get(to);
    const me = this.self.peek();
    if (!target || !me || !this.roster.peek().some((rider) => rider.id === to)) return false;
    this.room.log.push({ from: me.id, to, data: data as Record<string, unknown> });
    // Like the network, delivery happens later, never in the middle of the sender's work.
    const copy: unknown = JSON.parse(JSON.stringify(data));
    if (target.holding) target.holding.push({ from: me.id, data: copy });
    else queueMicrotask(() => target.hear(me.id, copy));
    return true;
  }

  hear(from: string, data: unknown): void {
    for (const listener of this.listeners) listener(from, data);
  }

  deliver(): void {
    const held = this.holding ?? [];
    this.holding = null;
    for (const { from, data } of held) this.hear(from, data);
  }

  onSignal(listener: (from: string, data: unknown) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The one open connection this rider has. */
  get pc(): FakePeerConnection {
    const [only, ...rest] = this.env.open;
    if (!only || rest.length > 0) throw new Error(`${this.id} has ${this.env.open.length} open connections, not one`);
    return only;
  }

  get audio(): FakeAudioContext {
    const context = this.env.contexts.at(-1);
    if (!context) throw new Error(`${this.id} has no audio context`);
    return context;
  }
}

/** Lets every promise and queued signal run its course. */
const settle = (): Promise<void> => vi.advanceTimersByTimeAsync(0).then(() => undefined);

let room: FakeRoom;

beforeEach(() => {
  vi.useFakeTimers();
  room = new FakeRoom();
});

afterEach(() => {
  for (const id of [...room.riders.keys()]) room.leave(id);
  vi.useRealTimers();
});

/** Two riders with voice on and a call between them: `a` offered, `b` answered. */
async function connectedPair(): Promise<{ a: FakeRider; b: FakeRider }> {
  const a = room.join("aaaa");
  const b = room.join("bbbb");
  await Promise.all([a.voice.enable(), b.voice.enable()]);
  await settle();
  return { a, b };
}

describe("enable", () => {
  it("leaves the microphone and the network alone until asked", async () => {
    const a = room.join("aaaa");
    const b = room.join("bbbb");
    await settle();
    expect([a.env.micRequests, a.env.connections.length, a.env.contexts.length]).toEqual([0, 0, 0]);
    expect(room.log).toEqual([]);
    expect(a.voice.status.value).toBe("off");
    b.voice.setDistance("aaaa", 5);
    expect(room.log).toEqual([]);
  });

  it("asks for the microphone with echo and noise handled, and reports on", async () => {
    const a = room.join("aaaa");
    const request = vi.spyOn(a.env, "getUserMedia");
    const pending = a.voice.enable();
    expect(a.voice.status.value).toBe("starting");
    // The audio output is made within the call itself, which is within the rider's click.
    expect(a.audio.resumed).toBe(true);
    expect(await pending).toBe("on");
    expect(a.voice.status.value).toBe("on");
    expect(request).toHaveBeenCalledWith({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    expect(await a.voice.enable()).toBe("on");
    expect(a.env.micRequests).toBe(1);
  });

  it("reports a refusal or a missing microphone without throwing", async () => {
    const a = room.join("aaaa");
    a.env.microphone = "denied";
    expect(await a.voice.enable()).toBe("denied");
    expect(a.audio.closed).toBe(true);
    a.env.microphone = "missing";
    expect(await a.voice.enable()).toBe("unavailable");
    expect(room.log).toEqual([]);
    // The rider can change their mind in the browser's settings and try again.
    a.env.microphone = "granted";
    expect(await a.voice.enable()).toBe("on");
  });

  it("is unavailable where the browser cannot do voice", async () => {
    const lonely = new FakeRider(room, "zzzz");
    const voice = createVoice({ session: lonely, env: null });
    expect(await voice.enable()).toBe("unavailable");
    voice.dispose();
  });

  it("lets go of a microphone granted after voice was switched off again", async () => {
    const a = room.join("aaaa");
    room.join("bbbb");
    a.env.microphone = "pending";
    const pending = a.voice.enable();
    a.voice.disable();
    a.env.grant();
    expect(await pending).toBe("off");
    expect(a.env.microphones[0]?.tracks[0]?.stopped).toBe(true);
    expect(a.audio.closed).toBe(true);
    expect(room.log).toEqual([]);
  });
});

describe("negotiation", () => {
  it("has the rider whose id sorts first make the offer, and only that rider", async () => {
    const { a, b } = await connectedPair();
    expect(room.kinds("aaaa", "bbbb").filter((kind) => kind === "offer")).toHaveLength(1);
    expect(room.kinds("bbbb", "aaaa").filter((kind) => kind === "offer")).toHaveLength(0);
    expect(room.kinds("bbbb", "aaaa").filter((kind) => kind === "answer")).toHaveLength(1);
    expect(a.env.connections).toHaveLength(1);
    expect(b.env.connections).toHaveLength(1);

    expect(a.pc.local).toEqual({ type: "offer", sdp: "offer aaaa#1" });
    expect(b.pc.remote).toEqual({ type: "offer", sdp: "offer aaaa#1" });
    expect(b.pc.local).toEqual({ type: "answer", sdp: "answer bbbb#1 to offer aaaa#1" });
    expect(a.pc.remote).toEqual(b.pc.local);
    // Each sends its own microphone.
    expect(a.pc.tracks).toEqual(a.env.microphones[0]?.tracks);
    expect(b.pc.tracks).toEqual(b.env.microphones[0]?.tracks);
    expect(a.pc.configuration).toEqual({ iceServers: DEFAULT_ICE_SERVERS });
  });

  it.each([
    ["the one who offers switches voice on first", ["aaaa", "bbbb"]],
    ["the one who answers switches voice on first", ["bbbb", "aaaa"]],
  ])("ends in one call when %s", async (_case, order) => {
    const a = room.join("aaaa");
    const b = room.join("bbbb");
    for (const id of order) {
      await room.riders.get(id)?.voice.enable();
      await settle();
    }
    expect(a.env.connections).toHaveLength(1);
    expect(b.env.connections).toHaveLength(1);
    expect(a.pc.remote?.type).toBe("answer");
    expect(room.log.filter((entry) => entry.data.kind === "offer")).toHaveLength(1);
  });

  it("connects a rider who joins the room later", async () => {
    const a = room.join("aaaa");
    await a.voice.enable();
    const c = room.join("cccc");
    await settle();
    expect(a.env.connections).toHaveLength(0); // the newcomer has not asked for voice
    await c.voice.enable();
    await settle();
    expect(a.pc.remote?.type).toBe("answer");
    expect(c.pc.remote?.type).toBe("offer");
  });

  it("connects every pair in a room of four, once", async () => {
    const riders = ["cccc", "aaaa", "dddd", "bbbb"].map((id) => room.join(id));
    await Promise.all(riders.map((rider) => rider.voice.enable()));
    await settle();
    for (const rider of riders) {
      expect(rider.env.open).toHaveLength(3);
      expect(rider.voice.links.value.map((link) => link.peerId).sort()).toEqual(
        riders.map((other) => other.id).filter((id) => id !== rider.id).sort(),
      );
    }
    expect(room.log.filter((entry) => entry.data.kind === "offer")).toHaveLength(6);
    for (const { from, to } of room.log.filter((entry) => entry.data.kind === "offer")) expect(from < to).toBe(true);
  });

  it("does not answer, connect or reveal anything while voice is off", async () => {
    const a = room.join("aaaa");
    const b = room.join("bbbb");
    await a.voice.enable();
    await settle();
    expect(room.kinds("aaaa", "bbbb")).toEqual(["hello"]);
    expect(room.kinds("bbbb", "aaaa")).toEqual([]);

    // Even an offer sent regardless gets no answer and makes no connection.
    a.sendSignal("bbbb", { voice: 1, kind: "offer", call: 9, sdp: "v=0" });
    a.sendSignal("bbbb", { voice: 1, kind: "ice", call: 9, candidate: { candidate: "c" } });
    await settle();
    expect(b.env.connections).toHaveLength(0);
    expect(b.env.micRequests).toBe(0);
    expect(room.kinds("bbbb", "aaaa")).toEqual([]);
  });

  it("ignores an offer from the rider who is not the one to offer", async () => {
    const a = room.join("aaaa");
    const b = room.join("bbbb");
    await a.voice.enable();
    b.sendSignal("aaaa", { voice: 1, kind: "offer", call: 1, sdp: "v=0" });
    await settle();
    expect(a.env.connections).toHaveLength(0);
  });

  it("is unmoved by signals that are not voice messages", async () => {
    const { a, b } = await connectedPair();
    for (const junk of [null, 5, "offer", { kind: "offer" }, { voice: 1, kind: "answer", call: 99, sdp: "stale" }, { voice: 1, kind: "ice", call: 99, candidate: { candidate: "stale" } }]) {
      b.sendSignal("aaaa", junk);
    }
    await settle();
    expect(a.env.connections).toHaveLength(1);
    expect(a.pc.remote?.sdp).toBe("answer bbbb#1 to offer aaaa#1");
    expect(a.pc.candidates).toEqual([]);
  });

  it("applies a repeated answer once", async () => {
    const { a, b } = await connectedPair();
    b.sendSignal("aaaa", { voice: 1, kind: "answer", call: 1, sdp: "again" });
    await settle();
    expect(a.pc.remote?.sdp).toBe("answer bbbb#1 to offer aaaa#1");
    expect(a.env.open).toHaveLength(1);
  });
});

describe("candidates", () => {
  it("are passed to the other side and added there", async () => {
    const { a, b } = await connectedPair();
    a.pc.found("candidate:a1");
    b.pc.found("candidate:b1");
    a.pc.onicecandidate?.({ candidate: null }); // the end-of-candidates mark is not sent on
    await settle();
    expect(b.pc.candidates).toEqual(["candidate:a1"]);
    expect(a.pc.candidates).toEqual(["candidate:b1"]);
    expect(room.log.filter((entry) => entry.data.kind === "ice")).toHaveLength(2);
    expect(room.log.find((entry) => entry.data.kind === "ice")?.data).toEqual({
      voice: 1,
      kind: "ice",
      call: 1,
      candidate: { candidate: "candidate:a1", sdpMid: "0", sdpMLineIndex: 0 },
    });
  });

  it("found before the description has gone out are sent after it", async () => {
    const a = room.join("aaaa");
    const b = room.join("bbbb");
    await b.voice.enable();
    // Hold back b's reply, so the moment a starts its offer is the test's to choose.
    a.holding = [];
    await a.voice.enable();
    await settle();
    a.deliver();
    const early = a.env.connections[0];
    if (!early || early.local) throw new Error("expected a connection that has not described itself yet");
    early.found("candidate:early");
    await settle();
    const sent = room.kinds("aaaa", "bbbb");
    expect(sent.indexOf("offer")).toBeGreaterThanOrEqual(0);
    expect(sent.indexOf("ice")).toBeGreaterThan(sent.indexOf("offer"));
    expect(b.pc.candidates).toEqual(["candidate:early"]);
  });

  it("that arrive before the other side's description wait for it", async () => {
    const a = room.join("aaaa");
    const b = room.join("bbbb");
    await Promise.all([a.voice.enable(), b.voice.enable()]);
    // Hold back what b sends to a: the answer and b's candidates arrive together, out of step.
    a.holding = [];
    await settle();
    b.pc.found("candidate:b1");
    b.pc.found("candidate:b2");
    await settle();
    const held = a.holding ?? [];
    const answerAt = held.findIndex((entry) => (entry.data as { kind: string }).kind === "answer");
    const [answer] = held.splice(answerAt, 1);
    if (!answer) throw new Error("no answer was sent");
    a.holding = [...held, answer]; // candidates first, answer last
    a.deliver();
    await settle();
    expect(a.pc.remote?.type).toBe("answer");
    expect(a.pc.candidates).toEqual(["candidate:b1", "candidate:b2"]);
  });
});

describe("audio", () => {
  it("plays a peer through a volume control of its own, set by distance", async () => {
    const { a } = await connectedPair();
    a.voice.setDistance("bbbb", 80);
    const stream = new FakeStream("voice of b");
    a.pc.hears(stream);

    const { sources, gains, destination } = a.audio;
    expect(sources).toHaveLength(1);
    expect(sources[0]?.stream).toBe(stream);
    expect(sources[0]?.node.connectedTo).toBe(gains[0]);
    expect(gains[0]?.connectedTo).toBe(destination);
    expect(gains[0]?.gain.value).toBeCloseTo(proximityGain(80));
    expect(a.env.held).toEqual([stream]);

    a.voice.setDistance("bbbb", 20);
    expect(gains[0]?.ramps).toEqual([{ target: proximityGain(20), at: 12, timeConstant: 0.15 }]);
    // The same distance again, as every frame brings, is not passed on again.
    a.voice.setDistance("bbbb", 20);
    a.voice.setDistance("bbbb", 20.01);
    expect(gains[0]?.ramps).toHaveLength(1);
    a.voice.setDistance("bbbb", 400);
    a.voice.setDistance("bbbb", null);
    expect(gains[0]?.ramps.map((ramp) => ramp.target)).toEqual([proximityGain(20), 0]);
    a.voice.setDistance("bbbb", 149.5); // barely audible is still not silent
    expect(gains[0]?.ramps.at(-1)?.target).toBeGreaterThan(0);
  });

  it("plays a peer at full volume until told how far away they are", async () => {
    const { a } = await connectedPair();
    a.pc.hears(new FakeStream("voice of b"));
    expect(a.audio.gains[0]?.gain.value).toBe(1);
  });

  it("mutes and unmutes the microphone, and remembers the choice", async () => {
    const a = room.join("aaaa");
    a.voice.setMuted(true);
    expect(a.voice.muted.value).toBe(true);
    await a.voice.enable();
    const track = a.env.microphones[0]?.tracks[0];
    expect(track?.enabled).toBe(false);
    a.voice.setMuted(false);
    expect(track?.enabled).toBe(true);
    expect(a.voice.muted.value).toBe(false);
  });

  it("shows a link as connected once the connection says so", async () => {
    const { a } = await connectedPair();
    expect(a.voice.links.value).toEqual([{ peerId: "bbbb", state: "connecting" }]);
    a.pc.becomes("connecting");
    a.pc.becomes("connected");
    expect(a.voice.links.value).toEqual([{ peerId: "bbbb", state: "connected" }]);
  });
});

describe("cleanup", () => {
  it("closes the call with a rider who leaves the room", async () => {
    const { a, b } = await connectedPair();
    const connection = a.pc;
    const stream = new FakeStream("voice of b");
    connection.hears(stream);
    room.leave("bbbb");
    expect(connection.closed).toBe(true);
    expect(a.voice.links.value).toEqual([]);
    expect(a.audio.sources[0]?.node.connectedTo).toBeNull();
    expect(a.audio.gains[0]?.connectedTo).toBeNull();
    expect(a.env.held).toEqual([]);
    expect(b.env.open).toEqual([]);
  });

  it("on disable, says so, closes every call and releases the microphone", async () => {
    const { a, b } = await connectedPair();
    const [aConnection, bConnection] = [a.pc, b.pc];
    a.voice.disable();
    await settle();
    expect(a.voice.status.value).toBe("off");
    expect(aConnection.closed).toBe(true);
    expect(a.env.microphones[0]?.tracks[0]?.stopped).toBe(true);
    expect(a.audio.closed).toBe(true);
    expect(room.kinds("aaaa", "bbbb").at(-1)).toBe("bye");
    // The other side closes its end, and keeps its own voice on.
    expect(bConnection.closed).toBe(true);
    expect(b.voice.status.value).toBe("on");
    expect(b.voice.links.value).toEqual([]);

    // Switching on again starts a fresh call.
    await a.voice.enable();
    await settle();
    expect(a.env.micRequests).toBe(2);
    expect(a.pc.remote?.type).toBe("answer");
    expect(b.pc.remote?.sdp).toBe("offer aaaa#2");
  });

  it("starts over when this rider gets a new id from a reconnect", async () => {
    const { a, b } = await connectedPair();
    const [oldA, oldB] = [a.pc, b.pc];
    // The session dropped and rejoined: to b, a left and someone new arrived.
    a.self.value = null;
    expect(oldA.closed).toBe(true);
    room.riders.delete("aaaa");
    b.roster.value = [];
    expect(oldB.closed).toBe(true);
    room.riders.set("zzzz", a);
    a.self.value = { id: "zzzz", name: "a", colour: 0, room: "ROOM" };
    b.roster.value = [{ id: "zzzz", name: "a", colour: 0 }];
    await settle();
    // Now b's id sorts first, so b offers.
    expect(b.pc.local?.type).toBe("offer");
    expect(a.pc.local?.type).toBe("answer");
    expect(a.voice.links.value).toEqual([{ peerId: "bbbb", state: "connecting" }]);
  });

  it("stops following the session once disposed", async () => {
    const a = room.join("aaaa");
    await a.voice.enable();
    a.voice.dispose();
    room.join("bbbb");
    await settle();
    expect(room.log).toEqual([]);
    expect(a.listeners.size).toBe(0);
  });
});

describe("failure", () => {
  it("has the offering side try again, later each time, and then give up", async () => {
    const { a, b } = await connectedPair();
    for (const [attempt, wait] of [2000, 4000, 6000].entries()) {
      a.pc.becomes("failed");
      expect(a.env.open).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(a.env.connections).toHaveLength(attempt + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(a.env.connections).toHaveLength(attempt + 2);
      // The answering side takes the new offer in place of its old call.
      expect(b.pc.remote?.sdp).toBe(`offer aaaa#${attempt + 2}`);
      expect(b.env.open).toHaveLength(1);
    }
    a.pc.becomes("failed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(a.env.connections).toHaveLength(4);
    expect(a.voice.links.value).toEqual([]);
  });

  it("counts retries afresh after a call that connected", async () => {
    const { a } = await connectedPair();
    a.pc.becomes("failed");
    await vi.advanceTimersByTimeAsync(2000);
    a.pc.becomes("connected");
    a.pc.becomes("failed");
    await vi.advanceTimersByTimeAsync(2000);
    expect(a.env.connections).toHaveLength(3);
  });

  it("leaves retrying to the side that offered", async () => {
    const { a, b } = await connectedPair();
    a.pc.becomes("connected");
    b.pc.becomes("connected");
    b.pc.becomes("failed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(b.env.connections).toHaveLength(1);
    expect(b.env.open).toHaveLength(0);
    expect(a.env.connections).toHaveLength(1);
  });

  it("does not retry towards a rider who has left or said goodbye", async () => {
    const { a, b } = await connectedPair();
    a.pc.becomes("failed");
    b.voice.disable();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(a.env.connections).toHaveLength(1);
  });

  it("gives up a call whose description cannot be applied, and the offer that got no answer is made again", async () => {
    const a = room.join("aaaa");
    const b = room.join("bbbb");
    await b.voice.enable();
    const make = b.env.createPeerConnection;
    b.env.createPeerConnection = (configuration) => {
      const connection = make(configuration) as FakePeerConnection;
      connection.rejectRemote = b.env.connections.length === 1; // the first one only
      return connection;
    };
    await a.voice.enable();
    await settle();
    expect(b.env.connections).toHaveLength(1);
    expect(b.env.open).toHaveLength(0);
    expect(b.voice.links.value).toEqual([]);

    // a has heard nothing and its connection has nothing to try, so it will never report failure.
    expect(a.voice.links.value).toEqual([{ peerId: "bbbb", state: "connecting" }]);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(a.env.open).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(a.env.open).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(a.env.connections).toHaveLength(2);
    expect(a.pc.remote?.sdp).toBe("answer bbbb#2 to offer aaaa#2");
  });

  it("stops waiting once a call has connected", async () => {
    const { a, b } = await connectedPair();
    a.pc.becomes("connected");
    b.pc.becomes("connected");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(a.env.connections).toHaveLength(1);
    expect(a.voice.links.value).toEqual([{ peerId: "bbbb", state: "connected" }]);
    expect(b.env.open).toHaveLength(1);
  });
});

describe("the limit on connections", () => {
  it("makes no more calls than allowed and turns further offers away", async () => {
    const env = fakeEnv("mmmm");
    const session = new FakeRider(room, "mmmm");
    session.voice.dispose();
    room.riders.set("mmmm", session);
    const voice = createVoice({ session, env, maxLinks: 2 });
    await voice.enable();

    // Three riders who will be offered to (their ids sort after), then one who offers.
    for (const id of ["nnnn", "oooo", "pppp"]) {
      const other = room.join(id);
      await other.voice.enable();
      await settle();
    }
    expect(env.connections).toHaveLength(2);
    const early = room.join("bbbb");
    await early.voice.enable();
    await settle();
    expect(env.connections).toHaveLength(2);
    expect(room.kinds("mmmm", "bbbb").at(-1)).toBe("bye");
    expect(early.voice.links.value.map((link) => link.peerId).sort()).toEqual(["nnnn", "oooo", "pppp"]);
    voice.dispose();
  });
});
