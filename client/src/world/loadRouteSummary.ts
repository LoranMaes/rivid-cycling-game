// The route's facts for the start screen, without loading the whole world: two small files.

import { FIRST_ROUTE_NAME } from "../brand/brand";
import { type RouteSummary, summariseRoute } from "../ride/profile";
import { createRoute } from "../ride/route";
import { WorldMissingError, type WorldInfo } from "./loadWorld";

async function get(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok || response.headers.get("content-type")?.includes("text/html")) throw new WorldMissingError(url);
  return response;
}

export async function loadRouteSummary(): Promise<RouteSummary> {
  const info = (await (await get("/world/world.json")).json()) as WorldInfo;
  const road = new Float32Array(await (await get(`/world/${info.road.centreline}`)).arrayBuffer());
  return summariseRoute(createRoute(road, info.road.spacingM), FIRST_ROUTE_NAME);
}
