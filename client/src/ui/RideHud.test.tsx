import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { elevationProfile } from "../ride/profile";
import { createRoute } from "../ride/route";
import type { HistoryPoint } from "../ride/stats";
import { formatDuration, gradeColour, PROFILE_WIDTH, RideHud, type RideHudProps } from "./RideHud";
import type { MapWorld } from "./RideMap";

afterEach(cleanup);

/** 1 km east, climbing 5% from 400 m. */
const route = (() => {
  const samples = new Float32Array(1001 * 3);
  for (let i = 0; i <= 1000; i++) samples.set([i, 400 + i * 0.05, 0], i * 3);
  return createRoute(samples, 1);
})();

/** The island as the map is given it: the road above, and nothing else. */
const map: MapWorld = {
  island: { minX: -500, minZ: -1000, sizeX: 2000, sizeZ: 2000 },
  imageUrl: null,
  roads: [{ id: "rim", closed: false, points: new Float32Array([0, 0, 500, 0, 1000, 0]) }],
  junctions: [],
};

const history = (count: number): HistoryPoint[] =>
  Array.from({ length: count }, (_, t) => ({ t, powerW: 180 + t, heartRateBpm: 130 + t / 10 }));

function props(change: Partial<RideHudProps> = {}): RideHudProps {
  return {
    speedKph: 14.26,
    powerW: 212,
    cadenceRpm: 88,
    heartRateBpm: 143,
    gradePct: 6.44,
    distanceM: 250,
    direction: 1,
    elevationM: 412.5,
    elapsedS: 754,
    routeLengthM: route.length,
    routeName: "Rim road",
    loop: false,
    lap: 0,
    paused: false,
    junction: null,
    onChoose: () => {},
    riderKg: 75,
    stats: { riddenM: 1250, climbedM: 62.4, averagePowerW: 205.6, history: history(60) },
    profile: elevationProfile(route, 101),
    map,
    position: { x: 250, z: 0, headingRad: Math.PI / 2 },
    routeId: "rim",
    frameMs: 11.1,
    showFrameRate: false,
    ...change,
  };
}

const text = (id: string): string => screen.getByTestId(id).textContent ?? "";

describe("formatDuration", () => {
  it("shows minutes and seconds, and hours once there are any", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(59.9)).toBe("0:59");
    expect(formatDuration(754)).toBe("12:34");
    expect(formatDuration(3723)).toBe("1:02:03");
  });
});

describe("RideHud", () => {
  it("shows the live readings with their units", () => {
    render(<RideHud {...props()} />);
    expect(text("hud-speed")).toBe("14.3km/h");
    expect(text("hud-power")).toBe("212W");
    expect(text("hud-cadence")).toBe("88rpm");
    expect(text("hud-heart-rate")).toBe("143bpm");
    expect(text("hud-grade")).toBe("6.4%");
    expect(text("hud-wkg")).toBe("2.8W/kg");
  });

  it("shows a dash for a reading that is missing", () => {
    render(<RideHud {...props({ powerW: null, heartRateBpm: null, cadenceRpm: null })} />);
    expect(text("hud-power")).toBe("–W");
    expect(text("hud-heart-rate")).toBe("–bpm");
    expect(text("hud-cadence")).toBe("–rpm");
    expect(text("hud-wkg")).toBe("–W/kg");
  });

  it("shows the totals of the ride", () => {
    render(<RideHud {...props()} />);
    expect(text("hud-time")).toBe("12:34");
    expect(text("hud-ridden")).toBe("1.25km");
    expect(text("hud-climbed")).toBe("62m");
    expect(text("hud-average-power")).toBe("206W");
    expect(text("hud-elevation")).toBe("413 m");
    expect(text("hud-route")).toBe("Rim road");
  });

  it("puts the rider on the elevation profile at their distance", () => {
    render(<RideHud {...props({ distanceM: 250 })} />);
    expect(Number(screen.getByTestId("profile-marker").getAttribute("x1"))).toBeCloseTo(PROFILE_WIDTH * 0.25, 3);
    cleanup();
    render(<RideHud {...props({ distanceM: 1000 })} />);
    expect(Number(screen.getByTestId("profile-marker").getAttribute("x1"))).toBeCloseTo(PROFILE_WIDTH, 3);
  });

  it("says how far it is to the top, or to the bottom on the way back", () => {
    render(<RideHud {...props({ direction: 1, distanceM: 250 })} />);
    expect(text("hud-remaining")).toBe("0.75 km to the top");
    cleanup();
    render(<RideHud {...props({ direction: -1, distanceM: 250 })} />);
    expect(text("hud-remaining")).toBe("0.25 km to the bottom");
  });

  it("on a loop, says how much of the lap is left and which lap it is", () => {
    render(<RideHud {...props({ loop: true, lap: 0, distanceM: 250 })} />);
    expect(text("hud-remaining")).toBe("0.75 km left of lap 1");
    cleanup();
    render(<RideHud {...props({ loop: true, lap: 2, distanceM: 900 })} />);
    expect(text("hud-remaining")).toBe("0.10 km left of lap 3");
  });

  it("colours the profile by how steep each part is", () => {
    render(<RideHud {...props()} />);
    const segments = screen.getAllByTestId("profile-segment");
    expect(segments).toHaveLength(100);
    expect(segments[40]?.getAttribute("fill")).toBe(gradeColour(5));
  });

  it("draws a nearly level route as nearly level, not as a mountain", () => {
    // A kilometre that rises only 8 m: its profile should stay in the lower part of the graph.
    const samples = new Float32Array(1001 * 3);
    for (let i = 0; i <= 1000; i++) samples.set([i, 20 + i * 0.008, 0], i * 3);
    const gentle = createRoute(samples, 1);
    render(<RideHud {...props({ profile: elevationProfile(gentle, 101) })} />);
    const svg = screen.getByRole("img", { name: /Elevation profile/ });
    const height = Number(svg.getAttribute("viewBox")?.split(" ")[3]);
    const tops = screen
      .getAllByTestId("profile-segment")
      .flatMap((segment) => (segment.getAttribute("points") ?? "").split(" ").slice(0, 2))
      .map((point) => Number(point.split(",")[1]));
    // y grows downwards: the highest point of the line is the smallest y.
    expect(Math.min(...tops)).toBeGreaterThan(height * 0.7);
  });

  it("shows the map of the road ahead, with the gradient beside it", () => {
    render(<RideHud {...props()} />);
    const where = screen.getByRole("region", { name: "Position" });
    expect(where.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Map of the road ahead, turned to the way you are riding");
    expect(where.contains(screen.getByTestId("hud-grade"))).toBe(true);
    expect(where.contains(screen.getByRole("button", { name: "Whole route" }))).toBe(true);
  });

  describe("figures that have grown long", () => {
    const tight = (id: string): boolean => screen.getByTestId(id).classList.contains("tight");

    it("sets the time closer once the ride has passed an hour, instead of pushing its neighbours aside", () => {
      render(<RideHud {...props({ elapsedS: 3599 })} />);
      expect(tight("hud-time")).toBe(false);
      cleanup();
      render(<RideHud {...props({ elapsedS: 3723 })} />);
      expect(text("hud-time")).toBe("1:02:03");
      expect(tight("hud-time")).toBe(true);
    });

    it("gives the distance one decimal from a hundred kilometres on, so it never grows a sixth figure", () => {
      render(<RideHud {...props({ stats: { riddenM: 99_994, climbedM: 0, averagePowerW: 200, history: history(2) } })} />);
      expect(text("hud-ridden")).toBe("99.99km");
      cleanup();
      render(<RideHud {...props({ stats: { riddenM: 123_456, climbedM: 0, averagePowerW: 200, history: history(2) } })} />);
      expect(text("hud-ridden")).toBe("123.5km");
      expect(tight("hud-ridden")).toBe(false);
    });

    it("sets a climb of a thousand metres, a sprint's watts per kilo and a steep descent closer too", () => {
      render(<RideHud {...props({ powerW: 940, gradePct: -12.34, stats: { riddenM: 0, climbedM: 1204, averagePowerW: 200, history: history(2) } })} />);
      expect(text("hud-climbed")).toBe("1204m");
      expect(tight("hud-climbed")).toBe(true);
      expect(text("hud-wkg")).toBe("12.5W/kg");
      expect(tight("hud-wkg")).toBe(true);
      expect(text("hud-grade")).toBe("-12.3%");
      expect(tight("hud-grade")).toBe(true);
    });

    it("leaves everyday figures at full size", () => {
      render(<RideHud {...props()} />);
      for (const id of ["hud-power", "hud-cadence", "hud-heart-rate", "hud-wkg", "hud-speed", "hud-ridden", "hud-climbed", "hud-time", "hud-grade"]) {
        expect(tight(id)).toBe(false);
      }
    });
  });

  it("says beside the map how much of the road it shows", () => {
    render(<RideHud {...props()} />);
    expect(text("hud-map-view")).toBe("Next 400 m");
    fireEvent.keyDown(window, { code: "KeyM" });
    expect(text("hud-map-view")).toBe("Whole route");
  });

  it("says what Escape does", () => {
    render(<RideHud {...props()} />);
    expect(screen.getByText(/Esc to pause\./)).toBeTruthy();
    expect(screen.queryByText(/Esc to finish/)).toBeNull();
  });

  it("adds the frame rate to that line when asked", () => {
    render(<RideHud {...props({ showFrameRate: true, frameMs: 12.5 })} />);
    expect(screen.getByText("Esc to pause. 12.5 ms a frame, 80 a second.")).toBeTruthy();
  });

  describe("while the pause menu is open over it", () => {
    it("is out of reach of the keyboard and of assistive technology", () => {
      const { container } = render(<RideHud {...props({ menuOpen: true })} />);
      expect(container.querySelector(".hud")?.hasAttribute("inert")).toBe(true);
      cleanup();
      const riding = render(<RideHud {...props()} />);
      expect(riding.container.querySelector(".hud")?.hasAttribute("inert")).toBe(false);
    });

    it("leaves the arrow keys to the menu: they do not answer the junction's question", () => {
      const onChoose = vi.fn();
      const junction = { name: "Volcano climb", detail: "8.5 km, 568 m up", distanceM: 148.6, taking: false };
      render(<RideHud {...props({ junction, onChoose, menuOpen: true })} />);
      fireEvent.keyDown(window, { code: "ArrowRight" });
      expect(onChoose).not.toHaveBeenCalled();
      // The question itself stays where it was, to be answered once the ride carries on.
      expect(screen.getByRole("radiogroup", { hidden: true })).toBeTruthy();
    });

    it("leaves the M key alone", () => {
      render(<RideHud {...props({ menuOpen: true })} />);
      fireEvent.keyDown(window, { code: "KeyM" });
      expect(screen.getByRole("button", { name: "Whole route", hidden: true }).getAttribute("aria-pressed")).toBe("false");
    });

    it("does not also say that the ride is paused until the pedals turn", () => {
      render(<RideHud {...props({ paused: true, menuOpen: true })} />);
      expect(screen.queryByRole("status", { hidden: true })).toBeNull();
    });
  });

  it("draws power and heart rate once there is history, and nothing before", () => {
    render(<RideHud {...props()} />);
    expect(screen.getByTestId("power-line").getAttribute("d")?.split("L").length).toBe(60);
    expect(screen.getByTestId("heart-rate-line").getAttribute("d")?.split("L").length).toBe(60);
    cleanup();
    render(<RideHud {...props({ stats: { riddenM: 0, climbedM: 0, averagePowerW: null, history: history(1) } })} />);
    expect(screen.queryByTestId("power-line")).toBeNull();
    expect(text("hud-average-power")).toBe("–W");
  });

  it("breaks the line where readings are missing instead of drawing through the gap", () => {
    const gappy = history(20).map((point, i) => (i >= 8 && i < 12 ? { ...point, powerW: null } : point));
    render(<RideHud {...props({ stats: { riddenM: 0, climbedM: 0, averagePowerW: 100, history: gappy } })} />);
    const d = screen.getByTestId("power-line").getAttribute("d") ?? "";
    expect(d.split("M").length - 1).toBe(2);
  });
});

describe("gradeColour", () => {
  it("gives descents, flats and each step of steepness their own colour", () => {
    const colours = [-4, 0, 3, 5, 7, 10].map(gradeColour);
    expect(new Set(colours).size).toBe(colours.length);
  });

  it("holds the last colour beyond the scale", () => {
    expect(gradeColour(25)).toBe(gradeColour(10));
    expect(gradeColour(-20)).toBe(gradeColour(-4));
  });

  describe("when the rider has stopped", () => {
    it("says the ride is paused and how to carry on", () => {
      render(<RideHud {...props({ paused: true })} />);
      expect(screen.getByRole("status").textContent).toBe("Paused. Pedal to carry on.");
    });

    it("says so even with the junction's question on the screen", () => {
      const junction = { name: "Volcano climb", detail: "8.5 km, 568 m up", distanceM: 148.6, taking: false };
      render(<RideHud {...props({ paused: true, junction })} />);
      expect(screen.getByRole("status").textContent).toBe("Paused. Pedal to carry on.");
      expect(screen.getByRole("radiogroup", { name: "Junction in 150 m" })).toBeTruthy();
    });

    it("says nothing of the kind while riding", () => {
      render(<RideHud {...props()} />);
      expect(screen.queryByRole("status")).toBeNull();
    });
  });

  describe("coming up to a junction", () => {
    const junction = { name: "Volcano climb", detail: "8.5 km, 568 m up", distanceM: 148.6, taking: false };

    it("asks which way, with the distance to the turning and staying as the answer so far", () => {
      render(<RideHud {...props({ junction, routeName: "Coastal loop" })} />);
      const question = screen.getByRole("radiogroup", { name: "Junction in 150 m" });
      expect(question).toBeTruthy();
      const [stay, turn] = screen.getAllByRole("radio");
      expect(stay?.textContent).toContain("Stay on Coastal loop");
      expect(turn?.textContent).toContain("Volcano climb");
      expect(turn?.textContent).toContain("8.5 km, 568 m up");
      expect(stay?.getAttribute("aria-checked")).toBe("true");
      expect(turn?.getAttribute("aria-checked")).toBe("false");
    });

    it("shows the turning as chosen once it is", () => {
      render(<RideHud {...props({ junction: { ...junction, taking: true } })} />);
      const [stay, turn] = screen.getAllByRole("radio");
      expect(stay?.getAttribute("aria-checked")).toBe("false");
      expect(turn?.getAttribute("aria-checked")).toBe("true");
    });

    it("takes the answer from a click", () => {
      const onChoose = vi.fn();
      render(<RideHud {...props({ junction, onChoose })} />);
      fireEvent.click(screen.getAllByRole("radio")[1] as HTMLElement);
      expect(onChoose).toHaveBeenLastCalledWith(true);
      fireEvent.click(screen.getAllByRole("radio")[0] as HTMLElement);
      expect(onChoose).toHaveBeenLastCalledWith(false);
    });

    it("takes the answer from the arrow keys: right to turn off, left to stay", () => {
      const onChoose = vi.fn();
      render(<RideHud {...props({ junction, onChoose })} />);
      fireEvent.keyDown(window, { code: "ArrowRight" });
      expect(onChoose).toHaveBeenLastCalledWith(true);
      fireEvent.keyDown(window, { code: "ArrowLeft" });
      expect(onChoose).toHaveBeenLastCalledWith(false);
    });

    it("fades out once the junction is passed rather than vanishing, and no longer takes an answer", () => {
      vi.useFakeTimers();
      try {
        const onChoose = vi.fn();
        const view = render(<RideHud {...props({ junction: { ...junction, taking: true }, onChoose, routeName: "Coastal loop" })} />);
        // Past the junction the rider is on the other road, and the display says so.
        view.rerender(<RideHud {...props({ junction: null, onChoose, routeName: "Volcano climb" })} />);
        expect(text("hud-route")).toBe("Volcano climb");
        const leaving = screen.getByRole("radiogroup", { hidden: true });
        expect(leaving.classList.contains("leaving")).toBe(true);
        // Still showing what was chosen, on its way out, and still the question as it was asked:
        // staying meant staying on the road the rider was on then, not the one they are on now.
        expect(leaving.querySelectorAll('[aria-checked="true"]')[0]?.textContent).toContain("Volcano climb");
        expect(leaving.querySelectorAll('[role="radio"]')[0]?.textContent).toContain("Stay on Coastal loop");
        fireEvent.keyDown(window, { code: "ArrowLeft" });
        expect(onChoose).not.toHaveBeenCalled();
        act(() => void vi.advanceTimersByTime(600));
        expect(screen.queryByRole("radiogroup", { hidden: true })).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("leaves the arrow keys to another control that has the focus, such as a slider", () => {
      const onChoose = vi.fn();
      render(<RideHud {...props({ junction, onChoose })} />);
      for (const tag of ["input", "select", "textarea", "button"]) {
        const control = document.createElement(tag);
        document.body.append(control);
        fireEvent.keyDown(control, { code: "ArrowRight" });
        fireEvent.keyDown(control, { code: "ArrowLeft" });
        control.remove();
      }
      expect(onChoose).not.toHaveBeenCalled();
    });

    it("still takes the arrow keys while one of the question's own buttons has the focus", () => {
      const onChoose = vi.fn();
      render(<RideHud {...props({ junction, onChoose })} />);
      fireEvent.keyDown(screen.getAllByRole("radio")[0] as HTMLElement, { code: "ArrowRight" });
      expect(onChoose).toHaveBeenLastCalledWith(true);
    });

    it("leaves the arrow keys alone away from junctions", () => {
      const onChoose = vi.fn();
      render(<RideHud {...props({ onChoose })} />);
      fireEvent.keyDown(window, { code: "ArrowRight" });
      expect(onChoose).not.toHaveBeenCalled();
      expect(screen.queryByRole("radiogroup")).toBeNull();
    });
  });
});
