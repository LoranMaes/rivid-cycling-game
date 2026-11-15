// Moves the rider dot along each route profile as the profile scrolls through the viewport.

import { pointAt } from "../lib/profile-path";

export function mountProfileRiders(): void {
  const profiles = [...document.querySelectorAll<HTMLElement>("[data-profile-rider]")].filter((el) => !el.dataset.mounted);
  if (profiles.length === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const riders = profiles.map((el) => {
    el.dataset.mounted = "true";
    return { box: el, dot: el.querySelector<HTMLElement>("[data-rider]")!, track: JSON.parse(el.dataset.profileRider!) as [number, number][] };
  });
  const visible = new Set<(typeof riders)[number]>();
  let frame = 0;

  const draw = () => {
    frame = 0;
    for (const rider of visible) {
      const rect = rider.box.getBoundingClientRect();
      // 0 as the profile enters at the bottom of the screen, 1 as it reaches the top third.
      const progress = (innerHeight - rect.top) / (innerHeight * 0.67 + rect.height);
      const [x, y] = pointAt(rider.track, progress);
      rider.dot.style.left = `${x}%`;
      rider.dot.style.top = `${y}%`;
    }
  };
  const schedule = () => (frame ||= requestAnimationFrame(draw));

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const rider = riders.find((r) => r.box === entry.target)!;
      if (entry.isIntersecting) visible.add(rider);
      else visible.delete(rider);
    }
    schedule();
  });
  for (const rider of riders) observer.observe(rider.box);
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", schedule, { passive: true });
}
