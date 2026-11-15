// Every picture and loop on the page, all rendered by the game (client/scripts/marketing.mjs).
// Stills are 3840×2160 masters; Astro makes the responsive sizes from them.

import type { ImageMetadata } from "astro";
import climbPoster from "../assets/renders/climb-poster.jpg";
import closing from "../assets/renders/closing.jpg";
import heroPortrait from "../assets/renders/hero-portrait.jpg";
import hero from "../assets/renders/hero.jpg";
import hudClimb from "../assets/renders/hud-climb.jpg";
import junction from "../assets/renders/junction.jpg";
import light from "../assets/renders/light.jpg";
import loopPoster from "../assets/renders/loop-poster.jpg";
import shareCard from "../assets/renders/share-card.jpg";
import winding from "../assets/renders/winding.jpg";
import world from "../assets/renders/world.jpg";
import type { VideoSource } from "../components/ui/LoopVideo.astro";

export const stills = {
  hero,
  "hero-portrait": heroPortrait,
  world,
  light,
  winding,
  junction,
  "hud-climb": hudClimb,
  "share-card": shareCard,
  "loop-poster": loopPoster,
  "climb-poster": climbPoster,
  closing,
} satisfies Record<string, ImageMetadata>;

export type StillId = keyof typeof stills;

const PHONE = "(max-width: 48rem)";
/** Matches PORTRAIT in Picture.astro: screens narrower than 3:4 get the portrait hero. */
const PORTRAIT = "(max-aspect-ratio: 3/4)";
const AV1 = 'video/mp4; codecs="av01.0.08M.08"';
const H264 = "video/mp4";

/** Phone-sized files first (chosen by media query), then the large ones; AV1 before H.264 in each. */
function sources(name: string): VideoSource[] {
  return [
    { src: `/media/${name}-small.av1.mp4`, type: AV1, media: PHONE },
    { src: `/media/${name}-small.mp4`, type: H264, media: PHONE },
    { src: `/media/${name}.av1.mp4`, type: AV1 },
    { src: `/media/${name}.mp4`, type: H264 },
  ];
}

export type LoopKey = "hero" | "loop" | "climb";

export const loops = {
  hero: {
    sources: [
      { src: "/media/loop-hero-portrait.av1.mp4", type: AV1, media: PORTRAIT },
      { src: "/media/loop-hero-portrait.mp4", type: H264, media: PORTRAIT },
      ...sources("loop-hero"),
    ],
    poster: stills.hero,
    portraitPoster: stills["hero-portrait"],
  },
  loop: { sources: sources("loop-coast"), poster: stills["loop-poster"] },
  climb: { sources: sources("loop-climb"), poster: stills["climb-poster"] },
} as const satisfies Record<LoopKey, unknown>;

export { heroBrightestFrameS } from "./hero-loop";
