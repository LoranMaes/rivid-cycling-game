// [data-stagger]: a group's items rise into place one after another when the group arrives.

import { gsap } from "gsap";

export function riseInTurn(): void {
  for (const group of document.querySelectorAll<HTMLElement>("[data-stagger]")) {
    gsap.from(group.children, { y: 56, opacity: 0, stagger: 0.12, duration: 1.2, scrollTrigger: { trigger: group, start: "top 86%" } });
  }
}
