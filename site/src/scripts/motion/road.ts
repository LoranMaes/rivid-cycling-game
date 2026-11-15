// [data-road]: the roadmap's road draws itself as you scroll and the rider dot travels from Now to
// Later, lighting each stop as it passes. Across the top on wide screens, down the side on phones.

import { gsap } from "gsap";

export function driveRoad(): void {
  const road = document.querySelector<HTMLElement>("[data-road]");
  const line = road?.querySelector<HTMLElement>("[data-road-line]");
  const rider = road?.querySelector<HTMLElement>("[data-road-rider]");
  if (!road || !line || !rider) return;
  const stops = [...road.querySelectorAll<HTMLElement>("[data-road-stop]")];

  gsap.matchMedia().add({ wide: "(min-width: 64rem)", narrow: "(max-width: 63.99rem)" }, (context) => {
    const wide = Boolean(context.conditions?.wide);
    gsap.set(line, wide ? { scaleX: 0, scaleY: 1 } : { scaleY: 0, scaleX: 1 });
    gsap.set(stops.slice(1), { opacity: 0.35 });
    gsap.to(line, {
      [wide ? "scaleX" : "scaleY"]: 1,
      ease: "none",
      scrollTrigger: {
        trigger: road,
        start: "top 72%",
        end: wide ? "top 30%" : "bottom 60%",
        scrub: 0.5,
        onUpdate: ({ progress }) => {
          rider.style.setProperty(wide ? "left" : "top", `${progress * 100}%`);
          stops.forEach((stop, i) => gsap.to(stop, { opacity: progress >= i / stops.length - 0.02 ? 1 : 0.35, duration: 0.4, overwrite: true }));
        },
      },
    });
    return () => {
      rider.style.removeProperty("left");
      rider.style.removeProperty("top");
    };
  });
}
