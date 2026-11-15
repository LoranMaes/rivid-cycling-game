import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it } from "vitest";
import { summariseRoute } from "../ride/profile";
import { createRoute } from "../ride/route";
import type { Device } from "../trainer/link";
import { App } from "./App";
import { createFakeLink, emptyState } from "./testing/fakeLink";

afterEach(cleanup);

/** A kilometre climbing 6.2%. */
const climb = (() => {
  const samples = new Float32Array(1032 * 3);
  for (let i = 0; i < 1032; i++) samples.set([i, 456 + i * 0.062, 0], i * 3);
  return createRoute(samples, 1);
})();
/** A level circle two kilometres round. */
const loop = (() => {
  const count = 2000;
  const radius = count / (2 * Math.PI);
  const samples = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * 2 * Math.PI;
    samples.set([radius * Math.sin(angle), 20, radius * (1 - Math.cos(angle))], i * 3);
  }
  return createRoute(samples, 1, true);
})();
const loadSummaries = () =>
  Promise.resolve([summariseRoute(loop, "loop", "Coastal loop"), summariseRoute(climb, "climb", "Volcano climb")]);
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
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
    await settle();
    expect(screen.getByRole("img", { name: "Caldera" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Coastal loop" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start riding" })).toBeTruthy();
  });

  it("shows the first route's facts to begin with", async () => {
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
    await settle();
    expect(screen.getByTestId("route-length").textContent).toBe("2.0 km");
    expect(screen.getByTestId("route-climb").textContent).toBe("0 m");
    // A loop's average gradient is nothing; what matters is how steep it gets.
    expect(screen.getByTestId("route-grade").parentElement?.textContent).toBe("0.0%at the steepest");
  });

  it("offers every route, and shows the facts of the one chosen", async () => {
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
    await settle();
    const choices = screen.getAllByRole("radio");
    expect(choices.map((choice) => choice.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    fireEvent.click(screen.getByRole("radio", { name: /Volcano climb/ }));
    expect(screen.getByRole("heading", { name: "Volcano climb" })).toBeTruthy();
    expect(screen.getByTestId("route-length").textContent).toBe("1.0 km");
    expect(screen.getByTestId("route-climb").textContent).toBe("64 m");
    expect(screen.getByTestId("route-grade").parentElement?.textContent).toBe("6.2%on average");
    expect(screen.getByRole("radio", { name: /Volcano climb/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("rides the route that was chosen", async () => {
    const Ride = ({ routeId }: { routeId?: string | null }) => <p>riding {routeId}</p>;
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} Ride={Ride} />);
    await settle();
    fireEvent.click(screen.getByRole("radio", { name: /Volcano climb/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    expect(screen.getByText("riding climb")).toBeTruthy();
  });

  it("rides the first route when none was chosen", async () => {
    const Ride = ({ routeId }: { routeId?: string | null }) => <p>riding {routeId}</p>;
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} Ride={Ride} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    expect(screen.getByText("riding loop")).toBeTruthy();
  });

  it("says how to build the world when it is missing, and does not offer to ride", async () => {
    render(<App link={createFakeLink(paired)} loadSummaries={missing} />);
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("pnpm world:build");
    expect((screen.getByRole("button", { name: "Start riding" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows which devices are ready", async () => {
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
    await settle();
    expect(screen.getByTestId("ready-trainer").textContent).toBe("TrainerTacx Flux S");
    expect(screen.getByTestId("ready-power").textContent).toBe("PowerAssioma Duo");
    expect(screen.getByTestId("ready-heart-rate").textContent).toBe("Heart rateNot connected");
  });

  it("says so when the bridge is not running, and still lets the rider look at the world", async () => {
    const link = createFakeLink();
    link.setStatus("closed");
    render(<App link={link} loadSummaries={loadSummaries} />);
    await settle();
    expect(screen.getByTestId("ready-trainer").textContent).toBe("TrainerBridge not running");
    expect((screen.getByRole("button", { name: "Start riding" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Start riding opens the ride and Set up devices opens the devices", async () => {
    const Ride = () => <p>stub ride</p>;
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} Ride={Ride} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Set up devices" }));
    expect(screen.getByRole("heading", { name: "Devices" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    expect(screen.getByText("stub ride")).toBeTruthy();
  });
});
