// The relay protocol, version 1: message types, limits, and a validator for what the relay sends.
//
// The field names are the relay's (crates/relay/src/wire.rs). Both sides are tested against the
// example messages in crates/relay/fixtures/v1, and so is docs/multiplayer.md.

export const PROTOCOL_VERSION = 1;

/** The protocol's limits. The relay enforces them; the client keeps to them so nothing is refused. */
export const LIMITS = {
  /** States a rider may send per second. */
  stateHz: 10,
  roomRiders: 16,
  roomCodeMinChars: 4,
  roomCodeMaxChars: 12,
  nameMaxChars: 24,
  chatMaxChars: 200,
  routeIdMaxChars: 32,
  maxDistanceM: 1_000_000,
  maxSpeedMps: 60,
  maxPowerW: 3000,
  maxCadenceRpm: 300,
  maxHeartRateBpm: 260,
  /** The largest message the relay reads; only signalling may be larger than `maxPlainMessageBytes`. */
  maxMessageBytes: 16 * 1024,
  maxPlainMessageBytes: 2 * 1024,
} as const;

/** Where a rider is and what they are doing. */
export interface RiderState {
  /** The road being ridden: "loop", "climb". */
  route: string;
  /** Metres from the start of that road. */
  distanceM: number;
  /** 1 riding out, -1 riding back. */
  direction: 1 | -1;
  speedMps: number;
  /** Whole watts. */
  powerW: number;
  /** Whole revolutions per minute. */
  cadenceRpm: number;
  /** Whole beats per minute, or `null` without a heart-rate strap. */
  heartRateBpm: number | null;
  paused: boolean;
}

/** A state with the relay's clock on it: milliseconds since the Unix epoch. */
export interface StampedState extends RiderState {
  t: number;
}

/** One rider as the relay describes them. */
export interface Rider {
  id: string;
  name: string;
  /** Index into the palette, 0 to 15, unique within the room. */
  colour: number;
  /** The last state they sent, or `null` if they have sent none yet. */
  state: StampedState | null;
}

export const ERROR_CODES = [
  "badRequest",
  "unsupportedVersion",
  "notJoined",
  "alreadyJoined",
  "roomFull",
  "serverFull",
  "rateLimited",
  "unknownRider",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export type ClientMessage =
  | { v: 1; type: "join"; room: string; name: string }
  | ({ v: 1; type: "state" } & RiderState)
  | { v: 1; type: "chat"; text: string }
  | { v: 1; type: "signal"; to: string; data: unknown }
  | { v: 1; type: "ping" };

export type ServerMessage =
  | { v: 1; type: "welcome"; id: string; name: string; colour: number; room: string; t: number; riders: Rider[] }
  | { v: 1; type: "joined"; rider: Rider }
  | { v: 1; type: "left"; id: string }
  | ({ v: 1; type: "state"; id: string } & StampedState)
  | { v: 1; type: "chat"; id: string; t: number; text: string }
  | { v: 1; type: "signal"; from: string; data: unknown }
  | { v: 1; type: "pong"; t: number }
  | { v: 1; type: "error"; code: ErrorCode; message: string };

// ---- Checking what the relay sends ------------------------------------------------------------
//
// The relay is a program on someone else's computer, possibly someone else's program. Everything
// it sends is rebuilt here field by field, so nothing unchecked reaches the game: no surprise
// types, no out-of-range numbers, no text longer than the screen has room for.

/** Longer than any message the relay has reason to send: a full roster is about 5 kB. */
const MAX_INCOMING_CHARS = 64 * 1024;
const MAX_ID_CHARS = 64;
const MAX_ERROR_CHARS = 500;

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

const charCount = (text: string): number => [...text].length;

/** Characters that are not for display: controls, and the invisible marks that reorder or hide text. */
const NOT_FOR_DISPLAY = /[\u{0}-\u{1f}\u{7f}-\u{9f}\u{ad}\u{200b}-\u{200f}\u{2028}-\u{202e}\u{2060}-\u{2069}\u{feff}]/u;

/** One line of text for the screen, of at most `maxChars` characters. */
function displayText(value: unknown, maxChars: number): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  if (charCount(value) > maxChars || NOT_FOR_DISPLAY.test(value)) return null;
  return value;
}

function riderId(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID_CHARS && /^[\x21-\x7e]+$/.test(value)
    ? value
    : null;
}

function numberIn(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : null;
}

function wholeIn(value: unknown, min: number, max: number): number | null {
  const number = numberIn(value, min, max);
  return number !== null && Number.isInteger(number) ? number : null;
}

const timestamp = (value: unknown): number | null => wholeIn(value, 0, Number.MAX_SAFE_INTEGER);

export function isRouteId(value: unknown): value is string {
  return typeof value === "string" && value.length <= LIMITS.routeIdMaxChars && /^[a-z0-9_-]+$/.test(value);
}

function stampedState(value: unknown): StampedState | null {
  if (!isObject(value)) return null;
  const t = timestamp(value.t);
  const distanceM = numberIn(value.distanceM, 0, LIMITS.maxDistanceM);
  const speedMps = numberIn(value.speedMps, 0, LIMITS.maxSpeedMps);
  const powerW = wholeIn(value.powerW, 0, LIMITS.maxPowerW);
  const cadenceRpm = wholeIn(value.cadenceRpm, 0, LIMITS.maxCadenceRpm);
  const heartRateBpm = value.heartRateBpm === null ? null : wholeIn(value.heartRateBpm, 0, LIMITS.maxHeartRateBpm);
  const { route, direction, paused } = value;
  if (t === null || distanceM === null || speedMps === null || powerW === null || cadenceRpm === null) return null;
  if (value.heartRateBpm !== null && heartRateBpm === null) return null;
  if (!isRouteId(route) || (direction !== 1 && direction !== -1) || typeof paused !== "boolean") return null;
  return { t, route, distanceM, direction, speedMps, powerW, cadenceRpm, heartRateBpm, paused };
}

function rider(value: unknown): Rider | null {
  if (!isObject(value)) return null;
  const id = riderId(value.id);
  const name = displayText(value.name, LIMITS.nameMaxChars);
  const colour = wholeIn(value.colour, 0, LIMITS.roomRiders - 1);
  const state = value.state === null ? null : stampedState(value.state);
  if (id === null || name === null || colour === null) return null;
  if (value.state !== null && state === null) return null;
  return { id, name, colour, state };
}

function roster(value: unknown): Rider[] | null {
  if (!Array.isArray(value) || value.length > LIMITS.roomRiders) return null;
  const riders: Rider[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const checked = rider(entry);
    if (checked === null || seen.has(checked.id)) return null;
    seen.add(checked.id);
    riders.push(checked);
  }
  return riders;
}

/**
 * Checks a parsed message from the relay. Returns a fresh object holding only the fields the
 * protocol names, or `null` if anything about it is off. Fields the protocol does not name are
 * dropped, so a later relay can add some without breaking this client.
 */
export function checkServerMessage(value: unknown): ServerMessage | null {
  if (!isObject(value) || value.v !== PROTOCOL_VERSION) return null;
  switch (value.type) {
    case "welcome": {
      const id = riderId(value.id);
      const name = displayText(value.name, LIMITS.nameMaxChars);
      const colour = wholeIn(value.colour, 0, LIMITS.roomRiders - 1);
      const room = normaliseRoomCode(value.room);
      const t = timestamp(value.t);
      const riders = roster(value.riders);
      if (id === null || name === null || colour === null || room === null || t === null || riders === null) return null;
      if (room !== value.room || riders.some((other) => other.id === id)) return null;
      return { v: 1, type: "welcome", id, name, colour, room, t, riders };
    }
    case "joined": {
      const joined = rider(value.rider);
      return joined && { v: 1, type: "joined", rider: joined };
    }
    case "left": {
      const id = riderId(value.id);
      return id === null ? null : { v: 1, type: "left", id };
    }
    case "state": {
      const id = riderId(value.id);
      const state = stampedState(value);
      return id === null || state === null ? null : { v: 1, type: "state", id, ...state };
    }
    case "chat": {
      const id = riderId(value.id);
      const t = timestamp(value.t);
      const text = displayText(value.text, LIMITS.chatMaxChars);
      return id === null || t === null || text === null ? null : { v: 1, type: "chat", id, t, text };
    }
    case "signal": {
      const from = riderId(value.from);
      // `data` is the other rider's, not the relay's: whoever uses it must check it (voice.ts does).
      return from === null || !("data" in value) ? null : { v: 1, type: "signal", from, data: value.data };
    }
    case "pong": {
      const t = timestamp(value.t);
      return t === null ? null : { v: 1, type: "pong", t };
    }
    case "error": {
      const code = ERROR_CODES.find((known) => known === value.code);
      if (code === undefined || typeof value.message !== "string") return null;
      return { v: 1, type: "error", code, message: value.message.slice(0, MAX_ERROR_CHARS) };
    }
    default:
      return null;
  }
}

/** Parses and checks one frame from the relay. `null` for anything that is not a valid message. */
export function parseServerMessage(text: unknown): ServerMessage | null {
  if (typeof text !== "string" || text.length > MAX_INCOMING_CHARS) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  return checkServerMessage(value);
}

// ---- Preparing what the client sends ----------------------------------------------------------

/**
 * The room a code names: 4 to 12 letters and digits, compared without regard to case. `null` if
 * the input is not a code. The relay applies the same rule.
 */
export function normaliseRoomCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const code = input.trim();
  if (code.length < LIMITS.roomCodeMinChars || code.length > LIMITS.roomCodeMaxChars) return null;
  return /^[A-Za-z0-9]+$/.test(code) ? code.toUpperCase() : null;
}

/** Letters and digits that are hard to mistake for one another when read aloud or typed. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/**
 * A fresh room code, six characters long: about 900 million possibilities. The code is the only
 * key to the room, so it comes from the system's secure random numbers.
 */
export function generateRoomCode(randomBytes: (count: number) => Uint8Array = secureRandomBytes): string {
  // Bytes at or above this would favour the first letters of the alphabet; they are thrown away.
  const fair = 256 - (256 % CODE_ALPHABET.length);
  let code = "";
  while (code.length < 6) {
    for (const byte of randomBytes(12)) {
      if (byte < fair && code.length < 6) code += CODE_ALPHABET[byte % CODE_ALPHABET.length] ?? "";
    }
  }
  return code;
}

function secureRandomBytes(count: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(count));
}

const clamp = (value: number, min: number, max: number): number =>
  Number.isFinite(value) ? Math.min(Math.max(value, min), max) : min;

/**
 * A state the relay will accept: every number brought into range and rounded (centimetres are
 * plenty, and shorter numbers make shorter messages). `null` if the route id is not one.
 */
export function toWireState(state: RiderState): RiderState | null {
  if (!isRouteId(state.route)) return null;
  const heartRate = state.heartRateBpm;
  return {
    route: state.route,
    distanceM: Math.round(clamp(state.distanceM, 0, LIMITS.maxDistanceM) * 100) / 100,
    direction: state.direction === -1 ? -1 : 1,
    speedMps: Math.round(clamp(state.speedMps, 0, LIMITS.maxSpeedMps) * 100) / 100,
    powerW: Math.round(clamp(state.powerW, 0, LIMITS.maxPowerW)),
    cadenceRpm: Math.round(clamp(state.cadenceRpm, 0, LIMITS.maxCadenceRpm)),
    heartRateBpm:
      heartRate === null || !Number.isFinite(heartRate) ? null : Math.round(clamp(heartRate, 0, LIMITS.maxHeartRateBpm)),
    paused: state.paused === true,
  };
}

/** A chat line as the relay would clean it: one line, trimmed, capped. Empty means nothing to send. */
export function cleanChatText(text: string): string {
  const oneLine = text.replace(new RegExp(NOT_FOR_DISPLAY.source, "gu"), " ").replace(/\s+/g, " ").trim();
  return [...oneLine].slice(0, LIMITS.chatMaxChars).join("").trimEnd();
}

export const joinMessage = (room: string, name: string): ClientMessage => ({ v: 1, type: "join", room, name });
export const stateMessage = (state: RiderState): ClientMessage => ({ v: 1, type: "state", ...state });
export const chatMessage = (text: string): ClientMessage => ({ v: 1, type: "chat", text });
export const signalMessage = (to: string, data: unknown): ClientMessage => ({ v: 1, type: "signal", to, data });
export const pingMessage = (): ClientMessage => ({ v: 1, type: "ping" });
