# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "pillow", "tifffile", "imagecodecs"]
# ///
"""Builds the island the game renders, from real elevation data.

Run with `pnpm world:build` (or `uv run tools/world/build.py`). Output goes to client/public/world/.

The island is fictional: the elevation data of Fogo (Cape Verde) is mirrored and scaled, a road is
laid over it, and the ground is cut and filled to the road. The lighting of the game is fixed, so the
sun's shadows and the amount of sky each point sees are computed here, once, for the whole island.

World axes: x east, y up, z south, in metres. The origin is the start of the road.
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

# ---------------------------------------------------------------------------- the road

ROAD_HALF_WIDTH = 3.0  # asphalt, each side of the centreline
SHOULDER = 1.5  # gravel beside the asphalt, flat with the road
CUT_SLOPE = 1.5  # steepest ground above the road: rise per metre away from the shoulder
FILL_SLOPE = 0.67  # steepest ground below the road
ROAD_LENGTH = 1040.0
HAIRPIN_AT = 520.0
HAIRPIN_RADIUS = 14.0
TARGET_GRADE = 0.068
ROAD_STEP = 1.0  # metres between centreline samples
PATCH = 0.75  # metres per cell of the detailed ground around the road
PATCH_MARGIN = 140.0

# ---------------------------------------------------------------------------- light

SUN_AZIMUTH_DEG = 258.0  # compass bearing the sun is seen at: a little south of west
SUN_ELEVATION_DEG = 19.1  # measured from the sky image by tools/assets/fetch.py

MAP_SIZE = 4096  # pixels along the longer side of the island maps


def log(message: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)


# ============================================================================ helpers


def fractal(shape: tuple[int, int], cell_px: float, octaves: int, seed: int, ridged: bool = False) -> np.ndarray:
    """Smooth noise in -1..1: random grids, each octave twice as fine and half as strong."""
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


def sample(grid: np.ndarray, rows: np.ndarray, cols: np.ndarray, order: int = 1) -> np.ndarray:
    return ndi.map_coordinates(grid, [rows, cols], order=order, mode="nearest")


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


def refine(island: np.ndarray) -> np.ndarray:
    """The island on the 3 m grid, with relief added below the scale the source data resolves."""
    log("upsampling to the working grid")
    land15 = island > 0.3
    smooth = ndi.gaussian_filter(island, 0.7)  # the radar data is grainy at its own cell size
    h = ndi.zoom(smooth, UPSAMPLE, order=3)
    land = ndi.zoom(land15.astype(np.float32), UPSAMPLE, order=1) > 0.5

    gy, gx = np.gradient(h, GRID)
    slope = np.hypot(gx, gy)
    # Lava terrain is rough at every scale. Broad swells everywhere, sharper ridges where it is steep.
    swell = fractal(h.shape, 120 / GRID, 4, seed=11)
    ridges = fractal(h.shape, 45 / GRID, 4, seed=12, ridged=True)
    h += land * (swell * 1.6 + ridges * np.clip(slope * 9, 0.4, 2.6) * 0.9)

    # Under water: a floor that deepens away from the shore, so the coast is a real edge under the sea surface.
    offshore = ndi.distance_transform_edt(~land) * GRID
    h = np.where(land, np.maximum(h, 0.4), -np.minimum(offshore * 0.06, 40.0))
    return h.astype(np.float32)


# ============================================================================ 2. the road


def lay_out_road(h: np.ndarray) -> dict:
    """A traverse up a seaward flank with one hairpin, as centreline samples every metre."""
    log("laying out the road")
    broad = ndi.gaussian_filter(h, 80 / GRID)  # the road follows the lie of the land, not every bump
    gy, gx = np.gradient(broad, GRID)

    # Start on the south-south-west flank, where cinder cones stand between the road and the sea.
    summit_r, summit_c = np.unravel_index(np.argmax(ndi.gaussian_filter(h, 400 / GRID)), h.shape)
    bearing = np.radians(205.0)  # compass bearing from the summit
    direction = np.array([-np.cos(bearing), np.sin(bearing)])  # (rows southward, columns eastward)
    start = None
    for step in range(200, 4000):
        r, c = np.array([summit_r, summit_c]) + direction * step
        if not (0 <= r < h.shape[0] and 0 <= c < h.shape[1]):
            break
        slope = np.hypot(gx[int(r), int(c)], gy[int(r), int(c)])
        if broad[int(r), int(c)] < 455 and 0.13 < slope < 0.30:
            start = np.array([r, c], np.float64)
            break
    if start is None:
        sys.exit("no suitable place for the road was found")

    def grad(p: np.ndarray) -> np.ndarray:
        return np.array([sample(gy, [p[0]], [p[1]])[0], sample(gx, [p[0]], [p[1]])[0]])

    def step_direction(p: np.ndarray, side: float) -> np.ndarray:
        """Unit direction that climbs at the target gradient while crossing the slope to one side."""
        g = grad(p)
        steepness = max(np.hypot(*g), 1e-6)
        uphill = g / steepness
        across = np.array([-uphill[1], uphill[0]]) * side
        climb = min(TARGET_GRADE / steepness, 0.95)
        return across * np.sqrt(1 - climb * climb) + uphill * climb

    points = [start.copy()]
    position, side, travelled = start.copy(), 1.0, 0.0
    heading = step_direction(position, side)
    turned = False
    while travelled < ROAD_LENGTH:
        if not turned and travelled >= HAIRPIN_AT:
            # A half circle towards the uphill side, then carry on across the slope the other way.
            g = grad(position)
            uphill = g / max(np.hypot(*g), 1e-6)
            left = np.array([-heading[1], heading[0]])
            turn = 1.0 if left @ uphill > 0 else -1.0
            arc = np.pi * HAIRPIN_RADIUS
            for _ in range(int(arc / ROAD_STEP)):
                angle = turn * ROAD_STEP / HAIRPIN_RADIUS
                cos, sin = np.cos(angle), np.sin(angle)
                heading = np.array([heading[0] * cos - heading[1] * sin, heading[0] * sin + heading[1] * cos])
                position = position + heading * ROAD_STEP / GRID
                points.append(position.copy())
            travelled += arc
            side, turned = -side, True
            continue
        wanted = step_direction(position, side)
        heading = heading * 0.9 + wanted * 0.1  # a road cannot change direction abruptly
        heading /= np.hypot(*heading)
        position = position + heading * ROAD_STEP / GRID
        points.append(position.copy())
        travelled += ROAD_STEP

    line = np.array(points)
    line = ndi.gaussian_filter1d(line, 6.0, axis=0, mode="nearest")
    # Resample to even spacing.
    seg = np.hypot(*(np.diff(line, axis=0) * GRID).T)
    along = np.concatenate([[0], np.cumsum(seg)])
    even = np.arange(0, along[-1], ROAD_STEP)
    line = np.column_stack([np.interp(even, along, line[:, 0]), np.interp(even, along, line[:, 1])])

    # The road's own height: the ground under it, smoothed, with the gradient kept within limits.
    ground = sample(h, line[:, 0], line[:, 1], order=3)
    ground = ndi.gaussian_filter1d(ground, 40.0, mode="nearest")
    heading_change = np.abs(np.gradient(np.unwrap(np.arctan2(*np.gradient(line, axis=0).T[::-1]))))
    tight = ndi.gaussian_filter1d((heading_change > 0.03).astype(np.float64), 12.0)
    max_grade = 0.095 - 0.055 * np.clip(tight * 2.5, 0, 1)  # hairpins are built nearly flat
    grade = np.clip(np.gradient(ground, ROAD_STEP), 0.02, max_grade)
    grade = ndi.gaussian_filter1d(grade, 15.0, mode="nearest")
    z = ground[0] + np.concatenate([[0], np.cumsum(grade[:-1]) * ROAD_STEP])
    log(
        f"road: {even[-1]:.0f} m, from {z[0]:.0f} m to {z[-1]:.0f} m, "
        f"gradient {grade.min() * 100:.1f} to {grade.max() * 100:.1f}%, mean {(z[-1] - z[0]) / even[-1] * 100:.1f}%"
    )
    return {"rc": line, "z": z, "grade": grade}


def carve(h: np.ndarray, origin_rc: np.ndarray, cell: float, road: dict) -> np.ndarray:
    """Cuts and fills the ground to the road. `origin_rc` is the grid's corner in 3 m grid units."""
    road_xy = road["rc"] * GRID  # metres, (south, east)
    tree = cKDTree(road_xy)
    rows, cols = np.indices(h.shape)
    xy = np.column_stack([(origin_rc[0] * GRID + rows.ravel() * cell), (origin_rc[1] * GRID + cols.ravel() * cell)])
    reach = ROAD_HALF_WIDTH + SHOULDER + 60.0
    dist, index = tree.query(xy, distance_upper_bound=reach)
    near = np.isfinite(dist)
    out = h.ravel().copy()
    beyond = np.maximum(dist[near] - (ROAD_HALF_WIDTH + SHOULDER), 0.0)
    road_z = road["z"][index[near]] - 0.15  # the ground sits under the asphalt, clear of its cambered edges
    out[near] = np.clip(out[near], road_z - beyond * FILL_SLOPE, road_z + beyond * CUT_SLOPE)
    return out.reshape(h.shape)


def detail_patch(h: np.ndarray, road: dict) -> tuple[np.ndarray, np.ndarray]:
    """Fine ground around the road, where the 3 m grid is too coarse to hold a 6 m road."""
    log("building the detailed ground around the road")
    rc = road["rc"]
    lo = np.floor(rc.min(axis=0) - PATCH_MARGIN / GRID)
    hi = np.ceil(rc.max(axis=0) + PATCH_MARGIN / GRID)
    shape = tuple(((hi - lo) * GRID / PATCH).astype(int))
    rows = lo[0] + np.arange(shape[0]) * PATCH / GRID
    cols = lo[1] + np.arange(shape[1]) * PATCH / GRID
    patch = ndi.map_coordinates(h, np.meshgrid(rows, cols, indexing="ij"), order=3, mode="nearest")
    # Metre-scale lumps: clinker, small ledges and hollows.
    patch += fractal(shape, 9 / PATCH, 4, seed=21, ridged=True) * 0.8 + fractal(shape, 2.5 / PATCH, 2, seed=22) * 0.16
    patch = carve(patch.astype(np.float32), lo, PATCH, road)
    return patch, lo


def scatter_props(patch: np.ndarray, patch_lo: np.ndarray, road: dict) -> tuple[np.ndarray, np.ndarray]:
    """Loose rocks on the ground near the road, and the painted blocks that edge it above a drop.

    Rocks:  x, y, z, size, turn, squash, variant, tilt   (one row each)
    Blocks: x, y, z, heading                             (one row each)
    """
    log("placing rocks and edge blocks")
    rng = np.random.default_rng(61)
    road_xy = road["rc"] * GRID  # metres (south, east)
    tree = cKDTree(road_xy)
    origin = road_xy[0]

    def ground(south: np.ndarray, east: np.ndarray) -> np.ndarray:
        rows = (south / GRID - patch_lo[0]) * GRID / PATCH
        cols = (east / GRID - patch_lo[1]) * GRID / PATCH
        return sample(patch, np.clip(rows, 0, patch.shape[0] - 1), np.clip(cols, 0, patch.shape[1] - 1), order=1)

    # Rocks lie in drifts rather than evenly: more where a broad noise is high, fewer far from the road.
    count = 70000
    south = patch_lo[0] * GRID + rng.uniform(3, patch.shape[0] - 4, count) * PATCH
    east = patch_lo[1] * GRID + rng.uniform(3, patch.shape[1] - 4, count) * PATCH
    distance, _ = tree.query(np.column_stack([south, east]))
    drift = fractal(patch.shape, 16 / PATCH, 3, seed=62)
    rows = (south / GRID - patch_lo[0]) * GRID / PATCH
    cols = (east / GRID - patch_lo[1]) * GRID / PATCH
    chance = np.clip(0.18 + sample(drift, rows, cols) * 1.5, 0.02, 1.0) * np.clip(1.25 - distance / 115.0, 0.0, 1.0)
    keep = (distance > 4.9) & (distance < 115.0) & (rng.uniform(0, 1, count) < chance)
    south, east, distance = south[keep], east[keep], distance[keep]
    # Mostly fist to football size, a few boulders. Nothing large right beside the asphalt.
    size = np.clip(0.16 + rng.pareto(2.2, keep.sum()) * 0.2, 0.16, 1.9)
    size = np.where(distance < 7.5, np.minimum(size, 0.42), size)
    rocks = np.column_stack(
        [
            east - origin[1],
            ground(south, east) - size * 0.3,  # sunk a little, as stones are
            south - origin[0],
            size,
            rng.uniform(0, 2 * np.pi, keep.sum()),
            rng.uniform(0.5, 0.95, keep.sum()),
            rng.integers(0, 3, keep.sum()),
            rng.uniform(-0.35, 0.35, keep.sum()),
        ]
    ).astype(np.float32)

    # Blocks: wherever the ground falls away beside the road, one every four metres.
    tangent = np.gradient(road_xy, axis=0)
    tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
    normal = np.column_stack([-tangent[:, 1], tangent[:, 0]])
    blocks = []
    for i in range(2, len(road_xy) - 2, 4):
        for side in (-1.0, 1.0):
            beyond = road_xy[i] + normal[i] * side * (ROAD_HALF_WIDTH + SHOULDER + 7.0)
            drop = road["z"][i] - ground(beyond[:1], beyond[1:])[0]
            if drop > 1.5:
                at = road_xy[i] + normal[i] * side * (ROAD_HALF_WIDTH + 0.85)
                heading = np.arctan2(tangent[i, 1], -tangent[i, 0])
                blocks.append([at[1] - origin[1], road["z"][i] - 0.15, at[0] - origin[0], heading])
    blocks = np.array(blocks, np.float32).reshape(-1, 4)
    log(f"props: {len(rocks):,} rocks, {len(blocks)} edge blocks")
    return rocks, blocks


# ============================================================================ 3. baked light


def sun_vector() -> np.ndarray:
    """Unit vector towards the sun in world axes (x east, y up, z south)."""
    az, el = np.radians(SUN_AZIMUTH_DEG), np.radians(SUN_ELEVATION_DEG)
    return np.array([np.sin(az) * np.cos(el), np.sin(el), -np.cos(az) * np.cos(el)])


def bake_light(h: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Sun shadow (1 lit, 0 shadowed) and sky visibility (0..1), on a grid half as fine as `h`."""
    log("baking sun shadows and sky visibility")
    coarse = h[::2, ::2]
    cell = GRID * 2
    ground = np.maximum(coarse, 0.0)

    def horizon(azimuth_deg: float, reach_m: float) -> np.ndarray:
        """Tangent of the angle to the highest ground seen in one compass direction."""
        az = np.radians(azimuth_deg)
        d_row, d_col = -np.cos(az), np.sin(az)
        best = np.full(coarse.shape, -1.0, np.float32)
        distance, step = cell, cell
        while distance < reach_m:
            shifted = ndi.shift(ground, (-d_row * distance / cell, -d_col * distance / cell), order=1, mode="nearest")
            np.maximum(best, (shifted - ground) / distance, out=best)
            distance += step
            step *= 1.06  # far ground changes the horizon slowly, so sample it more sparsely
        return best

    sun_tan = np.tan(np.radians(SUN_ELEVATION_DEG))
    blocked = horizon(SUN_AZIMUTH_DEG, 5000.0)
    # A soft edge a few metres wide rather than a hard step on the 6 m grid.
    shadow = 1.0 - np.clip((blocked - sun_tan) / 0.035 + 0.5, 0, 1)
    shadow = ndi.gaussian_filter(shadow, 0.8)

    sky = np.zeros(coarse.shape, np.float32)
    directions = 12
    for i in range(directions):
        tangent = np.maximum(horizon(i * 360 / directions, 900.0), 0.0)
        sky += 1.0 - tangent / np.sqrt(1 + tangent * tangent)  # 1 - sin(horizon angle)
    sky /= directions
    return shadow.astype(np.float32), sky.astype(np.float32)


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


def build_mesh(
    h: np.ndarray, patch: np.ndarray, patch_lo: np.ndarray, road: dict
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Triangles that are small at the road and large far from it, with no cracks between sizes."""
    log("triangulating")
    road_xy = road["rc"] * GRID
    tree = cKDTree(road_xy)
    extent = np.array(h.shape) * GRID
    rng = np.random.default_rng(41)

    # Each band is a grid of points kept only within a range of distances from the road.
    bands = [(0, 22, 0.8), (22, 70, 1.8), (70, 200, 5.0), (200, 600, 13.0), (600, 1800, 28.0), (1800, 5000, 48.0), (5000, 1e9, 75.0)]
    points = []
    lo_xy, hi_xy = road_xy.min(axis=0), road_xy.max(axis=0)
    for near, far, spacing in bands:
        reach = min(far, 1e6)
        y0, y1 = max(lo_xy[0] - reach, 0), min(hi_xy[0] + reach, extent[0])
        x0, x1 = max(lo_xy[1] - reach, 0), min(hi_xy[1] + reach, extent[1])
        ys, xs = np.arange(y0, y1, spacing), np.arange(x0, x1, spacing)
        grid = np.stack(np.meshgrid(ys, xs, indexing="ij"), axis=-1).reshape(-1, 2)
        # A little jitter stops long straight seams from showing where two spacings meet.
        grid = grid + rng.uniform(-0.18, 0.18, grid.shape) * spacing
        dist, _ = tree.query(grid, distance_upper_bound=far + spacing)
        points.append(grid[(dist >= near) & (dist < far)])
    # The road's own edges, so the cut for the road is sharp exactly where the asphalt ends.
    tangent = np.gradient(road_xy, axis=0)
    tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
    normal = np.column_stack([-tangent[:, 1], tangent[:, 0]])
    for offset in (-(ROAD_HALF_WIDTH + SHOULDER), -ROAD_HALF_WIDTH, 0.0, ROAD_HALF_WIDTH, ROAD_HALF_WIDTH + SHOULDER):
        points.append(road_xy + normal * offset)
    xy = np.clip(np.vstack(points), 0, extent - GRID)

    # Heights: the detailed patch near the road, the island grid elsewhere, blended at the patch edge.
    island_z = sample(h, xy[:, 0] / GRID, xy[:, 1] / GRID, order=1)
    pr = (xy[:, 0] / GRID - patch_lo[0]) * GRID / PATCH
    pc = (xy[:, 1] / GRID - patch_lo[1]) * GRID / PATCH
    inside = (pr >= 0) & (pr <= patch.shape[0] - 1) & (pc >= 0) & (pc <= patch.shape[1] - 1)
    patch_z = sample(patch, np.clip(pr, 0, patch.shape[0] - 1), np.clip(pc, 0, patch.shape[1] - 1), order=1)
    edge = np.minimum.reduce([pr, patch.shape[0] - 1 - pr, pc, patch.shape[1] - 1 - pc]) * PATCH
    weight = np.where(inside, np.clip(edge / 30.0, 0, 1), 0.0)
    z = island_z * (1 - weight) + patch_z * weight

    keep = z > -12.0  # the sea hides everything deeper
    xy, z = xy[keep], z[keep]
    triangles = Delaunay(xy).simplices.astype(np.uint32)
    # Drop triangles that lie wholly under water, and slivers along the outer hull.
    tz = z[triangles]
    txy = xy[triangles]
    longest = np.max(np.linalg.norm(txy - np.roll(txy, 1, axis=1), axis=2), axis=1)
    triangles = triangles[(tz.max(axis=1) > -6.0) & (longest < 400.0)]
    # Delaunay does not promise a winding; make every triangle face up (counter-clockwise seen from above).
    a, b, c = (xy[triangles[:, i]] for i in range(3))
    # In world axes x = east (cols), z = south (rows); up-facing means (b-a) x (c-a) has negative y... check by sign.
    cross = (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0]) - (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1])
    flip = cross < 0
    triangles[flip] = triangles[flip][:, [0, 2, 1]]

    origin = road_xy[0]
    position = np.column_stack([xy[:, 1] - origin[1], z, xy[:, 0] - origin[0]]).astype(np.float32)

    # Smooth normals: each vertex takes the area-weighted average of the triangles around it.
    pa, pb, pc = (position[triangles[:, i]].astype(np.float64) for i in range(3))
    face = np.cross(pb - pa, pc - pa)
    face[face[:, 1] < 0] *= -1  # every triangle faces up
    normal = np.zeros(position.shape, np.float64)
    for i in range(3):
        np.add.at(normal, triangles[:, i], face)
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-9)

    road_distance = tree.query(xy)[0].astype(np.float32)
    log(f"mesh: {len(position):,} vertices, {len(triangles):,} triangles")
    return position, triangles, normal.astype(np.float32), road_distance


# ============================================================================ 5. output


def to_bytes(a: np.ndarray, lo: float, hi: float) -> np.ndarray:
    return np.clip((a - lo) / (hi - lo) * 255.0 + 0.5, 0, 255).astype(np.uint8)


def write_maps(h: np.ndarray, shadow: np.ndarray, sky: np.ndarray, colour: np.ndarray) -> dict:
    """Two images covering the whole island.

    light.png:  R, G = surface normal (east, south components), B = sun shadow, A = sky visibility
    ground.png: R = fresh lava, G = cinder, B = dust, A = height / 1000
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
            to_bytes(resize(shadow), 0, 1),
            to_bytes(resize(sky), 0, 1),
        ]
    )
    Image.fromarray(light, "RGBA").save(OUT / "light.png", compress_level=6)
    ground = np.dstack([to_bytes(resize(colour[..., i]), 0, 1) for i in range(4)])
    Image.fromarray(ground, "RGBA").save(OUT / "ground.png", compress_level=6)
    return {"width": size[0], "height": size[1]}


def write_preview(h: np.ndarray, shadow: np.ndarray, colour: np.ndarray, road: dict) -> None:
    """A top-down picture for checking the result by eye."""
    coarse = h[::2, ::2]
    lava, cinder, dust = colour[..., 0], colour[..., 1], colour[..., 2]
    base = np.array([0.36, 0.31, 0.27])
    rgb = (
        base[None, None, :] * (1 - lava[..., None] * 0.6)
        + cinder[..., None] * np.array([0.22, 0.02, -0.04])
        + dust[..., None] * np.array([0.18, 0.15, 0.10])
    )
    gy, gx = np.gradient(coarse, GRID * 2)
    normal = np.dstack([-gx, np.ones_like(gx), -gy])
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    lit = np.clip(normal @ sun_vector(), 0, 1) * shadow
    rgb = rgb * (0.35 + 1.5 * lit[..., None])
    rgb = np.where((coarse > 0)[..., None], rgb, np.array([0.05, 0.16, 0.24]))
    image = (np.clip(rgb, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)
    for r, c in (road["rc"] / 2).astype(int):
        image[r - 1 : r + 2, c - 1 : c + 2] = (255, 60, 40)
    full = Image.fromarray(image)
    full.resize((full.width // 2, full.height // 2), Image.Resampling.LANCZOS).save(OUT / "preview.png")
    centre = (road["rc"].mean(axis=0) / 2).astype(int)
    half = 260
    full.crop((centre[1] - half, centre[0] - half, centre[1] + half, centre[0] + half)).resize(
        (1040, 1040), Image.Resampling.NEAREST
    ).save(OUT / "preview_road.png")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    island = load_island()
    h = refine(island)
    log(f"island: {h.shape[1] * GRID / 1000:.1f} by {h.shape[0] * GRID / 1000:.1f} km, peak {h.max():.0f} m")
    road = lay_out_road(h)
    h = carve(h, np.zeros(2), GRID, road)
    patch, patch_lo = detail_patch(h, road)
    rocks, blocks = scatter_props(patch, patch_lo, road)
    shadow, sky = bake_light(h)
    colour = bake_colour(h, sky)
    position, triangles, normal, road_distance = build_mesh(h, patch, patch_lo, road)
    maps = write_maps(h, shadow, sky, colour)
    write_preview(h, shadow, colour, road)

    origin = road["rc"][0] * GRID  # metres (south, east) of the world origin within the island
    position.tofile(OUT / "terrain.pos.f32")
    normal.tofile(OUT / "terrain.nrm.f32")
    road_distance.tofile(OUT / "terrain.road.f32")
    triangles.astype(np.uint32).tofile(OUT / "terrain.idx.u32")
    centre = np.column_stack(
        [road["rc"][:, 1] * GRID - origin[1], road["z"], road["rc"][:, 0] * GRID - origin[0]]
    ).astype(np.float32)
    centre.tofile(OUT / "road.xyz.f32")
    rocks.tofile(OUT / "rocks.f32")
    blocks.tofile(OUT / "blocks.f32")

    world = {
        "version": 1,
        "island": {
            # World coordinates of the island's north-west corner, and its size, for mapping the island images.
            "minX": float(-origin[1]),
            "minZ": float(-origin[0]),
            "sizeX": float(h.shape[1] * GRID),
            "sizeZ": float(h.shape[0] * GRID),
            "peakM": float(h.max()),
        },
        "maps": {"light": "light.png", "ground": "ground.png", **maps},
        "terrain": {
            "positions": "terrain.pos.f32",
            "normals": "terrain.nrm.f32",
            "roadDistance": "terrain.road.f32",
            "indices": "terrain.idx.u32",
            "vertexCount": int(len(position)),
            "triangleCount": int(len(triangles)),
        },
        "road": {
            "centreline": "road.xyz.f32",
            "pointCount": int(len(centre)),
            "spacingM": ROAD_STEP,
            "halfWidthM": ROAD_HALF_WIDTH,
            "shoulderM": SHOULDER,
        },
        "props": {
            "rocks": "rocks.f32",
            "rockCount": int(len(rocks)),
            "blocks": "blocks.f32",
            "blockCount": int(len(blocks)),
        },
        "sun": {
            "azimuthDeg": SUN_AZIMUTH_DEG,
            "elevationDeg": SUN_ELEVATION_DEG,
            "direction": [float(v) for v in sun_vector()],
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
