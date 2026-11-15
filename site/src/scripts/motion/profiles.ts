// [data-profile]: route profiles draw themselves left to right as they scroll through view, the
// gradient bars rising as the line passes, and the rider dot rides the real road with them.

import { gsap } from "gsap";
import { pointAt } from "../../lib/profile-path";

export function drawProfiles(): void {
  for (const box of document.querySelectorAll<HTMLElement>("[data-profile]")) {
    const svg = box.querySelector("svg");
    if (!svg) continue;
    const rider = box.querySelector<HTMLElement>("[data-rider]");
    const track = box.dataset.profile ? (JSON.parse(box.dataset.profile) as [number, number][]) : null;
    const timeline = gsap.timeline({
      scrollTrigger: {
        trigger: box,
        start: "top 88%",
        end: "top 30%",
        scrub: 0.6,
        onUpdate: ({ progress }) => {
          if (!rider || !track) return;
          const [x, y] = pointAt(track, progress);
          rider.style.left = `${x}%`;
          rider.style.top = `${y}%`;
        },
      },
    });
    timeline
      .fromTo(svg, { clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", ease: "none" }, 0)
      .from(box.querySelectorAll("[data-profile-bar]"), { scaleY: 0, transformOrigin: "50% 100%", ease: "power2.out", stagger: { amount: 0.6 } }, 0);
  }
}
