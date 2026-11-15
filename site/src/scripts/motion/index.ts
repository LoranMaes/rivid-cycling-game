// Every scroll-driven effect on the page, started once GSAP has loaded (after the page itself, see
// pages/index.astro). Each effect finds its elements by a data attribute, so markup opts in and
// nothing here knows which section it is in. With reduced motion nothing runs and the page stands.

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { growBars } from "./bars";
import { countUps } from "./count";
import { parallax, zoomOut } from "./depth";
import { drawProfiles } from "./profiles";
import { driveRoad } from "./road";
import { featureScene } from "./scene";
import { riseInTurn } from "./stagger";
import { revealWords, scrubWords } from "./words";

/** Hands the main thread back to the browser between effects, so start-up never blocks input. */
const yieldToMain = () =>
  new Promise<void>((resume) => {
    const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
    if (scheduler?.yield) void scheduler.yield().then(resume);
    else setTimeout(resume, 0);
  });

export async function startMotion(): Promise<void> {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  gsap.registerPlugin(ScrollTrigger, SplitText);
  gsap.defaults({ ease: "expo.out", duration: 1.1 });

  // In page order, each effect in its own task.
  for (const effect of [parallax, scrubWords, countUps, featureScene, drawProfiles, riseInTurn, growBars, driveRoad, revealWords, zoomOut]) {
    effect();
    await yieldToMain();
  }

  // Effects added to the page in turn shifted what later ones measured, and the font can move line
  // breaks: measure once more now that everything is in place.
  await document.fonts?.ready;
  ScrollTrigger.refresh();
}
