// Depth while scrolling: the hero's world drifts behind its words, and the closing picture eases
// out from close up as it arrives.

import { gsap } from "gsap";

/** [data-parallax]: drifts down a little as its section scrolls away. */
export function parallax(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-parallax]")) {
    gsap.set(el, { scale: 1.12, transformOrigin: "50% 0%" });
    gsap.to(el, { yPercent: 9, ease: "none", scrollTrigger: { trigger: el.closest("section") ?? el, start: "top top", end: "bottom top", scrub: true } });
  }
}

/** [data-zoom]: starts close and settles to its framing as it scrolls into view. */
export function zoomOut(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-zoom]")) {
    gsap.fromTo(el, { scale: 1.2 }, { scale: 1, ease: "none", scrollTrigger: { trigger: el.parentElement ?? el, start: "top bottom", end: "bottom bottom", scrub: true } });
  }
}
