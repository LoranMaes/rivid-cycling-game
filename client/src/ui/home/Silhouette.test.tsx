import { cleanup, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it } from "vitest";
import { MIN_PROFILE_RANGE_M, type RouteSummary, summariseRoute } from "../../ride/profile";
import { createRoute } from "../../ride/route";
import { sharedRangeM, Silhouette } from "./Silhouette";

afterEach(cleanup);

/** A straight road a kilometre long that rises evenly by `riseM`. */
function road(riseM: number): RouteSummary {
  const samples = new Float32Array(101 * 3);
  for (let i = 0; i <= 100; i++) samples.set([i * 10, 300 + (riseM * i) / 100, 0], i * 3);
  return summariseRoute(createRoute(samples, 10), `rise-${riseM}`, `Rise ${riseM}`);
}
/** The highest the line gets, as a part of the drawing's height: 0 at the foot, 1 at the top. */
function reach(): number {
  const svg = screen.getByTestId("route-profile");
  const height = Number(svg.getAttribute("viewBox")?.split(" ")[3]);
  const ys = (svg.querySelector("polyline")?.getAttribute("points") ?? "").split(" ").map((point) => Number(point.split(",")[1]));
  return (height - Math.min(...ys)) / height;
}

describe("a route drawn as its height along the way", () => {
  it("draws routes to one scale: that of the one that climbs highest", () => {
    expect(sharedRangeM([road(40), road(600), road(250)])).toBeCloseTo(600, 0);
  });

  it("does not make mountains of roads that are all nearly level", () => {
    expect(sharedRangeM([road(8), road(20)])).toBe(MIN_PROFILE_RANGE_M);
  });

  it("stands a climb up and lets a level road lie flat, against the same range", () => {
    render(<Silhouette route={road(600)} rangeM={600} lit={false} />);
    expect(reach()).toBeGreaterThan(0.9);
    cleanup();
    render(<Silhouette route={road(30)} rangeM={600} lit={false} />);
    expect(reach()).toBeLessThan(0.06);
  });

  it("never draws above its box", () => {
    render(<Silhouette route={road(600)} rangeM={600} lit />);
    expect(reach()).toBeLessThanOrEqual(1);
  });

  it("is named for those who cannot see it only when asked to be", () => {
    render(<Silhouette route={road(100)} rangeM={100} lit label="Elevation profile" />);
    expect(screen.getByRole("img", { name: "Elevation profile" })).toBeTruthy();
    cleanup();
    render(<Silhouette route={road(100)} rangeM={100} lit />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByTestId("route-profile").getAttribute("aria-hidden")).toBe("true");
  });
});
