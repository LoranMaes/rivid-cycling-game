// Voice between the riders of a room: the closer two riders are on the road, the louder they hear
// each other.
//
// Audio does not pass through the relay. Each pair of riders who have both switched voice on gets
// a direct WebRTC connection (a "mesh": fine for a handful of riders, too much for a crowd), and
// the relay only carries the few messages needed to set it up. Setting it up tells the other rider,
// and the STUN server that helps the two find each other, this rider's IP address. That is why
// nothing here connects to anyone, or touches the microphone, before `enable()` is called.
//
// The browser's parts (microphone, peer connections, audio output) come in through `VoiceEnv`, so
// the negotiation can be tested without a browser.

import { type ReadonlySignal, effect, signal, untracked } from "@preact/signals";
import type { RosterEntry, Self } from "./session";

/** The riders hear each other at full volume up to this distance, */
export const VOICE_FULL_M = 10;
/** and not at all from this distance on. */
export const VOICE_SILENT_M = 150;

/**
 * How loud to play a rider `distanceM` away: 1 close by, falling to 0 at `VOICE_SILENT_M`. The
 * fall is squared, which the ear takes for an even fade; a straight line sounds like nothing
 * happening and then a sudden drop.
 */
export function proximityGain(distanceM: number): number {
  if (Number.isNaN(distanceM)) return 0;
  if (distanceM <= VOICE_FULL_M) return 1;
  if (distanceM >= VOICE_SILENT_M) return 0;
  const nearness = (VOICE_SILENT_M - distanceM) / (VOICE_SILENT_M - VOICE_FULL_M);
  return nearness * nearness;
}

/**
 * A public STUN server, used unless others are given. It sees this rider's IP address (that is its
 * job: telling a browser what address the internet sees it at) and nothing else.
 */
export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];

/** Voice connections kept at once. A mesh costs an encoder and an upload per peer. */
export const DEFAULT_MAX_LINKS = 8;
/** A connection that fails is tried again this many times, */
const MAX_RETRIES = 3;
/** waiting this long before the first retry, twice as long before the second, and so on. */
const RETRY_MS = 2000;
/**
 * A call not connected after this long has failed. Without it, an offer whose answer never came
 * (the other side hit an error, or a message was dropped) would wait for ever: a connection only
 * reports failure once it has something to try.
 */
const CONNECT_TIMEOUT_MS = 15_000;
/** How quickly a change of volume takes hold, so a passing rider swells and fades without clicks. */
const GAIN_SMOOTH_S = 0.15;
const MAX_SDP_CHARS = 14_000;
const MAX_QUEUED_CANDIDATES = 64;

// ---- The browser, as far as voice needs it ------------------------------------------------------

/** See `Handler` in session.ts: lets the browser's own objects and a test's fakes both fit. */
type Handler<E> = { handle(event: E): void }["handle"];

export interface AudioTrackLike {
  enabled: boolean;
  stop(): void;
}

export interface MediaStreamLike {
  getTracks(): AudioTrackLike[];
}

export interface PeerConnectionLike {
  readonly connectionState: string;
  onicecandidate: Handler<{ candidate: { toJSON(): RTCIceCandidateInit } | null }> | null;
  ontrack: Handler<{ streams: readonly MediaStreamLike[] }> | null;
  onconnectionstatechange: Handler<unknown> | null;
  addTrack(track: AudioTrackLike, stream: MediaStreamLike): unknown;
  createOffer(): Promise<RTCSessionDescriptionInit>;
  createAnswer(): Promise<RTCSessionDescriptionInit>;
  setLocalDescription(description: RTCSessionDescriptionInit): Promise<void>;
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>;
  addIceCandidate(candidate: RTCIceCandidateInit): Promise<void>;
  close(): void;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: { value: number; setTargetAtTime(target: number, startTime: number, timeConstant: number): unknown };
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly destination: AudioNodeLike;
  resume(): Promise<void>;
  close(): Promise<void>;
  createGain(): GainNodeLike;
  createMediaStreamSource(stream: MediaStreamLike): AudioNodeLike;
}

export interface VoiceEnv {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStreamLike>;
  createPeerConnection(configuration: RTCConfiguration): PeerConnectionLike;
  createAudioContext(): AudioContextLike;
  /**
   * Keeps a remote stream alive for as long as it is played; returns the function that lets it go.
   * Chrome delivers silence to Web Audio from a remote stream that no media element is playing.
   */
  holdStream?(stream: MediaStreamLike): () => void;
}

/** The real browser, or `null` where voice cannot work (no WebRTC, or a page not served securely). */
export function browserVoiceEnv(): VoiceEnv | null {
  if (typeof RTCPeerConnection === "undefined" || typeof AudioContext === "undefined") return null;
  const devices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  if (!devices?.getUserMedia) return null;
  return {
    getUserMedia: (constraints) => devices.getUserMedia(constraints),
    createPeerConnection: (configuration) => new RTCPeerConnection(configuration),
    createAudioContext: () => new AudioContext(),
    holdStream(stream) {
      const element = new Audio();
      // Muted: the sound comes out through the audio graph, where its volume is set. The element
      // is only there to make the browser decode the stream.
      element.muted = true;
      element.srcObject = stream as MediaStream;
      void element.play().catch(() => {});
      return () => {
        element.pause();
        element.srcObject = null;
      };
    },
  };
}

// ---- What two riders say to each other to set up a call ----------------------------------------
//
// These travel as the `data` of the relay's `signal` messages. The relay does not read them, and
// they come from another rider's computer, so each one is checked before use.

export type VoiceSignal =
  /** "I have voice on." `reply` marks the answer to someone else's hello, which needs no answer itself. */
  | { voice: 1; kind: "hello"; reply: boolean }
  /** `call` numbers the attempt, so that leftovers of an earlier attempt can be told apart and dropped. */
  | { voice: 1; kind: "offer"; call: number; sdp: string }
  | { voice: 1; kind: "answer"; call: number; sdp: string }
  | { voice: 1; kind: "ice"; call: number; candidate: RTCIceCandidateInit }
  /** "My end of our call is closed": voice switched off, or no room for another connection. */
  | { voice: 1; kind: "bye" };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCallNumber = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

const isSdp = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= MAX_SDP_CHARS;

function iceCandidate(value: unknown): RTCIceCandidateInit | null {
  if (!isObject(value)) return null;
  const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = value;
  if (typeof candidate !== "string" || candidate.length > 2000) return null;
  const checked: RTCIceCandidateInit = { candidate };
  if (typeof sdpMid === "string" && sdpMid.length <= 64) checked.sdpMid = sdpMid;
  if (typeof sdpMLineIndex === "number" && Number.isInteger(sdpMLineIndex) && sdpMLineIndex >= 0) checked.sdpMLineIndex = sdpMLineIndex;
  if (typeof usernameFragment === "string" && usernameFragment.length <= 256) checked.usernameFragment = usernameFragment;
  return checked;
}

/** Checks signalling data from another rider. `null` if it is not a voice message. */
export function parseVoiceSignal(data: unknown): VoiceSignal | null {
  if (!isObject(data) || data.voice !== 1) return null;
  switch (data.kind) {
    case "hello":
      return { voice: 1, kind: "hello", reply: data.reply === true };
    case "offer":
    case "answer":
      return isCallNumber(data.call) && isSdp(data.sdp) ? { voice: 1, kind: data.kind, call: data.call, sdp: data.sdp } : null;
    case "ice": {
      const candidate = iceCandidate(data.candidate);
      return isCallNumber(data.call) && candidate ? { voice: 1, kind: "ice", call: data.call, candidate } : null;
    }
    case "bye":
      return { voice: 1, kind: "bye" };
    default:
      return null;
  }
}

// ---- Voice ---------------------------------------------------------------------------------------

/** The part of a session voice uses; `Session` fits. */
export interface VoiceSignalling {
  readonly self: ReadonlySignal<Self | null>;
  readonly roster: ReadonlySignal<readonly RosterEntry[]>;
  sendSignal(to: string, data: unknown): boolean;
  onSignal(listener: (from: string, data: unknown) => void): () => void;
}

export interface VoiceOptions {
  session: VoiceSignalling;
  /** The browser's parts. Defaults to the real browser. */
  env?: VoiceEnv | null;
  /** STUN and TURN servers. Defaults to `DEFAULT_ICE_SERVERS`. */
  iceServers?: RTCIceServer[];
  /** Voice connections kept at once. Default 8. */
  maxLinks?: number;
}

/**
 * - `off`: not in voice. The microphone is untouched and nobody is connected to.
 * - `starting`: `enable()` is waiting for the microphone (the browser may be asking the rider).
 * - `on`: in voice.
 * - `denied`: the rider, or the browser's settings, refused the microphone.
 * - `unavailable`: no microphone, or a browser that cannot do this.
 */
export type VoiceStatus = "off" | "starting" | "on" | "denied" | "unavailable";

export interface VoiceLink {
  peerId: string;
  /** `connected` once audio can flow. */
  state: "connecting" | "connected";
}

export interface Voice {
  readonly status: ReadonlySignal<VoiceStatus>;
  readonly muted: ReadonlySignal<boolean>;
  /** The peers this rider has a voice connection with, or is setting one up with. */
  readonly links: ReadonlySignal<readonly VoiceLink[]>;
  /**
   * Joins voice: asks for the microphone, then connects to every peer who has voice on too. Call
   * it from a click, which browsers require before they play sound. Resolves with the new status;
   * it does not reject.
   */
  enable(): Promise<VoiceStatus>;
  /** Leaves voice: closes every connection and releases the microphone. */
  disable(): void;
  /** Stops or resumes sending this rider's microphone. Remembered across `disable()` and `enable()`. */
  setMuted(muted: boolean): void;
  /**
   * How far away a peer is, in metres; it sets how loud they are heard. `null` silences them. A
   * peer whose distance has never been given is heard at full volume.
   */
  setDistance(peerId: string, distanceM: number | null): void;
  /** `disable()`, and stops following the session. The voice is of no use afterwards. */
  dispose(): void;
}

interface Link {
  peerId: string;
  call: number;
  /** This side made the offer. */
  offerer: boolean;
  pc: PeerConnectionLike;
  state: VoiceLink["state"];
  /** The other side's answer has been taken up; a second one is ignored. */
  answered: boolean;
  /** The other side's description has been applied; candidates can be added. */
  remoteSet: boolean;
  /** Candidates from the other side that came before its description. */
  early: RTCIceCandidateInit[];
  /** This side's description has been sent; candidates can follow it. */
  described: boolean;
  /** This side's candidates found before its description went out. */
  unsent: RTCIceCandidateInit[];
  source: AudioNodeLike | null;
  gain: GainNodeLike | null;
  /** The volume last asked for, to avoid asking again every frame. */
  volume: number;
  release: (() => void) | null;
  /** Ends the wait for the call to connect. */
  deadline: ReturnType<typeof setTimeout> | null;
}

export function createVoice(options: VoiceOptions): Voice {
  const { session } = options;
  const env = options.env === undefined ? browserVoiceEnv() : options.env;
  const iceServers = options.iceServers ?? DEFAULT_ICE_SERVERS;
  const maxLinks = options.maxLinks ?? DEFAULT_MAX_LINKS;

  const status = signal<VoiceStatus>("off");
  const muted = signal(false);
  const linkList = signal<readonly VoiceLink[]>([]);

  const links = new Map<string, Link>();
  /** Peers told "I have voice on" since this rider last got an id. */
  const greeted = new Set<string>();
  const distances = new Map<string, number | null>();
  const retries = new Map<string, { tries: number; timer: ReturnType<typeof setTimeout> | null }>();

  let microphone: MediaStreamLike | null = null;
  let audio: AudioContextLike | null = null;
  /** The id voice last saw this rider have. Calls are between ids, so a new id voids them all. */
  let selfId: string | null = null;
  let calls = 0;
  /** Counts calls to `enable()` and `disable()`, so a slow microphone prompt can tell it was overtaken. */
  let generation = 0;

  const publishLinks = (): void => {
    linkList.value = [...links.values()].map(({ peerId, state }) => ({ peerId, state }));
  };

  const say = (to: string, message: VoiceSignal): boolean => session.sendSignal(to, message);

  /**
   * Of two riders, the one whose id sorts first makes the offer. Both sides apply the same rule to
   * the same two ids, so exactly one offers and the two can never offer at each other at once.
   */
  const offersTo = (peerId: string): boolean => selfId !== null && selfId < peerId;

  const volumeFor = (peerId: string): number => {
    const distanceM = distances.get(peerId);
    if (distanceM === undefined) return 1;
    return distanceM === null ? 0 : proximityGain(distanceM);
  };

  // ---- Links -------------------------------------------------------------------------------------

  function openLink(peerId: string, call: number, offerer: boolean): Link {
    const pc = (env as VoiceEnv).createPeerConnection({ iceServers });
    const link: Link = {
      peerId,
      call,
      offerer,
      pc,
      state: "connecting",
      answered: false,
      remoteSet: false,
      early: [],
      described: false,
      unsent: [],
      source: null,
      gain: null,
      volume: 0,
      release: null,
      deadline: null,
    };
    const current = (): boolean => links.get(peerId) === link;
    link.deadline = setTimeout(() => failed(link), CONNECT_TIMEOUT_MS);

    pc.onicecandidate = (event) => {
      if (!current() || !event.candidate) return;
      const candidate = event.candidate.toJSON();
      if (link.described) say(peerId, { voice: 1, kind: "ice", call, candidate });
      else link.unsent.push(candidate);
    };
    pc.ontrack = (event) => {
      const stream = event.streams[0];
      if (current() && stream) play(link, stream);
    };
    pc.onconnectionstatechange = () => {
      if (!current()) return;
      if (pc.connectionState === "connected") {
        link.state = "connected";
        stopWaiting(link);
        forgetRetries(peerId);
        publishLinks();
      } else if (pc.connectionState === "failed") {
        failed(link);
      }
    };

    links.set(peerId, link);
    publishLinks();
    return link;
  }

  function closeLink(peerId: string): void {
    const link = links.get(peerId);
    if (!link) return;
    links.delete(peerId);
    link.pc.onicecandidate = link.pc.ontrack = link.pc.onconnectionstatechange = null;
    stopWaiting(link);
    silence(link);
    try {
      link.pc.close();
    } catch {
      // Already closed.
    }
    publishLinks();
  }

  function stopWaiting(link: Link): void {
    if (link.deadline !== null) clearTimeout(link.deadline);
    link.deadline = null;
  }

  function closeAllLinks(): void {
    for (const peerId of [...links.keys()]) closeLink(peerId);
    for (const peerId of [...retries.keys()]) forgetRetries(peerId);
  }

  /** Routes a peer's voice to the speakers through a volume control of its own. */
  function play(link: Link, stream: MediaStreamLike): void {
    if (!audio) return;
    silence(link);
    link.source = audio.createMediaStreamSource(stream);
    link.gain = audio.createGain();
    link.volume = volumeFor(link.peerId);
    link.gain.gain.value = link.volume;
    link.source.connect(link.gain);
    link.gain.connect(audio.destination);
    link.release = env?.holdStream?.(stream) ?? null;
  }

  function silence(link: Link): void {
    link.source?.disconnect();
    link.gain?.disconnect();
    link.release?.();
    link.source = link.gain = link.release = null;
  }

  function addMicrophone(link: Link): void {
    if (!microphone) return;
    for (const track of microphone.getTracks()) link.pc.addTrack(track, microphone);
  }

  /** The description has gone out; the candidates found meanwhile may follow it. */
  function described(link: Link): void {
    link.described = true;
    for (const candidate of link.unsent.splice(0)) say(link.peerId, { voice: 1, kind: "ice", call: link.call, candidate });
  }

  /** The other side's description is in; the candidates that came ahead of it can be used. */
  function remoteReady(link: Link): void {
    link.remoteSet = true;
    for (const candidate of link.early.splice(0)) addCandidate(link, candidate);
  }

  function addCandidate(link: Link, candidate: RTCIceCandidateInit): void {
    // One unusable candidate is no reason to give up the call; the others may do.
    link.pc.addIceCandidate(candidate).catch(() => {});
  }

  // ---- Negotiation -------------------------------------------------------------------------------

  async function offer(peerId: string): Promise<void> {
    if (links.size >= maxLinks) return;
    const link = openLink(peerId, ++calls, true);
    const current = (): boolean => links.get(peerId) === link;
    try {
      addMicrophone(link);
      const description = await link.pc.createOffer();
      if (!current()) return;
      await link.pc.setLocalDescription(description);
      if (!current()) return;
      say(peerId, { voice: 1, kind: "offer", call: link.call, sdp: description.sdp ?? "" });
      described(link);
    } catch {
      failed(link);
    }
  }

  async function answer(peerId: string, call: number, sdp: string): Promise<void> {
    // A new offer replaces whatever call there was with this peer.
    closeLink(peerId);
    if (links.size >= maxLinks) {
      say(peerId, { voice: 1, kind: "bye" });
      return;
    }
    const link = openLink(peerId, call, false);
    const current = (): boolean => links.get(peerId) === link;
    try {
      await link.pc.setRemoteDescription({ type: "offer", sdp });
      if (!current()) return;
      remoteReady(link);
      addMicrophone(link);
      const description = await link.pc.createAnswer();
      if (!current()) return;
      await link.pc.setLocalDescription(description);
      if (!current()) return;
      say(peerId, { voice: 1, kind: "answer", call, sdp: description.sdp ?? "" });
      described(link);
    } catch {
      failed(link);
    }
  }

  async function acceptAnswer(link: Link, sdp: string): Promise<void> {
    // Marked before the wait, so a repeated answer is not applied twice.
    link.answered = true;
    try {
      await link.pc.setRemoteDescription({ type: "answer", sdp });
      if (links.get(link.peerId) === link) remoteReady(link);
    } catch {
      failed(link);
    }
  }

  /** A call broke down. The side that offered tries again, a few times, further and further apart. */
  function failed(link: Link): void {
    if (links.get(link.peerId) !== link) return;
    const { peerId, offerer } = link;
    closeLink(peerId);
    if (!offerer) return;
    const tries = (retries.get(peerId)?.tries ?? 0) + 1;
    if (tries > MAX_RETRIES) return;
    const timer = setTimeout(() => {
      const entry = retries.get(peerId);
      if (entry) entry.timer = null;
      const present = session.roster.peek().some((rider) => rider.id === peerId);
      if (status.peek() === "on" && present && !links.has(peerId) && offersTo(peerId)) void offer(peerId);
    }, RETRY_MS * tries);
    retries.set(peerId, { tries, timer });
  }

  function forgetRetries(peerId: string): void {
    const entry = retries.get(peerId);
    if (entry?.timer) clearTimeout(entry.timer);
    retries.delete(peerId);
  }

  function onSignal(from: string, data: unknown): void {
    const message = parseVoiceSignal(data);
    // With voice off there is nothing to say back: answering would connect this rider to someone,
    // and show them this rider's address, without the rider having asked for voice.
    if (!message || status.peek() !== "on" || selfId === null) return;
    const link = links.get(from);

    switch (message.kind) {
      case "hello":
        if (link) {
          // The answer to this side's own hello, arriving after the call was already begun.
          if (message.reply) return;
          // They are starting over (voice off and on again); so must this side.
          closeLink(from);
        }
        forgetRetries(from);
        if (offersTo(from)) void offer(from);
        // The offer is theirs to make, and they can only make it once they know voice is on here.
        else if (!message.reply) say(from, { voice: 1, kind: "hello", reply: true });
        return;
      case "offer":
        if (!offersTo(from)) void answer(from, message.call, message.sdp);
        return;
      case "answer":
        if (link?.offerer && link.call === message.call && !link.answered) void acceptAnswer(link, message.sdp);
        return;
      case "ice":
        if (!link || link.call !== message.call) return;
        if (link.remoteSet && link.early.length === 0) addCandidate(link, message.candidate);
        else if (link.early.length < MAX_QUEUED_CANDIDATES) link.early.push(message.candidate);
        return;
      case "bye":
        forgetRetries(from);
        closeLink(from);
        return;
    }
  }

  /** Brings the calls in line with who is in the room. Runs whenever the room or this rider's id changes. */
  function follow(me: Self | null, roster: readonly RosterEntry[]): void {
    const id = me?.id ?? null;
    if (id !== selfId) {
      // A new id (after a reconnect) is a new rider as far as the others can tell.
      closeAllLinks();
      greeted.clear();
      selfId = id;
    }
    const present = new Set(roster.map((rider) => rider.id));
    for (const peerId of [...links.keys()]) if (!present.has(peerId)) closeLink(peerId);
    for (const peerId of [...retries.keys()]) if (!present.has(peerId)) forgetRetries(peerId);
    for (const peerId of [...greeted]) if (!present.has(peerId)) greeted.delete(peerId);
    for (const peerId of [...distances.keys()]) if (!present.has(peerId)) distances.delete(peerId);
    if (status.peek() !== "on" || id === null) return;
    for (const peerId of present) {
      if (!greeted.has(peerId) && say(peerId, { voice: 1, kind: "hello", reply: false })) greeted.add(peerId);
    }
  }

  const stopFollowing = effect(() => {
    const me = session.self.value;
    const roster = session.roster.value;
    // Only those two decide when this runs again, whatever `follow` happens to read on its way.
    untracked(() => follow(me, roster));
  });
  const stopListening = session.onSignal(onSignal);

  function applyMute(): void {
    for (const track of microphone?.getTracks() ?? []) track.enabled = !muted.peek();
  }

  function releaseMicrophone(stream: MediaStreamLike | null, context: AudioContextLike | null): void {
    for (const track of stream?.getTracks() ?? []) track.stop();
    context?.close().catch(() => {});
  }

  async function enable(): Promise<VoiceStatus> {
    if (status.peek() === "on" || status.peek() === "starting") return status.peek();
    if (!env) {
      status.value = "unavailable";
      return "unavailable";
    }
    const mine = ++generation;
    status.value = "starting";

    let context: AudioContextLike;
    let stream: MediaStreamLike;
    try {
      // Made before the wait for the microphone: a browser lets sound start only from within the
      // click that asked for it, and by the time the rider has answered the prompt that is over.
      context = env.createAudioContext();
      context.resume().catch(() => {});
    } catch {
      if (mine === generation) status.value = "unavailable";
      return status.peek();
    }
    try {
      // Echo cancellation because many riders use speakers; noise suppression because a trainer and a fan are loud.
      stream = await env.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    } catch (problem) {
      releaseMicrophone(null, context);
      const name = isObject(problem) ? problem.name : undefined;
      if (mine === generation) status.value = name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable";
      return status.peek();
    }
    if (mine !== generation) {
      // Switched off again while the browser was asking.
      releaseMicrophone(stream, context);
      return status.peek();
    }

    microphone = stream;
    audio = context;
    applyMute();
    status.value = "on";
    greeted.clear();
    follow(session.self.peek(), session.roster.peek());
    return "on";
  }

  function disable(): void {
    generation += 1;
    if (status.peek() === "on") {
      // Everyone who was told voice is on is told it is off, connected or not.
      for (const peerId of greeted) say(peerId, { voice: 1, kind: "bye" });
    }
    closeAllLinks();
    greeted.clear();
    releaseMicrophone(microphone, audio);
    microphone = null;
    audio = null;
    status.value = "off";
  }

  return {
    status,
    muted,
    links: linkList,
    enable,
    disable,
    setMuted(next) {
      muted.value = next;
      applyMute();
    },
    setDistance(peerId, distanceM) {
      distances.set(peerId, distanceM);
      const link = links.get(peerId);
      if (!link?.gain || !audio) return;
      const volume = volumeFor(peerId);
      // Called every frame; the audio graph is only told when there is something new to tell.
      if (Math.abs(volume - link.volume) < 0.005 && (volume > 0) === (link.volume > 0)) return;
      link.volume = volume;
      link.gain.gain.setTargetAtTime(volume, audio.currentTime, GAIN_SMOOTH_S);
    },
    dispose() {
      disable();
      stopFollowing();
      stopListening();
    },
  };
}
