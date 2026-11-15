// [data-scene]: on wide screens the features become one scene. The picture holds the screen while
// the captions scroll past; each caption, as it takes the centre, swaps in its own picture or loop,
// and the rider dot on the rail beside it shows how far through you are.

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { pauseLoop, playLoop } from "../loop-video";
import { activeStep } from "./math";

export function featureScene(): void {
  const scene = document.querySelector<HTMLElement>("[data-scene]");
  if (!scene) return;

  gsap.matchMedia().add("(min-width: 64rem)", () => {
    const steps = [...scene.querySelectorAll<HTMLElement>("[data-step]")];
    const media = [...scene.querySelectorAll<HTMLElement>("[data-scene-media]")];
    const rider = scene.querySelector<HTMLElement>("[data-scene-rider]");
    if (steps.length === 0 || media.length !== steps.length) return;
    scene.classList.add("is-scene");
    // Every picture in the scene is one scroll away from being shown: fetch them now, not on demand.
    for (const img of scene.querySelectorAll<HTMLImageElement>("[data-scene-media] img")) img.loading = "eager";
    let current = -1;

    const show = (index: number) => {
      if (index === current) return;
      const previous = media[current];
      current = index;
      const next = media[index]!;
      gsap.set(next, { zIndex: 2 });
      if (previous) gsap.set(previous, { zIndex: 1 });
      gsap.fromTo(next, { clipPath: "inset(100% 0% 0% 0%)", scale: 1.08 }, { clipPath: "inset(0% 0% 0% 0%)", scale: 1, duration: 1.1, overwrite: true });
      media.forEach((box, i) => {
        if (i !== index && i !== media.indexOf(previous!)) gsap.set(box, { zIndex: 0 });
        if (i === index) playLoop(box);
        else pauseLoop(box);
      });
      steps.forEach((step, i) => gsap.to(step, { opacity: i === index ? 1 : 0.3, duration: 0.5, overwrite: true }));
    };

    gsap.set(media, { clipPath: "inset(100% 0% 0% 0%)" });
    show(0);
    const list = steps[0]!.parentElement!;
    ScrollTrigger.create({
      trigger: list,
      start: "top 50%",
      end: "bottom 50%",
      onUpdate: ({ progress }) => {
        show(activeStep(progress, steps.length));
        if (rider) rider.style.top = `${progress * 100}%`;
      },
    });

    return () => {
      scene.classList.remove("is-scene");
      media.forEach(pauseLoop);
    };
  });
}
