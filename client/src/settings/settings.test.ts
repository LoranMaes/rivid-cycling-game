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
      ...DEFAULT_SETTINGS,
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
    expect(DEFAULT_SETTINGS).toMatchObject({ quality: "balanced", timeOfDay: "clock", showFrameRate: false });
  });
});

describe("sound and view settings", () => {
  it("start with sound on at moderate levels and the handlebars in view", () => {
    expect(DEFAULT_SETTINGS.volumes.master).toBeGreaterThan(0.5);
    expect(DEFAULT_SETTINGS.volumes.music).toBeGreaterThan(0);
    expect(DEFAULT_SETTINGS.volumes.effects).toBeGreaterThan(0);
    expect(DEFAULT_SETTINGS.cockpit).toBe("sleeves");
  });

  it("keep volumes between silent and full, and fall back for anything that is not a number", () => {
    const loud = validateSettings({ volumes: { master: 7, music: -2, effects: "loud" } });
    expect(loud.volumes).toEqual({ master: 1, music: 0, effects: DEFAULT_SETTINGS.volumes.effects });
    expect(validateSettings({ volumes: "all" }).volumes).toEqual(DEFAULT_SETTINGS.volumes);
    expect(validateSettings({ volumes: { master: Number.NaN } }).volumes.master).toBe(DEFAULT_SETTINGS.volumes.master);
  });

  it("accept only the views there are", () => {
    for (const view of ["sleeves", "bare", "bike", "off"]) expect(validateSettings({ cockpit: view }).cockpit).toBe(view);
    expect(validateSettings({ cockpit: "helicopter" }).cockpit).toBe("sleeves");
    expect(validateSettings({ cockpit: "toString" }).cockpit).toBe("sleeves");
  });
});

describe("weather setting", () => {
  it("starts with the island's own weather, and accepts only the kinds there are", () => {
    expect(DEFAULT_SETTINGS.weather).toBe("live");
    for (const weather of ["live", "clear", "cloudy", "overcast", "drizzle", "rain"]) {
      expect(validateSettings({ weather }).weather).toBe(weather);
    }
    expect(validateSettings({ weather: "snow" }).weather).toBe("live");
    expect(validateSettings({ weather: "constructor" }).weather).toBe("live");
  });

  it("accepts night as a time of day", () => {
    expect(validateSettings({ timeOfDay: "night" }).timeOfDay).toBe("night");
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
    const chosen = { ...DEFAULT_SETTINGS, quality: "fast" as const, timeOfDay: "morning" as const, showFrameRate: true };
    createLocalSettingsStore(storage).save(chosen);
    expect(createLocalSettingsStore(storage).load()).toEqual(chosen);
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
