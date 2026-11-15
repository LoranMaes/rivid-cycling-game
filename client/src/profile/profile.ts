// The rider's own numbers. They live on this computer for now, behind a small interface, so they
// can move to an account later without the rest of the game noticing.

export interface Profile {
  name: string;
  /** The rider's weight, in kg. */
  riderKg: number;
  /** The bike's weight, in kg. */
  bikeKg: number;
  /** Functional threshold power, in watts. */
  ftpW: number;
  maxHeartRateBpm: number | null;
}

export const DEFAULT_PROFILE: Profile = { name: "", riderKg: 75, bikeKg: 8, ftpW: 200, maxHeartRateBpm: null };

export const PROFILE_LIMITS = {
  riderKg: [30, 200],
  bikeKg: [3, 30],
  ftpW: [50, 600],
  maxHeartRateBpm: [100, 230],
} as const;

const MAX_NAME_LENGTH = 40;

export interface ProfileStore {
  load(): Profile;
  save(profile: Profile): void;
}

function within(value: unknown, [low, high]: readonly [number, number], fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value, low), high) : fallback;
}

/** A usable profile from anything: unknown input, an old save, a half-filled form. */
export function validateProfile(input: unknown): Profile {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const maxHeartRate = raw.maxHeartRateBpm;
  return {
    name: typeof raw.name === "string" ? raw.name.trim().slice(0, MAX_NAME_LENGTH) : DEFAULT_PROFILE.name,
    riderKg: within(raw.riderKg, PROFILE_LIMITS.riderKg, DEFAULT_PROFILE.riderKg),
    bikeKg: within(raw.bikeKg, PROFILE_LIMITS.bikeKg, DEFAULT_PROFILE.bikeKg),
    ftpW: within(raw.ftpW, PROFILE_LIMITS.ftpW, DEFAULT_PROFILE.ftpW),
    maxHeartRateBpm:
      typeof maxHeartRate === "number" && Number.isFinite(maxHeartRate)
        ? within(maxHeartRate, PROFILE_LIMITS.maxHeartRateBpm, 180)
        : null,
  };
}

// Named after an earlier working title of the game; kept so saved profiles survive the renaming.
const KEY = "caldera.profile.v1";

/** Keeps the profile in the browser's local storage. Never throws: a blocked store just forgets. */
export function createLocalProfileStore(storage?: Pick<Storage, "getItem" | "setItem">): ProfileStore {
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
        return validateProfile(saved ? JSON.parse(saved) : null);
      } catch {
        return validateProfile(null);
      }
    },
    save(profile) {
      try {
        store()?.setItem(KEY, JSON.stringify(validateProfile(profile)));
      } catch {
        // Private windows and full disks refuse writes; the ride goes on with what is in memory.
      }
    },
  };
}
