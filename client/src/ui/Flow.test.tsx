import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PROFILE, type Profile, type ProfileStore } from "../profile/profile";
import { DEFAULT_SETTINGS, type Settings, type SettingsStore } from "../settings/settings";
import { summariseRoute } from "../ride/profile";
import type { RideSample } from "../ride/recorder";
import { createRoute } from "../ride/route";
import { App } from "./App";
import type { RideResult, RideViewProps } from "./RideView";
import { createFakeLink } from "./testing/fakeLink";

afterEach(cleanup);

const route = (() => {
  const samples = new Float32Array(1001 * 3);
  for (let i = 0; i <= 1000; i++) samples.set([i, 400 + i * 0.06, 0], i * 3);
  return createRoute(samples, 1);
})();
const loadSummaries = () => Promise.resolve([summariseRoute(route, "climb", "Volcano climb")]);
const settle = (): Promise<void> => act(async () => {});

function memoryStore(initial: Profile = DEFAULT_PROFILE): ProfileStore & { saved: Profile[] } {
  let current = initial;
  const saved: Profile[] = [];
  return { saved, load: () => current, save: (profile) => void (saved.push(profile), (current = profile)) };
}

const samples: RideSample[] = Array.from({ length: 601 }, (_, t) => ({
  t,
  powerW: 210,
  cadenceRpm: 88,
  heartRateBpm: 142,
  speedMps: 5,
  distanceM: t * 5,
  altitudeM: 456 + t * 0.1,
}));
const result: RideResult = {
  track: [0, 0, 400, -300, 900, -800],
  routeNames: ["Volcano climb"],
  island: { minX: -2000, minZ: -11000, sizeX: 14000, sizeZ: 14700 },
  samples,
  summary: {
    startedAt: new Date("2026-11-15T16:00:00"),
    elapsedS: 754,
    distanceM: 3770,
    climbedM: 64.4,
    averagePowerW: 209.6,
    maxPowerW: 412,
    averageHeartRateBpm: 141.7,
    maxHeartRateBpm: 163,
    averageCadenceRpm: 88,
    averageSpeedMps: 5,
  },
};

/** A stand-in ride with two ways out: a finished ride, and one abandoned at once. */
const Ride = ({ onExit, profile }: RideViewProps) => (
  <div>
    <p data-testid="ride-mass">{profile.riderKg + profile.bikeKg}</p>
    <button type="button" onClick={() => onExit(result)}>
      finish
    </button>
    <button type="button" onClick={() => onExit()}>
      abandon
    </button>
  </div>
);

describe("profile", () => {
  it("shows the rider on the start screen and lets them change their numbers", async () => {
    const store = memoryStore({ ...DEFAULT_PROFILE, name: "Loran", riderKg: 72 });
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={store} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Loran, 72 kg" }));
    expect(screen.getByRole("heading", { name: "Your profile" })).toBeTruthy();

    fireEvent.input(screen.getByRole("spinbutton", { name: "Your weight (kg)" }), { target: { value: "68.5" } });
    fireEvent.input(screen.getByRole("spinbutton", { name: "FTP (W)" }), { target: { value: "290" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(store.saved).toEqual([{ ...DEFAULT_PROFILE, name: "Loran", riderKg: 68.5, ftpW: 290 }]);
    expect(screen.getByRole("button", { name: "Loran, 68.5 kg" })).toBeTruthy();
  });

  it("invites a rider without a profile to set one up", async () => {
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={memoryStore()} />);
    await settle();
    expect(screen.getByRole("button", { name: "Set up your profile" })).toBeTruthy();
  });

  it("keeps out-of-range entries within limits and Back discards changes", async () => {
    const store = memoryStore();
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={store} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Set up your profile" }));
    fireEvent.input(screen.getByRole("spinbutton", { name: "Your weight (kg)" }), { target: { value: "900" } });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(store.saved).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Set up your profile" }));
    fireEvent.input(screen.getByRole("spinbutton", { name: "Your weight (kg)" }), { target: { value: "900" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(store.saved[0]?.riderKg).toBe(200);
  });

  it("rides with the profile's weights", async () => {
    const store = memoryStore({ ...DEFAULT_PROFILE, riderKg: 70, bikeKg: 7.5 });
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={store} Ride={Ride} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    expect(screen.getByTestId("ride-mass").textContent).toBe("77.5");
  });
});

describe("end of a ride", () => {
  async function finishRide(saveFile = vi.fn()) {
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={memoryStore()} Ride={Ride} saveFile={saveFile} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    fireEvent.click(screen.getByRole("button", { name: "finish" }));
    return saveFile;
  }

  it("shows the ride's totals", async () => {
    await finishRide();
    expect(screen.getByRole("heading", { name: "Ride complete" })).toBeTruthy();
    const value = (id: string): string => screen.getByTestId(id).textContent ?? "";
    expect(value("summary-time")).toBe("12:34");
    expect(value("summary-distance")).toBe("3.77 km");
    expect(value("summary-climbed")).toBe("64 m");
    expect(value("summary-power")).toBe("210 W");
    expect(value("summary-max-power")).toBe("412 W");
    expect(value("summary-heart-rate")).toBe("142 bpm");
    expect(value("summary-speed")).toBe("18.0 km/h");
  });

  it("saves a .FIT file named after the ride", async () => {
    const saveFile = await finishRide();
    fireEvent.click(screen.getByRole("button", { name: "Save .FIT file" }));
    expect(saveFile).toHaveBeenCalledTimes(1);
    const [name, bytes] = saveFile.mock.calls[0] as [string, Uint8Array];
    expect(name).toBe("rivid-2026-11-15-1600.fit");
    expect(new TextDecoder().decode(bytes.slice(8, 12))).toBe(".FIT");
    expect(screen.getByText(/Saved rivid-2026-11-15-1600.fit/)).toBeTruthy();
  });

  it("Done returns to the start screen", async () => {
    await finishRide();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: "Start riding" })).toBeTruthy();
  });

  it("offers a title and a description for sharing the ride, each with a button to copy it", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (text: string) => (copied.push(text), Promise.resolve()) } });
    await finishRide();
    expect(screen.getByTestId("share-title").textContent).toBe("Volcano climb on Rivid");
    expect(screen.getByTestId("share-description").textContent).toBe(
      "3.8 km and 64 m of climbing in 13 min, at 210 W on average. Ridden indoors on Rivid, on roads that exist nowhere else.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy the title" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy the description" }));
    expect(copied).toEqual([
      "Volcano climb on Rivid",
      "3.8 km and 64 m of climbing in 13 min, at 210 W on average. Ridden indoors on Rivid, on roads that exist nowhere else.",
    ]);
  });

  it("skips the summary for a ride abandoned at once", async () => {
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={memoryStore()} Ride={Ride} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    fireEvent.click(screen.getByRole("button", { name: "abandon" }));
    expect(screen.getByRole("button", { name: "Start riding" })).toBeTruthy();
  });

  it("shows a dash for what no sensor measured", async () => {
    const bare: RideResult = { ...result, samples: [], summary: { ...result.summary, averagePowerW: null, maxPowerW: null, averageHeartRateBpm: null, maxHeartRateBpm: null } };
    const NoSensors = ({ onExit }: RideViewProps) => (
      <button type="button" onClick={() => onExit(bare)}>
        finish
      </button>
    );
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={memoryStore()} Ride={NoSensors} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    fireEvent.click(screen.getByRole("button", { name: "finish" }));
    expect(screen.getByTestId("summary-power").textContent).toBe("– W");
    expect(screen.getByTestId("summary-heart-rate").textContent).toBe("– bpm");
  });
});

describe("settings", () => {
  function settingsMemory(initial: Settings = DEFAULT_SETTINGS): SettingsStore & { saved: Settings[] } {
    let current = initial;
    const saved: Settings[] = [];
    return { saved, load: () => current, save: (settings) => void (saved.push(settings), (current = settings)) };
  }
  /** A stand-in ride that shows the settings it was given. */
  const SettingsRide = ({ settings }: RideViewProps) => (
    <p data-testid="ride-settings">
      {settings.quality} {settings.timeOfDay} {String(settings.showFrameRate)}
    </p>
  );

  it("lets the rider choose picture quality, time of day and the frame-rate readout, and rides with them", async () => {
    const store = settingsMemory();
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={memoryStore()} settingsStore={store} Ride={SettingsRide} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("heading", { name: "Display" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Balanced/ }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("radio", { name: /Fastest/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Sunset" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Show the frame rate while riding" }));
    expect(store.saved.at(-1)).toEqual({ ...DEFAULT_SETTINGS, quality: "fast", timeOfDay: "sunset", showFrameRate: true });
    expect(screen.getByRole("radio", { name: /Fastest/ }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    expect(screen.getByTestId("ride-settings").textContent).toBe("fast sunset true");
  });

  it("starts from what was saved before", async () => {
    const store = settingsMemory({ ...DEFAULT_SETTINGS, quality: "sharp", timeOfDay: "morning", showFrameRate: false });
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={memoryStore()} settingsStore={store} Ride={SettingsRide} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    expect(screen.getByTestId("ride-settings").textContent).toBe("sharp morning false");
  });

  it("lets the rider choose what of the bike is in view, and how loud the sound and the music are", async () => {
    const store = settingsMemory();
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={memoryStore()} settingsStore={store} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("radio", { name: /Handlebars and hands/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: /Handlebars only/ }));
    expect(store.saved.at(-1)?.cockpit).toBe("bike");

    const music = screen.getByRole("slider", { name: "Music" }) as HTMLInputElement;
    expect(Number(music.value)).toBeCloseTo(DEFAULT_SETTINGS.volumes.music * 100, 0);
    fireEvent.input(music, { target: { value: "20" } });
    fireEvent.input(screen.getByRole("slider", { name: "Everything" }), { target: { value: "0" } });
    expect(store.saved.at(-1)?.volumes).toEqual({ master: 0, music: 0.2, effects: DEFAULT_SETTINGS.volumes.effects });
  });

  it("lets the rider keep the island's own weather or choose one, and ride at night", async () => {
    const store = settingsMemory();
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={memoryStore()} settingsStore={store} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("radio", { name: "As it is there now" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Rain" }));
    fireEvent.click(screen.getByRole("radio", { name: "Night" }));
    expect(store.saved.at(-1)).toMatchObject({ weather: "rain", timeOfDay: "night" });
    // Where the weather comes from is said, as its licence asks.
    expect(screen.getByText(/Weather data by Open-Meteo\.com/)).toBeTruthy();
  });

  it("keeps devices, the rider and the display one step apart", async () => {
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} profileStore={memoryStore()} settingsStore={settingsMemory()} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const tabs = screen.getByRole("navigation", { name: "Settings" });
    expect([...tabs.querySelectorAll("button")].map((tab) => tab.textContent)).toEqual(["Devices", "Rider", "Display"]);
    fireEvent.click(screen.getByRole("button", { name: "Rider" }));
    expect(screen.getByRole("heading", { name: "Your profile" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Devices" }));
    expect(screen.getByRole("heading", { name: "Devices" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Display" }));
    expect(screen.getByRole("heading", { name: "Display" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Start riding" })).toBeTruthy();
  });
});
