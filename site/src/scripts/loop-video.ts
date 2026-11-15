// Attaches a loop's sources only when the visitor allows motion and data, then plays it while it
// is on screen. If the browser refuses to play (Low Power Mode, autoplay blocked), the poster stays.

import { playbackEnvironment, shouldPlay } from "../lib/video";

function attach(video: HTMLVideoElement): void {
  if (video.dataset.attached) return;
  video.dataset.attached = "true";
  for (const source of video.querySelectorAll<HTMLSourceElement>("source[data-src]")) source.src = source.dataset.src!;
  video.addEventListener("playing", () => (video.dataset.playing = ""), { once: true });
  video.load();
}

function play(video: HTMLVideoElement): void {
  attach(video);
  video.play().catch(() => {
    // Autoplay refused: the poster underneath stays in view.
  });
}

export function mountLoopVideos(): void {
  if (!shouldPlay(playbackEnvironment())) return;
  const visibility = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const video = entry.target.querySelector("video");
        if (!video) continue;
        if (entry.isIntersecting) play(video);
        else if (video.dataset.attached) video.pause();
      }
    },
    { rootMargin: "25% 0%" },
  );

  for (const box of document.querySelectorAll<HTMLElement>("[data-loop-video]")) {
    if (box.dataset.mounted) continue;
    box.dataset.mounted = "true";
    // "load" clips wait until the page has finished loading, so they never compete with the poster.
    if (box.dataset.loopVideo === "load" && document.readyState !== "complete") {
      addEventListener("load", () => visibility.observe(box), { once: true });
    } else {
      visibility.observe(box);
    }
  }
}
