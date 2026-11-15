import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it } from "vitest";
import { drawMap, type MapScene, type MapWorld, RideMap } from "./RideMap";
import { aheadCamera, boundsOf, wholeCamera } from "./rideMapView";

afterEach(cleanup);

/** Two roads: one running east for a kilometre, and one leaving it half way, to the north. */
const world: MapWorld = {
  island: { minX: -2000, minZ: -3000, sizeX: 6000, sizeZ: 6000 },
  imageUrl: null,
  roads: [
    { id: "coast", closed: false, points: new Float32Array([0, 0, 250, 0, 500, 0, 750, 0, 1000, 0]) },
    { id: "hill", closed: false, points: new Float32Array([500, 0, 500, -400, 500, -800]) },
  ],
  junctions: [{ x: 500, z: 0 }],
};
const position = { x: 250, z: 0, headingRad: Math.PI / 2 };

describe("RideMap", () => {
  it("opens on the road ahead, with a button for the whole route", () => {
    render(<RideMap world={world} position={position} routeId="coast" />);
    expect(screen.getByRole("img", { name: "Map of the road ahead, turned to the way you are riding" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Whole route" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("shows the whole route, north up, at a click, and the road ahead again at the next", () => {
    render(<RideMap world={world} position={position} routeId="coast" />);
    fireEvent.click(screen.getByRole("button", { name: "Whole route" }));
    expect(screen.getByRole("button", { name: "Whole route" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("img", { name: "Map of the whole route, north up" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Whole route" }));
    expect(screen.getByRole("button", { name: "Whole route" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("changes view with the M key as well", () => {
    render(<RideMap world={world} position={position} routeId="coast" />);
    fireEvent.keyDown(window, { code: "KeyM" });
    expect(screen.getByRole("button", { name: "Whole route" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(window, { code: "KeyM" });
    expect(screen.getByRole("button", { name: "Whole route" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("leaves M alone when it is part of a shortcut, held down, or when the keys belong to a menu", () => {
    const view = render(<RideMap world={world} position={position} routeId="coast" />);
    fireEvent.keyDown(window, { code: "KeyM", metaKey: true });
    fireEvent.keyDown(window, { code: "KeyM", ctrlKey: true });
    fireEvent.keyDown(window, { code: "KeyM", repeat: true });
    expect(screen.getByRole("button", { name: "Whole route" }).getAttribute("aria-pressed")).toBe("false");
    view.rerender(<RideMap world={world} position={position} routeId="coast" keysOff />);
    fireEvent.keyDown(window, { code: "KeyM" });
    expect(screen.getByRole("button", { name: "Whole route" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("leaves M to a field that is being typed in", () => {
    render(<RideMap world={world} position={position} routeId="coast" />);
    const field = document.createElement("input");
    document.body.append(field);
    fireEvent.keyDown(field, { code: "KeyM" });
    field.remove();
    expect(screen.getByRole("button", { name: "Whole route" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("can be a picture only, fixed on the whole route", () => {
    render(<RideMap world={world} position={position} routeId="coast" still />);
    expect(screen.getByRole("img", { name: "Map of the whole route, north up" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    fireEvent.keyDown(window, { code: "KeyM" });
    expect(screen.getByRole("img", { name: "Map of the whole route, north up" })).toBeTruthy();
  });
});

/** A stand-in for the canvas's drawing context that writes down everything asked of it. */
function recordingContext() {
  const calls: { name: string; args: unknown[] }[] = [];
  const sets: { name: string; value: unknown }[] = [];
  const gradient = { addColorStop: () => {} };
  const context = new Proxy(
    {},
    {
      get: (_target, name: string) =>
        (...args: unknown[]) => {
          calls.push({ name, args });
          return name === "measureText" ? { width: 40 } : gradient;
        },
      set: (_target, name: string, value: unknown) => {
        sets.push({ name, value });
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  return {
    context,
    calls,
    count: (name: string): number => calls.filter((call) => call.name === name).length,
    wasSet: (name: string, value: unknown): boolean => sets.some((set) => set.name === name && set.value === value),
    wrote: (): unknown[] => calls.filter((call) => call.name === "fillText").map((call) => call.args[0]),
  };
}

describe("drawMap", () => {
  const picture = { width: 100, height: 100 } as unknown as CanvasImageSource;
  const scene = (change: Partial<MapScene> = {}): MapScene => ({
    width: 280,
    height: 240,
    pixelRatio: 2,
    camera: aheadCamera(position),
    world,
    image: picture,
    sea: "#446a80",
    routeId: "coast",
    rider: position,
    others: [],
    ...change,
  });

  it("lays the island's picture over the island's place in the world", () => {
    const drawn = recordingContext();
    drawMap(drawn.context, scene());
    const image = drawn.calls.find((call) => call.name === "drawImage");
    expect(image?.args).toEqual([picture, -2000, -3000, 6000, 6000]);
  });

  it("draws without the picture while it is still loading", () => {
    const drawn = recordingContext();
    drawMap(drawn.context, scene({ image: null }));
    expect(drawn.count("drawImage")).toBe(0);
    expect(drawn.count("lineTo")).toBeGreaterThan(0);
  });

  it("draws every road as a line through all of its points", () => {
    const drawn = recordingContext();
    drawMap(drawn.context, scene());
    // Five points and three: six steps from point to point, each road drawn at least once.
    expect(drawn.count("lineTo")).toBeGreaterThanOrEqual(6);
    expect(drawn.count("stroke")).toBeGreaterThanOrEqual(2);
  });

  it("joins the end of a loop to its start", () => {
    const open = recordingContext();
    drawMap(open.context, scene());
    const closed = recordingContext();
    const loop: MapWorld = { ...world, roads: world.roads.map((road) => ({ ...road, closed: road.id === "coast" })) };
    drawMap(closed.context, scene({ world: loop }));
    expect(closed.count("closePath")).toBeGreaterThan(open.count("closePath"));
  });

  it("draws the other riders in their colours, with their names when close in", () => {
    const others = [
      { x: 300, z: 0, colour: "#3ac7ff", name: "Mila" },
      { x: 420, z: 0, colour: "#ff7ad9", name: "Jonas" },
    ];
    const near = recordingContext();
    drawMap(near.context, scene({ others }));
    expect(near.wasSet("fillStyle", "#3ac7ff")).toBe(true);
    expect(near.wasSet("fillStyle", "#ff7ad9")).toBe(true);
    expect(near.wrote()).toEqual(expect.arrayContaining(["Mila", "Jonas"]));

    // Seen from far off the names would only cover the roads.
    const far = recordingContext();
    drawMap(far.context, scene({ others, camera: { ...wholeCamera(boundsOf(world.roads), 280 / 240), metresTall: 6000 } }));
    expect(far.wasSet("fillStyle", "#3ac7ff")).toBe(true);
    expect(far.wrote()).not.toContain("Mila");
  });

  it("leaves out riders who are nowhere near the frame", () => {
    const drawn = recordingContext();
    drawMap(drawn.context, scene({ others: [{ x: 250, z: 5000, colour: "#3ac7ff", name: "Far away" }] }));
    expect(drawn.wasSet("fillStyle", "#3ac7ff")).toBe(false);
  });

  it("draws the ride so far when given one", () => {
    const without = recordingContext();
    drawMap(without.context, scene());
    const withTrack = recordingContext();
    drawMap(withTrack.context, scene({ track: [0, 0, 100, 0, 200, 0, 250, 0] }));
    expect(withTrack.count("lineTo")).toBe(without.count("lineTo") + 3);
  });
});
