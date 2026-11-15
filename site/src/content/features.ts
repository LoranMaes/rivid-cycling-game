// What Rivid does today, one step per thing a rider notices, each proven by a picture or a loop
// from the game. Numbers come from the route data, never retyped.

import { formatKm, formatM, formatPct } from "../lib/format";
import { facts } from "./facts";
import type { LoopKey, StillId } from "./media";

export interface Feature {
  id: string;
  title: string;
  /** One sentence: the page shows, the words only point. */
  body: string;
  image: StillId;
  /** A loop from the game to play instead of the still, when the still is its poster. */
  loop?: LoopKey;
  alt: string;
}

export const features: Feature[] = [
  {
    id: "world",
    title: "Looks like a real place",
    body: "Real elevation data, scanned rock and asphalt, and film-style light, drawn live as you ride.",
    image: "world",
    alt: "The road climbing between dark lava fields towards red cinder cones in late-afternoon light.",
  },
  {
    id: "light",
    title: "The sun keeps your hours",
    body: "Ride at seven in the morning or after work: the light on the island matches your clock.",
    image: "loop-poster",
    loop: "loop",
    alt: "Riding the coast road at golden hour, the sea to the right and lava fields on both sides.",
  },
  {
    id: "trainer",
    title: "Feel the road in your legs",
    body: `Your trainer gets the gradient: the climb holds ${formatPct(facts.climb.averageGradePct)} and peaks at ${formatPct(facts.climb.maxGradePct)}.`,
    image: "climb-poster",
    loop: "climb",
    alt: "Riding up the volcano climb towards a hairpin, red cinder cones on the skyline.",
  },
  {
    id: "choice",
    title: "Choose your road",
    body: `Stay on the ${formatKm(facts.loop.lengthM)} coast loop, or turn for ${facts.hairpins} hairpins and ${formatM(facts.climb.climbM)} up to the crater.`,
    image: "junction",
    alt: "Rivid's ride display at the junction, offering a choice: stay on the coastal loop or turn for the volcano climb.",
  },
  {
    id: "display",
    title: "Readable mid-effort",
    body: "Power, heart rate and the climb ahead, sized to read from the saddle.",
    image: "hud-climb",
    alt: "Rivid's ride display on the volcano climb: 210 watts, 7 percent gradient, the climb profile and a map.",
  },
  {
    id: "rides",
    title: "Ready for Strava",
    body: "A .FIT file with your route on the map, and a picture for your post.",
    image: "share-card",
    alt: "The picture Rivid makes after a ride: the island's map with the route drawn on it, distance, time and climbing.",
  },
];
