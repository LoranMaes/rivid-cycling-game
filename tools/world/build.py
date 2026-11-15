# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "pillow", "tifffile", "imagecodecs"]
# ///
"""Builds the island the game renders, from real elevation data.

Run with `pnpm world:build` (or `uv run tools/world/build.py`). Output goes to client/public/world/.
`--routes-only` lays out the roads and writes only the top-down preview, for checking them quickly.

The island is fictional: the elevation data of Fogo (Cape Verde) is mirrored and scaled, given a
gentle coastal shelf, two roads are laid over it, and the ground is cut and filled to the roads.
The sun moves with the time of day in the game, so what is computed here, once, for the whole
island is what does not depend on it: how high the horizon stands in each direction (which gives
the sun's shadows for any sun) and how much sky each point sees.

The two roads:
  - the Coastal loop: about 10 km, close to level, along the shelf and back;
  - the Volcano climb: leaves the loop at a junction and climbs by traverses and hairpins towards
    the crater rim.

World axes: x east, y up, z south, in metres. The origin is the start of the loop.
Inside this file, positions on the island are (south, east) in metres, or (row, column) on the
3 m working grid.
"""

from __future__ import annotations

import json
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np
import tifffile
from PIL import Image
from scipy import ndimage as ndi
from scipy.spatial import Delaunay, cKDTree

HERE = Path(__file__).parent
DATA = HERE / "data"
OUT = HERE.parent.parent / "client" / "public" / "world"

# ---------------------------------------------------------------------------- source data

DEM_BASE = "https://copernicus-dem-30m.s3.amazonaws.com"
DEM_TILES = ["Copernicus_DSM_COG_10_N15_00_W025_00_DEM", "Copernicus_DSM_COG_10_N14_00_W025_00_DEM"]  # north, south
DEM_COLUMNS_FROM = 1700  # the tiles also hold the island of Brava, to the west

# ---------------------------------------------------------------------------- shape of the island

SOURCE_CELL_M = 30.0
HORIZONTAL_SCALE = 0.5
VERTICAL_SCALE = 0.30
CELL = SOURCE_CELL_M * HORIZONTAL_SCALE  # 15 m between source samples after scaling
UPSAMPLE = 5
GRID = CELL / UPSAMPLE  # 3 m working grid for the whole island

# The real island rises steeply from the sea. Below SHELF_TOP_M the slopes are eased, most of all
# at the shore, which gives the island a coastal shelf a level road can run along.
SHELF_TOP_M = 160.0
SHELF_SLOPE_AT_SHORE = 0.32

# ---------------------------------------------------------------------------- the roads

ROAD_HALF_WIDTH = 3.0  # asphalt, each side of the centreline
SHOULDER = 1.5  # gravel beside the asphalt, flat with the road
CUT_SLOPE = 1.5  # steepest ground above the road: rise per metre away from the shoulder
FILL_SLOPE = 0.67  # steepest ground below the road
ROAD_STEP = 1.0  # metres between centreline samples (each route's own spacing is within a hair of this)
ROAD_REACH = ROAD_HALF_WIDTH + SHOULDER + 60.0  # how far from the centreline the cut and fill can extend

# Roads are laid out on ground smoothed over this distance. Smoother, and they cut deep through
# every ridge they meet; rougher, and they wander round every bump.
SURVEY_M = 55.0

LOOP_ELEVATION_M = 24.0
LOOP_LEG_M = 4250.0
LOOP_TURN_RADIUS_M = 210.0
LOOP_MAX_GRADE = 0.035

CLIMB_GRADE = 0.068
CLIMB_MIN_GRADE = 0.02
CLIMB_MAX_GRADE = 0.095
CLIMB_TOP_M = 600.0  # the southern crater rim; the climb aims for the nearest ground a little above this
CLIMB_CORRIDOR_M = 430.0  # how far a traverse runs to either side before it turns back
CLIMB_MAX_LENGTH_M = 15000.0
HAIRPIN_RADIUS_M = 14.0
# Leaving the loop, the climb bends away gently: its bend tightens from nothing over JUNCTION_EASE_M
# to no tighter than JUNCTION_RADIUS_M, for the first JUNCTION_LENGTH_M. A rider turning off at
# speed should feel a slip road, not a corner.
JUNCTION_RADIUS_M = 45.0
JUNCTION_EASE_M = 35.0
JUNCTION_LENGTH_M = 160.0

# A line about each route, shown on the start screen.
ROUTE_ABOUT = {
    "loop": "Out along the lava coast and back above it. Close to level, with the sea beside you.",
    "climb": "From the coast road to the crater rim: six hairpins and a view that keeps growing.",
}

# What the finished routes must satisfy; the build fails otherwise.
LIMITS = {
    "loop": {"km": (8.5, 11.5), "grade": (-0.04, 0.04)},
    # The climb may start on the slight downhill of the road it leaves.
    "climb": {"km": (8.0, 12.5), "grade": (-0.01, 0.10)},
}

# ---------------------------------------------------------------------------- ground detail and props

DETAIL_FULL_M = 110.0  # metre-scale relief is added within this distance of a road...
DETAIL_FADE_M = 60.0  # ...and fades out over this much more
ROCK_BAND_M = 115.0
ROCK_CANDIDATES_PER_M2 = 0.18  # most are rejected

# ---------------------------------------------------------------------------- light

# The game moves the sun with the time of day, so nothing here is baked for one sun. These two are
# only the light the preview pictures are drawn in.
SUN_AZIMUTH_DEG = 258.0  # compass bearing the sun is seen at: a little south of west
SUN_ELEVATION_DEG = 19.1

MAP_SIZE = 4096  # pixels along the longer side of the island maps
HORIZON_DIRECTIONS = 16  # compass directions the height of the horizon is recorded in
HORIZON_MAP_SIZE = 2048  # pixels along the longer side of the horizon maps
HORIZON_REACH_M = 5000.0


def log(message: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)


# ============================================================================ helpers


def fractal(shape: tuple[int, int], cell_px: float, octaves: int, seed: int, ridged: bool = False) -> np.ndarray:
    """Smooth noise in -1..1 over a grid: random grids, each octave twice as fine and half as strong."""
    rng = np.random.default_rng(seed)
    total = np.zeros(shape, np.float32)
    amplitude, norm = 1.0, 0.0
    for _ in range(octaves):
        coarse = (int(np.ceil(shape[0] / cell_px)) + 3, int(np.ceil(shape[1] / cell_px)) + 3)
        grid = rng.uniform(-1, 1, coarse).astype(np.float32)
        ys = np.arange(shape[0], dtype=np.float32) / cell_px + 1
        xs = np.arange(shape[1], dtype=np.float32) / cell_px + 1
        layer = ndi.map_coordinates(grid, np.meshgrid(ys, xs, indexing="ij"), order=3, mode="nearest")
        if ridged:
            layer = 1.0 - 2.0 * np.abs(layer)
        total += layer * amplitude
        norm += amplitude
        amplitude *= 0.5
        cell_px = max(cell_px / 2, 1.5)
    return total / norm


def point_noise(south: np.ndarray, east: np.ndarray, cell_m: float, seed: int) -> np.ndarray:
    """Smooth noise in -1..1 at arbitrary points, the same wherever and whenever it is asked for."""
    fy, fx = south / cell_m, east / cell_m
    iy, ix = np.floor(fy).astype(np.int64), np.floor(fx).astype(np.int64)
    ty, tx = fy - iy, fx - ix
    sy, sx = ty * ty * (3 - 2 * ty), tx * tx * (3 - 2 * tx)

    def corner(dy: int, dx: int) -> np.ndarray:
        n = (iy + dy).astype(np.uint64) * np.uint64(374761393) + (ix + dx).astype(np.uint64) * np.uint64(668265263)
        n = n + np.uint64(seed * 2246822519)
        n = (n ^ (n >> np.uint64(13))) * np.uint64(1274126177)
        n = n ^ (n >> np.uint64(16))
        return (n & np.uint64(0xFFFFFF)).astype(np.float64) / 0xFFFFFF

    top = corner(0, 0) + (corner(0, 1) - corner(0, 0)) * sx
    bottom = corner(1, 0) + (corner(1, 1) - corner(1, 0)) * sx
    return (top + (bottom - top) * sy) * 2 - 1


def point_fractal(south: np.ndarray, east: np.ndarray, cell_m: float, octaves: int, seed: int, ridged: bool = False) -> np.ndarray:
    total, amplitude, norm = np.zeros(len(south)), 1.0, 0.0
    for octave in range(octaves):
        layer = point_noise(south, east, cell_m / 2**octave, seed + octave * 101)
        total += (1.0 - 2.0 * np.abs(layer) if ridged else layer) * amplitude
        norm += amplitude
        amplitude *= 0.5
    return total / norm


def sample(grid: np.ndarray, rows: np.ndarray, cols: np.ndarray, order: int = 1) -> np.ndarray:
    return ndi.map_coordinates(grid, [rows, cols], order=order, mode="nearest")


def unit(v: np.ndarray) -> np.ndarray:
    return v / max(np.hypot(*v), 1e-9)


# ============================================================================ 1. the island


def load_island() -> np.ndarray:
    """Height in metres on the 15 m grid, sea at 0."""
    DATA.mkdir(exist_ok=True)
    tiles = []
    for name in DEM_TILES:
        path = DATA / f"{name}.tif"
        if not path.exists():
            log(f"downloading {name}")
            urllib.request.urlretrieve(f"{DEM_BASE}/{name}/{name}.tif", path)
        tiles.append(tifffile.imread(path).astype(np.float32))
    mosaic = np.vstack(tiles)[:, DEM_COLUMNS_FROM:]
    rows, cols = np.where(mosaic > 1)
    pad = 60
    crop = mosaic[max(rows.min() - pad, 0) : rows.max() + pad, max(cols.min() - pad, 0) : cols.max() + pad]
    # Mirror east-west so the result is not a copy of the real island, and lower it to road-friendly slopes.
    return np.ascontiguousarray(crop[:, ::-1]) * VERTICAL_SCALE


def coastal_shelf(height: np.ndarray) -> np.ndarray:
    """Eases the slopes below SHELF_TOP_M: gentlest at the shore, unchanged above the shelf.

    The slope is multiplied by a factor that rises smoothly from SHELF_SLOPE_AT_SHORE at sea level
    to 1 at the top of the shelf; the new height is the integral of that factor.
    """
    x = np.clip(height / SHELF_TOP_M, 0, 1)
    eased = SHELF_TOP_M * (SHELF_SLOPE_AT_SHORE * x + (1 - SHELF_SLOPE_AT_SHORE) * (x**3 - 0.5 * x**4))
    top = SHELF_TOP_M * (SHELF_SLOPE_AT_SHORE + (1 - SHELF_SLOPE_AT_SHORE) * 0.5)
    return np.where(height < SHELF_TOP_M, eased, top + (height - SHELF_TOP_M)).astype(np.float32)


def refine(island: np.ndarray) -> np.ndarray:
    """The island on the 3 m grid, with relief added below the scale the source data resolves."""
    log("upsampling to the working grid")
    land15 = island > 0.3
    smooth = coastal_shelf(ndi.gaussian_filter(island, 0.7))  # the radar data is grainy at its own cell size
    h = ndi.zoom(smooth, UPSAMPLE, order=3)
    land = ndi.zoom(land15.astype(np.float32), UPSAMPLE, order=1) > 0.5

    gy, gx = np.gradient(h, GRID)
    slope = np.hypot(gx, gy)
    # Lava terrain is rough at every scale. Broad swells everywhere, sharper ridges where it is steep.
    # Both are kept small on the shelf, where the level road runs.
    calm = np.clip(h / 60.0, 0.25, 1.0)
    swell = fractal(h.shape, 120 / GRID, 4, seed=11)
    ridges = fractal(h.shape, 45 / GRID, 4, seed=12, ridged=True)
    h += land * calm * (swell * 1.6 + ridges * np.clip(slope * 9, 0.4, 2.6) * 0.9)

    # Under water: a floor that deepens away from the shore, so the coast is a real edge under the sea surface.
    offshore = ndi.distance_transform_edt(~land) * GRID
    h = np.where(land, np.maximum(h, 0.4), -np.minimum(offshore * 0.06, 40.0))
    return h.astype(np.float32)


# ============================================================================ 2. the roads


class Terrain:
    """The lie of the land as a road engineer sees it: smoothed, with its slope everywhere."""

    def __init__(self, h: np.ndarray) -> None:
        self.h = h
        self.broad = ndi.gaussian_filter(h, SURVEY_M / GRID)  # roads follow the lie of the land, not every bump
        self.gy, self.gx = np.gradient(self.broad, GRID)
        self.shape = np.array(h.shape)

    def inside(self, p: np.ndarray) -> bool:
        return bool(np.all(p > 4) and np.all(p < self.shape - 5))

    def elevation(self, p: np.ndarray) -> float:
        return float(sample(self.broad, [p[0]], [p[1]])[0])

    def gradient(self, p: np.ndarray) -> np.ndarray:
        """(d/d south, d/d east) of the broad ground, in metres per metre."""
        return np.array([sample(self.gy, [p[0]], [p[1]])[0], sample(self.gx, [p[0]], [p[1]])[0]])


def arc(position: np.ndarray, heading: np.ndarray, turn: float, radius: float, angle: float = np.pi) -> tuple[list, np.ndarray]:
    """Points along a circular bend, one per metre. `turn` is +1 or -1. Positions in grid units."""
    points = []
    for _ in range(max(int(angle * radius / ROAD_STEP), 1)):
        step = turn * ROAD_STEP / radius
        cos, sin = np.cos(step), np.sin(step)
        heading = np.array([heading[0] * cos - heading[1] * sin, heading[0] * sin + heading[1] * cos])
        position = position + heading * ROAD_STEP / GRID
        points.append(position.copy())
    return points, heading


def uphill_turn(terrain: Terrain, position: np.ndarray, heading: np.ndarray) -> float:
    """+1 or -1: which way to turn from `heading` to swing round by the uphill side."""
    left = np.array([-heading[1], heading[0]])
    return 1.0 if left @ unit(terrain.gradient(position)) > 0 else -1.0


def contour_leg(
    terrain: Terrain, start: np.ndarray, heading: np.ndarray, length_m: float, elevation: float, step_m: float = ROAD_STEP
) -> list | None:
    """A road along a contour: level, following the hillside. `None` if it runs into the sea or off the map."""
    points = [start.copy()]
    position, travelled = start.copy(), 0.0
    stiffness = min(0.03 * step_m, 0.5)  # a road cannot change direction abruptly
    while travelled < length_m:
        up = unit(terrain.gradient(position))
        across = np.array([-up[1], up[0]])
        if across @ heading < 0:
            across = -across
        # Steer a little up or down the slope to hold the height.
        correction = np.clip((elevation - terrain.elevation(position)) / 12.0, -0.4, 0.4)
        heading = unit(heading * (1 - stiffness) + unit(across + up * correction) * stiffness)
        position = position + heading * step_m / GRID
        if not terrain.inside(position) or terrain.elevation(position) < 3.0:
            return None
        points.append(position.copy())
        travelled += step_m
    return points


def hermite(p0: np.ndarray, t0: np.ndarray, p1: np.ndarray, t1: np.ndarray, count: int) -> np.ndarray:
    s = np.linspace(0, 1, count)[:, None]
    return (2 * s**3 - 3 * s**2 + 1) * p0 + (s**3 - 2 * s**2 + s) * t0 + (-2 * s**3 + 3 * s**2) * p1 + (s**3 - s**2) * t1


def build_loop(terrain: Terrain, start: np.ndarray, heading0: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    """Out along the shelf, round by the uphill side, back a little higher, and round again.

    Returns the closed centreline (grid units) and the point on the way back where the climb leaves it.
    """
    out = contour_leg(terrain, start, heading0, LOOP_LEG_M, LOOP_ELEVATION_M)
    if out is None:
        return None
    heading = unit(out[-1] - out[-6])
    far_bend, heading = arc(out[-1], heading, uphill_turn(terrain, out[-1], heading), LOOP_TURN_RADIUS_M)
    if not all(terrain.inside(p) for p in far_bend[::20]):
        return None

    # Back along whatever height the bend came out at, until level with the start again.
    upper = terrain.elevation(far_bend[-1])
    back = contour_leg(terrain, far_bend[-1], heading, LOOP_LEG_M * 1.3, upper)
    if back is None:
        return None
    back_line = np.array(back)
    ahead_of_start = (back_line - start) @ heading0  # how far past the start, measured along the first leg
    if not np.any(ahead_of_start < 0):
        return None
    back_line = back_line[: max(int(np.argmax(ahead_of_start < 0)), 50)]

    # Close it with a broad bend back down onto the start.
    end, end_heading = back_line[-1], unit(back_line[-1] - back_line[-6])
    gap = np.hypot(*(end - start))  # grid units
    if not 150 < gap * GRID < 900:
        return None
    closing = hermite(end, end_heading * gap * 2, start, heading0 * gap * 2, max(int(gap * GRID * np.pi / 2), 20))[1:-1]
    if not all(terrain.inside(p) and terrain.elevation(p) > 4.0 for p in closing[::20]):
        return None
    line = np.vstack([np.array(out), np.array(far_bend), back_line, closing])
    return line, back_line[int(len(back_line) * 0.45)]


def lay_out_loop(terrain: Terrain) -> tuple[np.ndarray, np.ndarray]:
    """The Coastal loop, on the stretch of coast a road follows most easily."""
    log("laying out the coastal loop")
    centre = np.array(ndi.center_of_mass(terrain.h > 0.5))

    def shelf_point(bearing_deg: float) -> np.ndarray | None:
        b = np.radians(bearing_deg)
        direction = np.array([-np.cos(b), np.sin(b)])
        for r in range(int(max(terrain.shape)), 0, -2):  # from outside the island inward
            p = centre + direction * r
            if terrain.inside(p) and terrain.elevation(p) >= LOOP_ELEVATION_M:
                return p
        return None

    # A quick coarse survey of each stretch of coast: how much a road there has to turn, and how steep the ground is.
    candidates = []
    for bearing in range(0, 360, 10):
        start = shelf_point(bearing)
        if start is None:
            continue
        up = unit(terrain.gradient(start))
        for way in (1.0, -1.0):
            heading = np.array([-up[1], up[0]]) * way
            leg = contour_leg(terrain, start, heading, LOOP_LEG_M, LOOP_ELEVATION_M, step_m=6.0)
            if leg is None:
                continue
            line = np.array(leg)
            d = np.diff(line, axis=0)
            turns = np.abs(np.diff(np.unwrap(np.arctan2(d[:, 1], d[:, 0])))).sum()
            slope = np.mean([np.hypot(*terrain.gradient(p)) for p in line[::8]])
            candidates.append((turns + slope * 60, bearing, way, start, heading))
    for cost, bearing, way, start, heading in sorted(candidates, key=lambda c: c[0]):
        loop = build_loop(terrain, start, heading)
        if loop is not None:
            log(f"  starts on the coast at bearing {bearing} from the middle of the island (cost {cost:.1f})")
            return loop
    sys.exit("no stretch of coast can carry the loop")


def lay_out_climb(terrain: Terrain, start: np.ndarray, heading: np.ndarray) -> np.ndarray:
    """The Volcano climb: from the loop towards the summit at a steady gradient, by traverses and hairpins."""
    log("laying out the volcano climb")
    rows, cols = np.where(terrain.broad[::4, ::4] >= CLIMB_TOP_M + 8.0)
    high = np.column_stack([rows, cols]) * 4.0
    top = high[np.argmin(np.hypot(*(high - start).T))]
    axis = unit(top - start)
    lateral = np.array([-axis[1], axis[0]])

    def climbing_direction(p: np.ndarray, towards: np.ndarray) -> np.ndarray:
        """Unit direction that climbs at the target gradient while crossing the slope on the side of `towards`."""
        g = terrain.gradient(p)
        steepness = max(np.hypot(*g), 1e-6)
        up = g / steepness
        across = np.array([-up[1], up[0]])
        if across @ towards < 0:
            across = -across
        climb = min(CLIMB_GRADE / steepness, 0.95)
        return across * np.sqrt(1 - climb * climb) + up * climb

    points = [start.copy()]
    position, travelled, since_turn = start.copy(), 0.0, 0.0
    while terrain.elevation(position) < CLIMB_TOP_M and travelled < CLIMB_MAX_LENGTH_M:
        offset = ((position - start) @ lateral) * GRID
        moving_out = (heading @ lateral) * offset > 0
        g = terrain.gradient(position)
        steep_enough = np.hypot(*g) > CLIMB_GRADE * 1.3  # on gentler ground the road simply heads uphill
        if abs(offset) > CLIMB_CORRIDOR_M and moving_out and since_turn > 180.0 and steep_enough:
            # Turn back across the slope by the uphill side: a half circle, less twice the angle the road climbs at.
            climb_angle = np.arcsin(np.clip(heading @ unit(g), 0.0, 0.95))
            bend, heading = arc(
                position, heading, uphill_turn(terrain, position, heading), HAIRPIN_RADIUS_M, np.pi - 2 * climb_angle
            )
            points.extend(bend)
            position = bend[-1]
            travelled += len(bend) * ROAD_STEP
            since_turn = 0.0
            continue
        wanted = unit(heading * 0.9 + climbing_direction(position, heading) * 0.1)
        if travelled < JUNCTION_LENGTH_M:
            # Turn towards it no faster than the junction's bend allows.
            limit = min(1.0, travelled / JUNCTION_EASE_M) * ROAD_STEP / JUNCTION_RADIUS_M
            turn = np.arctan2(heading[0] * wanted[1] - heading[1] * wanted[0], heading @ wanted)
            turn = float(np.clip(turn, -limit, limit))
            wanted = np.array(
                [heading[0] * np.cos(turn) - heading[1] * np.sin(turn), heading[0] * np.sin(turn) + heading[1] * np.cos(turn)]
            )
        heading = wanted
        position = position + heading * ROAD_STEP / GRID
        if not terrain.inside(position) or terrain.elevation(position) < 3.0:
            sys.exit("the climb ran off the island")
        points.append(position.copy())
        travelled += ROAD_STEP
        since_turn += ROAD_STEP
    if terrain.elevation(position) < CLIMB_TOP_M:
        log(f"  WARNING: the climb gave up at {terrain.elevation(position):.0f} m after {travelled:.0f} m")
    log(f"  aimed at the rim {np.hypot(*(top - start)) * GRID / 1000:.1f} km away; ends {np.hypot(*(top - position)) * GRID:.0f} m from it")
    return np.array(points)


def limit_grades(ground: np.ndarray, lowest: np.ndarray, highest: np.ndarray, step: float, closed: bool) -> np.ndarray:
    """The height profile that stays as close to the ground as gradient limits allow.

    Two passes, one in each direction, each following the ground as far as the limits let it; their
    average also keeps within the limits and does not lag behind the ground the way one pass does.
    """
    n = len(ground)
    laps = 2 if closed else 1  # a second lap, so a loop's profile meets itself where it closes
    g = np.tile(ground, laps)
    lo, hi = np.tile(lowest, laps) * step, np.tile(highest, laps) * step
    up, down = g.copy(), g.copy()
    for i in range(1, len(g)):
        up[i] = min(max(g[i], up[i - 1] + lo[i]), up[i - 1] + hi[i])
    for i in range(len(g) - 2, -1, -1):
        down[i] = min(max(g[i], down[i + 1] - hi[i + 1]), down[i + 1] - lo[i + 1])
    return (up[-n:] + down[:n]) / 2


def finish_route(
    terrain: Terrain,
    line: np.ndarray,
    route_id: str,
    name: str,
    closed: bool,
    start_z: float | None = None,
    start_heading: np.ndarray | None = None,
    start_grade: float = 0.0,
) -> dict:
    """Smooths a centreline, spaces its samples evenly, and gives it a height profile within its gradient limits.

    A road that leaves another one is given where it starts: the height, direction and gradient of
    the road it leaves at that point, so that riding from one onto the other is seamless.
    """
    mode = "wrap" if closed else "nearest"
    if start_heading is not None:
        # Smoothed as if the road arrived along the direction it starts in: that keeps its first
        # point, and its direction there, exactly where they are.
        lead = 40
        run_in = line[0] - np.outer(np.arange(lead, 0, -1), start_heading) * ROAD_STEP / GRID
        line = ndi.gaussian_filter1d(np.vstack([run_in, line]), 6.0, axis=0, mode="nearest")[lead:]
    else:
        line = ndi.gaussian_filter1d(line, 6.0, axis=0, mode=mode)
    ring = np.vstack([line, line[:1]]) if closed else line
    along = np.concatenate([[0], np.cumsum(np.hypot(*(np.diff(ring, axis=0) * GRID).T))])
    length = along[-1]
    count = int(round(length / ROAD_STEP))
    step = length / count
    even = np.arange(count if closed else count + 1) * step
    line = np.column_stack([np.interp(even, along, ring[:, 0]), np.interp(even, along, ring[:, 1])])

    raw = sample(terrain.h, line[:, 0], line[:, 1], order=3)
    ground = ndi.gaussian_filter1d(raw, 40.0, mode=mode)
    if closed:
        lowest = np.full(len(line), -LOOP_MAX_GRADE)
        highest = np.full(len(line), LOOP_MAX_GRADE)
    else:
        d = np.gradient(line, axis=0)
        heading_change = np.abs(np.gradient(np.unwrap(np.arctan2(d[:, 1], d[:, 0]))))
        tight = ndi.gaussian_filter1d((heading_change > 0.03).astype(np.float64), 12.0)
        highest = CLIMB_MAX_GRADE - 0.055 * np.clip(tight * 2.5, 0, 1)  # hairpins are built nearly flat
        lowest = np.full(len(line), CLIMB_MIN_GRADE)
        if start_z is not None:
            # Leave the road it starts from at its height and gradient, then ease into the climb.
            ground = ground + (start_z - ground[0]) * np.exp(-even / 80.0)
            lowest = np.where(even < 60.0, min(start_grade, 0.0), lowest)
            highest = np.minimum(highest, max(start_grade, 0.0) + 0.002 + even * 0.0012)
    z = limit_grades(ground, lowest, highest, step, closed)
    z = ndi.gaussian_filter1d(z, 12.0, mode=mode)
    if start_z is not None:
        z += (start_z - z[0]) * np.exp(-even / 50.0)
    grade = (np.roll(z, -1) - np.roll(z, 1)) / (2 * step) if closed else np.gradient(z, step)
    cut = z - raw
    log(
        f"  {name}: {length / 1000:.2f} km, {z.min():.0f} to {z.max():.0f} m, "
        f"gradient {grade.min() * 100:.1f} to {grade.max() * 100:.1f}%"
        + ("" if closed else f", mean {(z[-1] - z[0]) / length * 100:.1f}%")
        + f"; road stands up to {cut.max():.1f} m above and {-cut.min():.1f} m below the ground"
    )
    return {"id": route_id, "name": name, "closed": closed, "rc": line, "z": z, "grade": grade, "length": length, "step": step}


def check_routes(routes: list[dict]) -> list[str]:
    problems = []
    for route in routes:
        limits = LIMITS[route["id"]]
        km = route["length"] / 1000
        if not limits["km"][0] <= km <= limits["km"][1]:
            problems.append(f"{route['name']} is {km:.2f} km; it should be {limits['km'][0]} to {limits['km'][1]} km")
        lo, hi = route["grade"].min(), route["grade"].max()
        if lo < limits["grade"][0] - 1e-4 or hi > limits["grade"][1] + 1e-4:
            problems.append(
                f"{route['name']} has gradients from {lo * 100:.1f} to {hi * 100:.1f}%; "
                f"the limits are {limits['grade'][0] * 100:.0f} to {limits['grade'][1] * 100:.0f}%"
            )
        if not route["closed"] and route["z"].max() < CLIMB_TOP_M - 40:
            problems.append(f"{route['name']} tops out at {route['z'].max():.0f} m; it should reach about {CLIMB_TOP_M:.0f} m")
    return problems


class Roads:
    """Every road sample of every route, for "how far is the nearest road, and how high is it there?"."""

    def __init__(self, routes: list[dict]) -> None:
        self.routes = routes
        self.xy = np.vstack([route["rc"] * GRID for route in routes])  # metres (south, east)
        self.z = np.concatenate([route["z"] for route in routes])
        self.tree = cKDTree(self.xy)
        self.origin = routes[0]["rc"][0] * GRID

    def nearest(self, south: np.ndarray, east: np.ndarray, reach: float = np.inf) -> tuple[np.ndarray, np.ndarray]:
        return self.tree.query(np.column_stack([south, east]), distance_upper_bound=reach)

    def cut_and_fill(self, z: np.ndarray, distance: np.ndarray, index: np.ndarray) -> np.ndarray:
        """Clamps ground heights to what a road engineer leaves beside a road."""
        near = np.isfinite(distance) & (distance < ROAD_REACH)
        out = z.copy()
        beyond = np.maximum(distance[near] - (ROAD_HALF_WIDTH + SHOULDER), 0.0)
        road_z = self.z[index[near]] - 0.15  # the ground sits under the asphalt, clear of its cambered edges
        out[near] = np.clip(out[near], road_z - beyond * FILL_SLOPE, road_z + beyond * CUT_SLOPE)
        return out


def carve_grid(h: np.ndarray, roads: Roads) -> tuple[np.ndarray, np.ndarray]:
    """The island grid with the roads cut into it, and the distance from every cell to the nearest road."""
    log("cutting the roads into the island")
    mask = np.zeros(h.shape, bool)
    rc = np.clip(np.round(roads.xy / GRID).astype(int), 0, np.array(h.shape) - 1)
    mask[rc[:, 0], rc[:, 1]] = True
    distance = (ndi.distance_transform_edt(~mask) * GRID).astype(np.float32)
    rows, cols = np.where(distance < ROAD_REACH + GRID * 2)
    d, index = roads.nearest(rows * GRID, cols * GRID)
    out = h.copy()
    out[rows, cols] = roads.cut_and_fill(h[rows, cols], d, index)
    return out, distance


def ground_at(h: np.ndarray, roads: Roads, south: np.ndarray, east: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Ground height at any points, with metre-scale relief near the roads, and their distance to the nearest road."""
    z = sample(h, south / GRID, east / GRID, order=1).astype(np.float64)
    distance, index = roads.nearest(south, east)
    close = distance < DETAIL_FULL_M + DETAIL_FADE_M
    if np.any(close):
        s, e = south[close], east[close]
        # Clinker, small ledges and hollows.
        lumps = point_fractal(s, e, 9.0, 4, seed=21, ridged=True) * 0.8 + point_fractal(s, e, 2.5, 2, seed=22) * 0.16
        z[close] += lumps * np.clip(1 - (distance[close] - DETAIL_FULL_M) / DETAIL_FADE_M, 0, 1)
    return roads.cut_and_fill(z, distance, index), distance


def scatter_props(h: np.ndarray, road_distance: np.ndarray, roads: Roads) -> tuple[np.ndarray, np.ndarray]:
    """Loose rocks on the ground near the roads, and the painted blocks that edge them above a drop.

    Rocks:  x, y, z, size, turn, squash, shape, tilt   (one row each)
    Blocks: x, y, z, heading                           (one row each)
    """
    log("placing rocks and edge blocks")
    rng = np.random.default_rng(61)
    rows, cols = np.where(road_distance < ROCK_BAND_M + GRID)
    count = int(len(rows) * GRID * GRID * ROCK_CANDIDATES_PER_M2)
    pick = rng.integers(0, len(rows), count)
    south = (rows[pick] + rng.uniform(-0.5, 0.5, count)) * GRID
    east = (cols[pick] + rng.uniform(-0.5, 0.5, count)) * GRID
    z, distance = ground_at(h, roads, south, east)
    # Rocks lie in drifts rather than evenly: more where a broad noise is high, fewer far from the road.
    drift = point_fractal(south, east, 16.0, 3, seed=62)
    chance = np.clip(0.18 + drift * 1.5, 0.02, 1.0) * np.clip(1.25 - distance / ROCK_BAND_M, 0.0, 1.0)
    keep = (distance > 4.9) & (distance < ROCK_BAND_M) & (z > 1.0) & (rng.uniform(0, 1, count) < chance)
    south, east, z, distance = south[keep], east[keep], z[keep], distance[keep]
    # Mostly fist to football size, a few boulders. Nothing large right beside the asphalt.
    size = np.clip(0.16 + rng.pareto(2.2, keep.sum()) * 0.2, 0.16, 1.9)
    size = np.where(distance < 7.5, np.minimum(size, 0.42), size)
    rocks = np.column_stack(
        [
            east - roads.origin[1],
            z - size * 0.3,  # sunk a little, as stones are
            south - roads.origin[0],
            size,
            rng.uniform(0, 2 * np.pi, keep.sum()),
            rng.uniform(0.5, 0.95, keep.sum()),
            rng.integers(0, 3, keep.sum()),
            rng.uniform(-0.35, 0.35, keep.sum()),
        ]
    ).astype(np.float32)

    # Blocks: wherever the ground falls away beside a road, one every four metres. Not across a junction.
    blocks = []
    for route in roads.routes:
        xy = route["rc"] * GRID
        tangent = np.gradient(xy, axis=0)
        tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
        normal = np.column_stack([-tangent[:, 1], tangent[:, 0]])
        others = [other["rc"] * GRID for other in roads.routes if other is not route]
        other_tree = cKDTree(np.vstack(others)) if others else None
        picks = np.arange(2, len(xy) - 2, 4)
        for side in (-1.0, 1.0):
            beyond = xy[picks] + normal[picks] * side * (ROAD_HALF_WIDTH + SHOULDER + 7.0)
            at = xy[picks] + normal[picks] * side * (ROAD_HALF_WIDTH + 0.85)
            drop = route["z"][picks] - ground_at(h, roads, beyond[:, 0], beyond[:, 1])[0]
            clear = np.ones(len(picks), bool) if other_tree is None else other_tree.query(at)[0] > 9.0
            for i in np.where((drop > 1.5) & clear)[0]:
                heading = np.arctan2(tangent[picks[i], 1], -tangent[picks[i], 0])
                blocks.append([at[i, 1] - roads.origin[1], route["z"][picks[i]] - 0.15, at[i, 0] - roads.origin[0], heading])
    blocks = np.array(blocks, np.float32).reshape(-1, 4)
    log(f"  {len(rocks):,} rocks, {len(blocks):,} edge blocks")
    return rocks, blocks


# ============================================================================ 3. baked light


def sun_vector() -> np.ndarray:
    """Unit vector towards the sun in world axes (x east, y up, z south)."""
    az, el = np.radians(SUN_AZIMUTH_DEG), np.radians(SUN_ELEVATION_DEG)
    return np.array([np.sin(az) * np.cos(el), np.sin(el), -np.cos(az) * np.cos(el)])


def bake_light(h: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """How high the horizon stands in each compass direction, and how much sky each place sees.

    The first is what makes the sun's shadows right at any time of day: a place is in shadow when
    the sun is lower than the horizon towards it. Returned as angles in radians, one layer per
    direction (layer k looks along bearing k * 360 / HORIZON_DIRECTIONS), on a grid half as fine as `h`.
    """
    log("baking horizons and sky visibility")
    coarse = h[::2, ::2]
    cell = GRID * 2
    ground = np.maximum(coarse, 0.0)

    def horizon(azimuth_deg: float, reach_m: float) -> np.ndarray:
        """Tangent of the angle to the highest ground seen in one compass direction."""
        az = np.radians(azimuth_deg)
        d_row, d_col = -np.cos(az), np.sin(az)
        best = np.zeros(coarse.shape, np.float32)
        distance, step = cell, cell
        while distance < reach_m:
            shifted = ndi.shift(ground, (-d_row * distance / cell, -d_col * distance / cell), order=1, mode="nearest")
            np.maximum(best, (shifted - ground) / distance, out=best)
            distance += step
            step *= 1.06  # far ground changes the horizon slowly, so sample it more sparsely
        return best

    horizons = np.zeros((HORIZON_DIRECTIONS,) + coarse.shape, np.float32)
    sky = np.zeros(coarse.shape, np.float32)
    for k in range(HORIZON_DIRECTIONS):
        tangent = horizon(k * 360 / HORIZON_DIRECTIONS, HORIZON_REACH_M)
        sky += 1.0 - tangent / np.sqrt(1 + tangent * tangent)  # 1 - sin(horizon angle)
        # A slight blur: an edge a few metres wide rather than a step on the 6 m grid.
        horizons[k] = np.arctan(ndi.gaussian_filter(tangent, 0.7))
    sky /= HORIZON_DIRECTIONS
    return horizons, sky.astype(np.float32)


def sun_shadow(horizons: np.ndarray, azimuth_deg: float, elevation_deg: float) -> np.ndarray:
    """1 where the sun reaches the ground, 0 in shadow, as the game works it out from the horizons."""
    at = (azimuth_deg % 360) / (360 / HORIZON_DIRECTIONS)
    k = int(at)
    blend = at - k
    horizon = horizons[k % HORIZON_DIRECTIONS] * (1 - blend) + horizons[(k + 1) % HORIZON_DIRECTIONS] * blend
    return np.clip((np.radians(elevation_deg) - horizon) / 0.024 + 0.5, 0, 1)


def bake_colour(h: np.ndarray, sky: np.ndarray) -> np.ndarray:
    """Large-scale colour variation: where the ground is fresh lava, cinder, ash or dusty soil.

    Channels: R fresh dark lava, G reddish cinder, B pale dust and sediment, A height above the sea / 1000.
    """
    log("baking colour variation")
    coarse = h[::2, ::2]
    cell = GRID * 2
    rows, cols = np.indices(coarse.shape)
    summit = np.unravel_index(np.argmax(ndi.gaussian_filter(coarse, 200 / cell)), coarse.shape)
    dy, dx = (rows - summit[0]) * cell, (cols - summit[1]) * cell
    radius = np.hypot(dx, dy)
    angle = np.arctan2(dy, dx)

    # Lava flows run downhill from the summit: noise that is long along the fall line and narrow across it.
    rng = np.random.default_rng(31)
    streak_grid = rng.uniform(0, 1, (220, 40)).astype(np.float32)
    streak_grid = ndi.gaussian_filter(streak_grid, (1.2, 2.5), mode="wrap")
    streaks = ndi.map_coordinates(
        streak_grid,
        [(angle + np.pi) / (2 * np.pi) * 219, np.clip(radius / 9000, 0, 1) * 39],
        order=1,
        mode="wrap",
    )
    streaks = (streaks - streaks.min()) / (np.ptp(streaks) + 1e-6)
    patches = fractal(coarse.shape, 700 / cell, 4, seed=32) * 0.5 + 0.5
    lava = np.clip((streaks * 0.45 + patches * 0.75 - 0.66) * 3.5, 0, 1)

    # Cinder cones are small steep bumps: ground that stands above its surroundings.
    relief = coarse - ndi.gaussian_filter(coarse, 150 / cell)
    cinder = np.clip((relief - 6.0) / 16.0, 0, 1) * np.clip(1.2 - lava, 0, 1)
    cinder = ndi.gaussian_filter(cinder, 2.0)

    # Dust and sediment collect in hollows and gullies, and on the gentle lower ground.
    hollow = np.clip((-relief - 1.5) / 6.0, 0, 1) + np.clip(1.0 - sky, 0, 1) * 0.6
    gy, gx = np.gradient(coarse, cell)
    gentle = np.clip(1.0 - np.hypot(gx, gy) * 5.0, 0, 1) * np.clip(1.0 - coarse / 350.0, 0, 1)
    dust = np.clip(hollow * 0.8 + gentle * 0.5 + fractal(coarse.shape, 300 / cell, 3, seed=33) * 0.25, 0, 1)
    dust *= np.clip(1.0 - lava * 0.8, 0, 1)

    height = np.clip(coarse / 1000.0, 0, 1)
    return np.dstack([lava, cinder, dust, height]).astype(np.float32)


# ============================================================================ 4. the mesh

# Spacing of the ground's triangles, by distance from the nearest road: (from, to, spacing), in metres.
# Spacings are the 3 m working grid divided or multiplied by whole numbers.
MESH_BANDS = [
    (2.2, 14, 1.0),  # nothing under the asphalt itself: the road's own edge lines cover it
    (14, 45, 1.5),
    (45, 120, 3.0),
    (120, 300, 6.0),
    (300, 700, 12.0),
    (700, 1800, 24.0),
    (1800, 4500, 48.0),
    (4500, 1e9, 96.0),
]


def build_mesh(h: np.ndarray, road_distance: np.ndarray, roads: Roads) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Triangles that are small at the roads and large far from them, with no cracks between sizes."""
    log("triangulating")
    rng = np.random.default_rng(41)
    points = []
    for near, far, spacing in MESH_BANDS:
        if spacing >= GRID:
            stride = int(round(spacing / GRID))
            band = road_distance[::stride, ::stride]
            rows, cols = np.where((band >= near) & (band < far))
            grid = np.column_stack([rows * stride, cols * stride]).astype(np.float64) * GRID
        else:
            # Finer than the working grid: several points inside each cell near the band.
            per_cell = int(round(GRID / spacing))
            rows, cols = np.where((road_distance >= near - GRID * 1.5) & (road_distance < far + GRID * 1.5))
            offsets = (np.arange(per_cell) + 0.5) / per_cell - 0.5
            grid = np.concatenate([np.column_stack([rows + dy, cols + dx]) * GRID for dy in offsets for dx in offsets])
            exact, _ = roads.nearest(grid[:, 0], grid[:, 1], reach=far + GRID * 3)
            # The coarser bands are picked by distance to the centre of the cell a road sample falls in,
            # which can be a couple of metres out; the fine ones overlap them by that much.
            grid = grid[(exact >= near) & (exact < far + (2.0 if far >= 45 else 0.0))]
        # A little jitter stops long straight seams from showing where two spacings meet.
        points.append(grid + rng.uniform(-0.18, 0.18, grid.shape) * spacing)
    # The roads' own edges, so the cut for a road is sharp exactly where the asphalt ends.
    for route in roads.routes:
        xy = route["rc"] * GRID
        tangent = np.gradient(xy, axis=0)
        tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
        normal = np.column_stack([-tangent[:, 1], tangent[:, 0]])
        for offset in (-(ROAD_HALF_WIDTH + SHOULDER), -ROAD_HALF_WIDTH, 0.0, ROAD_HALF_WIDTH, ROAD_HALF_WIDTH + SHOULDER):
            points.append(xy + normal * offset)
    extent = np.array(h.shape) * GRID
    xy = np.clip(np.vstack(points), 0, extent - GRID)

    z, distance = ground_at(h, roads, xy[:, 0], xy[:, 1])
    keep = z > -12.0  # the sea hides everything deeper
    xy, z, distance = xy[keep], z[keep], distance[keep]
    log(f"  {len(xy):,} points")
    triangles = Delaunay(xy).simplices.astype(np.uint32)
    # Drop triangles that lie wholly under water, and slivers along the outer hull.
    txy = xy[triangles]
    longest = np.max(np.linalg.norm(txy - np.roll(txy, 1, axis=1), axis=2), axis=1)
    triangles = triangles[(z[triangles].max(axis=1) > -6.0) & (longest < 400.0)]

    position = np.column_stack([xy[:, 1] - roads.origin[1], z, xy[:, 0] - roads.origin[0]]).astype(np.float32)
    # Make every triangle face up, then give each vertex the area-weighted average of the faces around it.
    pa, pb, pc = (position[triangles[:, i]].astype(np.float64) for i in range(3))
    face = np.cross(pb - pa, pc - pa)
    down = face[:, 1] < 0
    triangles[down] = triangles[down][:, [0, 2, 1]]
    face[down] *= -1
    normal = np.zeros(position.shape, np.float64)
    for i in range(3):
        np.add.at(normal, triangles[:, i], face)
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-9)
    log(f"  {len(position):,} vertices, {len(triangles):,} triangles")
    return position, triangles, normal.astype(np.float32), distance.astype(np.float32)


# ============================================================================ 5. output


def to_bytes(a: np.ndarray, lo: float, hi: float) -> np.ndarray:
    return np.clip((a - lo) / (hi - lo) * 255.0 + 0.5, 0, 255).astype(np.uint8)


def write_maps(h: np.ndarray, horizons: np.ndarray, sky: np.ndarray, colour: np.ndarray) -> dict:
    """Images covering the whole island.

    light.png:      R, G = surface normal (east, south components), B = unused, A = sky visibility
    ground.png:     R = fresh lava, G = cinder, B = dust, A = height / 1000
    horizon-N.png:  the height of the horizon in four compass directions each (direction 4N + channel),
                    as the square root of (angle / 90 degrees), which keeps low angles precise
    """
    log("writing the island maps")
    scale = MAP_SIZE / max(h.shape)
    size = (int(h.shape[1] * scale), int(h.shape[0] * scale))  # (width, height)

    def resize(a: np.ndarray) -> np.ndarray:
        return np.asarray(Image.fromarray(a.astype(np.float32), mode="F").resize(size, Image.Resampling.BICUBIC))

    gy, gx = np.gradient(ndi.gaussian_filter(h, 0.6), GRID)
    length = np.sqrt(gx * gx + gy * gy + 1.0)
    normal_e, normal_s = -gx / length, -gy / length
    # Half a grey level of noise hides the banding 8 bits would otherwise give on smooth slopes.
    dither = np.random.default_rng(51).uniform(-0.5, 0.5, (size[1], size[0])) / 127.5
    light = np.dstack(
        [
            to_bytes(resize(normal_e) + dither, -1, 1),
            to_bytes(resize(normal_s) + dither, -1, 1),
            np.full((size[1], size[0]), 255, np.uint8),
            to_bytes(resize(sky), 0, 1),
        ]
    )
    Image.fromarray(light, "RGBA").save(OUT / "light.png", compress_level=6)
    ground = np.dstack([to_bytes(resize(colour[..., i]), 0, 1) for i in range(4)])
    Image.fromarray(ground, "RGBA").save(OUT / "ground.png", compress_level=6)

    horizon_scale = HORIZON_MAP_SIZE / max(h.shape)
    horizon_size = (int(h.shape[1] * horizon_scale), int(h.shape[0] * horizon_scale))
    files = []
    for n in range(HORIZON_DIRECTIONS // 4):
        layers = [
            np.asarray(
                Image.fromarray(np.sqrt(horizons[n * 4 + c] / (np.pi / 2)).astype(np.float32), mode="F").resize(
                    horizon_size, Image.Resampling.BILINEAR
                )
            )
            for c in range(4)
        ]
        name = f"horizon-{n}.png"
        Image.fromarray(np.dstack([to_bytes(layer, 0, 1) for layer in layers]), "RGBA").save(OUT / name, compress_level=6)
        files.append(name)
    return {"width": size[0], "height": size[1], "horizon": files, "horizonDirections": HORIZON_DIRECTIONS}


ROUTE_COLOURS = {"loop": (255, 200, 40), "climb": (255, 70, 40)}


def write_preview(h: np.ndarray, routes: list[dict], shadow: np.ndarray | None = None, colour: np.ndarray | None = None) -> None:
    """A top-down picture for checking the result by eye."""
    coarse = h[::2, ::2]
    rgb = np.broadcast_to(np.array([0.36, 0.31, 0.27]), coarse.shape + (3,)).copy()
    if colour is not None:
        lava, cinder, dust = colour[..., 0], colour[..., 1], colour[..., 2]
        rgb = (
            rgb * (1 - lava[..., None] * 0.6)
            + cinder[..., None] * np.array([0.22, 0.02, -0.04])
            + dust[..., None] * np.array([0.18, 0.15, 0.10])
        )
    gy, gx = np.gradient(coarse, GRID * 2)
    normal = np.dstack([-gx, np.ones_like(gx), -gy])
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    lit = np.clip(normal @ sun_vector(), 0, 1) * (shadow if shadow is not None else 1.0)
    rgb = rgb * (0.35 + 1.5 * lit[..., None])
    rgb = np.where((coarse > 0)[..., None], rgb, np.array([0.05, 0.16, 0.24]))
    image = (np.clip(rgb, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)
    for route in routes:
        for r, c in (route["rc"] / 2).astype(int):
            image[r - 2 : r + 3, c - 2 : c + 3] = ROUTE_COLOURS.get(route["id"], (255, 255, 255))
    full = Image.fromarray(image)
    full.resize((full.width // 2, full.height // 2), Image.Resampling.LANCZOS).save(OUT / "preview.png")
    every = np.vstack([route["rc"] for route in routes]) / 2
    lo = np.maximum(every.min(axis=0).astype(int) - 60, 0)
    hi = every.max(axis=0).astype(int) + 60
    full.crop((lo[1], lo[0], hi[1], hi[0])).save(OUT / "preview_roads.png")


def write_map(h: np.ndarray, routes: list[dict], horizons: np.ndarray, colour: np.ndarray) -> None:
    """The island from above, north up, as a picture: the base of the map a finished ride is drawn on."""
    coarse = h[::2, ::2]
    lava, cinder, dust = colour[..., 0], colour[..., 1], colour[..., 2]
    rgb = np.broadcast_to(np.array([0.30, 0.26, 0.23]), coarse.shape + (3,)).copy()
    rgb = (
        rgb * (1 - lava[..., None] * 0.55)
        + cinder[..., None] * np.array([0.20, 0.03, -0.03])
        + dust[..., None] * np.array([0.14, 0.12, 0.08])
    )
    gy, gx = np.gradient(coarse, GRID * 2)
    normal = np.dstack([-gx, np.ones_like(gx), -gy])
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    # Lit from the north-west, as maps are, with the land's own shadows from a low western sun.
    az, el = np.radians(315.0), np.radians(38.0)
    light = np.array([np.sin(az) * np.cos(el), np.sin(el), -np.cos(az) * np.cos(el)])
    lit = np.clip(normal @ light, 0, 1) * (0.55 + 0.45 * sun_shadow(horizons, 285.0, 14.0))
    rgb = rgb * (0.3 + 1.45 * lit[..., None])
    sea = np.array([0.055, 0.122, 0.169])  # the brand's deep sea
    shallow = np.clip(1.0 + coarse / 14.0, 0, 1)[..., None]  # paler water close to the shore
    rgb = np.where((coarse > 0)[..., None], rgb, sea * (1 + shallow * 0.9))
    image = Image.fromarray((np.clip(rgb, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8))
    scale = 2048 / max(image.size)
    image = image.resize((int(image.width * scale), int(image.height * scale)), Image.Resampling.LANCZOS)
    # The roads, as fine pale lines.
    from PIL import ImageDraw

    draw = ImageDraw.Draw(image)
    for route in routes:
        points = [(c / 2 * scale, r / 2 * scale) for r, c in route["rc"][::4]]
        if route["closed"]:
            points.append(points[0])
        draw.line(points, fill=(214, 206, 190), width=3, joint="curve")
    image.save(OUT / "map.jpg", quality=86)


def main() -> None:
    routes_only = "--routes-only" in sys.argv
    OUT.mkdir(parents=True, exist_ok=True)
    h = refine(load_island())
    log(f"island: {h.shape[1] * GRID / 1000:.1f} by {h.shape[0] * GRID / 1000:.1f} km, peak {h.max():.0f} m")

    terrain = Terrain(h)
    loop_line, junction = lay_out_loop(terrain)
    loop = finish_route(terrain, loop_line, "loop", "Coastal loop", closed=True)
    # The climb leaves the finished loop where it passes closest to the chosen junction.
    at = int(np.argmin(np.hypot(*(loop["rc"] - junction).T)))
    heading = unit(loop["rc"][(at + 5) % len(loop["rc"])] - loop["rc"][at - 5])
    climb_line = lay_out_climb(terrain, loop["rc"][at].copy(), heading)
    climb = finish_route(
        terrain,
        climb_line,
        "climb",
        "Volcano climb",
        closed=False,
        start_z=float(loop["z"][at]),
        start_heading=heading,
        start_grade=float(loop["grade"][at]),
    )
    routes = [loop, climb]
    problems = check_routes(routes)
    if routes_only:
        write_preview(h, routes)
        log(f"wrote the preview only: {OUT / 'preview.png'}")
    if problems:
        sys.exit("the routes are out of bounds:\n  " + "\n  ".join(problems))
    if routes_only:
        return

    roads = Roads(routes)
    h, road_distance = carve_grid(h, roads)
    rocks, blocks = scatter_props(h, road_distance, roads)
    horizons, sky = bake_light(h)
    colour = bake_colour(h, sky)
    position, triangles, normal, distance = build_mesh(h, road_distance, roads)
    maps = write_maps(h, horizons, sky, colour)
    write_preview(h, routes, sun_shadow(horizons, SUN_AZIMUTH_DEG, SUN_ELEVATION_DEG), colour)
    write_map(h, routes, horizons, colour)

    position.tofile(OUT / "terrain.pos.f32")
    normal.tofile(OUT / "terrain.nrm.f32")
    distance.tofile(OUT / "terrain.road.f32")
    triangles.astype(np.uint32).tofile(OUT / "terrain.idx.u32")
    rocks.tofile(OUT / "rocks.f32")
    blocks.tofile(OUT / "blocks.f32")
    route_entries = []
    for route in routes:
        centre = np.column_stack(
            [route["rc"][:, 1] * GRID - roads.origin[1], route["z"], route["rc"][:, 0] * GRID - roads.origin[0]]
        ).astype(np.float32)
        file = f"route-{route['id']}.xyz.f32"
        centre.tofile(OUT / file)
        route_entries.append(
            {
                "id": route["id"],
                "name": route["name"],
                "about": ROUTE_ABOUT.get(route["id"], ""),
                "closed": route["closed"],
                "centreline": file,
                "pointCount": int(len(centre)),
                "spacingM": float(route["step"]),
                "lengthM": float(route["length"]),
            }
        )
    route_entries[1]["startsAt"] = {"route": "loop", "distanceM": float(at * loop["step"])}

    world = {
        "version": 3,
        "island": {
            # World coordinates of the island's north-west corner, and its size, for mapping the island images.
            "minX": float(-roads.origin[1]),
            "minZ": float(-roads.origin[0]),
            "sizeX": float(h.shape[1] * GRID),
            "sizeZ": float(h.shape[0] * GRID),
            "peakM": float(h.max()),
        },
        "maps": {"light": "light.png", "ground": "ground.png", "map": "map.jpg", **maps},
        "terrain": {
            "positions": "terrain.pos.f32",
            "normals": "terrain.nrm.f32",
            "roadDistance": "terrain.road.f32",
            "indices": "terrain.idx.u32",
            "vertexCount": int(len(position)),
            "triangleCount": int(len(triangles)),
        },
        "routes": route_entries,
        "road": {"halfWidthM": ROAD_HALF_WIDTH, "shoulderM": SHOULDER},
        "props": {
            "rocks": "rocks.f32",
            "rockCount": int(len(rocks)),
            "blocks": "blocks.f32",
            "blockCount": int(len(blocks)),
        },
        "seaLevelM": 0.0,
        "attribution": (
            "Terrain derived from Copernicus WorldDEM-30 (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space "
            "GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved."
        ),
    }
    (OUT / "world.json").write_text(json.dumps(world, indent=2) + "\n")
    log(f"done: {OUT}")


if __name__ == "__main__":
    main()
