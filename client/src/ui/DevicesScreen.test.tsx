import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/preact";
import { afterEach, describe, expect, it } from "vitest";
import type { Device } from "../trainer/link";
import { App } from "./App";
import { createFakeLink, emptyState } from "./testing/fakeLink";

afterEach(cleanup);

/** These tests are about devices; the start screen's routes are not needed. */
const noRoutes = () => Promise.resolve([]);

const trainer: Device = {
  id: "t1",
  name: "Tacx Flux S 12345",
  kind: "ble",
  rssi: -58,
  services: ["ftms"],
  status: "connected",
  remembered: true,
};
const pedals: Device = { ...trainer, id: "p1", name: "ASSIOMA 54321", services: ["cyclingPower"] };
const strap: Device = { ...trainer, id: "h1", name: "HRM-Pro", services: ["heartRate"], status: "discovered", remembered: false };

const connected = {
  devices: [trainer, pedals, strap],
  sources: { power: "p1", cadence: "p1", heartRate: null, speed: "t1", control: "t1" },
};

/** The list row of one device. Names also appear in the source menus, so look inside the list. */
function row(name: string): HTMLElement {
  const item = within(screen.getByRole("list")).getByText(name).closest("li");
  if (!item) throw new Error(`no row for ${name}`);
  return item;
}

/** Lets promise callbacks and the re-render they cause run. */
const settle = (): Promise<void> => act(async () => {});

describe("Devices screen", () => {
  it("lists devices with their status", () => {
    render(<App start="devices" loadSummaries={noRoutes} link={createFakeLink(connected)} />);
    expect(within(row("HRM-Pro")).getByText("Not connected")).toBeTruthy();
    expect(within(row("HRM-Pro")).getByText("Heart rate")).toBeTruthy();
    expect(within(row("Tacx Flux S 12345")).getByText("Connected")).toBeTruthy();
    expect(within(row("Tacx Flux S 12345")).getByText("Trainer")).toBeTruthy();
  });

  it("says so when there are no devices yet", () => {
    render(<App start="devices" loadSummaries={noRoutes} link={createFakeLink()} />);
    expect(screen.getByText(/No devices yet/)).toBeTruthy();
  });

  it("clicking Connect calls connectDevice with the device id", () => {
    const link = createFakeLink(connected);
    render(<App start="devices" loadSummaries={noRoutes} link={link} />);
    fireEvent.click(within(row("HRM-Pro")).getByRole("button", { name: "Connect" }));
    expect(link.callsTo("connectDevice")).toEqual([["h1"]]);
  });

  it("clicking Disconnect calls disconnectDevice", () => {
    const link = createFakeLink(connected);
    render(<App start="devices" loadSummaries={noRoutes} link={link} />);
    fireEvent.click(within(row("ASSIOMA 54321")).getByRole("button", { name: "Disconnect" }));
    expect(link.callsTo("disconnectDevice")).toEqual([["p1"]]);
  });

  it("the Scan button starts a scan and is disabled while scanning", async () => {
    const link = createFakeLink();
    render(<App start="devices" loadSummaries={noRoutes} link={link} />);
    const scan = screen.getByRole("button", { name: "Scan for devices" }) as HTMLButtonElement;
    fireEvent.click(scan);
    expect(link.callsTo("scanDevices")).toHaveLength(1);
    await act(() => link.push({ scanning: true }));
    expect((screen.getByRole("button", { name: "Scanning…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("switching simulator mode calls setSimulatorMode(true)", () => {
    const link = createFakeLink();
    render(<App start="devices" loadSummaries={noRoutes} link={link} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Simulator mode" }));
    expect(link.callsTo("setSimulatorMode")).toEqual([[true]]);
  });

  it("shows which device supplies each metric and offers only capable devices", () => {
    render(<App start="devices" loadSummaries={noRoutes} link={createFakeLink(connected)} />);
    const power = screen.getByRole("combobox", { name: "Power source" }) as HTMLSelectElement;
    const options = Array.from(power.options).map((option) => option.textContent);
    expect(options).toEqual(["Automatic (ASSIOMA 54321)", "Tacx Flux S 12345", "ASSIOMA 54321"]);
    // The pedals cannot report speed, and the strap is not connected.
    const speed = screen.getByRole("combobox", { name: "Speed source" }) as HTMLSelectElement;
    expect(Array.from(speed.options).map((option) => option.textContent)).toEqual([
      "Automatic (Tacx Flux S 12345)",
      "Tacx Flux S 12345",
    ]);
  });

  it("offers only Automatic when nothing is connected", () => {
    render(<App start="devices" loadSummaries={noRoutes} link={createFakeLink({ devices: [strap] })} />);
    const heartRate = screen.getByRole("combobox", { name: "Heart rate source" }) as HTMLSelectElement;
    expect(Array.from(heartRate.options).map((option) => option.textContent)).toEqual(["Automatic (none)"]);
  });

  it("choosing a source calls setSource, and Automatic passes null", () => {
    const link = createFakeLink({ ...connected, sourceOverrides: { ...emptyState.sourceOverrides, power: "t1" } });
    render(<App start="devices" loadSummaries={noRoutes} link={link} />);
    const power = screen.getByRole("combobox", { name: "Power source" }) as HTMLSelectElement;
    expect(power.value).toBe("t1");
    fireEvent.change(power, { target: { value: "p1" } });
    fireEvent.change(power, { target: { value: "" } });
    expect(link.callsTo("setSource")).toEqual([
      ["power", "p1"],
      ["power", null],
    ]);
  });

  it("shows the message of a rejected command until the next action", async () => {
    const link = createFakeLink(connected);
    render(<App start="devices" loadSummaries={noRoutes} link={link} />);
    link.failNext("The device did not answer.");
    fireEvent.click(within(row("HRM-Pro")).getByRole("button", { name: "Connect" }));
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("The device did not answer.");
    fireEvent.click(within(row("HRM-Pro")).getByRole("button", { name: "Connect" }));
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows problems the bridge reports by itself", async () => {
    const link = createFakeLink();
    render(<App start="devices" loadSummaries={noRoutes} link={link} />);
    await act(() => link.emit({ type: "error", code: "bluetoothUnavailable", message: "Bluetooth is switched off" }));
    expect(screen.getByRole("alert").textContent).toContain("Bluetooth is switched off");
  });

  it("the Ride button opens the ride, and leaving it returns to the start screen", () => {
    const Ride = ({ onExit }: { onExit: () => void }) => (
      <button type="button" onClick={() => onExit()}>
        stub ride
      </button>
    );
    render(<App start="devices" loadSummaries={noRoutes} link={createFakeLink(connected)} Ride={Ride} />);
    fireEvent.click(screen.getByRole("button", { name: "Ride" }));
    expect(screen.queryByText("Devices")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "stub ride" }));
    expect(screen.getByRole("button", { name: "Start riding" })).toBeTruthy();
  });

  it("Back returns to the start screen", () => {
    render(<App start="devices" loadSummaries={noRoutes} link={createFakeLink(connected)} />);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Start riding" })).toBeTruthy();
  });

  it("keeps the ride on screen when the bridge goes away", async () => {
    const link = createFakeLink(connected);
    const Ride = () => <p>stub ride</p>;
    render(<App start="devices" loadSummaries={noRoutes} link={link} Ride={Ride} />);
    fireEvent.click(screen.getByRole("button", { name: "Ride" }));
    await act(() => link.setStatus("closed"));
    expect(screen.getByText("stub ride")).toBeTruthy();
    expect(screen.getByText("Bridge offline, retrying…")).toBeTruthy();
  });

  it("shows the offline banner when the link is closed", async () => {
    const link = createFakeLink(connected);
    render(<App start="devices" loadSummaries={noRoutes} link={link} />);
    await act(() => link.setStatus("closed"));
    expect(screen.getByText("Bridge offline, retrying…")).toBeTruthy();
    expect(screen.queryByText("HRM-Pro")).toBeNull();
    await act(() => link.setStatus("incompatible"));
    expect(screen.getByText("This bridge version is not supported")).toBeTruthy();
  });
});
