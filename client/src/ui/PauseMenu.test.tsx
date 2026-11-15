import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RideSummary } from "../ride/recorder";
import { PauseMenu, type PauseMenuProps } from "./PauseMenu";

afterEach(cleanup);

const summary: RideSummary = {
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
};
const samples = Array.from({ length: 60 }, (_, t) => ({ distanceM: t * 60, altitudeM: 30 + t }));

function props(change: Partial<PauseMenuProps> = {}): PauseMenuProps {
  return {
    summary,
    routeNames: ["Coastal loop", "Volcano climb"],
    samples,
    canSave: true,
    onResume: vi.fn(),
    onFinish: vi.fn(),
    onDiscard: vi.fn(),
    ...change,
  };
}
const button = (name: string): HTMLElement => screen.getByRole("button", { name });
const key = (code: string, more: KeyboardEventInit = {}): void => void fireEvent.keyDown(window, { code, ...more });
const focused = (): string | null => document.activeElement?.textContent ?? null;

describe("PauseMenu", () => {
  it("is a dialog over the ride, named for what it is", () => {
    render(<PauseMenu {...props()} />);
    const dialog = screen.getByRole("dialog", { name: "Paused" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("shows the ride so far, as the summary at the end would", () => {
    render(<PauseMenu {...props()} />);
    const value = (id: string): string => screen.getByTestId(id).textContent ?? "";
    expect(value("pause-time")).toBe("12:34");
    expect(value("pause-distance")).toBe("3.77 km");
    expect(value("pause-climbed")).toBe("64 m");
    expect(value("pause-speed")).toBe("18.0 km/h");
    expect(value("pause-power")).toBe("210 W");
    expect(value("pause-max-power")).toBe("412 W");
    expect(value("pause-heart-rate")).toBe("142 bpm");
    expect(value("pause-max-heart-rate")).toBe("163 bpm");
  });

  it("names the roads ridden, each once, in the order they were first ridden", () => {
    render(<PauseMenu {...props({ routeNames: ["Coastal loop", "Volcano climb", "Coastal loop"] })} />);
    expect(screen.getByTestId("pause-roads").textContent).toBe("Coastal loop and Volcano climb");
  });

  it("shows a dash for what no sensor measured", () => {
    render(<PauseMenu {...props({ summary: { ...summary, averagePowerW: null, maxPowerW: null, averageHeartRateBpm: null, maxHeartRateBpm: null } })} />);
    expect(screen.getByTestId("pause-power").textContent).toBe("– W");
    expect(screen.getByTestId("pause-heart-rate").textContent).toBe("– bpm");
  });

  it("draws the height of the ride so far once there is some of it", () => {
    render(<PauseMenu {...props()} />);
    expect(screen.getByRole("img", { name: "Height along the ride so far" })).toBeTruthy();
    cleanup();
    render(<PauseMenu {...props({ samples: samples.slice(0, 1) })} />);
    expect(screen.queryByRole("img", { name: "Height along the ride so far" })).toBeNull();
  });

  it("leaves the height out while the ride has stayed as good as level: there is nothing to see in it yet", () => {
    const level = Array.from({ length: 60 }, (_, t) => ({ distanceM: t * 60, altitudeM: 30 + (t % 5) }));
    render(<PauseMenu {...props({ samples: level })} />);
    expect(screen.queryByRole("img", { name: "Height along the ride so far" })).toBeNull();
  });

  it("offers to carry on, to save and finish, and to discard the ride", () => {
    const actions = props();
    render(<PauseMenu {...actions} />);
    expect(screen.getAllByRole("button").map((choice) => choice.textContent)).toEqual(["Carry on", "Save and finish", "Discard ride"]);
    fireEvent.click(button("Carry on"));
    expect(actions.onResume).toHaveBeenCalledTimes(1);
    fireEvent.click(button("Save and finish"));
    expect(actions.onFinish).toHaveBeenCalledTimes(1);
    expect(actions.onDiscard).not.toHaveBeenCalled();
  });

  it("carries on at Escape", () => {
    const actions = props();
    render(<PauseMenu {...actions} />);
    key("Escape");
    expect(actions.onResume).toHaveBeenCalledTimes(1);
  });

  it("does not carry on from an Escape that is only the key still held down", () => {
    const actions = props();
    render(<PauseMenu {...actions} />);
    key("Escape", { repeat: true });
    expect(actions.onResume).not.toHaveBeenCalled();
  });

  describe("discarding", () => {
    it("asks once before throwing the ride away", () => {
      const actions = props();
      render(<PauseMenu {...actions} />);
      fireEvent.click(button("Discard ride"));
      expect(actions.onDiscard).not.toHaveBeenCalled();
      expect(screen.getByText("Discard this ride? Its 12:34 and 3.77 km will not be saved.")).toBeTruthy();
      expect(screen.getAllByRole("button").map((choice) => choice.textContent)).toEqual(["Keep the ride", "Discard ride"]);
      fireEvent.click(button("Discard ride"));
      expect(actions.onDiscard).toHaveBeenCalledTimes(1);
    });

    it("puts the keyboard on keeping the ride, so a second Enter cannot throw it away", () => {
      render(<PauseMenu {...props()} />);
      fireEvent.click(button("Discard ride"));
      expect(focused()).toBe("Keep the ride");
    });

    it("goes back to the choices when the rider keeps the ride, or presses Escape", () => {
      const actions = props();
      render(<PauseMenu {...actions} />);
      fireEvent.click(button("Discard ride"));
      fireEvent.click(button("Keep the ride"));
      expect(screen.getAllByRole("button")).toHaveLength(3);
      expect(focused()).toBe("Discard ride");

      fireEvent.click(button("Discard ride"));
      key("Escape");
      expect(screen.getAllByRole("button")).toHaveLength(3);
      expect(actions.onResume).not.toHaveBeenCalled();
      expect(actions.onDiscard).not.toHaveBeenCalled();
    });
  });

  describe("a ride too short to keep", () => {
    it("offers no saving, and says why", () => {
      render(<PauseMenu {...props({ canSave: false })} />);
      expect(screen.getAllByRole("button").map((choice) => choice.textContent)).toEqual(["Carry on", "Leave ride"]);
      expect(screen.getByText("Too short to save yet.")).toBeTruthy();
    });

    it("leaves at once: there is nothing to lose, so nothing to ask", () => {
      const actions = props({ canSave: false });
      render(<PauseMenu {...actions} />);
      fireEvent.click(button("Leave ride"));
      expect(actions.onDiscard).toHaveBeenCalledTimes(1);
    });
  });

  describe("with the keyboard", () => {
    it("starts on carrying on", () => {
      render(<PauseMenu {...props()} />);
      expect(focused()).toBe("Carry on");
    });

    it("moves between the choices with the arrow keys, round and round", () => {
      render(<PauseMenu {...props()} />);
      key("ArrowRight");
      expect(focused()).toBe("Save and finish");
      key("ArrowDown");
      expect(focused()).toBe("Discard ride");
      key("ArrowRight");
      expect(focused()).toBe("Carry on");
      key("ArrowLeft");
      expect(focused()).toBe("Discard ride");
      key("ArrowUp");
      expect(focused()).toBe("Save and finish");
    });

    it("keeps Tab inside the menu", () => {
      render(<PauseMenu {...props()} />);
      key("Tab", { shiftKey: true });
      expect(focused()).toBe("Discard ride");
      key("Tab");
      expect(focused()).toBe("Carry on");
      key("Tab");
      key("Tab");
      key("Tab");
      expect(focused()).toBe("Carry on");
    });

    it("comes back into the menu if the focus has got out of it", () => {
      render(<PauseMenu {...props()} />);
      (document.activeElement as HTMLElement).blur();
      key("ArrowRight");
      expect(focused()).toBe("Carry on");
    });

    it("gives the focus back to where it was when the menu closes", () => {
      const outside = document.createElement("button");
      outside.textContent = "outside";
      document.body.append(outside);
      outside.focus();
      const view = render(<PauseMenu {...props()} />);
      expect(focused()).toBe("Carry on");
      view.unmount();
      expect(focused()).toBe("outside");
      outside.remove();
    });
  });
});
