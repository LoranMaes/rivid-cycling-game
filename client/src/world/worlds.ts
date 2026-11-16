// The worlds a rider can choose between, described for the start screen. Each is a real place's
// ground with roads that exist only here. A new world is one more entry in WORLDS.

import type { RouteSummary } from "../ride/profile";
import { loadRouteSummaries } from "./loadRouteSummary";

export interface World {
  id: string;
  /** What Rivid calls it. */
  name: string;
  /** The real place its ground is modelled on. */
  modelledOn: string;
  /** One line about it. */
  about: string;
  /** How a sentence places something in it: "Golden hour on the island". */
  whereabouts: string;
  /** The folder its routes' footage is kept in: a clip and a still for every route, named by the route's id. */
  footage: string;
  /** Reads the facts of its routes. Rejects when the world has not been built on this computer. */
  loadRoutes: () => Promise<RouteSummary[]>;
}

/** One world at least: the first is where a rider starts. */
export type Worlds = readonly [World, ...World[]];

/**
 * Worlds are named with one word from the language of the place, for what the place is made of.
 * Cinza is Portuguese for ash: the island is Fogo's cone of ash and cinder, standing in the sea.
 */
export const WORLDS: Worlds = [
  {
    id: "cinza",
    name: "Cinza",
    modelledOn: "Fogo, Cape Verde",
    about: "An island that is one volcano.",
    whereabouts: "on the island",
    footage: "/brand/routes",
    loadRoutes: loadRouteSummaries,
  },
];

/** The world with this id; the first when there is none, so a stale choice still lands somewhere. */
export function findWorld(worlds: Worlds, id: string | null): World {
  return worlds.find((world) => world.id === id) ?? worlds[0];
}

/** Footage of a route, recorded from the game: the clip, and the still that stands in for it. */
export function routeFootage(world: World, routeId: string): { video: string; still: string } {
  return { video: `${world.footage}/${routeId}.mp4`, still: `${world.footage}/${routeId}.jpg` };
}
