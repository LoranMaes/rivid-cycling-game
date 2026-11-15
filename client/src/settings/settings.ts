// How the game looks and sounds on this computer: picture quality, the time of day on the island,
// the view from the saddle, the volume of sound and music, and whether to show the frame rate.
// Kept in the browser, like the rider's profile.

import { DEFAULT_VOLUMES, type Volumes } from "../audio";
import { TIMES_OF_DAY, type TimeOfDay } from "../world/sun";
import { WEATHER_PRESETS, type WeatherPreset } from "../world/weather";

/** The weather over the island: as it really is there now, or a kind chosen by the rider. */
export type WeatherChoice = "live" | WeatherPreset;

/** What of the rider's own bike is in view. */
export const COCKPITS = {
  sleeves: { label: "Handlebars and hands", note: "Long sleeves and gloves." },
  bare: { label: "Bare arms", note: "Short sleeves and mitts." },
  bike: { label: "Handlebars only", note: "The bike without the rider." },
  off: { label: "Nothing", note: "Only the road, with a narrower view." },
} as const;
export type CockpitView = keyof typeof COCKPITS;

/** The picture-quality choices, sharpest first. */
export const QUALITY = {
  sharp: {
    label: "Sharpest",
    note: "Every pixel of a Retina display. For a fast graphics card.",
    maxPixelRatio: 2,
    shadowMapSize: 4096,
  },
  balanced: {
    label: "Balanced",
    note: "Sharp, and smooth on a recent laptop.",
    maxPixelRatio: 1.5,
    shadowMapSize: 3072,
  },
  fast: {
    label: "Fastest",
    note: "Softer picture, highest frame rate. For older machines and big screens.",
    maxPixelRatio: 1,
    shadowMapSize: 2048,
  },
} as const;
export type Quality = keyof typeof QUALITY;

export interface Settings {
  quality: Quality;
  timeOfDay: TimeOfDay;
  /** Show how long a frame takes, in a corner of the ride. */
  showFrameRate: boolean;
  cockpit: CockpitView;
  weather: WeatherChoice;
  /** Each from 0 (silent) to 1. */
  volumes: Volumes;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: "balanced",
  timeOfDay: "clock",
  showFrameRate: false,
  cockpit: "sleeves",
  weather: "live",
  volumes: { ...DEFAULT_VOLUMES },
};

export interface SettingsStore {
  load(): Settings;
  save(settings: Settings): void;
}

/** Usable settings from anything: unknown input or an old save. */
export function validateSettings(input: unknown): Settings {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const volumes = (typeof raw.volumes === "object" && raw.volumes !== null ? raw.volumes : {}) as Record<string, unknown>;
  const volume = (value: unknown, fallback: number): number =>
    typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : fallback;
  return {
    quality: typeof raw.quality === "string" && Object.hasOwn(QUALITY, raw.quality) ? (raw.quality as Quality) : DEFAULT_SETTINGS.quality,
    timeOfDay:
      typeof raw.timeOfDay === "string" && Object.hasOwn(TIMES_OF_DAY, raw.timeOfDay)
        ? (raw.timeOfDay as TimeOfDay)
        : DEFAULT_SETTINGS.timeOfDay,
    showFrameRate: typeof raw.showFrameRate === "boolean" ? raw.showFrameRate : DEFAULT_SETTINGS.showFrameRate,
    cockpit: typeof raw.cockpit === "string" && Object.hasOwn(COCKPITS, raw.cockpit) ? (raw.cockpit as CockpitView) : DEFAULT_SETTINGS.cockpit,
    weather:
      raw.weather === "live" || (typeof raw.weather === "string" && Object.hasOwn(WEATHER_PRESETS, raw.weather))
        ? (raw.weather as WeatherChoice)
        : DEFAULT_SETTINGS.weather,
    volumes: {
      master: volume(volumes.master, DEFAULT_SETTINGS.volumes.master),
      music: volume(volumes.music, DEFAULT_SETTINGS.volumes.music),
      effects: volume(volumes.effects, DEFAULT_SETTINGS.volumes.effects),
    },
  };
}

const KEY = "rider.settings.v1";

/** Keeps the settings in the browser's local storage. Never throws: a blocked store just forgets. */
export function createLocalSettingsStore(storage?: Pick<Storage, "getItem" | "setItem">): SettingsStore {
  const store = (): Pick<Storage, "getItem" | "setItem"> | null => {
    try {
      return storage ?? globalThis.localStorage;
    } catch {
      return null;
    }
  };
  return {
    load() {
      try {
        const saved = store()?.getItem(KEY);
        return validateSettings(saved ? JSON.parse(saved) : null);
      } catch {
        return validateSettings(null);
      }
    },
    save(settings) {
      try {
        store()?.setItem(KEY, JSON.stringify(validateSettings(settings)));
      } catch {
        // Private windows and full disks refuse writes; the settings hold until the page closes.
      }
    },
  };
}
