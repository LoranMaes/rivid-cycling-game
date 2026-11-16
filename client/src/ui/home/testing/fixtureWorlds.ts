// Worlds that do not exist, to see and to test how the start screen holds several. They are never
// offered to a rider: only tests, and the development server at /?worlds=fixture, ask for them.

import { type RouteSummary, summariseRoute } from "../../../ride/profile";
import { createRoute } from "../../../ride/route";
import { type World, type Worlds, WORLDS } from "../../../world/worlds";

interface Sketch {
  id: string;
  name: string;
  about: string;
  lengthM: number;
  closed?: boolean;
  /** Height in metres at a place along the way, 0 at the start to 1 at the end. */
  heightM: (along: number) => number;
}

/** A road drawn from a sketch: straight for an open one, a circle for a loop, a point every ten metres. */
function sketchedRoute({ id, name, about, lengthM, closed = false, heightM }: Sketch): RouteSummary {
  const spacingM = 10;
  const count = Math.round(lengthM / spacingM) + (closed ? 0 : 1);
  const radiusM = lengthM / (2 * Math.PI);
  const samples = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const along = i / (closed ? count : count - 1);
    const angle = along * 2 * Math.PI;
    samples.set(closed ? [radiusM * Math.sin(angle), heightM(along), radiusM * (1 - Math.cos(angle))] : [i * spacingM, heightM(along), 0], i * 3);
  }
  return summariseRoute(createRoute(samples, spacingM, closed), id, name, about);
}

const world = (description: Omit<World, "loadRoutes">, sketches: Sketch[]): World => ({
  ...description,
  loadRoutes: () => Promise.resolve(sketches.map(sketchedRoute)),
});

/** A smooth rise from 0 to 1. */
const ramp = (along: number): number => (1 - Math.cos(along * Math.PI)) / 2;

// The routes borrow the island's footage where an id matches a clip; the others show the still picture.
const CRODA = world(
  { id: "croda", name: "Croda", modelledOn: "the Dolomites, Italy", about: "Pale rock walls over dark forest, and passes strung between them.", whereabouts: "in the mountains", footage: "/brand/routes" },
  [
    { id: "loop", name: "Val Scura", about: "Up the valley floor beside the river, in the shade of the walls.", lengthM: 14_200, heightM: (along) => 1180 + 240 * along + 14 * Math.sin(along * 40) },
    { id: "climb", name: "Passo Alto", about: "Twenty-one hairpins to the pass, the last five above the trees.", lengthM: 11_600, heightM: (along) => 1420 + 870 * ramp(along) },
    { id: "lago", name: "Lago round", about: "Once round the lake, never far from the water.", lengthM: 6_400, closed: true, heightM: (along) => 1505 + 22 * Math.sin(along * 2 * Math.PI) ** 2 },
    { id: "cime", name: "Tre Cime road", about: "Over two passes in one go: save something for the second.", lengthM: 23_800, heightM: (along) => 1300 + 620 * Math.sin(along * Math.PI) ** 2 + 480 * Math.sin(along * 2 * Math.PI) ** 2 },
  ],
);

const SKODDE = world(
  { id: "skodde", name: "Skodde", modelledOn: "Lofoten, Norway", about: "A road along the fjords, in and out of the sea fog.", whereabouts: "by the fjord" , footage: "/brand/routes" },
  [{ id: "loop", name: "Fjord road", about: "Bridge to bridge along the water, with one short wall of a hill.", lengthM: 18_900, heightM: (along) => 6 + 95 * Math.exp(-(((along - 0.62) / 0.05) ** 2)) + 8 * Math.sin(along * 30) ** 2 }],
);

/** The real island, then two worlds that do not exist: one with several routes, one with a single route. */
export function fixtureWorlds(first: World = WORLDS[0]): Worlds {
  return [first, CRODA, SKODDE];
}
