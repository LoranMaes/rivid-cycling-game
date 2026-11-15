// Words that light up as you read them, and words that rise out of their masks on arrival.

import { gsap } from "gsap";
import { SplitText } from "gsap/SplitText";

/** [data-scrub-words]: each word brightens as the sentence scrolls through the screen. */
export function scrubWords(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-scrub-words]")) {
    const split = SplitText.create(el, { type: "words", aria: "auto" });
    gsap.fromTo(
      split.words,
      { opacity: 0.16 },
      { opacity: 1, ease: "none", stagger: 0.1, scrollTrigger: { trigger: el, start: "top 82%", end: "bottom 42%", scrub: 0.4 } },
    );
  }
}

/** [data-reveal-words]: each word rises out of its own mask when the heading arrives. */
export function revealWords(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-reveal-words]")) {
    const split = SplitText.create(el, { type: "words", mask: "words", aria: "auto" });
    gsap.from(split.words, { yPercent: 110, stagger: 0.06, duration: 1.2, scrollTrigger: { trigger: el, start: "top 88%" } });
  }
}
