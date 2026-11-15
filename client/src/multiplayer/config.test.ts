import { describe, expect, it } from "vitest";
import { chooseRelay, DEFAULT_RELAY_URL, iceServersFrom } from "./config";

describe("chooseRelay", () => {
  const hosted = "wss://relay.example";

  it("uses the relay this build was made for, or one on this computer when there is none", () => {
    expect(chooseRelay(null, { configured: hosted, dev: false })).toBe(hosted);
    expect(chooseRelay(null, { configured: undefined, dev: false })).toBe(DEFAULT_RELAY_URL);
    expect(chooseRelay(null, { configured: "  ", dev: false })).toBe(DEFAULT_RELAY_URL);
  });

  it("takes a relay on this computer from the page's address", () => {
    for (const url of ["ws://127.0.0.1:8791", "ws://localhost:9000", "ws://[::1]:8787"]) {
      expect(chooseRelay(url, { configured: hosted, dev: false })).toBe(url);
    }
  });

  it("does not let a link send a rider's name and ride to somebody else's server", () => {
    for (const url of ["wss://attacker.example", "ws://127.0.0.1.attacker.example:8787", "ws://localhost@attacker.example", "https://127.0.0.1", "nonsense"]) {
      expect(chooseRelay(url, { configured: hosted, dev: false })).toBe(hosted);
      expect(chooseRelay(url, { configured: undefined, dev: false })).toBe(DEFAULT_RELAY_URL);
    }
  });

  it("takes any relay from the address while developing", () => {
    expect(chooseRelay("wss://staging.example", { configured: hosted, dev: true })).toBe("wss://staging.example");
    expect(chooseRelay("nonsense", { configured: hosted, dev: true })).toBe(hosted);
  });
});

describe("iceServersFrom", () => {
  it("names no outside server unless the build was given some", () => {
    expect(iceServersFrom(undefined)).toEqual([]);
    expect(iceServersFrom("")).toEqual([]);
  });

  it("reads the servers a build was given", () => {
    const servers = [{ urls: "stun:stun.example:3478" }, { urls: ["turn:turn.example:3478"], username: "u", credential: "c" }];
    expect(iceServersFrom(JSON.stringify(servers))).toEqual(servers);
  });

  it("names none when what it was given is not a list of servers", () => {
    for (const text of ["{", "42", '{"urls":"stun:x"}', '[{"urls":5}]', '[{"urls":"http://x"}]', "[null]"]) {
      expect(iceServersFrom(text)).toEqual([]);
    }
  });
});
