// Renders the website's pictures from the game itself, at 3840×2160, into site/src/assets/renders/.
//
//   pnpm --filter client marketing            every picture
//   pnpm --filter client marketing hero       only the ones whose name contains "hero"
//
// Needs the dev server (WORLD_URL, default http://localhost:5173/). The ride-display pictures also
// need a bridge in simulator mode (BRIDGE_URL, default ws://127.0.0.1:8765):
//   cargo run -p bridge -- --sim --no-ble
//
// World views are drawn at 1.5× their final size and scaled down by the browser, which smooths
// every edge; nothing is upscaled. The ride display is captured at device scale 2 so its text is
// as sharp as on a Retina screen.

import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { launch, sleep } from "./chrome.mjs";
import { FPS, loopFilter, recordFrames } from "./footage.mjs";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const BASE = process.env.WORLD_URL ?? "http://localhost:5173/";
const BRIDGE = process.env.BRIDGE_URL ?? "ws://127.0.0.1:8765";
const OUT = resolve(import.meta.dirname, "../../site/src/assets/renders");
const MEDIA = resolve(import.meta.dirname, "../../site/public/media");
const only = process.argv[2] ?? "";

/** Views of the world alone: name -> viewer parameters (see src/world/viewer.ts). */
export const STILLS = {
  // The three loop posters stand exactly where their loop starts (fromM + speed × FADE_S), so the
  // clip fades in over its own first frame.
  // Turned 28° off the road so the low sun sits right of the headline, behind the ride display.
  hero: "route=loop&s=6200.5&pitch=-3&yaw=-28&time=18",
  "loop-poster": "route=loop&s=340.5&pitch=-2&yaw=8&time=18.3",
  "climb-poster": "route=climb&s=3996.75&pitch=-5&yaw=12&time=17.2",
  world: "route=climb&s=3000&pitch=-3&time=17.5",
  light: "route=climb&s=7200&az=235&pitch=-10&h=2&time=18.2",
  winding: "route=climb&s=4300&az=40&pitch=-12&h=3&time=18",
  closing: "route=loop&s=600&pitch=-1&yaw=25&time=18.8",
  // Phones show the hero in a tall box, so they get their own portrait picture rather than a
  // narrow, enlarged slice of the landscape one.
  "hero-portrait": { query: "route=loop&s=6200.5&pitch=-4&yaw=-12&time=18", width: 1620, height: 2880 },
};

/** The ride view with its display: name -> where to start and how long to ride first. */
export const RIDES = {
  junction: { route: "loop", startM: 6540, seconds: 6 },
  "hud-climb": { route: "climb", startM: 5993, seconds: 12 },
};

/**
 * Loops for the page: a large version for wide screens and a 1280-wide one for phones, each as AV1
 * (small, sharp) and H.264 (plays everywhere). Their posters are the 4K stills above.
 */
export const LOOPS = {
  "loop-hero": { clip: { query: "route=loop&pitch=-3&yaw=-28&time=18", fromM: 6190, speedMps: 7, seconds: 12 }, width: 2560, height: 1440 },
  "loop-hero-portrait": {
    clip: { query: "route=loop&pitch=-4&yaw=-12&time=18", fromM: 6190, speedMps: 7, seconds: 12 },
    width: 1080,
    height: 1920,
    // Phones download this one: 720 wide keeps it under 2 MB.
    files: [[720, "", 1000, 1250]],
  },
  "loop-coast": { clip: { query: "route=loop&pitch=-2&yaw=8&time=18.3", fromM: 330, speedMps: 7, seconds: 10 }, width: 1920, height: 1080 },
  "loop-climb": { clip: { query: "route=climb&pitch=-5&yaw=12&time=17.2", fromM: 3990, speedMps: 4.5, seconds: 10 }, width: 1920, height: 1080 },
};

const wanted = (name) => name.includes(only);

/** Saves a PNG as the quality-92 JPEG master the site builds its pictures from. */
function saveJpeg(png, name) {
  execFileSync("magick", [png, "-strip", "-colorspace", "sRGB", "-quality", "92", "-interlace", "Plane", join(OUT, `${name}.jpg`)]);
  console.log(`wrote ${name}.jpg`);
}

async function stills(work) {
  const shots = Object.entries(STILLS)
    .filter(([name]) => wanted(name))
    .map(([name, view]) => ({ name, ...(typeof view === "string" ? { query: view, width: 3840, height: 2160 } : view) }));
  if (shots.length === 0) return;
  process.env.SHOT_DPR = "1.5";
  process.env.WORLD_URL = BASE;
  const { capture } = await import("./screenshot.mjs");
  // One Chrome per picture size.
  for (const size of new Set(shots.map((shot) => `${shot.width}x${shot.height}`))) {
    const [width, height] = size.split("x").map(Number);
    const group = shots.filter((shot) => shot.width === width && shot.height === height);
    await capture(group.map((shot) => [join(work, `${shot.name}.png`), shot.query]), { width, height });
  }
  for (const shot of shots) saveJpeg(join(work, `${shot.name}.png`), shot.name);
}

async function rides(work) {
  const shots = Object.entries(RIDES).filter(([name]) => wanted(name));
  if (shots.length === 0 && !wanted("share-card")) return;
  const chrome = await launch({ port: 9336, width: 1920, height: 1080 });
  try {
    await chrome.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 2, mobile: false });
    const open = (query) => chrome.send("Page.navigate", { url: `${BASE}?bridge=${encodeURIComponent(BRIDGE)}&${query}` });
    const save = async (name) => {
      const { data } = await chrome.send("Page.captureScreenshot", { format: "png" });
      await writeFile(join(work, `${name}.png`), Buffer.from(data, "base64"));
      saveJpeg(join(work, `${name}.png`), name);
    };

    for (const [name, ride] of shots) {
      await open(`ride&route=${ride.route}&s=${ride.startM}`);
      await chrome.until("window.worldReady === true");
      // A steady 210 W from the simulator, set through the developer overlay.
      await chrome.run(`window.dispatchEvent(new KeyboardEvent("keydown", { code: "Backquote" }))`);
      await chrome.until(`!!document.querySelector('input[aria-label="Simulator power"]')`);
      await chrome.run(`(() => { const s = document.querySelector('input[aria-label="Simulator power"]'); s.value = 210; s.dispatchEvent(new Event("input", { bubbles: true })); })()`);
      await chrome.run(`window.dispatchEvent(new KeyboardEvent("keydown", { code: "Backquote" }))`);
      await sleep(ride.seconds * 1000);
      await save(name);
    }

    if (wanted("share-card")) {
      // The picture the game makes after a ride, drawn at twice its size: the coast road to the
      // junction, then the climb to the crater rim.
      await open("");
      await chrome.until("document.readyState === 'complete'");
      const png = await chrome.run(`(async () => {
        const { drawShareCard, CARD_SIZE } = await import("/src/ui/shareCard.ts");
        const world = await (await fetch("/world/world.json")).json();
        const read = async (file) => new Float32Array(await (await fetch("/world/" + file)).arrayBuffer());
        const loop = world.routes.find((r) => r.id === "loop");
        const climb = world.routes.find((r) => r.id === "climb");
        const toXZ = (xyz, from, to) => { const out = []; for (let i = from; i < to; i += 20) out.push(xyz[i * 3], xyz[i * 3 + 2]); return out; };
        const loopXyz = await read(loop.centreline);
        const climbXyz = await read(climb.centreline);
        const junction = Math.round(climb.startsAt.distanceM / loop.spacingM);
        const track = [...toXZ(loopXyz, 0, junction), ...toXZ(climbXyz, 0, climbXyz.length / 3)];
        const map = await createImageBitmap(await (await fetch("/world/map.jpg")).blob());
        await document.fonts.ready;
        const canvas = document.createElement("canvas");
        canvas.width = CARD_SIZE.width * 2;
        canvas.height = CARD_SIZE.height * 2;
        const context = canvas.getContext("2d");
        context.scale(2, 2);
        drawShareCard(context, {
          title: "Coast road and the volcano climb",
          facts: [
            { value: "15.2 km", label: "Distance" },
            { value: "583 m", label: "Climbed" },
            { value: "52:40", label: "Time" },
            { value: "214 W", label: "Average power" },
          ],
          track,
          island: world.island,
          map,
        });
        return canvas.toDataURL("image/png").split(",")[1];
      })()`);
      await writeFile(join(work, "share-card.png"), Buffer.from(png, "base64"));
      saveJpeg(join(work, "share-card.png"), "share-card");
    }
  } finally {
    await chrome.close();
  }
}

async function loops(work) {
  const clips = Object.entries(LOOPS).filter(([name]) => wanted(name));
  for (const [name, { clip, width, height, files }] of clips) {
    const chrome = await launch({ port: 9337, width, height });
    const frames = join(work, name);
    await mkdir(frames, { recursive: true });
    try {
      await recordFrames(chrome, BASE, clip, frames, { dpr: 1.5, label: name });
    } finally {
      await chrome.close();
    }
    const input = ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(frames, "f%04d.jpg")];
    // Rough asphalt in motion is costly to compress, so each file has a bitrate ceiling: the
    // desktop file is 1920 wide (the 4K poster carries the first impression), the phone file 1280.
    const encode = (w, suffix, av1Kbps, h264Kbps) => {
      const filter = loopFilter(clip.seconds, `scale=${w}:-2:flags=lanczos,hqdn3d=1.5:1.5:3:3,format=yuv420p`);
      execFileSync("ffmpeg", [...input, "-filter_complex", filter, "-map", "[v]", "-c:v", "libsvtav1", "-preset", "4", "-b:v", `${av1Kbps}k`, "-g", "90", "-movflags", "+faststart", "-an", join(MEDIA, `${name}${suffix}.av1.mp4`)]);
      execFileSync("ffmpeg", [...input, "-filter_complex", filter, "-map", "[v]", "-c:v", "libx264", "-preset", "slow", "-b:v", `${h264Kbps}k`, "-maxrate", `${h264Kbps * 1.5}k`, "-bufsize", `${h264Kbps * 3}k`, "-profile:v", "high", "-movflags", "+faststart", "-an", join(MEDIA, `${name}${suffix}.mp4`)]);
    };
    // [width, file suffix, AV1 kb/s, H.264 kb/s]
    // The "-small" files go to phones, so they stay under 2 MB.
    const outputs = files ?? [[Math.min(width, 1920), "", 2600, 4200], [1280, "-small", 1100, 1250]];
    for (const [w, suffix, av1, h264] of outputs) encode(w, suffix, av1, h264);
    console.log(`wrote ${name} loops`);
  }
}

// Run as a script (not imported)? Compared as real paths, so spaces and symlinks don't fool it.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  await mkdir(OUT, { recursive: true });
  await mkdir(MEDIA, { recursive: true });
  const work = await mkdtemp(join(tmpdir(), "marketing-"));
  try {
    await stills(work);
    await rides(work);
    await loops(work);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
