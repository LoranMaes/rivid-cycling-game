// [data-count]: numbers that count up from zero when they scroll into view. The real value is in
// the markup, so without a script the page shows it.

import { gsap } from "gsap";
import { countText } from "./math";

export function countUps(): void {
  for (const el of document.querySelectorAll<HTMLElement>("[data-count]")) {
    const to = Number(el.dataset.count);
    const decimals = Number(el.dataset.decimals ?? 0);
    if (!Number.isFinite(to)) continue;
    const state = { progress: 0 };
    // Only numbers still below the fold start from zero; one already on screen keeps its value.
    if (el.getBoundingClientRect().top < innerHeight) continue;
    el.textContent = countText(0, to, decimals);
    gsap.to(state, {
      progress: 1,
      duration: 1.8,
      ease: "expo.out",
      scrollTrigger: { trigger: el, start: "top bottom", once: true },
      onUpdate: () => {
        el.textContent = countText(state.progress, to, decimals);
      },
    });
  }
}
