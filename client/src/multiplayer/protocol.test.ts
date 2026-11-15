import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  LIMITS,
  type RiderState,
  chatMessage,
  checkServerMessage,
  cleanChatText,
  generateRoomCode,
  joinMessage,
  normaliseRoomCode,
  parseServerMessage,
  pingMessage,
  signalMessage,
  stateMessage,
  toWireState,
} from "./protocol";

const ROOT = join(import.meta.dirname, "../../..");
const FIXTURES = join(ROOT, "crates/relay/fixtures/v1");

function fixtures(side: "client" | "server"): Record<string, Record<string, unknown>> {
  const found: Record<string, Record<string, unknown>> = {};
  for (const file of readdirSync(join(FIXTURES, side)).sort()) {
    found[file.replace(/\.json$/, "")] = JSON.parse(readFileSync(join(FIXTURES, side, file), "utf8")) as Record<string, unknown>;
  }
  return found;
}

const server = fixtures("server");
const client = fixtures("client");

/** A fixture by name; the test fails loudly if the file is gone. */
function fixture(side: Record<string, Record<string, unknown>>, name: string): Record<string, unknown> {
  const found = side[name];
  if (!found) throw new Error(`no fixture named ${name}`);
  return structuredClone(found);
}

describe("the relay's example messages", () => {
  it("cover every message type", () => {
    expect(Object.keys(server)).toEqual(["chat", "error", "joined", "left", "pong", "signal", "state", "welcome"]);
    expect(Object.keys(client)).toEqual(["chat", "join", "ping", "signal", "state"]);
  });

  it.each(Object.keys(server))("%s passes the validator unchanged", (name) => {
    const example = fixture(server, name);
    // Field for field the same: the validator knows every field the relay writes.
    expect(checkServerMessage(example)).toEqual(example);
    expect(parseServerMessage(JSON.stringify(example))).toEqual(example);
  });

  it("are what the client's own messages look like", () => {
    const state = fixture(client, "state");
    const { v: _v, type: _type, ...fields } = state;
    expect(stateMessage(fields as unknown as RiderState)).toEqual(state);
    expect(toWireState(fields as unknown as RiderState)).toEqual(fields);
    expect(joinMessage("KM7Q2X", "Loran")).toEqual(fixture(client, "join"));
    expect(chatMessage("Turning onto the climb, anyone coming?")).toEqual(fixture(client, "chat"));
    expect(pingMessage()).toEqual(fixture(client, "ping"));
    const signal = fixture(client, "signal");
    expect(signalMessage("5e0c91aa", signal.data)).toEqual(signal);
  });
});

describe("checkServerMessage", () => {
  it("drops fields the protocol does not name", () => {
    const left = { ...fixture(server, "left"), extra: "<script>", admin: true };
    expect(checkServerMessage(left)).toEqual(fixture(server, "left"));
    const joined = fixture(server, "joined");
    (joined.rider as Record<string, unknown>).secret = 1;
    expect(checkServerMessage(joined)).toEqual(fixture(server, "joined"));
  });

  it("refuses anything that is not a message of this protocol", () => {
    for (const junk of [null, undefined, 1, "welcome", [], {}, { v: 1 }, { v: 1, type: "selfDestruct" }, { v: 2, type: "pong", t: 1 }]) {
      expect(checkServerMessage(junk)).toBeNull();
    }
    expect(parseServerMessage("not json")).toBeNull();
    expect(parseServerMessage(new ArrayBuffer(4))).toBeNull();
    expect(parseServerMessage(`{"v":1,"type":"pong","t":1,"pad":"${"x".repeat(70_000)}"}`)).toBeNull();
  });

  /** One fixture with one field replaced; `undefined` removes the field. */
  function spoilt(name: string, path: string[], value: unknown): unknown {
    const message = fixture(server, name);
    let target: Record<string, unknown> = message;
    for (const key of path.slice(0, -1)) target = (Array.isArray(target[key]) ? (target[key] as unknown[])[0] : target[key]) as Record<string, unknown>;
    const last = path.at(-1) ?? "";
    if (value === undefined) delete target[last];
    else target[last] = value;
    return message;
  }

  it.each([
    ["state", ["id"], ""],
    ["state", ["id"], 7],
    ["state", ["id"], "x".repeat(65)],
    ["state", ["id"], "has space"],
    ["state", ["t"], -1],
    ["state", ["t"], "now"],
    ["state", ["route"], "Loop Road"],
    ["state", ["route"], "x".repeat(33)],
    ["state", ["route"], undefined],
    ["state", ["distanceM"], -1],
    ["state", ["distanceM"], 1e12],
    ["state", ["distanceM"], "12"],
    ["state", ["distanceM"], null],
    ["state", ["direction"], 0],
    ["state", ["direction"], "1"],
    ["state", ["speedMps"], 61],
    ["state", ["speedMps"], -0.1],
    ["state", ["powerW"], 3001],
    ["state", ["powerW"], 200.5],
    ["state", ["cadenceRpm"], 301],
    ["state", ["heartRateBpm"], 261],
    ["state", ["heartRateBpm"], undefined],
    ["state", ["heartRateBpm"], "150"],
    ["state", ["paused"], 0],
    ["welcome", ["id"], undefined],
    ["welcome", ["name"], ""],
    ["welcome", ["name"], "x".repeat(25)],
    ["welcome", ["colour"], 16],
    ["welcome", ["colour"], 1.5],
    ["welcome", ["room"], "km7q2x"],
    ["welcome", ["room"], "no"],
    ["welcome", ["t"], 1.5],
    ["welcome", ["riders"], {}],
    ["welcome", ["riders", "name"], "Mila\u{202E}evil"],
    ["welcome", ["riders", "name"], "two\nlines"],
    ["welcome", ["riders", "colour"], -1],
    ["welcome", ["riders", "state"], undefined],
    ["welcome", ["riders", "state", "distanceM"], Number.NaN],
    ["welcome", ["riders", "id"], "9b1d04c7"],
    ["joined", ["rider"], null],
    ["joined", ["rider", "state"], 5],
    ["left", ["id"], null],
    ["chat", ["text"], ""],
    ["chat", ["text"], "x".repeat(201)],
    ["chat", ["text"], "bell\u0007"],
    ["chat", ["t"], undefined],
    ["signal", ["from"], undefined],
    ["signal", ["data"], undefined],
    ["pong", ["t"], "soon"],
    ["error", ["code"], "madeUp"],
    ["error", ["message"], 5],
  ] as [string, string[], unknown][])("refuses a %s whose %j is %j", (name, path, value) => {
    expect(checkServerMessage(spoilt(name, path, value))).toBeNull();
  });

  it("refuses a roster that is too long or lists a rider twice", () => {
    const welcome = fixture(server, "welcome");
    const mila = (welcome.riders as Record<string, unknown>[])[0];
    welcome.riders = [mila, mila];
    expect(checkServerMessage(welcome)).toBeNull();
    welcome.riders = Array.from({ length: 17 }, (_, index) => ({ ...mila, id: `r${index}` }));
    expect(checkServerMessage(welcome)).toBeNull();
    welcome.riders = Array.from({ length: 15 }, (_, index) => ({ ...mila, id: `r${index}` }));
    expect(checkServerMessage(welcome)).not.toBeNull();
  });

  it("counts a name in characters, and cuts an overlong error message", () => {
    const joined = fixture(server, "joined");
    (joined.rider as Record<string, unknown>).name = "🚴".repeat(24);
    expect(checkServerMessage(joined)).not.toBeNull();
    const error = checkServerMessage({ ...fixture(server, "error"), message: "x".repeat(5000) });
    expect(error?.type === "error" && error.message.length).toBe(500);
  });

  it("knows every error code", () => {
    for (const code of ERROR_CODES) {
      expect(checkServerMessage({ v: 1, type: "error", code, message: "m" })).toEqual({ v: 1, type: "error", code, message: "m" });
    }
  });

  it("passes signalling data through untouched, whatever it is", () => {
    for (const data of [null, 0, "text", [1, 2], { kind: "offer", deep: { er: [] } }]) {
      expect(checkServerMessage({ v: 1, type: "signal", from: "ab12", data })).toEqual({ v: 1, type: "signal", from: "ab12", data });
    }
  });
});

describe("room codes", () => {
  it("are letters and digits, 4 to 12 of them, read without regard to case", () => {
    expect(normaliseRoomCode(" km7q2x ")).toBe("KM7Q2X");
    expect(normaliseRoomCode("ABCD")).toBe("ABCD");
    expect(normaliseRoomCode("ABCDEFGH1234")).toBe("ABCDEFGH1234");
    for (const bad of ["", "abc", "ABCDEFGH12345", "ab cd", "ab-cd", "abcé", 1234, null]) {
      expect(normaliseRoomCode(bad)).toBeNull();
    }
  });

  it("are generated six characters long from an alphabet without look-alikes", () => {
    const codes = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const code = generateRoomCode();
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
      expect(normaliseRoomCode(code)).toBe(code);
      codes.add(code);
    }
    expect(codes.size).toBe(200);
  });

  it("throw away random bytes that would favour some letters", () => {
    // 31 letters: bytes from 248 up are unfair and skipped; 0 is A, 30 is 9, 31 is A again.
    const bytes = [255, 0, 250, 30, 31, 248, 1, 2, 3];
    const code = generateRoomCode((count) => Uint8Array.from({ length: count }, () => bytes.shift() ?? 4));
    expect(code).toBe("A9ABCD");
  });
});

describe("toWireState", () => {
  const riding: RiderState = {
    route: "climb",
    distanceM: 1312.2549,
    direction: -1,
    speedMps: 4.6049,
    powerW: 238.4,
    cadenceRpm: 73.6,
    heartRateBpm: 150.5,
    paused: false,
  };

  it("rounds to what the protocol carries", () => {
    expect(toWireState(riding)).toEqual({
      route: "climb",
      distanceM: 1312.25,
      direction: -1,
      speedMps: 4.6,
      powerW: 238,
      cadenceRpm: 74,
      heartRateBpm: 151,
      paused: false,
    });
  });

  it("brings wild numbers into the protocol's ranges", () => {
    const wild = toWireState({
      ...riding,
      distanceM: -5,
      speedMps: 500,
      powerW: Number.NaN,
      cadenceRpm: Number.POSITIVE_INFINITY,
      heartRateBpm: Number.NaN,
    });
    expect(wild).toMatchObject({ distanceM: 0, speedMps: LIMITS.maxSpeedMps, powerW: 0, cadenceRpm: 0, heartRateBpm: null });
    expect(toWireState({ ...riding, heartRateBpm: 400 })?.heartRateBpm).toBe(LIMITS.maxHeartRateBpm);
  });

  it("refuses a route id the relay would refuse", () => {
    expect(toWireState({ ...riding, route: "Volcano Climb" })).toBeNull();
    expect(toWireState({ ...riding, route: "" })).toBeNull();
  });
});

describe("cleanChatText", () => {
  it("makes one trimmed, capped line", () => {
    expect(cleanChatText("  on your\n left\t now ")).toBe("on your left now");
    expect(cleanChatText(" \n ")).toBe("");
    expect([...cleanChatText("é".repeat(500))].length).toBe(200);
  });
});
