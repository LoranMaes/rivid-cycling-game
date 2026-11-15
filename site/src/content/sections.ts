// Headings and short copy for the sections that don't have a content module of their own.

import { formatKm, formatM, formatPct } from "../lib/format";
import { facts } from "./facts";

export interface CountFact {
  value: number;
  decimals: number;
  unit: string;
  label: string;
}

export const sections = {
  whatItIs: {
    /** Written to be quoted on its own; it lights up word by word as it scrolls past. */
    statement:
      "Rivid is an indoor cycling game. You ride a real-looking island, drawn live as you pedal, and your smart trainer feels every metre of the road.",
    numbers: [
      { value: facts.islandKm, decimals: 0, unit: "km", label: "of island to ride" },
      { value: facts.climb.climbM, decimals: 0, unit: "m", label: "up the volcano" },
      { value: facts.climb.maxGradePct, decimals: 1, unit: "%", label: "at the steepest" },
    ] satisfies CountFact[],
    /** The hard facts, for search and AI engines (llms.txt) rather than the page. */
    specs: [
      { label: "The island", value: `${facts.islandKm} km across, built from real elevation data` },
      { label: facts.loop.name, value: `${formatKm(facts.loop.lengthM)} round, ${formatM(facts.loop.climbM)} of climbing, ${formatPct(facts.loop.maxGradePct)} at the steepest` },
      {
        label: facts.climb.name,
        value: `${formatKm(facts.climb.lengthM)}, ${formatM(facts.climb.climbM)} up, ${formatPct(facts.climb.averageGradePct)} on average, ${formatPct(facts.climb.maxGradePct)} at the steepest, ${facts.hairpins} hairpins`,
      },
      { label: "Your trainer", value: "Bluetooth smart trainers with FTMS; a heart-rate strap if you have one" },
      { label: "Your rides", value: ".FIT files with a map, for Strava and Garmin Connect" },
      { label: "At launch", value: "A desktop app for macOS and Windows" },
    ],
  },
  features: { title: "Built to make the trainer feel like the road" },
  routes: {
    title: "Two roads on one island",
    lede: "Ride the coast, or turn for the volcano.",
    alts: {
      loop: "Riding the coastal loop at golden hour, the sea along the right and lava fields on both sides.",
      climb: "Riding the volcano climb towards a hairpin, red cinder cones on the skyline.",
    },
  },
} as const;
