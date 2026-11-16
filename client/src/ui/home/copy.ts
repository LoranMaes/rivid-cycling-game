// Every word the start screen says, apart from what the world and the bridge supply (the names of
// worlds, routes and devices). Change the wording here; the components only place it.

import type { DeviceRole } from "./readiness";

/** A sentence with commands in it, in order: plain text, and what is to be typed. */
export type Instruction = readonly (string | { readonly command: string })[];

const km = (metres: number): string => `${(metres / 1000).toFixed(1)} km`;
const metres = (value: number): string => `${value.toFixed(0)} m`;
const percent = (value: number): string => `${value.toFixed(1)}%`;

export const HOME_COPY = {
  nav: {
    label: "Rider and settings",
    profile: (name: string, riderKg: number): string => `${name}, ${riderKg} kg`,
    noProfile: "Set up your profile",
    settings: "Settings",
  },
  where: {
    label: "Where to ride",
    worlds: "World",
    modelledOn: (place: string): string => `Modelled on ${place}.`,
    /** "Golden hour, a few clouds" + "on the island". */
    light: (conditions: string, whereabouts: string): string => `${conditions} ${whereabouts}`,
    routes: "Route",
    profile: "Elevation profile",
    /** Under a route's name where routes are chosen: enough to tell them apart. */
    routeInShort: (lengthM: number, climbM: number, closed: boolean): string => `${km(lengthM)}${closed ? " loop" : ""}, ${metres(climbM)} up`,
    facts: {
      length: { value: km, label: "long" },
      climb: { value: metres, label: "of climbing" },
      /** Of a road with two ends: its climbing spread over its length. */
      averageGrade: { value: percent, label: "on average" },
      /** Of a loop, whose average says nothing. */
      steepestGrade: { value: percent, label: "at the steepest" },
    },
    notBuilt: [
      "The world has not been built on this computer. Run ",
      { command: "pnpm assets:fetch" },
      " and ",
      { command: "pnpm world:build" },
      ", then reload.",
    ] as Instruction,
  },
  devices: {
    label: "Devices",
    roles: { trainer: "Trainer", power: "Power", "heart-rate": "Heart rate" } satisfies Record<DeviceRole, string>,
    notConnected: "Not connected",
    bridgeNotRunning: "Bridge not running",
    setUp: "Set up devices",
    hints: {
      noTrainer: "Without a trainer the bike stands still.",
      noBridge: "Rivid reaches your trainer through its bridge, which is not running yet.",
    },
  },
  together: {
    label: "Riding together",
    alone: "Riding alone",
    code: "Room code",
    join: "Join",
    newRoom: "New room",
    inRoom: "Riding together in room",
    leave: "Leave room",
    notACode: "A room code is 4 to 12 letters and digits.",
  },
  start: "Start riding",
} as const;
