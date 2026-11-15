// Records the short loops of riding that play behind the start screen, from the game itself.
//
//   pnpm --filter client footage        (the dev server must be running)
//
// Each clip is drawn frame by frame, so it is smooth whatever the machine, then joined end to
// start with a cross-fade so it loops without a cut. Output: public/brand/routes/<route>.mp4 and .jpg.
// The website's loops (scripts/marketing.mjs) use the same recorder.

import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launch } from "./chrome.mjs";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const FPS = 30;
export const FADE_S = 1.5;

/**
 * Draws a clip frame by frame into `frames` as JPEGs: f0000.jpg onwards, FADE_S seconds longer
 * than the clip so the end can dissolve into the start.
 * @param {{ query: string, fromM: number, speedMps: number, seconds: number }} clip
 */
export async function recordFrames(chrome, base, clip, frames, { dpr = 1, label = "clip" } = {}) {
  await chrome.send("Page.navigate", { url: `${base}?world&still&manual&dpr=${dpr}&${clip.query}&s=${clip.fromM}` });
  await chrome.until("typeof window.worldStep === 'function'");
  const count = Math.round((clip.seconds + FADE_S) * FPS);
  for (let i = 0; i < count; i++) {
    await chrome.run(`window.worldStep(${clip.fromM + (clip.speedMps * i) / FPS}, ${i / FPS})`);
    const { data } = await chrome.send("Page.captureScreenshot", { format: "jpeg", quality: 95 });
    await writeFile(join(frames, `f${String(i).padStart(4, "0")}.jpg`), Buffer.from(data, "base64"));
    if (i % 60 === 0) console.log(`${label}: frame ${i} of ${count}`);
  }
}

/** An ffmpeg filter that dissolves the clip's last FADE_S seconds into its first, then `tail` (e.g. scaling). */
export function loopFilter(seconds, tail) {
  return `[0:v]split[x][y];[x]trim=start=${FADE_S}:end=${seconds + FADE_S},setpts=PTS-STARTPTS[a];[y]trim=start=0:end=${FADE_S},setpts=PTS-STARTPTS[b];[a][b]xfade=transition=fade:duration=${FADE_S}:offset=${seconds - FADE_S},${tail}[v]`;
}

/** The frame the loop starts on, for a poster still. */
export const firstFrame = (frames) => join(frames, `f${String(Math.round(FADE_S * FPS)).padStart(4, "0")}.jpg`);

const BASE = process.env.WORLD_URL ?? "http://localhost:5173/";
const OUT = resolve(import.meta.dirname, "../public/brand/routes");
const WIDTH = 1600;
const HEIGHT = 900;

/** One clip per route: where it starts, how fast it moves, how long it is, and the light. */
const CLIPS = {
  loop: { query: "route=loop&time=17.45&pitch=-2&yaw=8", fromM: 380, speedMps: 6.5, seconds: 14 },
  climb: { query: "route=climb&time=17.1&pitch=-3", fromM: 5763, speedMps: 5.5, seconds: 14 },
};

// Run as a script (not imported)? Compared as real paths, so spaces and symlinks don't fool it.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  const only = process.argv[2];
  await mkdir(OUT, { recursive: true });
  const chrome = await launch({ port: 9335, width: WIDTH, height: HEIGHT });
  try {
    for (const [name, clip] of Object.entries(CLIPS)) {
      if (only && only !== name) continue;
      const frames = await mkdtemp(join(tmpdir(), `footage-${name}-`));
      await recordFrames(chrome, BASE, clip, frames, { label: name });
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(frames, "f%04d.jpg"), "-filter_complex", loopFilter(clip.seconds, "scale=1280:-2,hqdn3d=2:1.5:4:3,format=yuv420p"), "-map", "[v]",
        "-c:v", "libx264", "-preset", "slow", "-crf", "30", "-movflags", "+faststart", "-an", join(OUT, `${name}.mp4`)]);
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", firstFrame(frames), "-q:v", "4", join(OUT, `${name}.jpg`)]);
      await rm(frames, { recursive: true, force: true });
      console.log(`wrote ${name}.mp4 and ${name}.jpg`);
    }
  } finally {
    await chrome.close();
  }
}
