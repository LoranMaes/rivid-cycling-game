// Keeps the hero's ride display moving: a few updates a second, only while it is on screen and
// only when the visitor allows motion.

import { GRADE_TEXT, gradeTextClass } from "../lib/grade";
import { hudFrame } from "../lib/hud";
import { pointAt } from "../lib/profile-path";

export function mountHudTickers(): void {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const card of document.querySelectorAll<HTMLElement>("[data-hud]")) {
    if (card.dataset.mounted) continue;
    card.dataset.mounted = "true";
    const field = (name: string) => card.querySelector<HTMLElement>(`[data-hud-field="${name}"]`);
    const rider = card.querySelector<HTMLElement>("[data-hud-rider]");
    const grade = card.querySelector<HTMLElement>("[data-hud-grade]");
    const track = JSON.parse(card.dataset.hud!) as { points: [number, number][]; lengthM: number };
    let timer = 0;
    const started = performance.now();

    const tick = () => {
      const frame = hudFrame((performance.now() - started) / 1000);
      field("watts")!.textContent = String(frame.watts);
      field("cadence")!.textContent = String(frame.cadence);
      field("speed")!.textContent = frame.speedKmh.toFixed(1);
      field("grade")!.textContent = frame.gradePct.toFixed(1);
      grade?.classList.remove(...Object.values(GRADE_TEXT));
      grade?.classList.add(gradeTextClass(frame.gradePct));
      field("left")!.textContent = ((track.lengthM - frame.positionM) / 1000).toFixed(2);
      if (rider) {
        const [x, y] = pointAt(track.points, frame.positionM / track.lengthM);
        rider.style.left = `${x}%`;
        rider.style.top = `${y}%`;
      }
    };

    new IntersectionObserver(([entry]) => {
      clearInterval(timer);
      if (entry?.isIntersecting) timer = window.setInterval(tick, 250);
    }).observe(card);
  }
}
