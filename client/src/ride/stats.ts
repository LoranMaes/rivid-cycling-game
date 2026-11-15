// Totals and recent history of a ride, for the readouts and graphs.

/** Seconds of power and heart-rate history kept for the graph. */
export const HISTORY_SECONDS = 180;

export interface HistoryPoint {
  /** Seconds since the ride started. */
  t: number;
  powerW: number | null;
  heartRateBpm: number | null;
}

export interface RideStatsSnapshot {
  /** Metres ridden in total. The stretch is ridden out and back, so this keeps growing. */
  riddenM: number;
  /** Metres climbed: the sum of every rise, ignoring descents. */
  climbedM: number;
  /** Average power over the time ridden, or `null` before any time has passed. */
  averagePowerW: number | null;
  /** One point per second, oldest first. */
  history: HistoryPoint[];
}

export interface RideStats {
  /** Call every frame with where the ride stands and the latest readings. */
  update(
    elapsedS: number,
    distanceM: number,
    elevationM: number,
    reading: { powerW: number | null; heartRateBpm: number | null },
  ): void;
  snapshot(): RideStatsSnapshot;
}

export function createRideStats(): RideStats {
  let last: { elapsedS: number; distanceM: number; elevationM: number } | null = null;
  let riddenM = 0;
  let climbedM = 0;
  let energyJ = 0;
  let historySecond = -1;
  const history: HistoryPoint[] = [];

  return {
    update(elapsedS, distanceM, elevationM, reading) {
      if (last) {
        riddenM += Math.abs(distanceM - last.distanceM);
        climbedM += Math.max(elevationM - last.elevationM, 0);
        // A missing reading counts as no power, as it does for the ride itself.
        energyJ += (reading.powerW ?? 0) * Math.max(elapsedS - last.elapsedS, 0);
      }
      last = { elapsedS, distanceM, elevationM };

      const second = Math.floor(elapsedS + 1e-6);
      if (second > historySecond) {
        historySecond = second;
        history.push({ t: elapsedS, powerW: reading.powerW, heartRateBpm: reading.heartRateBpm });
        if (history.length > HISTORY_SECONDS) history.shift();
      }
    },
    snapshot() {
      return {
        riddenM,
        climbedM,
        averagePowerW: last && last.elapsedS > 0 ? energyJ / last.elapsedS : null,
        history: history.slice(),
      };
    },
  };
}
