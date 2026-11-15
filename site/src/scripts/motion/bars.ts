// [data-bar]: the price chart's bars grow from the left, one after another.

import { gsap } from "gsap";

export function growBars(): void {
  const bars = gsap.utils.toArray<HTMLElement>("[data-bar]");
  if (bars.length === 0) return;
  gsap.from(bars, { scaleX: 0, transformOrigin: "0% 50%", stagger: 0.18, duration: 1.4, scrollTrigger: { trigger: bars[0]!.closest("figure") ?? bars[0]!, start: "top 80%" } });
}
