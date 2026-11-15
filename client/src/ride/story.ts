// The words that go with a finished ride when it is shared: a title and a short description.

import { BRAND } from "../brand/brand";
import type { RideSummary } from "./recorder";

function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * @param routeNames the roads ridden, in order; a road ridden twice may appear twice
 */
export function rideStory(routeNames: readonly string[], summary: RideSummary): { title: string; description: string } {
  const roads = [...new Set(routeNames)];
  const where = roads.length === 0 ? "A ride" : roads.length === 1 ? roads[0] : `${roads.slice(0, -1).join(", ")} and ${roads.at(-1)}`;
  const power = summary.averagePowerW === null ? "" : `, at ${summary.averagePowerW.toFixed(0)} W on average`;
  return {
    title: `${where} on ${BRAND.name}`,
    description:
      `${(summary.distanceM / 1000).toFixed(1)} km and ${summary.climbedM.toFixed(0)} m of climbing in ${duration(summary.elapsedS)}${power}. ` +
      `Ridden indoors on ${BRAND.name}, on roads that exist nowhere else.`,
  };
}
