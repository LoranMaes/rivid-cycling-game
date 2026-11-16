# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "pillow", "meshoptimizer==0.2.30a0"]
# ///
"""Downloads the scanned plants the island grows and turns them into what the game draws.

Run with `uv run tools/assets/models.py`. Output goes to client/public/assets/flora/.
Everything comes from Poly Haven and is CC0. Each asset is listed in docs/licenses.md.
The libraries used are all permissive: numpy and scipy (BSD), Pillow (MIT-CMU), meshoptimizer (MIT;
its Python wrapper is built from source on first run, which needs a C++ compiler).

The scans are far too heavy to draw by the hundred (a single shrub is tens of thousands of
triangles), so each plant is written twice:

  near    the scan itself, thinned to a few hundred or a few thousand triangles. Solid plants
          (succulents, a trunk) have their edges collapsed. Leafy plants are thinned the way
          foliage is: every leaf is brought down to the two or three triangles its picture needs,
          the smallest twigs go, and only if that is still too much are leaves dropped and the
          ones kept made larger, so the plant covers as much as before. Grass is put together
          here, a tuft from a couple of dozen of the scan's single sprigs.
  far     three flat pictures of the full scan: from two sides and from above. The game stands
          the two side views up crossed and lays the third flat. They are made here by
          scattering a few million points over the scan and keeping the nearest at every pixel,
          which needs no graphics card and gives the same picture on any machine.

Written:
  flora.json            what follows, and where each plant's parts are
  models.bin            the near shapes: positions, normals, texture coordinates, triangles
  leaves-N.jpg          the colour of each scan's own texture, one per scan used
  leaves-N-alpha.png    where that texture is leaf and where it is nothing
  cards.png             the far pictures of every plant, side by side

`--sheet PATH` also writes a picture of every near shape, for checking them by eye.
"""

from __future__ import annotations

import json
import sys
import time
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

import meshoptimizer
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

HERE = Path(__file__).parent
CACHE = HERE / "cache" / "models"
OUT = HERE.parent.parent / "client" / "public" / "assets" / "flora"
API = "https://api.polyhaven.com"
HEADERS = {"User-Agent": "cycling-game-asset-fetch/0.1"}

FORMAT_VERSION = 1
RESOLUTION = "1k"
# The scans' own textures are kept at this size. A plant is never seen from closer than the
# road's edge, three metres or so, where this is about one texel to a pixel.
LAYER_SIZE = 1024
CARD_ATLAS_WIDTH = 1024
# The far pictures are made this many times larger than they are kept, then shrunk, so that the
# edge of a leaf is a soft edge and not a staircase.
CARD_OVERSAMPLE = 3


@dataclass
class Kind:
    """One plant the game can place."""

    name: str
    source: str
    # The scan's parts that make up this plant. Most scans hold several plants side by side.
    nodes: list[str]
    # Triangles the near shape may have.
    budget: int
    # "leaves": simplify each leaf, drop the smallest twigs (see `thin_leaves`). "solid": collapse edges. "tuft": see `tuft`.
    method: str
    # Pixels the far picture gets for every metre of the plant.
    card_px_per_m: float
    # For a tuft of grass, made here from single sprigs: how many, how far out, how large.
    tuft: dict = field(default_factory=dict)
    # Darken the inside of the plant, where leaves shade each other. Not for a trunk with a crown.
    shade_inside: bool = True


KINDS = [
    Kind(
        "grass-tall",
        "grass_bermuda_01",
        ["medium_a", "medium_c", "medium_d", "medium_e", "medium_f", "seedling_a", "seedling_b", "seedling_d"],
        700,
        "tuft",
        330,
        tuft={"sprigs": 16, "radius_m": 0.11, "scale": (2.6, 3.8), "lean_deg": (4, 30), "seed": 3},
    ),
    Kind(
        "grass-low",
        "grass_bermuda_01",
        ["medium_b", "medium_c", "medium_e", "small_b", "small_c", "small_e", "small_f", "dead_a", "dead_b", "flattened_a"],
        420,
        "tuft",
        400,
        tuft={"sprigs": 26, "radius_m": 0.1, "scale": (2.0, 3.0), "lean_deg": (10, 48), "seed": 8},
    ),
    Kind("bush-a", "wild_rooibos_bush", ["wild_rooibos_bush_c"], 1500, "leaves", 300),
    Kind("bush-b", "wild_rooibos_bush", ["wild_rooibos_bush_d"], 1100, "leaves", 300),
    Kind("succulent-a", "cheiridopsis_succulent", ["cheiridopsis_succulent_b_LOD0"], 900, "solid", 420),
    Kind("succulent-b", "cheiridopsis_succulent", ["cheiridopsis_succulent_a_LOD0"], 650, "solid", 420),
    Kind("iceplant", "crystalline_iceplant", ["crystalline_iceplant_a_LOD0"], 520, "solid", 380),
    Kind("branch", "dead_quiver_branch_01", ["dead_quiver_branch_01"], 420, "solid", 300, shade_inside=False),
    Kind("shrub", "searsia_lucida", ["searsia_lucida_e_LOD0"], 3400, "leaves", 170),
    Kind("tree-leafy", "searsia_lucida", ["searsia_lucida_d_LOD0"], 9000, "leaves", 150),
    Kind("tree-quiver", "quiver_tree_02", ["quiver_tree_02"], 4200, "solid", 150, shade_inside=False),
]


def log(message: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)


# ------------------------------------------------------------------------------------ downloading


def read_url(url: str) -> bytes:
    request = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(request) as response:
        return response.read()


def fetch(url: str, path: Path) -> Path:
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        log(f"downloading {url.rsplit('/', 1)[-1]}")
        path.write_bytes(read_url(url))
    return path


def download(source: str) -> Path:
    """Fetches one scan (the glTF file, its geometry and its textures) and returns its folder."""
    folder = CACHE / source / RESOLUTION
    listing_path = CACHE / source / "files.json"
    if not listing_path.exists():
        listing_path.parent.mkdir(parents=True, exist_ok=True)
        listing_path.write_bytes(read_url(f"{API}/files/{source}"))
    listing = json.loads(listing_path.read_text())
    entry = listing["gltf"][RESOLUTION]["gltf"]
    fetch(entry["url"], folder / f"{source}_{RESOLUTION}.gltf")
    for name, part in entry["include"].items():
        fetch(part["url"], folder / name)
    # Where the texture is leaf and where it is nothing is not part of the glTF download.
    if "Alpha" in listing:
        fetch(listing["Alpha"][RESOLUTION]["png"]["url"], folder / "textures" / f"{source}_alpha_{RESOLUTION}.png")
    return folder


# ------------------------------------------------------------------------------------ reading glTF

COMPONENT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


@dataclass
class Mesh:
    """Triangles with what each corner needs. `material` is one name per triangle."""

    position: np.ndarray  # (n, 3) metres, y up
    normal: np.ndarray  # (n, 3)
    uv: np.ndarray  # (n, 2), v down from the top of the image
    triangles: np.ndarray  # (m, 3) indices
    material: np.ndarray  # (m,) names

    def copy(self) -> "Mesh":
        return Mesh(self.position.copy(), self.normal.copy(), self.uv.copy(), self.triangles.copy(), self.material.copy())


def read_gltf(folder: Path, source: str) -> dict[str, Mesh]:
    """Every part of a scan by name, turned and scaled as the file says but not moved: each part
    is modelled standing on its own origin, and the file only lays them out side by side."""
    document = json.loads((folder / f"{source}_{RESOLUTION}.gltf").read_text())
    buffers = [(folder / buffer["uri"]).read_bytes() for buffer in document["buffers"]]

    def accessor(index: int) -> np.ndarray:
        info = document["accessors"][index]
        view = document["bufferViews"][info["bufferView"]]
        dtype = np.dtype(COMPONENT[info["componentType"]])
        width = WIDTH[info["type"]]
        start = view.get("byteOffset", 0) + info.get("byteOffset", 0)
        stride = view.get("byteStride") or dtype.itemsize * width
        raw = np.frombuffer(buffers[view["buffer"]], np.uint8, offset=start, count=stride * (info["count"] - 1) + dtype.itemsize * width)
        if stride == dtype.itemsize * width:
            values = raw.view(dtype).reshape(info["count"], width)
        else:
            rows = np.lib.stride_tricks.as_strided(raw, (info["count"], dtype.itemsize * width), (stride, 1))
            values = np.ascontiguousarray(rows).view(dtype).reshape(info["count"], width)
        if info.get("normalized"):
            values = values.astype(np.float64) / np.iinfo(dtype).max
        return values

    materials = [material.get("name", "") for material in document.get("materials", [])]
    parts: dict[str, Mesh] = {}
    for node in document["nodes"]:
        if "mesh" not in node:
            continue
        position, normal, uv, triangles, material = [], [], [], [], []
        first = 0
        for primitive in document["meshes"][node["mesh"]]["primitives"]:
            attributes = primitive["attributes"]
            p = accessor(attributes["POSITION"]).astype(np.float64)
            position.append(p)
            normal.append(accessor(attributes["NORMAL"]).astype(np.float64))
            uv.append(accessor(attributes["TEXCOORD_0"]).astype(np.float64))
            index = accessor(primitive["indices"]).reshape(-1, 3).astype(np.int64) + first
            triangles.append(index)
            material.append(np.full(len(index), materials[primitive.get("material", 0)] if materials else ""))
            first += len(p)
        mesh = Mesh(np.vstack(position), np.vstack(normal), np.vstack(uv), np.vstack(triangles), np.concatenate(material))
        if "scale" in node:
            mesh.position = mesh.position * np.array(node["scale"])
        if "rotation" in node:
            x, y, z, w = node["rotation"]
            turn = np.array(
                [
                    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
                ]
            )
            mesh.position = mesh.position @ turn.T
            mesh.normal = mesh.normal @ turn.T
        parts[node["name"]] = mesh
    return parts


# ------------------------------------------------------------------------------------ textures


@dataclass
class Textures:
    colour: np.ndarray  # (h, w, 3) 0..1, as stored (sRGB)
    alpha: np.ndarray  # (h, w) 0..1
    occlusion: np.ndarray  # (h, w) 0..1
    roughness: np.ndarray  # (h, w) 0..1


def read_textures(folder: Path, source: str) -> Textures:
    textures = folder / "textures"
    colour = np.asarray(Image.open(textures / f"{source}_diff_{RESOLUTION}.jpg").convert("RGB"), np.float32) / 255
    arm = np.asarray(Image.open(textures / f"{source}_arm_{RESOLUTION}.jpg").convert("RGB"), np.float32) / 255
    alpha_path = textures / f"{source}_alpha_{RESOLUTION}.png"
    if alpha_path.exists():
        image = Image.open(alpha_path)
        # Some are 16 bits a pixel, some are grey stored as colour.
        raw = np.asarray(image)
        alpha = raw.astype(np.float32) / (65535 if raw.dtype == np.uint16 or image.mode.startswith("I") else 255)
        if alpha.ndim == 3:
            alpha = alpha[..., 0]
    else:
        alpha = np.ones(colour.shape[:2], np.float32)
    return Textures(colour, alpha, arm[..., 0], arm[..., 1])


def texel(image: np.ndarray, uv: np.ndarray) -> np.ndarray:
    """The image at texture coordinates, nearest texel, repeating."""
    height, width = image.shape[:2]
    x = np.floor(uv[:, 0] * width).astype(np.int64) % width
    y = np.floor(uv[:, 1] * height).astype(np.int64) % height
    return image[y, x]


def spread_colour(colour: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    """Fills everything that is not leaf with the colour of the nearest leaf.

    A texture is read between its texels and from smaller copies of itself, both of which mix
    in the neighbours. Whatever lies beside a leaf's edge must therefore be leaf-coloured, or
    every leaf gets a dark rim.
    """
    solid = alpha > 0.5
    if solid.all() or not solid.any():
        return colour
    _, nearest = ndi.distance_transform_edt(~solid, return_indices=True)
    return colour[nearest[0], nearest[1]]


# ------------------------------------------------------------------------------------ thinning


def weld(position: np.ndarray) -> np.ndarray:
    """For every corner, the number of the place it stands at: corners that share a place share a number."""
    _, inverse = np.unique(np.round(position, 5), axis=0, return_inverse=True)
    return inverse.ravel()


def pieces(mesh: Mesh) -> np.ndarray:
    """For every triangle, which connected piece of the plant it belongs to (a leaf, a twig, the stem)."""
    place = weld(mesh.position)
    triangles = place[mesh.triangles]
    count = int(place.max()) + 1
    links = coo_matrix(
        (np.ones(len(triangles) * 2), (np.r_[triangles[:, 0], triangles[:, 1]], np.r_[triangles[:, 1], triangles[:, 2]])),
        (count, count),
    )
    _, label = connected_components(links, directed=False)
    return label[triangles[:, 0]]


def compact(mesh: Mesh) -> Mesh:
    """Drops the corners no triangle uses."""
    used, inverse = np.unique(mesh.triangles, return_inverse=True)
    return Mesh(mesh.position[used], mesh.normal[used], mesh.uv[used], inverse.reshape(-1, 3), mesh.material)


def collapse(mesh: Mesh, budget: int, drop_small: bool = True) -> Mesh:
    """Collapses edges until the shape has about `budget` triangles (meshoptimizer's simplifier).

    It only ever keeps corners the scan already had, so texture coordinates stay true, and it
    treats corners that share a place as one, so the seams of the texture do not tear open.
    """
    if len(mesh.triangles) <= budget:
        return mesh
    indices = np.ascontiguousarray(mesh.triangles.reshape(-1), np.uint32)
    positions = np.ascontiguousarray(mesh.position, np.float32)
    out = np.zeros_like(indices)
    # A plant is not a smooth surface: the error allowed is generous, the budget decides.
    # Twigs too small to matter are dropped whole along the way, if the caller allows it.
    count = meshoptimizer.simplify(
        out, indices, positions, target_index_count=budget * 3, target_error=0.25, options=meshoptimizer.SIMPLIFY_PRUNE if drop_small else 0
    )
    kept = out[:count].reshape(-1, 3).astype(np.int64)
    # Which material each surviving triangle has: that of the first of its corners' triangles.
    owner = np.zeros(len(mesh.position), np.int64)
    owner[mesh.triangles.reshape(-1)] = np.repeat(np.arange(len(mesh.triangles)), 3)
    smaller = compact(Mesh(mesh.position, mesh.normal, mesh.uv, kept, mesh.material[owner[kept[:, 0]]]))
    if len(smaller.triangles) <= budget * 1.05 or not drop_small:
        return smaller
    # Still too many: a thousand separate twigs cannot be collapsed into each other. Keep the
    # largest pieces, the trunk and the boughs, and let the rest go.
    label = pieces(smaller)
    a, b, c = (smaller.position[smaller.triangles[:, i]] for i in range(3))
    area = np.bincount(label, 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1))
    size = np.bincount(label)
    keep = np.zeros(len(size), bool)
    total = 0
    for piece in np.argsort(-area):
        if total + size[piece] > budget:
            continue
        keep[piece] = True
        total += int(size[piece])
    chosen = keep[label]
    return compact(Mesh(smaller.position, smaller.normal, smaller.uv, smaller.triangles[chosen], smaller.material[chosen]))


def thin_leaves(mesh: Mesh, kind: Kind, alpha: np.ndarray, rng: np.random.Generator) -> Mesh:
    """Brings a leafy plant down to its budget and keeps it looking as full: the wood is collapsed
    and loses its smallest twigs, every leaf becomes two or three triangles, and if there are still
    too many, some leaves are dropped and the rest enlarged to cover for them."""
    label = pieces(mesh)
    names, piece_of = np.unique(label, return_inverse=True)
    sizes = np.bincount(piece_of)
    # Wood is drawn solid; a leaf or a spray of twigs is a flat piece with a picture on it, part of
    # which is nothing. So a piece whose texture is solid all over is wood, whatever its material is called.
    middle = mesh.uv[mesh.triangles].mean(axis=1)
    corners_solid = np.minimum.reduce([texel(alpha, mesh.uv[mesh.triangles[:, i]]) for i in range(3)])
    solid = np.minimum(texel(alpha, middle), corners_solid) > 0.5
    is_wood = (np.bincount(piece_of, solid, len(names)) / sizes > 0.98)[piece_of]
    wood = Mesh(mesh.position, mesh.normal, mesh.uv, mesh.triangles[is_wood], mesh.material[is_wood])
    # The wood gets two fifths of the budget at most; whatever it does not need goes to the leaves.
    wood = collapse(compact(wood), max(int(kind.budget * 0.4), 60)) if len(wood.triangles) else wood
    leaf_budget = max(kind.budget - len(wood.triangles), 0)

    leaf_triangles = mesh.triangles[~is_wood]
    leaf_names, leaf_of = np.unique(piece_of[~is_wood], return_inverse=True)
    leaf_sizes = np.bincount(leaf_of)
    # A scanned leaf is a strip of eight or nine triangles, curved along its length. Two are
    # enough to carry its picture, so the budget buys a leaf for every two triangles or so, and
    # only when there are more leaves than that are any dropped.
    affordable = int(leaf_budget / 2.4)
    keep_share = min(affordable / max(len(leaf_names), 1), 1.0)
    # Big pieces (a spray of twigs) are more likely kept than a single leaf is: they give the plant its shape.
    chance = np.clip(keep_share * (0.6 + 0.8 * leaf_sizes / leaf_sizes.mean()), 0, 1) if keep_share < 1 else np.ones(len(leaf_names))
    kept = rng.uniform(0, 1, len(leaf_names)) < chance

    position = mesh.position.copy()
    # What was dropped is made up by what is left: each kept leaf grows about its own middle.
    grow = min(1.0 / np.sqrt(max(leaf_sizes[kept].sum() / max(len(leaf_triangles), 1), 1e-6)), 3.0)
    if grow > 1.001:
        order = np.argsort(leaf_of, kind="stable")
        starts = np.r_[0, np.cumsum(leaf_sizes)]
        for piece in np.where(kept)[0]:
            corners = np.unique(leaf_triangles[order[starts[piece] : starts[piece + 1]]])
            centre = position[corners].mean(axis=0)
            position[corners] = centre + (position[corners] - centre) * grow
    keep_triangle = kept[leaf_of]
    leaves = compact(Mesh(position, mesh.normal, mesh.uv, leaf_triangles[keep_triangle], mesh.material[~is_wood][keep_triangle]))
    leaves = collapse(leaves, leaf_budget, drop_small=False)
    log(
        f"  {kind.name}: wood {int(is_wood.sum()):,} -> {len(wood.triangles):,} triangles; "
        f"{int(kept.sum()):,} of {len(leaf_names):,} leaves kept, {len(leaf_triangles):,} -> {len(leaves.triangles):,} triangles, each {grow:.2f} times larger"
    )
    return join([wood, leaves])


def join(meshes: list[Mesh]) -> Mesh:
    first = 0
    triangles = []
    for mesh in meshes:
        triangles.append(mesh.triangles + first)
        first += len(mesh.position)
    return Mesh(
        np.vstack([mesh.position for mesh in meshes]),
        np.vstack([mesh.normal for mesh in meshes]),
        np.vstack([mesh.uv for mesh in meshes]),
        np.vstack(triangles),
        np.concatenate([mesh.material for mesh in meshes]),
    )


def turned(mesh: Mesh, yaw: float, lean: float, lean_towards: float, scale: float, offset: np.ndarray) -> Mesh:
    """A copy leaning `lean` radians towards a compass direction, turned about the upright, scaled and moved."""

    def about_y(angle: float) -> np.ndarray:
        c, s = np.cos(angle), np.sin(angle)
        return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])

    c, s = np.cos(lean), np.sin(lean)
    tip = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])  # leans towards -x
    matrix = about_y(lean_towards) @ tip @ about_y(yaw)
    return Mesh(mesh.position @ matrix.T * scale + offset, mesh.normal @ matrix.T, mesh.uv, mesh.triangles, mesh.material)


def make_tuft(parts: dict[str, Mesh], kind: Kind) -> Mesh:
    """A tuft of bunch grass from single sprigs of the scan: upright in the middle, leaning out at the rim."""
    rng = np.random.default_rng(kind.tuft["seed"])
    sprigs = [parts[f"{kind.source}_{name}"] for name in kind.nodes]
    out = []
    for i in range(kind.tuft["sprigs"]):
        sprig = sprigs[i % len(sprigs)]
        # Stand each sprig on its own foot before placing it.
        foot = sprig.position[sprig.position[:, 1] < np.percentile(sprig.position[:, 1], 15)].mean(axis=0)
        sprig = Mesh(sprig.position - np.array([foot[0], 0, foot[2]]), sprig.normal, sprig.uv, sprig.triangles, sprig.material)
        out_from_middle = np.sqrt(rng.uniform(0, 1))
        bearing = rng.uniform(0, 2 * np.pi)
        lean_lo, lean_hi = np.radians(kind.tuft["lean_deg"])
        offset = np.array([-np.cos(bearing), 0, np.sin(bearing)]) * out_from_middle * kind.tuft["radius_m"]
        out.append(
            turned(
                sprig,
                rng.uniform(0, 2 * np.pi),
                lean_lo + (lean_hi - lean_lo) * out_from_middle,
                bearing,
                rng.uniform(*kind.tuft["scale"]),
                offset,
            )
        )
    return collapse(join(out), kind.budget)


def near_shape(parts: dict[str, Mesh], kind: Kind, alpha: np.ndarray) -> tuple[Mesh, Mesh]:
    """The plant as scanned, and thinned to its budget."""
    if kind.method == "tuft":
        tuft = make_tuft(parts, kind)
        return tuft, tuft
    full = join([parts[name] for name in kind.nodes])
    if kind.method == "leaves":
        return full, thin_leaves(full, kind, alpha, np.random.default_rng(len(kind.name) * 7 + kind.budget))
    return full, collapse(full, kind.budget)


def inside_shade(position: np.ndarray, extent: dict) -> np.ndarray:
    """How much sky a point of the plant sees, 0 to 1, by where it is: least deep inside and low down."""
    middle = np.array([extent["centre"][0], extent["height"] * 0.35, extent["centre"][1]])
    reach = np.linalg.norm(position - middle, axis=1) / max(extent["reach"], 1e-6)
    out = np.clip((reach - 0.1) / 0.75, 0, 1)
    low = np.clip(position[:, 1] / max(extent["height"] * 0.3, 1e-6), 0, 1)
    return (0.4 + 0.6 * out * out * (3 - 2 * out)) * (0.62 + 0.38 * low)


def measure(mesh: Mesh) -> dict:
    """Where the plant stands and how large it is, for the cards and for shading."""
    position = mesh.position
    low = position[position[:, 1] <= np.percentile(position[:, 1], 20)]
    lo, hi = position.min(axis=0), position.max(axis=0)
    height = float(hi[1])
    # The middle is where the plant meets the ground for anything that stands, and the middle of
    # its spread for anything that lies.
    standing = height > 0.6 * max(hi[0] - lo[0], hi[2] - lo[2])
    centre = low[:, [0, 2]].mean(axis=0) if standing else position[:, [0, 2]].mean(axis=0)
    middle = np.array([centre[0], height * 0.35, centre[1]])
    return {
        "lo": lo,
        "hi": hi,
        "height": height,
        "centre": centre,
        "radius": float(np.percentile(np.hypot(position[:, 0] - centre[0], position[:, 2] - centre[1]), 98)),
        "reach": float(np.linalg.norm(position - middle, axis=1).max()),
    }


# ------------------------------------------------------------------------------------ the far pictures


def scatter(mesh: Mesh, textures: Textures, extent: dict, kind: Kind, per_m2: float, rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray]:
    """Points spread evenly over the plant's surface, with the colour of each. Points on nothing are left out."""
    a, b, c = (mesh.position[mesh.triangles[:, i]] for i in range(3))
    area = 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)
    count = np.maximum(np.round(area * per_m2 + rng.uniform(0, 1, len(area)) - 0.5), 1).astype(np.int64)
    triangle = np.repeat(np.arange(len(area)), count)
    u, v = rng.uniform(0, 1, len(triangle)), rng.uniform(0, 1, len(triangle))
    flip = u + v > 1
    u[flip], v[flip] = 1 - u[flip], 1 - v[flip]
    w = 1 - u - v
    corners = mesh.triangles[triangle]
    point = mesh.position[corners[:, 0]] * w[:, None] + mesh.position[corners[:, 1]] * u[:, None] + mesh.position[corners[:, 2]] * v[:, None]
    uv = mesh.uv[corners[:, 0]] * w[:, None] + mesh.uv[corners[:, 1]] * u[:, None] + mesh.uv[corners[:, 2]] * v[:, None]
    solid = texel(textures.alpha, uv) > 0.5
    point, uv = point[solid], uv[solid]
    shade = texel(textures.occlusion, uv)
    if kind.shade_inside:
        shade = shade * inside_shade(point, extent)
    # The picture holds the plant's colour with its own shading already in it; the game adds the light.
    # Most of the shading is kept: a flat picture has no leaves in front of leaves to shade it again.
    return point, texel(textures.colour, uv) * (0.3 + 0.7 * shade)[:, None]


def picture(across: np.ndarray, up: np.ndarray, depth: np.ndarray, colour: np.ndarray, bounds: tuple[float, float, float, float], px_per_m: float) -> np.ndarray:
    """One view of the scattered points: RGBA, 0..1, rows from the top. The nearest point wins each pixel."""
    left, right, bottom, top = bounds
    width = max(int(np.ceil((right - left) * px_per_m)), 4)
    height = max(int(np.ceil((top - bottom) * px_per_m)), 4)
    fine_w, fine_h = width * CARD_OVERSAMPLE, height * CARD_OVERSAMPLE
    x = np.clip(((across - left) / (right - left) * fine_w).astype(np.int64), 0, fine_w - 1)
    y = np.clip(((top - up) / (top - bottom) * fine_h).astype(np.int64), 0, fine_h - 1)
    order = np.argsort(depth, kind="stable")  # far first, so near points are written last
    pixel = (y * fine_w + x)[order]
    fine = np.zeros((fine_h * fine_w, 4), np.float32)
    fine[pixel, :3] = colour[order]
    fine[pixel, 3] = 1
    fine = fine.reshape(fine_h, fine_w, 4)
    # A scattering leaves pinholes in what should be solid: close them before shrinking.
    solid = fine[..., 3] > 0
    closed = ndi.binary_closing(solid, iterations=1)
    holes = closed & ~solid
    if holes.any():
        _, nearest = ndi.distance_transform_edt(~solid, return_indices=True)
        fine[holes] = fine[nearest[0][holes], nearest[1][holes]]
    fine[..., :3] *= fine[..., 3:4]
    small = fine.reshape(height, CARD_OVERSAMPLE, width, CARD_OVERSAMPLE, 4).mean(axis=(1, 3))
    covered = small[..., 3] > 1e-4
    small[covered, :3] /= small[covered, 3:4]
    small[..., :3] = spread_colour(small[..., :3], np.where(covered, 1.0, 0.0))
    return small


def bake_cards(mesh: Mesh, textures: Textures, kind: Kind, extent: dict, rng: np.random.Generator) -> dict:
    """The plant from two sides and from above, and the size of each view in metres."""
    px = kind.card_px_per_m
    # Several points for every pixel of the enlarged picture, on every surface.
    per_m2 = (px * CARD_OVERSAMPLE) ** 2 * 2.5
    point, colour = scatter(mesh, textures, extent, kind, per_m2, rng)
    lo = point.min(axis=0) - 0.5 / px
    hi = point.max(axis=0) + 0.5 / px
    lo[1] = max(lo[1], 0.0) if kind.method != "solid" else lo[1]
    x, y, z = point[:, 0], point[:, 1], point[:, 2]
    return {
        # Seen along -z (x runs to the right), along -x (z runs to the right), and from above (x right, z down the picture).
        "views": [
            picture(x, y, z, colour, (lo[0], hi[0], lo[1], hi[1]), px),
            picture(z, y, x, colour, (lo[2], hi[2], lo[1], hi[1]), px),
            picture(x, -z, y, colour, (lo[0], hi[0], -hi[2], -lo[2]), px),
        ],
        "lo": lo,
        "hi": hi,
    }


def pack(tiles: list[np.ndarray], width: int, gap: int = 3) -> tuple[np.ndarray, list[tuple[int, int, int, int]]]:
    """Lays pictures side by side on shelves, tallest first. Returns the sheet and each picture's x, y, w, h."""
    order = sorted(range(len(tiles)), key=lambda i: -tiles[i].shape[0])
    places: list[tuple[int, int, int, int]] = [(0, 0, 0, 0)] * len(tiles)
    x = y = gap
    shelf = 0
    for i in order:
        h, w = tiles[i].shape[:2]
        if x + w + gap > width:
            x = gap
            y += shelf + gap
            shelf = 0
        places[i] = (x, y, w, h)
        x += w + gap
        shelf = max(shelf, h)
    height = y + shelf + gap
    height = int(np.ceil(height / 8) * 8)
    sheet = np.zeros((height, width, 4), np.float32)
    for i, (px, py, w, h) in enumerate(places):
        sheet[py : py + h, px : px + w] = tiles[i]
    return sheet, places


# ------------------------------------------------------------------------------------ output


def vertex_normals(mesh: Mesh) -> np.ndarray:
    length = np.linalg.norm(mesh.normal, axis=1, keepdims=True)
    return mesh.normal / np.maximum(length, 1e-9)


def write_models(shapes: list[tuple[Kind, Mesh, np.ndarray]]) -> tuple[bytes, list[dict]]:
    """Packs every near shape into one file.

    Per shape, each part starting on a multiple of four bytes:
      positions   float32 x, y, z per corner, metres
      normals     int8 x, y, z per corner (-127..127), then how much sky the corner sees (0..127)
      uv          uint16 u, v per corner (0..65535 across the texture; v from the top)
      triangles   uint16, three per triangle
    """
    blob = bytearray()
    entries = []

    def add(values: np.ndarray) -> int:
        while len(blob) % 4:
            blob.append(0)
        at = len(blob)
        blob.extend(values.tobytes())
        return at

    for kind, mesh, sky in shapes:
        if len(mesh.position) > 65535:
            raise ValueError(f"{kind.name}: too many corners for 16-bit triangles")
        packed_normal = np.concatenate([np.round(vertex_normals(mesh) * 127), np.round(np.clip(sky, 0, 1)[:, None] * 127)], axis=1)
        entries.append(
            {
                "vertexCount": int(len(mesh.position)),
                "triangleCount": int(len(mesh.triangles)),
                "positions": add(mesh.position.astype("<f4")),
                "normals": add(packed_normal.astype(np.int8)),
                "uv": add(np.round(np.clip(mesh.uv, 0, 1) * 65535).astype("<u2")),
                "triangles": add(mesh.triangles.astype("<u2").reshape(-1)),
            }
        )
    return bytes(blob), entries


def to_image(rgba: np.ndarray) -> Image.Image:
    return Image.fromarray(np.clip(rgba * 255 + 0.5, 0, 255).astype(np.uint8), "RGBA" if rgba.shape[-1] == 4 else "RGB")


def draw_sheet(shapes: list[tuple[Kind, Mesh, np.ndarray]], textures: dict[str, Textures], path: Path) -> None:
    """A picture of every near shape from the side, to check the thinning by eye."""
    tiles = []
    rng = np.random.default_rng(1)
    for kind, mesh, sky in shapes:
        extent = measure(mesh)
        point, colour = scatter(mesh, textures[kind.source], extent, kind, (kind.card_px_per_m * 2 * CARD_OVERSAMPLE) ** 2 * 2.5, rng)
        lo, hi = point.min(axis=0), point.max(axis=0)
        tiles.append(picture(point[:, 0], point[:, 1], point[:, 2], colour, (lo[0], hi[0], lo[1], hi[1]), kind.card_px_per_m * 2))
    sheet, _ = pack(tiles, 2048, gap=8)
    backdrop = np.full(sheet.shape[:2] + (3,), 0.35, np.float32)
    to_image(backdrop * (1 - sheet[..., 3:]) + sheet[..., :3] * sheet[..., 3:]).save(path)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    sources = list(dict.fromkeys(kind.source for kind in KINDS))
    parts: dict[str, dict[str, Mesh]] = {}
    textures: dict[str, Textures] = {}
    for source in sources:
        folder = download(source)
        parts[source] = read_gltf(folder, source)
        textures[source] = read_textures(folder, source)

    shapes: list[tuple[Kind, Mesh, np.ndarray]] = []
    tiles: list[np.ndarray] = []
    kinds_out: list[dict] = []
    for kind in KINDS:
        full, near = near_shape(parts[kind.source], kind, textures[kind.source].alpha)
        extent = measure(full)
        sky = texel(textures[kind.source].occlusion, near.uv)
        if kind.shade_inside:
            sky = sky * inside_shade(near.position, extent)
        shapes.append((kind, near, sky))
        cards = bake_cards(full, textures[kind.source], kind, extent, np.random.default_rng(11))
        tiles.extend(cards["views"])
        solid = texel(textures[kind.source].alpha, full.uv) > 0.5
        kinds_out.append(
            {
                "name": kind.name,
                "source": kind.source,
                "layer": sources.index(kind.source),
                "heightM": round(extent["height"], 4),
                "radiusM": round(extent["radius"], 4),
                # Where the stem meets the ground, in the plant's own x and z.
                "centre": [round(float(v), 4) for v in extent["centre"]],
                "roughness": round(float(texel(textures[kind.source].roughness, full.uv)[solid].mean()), 3),
                # The box the far pictures cover: x, y, z of its low and high corners, metres.
                "box": [round(float(v), 4) for v in (*cards["lo"], *cards["hi"])],
                "sourceTriangles": int(len(full.triangles)),
            }
        )
        log(f"{kind.name}: {len(full.triangles):,} triangles as scanned, {len(near.triangles):,} near, {extent['height']:.2f} m tall")

    blob, entries = write_models(shapes)
    (OUT / "models.bin").write_bytes(blob)
    sheet, places = pack(tiles, CARD_ATLAS_WIDTH)
    to_image(sheet).save(OUT / "cards.png", optimize=True)
    for i, kind_out in enumerate(kinds_out):
        kind_out["mesh"] = entries[i]
        # Each far picture's place on the sheet, as x, y, width, height in pixels: side, other side, top.
        kind_out["cards"] = [list(places[i * 3 + view]) for view in range(3)]

    layers = []
    for index, source in enumerate(sources):
        texture = textures[source]
        size = (LAYER_SIZE, LAYER_SIZE)
        colour = to_image(spread_colour(texture.colour, texture.alpha)).resize(size, Image.Resampling.LANCZOS)
        colour.save(OUT / f"leaves-{index}.jpg", quality=88)
        alpha = Image.fromarray(np.clip(texture.alpha * 255 + 0.5, 0, 255).astype(np.uint8), "L").resize(size, Image.Resampling.LANCZOS)
        alpha.save(OUT / f"leaves-{index}-alpha.png", optimize=True)
        layers.append({"source": source, "colour": f"leaves-{index}.jpg", "alpha": f"leaves-{index}-alpha.png"})

    manifest = {
        "version": FORMAT_VERSION,
        "models": "models.bin",
        "layerSize": LAYER_SIZE,
        "layers": layers,
        "cards": {"image": "cards.png", "width": int(sheet.shape[1]), "height": int(sheet.shape[0])},
        "kinds": kinds_out,
    }
    (OUT / "flora.json").write_text(json.dumps(manifest, indent=2) + "\n")

    if "--sheet" in sys.argv:
        draw_sheet(shapes, textures, Path(sys.argv[sys.argv.index("--sheet") + 1]))
    total = sum(path.stat().st_size for path in OUT.iterdir())
    log(f"done: {OUT} ({total / 1e6:.1f} MB, {sum(len(mesh.triangles) for _, mesh, _ in shapes):,} near triangles in {len(KINDS)} plants)")


if __name__ == "__main__":
    main()
