import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it } from "vitest";
import { summariseRoute } from "../ride/profile";
import { createRoute } from "../ride/route";
import type { Device } from "../trainer/link";
import { WORLDS } from "../world/worlds";
import { App } from "./App";
import { fixtureWorlds } from "./home/testing/fixtureWorlds";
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
    const clips = (): HTMLVideoElement[] => [...screen.getByTestId("backdrop").querySelectorAll("video")];
    const showing = (): string[] => clips().filter((clip) => clip.dataset.showing === "true").map((clip) => clip.dataset.route ?? "");
    expect(clips().map((clip) => [clip.getAttribute("src"), clip.getAttribute("poster")])).toEqual([
      ["/brand/routes/loop.mp4", "/brand/routes/loop.jpg"],
      ["/brand/routes/climb.mp4", "/brand/routes/climb.jpg"],
    ]);
    expect(showing()).toEqual(["loop"]);
    fireEvent.click(screen.getByRole("radio", { name: /Volcano climb/ }));
    expect(showing()).toEqual(["climb"]);
  });

  it("keeps the footage out of the way of those who cannot see it", async () => {
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
    await settle();
    expect(screen.getByTestId("backdrop").getAttribute("aria-hidden")).toBe("true");
  });

  it("says of every route how long it is and how much it climbs, so they can be told apart before choosing", async () => {
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
    await settle();
    expect(screen.getAllByRole("radio").map((choice) => choice.textContent)).toEqual(["Coastal loop2.0 km loop, 0 m up", "Volcano climb1.0 km, 64 m up"]);
    // Each is drawn as its own height along the way; the words beside the drawing already name it.
    expect(screen.getAllByTestId("route-profile")).toHaveLength(2);
    expect(screen.queryByRole("img", { name: "Elevation profile" })).toBeNull();
  });

  it("moves between routes on the arrow keys", async () => {
    render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
    await settle();
    screen.getByRole("radio", { name: /Coastal loop/ }).focus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowRight" });
    expect(screen.getByRole("heading", { name: "Volcano climb" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: /Volcano climb/ }));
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

  describe("the world", () => {
    it("names the world and the place it is modelled on", async () => {
      render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
      await settle();
      expect(screen.getByTestId("world-name").textContent).toBe("Cinza");
      expect(screen.getByTestId("world-about").textContent).toBe("An island that is one volcano. Modelled on Fogo, Cape Verde.");
    });

    it("offers no choice of world while there is only one", async () => {
      render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
      await settle();
      expect(screen.queryByRole("radiogroup", { name: "World" })).toBeNull();
      expect(screen.getByRole("radiogroup", { name: "Route" })).toBeTruthy();
    });

    it("carries the world's name as the title until its routes are known", async () => {
      render(<App link={createFakeLink(paired)} loadSummaries={() => new Promise(() => {})} />);
      await settle();
      expect(screen.getByRole("heading", { name: "Cinza" })).toBeTruthy();
      expect(screen.getByTestId("world-about").textContent).toContain("Modelled on Fogo, Cape Verde.");
      // Said once, not twice.
      expect(screen.queryByTestId("world-name")).toBeNull();
    });

    it("offers no choice of route in a world with a single route, and still draws its profile", async () => {
      const climbOnly = (await loadSummaries()).slice(1);
      render(<App link={createFakeLink(paired)} loadSummaries={() => Promise.resolve(climbOnly)} />);
      await settle();
      expect(screen.queryByRole("radiogroup", { name: "Route" })).toBeNull();
      expect(screen.getByRole("heading", { name: "Volcano climb" })).toBeTruthy();
      expect(screen.getAllByRole("img", { name: "Elevation profile" })).toHaveLength(1);
    });
  });

  describe("with several worlds", () => {
    /** The test's own island, then the worlds that do not exist. */
    const worlds = fixtureWorlds({ ...WORLDS[0], loadRoutes: loadSummaries });
    const Ride = ({ routeId }: { routeId?: string | null }) => <p>riding {routeId}</p>;
    async function open() {
      render(<App link={createFakeLink(paired)} worlds={worlds} Ride={Ride} />);
      await settle();
    }
    const world = (name: string): HTMLElement => screen.getByRole("radio", { name });
    const routeNames = (): string[] => [...screen.getByRole("radiogroup", { name: "Route" }).querySelectorAll("b")].map((name) => name.textContent ?? "");

    it("offers each by name, the first chosen", async () => {
      await open();
      const choices = [...screen.getByRole("radiogroup", { name: "World" }).querySelectorAll('[role="radio"]')];
      expect(choices.map((choice) => [choice.textContent, choice.getAttribute("aria-checked")])).toEqual([
        ["Cinza", "true"],
        ["Croda", "false"],
        ["Skodde", "false"],
      ]);
      expect(routeNames()).toEqual(["Coastal loop", "Volcano climb"]);
    });

    it("shows the chosen world's routes, its first to begin with, and says where it is", async () => {
      await open();
      fireEvent.click(world("Croda"));
      await settle();
      expect(world("Croda").getAttribute("aria-checked")).toBe("true");
      expect(routeNames()).toEqual(["Val Scura", "Passo Alto", "Lago round", "Tre Cime road"]);
      expect(screen.getByRole("heading", { name: "Val Scura" })).toBeTruthy();
      expect(screen.getByTestId("world-about").textContent).toContain("Modelled on the Dolomites, Italy.");
      expect(screen.getByTestId("island-light").textContent).toMatch(/ in the mountains$/);
    });

    it("carries the new world's name as the title while its routes are being read", async () => {
      await open();
      fireEvent.click(world("Croda"));
      expect(screen.getByRole("heading", { name: "Croda" })).toBeTruthy();
      await settle();
      expect(screen.queryByRole("heading", { name: "Croda" })).toBeNull();
    });

    it("does not carry a route over from one world to the next", async () => {
      await open();
      fireEvent.click(screen.getByRole("radio", { name: /Volcano climb/ }));
      fireEvent.click(world("Croda"));
      await settle();
      // Croda has a route with the same id as the one just chosen; its first is shown all the same.
      expect(screen.getByRole("heading", { name: "Val Scura" })).toBeTruthy();
      fireEvent.click(world("Cinza"));
      await settle();
      expect(screen.getByRole("heading", { name: "Coastal loop" })).toBeTruthy();
    });

    it("rides the route chosen in the world chosen", async () => {
      await open();
      fireEvent.click(world("Croda"));
      await settle();
      fireEvent.click(screen.getByRole("radio", { name: /Lago round/ }));
      fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
      expect(screen.getByText("riding lago")).toBeTruthy();
    });

    it("moves between worlds on the arrow keys", async () => {
      await open();
      world("Cinza").focus();
      fireEvent.keyDown(world("Cinza"), { key: "ArrowLeft" });
      await settle();
      expect(world("Skodde").getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(world("Skodde"));
      // One route there: nothing to choose between.
      expect(screen.queryByRole("radiogroup", { name: "Route" })).toBeNull();
      expect(screen.getByRole("heading", { name: "Fjord road" })).toBeTruthy();
    });

    it("says so of one world that is not built, and still offers the others", async () => {
      const broken = fixtureWorlds({ ...WORLDS[0], loadRoutes: missing });
      render(<App link={createFakeLink(paired)} worlds={broken} />);
      await settle();
      expect(screen.getByRole("alert").textContent).toContain("pnpm world:build");
      expect((screen.getByRole("button", { name: "Start riding" }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(world("Skodde"));
      await settle();
      expect(screen.queryByRole("alert")).toBeNull();
      expect((screen.getByRole("button", { name: "Start riding" }) as HTMLButtonElement).disabled).toBe(false);
    });
  });

  describe("the next thing to do", () => {
    const focused = (): string => document.activeElement?.textContent ?? "";

    it("is to start riding, once something measures the rider's power: Enter does it", async () => {
      render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
      await settle();
      expect(focused()).toBe("Start riding");
      expect(screen.getByRole("button", { name: "Start riding" }).dataset.emphasis).toBe("main");
      expect(screen.getByRole("button", { name: "Set up devices" }).dataset.emphasis).toBe("quiet");
    });

    it("is to set up devices while there is no trainer, and riding stays possible", async () => {
      render(<App link={createFakeLink()} loadSummaries={loadSummaries} />);
      await settle();
      expect(focused()).toBe("Set up devices");
      expect(screen.getByRole("button", { name: "Set up devices" }).dataset.emphasis).toBe("main");
      const start = screen.getByRole("button", { name: "Start riding" }) as HTMLButtonElement;
      expect(start.dataset.emphasis).toBe("plain");
      expect(start.disabled).toBe(false);
    });

    it("becomes starting to ride the moment the trainer connects", async () => {
      const link = createFakeLink();
      render(<App link={link} loadSummaries={loadSummaries} />);
      await settle();
      expect(focused()).toBe("Set up devices");
      await act(async () => link.push(paired));
      expect(focused()).toBe("Start riding");
    });

    it("does not take the keyboard away from a rider who is typing a room code", async () => {
      const link = createFakeLink();
      render(<App link={link} loadSummaries={loadSummaries} />);
      await settle();
      const field = screen.getByRole("textbox", { name: "Room code" });
      field.focus();
      await act(async () => link.push(paired));
      expect(document.activeElement).toBe(field);
    });

    it("is to start riding while the bridge is not running: there are no devices to set up", async () => {
      const link = createFakeLink();
      link.setStatus("closed");
      render(<App link={link} loadSummaries={loadSummaries} />);
      await settle();
      expect(focused()).toBe("Start riding");
      expect((screen.getByRole("button", { name: "Set up devices" }) as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByTestId("ready-hint").textContent).toBe("Rivid reaches your trainer through its bridge, which is not running yet.");
    });

    it("says what riding without a trainer means", async () => {
      render(<App link={createFakeLink()} loadSummaries={loadSummaries} />);
      await settle();
      expect(screen.getByTestId("ready-hint").textContent).toBe("Without a trainer the bike stands still.");
      cleanup();
      render(<App link={createFakeLink(paired)} loadSummaries={loadSummaries} />);
      await settle();
      expect(screen.queryByTestId("ready-hint")).toBeNull();
    });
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
