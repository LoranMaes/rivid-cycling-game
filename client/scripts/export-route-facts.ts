// Writes the routes' facts and elevation profiles for the website, from the built world, so the
// site never retypes a number the game already knows.
//
//   pnpm --filter client route-facts        (needs public/world: run `pnpm world:build` first)
//
// Output: site/src/content/routes.generated.json

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { summariseRoute } from "../src/ride/profile.ts";
import { createRoute } from "../src/ride/route.ts";

interface WorldRoute {
  id: string;
  name: string;
  about?: string;
  closed: boolean;
  centreline: string;
  spacingM: number;
}

const world = resolve(import.meta.dirname, "../public/world");
const out = resolve(import.meta.dirname, "../../site/src/content/routes.generated.json");
const round = (value: number, places = 1) => Math.round(value * 10 ** places) / 10 ** places;

const info = JSON.parse(await readFile(resolve(world, "world.json"), "utf8")) as { routes: WorldRoute[] };
const routes = await Promise.all(
  info.routes.map(async (entry) => {
    const bytes = await readFile(resolve(world, entry.centreline));
    const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const summary = summariseRoute(createRoute(samples, entry.spacingM, entry.closed), entry.id, entry.name, entry.about ?? "");
    return {
      id: summary.id,
      name: summary.name,
      about: summary.about,
      closed: summary.closed,
      lengthM: Math.round(summary.lengthM),
      climbM: Math.round(summary.climbM),
      averageGradePct: round(summary.averageGradePct),
      maxGradePct: round(summary.maxGradePct),
      profile: summary.profile.points.map((point) => [Math.round(point.distanceM), round(point.elevationM)]),
    };
  }),
);

await writeFile(out, `${JSON.stringify(routes, null, 2)}\n`);
console.log(routes.map((r) => `${r.id}: ${r.lengthM} m, ${r.climbM} m up, max ${r.maxGradePct}%, ${r.profile.length} points`).join("\n"));
