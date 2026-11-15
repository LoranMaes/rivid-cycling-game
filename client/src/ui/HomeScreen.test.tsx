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
  Promise.resolve([
    summariseRoute(loop, "loop", "Coastal loop", "Out along the lava coast and back."),
    summariseRoute(climb, "climb", "Volcano climb", "From the coast road to the crater rim."),
  ]);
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
    expect(screen.getByRole("img", { name: "Rivid" })).toBeTruthy();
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

  it("says a line about the route chosen", async () => {
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
    await settle();
    expect(screen.getByTestId("route-about").textContent).toBe("Out along the lava coast and back.");
    fireEvent.click(screen.getByRole("radio", { name: /Volcano climb/ }));
    expect(screen.getByTestId("route-about").textContent).toBe("From the coast road to the crater rim.");
  });

  it("says what the light is on the island right now", async () => {
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
    await settle();
    expect(screen.getByTestId("island-light").textContent).toMatch(
      /^(Night|Moonlit night|Dawn|First light|Early light|Morning sun|Midday sun|Afternoon sun|Golden hour|Last light|Dusk) on the island$/,
    );
  });

  it("plays footage of the chosen route behind the page, and only of that one", async () => {
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
    await settle();
    const showing = (): string[] =>
      [...document.querySelectorAll<HTMLElement>(".home-backdrop video")].filter((video) => video.classList.contains("on")).map((video) => video.dataset.route ?? "");
    expect(showing()).toEqual(["loop"]);
    fireEvent.click(screen.getByRole("radio", { name: /Volcano climb/ }));
    expect(showing()).toEqual(["climb"]);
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

  it("does not ask for a separate power meter when the trainer measures power itself", async () => {
    const trainerOnly = {
      devices: [device("t1", "Tacx Flux S", "ftms")],
      sources: { ...emptyState.sources, power: "t1", cadence: "t1", control: "t1", speed: "t1" },
    };
    render(<App link={createFakeLink(trainerOnly)} loadSummaries={loadSummaries} />);
    await settle();
    expect(screen.getByTestId("ready-trainer").textContent).toBe("TrainerTacx Flux S");
    expect(screen.queryByTestId("ready-power")).toBeNull();
    expect(screen.getByTestId("ready-heart-rate").textContent).toBe("Heart rateNot connected");
  });

  it("does not list a power meter as missing when nothing is connected yet", async () => {
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} />);
    await settle();
    expect(screen.getByTestId("ready-trainer").textContent).toBe("TrainerNot connected");
    expect(screen.queryByTestId("ready-power")).toBeNull();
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

  describe("a ride that starts before the routes' facts have arrived", () => {
    /** A stand-in ride that notes every route it is told to ride. */
    function recordingRide() {
      const seen: (string | null | undefined)[] = [];
      const Ride = ({ routeId }: { routeId?: string | null }) => {
        if (seen[seen.length - 1] !== routeId) seen.push(routeId);
        return <p>riding</p>;
      };
      return { seen, Ride };
    }
    /** Facts that arrive only when asked to. */
    function slowSummaries() {
      let arrive: () => void = () => {};
      const waiting = new Promise<void>((done) => {
        arrive = done;
      });
      return {
        load: () => waiting.then(loadSummaries),
        /** Lets the facts through and waits for the app to have taken them in. */
        arrive: () =>
          act(async () => {
            arrive();
            await new Promise((done) => setTimeout(done, 0));
          }),
      };
    }

    it("keeps riding the same route when they arrive, opened straight into a ride", async () => {
      const { seen, Ride } = recordingRide();
      const summaries = slowSummaries();
      render(<App link={createFakeLink(paired)} start="ride" loadSummaries={summaries.load} Ride={Ride} />);
      await settle();
      await summaries.arrive();
      await settle();
      // One route from start to finish: a change would throw the ride away and load the world again.
      expect(seen).toHaveLength(1);
    });

    it("keeps an unknown route's name rather than swapping it mid-ride", async () => {
      const { seen, Ride } = recordingRide();
      const summaries = slowSummaries();
      render(<App link={createFakeLink(paired)} start="ride" routeId="nowhere" loadSummaries={summaries.load} Ride={Ride} />);
      await settle();
      await summaries.arrive();
      await settle();
      expect(seen).toEqual(["nowhere"]);
    });

    it("keeps riding the same route when Start riding was pressed early", async () => {
      const { seen, Ride } = recordingRide();
      const summaries = slowSummaries();
      render(<App link={createFakeLink(paired)} loadSummaries={summaries.load} Ride={Ride} />);
      await settle();
      fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
      await summaries.arrive();
      await settle();
      expect(seen).toHaveLength(1);
    });
  });
});
