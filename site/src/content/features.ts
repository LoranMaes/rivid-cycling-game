// What Rivid does today, one row per thing a rider notices. Each row names a still from media.ts.

import type { StillId } from "./media";

export interface Feature {
  id: string;
  eyebrow: string;
  title: string;
  body: string;
  image: StillId;
  alt: string;
}

export const features: Feature[] = [
  {
    id: "world",
    eyebrow: "The world",
    title: "Rock, light and tarmac that read as real",
    body: "We built the island from real elevation data and covered it in scanned materials: basalt, ash, cracked asphalt. Film-style light and soft shadows finish the picture, and your computer draws every frame live as you ride.",
    image: "world",
    alt: "The road climbing between dark lava fields towards red cinder cones in late-afternoon light.",
  },
  {
    id: "light",
    eyebrow: "The light",
    title: "The sun keeps your hours",
    body: "Ride at seven in the morning and the island wakes with you. Ride after work and you get golden hour on the coast. The sun stands where your clock says and moves while you ride.",
    image: "light",
    alt: "The road high on the volcano in golden evening light, curving along the slope with the sea on the horizon.",
  },
  {
    id: "trainer",
    eyebrow: "The trainer",
    title: "Feel the road in your legs",
    body: "Rivid sends the gradient under your wheels to your smart trainer, up to the steepest grade it can simulate. The coast road rolls. The volcano climb holds 6.7% and peaks at 9.5%. You shift your own gears to keep your cadence.",
    image: "winding",
    alt: "The climb seen from above, the road winding up the volcano's flank towards the crater in evening light.",
  },
  {
    id: "choice",
    eyebrow: "The roads",
    title: "Choose your road at the junction",
    body: "The coastal loop runs 9.3 km along the lava coast. At the junction you decide: stay by the sea, or turn uphill for six hairpins and 568 metres of climbing to the crater rim.",
    image: "junction",
    alt: "Rivid's ride display at the junction, 150 metres out, offering a choice: stay on the coastal loop or turn for the volcano climb.",
  },
  {
    id: "display",
    eyebrow: "The display",
    title: "Numbers you can read mid-effort",
    body: "Power, cadence, heart rate, speed and the climb ahead, set large enough to read from the saddle. The profile colours each stretch by its gradient, so you see the steep part before your legs do.",
    image: "hud-climb",
    alt: "Rivid's ride display on the volcano climb: 210 watts, 7 percent gradient, the climb profile and a map.",
  },
  {
    id: "rides",
    eyebrow: "After the ride",
    title: "Your ride, ready for Strava",
    body: "Save a ride as a .FIT file with your route on the map, then upload it to Strava or Garmin Connect. Rivid writes a title and a description and makes a picture of your ride for the post.",
    image: "share-card",
    alt: "The picture Rivid makes after a ride: the island's map with the route drawn on it, distance, time and climbing.",
  },
];
