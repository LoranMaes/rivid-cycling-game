// The picture that goes with a shared ride: the ride's line on the island's map, its title and
// its numbers, and the name of the game.

import { BRAND } from "../brand/brand";

/** A rectangle of the world, in metres: x east, z south. */
export interface WorldRect {
  minX: number;
  minZ: number;
  sizeX: number;
  sizeZ: number;
}

export interface Panel {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ShareCardInput {
  title: string;
  /** Up to four: a value and what it is. */
  facts: { value: string; label: string }[];
  /** Where the ride went: x, z pairs in world metres. */
  track: readonly number[];
  island: WorldRect;
  /** The island from above, covering `island` exactly. Left out, the track is drawn on plain sea. */
  map: CanvasImageSource | null;
}

export const CARD_SIZE = { width: 1600, height: 1000 } as const;
/** The map is never zoomed in closer than this many metres across. */
const CLOSEST_VIEW_M = 4000;

/**
 * The part of the island to show: the ride with room around it, in the panel's shape
 * (`aspect` is width over height), kept on the map.
 */
export function mapWindow(track: readonly number[], island: WorldRect, aspect: number): WorldRect {
  if (track.length < 2) {
    const sizeX = Math.min(island.sizeX, island.sizeZ * aspect);
    const sizeZ = sizeX / aspect;
    return { minX: island.minX + (island.sizeX - sizeX) / 2, minZ: island.minZ + (island.sizeZ - sizeZ) / 2, sizeX, sizeZ };
  }
  let lowX = Number.POSITIVE_INFINITY;
  let highX = Number.NEGATIVE_INFINITY;
  let lowZ = Number.POSITIVE_INFINITY;
  let highZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i + 1 < track.length; i += 2) {
    lowX = Math.min(lowX, track[i] ?? 0);
    highX = Math.max(highX, track[i] ?? 0);
    lowZ = Math.min(lowZ, track[i + 1] ?? 0);
    highZ = Math.max(highZ, track[i + 1] ?? 0);
  }
  // Room around the ride, then widened or heightened to the panel's shape.
  let sizeX = Math.max((highX - lowX) * 1.5, CLOSEST_VIEW_M);
  let sizeZ = Math.max((highZ - lowZ) * 1.5, CLOSEST_VIEW_M / aspect);
  if (sizeX / sizeZ < aspect) sizeX = sizeZ * aspect;
  else sizeZ = sizeX / aspect;
  // No larger than the island allows, keeping the shape.
  const fit = Math.min(1, island.sizeX / sizeX, island.sizeZ / sizeZ);
  sizeX *= fit;
  sizeZ *= fit;
  const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), Math.max(low, high));
  return {
    minX: clamp((lowX + highX) / 2 - sizeX / 2, island.minX, island.minX + island.sizeX - sizeX),
    minZ: clamp((lowZ + highZ) / 2 - sizeZ / 2, island.minZ, island.minZ + island.sizeZ - sizeZ),
    sizeX,
    sizeZ,
  };
}

/** The track's points in the picture: east to the right, south down. */
export function trackOnCard(track: readonly number[], view: WorldRect, panel: Panel): [x: number, y: number][] {
  const points: [number, number][] = [];
  for (let i = 0; i + 1 < track.length; i += 2) {
    points.push([
      panel.x + (((track[i] ?? 0) - view.minX) / view.sizeX) * panel.width,
      panel.y + (((track[i + 1] ?? 0) - view.minZ) / view.sizeZ) * panel.height,
    ]);
  }
  return points;
}

const DEEP = "#0e1f2b";
const PAPER = "#f2ecdf";
const SULPHUR = "#e8c547";
const FONT = '"Archivo Variable", system-ui, sans-serif';

/** Draws the picture. The canvas should be `CARD_SIZE`. */
export function drawShareCard(context: CanvasRenderingContext2D, input: ShareCardInput): void {
  const { width, height } = CARD_SIZE;
  const text = 600; // the words' column; the map takes the rest
  const panel: Panel = { x: text, y: 0, width: width - text, height };
  const wide = (on: boolean): void => {
    // The display face is the wide cut of the typeface, where the browser can set it.
    if ("fontStretch" in context) (context as { fontStretch: string }).fontStretch = on ? "expanded" : "normal";
  };

  context.fillStyle = DEEP;
  context.fillRect(0, 0, width, height);

  // --- the map
  const view = mapWindow(input.track, input.island, panel.width / panel.height);
  context.save();
  context.beginPath();
  context.rect(panel.x, panel.y, panel.width, panel.height);
  context.clip();
  if (input.map) {
    const source = input.map as { width: number; height: number };
    const sx = ((view.minX - input.island.minX) / input.island.sizeX) * source.width;
    const sy = ((view.minZ - input.island.minZ) / input.island.sizeZ) * source.height;
    const sw = (view.sizeX / input.island.sizeX) * source.width;
    const sh = (view.sizeZ / input.island.sizeZ) * source.height;
    context.imageSmoothingQuality = "high";
    context.drawImage(input.map, sx, sy, sw, sh, panel.x, panel.y, panel.width, panel.height);
  }
  const points = trackOnCard(input.track, view, panel);
  if (points.length > 1) {
    context.lineJoin = "round";
    context.lineCap = "round";
    const stroke = (colour: string, lineWidth: number, blur: number): void => {
      context.beginPath();
      points.forEach(([x, y], i) => (i === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
      context.shadowColor = colour;
      context.shadowBlur = blur;
      context.strokeStyle = colour;
      context.lineWidth = lineWidth;
      context.stroke();
    };
    stroke("rgba(14, 31, 43, 0.85)", 13, 0);
    stroke(SULPHUR, 6, 18);
    context.shadowBlur = 0;
    const dot = ([x, y]: [number, number], fill: string): void => {
      context.beginPath();
      context.arc(x, y, 11, 0, Math.PI * 2);
      context.fillStyle = fill;
      context.fill();
      context.lineWidth = 4;
      context.strokeStyle = DEEP;
      context.stroke();
    };
    dot(points[0] ?? [0, 0], PAPER);
    dot(points.at(-1) ?? [0, 0], SULPHUR);
  }
  // The map fades into the words' column rather than meeting it at an edge.
  const fade = context.createLinearGradient(panel.x, 0, panel.x + 220, 0);
  fade.addColorStop(0, DEEP);
  fade.addColorStop(1, "rgba(14, 31, 43, 0)");
  context.fillStyle = fade;
  context.fillRect(panel.x, 0, 220, height);
  context.restore();

  // --- the mark and the name
  context.save();
  context.translate(72, 64);
  context.scale(0.62, 0.62);
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = PAPER;
  context.lineWidth = 15;
  context.stroke(new Path2D("M30 86 V52 a22 22 0 0 1 22 -22 h6"));
  context.fillStyle = SULPHUR;
  context.beginPath();
  context.arc(80, 30, 9, 0, Math.PI * 2);
  context.fill();
  context.restore();
  context.fillStyle = PAPER;
  context.textBaseline = "alphabetic";
  wide(true);
  context.font = `760 40px ${FONT}`;
  context.fillText(BRAND.name, 146, 116);

  // --- the title, on as many lines as it needs
  context.font = `800 76px ${FONT}`;
  const words = input.title.split(" ");
  const lines: string[] = [];
  for (const word of words) {
    const last = lines.at(-1);
    if (last !== undefined && context.measureText(`${last} ${word}`).width <= text - 110) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const titleTop = 300 - Math.max(lines.length - 3, 0) * 40;
  lines.forEach((line, i) => context.fillText(line, 72, titleTop + i * 78));

  // --- the numbers, two to a row
  const factsTop = Math.max(titleTop + lines.length * 78 + 40, 600);
  input.facts.slice(0, 4).forEach((fact, i) => {
    const x = 72 + (i % 2) * 270;
    const y = factsTop + Math.floor(i / 2) * 150;
    wide(true);
    context.fillStyle = PAPER;
    context.font = `720 58px ${FONT}`;
    context.fillText(fact.value, x, y);
    wide(false);
    context.fillStyle = "rgba(242, 236, 223, 0.66)";
    context.font = `500 25px ${FONT}`;
    context.fillText(fact.label, x, y + 40);
  });
  wide(false);
}

/** The picture as a PNG file's bytes, or `null` where the browser cannot draw it. */
export async function shareCardPng(input: Omit<ShareCardInput, "map">, mapUrl: string | null): Promise<Uint8Array | null> {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = CARD_SIZE.width;
    canvas.height = CARD_SIZE.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    let map: ImageBitmap | null = null;
    if (mapUrl) {
      const response = await fetch(mapUrl).catch(() => null);
      if (response?.ok && !response.headers.get("content-type")?.includes("text/html")) map = await createImageBitmap(await response.blob());
    }
    await document.fonts?.ready;
    drawShareCard(context, { ...input, map });
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
