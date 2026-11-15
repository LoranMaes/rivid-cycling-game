import { useEffect, useRef, useState } from "preact/hooks";
import {
  boundsOf,
  createMapMotion,
  type MapCamera,
  type MapMode,
  type MapPosition,
  type MapRider,
  type MapRoad,
  project,
} from "./rideMapView";
import type { WorldRect } from "./shareCard";

/** The island's picture from above. It covers the island's rectangle exactly. */
export const ISLAND_MAP_URL = "/world/map.jpg";

/** Everything about the island that the map draws and that does not change during a ride. */
export interface MapWorld {
  /** The rectangle of the world that the picture covers. */
  island: WorldRect;
  /** The island from above; `null` to draw the roads on plain sea. */
  imageUrl: string | null;
  roads: MapRoad[];
  /** Where one road leaves another. */
  junctions: { x: number; z: number }[];
}

export interface RideMapProps {
  world: MapWorld;
  /** Where the rider is, as of the display's last update. */
  position: MapPosition;
  /**
   * Where the rider is right now, asked for every frame the map draws. With it the map scrolls as
   * smoothly as the ride; without it the map follows `position`.
   */
  live?: () => MapPosition;
  /** The road being ridden: it is drawn brighter than the others. */
  routeId: string;
  /** Everyone else on the island. */
  others?: readonly MapRider[];
  /** The ride so far, drawn over the roads: x, z pairs in world metres. */
  track?: readonly number[];
  /** A picture only: the whole route, with no button and no key. */
  still?: boolean;
  /** The keyboard belongs to something else for now (a menu is open). */
  keysOff?: boolean;
  /** Told which view the map is showing, at first and whenever it changes. */
  onMode?: (mode: MapMode) => void;
}

/** What one frame of the map shows. Sizes are in CSS pixels; `pixelRatio` is how many device pixels each is. */
export interface MapScene {
  width: number;
  height: number;
  pixelRatio: number;
  camera: MapCamera;
  world: MapWorld;
  image: CanvasImageSource | null;
  /** The colour of the sea, for everything the picture does not cover. */
  sea: string;
  routeId: string;
  rider: MapPosition;
  others: readonly MapRider[];
  track?: readonly number[];
}

const DEEP = "#0e1f2b";
const PAPER = "#f2ecdf";
const SULPHUR = "#e8c547";
const FONT = '"Archivo Variable", system-ui, sans-serif';
/** The sea around the island in the picture, until the picture itself has been asked. */
const SEA = "#44687d";
/** What is done to the island's picture for the map: darker and richer, so the roads and the rider stand out on it. */
const PICTURE_LOOK = "saturate(1.5) contrast(1.22) brightness(0.8)";
/** With less than this much of the world in the frame, there is room for riders' names. */
const NAMES_BELOW_M = 1500;

/** Draws one frame of the map. Everything is sized from the frame's height, so it reads the same at any size. */
export function drawMap(context: CanvasRenderingContext2D, scene: MapScene): void {
  const { width, height, camera, world } = scene;
  /** One "map pixel": the drawing was laid out on a frame 240 high. */
  const k = height / 240;
  const scale = height / camera.metresTall;
  const frame = { width, height };
  const place = (x: number, z: number): [number, number] => project(camera, frame, x, z);

  context.setTransform(scene.pixelRatio, 0, 0, scene.pixelRatio, 0, 0);
  context.globalAlpha = 1;
  context.fillStyle = scene.sea;
  context.fillRect(0, 0, width, height);

  // --- the ground, in the world's own coordinates: x east to the right, z south down the picture
  context.save();
  context.translate(camera.anchorX * width, camera.anchorY * height);
  context.rotate(-camera.bearingRad);
  context.scale(scale, scale);
  context.translate(-camera.focusX, -camera.focusZ);
  if (scene.image) {
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(scene.image, world.island.minX, world.island.minZ, world.island.sizeX, world.island.sizeZ);
  }

  // --- the roads, as crisp lines over the soft picture. Widths are in map pixels, whatever the zoom.
  context.lineJoin = "round";
  context.lineCap = "round";
  const line = (points: ArrayLike<number>, closed: boolean, colour: string, widthPx: number): void => {
    if (points.length < 4) return;
    context.beginPath();
    context.moveTo(points[0] ?? 0, points[1] ?? 0);
    for (let i = 2; i + 1 < points.length; i += 2) context.lineTo(points[i] ?? 0, points[i + 1] ?? 0);
    if (closed) context.closePath();
    context.strokeStyle = colour;
    context.lineWidth = (widthPx * k) / scale;
    context.stroke();
  };
  // The road being ridden goes on last, so it lies over the others where they meet.
  const roads = [...world.roads].sort((a, b) => Number(a.id === scene.routeId) - Number(b.id === scene.routeId));
  // Under each road, a soft dark bed: it lifts the road off the ground and covers the faint line the picture has of it.
  for (const road of roads) line(road.points, road.closed, "rgba(14, 31, 43, 0.5)", road.id === scene.routeId ? 9 : 7);
  for (const road of roads) {
    const riding = road.id === scene.routeId;
    line(road.points, road.closed, riding ? PAPER : "rgba(242, 236, 223, 0.78)", riding ? 4 : 2.8);
  }
  if (scene.track && scene.track.length >= 4) line(scene.track, false, SULPHUR, 3.6);
  context.restore();

  // --- everything else is placed in the frame, so it keeps its size and stays upright
  for (const junction of world.junctions) {
    const [x, y] = place(junction.x, junction.z);
    context.beginPath();
    context.arc(x, y, 4.6 * k, 0, Math.PI * 2);
    context.fillStyle = DEEP;
    context.fill();
    context.lineWidth = 2.2 * k;
    context.strokeStyle = PAPER;
    context.stroke();
  }

  const names = camera.metresTall < NAMES_BELOW_M;
  for (const other of scene.others) {
    const [x, y] = place(other.x, other.z);
    if (x < -20 * k || x > width + 20 * k || y < -20 * k || y > height + 20 * k) continue;
    context.beginPath();
    context.arc(x, y, 4.4 * k, 0, Math.PI * 2);
    context.fillStyle = other.colour;
    context.fill();
    context.lineWidth = 1.8 * k;
    context.strokeStyle = DEEP;
    context.stroke();
    if (names) {
      context.font = `650 ${(10.5 * k).toFixed(1)}px ${FONT}`;
      context.textBaseline = "middle";
      context.lineWidth = 3.2 * k;
      context.strokeStyle = "rgba(14, 31, 43, 0.85)";
      context.strokeText(other.name, x + 8 * k, y);
      context.fillStyle = PAPER;
      context.fillText(other.name, x + 8 * k, y);
    }
  }

  // The rider: an arrowhead pointing the way they are going.
  const [riderX, riderY] = place(scene.rider.x, scene.rider.z);
  context.save();
  context.translate(riderX, riderY);
  context.rotate(scene.rider.headingRad - camera.bearingRad);
  context.beginPath();
  context.moveTo(0, -9.5 * k);
  context.lineTo(7 * k, 7.5 * k);
  context.lineTo(0, 3.6 * k);
  context.lineTo(-7 * k, 7.5 * k);
  context.closePath();
  context.lineJoin = "round";
  context.lineWidth = 4.4 * k;
  context.strokeStyle = DEEP;
  context.stroke();
  context.fillStyle = SULPHUR;
  context.fill();
  context.restore();

  // North, in the corner: a needle that turns as the map turns, its bright half to the north.
  context.save();
  context.translate(19 * k, 19 * k);
  context.beginPath();
  context.arc(0, 0, 12.5 * k, 0, Math.PI * 2);
  context.fillStyle = "rgba(14, 31, 43, 0.7)";
  context.fill();
  context.rotate(-camera.bearingRad);
  for (const [tip, colour] of [[-9.4, PAPER], [9.4, "rgba(242, 236, 223, 0.36)"]] as const) {
    context.beginPath();
    context.moveTo(0, tip * k);
    context.lineTo(4.4 * k, 0);
    context.lineTo(-4.4 * k, 0);
    context.closePath();
    context.fillStyle = colour;
    context.fill();
  }
  context.restore();
}

interface Picture {
  image: CanvasImageSource;
  sea: string;
}
/** The island's picture is read once, however many maps show it. */
const pictures = new Map<string, Promise<Picture | null>>();

function loadPicture(url: string): Promise<Picture | null> {
  let loading = pictures.get(url);
  if (!loading) {
    loading = new Promise<Picture | null>((done) => {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => {
        // The picture is pale, made to be looked at whole. Under small bright roads it wants more
        // depth, so it is deepened once, here, and that copy is what the map draws every frame.
        // The sea carries on beyond the picture in the colour it has at the picture's corner.
        let picture: CanvasImageSource = image;
        let sea = SEA;
        try {
          const copy = document.createElement("canvas");
          copy.width = image.naturalWidth;
          copy.height = image.naturalHeight;
          const context = copy.getContext("2d", { willReadFrequently: false });
          if (context && copy.width > 0) {
            if ("filter" in context) context.filter = PICTURE_LOOK;
            context.drawImage(image, 0, 0);
            const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
            if (r !== undefined && g !== undefined && b !== undefined) sea = `rgb(${r}, ${g}, ${b})`;
            picture = copy;
          }
        } catch {
          // The picture as it came, and the colour the sea is assumed to have, are close enough.
        }
        done({ image: picture, sea });
      };
      image.onerror = () => done(null);
      image.src = url;
    });
    pictures.set(url, loading);
  }
  return loading;
}

/** The sharpest the map is drawn: more than this costs time every frame and shows nothing more. */
const MAX_PIXEL_RATIO = 2;

/**
 * A map of the island with the roads, the junction, the rider and everyone else on it.
 *
 * It opens close in and turned to the way the rider is going, so that what it shows is what is
 * coming: the next bends, and the junction when it is near. A button on it, or the M key, moves
 * out to the whole route with north up, and back.
 *
 * The map draws itself every frame, by itself, so it moves as smoothly as the ride does however
 * seldom the rest of the display is updated.
 */
export function RideMap(props: RideMapProps) {
  const { world, still = false, keysOff = false, onMode } = props;
  const [mode, setMode] = useState<MapMode>(still ? "whole" : "ahead");
  const shown: MapMode = still ? "whole" : mode;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** What the drawing loop reads each frame: always the latest, without the loop starting again. */
  const latest = useRef({ props, mode: shown });
  latest.current = { props, mode: shown };
  useEffect(() => onMode?.(shown), [shown, onMode]);

  useEffect(() => {
    if (still || keysOff) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.code !== "KeyM" || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      // An M typed into a field is a letter, not a command.
      if (event.target instanceof Element && event.target.closest("input, select, textarea")) return;
      setMode((now) => (now === "ahead" ? "whole" : "ahead"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [still, keysOff]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let stopped = false;
    let request = 0;
    let picture: Picture | null = null;
    if (world.imageUrl) {
      void loadPicture(world.imageUrl).then((loaded) => {
        if (!stopped) picture = loaded;
      });
    }
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const motion = createMapMotion(boundsOf(world.roads), { reducedMotion });

    // The frame's size is read when it changes, not every frame.
    let size = { width: canvas.clientWidth, height: canvas.clientHeight };
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            size = { width: canvas.clientWidth, height: canvas.clientHeight };
          });
    observer?.observe(canvas);

    let last = performance.now();
    /** What the last frame drew, to leave the canvas alone while nothing has changed. */
    let drawn = "";
    const frame = (now: number): void => {
      if (stopped) return;
      request = requestAnimationFrame(frame);
      const dt = (now - last) / 1000;
      last = now;
      const { width, height } = size;
      if (width < 1 || height < 1) return;
      const { props: current, mode: currentMode } = latest.current;
      const { camera, rider } = motion.step(dt, current.live?.() ?? current.position, currentMode, width / height);
      const pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
      const others = current.others ?? [];
      const signature = [
        width, height, pixelRatio, picture ? 1 : 0, current.routeId, current.track?.length ?? 0,
        camera.focusX, camera.focusZ, camera.anchorX, camera.anchorY, camera.bearingRad, camera.metresTall,
        rider.x, rider.z, rider.headingRad,
        ...others.flatMap((other) => [other.x, other.z, other.colour, other.name]),
      ].join(" ");
      if (signature === drawn) return;
      drawn = signature;
      const pixelsWide = Math.round(width * pixelRatio);
      const pixelsHigh = Math.round(height * pixelRatio);
      if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
        canvas.width = pixelsWide;
        canvas.height = pixelsHigh;
      }
      drawMap(context, {
        width,
        height,
        pixelRatio,
        camera,
        world,
        image: picture?.image ?? null,
        sea: picture?.sea ?? SEA,
        routeId: current.routeId,
        rider,
        others,
        track: current.track,
      });
    };
    request = requestAnimationFrame(frame);
    return () => {
      stopped = true;
      cancelAnimationFrame(request);
      observer?.disconnect();
    };
  }, [world]);

  const whole = shown === "whole";
  return (
    <div class="map" data-view={shown}>
      <canvas
        ref={canvasRef}
        class="map-canvas"
        role="img"
        aria-label={whole ? "Map of the whole route, north up" : "Map of the road ahead, turned to the way you are riding"}
      />
      {!still && (
        <button
          type="button"
          class="map-toggle"
          aria-label="Whole route"
          aria-pressed={whole}
          aria-keyshortcuts="M"
          title={whole ? "Back to the road ahead (M)" : "Show the whole route (M)"}
          onClick={() => setMode(whole ? "ahead" : "whole")}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            {whole ? (
              // Back in: an arrowhead, as the rider is drawn.
              <path d="M10 2.5 16.5 17 10 13.6 3.5 17Z" fill="currentColor" />
            ) : (
              // Out: the four corners of a wider frame.
              <path d="M3 8V3h5M12 3h5v5M17 12v5h-5M8 17H3v-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
            )}
          </svg>
          <kbd aria-hidden="true">M</kbd>
        </button>
      )}
    </div>
  );
}
