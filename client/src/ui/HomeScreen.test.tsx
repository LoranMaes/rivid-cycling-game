import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it } from "vitest";
import { summariseRoute } from "../ride/profile";
import { createRoute } from "../ride/route";
import type { Device } from "../trainer/link";
import { App } from "./App";
import { createFakeLink, emptyState } from "./testing/fakeLink";

afterEach(cleanup);

const route = (() => {
  const samples = new Float32Array(1032 * 3);
  for (let i = 0; i < 1032; i++) samples.set([i, 456 + i * 0.062, 0], i * 3);
  return createRoute(samples, 1);
})();
const loadSummary = () => Promise.resolve(summariseRoute(route, "Rim road"));
const missing = () => Promise.reject(new Error("world.json is missing"));

const device = (id: string, name: string, service: Device["services"][number]): Device => ({
  id,
  name,
  kind: "ble",
  rssi: -60,
  services: [service],
  status: "connected",
  remembered: true,
});
const paired = {
  devices: [device("t1", "Tacx Flux S", "ftms"), device("p1", "Assioma Duo", "cyclingPower")],
  sources: { ...emptyState.sources, power: "p1", cadence: "p1", control: "t1", speed: "t1" },
};

const settle = (): Promise<void> => act(async () => {});

describe("start screen", () => {
  it("carries the brand and one clear way to start", async () => {
    render(<App link={createFakeLink(paired)} loadSummary={loadSummary} />);
    await settle();
    expect(screen.getByRole("img", { name: "Caldera" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Rim road" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start riding" })).toBeTruthy();
  });

  it("shows the route's length, climb and gradient", async () => {
    render(<App link={createFakeLink(paired)} loadSummary={loadSummary} />);
    await settle();
    expect(screen.getByTestId("route-length").textContent).toBe("1.0 km");
    expect(screen.getByTestId("route-climb").textContent).toBe("64 m");
    expect(screen.getByTestId("route-grade").textContent).toBe("6.2%");
  });

  it("says how to build the world when it is missing, and does not offer to ride", async () => {
    render(<App link={createFakeLink(paired)} loadSummary={missing} />);
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("pnpm world:build");
    expect((screen.getByRole("button", { name: "Start riding" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows which devices are ready", async () => {
    render(<App link={createFakeLink(paired)} loadSummary={loadSummary} />);
    await settle();
    expect(screen.getByTestId("ready-trainer").textContent).toBe("TrainerTacx Flux S");
    expect(screen.getByTestId("ready-power").textContent).toBe("PowerAssioma Duo");
    expect(screen.getByTestId("ready-heart-rate").textContent).toBe("Heart rateNot connected");
  });

  it("says so when the bridge is not running, and still lets the rider look at the world", async () => {
    const link = createFakeLink();
    link.setStatus("closed");
    render(<App link={link} loadSummary={loadSummary} />);
    await settle();
    expect(screen.getByTestId("ready-trainer").textContent).toBe("TrainerBridge not running");
    expect((screen.getByRole("button", { name: "Start riding" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Start riding opens the ride and Set up devices opens the devices", async () => {
    const Ride = () => <p>stub ride</p>;
    render(<App link={createFakeLink(paired)} loadSummary={loadSummary} Ride={Ride} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Set up devices" }));
    expect(screen.getByRole("heading", { name: "Devices" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    expect(screen.getByText("stub ride")).toBeTruthy();
  });
});
