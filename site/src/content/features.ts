// What Rivid does today, one step per thing a rider notices, each proven by a picture or a loop
// from the game. Plain words: the pictures do the explaining.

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
    title: "Looks like the real thing",
    body: "Real rock, real roads and real light, so you forget you're in the spare room.",
    image: "world",
    alt: "The road climbing between dark lava fields towards red cinder cones in late-afternoon light.",
  },
  {
    id: "light",
    title: "Ride into golden hour",
    body: "The sun rises and sets with your own clock, so no two rides look the same.",
    image: "loop-poster",
    loop: "loop",
    alt: "Riding the coast road at golden hour, the sea to the right and lava fields on both sides.",
  },
  {
    id: "trainer",
    title: "Feel every climb",
    body: "Your trainer gets harder uphill and easier on the way down, just like outside.",
    image: "climb-poster",
    loop: "climb",
    alt: "Riding up the volcano climb towards a hairpin, red cinder cones on the skyline.",
  },
  {
    id: "choice",
    title: "Pick your road",
    body: "Cruise the flat coast road, or turn off and go climbing. Your call, every ride.",
    image: "junction",
    alt: "Rivid's ride display at the junction, offering a choice: stay on the coastal loop or turn for the volcano climb.",
  },
  {
    id: "display",
    title: "Your numbers at a glance",
    body: "Power, heart rate and what's coming up, easy to read when you're working hard.",
    image: "hud-climb",
    alt: "Rivid's ride display on the volcano climb: 210 watts, 7 percent gradient, the climb profile and a map.",
  },
  {
    id: "rides",
    title: "Straight to Strava",
    body: "Every ride saves with its map and a picture, ready to share.",
    image: "share-card",
    alt: "The picture Rivid makes after a ride: the island's map with the route drawn on it, distance, time and climbing.",
  },
];
