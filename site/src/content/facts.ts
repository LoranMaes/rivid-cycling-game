// Hard numbers about the island and its roads. Route numbers come from the game's own data
// (routes.generated.json, written by `pnpm --filter client route-facts`), never retyped.

import routes from "./routes.generated.json";

export type RouteFacts = (typeof routes)[number];

function route(id: "loop" | "climb"): RouteFacts {
  const found = routes.find((entry) => entry.id === id);
  if (!found) throw new Error(`routes.generated.json has no route "${id}"`);
  return found;
}

export const facts = {
  islandKm: 14,
  roads: routes.length,
  hairpins: 6,
  loop: route("loop"),
  climb: route("climb"),
} as const;
