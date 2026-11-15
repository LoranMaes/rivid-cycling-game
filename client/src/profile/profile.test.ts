import { describe, expect, it } from "vitest";
import { createLocalProfileStore, DEFAULT_PROFILE, validateProfile } from "./profile";

function memory(initial: Record<string, string> = {}): Pick<Storage, "getItem" | "setItem"> & { data: Record<string, string> } {
  const data = { ...initial };
  return { data, getItem: (key) => data[key] ?? null, setItem: (key, value) => void (data[key] = value) };
}

const broken: Pick<Storage, "getItem" | "setItem"> = {
  getItem: () => {
    throw new Error("storage is blocked");
  },
  setItem: () => {
    throw new Error("storage is blocked");
  },
};

describe("validateProfile", () => {
  it("keeps sensible values", () => {
    const profile = { name: "Loran", riderKg: 71.5, bikeKg: 7.8, ftpW: 285, maxHeartRateBpm: 188 };
    expect(validateProfile(profile)).toEqual(profile);
  });

  it("brings out-of-range numbers back into range", () => {
    const profile = validateProfile({ name: "x", riderKg: 500, bikeKg: 0, ftpW: 5, maxHeartRateBpm: 400 });
    expect(profile).toEqual({ name: "x", riderKg: 200, bikeKg: 3, ftpW: 50, maxHeartRateBpm: 230 });
  });

  it("falls back to the default for anything that is not a usable number", () => {
    const profile = validateProfile({ name: 12, riderKg: "heavy", bikeKg: Number.NaN, ftpW: null, maxHeartRateBpm: "" });
    expect(profile).toEqual(DEFAULT_PROFILE);
    expect(validateProfile(null)).toEqual(DEFAULT_PROFILE);
    expect(validateProfile("nonsense")).toEqual(DEFAULT_PROFILE);
  });

  it("trims the name and keeps it short", () => {
    expect(validateProfile({ name: `  ${"a".repeat(80)}  ` }).name).toHaveLength(40);
  });

  it("allows no maximum heart rate", () => {
    expect(validateProfile({ maxHeartRateBpm: null }).maxHeartRateBpm).toBeNull();
  });
});

describe("local profile store", () => {
  it("gives the default before anything is saved", () => {
    expect(createLocalProfileStore(memory()).load()).toEqual(DEFAULT_PROFILE);
  });

  it("returns what was saved", () => {
    const storage = memory();
    const profile = { name: "Loran", riderKg: 72, bikeKg: 8, ftpW: 290, maxHeartRateBpm: null };
    createLocalProfileStore(storage).save(profile);
    expect(createLocalProfileStore(storage).load()).toEqual(profile);
  });

  it("validates on the way in and on the way out", () => {
    const storage = memory();
    const store = createLocalProfileStore(storage);
    store.save({ ...DEFAULT_PROFILE, riderKg: 9999 });
    expect(store.load().riderKg).toBe(200);
    storage.data["caldera.profile.v1"] = JSON.stringify({ riderKg: -3 });
    expect(store.load().riderKg).toBe(30);
  });

  it("survives a corrupt entry", () => {
    expect(createLocalProfileStore(memory({ "caldera.profile.v1": "{not json" })).load()).toEqual(DEFAULT_PROFILE);
  });

  it("works when the browser blocks storage", () => {
    const store = createLocalProfileStore(broken);
    expect(store.load()).toEqual(DEFAULT_PROFILE);
    expect(() => store.save(DEFAULT_PROFILE)).not.toThrow();
  });
});
