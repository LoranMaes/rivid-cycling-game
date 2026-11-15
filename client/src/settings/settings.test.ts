import { describe, expect, it } from "vitest";
import { createLocalSettingsStore, DEFAULT_SETTINGS, QUALITY, validateSettings } from "./settings";

function memory(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) };
}

describe("validateSettings", () => {
  it("gives the defaults for anything it cannot read", () => {
    expect(validateSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(validateSettings("nonsense")).toEqual(DEFAULT_SETTINGS);
    expect(validateSettings({ quality: "ultra", timeOfDay: 7, showFrameRate: "yes" })).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps what is valid and replaces only what is not", () => {
    expect(validateSettings({ quality: "fast", timeOfDay: "sunset", showFrameRate: true })).toEqual({
      quality: "fast",
      timeOfDay: "sunset",
      showFrameRate: true,
    });
    expect(validateSettings({ quality: "sharp", timeOfDay: "teatime" })).toEqual({ ...DEFAULT_SETTINGS, quality: "sharp" });
  });

  it("is not fooled by names every object has", () => {
    // "toString" in {} is true; a stored value like that must not pass for a choice.
    expect(validateSettings({ quality: "toString", timeOfDay: "constructor" })).toEqual(DEFAULT_SETTINGS);
  });

  it("starts balanced, following the clock, without the frame-rate readout", () => {
    expect(DEFAULT_SETTINGS).toEqual({ quality: "balanced", timeOfDay: "clock", showFrameRate: false });
  });
});

describe("QUALITY", () => {
  it("orders the choices from sharpest to fastest", () => {
    expect(Object.keys(QUALITY)).toEqual(["sharp", "balanced", "fast"]);
    expect(QUALITY.sharp.maxPixelRatio).toBeGreaterThan(QUALITY.balanced.maxPixelRatio);
    expect(QUALITY.balanced.maxPixelRatio).toBeGreaterThan(QUALITY.fast.maxPixelRatio);
    expect(QUALITY.sharp.shadowMapSize).toBeGreaterThan(QUALITY.fast.shadowMapSize);
  });
});

describe("local settings store", () => {
  it("remembers what was saved", () => {
    const storage = memory();
    createLocalSettingsStore(storage).save({ quality: "fast", timeOfDay: "morning", showFrameRate: true });
    expect(createLocalSettingsStore(storage).load()).toEqual({ quality: "fast", timeOfDay: "morning", showFrameRate: true });
  });

  it("gives the defaults when nothing or rubbish is stored", () => {
    expect(createLocalSettingsStore(memory()).load()).toEqual(DEFAULT_SETTINGS);
    expect(createLocalSettingsStore(memory({ "rider.settings.v1": "{not json" })).load()).toEqual(DEFAULT_SETTINGS);
  });

  it("carries on when storage refuses", () => {
    const blocked = {
      getItem: (): string | null => {
        throw new Error("blocked");
      },
      setItem: (): void => {
        throw new Error("full");
      },
    };
    const store = createLocalSettingsStore(blocked);
    expect(store.load()).toEqual(DEFAULT_SETTINGS);
    expect(() => store.save(DEFAULT_SETTINGS)).not.toThrow();
  });
});
