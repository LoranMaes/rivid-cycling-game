import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { elevationProfile, routeOutline } from "../ride/profile";
import { createRoute } from "../ride/route";
import type { HistoryPoint } from "../ride/stats";
import { formatDuration, gradeColour, PROFILE_WIDTH, RideHud, type RideHudProps } from "./RideHud";

afterEach(cleanup);

/** 1 km east, climbing 5% from 400 m. */
const route = (() => {
  const samples = new Float32Array(1001 * 3);
  for (let i = 0; i <= 1000; i++) samples.set([i, 400 + i * 0.05, 0], i * 3);
  return createRoute(samples, 1);
})();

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
    outline: routeOutline(route, 101),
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
    render(<RideHud {...props({ profile: elevationProfile(gentle, 101), outline: routeOutline(gentle, 101) })} />);
    const svg = screen.getByRole("img", { name: /Elevation profile/ });
    const height = Number(svg.getAttribute("viewBox")?.split(" ")[3]);
    const tops = screen
      .getAllByTestId("profile-segment")
      .flatMap((segment) => (segment.getAttribute("points") ?? "").split(" ").slice(0, 2))
      .map((point) => Number(point.split(",")[1]));
    // y grows downwards: the highest point of the line is the smallest y.
    expect(Math.min(...tops)).toBeGreaterThan(height * 0.7);
  });

  it("puts the rider on the map", () => {
    render(<RideHud {...props({ distanceM: 500 })} />);
    const dot = screen.getByTestId("map-rider");
    // The route runs east across the middle of the map; half way along is the centre.
    expect(Number(dot.getAttribute("cx")) / Number(dot.getAttribute("data-size"))).toBeCloseTo(0.5, 2);
    expect(Number(dot.getAttribute("cy")) / Number(dot.getAttribute("data-size"))).toBeCloseTo(0.5, 2);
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
        const view = render(<RideHud {...props({ junction: { ...junction, taking: true }, onChoose })} />);
        view.rerender(<RideHud {...props({ junction: null, onChoose })} />);
        const leaving = screen.getByRole("radiogroup", { hidden: true });
        expect(leaving.classList.contains("leaving")).toBe(true);
        // Still showing what was chosen, on its way out.
        expect(leaving.querySelectorAll('[aria-checked="true"]')[0]?.textContent).toContain("Volcano climb");
        fireEvent.keyDown(window, { code: "ArrowLeft" });
        expect(onChoose).not.toHaveBeenCalled();
        act(() => void vi.advanceTimersByTime(600));
        expect(screen.queryByRole("radiogroup", { hidden: true })).toBeNull();
      } finally {
        vi.useRealTimers();
      }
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
