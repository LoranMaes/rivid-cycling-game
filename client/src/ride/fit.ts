// Writes a ride as a .FIT file, the format Garmin Connect and Strava take.
//
// This is a small encoder of our own: the format is public, and writing the handful of messages an
// activity needs keeps Garmin's SDK (with its own licence) out of what we ship. The tests read
// every file back with Garmin's decoder, which is what proves this encoder right.

import { BRAND } from "../brand/brand";
import type { RideSample, RideSummary } from "./recorder";

/** FIT counts seconds from 1989-12-31T00:00:00Z. */
const FIT_EPOCH_S = 631_065_600;
const PROTOCOL_VERSION = 0x20; // 2.0
const PROFILE_VERSION = 21_221; // 21.221, the profile the field numbers below come from
const HEADER_SIZE = 14;

/** Base types: [code in the file, size in bytes, the value that means "no value"]. */
const TYPES = {
  enum: [0x00, 1, 0xff],
  uint8: [0x02, 1, 0xff],
  uint16: [0x84, 2, 0xffff],
  uint32: [0x86, 4, 0xffff_ffff],
  uint32z: [0x8c, 4, 0],
  sint32: [0x85, 4, 0x7fff_ffff],
} as const;
type TypeName = keyof typeof TYPES;

/** One field of a message: its number in Garmin's profile, its type, and its value (`null` for none). */
type Field = [fieldNumber: number, type: TypeName, value: number | null];

// Message numbers and the enum values used, from Garmin's FIT profile.
const MESSAGE = { fileId: 0, session: 18, lap: 19, record: 20, event: 21, activity: 34 } as const;
const FILE_TYPE_ACTIVITY = 4;
const MANUFACTURER_DEVELOPMENT = 255;
const SPORT_CYCLING = 2;
const SUB_SPORT_VIRTUAL_ACTIVITY = 58;
const EVENT = { timer: 0, session: 8, lap: 9, activity: 26 } as const;
const EVENT_TYPE = { start: 0, stop: 1, stopAll: 4 } as const;
const ACTIVITY_TYPE_MANUAL = 0;

const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01,
  0x8801, 0x4400,
];

/** The checksum FIT uses (CRC-16 with polynomial 0xA001), over the given bytes. */
export function fitCrc(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0;
  for (let i = start; i < end; i++) {
    const byte = bytes[i] ?? 0;
    let tmp = CRC_TABLE[crc & 0xf] ?? 0;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ (CRC_TABLE[byte & 0xf] ?? 0);
    tmp = CRC_TABLE[crc & 0xf] ?? 0;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ (CRC_TABLE[(byte >> 4) & 0xf] ?? 0);
  }
  return crc;
}

class Writer {
  readonly bytes: number[] = [];
  /** The layout last written for each local message type, so it is only written again when it changes. */
  private readonly layouts = new Map<number, string>();

  private put(value: number, size: number): void {
    for (let i = 0; i < size; i++) this.bytes.push(Math.floor(value / 2 ** (8 * i)) & 0xff);
  }

  /** Writes one message, preceded by its definition the first time that layout is used. */
  message(local: number, global: number, fields: Field[]): void {
    const layout = `${global}:${fields.map(([number, type]) => `${number}${type}`).join(",")}`;
    if (this.layouts.get(local) !== layout) {
      this.layouts.set(local, layout);
      this.bytes.push(0x40 | local, 0, 0); // definition, reserved, little-endian
      this.put(global, 2);
      this.bytes.push(fields.length);
      for (const [number, type] of fields) this.bytes.push(number, TYPES[type][1], TYPES[type][0]);
    }
    this.bytes.push(local);
    for (const [, type, value] of fields) {
      const [, size, none] = TYPES[type];
      if (type === "sint32") {
        // Signed: written as two's complement, which the byte-by-byte division below produces by itself.
        const usable = value !== null && Number.isFinite(value);
        this.put(usable ? Math.min(Math.max(Math.round(value), -0x7fff_ffff), none - 1) : none, size);
        continue;
      }
      const usable = value !== null && Number.isFinite(value) && value >= 0;
      this.put(usable ? Math.min(Math.round(value), type === "uint32z" ? 0xffff_ffff : none - 1) : none, size);
    }
  }
}

const scaled = (value: number | null, scale: number, offset = 0): number | null =>
  value === null ? null : (value + offset) * scale;
/** FIT measures angles in "semicircles": 2^31 of them to 180 degrees. */
const semicircles = (degrees: number | null | undefined): number | null =>
  degrees === null || degrees === undefined ? null : (degrees / 180) * 2 ** 31;

/**
 * @param samples one per second of the ride, oldest first
 * @param summary the ride's totals
 */
export function encodeFit(samples: readonly RideSample[], summary: RideSummary): Uint8Array {
  const start = Math.round(summary.startedAt.getTime() / 1000) - FIT_EPOCH_S;
  const end = start + Math.max(Math.round(summary.elapsedS), Math.round(samples.at(-1)?.t ?? 0));
  const elapsedMs = summary.elapsedS * 1000;
  const writer = new Writer();

  writer.message(0, MESSAGE.fileId, [
    [0, "enum", FILE_TYPE_ACTIVITY],
    [1, "uint16", MANUFACTURER_DEVELOPMENT],
    [2, "uint16", 1],
    [3, "uint32z", (start % 0xffff_fffe) + 1],
    [4, "uint32", start],
  ]);
  writer.message(1, MESSAGE.event, [
    [253, "uint32", start],
    [0, "enum", EVENT.timer],
    [1, "enum", EVENT_TYPE.start],
  ]);
  for (const sample of samples) {
    writer.message(2, MESSAGE.record, [
      [253, "uint32", start + Math.round(sample.t)],
      [0, "sint32", semicircles(sample.latDeg)],
      [1, "sint32", semicircles(sample.lonDeg)],
      [5, "uint32", sample.distanceM * 100],
      [73, "uint32", sample.speedMps * 1000], // enhanced speed, m/s
      [78, "uint32", scaled(sample.altitudeM, 5, 500)], // enhanced altitude, m
      [7, "uint16", sample.powerW],
      [3, "uint8", sample.heartRateBpm],
      [4, "uint8", sample.cadenceRpm],
    ]);
  }
  writer.message(1, MESSAGE.event, [
    [253, "uint32", end],
    [0, "enum", EVENT.timer],
    [1, "enum", EVENT_TYPE.stopAll],
  ]);
  writer.message(3, MESSAGE.lap, [
    [254, "uint16", 0],
    [253, "uint32", end],
    [2, "uint32", start],
    [7, "uint32", elapsedMs],
    [8, "uint32", elapsedMs],
    [9, "uint32", summary.distanceM * 100],
    [0, "enum", EVENT.lap],
    [1, "enum", EVENT_TYPE.stop],
  ]);
  writer.message(4, MESSAGE.session, [
    [254, "uint16", 0],
    [253, "uint32", end],
    [2, "uint32", start],
    [7, "uint32", elapsedMs],
    [8, "uint32", elapsedMs],
    [9, "uint32", summary.distanceM * 100],
    [5, "enum", SPORT_CYCLING],
    [6, "enum", SUB_SPORT_VIRTUAL_ACTIVITY],
    [22, "uint16", summary.climbedM],
    [124, "uint32", summary.averageSpeedMps * 1000], // enhanced average speed
    [20, "uint16", summary.averagePowerW],
    [21, "uint16", summary.maxPowerW],
    [16, "uint8", summary.averageHeartRateBpm],
    [17, "uint8", summary.maxHeartRateBpm],
    [18, "uint8", summary.averageCadenceRpm],
    [0, "enum", EVENT.session],
    [1, "enum", EVENT_TYPE.stop],
    [25, "uint16", 0],
    [26, "uint16", 1],
  ]);
  writer.message(5, MESSAGE.activity, [
    [253, "uint32", end],
    [0, "uint32", elapsedMs],
    [1, "uint16", 1],
    [2, "enum", ACTIVITY_TYPE_MANUAL],
    [3, "enum", EVENT.activity],
    [4, "enum", EVENT_TYPE.stop],
    [5, "uint32", end],
  ]);

  const dataSize = writer.bytes.length;
  const file = new Uint8Array(HEADER_SIZE + dataSize + 2);
  const view = new DataView(file.buffer);
  file[0] = HEADER_SIZE;
  file[1] = PROTOCOL_VERSION;
  view.setUint16(2, PROFILE_VERSION, true);
  view.setUint32(4, dataSize, true);
  file.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
  view.setUint16(12, fitCrc(file, 0, 12), true);
  file.set(writer.bytes, HEADER_SIZE);
  view.setUint16(HEADER_SIZE + dataSize, fitCrc(file, 0, HEADER_SIZE + dataSize), true);
  return file;
}

/** A file name for the ride, like `rivid-2026-11-15-1600.fit`. */
export function fitFileName(startedAt: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  const day = `${startedAt.getFullYear()}-${pad(startedAt.getMonth() + 1)}-${pad(startedAt.getDate())}`;
  return `${BRAND.name.toLowerCase()}-${day}-${pad(startedAt.getHours())}${pad(startedAt.getMinutes())}.fit`;
}
