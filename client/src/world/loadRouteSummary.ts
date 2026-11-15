// The routes' facts for the start screen, without loading the whole world: a few small files.

import { type RouteSummary, summariseRoute } from "../ride/profile";
import { createRoute } from "../ride/route";
import { get, loadWorldInfo } from "./loadWorld";

export async function loadRouteSummaries(): Promise<RouteSummary[]> {
  const info = await loadWorldInfo();
  return Promise.all(
    info.routes.map(async (route) => {
      const centreline = new Float32Array(await (await get(`/world/${route.centreline}`)).arrayBuffer());
      return summariseRoute(createRoute(centreline, route.spacingM, route.closed), route.id, route.name, route.about ?? "");
    }),
  );
}
