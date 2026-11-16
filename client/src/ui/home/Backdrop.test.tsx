import { cleanup, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { summariseRoute } from "../../ride/profile";
import { createRoute } from "../../ride/route";
import { WORLDS } from "../../world/worlds";
import { Backdrop } from "./Backdrop";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const road = createRoute(new Float32Array([0, 0, 0, 100, 0, 0, 200, 0, 0]), 100);
const routes = [summariseRoute(road, "loop", "Coastal loop"), summariseRoute(road, "climb", "Volcano climb")];
const prefersReducedMotion = (reduce: boolean): void => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduce && query.includes("prefers-reduced-motion") }));
};
const played = () => vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);

describe("the footage behind the start screen", () => {
  it("plays the chosen route's clip and no other", () => {
    prefersReducedMotion(false);
    const play = played();
    render(<Backdrop world={WORLDS[0]} routes={routes} chosen="climb" />);
    expect(play.mock.contexts.map((video) => (video as HTMLVideoElement).dataset.route)).toEqual(["climb"]);
  });

  it("shows a still and plays nothing for a rider who has asked for less motion", () => {
    prefersReducedMotion(true);
    const play = played();
    render(<Backdrop world={WORLDS[0]} routes={routes} chosen="climb" />);
    expect(play).not.toHaveBeenCalled();
    expect(screen.getByTestId("backdrop").querySelector('[data-showing="true"]')?.getAttribute("poster")).toBe("/brand/routes/climb.jpg");
  });

  it("loads the whole clip only for the route that shows", () => {
    prefersReducedMotion(false);
    played();
    render(<Backdrop world={WORLDS[0]} routes={routes} chosen="loop" />);
    expect([...screen.getByTestId("backdrop").querySelectorAll("video")].map((video) => video.getAttribute("preload"))).toEqual(["auto", "metadata"]);
  });

  it("has no clips while there are no routes", () => {
    render(<Backdrop world={WORLDS[0]} routes={[]} chosen={null} />);
    expect(screen.getByTestId("backdrop").querySelectorAll("video")).toHaveLength(0);
  });
});
