import { describe, expect, it } from "vitest";
import type { Device, State } from "../../trainer/link";
import { emptyState } from "../testing/fakeLink";
import { deviceReadiness } from "./readiness";

const device = (id: string, name: string): Device => ({ id, name, kind: "ble", rssi: -60, services: ["ftms"], status: "connected", remembered: true });
const state = (sources: Partial<State["sources"]>, devices: Device[]): State => ({ ...emptyState, devices, sources: { ...emptyState.sources, ...sources } });
const rows = (readiness: ReturnType<typeof deviceReadiness>): string[] => readiness.devices.map((row) => `${row.id}: ${row.device ?? "-"}`);

describe("whether the rider is ready", () => {
  it("is not, with the bridge running and nothing connected: the devices are the next thing to do", () => {
    const readiness = deviceReadiness("open", emptyState);
    expect(readiness).toMatchObject({ online: true, canRide: false });
    expect(rows(readiness)).toEqual(["trainer: -", "heart-rate: -"]);
  });

  it("is, with a trainer, which measures power itself", () => {
    const readiness = deviceReadiness("open", state({ control: "t1", power: "t1" }, [device("t1", "Tacx Flux S")]));
    expect(readiness.canRide).toBe(true);
    expect(rows(readiness)).toEqual(["trainer: Tacx Flux S", "heart-rate: -"]);
  });

  it("lists a power meter only when it is a device of its own", () => {
    const readiness = deviceReadiness("open", state({ control: "t1", power: "p1", heartRate: "h1" }, [device("t1", "Tacx Flux S"), device("p1", "Assioma Duo"), device("h1", "HRM-Dual")]));
    expect(rows(readiness)).toEqual(["trainer: Tacx Flux S", "power: Assioma Duo", "heart-rate: HRM-Dual"]);
  });

  it("is, with a power meter and no trainer: power is what moves the rider", () => {
    const readiness = deviceReadiness("open", state({ power: "p1" }, [device("p1", "Assioma Duo")]));
    expect(readiness.canRide).toBe(true);
    expect(rows(readiness)).toEqual(["trainer: -", "power: Assioma Duo", "heart-rate: -"]);
  });

  it("names a device by its id when the bridge has not described it", () => {
    expect(rows(deviceReadiness("open", state({ control: "t9" }, [])))[0]).toBe("trainer: t9");
  });

  it.each(["connecting", "closed", "incompatible"] as const)("knows nothing of the devices while the bridge is %s", (status) => {
    const readiness = deviceReadiness(status, state({ control: "t1", power: "t1" }, [device("t1", "Tacx Flux S")]));
    expect(readiness).toMatchObject({ online: false, canRide: false });
    // One row says it for every device.
    expect(rows(readiness)).toEqual(["trainer: -"]);
  });

  it("copes with a bridge that has said nothing yet", () => {
    expect(deviceReadiness("open", null)).toMatchObject({ online: true, canRide: false });
  });
});
