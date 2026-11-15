// Records a ride, one sample per second, for the summary at the end and the .FIT file.

export interface RideSample {
  /** Seconds since the ride started. */
  t: number;
  powerW: number | null;
  cadenceRpm: number | null;
  heartRateBpm: number | null;
  speedMps: number;
  /** Metres ridden so far. */
  distanceM: number;
  /** Height above the sea. */
  altitudeM: number;
  /** Where on the globe, when known. */
  latDeg?: number | null;
  lonDeg?: number | null;
}

export interface RideSummary {
  startedAt: Date;
  elapsedS: number;
  distanceM: number;
  /** Metres climbed: every rise added up, descents ignored. */
  climbedM: number;
  /** Over the whole ride, a second without a reading counting as zero. */
  averagePowerW: number | null;
  maxPowerW: number | null;
  /** Over the seconds that had a reading. */
  averageHeartRateBpm: number | null;
  maxHeartRateBpm: number | null;
  averageCadenceRpm: number | null;
  averageSpeedMps: number;
}

export interface Recorder {
  readonly samples: readonly RideSample[];
  /**
   * Call every frame.
   * @param positionM where the rider is on the road; the recorder adds up the distance covered
   */
  add(
    elapsedS: number,
    positionM: number,
    speedMps: number,
    altitudeM: number,
    reading: { powerW: number | null; cadenceRpm: number | null; heartRateBpm: number | null },
    where?: { latDeg: number; lonDeg: number },
  ): void;
  summary(): RideSummary;
}

const mean = (values: number[]): number | null =>
  values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const present = (values: (number | null)[]): number[] => values.filter((value): value is number => value !== null);

export function createRecorder(startedAt: Date): Recorder {
  const samples: RideSample[] = [];
  let last: { positionM: number; altitudeM: number } | null = null;
  let elapsed = 0;
  let riddenM = 0;
  let climbedM = 0;
  let recordedSecond = -1;

  return {
    samples,
    add(elapsedS, positionM, speedMps, altitudeM, reading, where) {
      if (last) {
        riddenM += Math.abs(positionM - last.positionM);
        climbedM += Math.max(altitudeM - last.altitudeM, 0);
      }
      last = { positionM, altitudeM };
      elapsed = elapsedS;
      const second = Math.floor(elapsedS + 1e-6);
      if (second > recordedSecond) {
        recordedSecond = second;
        samples.push({
          t: elapsedS,
          ...reading,
          speedMps,
          distanceM: riddenM,
          altitudeM,
          latDeg: where?.latDeg ?? null,
          lonDeg: where?.lonDeg ?? null,
        });
      }
    },
    summary() {
      const power = samples.map((sample) => sample.powerW);
      const heartRate = present(samples.map((sample) => sample.heartRateBpm));
      return {
        startedAt,
        elapsedS: elapsed,
        distanceM: riddenM,
        climbedM,
        averagePowerW: samples.length > 0 ? mean(power.map((watts) => watts ?? 0)) : null,
        maxPowerW: present(power).length > 0 ? Math.max(...present(power)) : null,
        averageHeartRateBpm: mean(heartRate),
        maxHeartRateBpm: heartRate.length > 0 ? Math.max(...heartRate) : null,
        averageCadenceRpm: mean(present(samples.map((sample) => sample.cadenceRpm))),
        averageSpeedMps: elapsed > 0 ? riddenM / elapsed : 0,
      };
    },
  };
}
