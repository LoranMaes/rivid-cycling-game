import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { createFakeLink, type FakeLink } from "./testing/fakeLink";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function openOverlay(link: FakeLink): void {
  render(<App start="devices" link={link} />);
  fireEvent.keyDown(window, { code: "Backquote" });
}

const slider = (name: string): HTMLInputElement => screen.getByRole("slider", { name }) as HTMLInputElement;

describe("Developer overlay", () => {
  it("is hidden until the backquote key is pressed, and hides again", () => {
    render(<App start="devices" link={createFakeLink()} />);
    expect(screen.queryByText("Developer overlay")).toBeNull();
    fireEvent.keyDown(window, { code: "Backquote" });
    expect(screen.getByText("Developer overlay")).toBeTruthy();
    fireEvent.keyDown(window, { code: "Backquote" });
    expect(screen.queryByText("Developer overlay")).toBeNull();
  });

  it("moving the gradient slider calls setSimulation with that gradePct", () => {
    const link = createFakeLink();
    openOverlay(link);
    fireEvent.input(slider("Gradient"), { target: { value: "4.5" } });
    expect(link.callsTo("setSimulation")).toEqual([[{ gradePct: 4.5, windMps: 0, crr: 0.004, cda: 0.32 }]]);
  });

  it("dragging the gradient slider sends the first and the last value only", () => {
    const link = createFakeLink();
    openOverlay(link);
    for (const value of ["1", "2", "3", "4", "5"]) {
      fireEvent.input(slider("Gradient"), { target: { value } });
      vi.advanceTimersByTime(20);
    }
    vi.advanceTimersByTime(300);
    const grades = link.callsTo("setSimulation").map(([params]) => (params as { gradePct: number }).gradePct);
    expect(grades).toEqual([1, 5]);
  });

  it("moving the ERG slider calls setErgTarget", () => {
    const link = createFakeLink();
    openOverlay(link);
    fireEvent.input(slider("ERG target"), { target: { value: "185" } });
    expect(link.callsTo("setErgTarget")).toEqual([[185]]);
  });

  it("shows the simulator power slider only in simulator mode", async () => {
    const link = createFakeLink();
    openOverlay(link);
    expect(screen.queryByRole("slider", { name: "Simulator power" })).toBeNull();
    await act(() => link.push({ simulatorMode: true }));
    fireEvent.input(slider("Simulator power"), { target: { value: "240" } });
    expect(link.callsTo("setSimulatorInput")).toEqual([[{ powerW: 240 }]]);
  });

  it("shows raw telemetry and what the trainer can do", async () => {
    const link = createFakeLink({
      capabilities: { erg: true, simulation: true, powerMinW: 0, powerMaxW: 1500 },
      control: { deviceId: "t1", granted: true, mode: "erg", ergWatts: 200, simulation: null },
    });
    openOverlay(link);
    await act(() => link.pushTelemetry({ powerW: 212, cadenceRpm: 88, heartRateBpm: 143, speedKph: 31.2 }));
    expect(screen.getByTestId("raw-power").textContent).toBe("212 W");
    expect(screen.getByTestId("raw-heart-rate").textContent).toBe("143 bpm");
    expect(screen.getByTestId("capabilities").textContent).toBe("ERG yes · Simulation yes · 0 to 1500 W");
    expect(screen.getByTestId("control").textContent).toBe("ERG 200 W (control granted)");
  });

  it("shows dashes while there is no data", () => {
    openOverlay(createFakeLink());
    expect(screen.getByTestId("raw-power").textContent).toBe("– W");
    expect(screen.getByTestId("capabilities").textContent).toBe("No trainer connected");
  });

  it("shows a steady-state speed near 33.9 km/h for 200 W, 0% and 83 kg", async () => {
    const link = createFakeLink();
    openOverlay(link);
    await act(() => link.pushTelemetry({ powerW: 200 }));
    const speed = Number.parseFloat(screen.getByTestId("steady-speed").textContent ?? "");
    expect(speed).toBeGreaterThan(33.7);
    expect(speed).toBeLessThan(34.2);
  });

  it("the steady-state speed follows the weight inputs and the gradient slider", async () => {
    const link = createFakeLink();
    openOverlay(link);
    await act(() => link.pushTelemetry({ powerW: 250 }));
    fireEvent.input(slider("Gradient"), { target: { value: "7" } });
    const lighter = Number.parseFloat(screen.getByTestId("steady-speed").textContent ?? "");
    expect(lighter).toBeGreaterThan(13.7);
    expect(lighter).toBeLessThan(14.1);
    fireEvent.input(screen.getByRole("spinbutton", { name: "Rider weight (kg)" }), { target: { value: "95" } });
    expect(Number.parseFloat(screen.getByTestId("steady-speed").textContent ?? "")).toBeLessThan(lighter);
  });

  it("the live speed integrates towards the steady-state speed", async () => {
    const link = createFakeLink();
    openOverlay(link);
    await act(() => link.pushTelemetry({ powerW: 200 }));
    await act(() => {
      vi.advanceTimersByTime(120_000);
    });
    const live = Number.parseFloat(screen.getByTestId("live-speed").textContent ?? "");
    expect(live).toBeGreaterThan(33.0);
    expect(live).toBeLessThan(34.2);
  });
});
