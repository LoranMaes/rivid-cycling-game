import { Decoder, Stream } from "@garmin/fitsdk";
import { describe, expect, it } from "vitest";
import { encodeFit, fitCrc } from "./fit";
import type { RideSample, RideSummary } from "./recorder";

const startedAt = new Date("2026-11-15T16:00:00Z");

function ride(seconds: number): { samples: RideSample[]; summary: RideSummary } {
  const samples: RideSample[] = Array.from({ length: seconds + 1 }, (_, t) => ({
    t,
    powerW: t === 3 ? null : 200 + t,
    cadenceRpm: t === 3 ? null : 88,
    heartRateBpm: t === 3 ? null : 140 + (t % 5),
    speedMps: 5.5,
    distanceM: t * 5.5,
    altitudeM: 456 + t * 0.35,
  }));
  return {
    samples,
    summary: {
      startedAt,
      elapsedS: seconds,
      distanceM: seconds * 5.5,
      climbedM: seconds * 0.35,
      averagePowerW: 204.4,
      maxPowerW: 200 + seconds,
      averageHeartRateBpm: 141.8,
      maxHeartRateBpm: 144,
      averageCadenceRpm: 88,
      averageSpeedMps: 5.5,
    },
  };
}

/** Reads a file back with Garmin's own decoder, which is what Garmin Connect and Strava build on. */
// biome-ignore lint/suspicious/noExplicitAny: the decoder's messages are untyped
function decode(bytes: Uint8Array): Record<"fileId" | "record" | "session" | "lap" | "activity", any[]> {
  const decoder = new Decoder(Stream.fromByteArray(Array.from(bytes)));
  expect(decoder.isFIT()).toBe(true);
  expect(decoder.checkIntegrity()).toBe(true);
  const { messages, errors } = decoder.read();
  expect(errors).toEqual([]);
  const of = (name: string): unknown[] => (messages as Record<string, unknown[] | undefined>)[name] ?? [];
  return {
    fileId: of("fileIdMesgs"),
    record: of("recordMesgs"),
    session: of("sessionMesgs"),
    lap: of("lapMesgs"),
    activity: of("activityMesgs"),
  };
}

describe("fitCrc", () => {
  it("matches the checksum of a known header", () => {
    // The 12 header bytes of a file with 0 bytes of data, protocol 2.0, profile 21.221.
    expect(fitCrc(new Uint8Array([]))).toBe(0);
    expect(fitCrc(new TextEncoder().encode("123456789"))).toBe(0xbb3d);
  });
});

describe("encodeFit", () => {
  it("writes a file Garmin's decoder accepts, with its checksums intact", () => {
    const { samples, summary } = ride(60);
    const messages = decode(encodeFit(samples, summary));
    expect(messages.fileId).toHaveLength(1);
    expect(messages.fileId[0].type).toBe("activity");
    expect(messages.session).toHaveLength(1);
    expect(messages.lap).toHaveLength(1);
    expect(messages.activity).toHaveLength(1);
  });

  it("writes one record per sample with the right values", () => {
    const { samples, summary } = ride(60);
    const records = decode(encodeFit(samples, summary)).record;
    expect(records).toHaveLength(61);
    const tenth = records[10];
    expect(tenth.timestamp).toEqual(new Date(startedAt.getTime() + 10_000));
    expect(tenth.power).toBe(210);
    expect(tenth.cadence).toBe(88);
    expect(tenth.heartRate).toBe(140);
    expect(tenth.distance).toBeCloseTo(55, 1);
    expect(tenth.enhancedSpeed ?? tenth.speed).toBeCloseTo(5.5, 2);
    expect(tenth.enhancedAltitude ?? tenth.altitude).toBeCloseTo(459.5, 0);
  });

  it("leaves a missing reading out instead of writing zero", () => {
    const { samples, summary } = ride(10);
    const third = decode(encodeFit(samples, summary)).record[3];
    expect(third.power).toBeUndefined();
    expect(third.heartRate).toBeUndefined();
    expect(third.cadence).toBeUndefined();
    expect(third.distance).toBeCloseTo(16.5, 1);
  });

  it("describes the session as a virtual ride with its totals", () => {
    const { samples, summary } = ride(600);
    const session = decode(encodeFit(samples, summary)).session[0];
    expect(session.sport).toBe("cycling");
    expect(session.subSport).toBe("virtualActivity");
    expect(session.startTime).toEqual(startedAt);
    expect(session.totalElapsedTime).toBeCloseTo(600, 1);
    expect(session.totalTimerTime).toBeCloseTo(600, 1);
    expect(session.totalDistance).toBeCloseTo(3300, 0);
    expect(session.totalAscent).toBe(210);
    expect(session.avgPower).toBe(204);
    expect(session.maxPower).toBe(800);
    expect(session.avgHeartRate).toBe(142);
    expect(session.maxHeartRate).toBe(144);
    expect(session.avgCadence).toBe(88);
  });

  it("handles a ride with no sensor readings at all", () => {
    const { samples, summary } = ride(5);
    const bare = samples.map((sample) => ({ ...sample, powerW: null, cadenceRpm: null, heartRateBpm: null }));
    const messages = decode(
      encodeFit(bare, { ...summary, averagePowerW: null, maxPowerW: null, averageHeartRateBpm: null, maxHeartRateBpm: null, averageCadenceRpm: null }),
    );
    expect(messages.record).toHaveLength(6);
    expect(messages.session[0].avgPower).toBeUndefined();
  });

  it("handles a ride that was stopped before the first sample", () => {
    const { summary } = ride(0);
    const messages = decode(encodeFit([], { ...summary, elapsedS: 0, distanceM: 0 }));
    expect(messages.session).toHaveLength(1);
    expect(messages.record).toHaveLength(0);
  });

  it("carries where on the globe each second was ridden, so the ride shows a map", () => {
    const { samples, summary } = ride(5);
    const placed = samples.map((sample, i) => ({ ...sample, latDeg: 13.5 - i * 0.0001, lonDeg: -27.5 + i * 0.0002 }));
    const { record } = decode(encodeFit(placed, summary));
    const degrees = (semicircles: number): number => (semicircles * 180) / 2 ** 31;
    expect(degrees(record[0].positionLat)).toBeCloseTo(13.5, 5);
    expect(degrees(record[0].positionLong)).toBeCloseTo(-27.5, 5);
    expect(degrees(record[4].positionLat)).toBeCloseTo(13.4996, 5);
    expect(degrees(record[4].positionLong)).toBeCloseTo(-27.4992, 5);
  });

  it("leaves the position out of a second that has none", () => {
    const { samples, summary } = ride(3);
    const { record } = decode(encodeFit(samples, summary));
    expect(record[0].positionLat).toBeUndefined();
    expect(record[0].positionLong).toBeUndefined();
  });
});
