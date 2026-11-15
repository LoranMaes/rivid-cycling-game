// What the rest of the game sees of the sound.

/** The ride, as far as the sound needs to know it. Hand a fresh reading to `update` every frame. */
export interface RideSoundState {
  speedMps: number;
  /** `null`: no reading. With power but no cadence, a usual cadence is assumed. */
  cadenceRpm: number | null;
  powerW: number | null;
  gradePct: number;
  paused: boolean;
  /** 0 far inland .. 1 right by the sea. */
  coast: number;
  /** 0 dry .. 1 heavy rain. */
  rain: number;
  windMps: number;
  /** 0 full day .. 1 night. */
  night: number;
  /** True for a moment when the rider changes roads, tops the climb, or completes a lap: a cue plays once, when it appears. */
  event?: "junction" | "summit" | "lap" | null;
  /**
   * How high the rider is, 0 at sea level .. 1 at the crater rim: the wind over open ground follows
   * it. Optional: without it, far inland is taken to mean high, which is true of a volcano.
   */
  altitude?: number;
}

/** Each from 0 (silent) to 1 (full), as on a slider. */
export interface Volumes {
  master: number;
  music: number;
  effects: number;
}

export interface RideAudio {
  /**
   * Call from a click or key press: browsers only allow sound after one. Safe to call again, and
   * the way to bring the sound back if the browser has suspended it.
   */
  start(): Promise<void>;
  /** Call every frame while riding. Does nothing before `start` or after `stop`. */
  update(state: RideSoundState, dtS: number): void;
  setVolumes(volumes: Volumes): void;
  /** Fades out and releases everything. `start` begins again from nothing. */
  stop(): void;
}

/** Where the sound comes out. The game uses the browser's; tests and offline renders bring their own. */
export interface AudioEnvironment {
  /** Makes the context all the sound is built in. Called on `start`, never before. */
  createContext(): BaseAudioContext;
}

export interface RideAudioOptions {
  /** Starts the random choices (bird song, gusts, the music's notes). The same seed gives the same sound. Default: the clock. */
  seed?: number;
  /** The power the rider can hold for an hour, from their profile: the music's intensity is judged against it. Default 200. */
  ftpW?: number;
}
