// How the game looks and behaves on this computer: picture quality, the time of day on the island,
// and whether to show the frame rate. Kept in the browser, like the rider's profile.

import { TIMES_OF_DAY, type TimeOfDay } from "../world/sun";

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
}

export const DEFAULT_SETTINGS: Settings = { quality: "balanced", timeOfDay: "clock", showFrameRate: false };

export interface SettingsStore {
  load(): Settings;
  save(settings: Settings): void;
}

/** Usable settings from anything: unknown input or an old save. */
export function validateSettings(input: unknown): Settings {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  return {
    quality: typeof raw.quality === "string" && Object.hasOwn(QUALITY, raw.quality) ? (raw.quality as Quality) : DEFAULT_SETTINGS.quality,
    timeOfDay:
      typeof raw.timeOfDay === "string" && Object.hasOwn(TIMES_OF_DAY, raw.timeOfDay)
        ? (raw.timeOfDay as TimeOfDay)
        : DEFAULT_SETTINGS.timeOfDay,
    showFrameRate: typeof raw.showFrameRate === "boolean" ? raw.showFrameRate : DEFAULT_SETTINGS.showFrameRate,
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
