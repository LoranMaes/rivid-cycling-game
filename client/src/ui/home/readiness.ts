// Whether the rider can set off: what the bridge says of the trainer and the sensors, reduced to
// what the start screen shows.

import type { LinkStatus, Metric, State } from "../../trainer/link";

export type DeviceRole = "trainer" | "power" | "heart-rate";

export interface DeviceReadiness {
  id: DeviceRole;
  /** The name of the device doing this job, or `null` when none is. */
  device: string | null;
}

export interface Readiness {
  /** The bridge is running, so devices can be seen and set up. */
  online: boolean;
  /** Something measures the rider's power. Without it the bike in the world stands still. */
  canRide: boolean;
  devices: DeviceReadiness[];
}

const ROLES: { id: DeviceRole; metric: Metric }[] = [
  { id: "trainer", metric: "control" },
  { id: "power", metric: "power" },
  { id: "heart-rate", metric: "heartRate" },
];

export function deviceReadiness(status: LinkStatus, state: State | null): Readiness {
  const online = status === "open";
  const sources = online ? state?.sources : undefined;
  const nameOf = (id: string | null | undefined): string | null =>
    id ? (state?.devices.find((device) => device.id === id)?.name ?? id) : null;
  // A trainer measures power itself. Power has a row of its own only for a separate power meter.
  const separatePowerMeter = !!sources?.power && sources.power !== sources.control;
  return {
    online,
    canRide: !!sources?.power || !!sources?.control,
    // Without the bridge nothing is known of any device: the trainer's row says so for all of them.
    devices: ROLES.filter(({ id }) => (online ? id !== "power" || separatePowerMeter : id === "trainer")).map(({ id, metric }) => ({ id, device: nameOf(sources?.[metric]) })),
  };
}
