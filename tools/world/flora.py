# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "pillow"]
# ///
"""Decides where the island's plants stand.

Run with `uv run tools/world/flora.py`, after the world has been built. It reads the built world
in client/public/world/ (world.json, the roads, the ground and light maps, the ground itself and
the rocks) and writes two files beside them, changing nothing else:

  flora.json   how many plants, of which kinds, and the layout of the other file
  flora.bin    one record of 20 bytes per plant (see `pack`)

The island is dry. What grows on it is sparse, low and tough, and it grows where there is
something to grow in:

  - nothing on fresh black lava, little on loose cinder, most on old dusty ground;
  - more in hollows and gullies, where dust and what little water there is collect;
  - thinning with height, and almost nothing near the crater rim;
  - iceplant and most of the trees low down, near the sea;
  - grass and succulents in the lee of boulders;
  - in drifts and clumps with bare ground between, never evenly.

And so that it serves the ride: nothing on the asphalt or its shoulder, only grass on the verge,
trees well back from the road, and nothing tall where it would hide the road ahead from a rider
coming round a bend.

The same world always gives the same plants: every choice comes from seeded random numbers.
"""

from __future__ import annotations

import json
import sys
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

Image.MAX_IMAGE_PIXELS = None  # the island's maps are large, and they are our own

HERE = Path(__file__).parent
WORLD = HERE.parent.parent / "client" / "public" / "world"

FORMAT_VERSION = 1
RECORD_BYTES = 20
# A plant's size is stored in one byte: this many steps to one times the model's own size.
SCALE_STEPS = 50
SEED = 2026

# How high a rider's eye is, for working out what a plant would hide.
EYE_M = 1.3
# Sight lines are kept clear this far ahead, in steps.
SIGHT_AHEAD_M = (25.0, 50.0, 75.0, 100.0, 130.0)
SIGHT_EVERY_M = 3.0
SIGHT_SAMPLE_M = 2.5
# Plants shorter than this hide nothing from a rider.
LOW_M = 0.55
# The strip beside the road, from its centreline. Building the road broke the ground there, and the
# asphalt sheds what rain there is onto it: it is the greenest strip on the island, and the one the
# rider passes within arm's reach.
ROADSIDE_M = 16.0


@dataclass(frozen=True)
class Species:
    """One kind of plant and where it likes to be. Names match tools/assets/models.py."""

    name: str
    # Height of the model at its own size, metres, and the sizes it is placed at (times that).
    height_m: float
    size: tuple[float, float]
    # How far across it is at its own size, for keeping sight lines clear.
    radius_m: float
    # Plants per square metre on the best ground, inside one of its drifts.
    per_m2: float
    # Distances from the road's centreline between which it is placed.
    nearest_m: float
    furthest_m: float
    # It grows in clumps: this many plants to a clump on average, spread about this far from its middle.
    clump: float
    spread_m: float
    # What it wants, each a weight on a 0..1 measure of the place.
    dust: float = 1.0
    hollow: float = 0.7
    # 1: only near the sea. -1: not near the sea. 0: does not care.
    coast: float = 0.0
    rocks: float = 0.0
    # Steepest ground it grows on, as 1 - the upward part of the ground's normal.
    steepest: float = 0.3
    # How much the thinning with height is held off: grass and succulents reach higher than trees.
    hardy: float = 0.0
    # How large its drifts are, metres, and how much of the ground they leave bare (0..1).
    drift_m: float = 70.0
    bare: float = 0.55
    # Follows the road: how many times thicker it grows beside it, less one, over 1.6.
    verge: float = 0.0
    # Takes hold in broken lava beside the road: the share of its growth on good ground it keeps there.
    pioneer: float = 0.0


SPECIES = [
    Species("grass-tall", 0.50, (0.7, 1.35), 0.25, 0.238, 5.0, 60.0, 3.0, 0.9, dust=0.8, hollow=0.6, rocks=1.0, steepest=0.4, hardy=0.6, drift_m=60, bare=0.38, verge=2.4, pioneer=0.45),
    Species("grass-low", 0.19, (0.8, 1.5), 0.25, 0.2975, 4.75, 45.0, 4.0, 0.8, dust=0.7, hollow=0.4, rocks=0.8, steepest=0.45, hardy=0.8, drift_m=45, bare=0.33, verge=3.0, pioneer=0.50),
    Species("bush-a", 0.45, (1.3, 2.3), 0.3, 0.064, 6.5, 130.0, 1.8, 1.8, dust=1.0, hollow=0.8, steepest=0.3, hardy=0.3, drift_m=110, bare=0.43, verge=0.7),
    Species("bush-b", 0.42, (1.2, 2.1), 0.25, 0.064, 6.2, 130.0, 1.8, 1.6, dust=1.0, hollow=0.6, steepest=0.35, hardy=0.4, drift_m=90, bare=0.43, verge=0.7),
    Species("succulent-a", 0.15, (1.5, 2.7), 0.25, 0.048, 5.6, 55.0, 2.2, 0.9, dust=0.5, hollow=0.2, rocks=1.4, steepest=0.5, hardy=0.9, drift_m=50, bare=0.48, verge=0.8, pioneer=0.55),
    Species("succulent-b", 0.18, (1.4, 2.4), 0.2, 0.0442, 5.6, 55.0, 2.0, 0.8, dust=0.5, hollow=0.2, rocks=1.4, steepest=0.5, hardy=0.9, drift_m=40, bare=0.48, verge=0.8, pioneer=0.55),
    Species("iceplant", 0.08, (2.2, 3.8), 0.3, 0.098, 5.3, 50.0, 4.0, 0.9, dust=0.6, hollow=0.0, coast=1.0, steepest=0.25, drift_m=55, bare=0.48),
    Species("branch", 0.44, (0.9, 1.5), 0.2, 0.006, 6.0, 60.0, 1.0, 1.0, dust=0.6, hollow=1.0, steepest=0.3, hardy=0.2, drift_m=80, bare=0.38),
    Species("shrub", 0.73, (1.1, 1.7), 0.45, 0.0119, 7.5, 160.0, 1.5, 2.5, dust=0.9, hollow=1.6, steepest=0.25, drift_m=120, bare=0.48),
    Species("tree-leafy", 1.41, (1.7, 2.5), 1.6, 0.0028, 11.0, 600.0, 1.6, 7.0, dust=0.8, hollow=2.2, coast=0.5, steepest=0.22, drift_m=220, bare=0.48),
    Species("tree-quiver", 1.42, (1.6, 2.6), 1.0, 0.0014, 12.0, 600.0, 1.3, 9.0, dust=0.5, hollow=0.6, coast=-0.2, steepest=0.3, hardy=0.3, drift_m=260, bare=0.50),
]


def log(message: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)


def smoothstep(lo: float, hi: float, value: np.ndarray) -> np.ndarray:
    t = np.clip((np.asarray(value, np.float64) - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------------------------ noise


def lattice(ix: np.ndarray, iz: np.ndarray, seed: int) -> np.ndarray:
    """A number from 0 to 1 for every whole-numbered point, the same every time."""
    with np.errstate(over="ignore"):
        h = (ix.astype(np.int64) * 374761393 + iz.astype(np.int64) * 668265263 + seed * 1442695041) & 0xFFFFFFFF
        h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
        h = h ^ (h >> 16)
    return (h & 0xFFFFFF) / float(0x1000000)


def value_noise(x: np.ndarray, z: np.ndarray, cell_m: float, seed: int) -> np.ndarray:
    """Smooth noise, 0 to 1, with lumps about `cell_m` across."""
    fx, fz = x / cell_m, z / cell_m
    ix, iz = np.floor(fx), np.floor(fz)
    tx, tz = fx - ix, fz - iz
    sx, sz = tx * tx * (3 - 2 * tx), tz * tz * (3 - 2 * tz)
    ix, iz = ix.astype(np.int64), iz.astype(np.int64)
    top = lattice(ix, iz, seed) * (1 - sx) + lattice(ix + 1, iz, seed) * sx
    bottom = lattice(ix, iz + 1, seed) * (1 - sx) + lattice(ix + 1, iz + 1, seed) * sx
    return top * (1 - sz) + bottom * sz


def drifts(x: np.ndarray, z: np.ndarray, species: Species, seed: int) -> np.ndarray:
    """Where a kind's drifts lie: 1 in the thick of one, 0 on the bare ground between them."""
    field = value_noise(x, z, species.drift_m, seed) * 0.65 + value_noise(x, z, species.drift_m * 0.37, seed + 1) * 0.35
    # Noise like this sits mostly between 0.3 and 0.7; `bare` is where in that the growth starts.
    start = 0.3 + 0.4 * species.bare
    return smoothstep(start, start + 0.16, field)


def shader_noise() -> np.ndarray:
    """The red channel of the noise texture the game's shaders read (client/src/world/noise.ts), 0..1.

    The ground shader paints dark tongues of young lava from it, as well as from the baked map.
    Plants must keep off those too, so the same numbers are made here the same way.
    """
    size, repeat = 512, 64
    cells_list = []
    cells = repeat
    while cells <= size:
        cells_list.append(cells)
        cells *= 2
    # The generator in noise.ts, step by step: a 32-bit linear congruential one.
    count = sum(c * c for c in cells_list)
    values = np.empty(count, np.float64)
    seed = 20261115
    for i in range(count):
        seed = (seed * 1664525 + 1013904223) & 0xFFFFFFFF
        values[i] = seed
    values = (values / 4294967296.0).astype(np.float32).astype(np.float64)
    sums = np.zeros((size, size), np.float64)
    amplitude = 0.5
    at = 0
    for cells in cells_list:
        grid = values[at : at + cells * cells].reshape(cells, cells)
        at += cells * cells
        f = np.arange(size) * (cells / size)
        i0 = np.floor(f).astype(np.int64)
        t = f - i0
        s = t * t * (3 - 2 * t)
        i1 = (i0 + 1) % cells
        i0 = i0 % cells
        top = grid[i0][:, i0] * (1 - s)[None, :] + grid[i0][:, i1] * s[None, :]
        bottom = grid[i1][:, i0] * (1 - s)[None, :] + grid[i1][:, i1] * s[None, :]
        sums += (top * (1 - s)[:, None] + bottom * s[:, None]) * amplitude
        amplitude *= 0.5
    return np.round(np.minimum(sums * 255, 255)) / 255


def shader_fbm(noise: np.ndarray, px: np.ndarray, pz: np.ndarray) -> np.ndarray:
    """What the shaders' `fbm(p)` returns: the noise texture read smoothly, repeating every 64 units."""
    size = noise.shape[0]
    x = px / 64.0 * size - 0.5
    y = pz / 64.0 * size - 0.5
    x0, y0 = np.floor(x), np.floor(y)
    tx, ty = x - x0, y - y0
    x0, y0 = x0.astype(np.int64) % size, y0.astype(np.int64) % size
    x1, y1 = (x0 + 1) % size, (y0 + 1) % size
    top = noise[y0, x0] * (1 - tx) + noise[y0, x1] * tx
    bottom = noise[y1, x0] * (1 - tx) + noise[y1, x1] * tx
    return top * (1 - ty) + bottom * ty


# ------------------------------------------------------------------------------------ the built world


class Ground:
    """The ground's own triangles: height and slope at any point, exactly as the game draws it."""

    def __init__(self, position: np.ndarray, triangles: np.ndarray) -> None:
        self.position = position.astype(np.float64)
        self.triangles = triangles
        corners = self.position[triangles]
        self.tree = cKDTree(corners[:, :, [0, 2]].mean(axis=1))

    def at(self, x: np.ndarray, z: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Height and unit normal of the ground under each point. Points off the ground get NaN."""
        x, z = np.asarray(x, np.float64), np.asarray(z, np.float64)
        height = np.full(len(x), np.nan)
        normal = np.tile(np.array([0.0, 1.0, 0.0]), (len(x), 1))
        todo = np.arange(len(x))
        # The triangle a point lies in is nearly always one of the few whose middles are nearest.
        # Where small triangles meet large ones it may not be, so look further for the stragglers.
        for near in (8, 40):
            if len(todo) == 0:
                break
            near = min(near, len(self.triangles))
            for start in range(0, len(todo), 200_000):
                chunk = todo[start : start + 200_000]
                _, candidates = self.tree.query(np.column_stack([x[chunk], z[chunk]]), k=near)
                candidates = candidates.reshape(len(chunk), -1)
                tri = self.position[self.triangles[candidates]]  # (n, near, 3 corners, xyz)
                ax, az = tri[:, :, 0, 0], tri[:, :, 0, 2]
                bx, bz = tri[:, :, 1, 0] - ax, tri[:, :, 1, 2] - az
                cx, cz = tri[:, :, 2, 0] - ax, tri[:, :, 2, 2] - az
                px, pz = x[chunk][:, None] - ax, z[chunk][:, None] - az
                det = bx * cz - cx * bz
                det = np.where(np.abs(det) < 1e-12, 1e-12, det)
                u = (px * cz - cx * pz) / det
                v = (bx * pz - px * bz) / det
                inside = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6)
                found = inside.any(axis=1)
                pick = inside.argmax(axis=1)
                rows = np.arange(len(chunk))
                a, b, c = (tri[rows, pick, i] for i in range(3))
                uu, vv = u[rows, pick], v[rows, pick]
                y = a[:, 1] + (b[:, 1] - a[:, 1]) * uu + (c[:, 1] - a[:, 1]) * vv
                n = np.cross(b - a, c - a)
                n *= np.sign(n[:, 1:2]) + (n[:, 1:2] == 0)
                n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
                height[chunk[found]] = y[found]
                normal[chunk[found]] = n[found]
            todo = todo[np.isnan(height[todo])]
        return height, normal


@dataclass
class World:
    info: dict
    routes: list[np.ndarray]  # x, y, z per point
    closed: list[bool]
    ground_map: np.ndarray  # (h, w, 4) 0..1: lava, cinder, dust, height / 1000
    light_map: np.ndarray  # (h, w, 4) 0..1: normal east, normal south, -, sky visibility
    ground: Ground
    rocks: np.ndarray  # x, y, z, size, ...


def load_world(folder: Path = WORLD) -> World:
    info = json.loads((folder / "world.json").read_text())
    routes = [np.fromfile(folder / route["centreline"], np.float32).reshape(-1, 3).astype(np.float64) for route in info["routes"]]
    log("reading the island's maps")
    ground_map = np.asarray(Image.open(folder / info["maps"]["ground"]).convert("RGBA"), np.float32) / 255
    light_map = np.asarray(Image.open(folder / info["maps"]["light"]).convert("RGBA"), np.float32) / 255
    log("reading the ground")
    position = np.fromfile(folder / info["terrain"]["positions"], np.float32).reshape(-1, 3)
    triangles = np.fromfile(folder / info["terrain"]["indices"], np.uint32).reshape(-1, 3)
    props = info.get("props")
    rocks = np.fromfile(folder / props["rocks"], np.float32).reshape(-1, 8) if props else np.zeros((0, 8), np.float32)
    return World(info, routes, [route["closed"] for route in info["routes"]], ground_map, light_map, Ground(position, triangles), rocks)


def read_map(image: np.ndarray, info: dict, x: np.ndarray, z: np.ndarray) -> np.ndarray:
    """An island map at world positions, read smoothly. Rows run south from the island's north edge."""
    island = info["island"]
    height, width = image.shape[:2]
    col = (x - island["minX"]) / island["sizeX"] * width - 0.5
    row = (z - island["minZ"]) / island["sizeZ"] * height - 0.5
    return np.stack([ndi.map_coordinates(image[..., c], [row, col], order=1, mode="nearest") for c in range(image.shape[2])], axis=-1)


# ------------------------------------------------------------------------------------ the rules


def growth(species: Species, place: dict[str, np.ndarray]) -> np.ndarray:
    """How well a kind grows at each place, 0 (never) to about 1 (as thick as it gets), before clumping.

    `place` holds, per point: lava, cinder, dust, hollow, slope (all 0..1), height_m, road_m, rock (0..1).
    """
    roadside = smoothstep(ROADSIDE_M, 6.0, place["road_m"])
    # Fresh lava is bare, but for the pioneers in the broken strip beside the road.
    bare_lava = smoothstep(0.18, 0.5, place["lava"]) * (1 - species.pioneer * roadside)
    soil = 0.1 + species.dust * place["dust"] + species.hollow * place["hollow"]
    soil = soil / (0.1 + species.dust + species.hollow * 0.5)
    # The strip holds dust of its own, whatever the ground it was cut through.
    soil = np.maximum(soil, 1.2 * species.pioneer * roadside)
    # Thinning with height: gone by the rim, though the hardiest hang on in ones and twos.
    high = np.clip(1 - (place["height_m"] - 60) / 500, 0, 1) ** 1.6
    high = high + species.hardy * (0.045 - high) * smoothstep(250, 560, place["height_m"])
    near_sea = smoothstep(150, 35, place["height_m"])
    coast = 1 + species.coast * (near_sea - 1) if species.coast >= 0 else 1 + species.coast * near_sea
    slope = 1 - smoothstep(species.steepest * 0.6, species.steepest, place["slope"])
    sheltered = 1 + species.rocks * 2.2 * place["rock"]
    # What grows along the verge is thickest in its first few metres, where the road sheds its rain.
    verge = 1 + species.verge * 1.6 * roadside
    # Further out there is less of everything: nobody sees it, and the eye should be drawn to the road.
    far = 1 - 0.65 * smoothstep(species.furthest_m * 0.35, species.furthest_m, place["road_m"])
    allowed = (place["road_m"] >= species.nearest_m) & (place["road_m"] <= species.furthest_m)
    grown = np.clip(soil, 0, 1.3) * (1 - bare_lava) * (1 - 0.7 * place["cinder"]) * np.clip(high, 0, 1) * np.clip(coast, 0, 1) * slope * sheltered * verge * far
    return np.where(allowed, grown, 0.0)


def sight_chords(route: np.ndarray, closed: bool, spacing_m: float = 1.0) -> tuple[np.ndarray, np.ndarray]:
    """Points on the straight lines from the road to the road further on, and each point's height on that line.

    A rider at one end of such a line looks along it to the road ahead. Points within the road's
    own width of the line's start are left out: nothing grows on the road anyway.
    Returns positions (n, 2: x, z) and the height of the eye's line there (n,).
    """
    count = len(route)
    step = max(int(round(SIGHT_EVERY_M / spacing_m)), 1)
    starts = np.arange(0, count, step)
    points, heights = [], []
    for ahead_m in SIGHT_AHEAD_M:
        ahead = int(round(ahead_m / spacing_m))
        ends = starts + ahead
        ok = np.ones(len(starts), bool) if closed else ends < count
        a, b = route[starts[ok]], route[ends[ok] % count]
        for t in np.arange(SIGHT_SAMPLE_M, ahead_m, SIGHT_SAMPLE_M) / ahead_m:
            p = a + (b - a) * t
            points.append(p[:, [0, 2]])
            heights.append(p[:, 1] + EYE_M)
    return np.vstack(points), np.concatenate(heights)


def hides_road(
    x: np.ndarray, z: np.ndarray, top_m: np.ndarray, radius_m: np.ndarray, chord_tree: cKDTree, chord_height: np.ndarray, ground_m: np.ndarray
) -> np.ndarray:
    """True for each plant that would stand in a rider's line of sight to the road ahead.

    `top_m` is the plant's height above its foot, `ground_m` the height of the ground at its foot.
    A plant hides the road if it stands within its own breadth of a sight line and reaches up to
    it. Where the ground itself already rises above the line, the hill hides the road and the
    plant makes no difference.
    """
    hides = np.zeros(len(x), bool)
    reach = float(radius_m.max()) + 1.0 if len(x) else 0.0
    for i, near in enumerate(chord_tree.query_ball_point(np.column_stack([x, z]), reach)):
        if not near:
            continue
        near = np.asarray(near)
        gap = np.hypot(chord_tree.data[near, 0] - x[i], chord_tree.data[near, 1] - z[i])
        line = chord_height[near][gap <= radius_m[i] + 1.0]
        if len(line) == 0:
            continue
        clearance = line - ground_m[i]
        hides[i] = bool(np.any((clearance > -0.5) & (top_m[i] > clearance - 0.3)))
    return hides


def candidates(road_tree: cKDTree, species: Species, bounds: tuple[float, float, float, float], rng: np.random.Generator) -> dict[str, np.ndarray]:
    """Places to try for one kind, in clumps: wherever a road is in reach, clumps are thrown down at
    random, and each is a handful of places scattered about its middle.

    Returns, per place: x, z, the distance to the nearest road's centreline, the number of its
    clump, and the x and z of the clump's middle.
    """
    min_x, min_z, max_x, max_z = bounds
    # Coarse squares first, so clumps are only thrown where a road is in reach.
    coarse = max(species.furthest_m / 3, 16.0)
    gx, gz = np.meshgrid(np.arange(min_x, max_x, coarse), np.arange(min_z, max_z, coarse))
    gx, gz = gx.ravel(), gz.ravel()
    reach, _ = road_tree.query(np.column_stack([gx + coarse / 2, gz + coarse / 2]), distance_upper_bound=species.furthest_m + coarse)
    gx, gz = gx[np.isfinite(reach)], gz[np.isfinite(reach)]
    # One clump to try for every patch of ground a clump covers.
    per_square = (coarse / species.spread_m) ** 2 / 4
    count = rng.poisson(per_square, len(gx))
    square = np.repeat(np.arange(len(gx)), count)
    middle_x = gx[square] + rng.uniform(0, coarse, len(square))
    middle_z = gz[square] + rng.uniform(0, coarse, len(square))
    members = 1 + rng.poisson(max(species.clump - 1, 0), len(square))
    clump = np.repeat(np.arange(len(square)), members)
    # The first of each clump stands at its middle; the others are scattered round it.
    first = np.r_[True, clump[1:] != clump[:-1]]
    x = middle_x[clump] + np.where(first, 0, rng.normal(0, species.spread_m, len(clump)))
    z = middle_z[clump] + np.where(first, 0, rng.normal(0, species.spread_m, len(clump)))
    road_m, _ = road_tree.query(np.column_stack([x, z]), distance_upper_bound=species.furthest_m)
    keep = np.isfinite(road_m) & (road_m >= species.nearest_m)
    return {"x": x[keep], "z": z[keep], "road_m": road_m[keep], "clump": clump[keep], "middle_x": middle_x[clump][keep], "middle_z": middle_z[clump][keep]}


def clump_chance(species: Species) -> float:
    """The chance a tried clump is kept on the best ground, so that drifts hold `per_m2` plants to the square metre."""
    return min(species.per_m2 * 4 * species.spread_m**2 / species.clump, 1.0)


def describe(world: World, noise: np.ndarray, rock_tree: cKDTree | None, rock_size: np.ndarray, x: np.ndarray, z: np.ndarray, road_m: np.ndarray) -> dict[str, np.ndarray]:
    """Everything `growth` wants to know about each place, read from the island's maps."""
    ground = read_map(world.ground_map, world.info, x, z)
    light = read_map(world.light_map, world.info, x, z)
    # The dark tongues of young lava, as the ground shader paints them (TERRAIN_FRAGMENT, "flows").
    flows = np.clip(ground[:, 0] * 1.2 + smoothstep(0.52, 0.68, shader_fbm(noise, x * 0.0019 + 3.0, z * 0.0019 + 3.0)) * 0.8, 0, 1)
    east, south = light[:, 0] * 2 - 1, light[:, 1] * 2 - 1
    up = np.sqrt(np.maximum(1 - east * east - south * south, 0.02))
    rock = np.zeros(len(x))
    if rock_tree is not None and len(x):
        gap, index = rock_tree.query(np.column_stack([x, z]), distance_upper_bound=4.0)
        found = np.isfinite(gap)
        size = rock_size[index[found]]
        # In the lee of a boulder: from its edge out to a couple of times its size. Inside it, nothing grows (-1).
        rock[found] = np.where(gap[found] < size * 0.8, -1.0, np.clip(1 - (gap[found] - size * 0.8) / (size * 1.8), 0, 1))
    return {
        "lava": flows,
        "cinder": ground[:, 1],
        "dust": ground[:, 2],
        "hollow": np.clip((0.93 - light[:, 3]) / 0.28, 0, 1),
        "slope": 1 - up,
        "height_m": ground[:, 3] * 1000,
        "road_m": road_m,
        "rock": rock,
    }


def pack(x: np.ndarray, y: np.ndarray, z: np.ndarray, kind: np.ndarray, turn: np.ndarray, scale: np.ndarray, seed: np.ndarray, normal: np.ndarray, lush: np.ndarray) -> bytes:
    """One record per plant, 20 bytes, little-endian:

    float32 x, y, z     where its foot is, in the world's metres
    uint8   kind        an index into "kinds" in flora.json
    uint8   turn        which way it faces: 0..255 is once round
    uint8   scale       its size: this / 50 times the model's own
    uint8   seed        0..255, for telling one from the next (colour, how it moves in the wind)
    int8    nx, nz      the ground's normal under it, east and south parts, times 127
    uint8   lush        0 parched to 255 as green as the island gets
    uint8   (unused)
    """
    record = np.zeros(
        len(x),
        dtype=[("p", "<f4", 3), ("kind", "u1"), ("turn", "u1"), ("scale", "u1"), ("seed", "u1"), ("nx", "i1"), ("nz", "i1"), ("lush", "u1"), ("pad", "u1")],
    )
    assert record.dtype.itemsize == RECORD_BYTES
    record["p"] = np.column_stack([x, y, z])
    record["kind"] = kind
    record["turn"] = np.round(turn / (2 * np.pi) * 256).astype(np.int64) % 256
    record["scale"] = np.clip(np.round(scale * SCALE_STEPS), 1, 255)
    record["seed"] = seed
    record["nx"] = np.clip(np.round(normal[:, 0] * 127), -127, 127)
    record["nz"] = np.clip(np.round(normal[:, 2] * 127), -127, 127)
    record["lush"] = np.clip(np.round(lush * 255), 0, 255)
    return record.tobytes()


def place_plants(world: World) -> dict[str, np.ndarray]:
    """Every plant on the island, as arrays with one entry per plant."""
    road_points = np.vstack([route[:, [0, 2]] for route in world.routes])
    road_tree = cKDTree(road_points)
    island = world.info["island"]
    reach = max(species.furthest_m for species in SPECIES)
    bounds = (
        max(island["minX"], road_points[:, 0].min() - reach),
        max(island["minZ"], road_points[:, 1].min() - reach),
        min(island["minX"] + island["sizeX"], road_points[:, 0].max() + reach),
        min(island["minZ"] + island["sizeZ"], road_points[:, 1].max() + reach),
    )
    noise = shader_noise()
    big = world.rocks[world.rocks[:, 3] > 0.3]
    rock_tree = cKDTree(big[:, [0, 2]]) if len(big) else None
    rock_size = big[:, 3].astype(np.float64)

    log("working out what the roads must see")
    chords, chord_height = [], []
    for route, closed, route_info in zip(world.routes, world.closed, world.info["routes"]):
        points, heights = sight_chords(route, closed, route_info["spacingM"])
        chords.append(points)
        chord_height.append(heights)
    chords, chord_height = np.vstack(chords), np.concatenate(chord_height)
    # Only the parts of a line that leave the road matter: on a straight they all lie on the asphalt.
    off_road = road_tree.query(chords)[0] > world.info["road"]["halfWidthM"] + 0.5
    chords, chord_height = chords[off_road], chord_height[off_road]
    chord_tree = cKDTree(chords)

    out: dict[str, list[np.ndarray]] = {key: [] for key in ("x", "y", "z", "kind", "turn", "scale", "seed", "normal", "lush")}
    trunks: list[np.ndarray] = []
    # Largest first, so that small plants can keep clear of the trunks of trees.
    order = sorted(range(len(SPECIES)), key=lambda i: -SPECIES[i].height_m * SPECIES[i].size[1])
    for index in order:
        species = SPECIES[index]
        rng = np.random.default_rng([SEED, index])
        tried = candidates(road_tree, species, bounds, rng)
        x, z = tried["x"], tried["z"]
        place = describe(world, noise, rock_tree, rock_size, x, z, tried["road_m"])
        # A clump lives or dies as one: one throw of the dice for all of it, against how well the
        # kind grows where each plant would stand and whether the clump lies in one of its drifts.
        pattern = drifts(tried["middle_x"], tried["middle_z"], species, SEED + index * 10)
        # Drifts leave half the island bare; beside the road, what follows the road is never quite absent.
        pattern = np.maximum(pattern, 0.4 * min(species.verge, 1.0) * smoothstep(ROADSIDE_M, 6.0, place["road_m"]))
        grown = growth(species, place) * pattern
        grown = np.where(place["rock"] < 0, 0.0, grown)
        dice = rng.uniform(0, 1, int(tried["clump"].max()) + 1 if len(x) else 0)
        keep = dice[tried["clump"]] < grown * clump_chance(species)
        x, z = x[keep], z[keep]
        place = {key: value[keep] for key, value in place.items()}
        grown = grown[keep]

        y, normal = world.ground.at(x, z)
        # Bigger where it grows well; no two the same.
        size = species.size[0] + (species.size[1] - species.size[0]) * np.clip(rng.uniform(0, 1, len(x)) * 0.7 + np.clip(grown, 0, 1) * 0.3, 0, 1)
        ok = np.isfinite(y) & (y > 3.0)
        if species.height_m * species.size[1] > LOW_M:
            ok &= ~hides_road(x, z, species.height_m * size, species.radius_m * size, chord_tree, chord_height, np.nan_to_num(y))
        if trunks and species.height_m * species.size[1] < 1.5:
            ok &= cKDTree(np.vstack(trunks)).query(np.column_stack([x, z]))[0] > 0.9
        x, y, z, normal, size = x[ok], y[ok], z[ok], normal[ok], size[ok]
        place = {key: value[ok] for key, value in place.items()}
        if species.height_m * species.size[0] >= 1.5:
            trunks.append(np.column_stack([x, z]))

        out["x"].append(x)
        # Sunk a little into the ground, more on a slope, so no downhill edge hangs in the air.
        out["y"].append(y - (0.015 + 0.25 * (1 - normal[:, 1])) * size * min(species.radius_m * 2, 1.0))
        out["z"].append(z)
        out["kind"].append(np.full(len(x), index, np.int64))
        out["turn"].append(rng.uniform(0, 2 * np.pi, len(x)))
        out["scale"].append(size)
        out["seed"].append(rng.integers(0, 256, len(x)))
        out["normal"].append(normal)
        # Greenest in the hollows and low down; parched on open high ground.
        out["lush"].append(np.clip(0.2 + 0.6 * place["hollow"] + 0.3 * place["dust"] - place["height_m"] / 900 + rng.uniform(-0.15, 0.15, len(x)), 0, 1))
        log(f"  {species.name}: {len(x):,}")
    return {key: np.concatenate(values) for key, values in out.items()}


def main() -> None:
    folder = Path(sys.argv[sys.argv.index("--world") + 1]) if "--world" in sys.argv else WORLD
    world = load_world(folder)
    log("placing plants")
    plants = place_plants(world)
    blob = pack(**plants)
    (folder / "flora.bin").write_bytes(blob)
    counts = np.bincount(plants["kind"], minlength=len(SPECIES))
    summary = {
        "version": FORMAT_VERSION,
        "file": "flora.bin",
        "count": int(len(plants["x"])),
        "recordBytes": RECORD_BYTES,
        "scaleSteps": SCALE_STEPS,
        "kinds": [species.name for species in SPECIES],
        "counts": {species.name: int(counts[i]) for i, species in enumerate(SPECIES)},
    }
    (folder / "flora.json").write_text(json.dumps(summary, indent=2) + "\n")
    log(f"done: {len(plants['x']):,} plants, {len(blob) / 1e6:.1f} MB, in {folder}")


if __name__ == "__main__":
    main()
