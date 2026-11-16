"""Making shapes from numbers: tubes, turned parts, plates, and the surface they add up to.

Used by riders.py for the bike, the helmet, the glasses and the shoes. Plain numpy.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

TAU = 2 * np.pi


def unit(v) -> np.ndarray:
    v = np.asarray(v, dtype=np.float64)
    return v / max(float(np.linalg.norm(v)), 1e-12)


@dataclass
class Part:
    """A piece of surface: corners that may be shared between triangles, not yet with normals."""

    position: np.ndarray  # (N, 3)
    uv: np.ndarray  # (N, 2)
    triangles: np.ndarray  # (T, 3)

    def moved(self, matrix: np.ndarray) -> Part:
        """The same piece carried by a 4x4 matrix."""
        position = self.position @ matrix[:3, :3].T + matrix[:3, 3]
        triangles = self.triangles if np.linalg.det(matrix[:3, :3]) > 0 else self.triangles[:, ::-1]
        return Part(position, self.uv.copy(), triangles.copy())

    def mirrored(self) -> Part:
        """The same piece on the other side of the bike."""
        return Part(self.position * np.array([-1.0, 1.0, 1.0]), self.uv.copy(), self.triangles[:, ::-1].copy())

    def with_uv(self, uv: np.ndarray) -> Part:
        return Part(self.position, uv, self.triangles)


def join(parts: list[Part]) -> Part:
    position, uv, triangles, at = [], [], [], 0
    for part in parts:
        position.append(part.position)
        uv.append(part.uv)
        triangles.append(part.triangles + at)
        at += len(part.position)
    return Part(np.concatenate(position), np.concatenate(uv), np.concatenate(triangles))


def grid_triangles(rows: int, columns: int, wrap_columns: bool = False, wrap_rows: bool = False) -> np.ndarray:
    """Triangles of a sheet of rows x columns corners, counted row by row."""
    r = np.arange(rows if wrap_rows else rows - 1)
    c = np.arange(columns if wrap_columns else columns - 1)
    rr, cc = np.meshgrid(r, c, indexing="ij")
    r1, c1 = (rr + 1) % rows, (cc + 1) % columns
    a, b, d, e = rr * columns + cc, rr * columns + c1, r1 * columns + cc, r1 * columns + c1
    return np.concatenate([np.stack([a, d, b], axis=-1).reshape(-1, 3), np.stack([b, d, e], axis=-1).reshape(-1, 3)])


# ---------------------------------------------------------------------------------------------
# Paths


def curve_through(points, steps: int, closed: bool = False) -> np.ndarray:
    """A smooth line through the points (Catmull-Rom, by chord length), as `steps` points from first to last."""
    points = np.asarray(points, dtype=np.float64)
    if closed:
        points = np.concatenate([points[-1:], points, points[:2]])
    else:
        points = np.concatenate([2 * points[:1] - points[1:2], points, 2 * points[-1:] - points[-2:-1]])
    lengths = np.linalg.norm(np.diff(points[1:-1], axis=0), axis=1)
    total = np.concatenate([[0], np.cumsum(lengths)])
    out = []
    for s in np.linspace(0, total[-1], steps, endpoint=not closed):
        k = min(int(np.searchsorted(total, s, side="right")) - 1, len(lengths) - 1)
        t = (s - total[k]) / max(lengths[k], 1e-12)
        p0, p1, p2, p3 = points[k], points[k + 1], points[k + 2], points[k + 3]
        out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t**3))
    return np.array(out)


def lengths_along(path: np.ndarray) -> np.ndarray:
    return np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])


def values_along(path: np.ndarray, values) -> np.ndarray:
    """Values given at even shares of a path's length, read off at each of its points."""
    values = np.asarray(values, dtype=np.float64)
    along = lengths_along(path)
    share = along / max(along[-1], 1e-12)
    at = np.linspace(0, 1, len(values))
    if values.ndim == 1:
        return np.interp(share, at, values)
    return np.stack([np.interp(share, at, values[:, k]) for k in range(values.shape[1])], axis=1)


# ---------------------------------------------------------------------------------------------
# Shapes


def outline(sides: int, power: float = 2.0, turn: float = 0.0) -> np.ndarray:
    """A rounded outline of radius one: a circle for power 2, squarer above it. (sides, 2)."""
    angle = np.arange(sides) / sides * TAU + turn
    c, s = np.cos(angle), np.sin(angle)
    return np.stack([np.sign(c) * np.abs(c) ** (2 / power), np.sign(s) * np.abs(s) ** (2 / power)], axis=1)


def sweep(
    path,
    sizes,
    side=(1.0, 0.0, 0.0),
    sides: int = 10,
    power: float = 2.0,
    caps: tuple[bool, bool] = (True, True),
    closed: bool = False,
    turn: float = 0.0,
    shape: np.ndarray | None = None,
    twist=None,
) -> Part:
    """
    A cross-section carried along a path. `sizes` gives, for the path as a whole or point by point,
    the half-width along `side` and the half-height across it; a third number makes the far half
    of the height different from the near one (a teardrop). `shape` replaces the rounded outline
    with any closed one, as (n, 2) points of size about one. Texture coordinates are the share of
    the way round, and the metres along.
    """
    path = np.asarray(path, dtype=np.float64)
    count = len(path)
    sizes = np.asarray(sizes, dtype=np.float64)
    if sizes.ndim == 0:
        sizes = np.full((1, 2), float(sizes))
    if sizes.ndim == 1:
        sizes = sizes[None, :]
    if len(sizes) != count:
        sizes = values_along(path, sizes) if len(sizes) > 1 else np.repeat(sizes, count, axis=0)
    ring = outline(sides, power, turn) if shape is None else np.asarray(shape, dtype=np.float64)
    sides = len(ring)
    if closed:
        tangent = np.roll(path, -1, axis=0) - np.roll(path, 1, axis=0)
    else:
        tangent = np.gradient(path, axis=0)
    tangent /= np.maximum(np.linalg.norm(tangent, axis=1, keepdims=True), 1e-12)
    side = np.asarray(side, dtype=np.float64)
    sideways = (np.repeat(side[None, :], count, axis=0) if side.ndim == 1 else side).copy()
    sideways -= tangent * np.sum(sideways * tangent, axis=1, keepdims=True)
    sideways /= np.maximum(np.linalg.norm(sideways, axis=1, keepdims=True), 1e-12)
    upward = np.cross(tangent, sideways)
    if twist is not None:
        angle = values_along(path, twist)[:, None]
        sideways, upward = sideways * np.cos(angle) + upward * np.sin(angle), upward * np.cos(angle) - sideways * np.sin(angle)
    half_height = np.where(ring[None, :, 1] >= 0, sizes[:, 1:2], sizes[:, 2:3] if sizes.shape[1] > 2 else sizes[:, 1:2])
    points = path[:, None, :] + sideways[:, None, :] * (ring[None, :, 0] * sizes[:, 0:1])[..., None] + upward[:, None, :] * (ring[None, :, 1] * half_height)[..., None]
    along = lengths_along(path)
    if closed:
        # The first ring again at the end, so the texture runs once round without a seam.
        points = np.concatenate([points, points[:1]])
        along = np.concatenate([along, [along[-1] + np.linalg.norm(path[0] - path[-1])]])
        count += 1
    # One more corner round each ring than there are sides, so the texture can wrap.
    points = np.concatenate([points, points[:, :1]], axis=1)
    around = np.linspace(0, 1, sides + 1)
    uv = np.stack(np.broadcast_arrays(around[None, :], along[:, None]), axis=-1)
    position = points.reshape(-1, 3)
    triangles = grid_triangles(count, sides + 1)[:, ::-1]
    parts = [Part(position, uv.reshape(-1, 2), triangles)]
    if not closed:
        for end, wanted, flip in ((0, caps[0], True), (count - 1, caps[1], False)):
            if not wanted:
                continue
            rim = points[end, :sides]
            centre = rim.mean(axis=0)
            fan = np.array([[0, k + 1, (k + 1) % sides + 1] for k in range(sides)])
            if flip:
                fan = fan[:, ::-1]
            cap_uv = np.concatenate([[[0.5, along[end]]], np.stack([around[:sides], np.full(sides, along[end])], axis=1)])
            parts.append(Part(np.concatenate([centre[None, :], rim]), cap_uv, fan))
    return join(parts)


def lathe(profile, origin, axis, sides: int = 16, side=None) -> Part:
    """A profile of (metres along the axis, radius) turned about the axis. Open at both ends unless the radius goes to nothing."""
    profile = np.asarray(profile, dtype=np.float64)
    axis = unit(axis)
    first = unit(np.cross(axis, [0.31, 0.77, 0.55])) if side is None else unit(np.asarray(side) - axis * np.dot(side, axis))
    second = np.cross(axis, first)
    angle = np.linspace(0, TAU, sides + 1)
    spoke = np.cos(angle)[:, None] * first + np.sin(angle)[:, None] * second
    points = np.asarray(origin)[None, None, :] + profile[:, 0, None, None] * axis[None, None, :] + profile[:, 1, None, None] * spoke[None, :, :]
    run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(profile, axis=0), axis=1))])
    uv = np.stack(np.broadcast_arrays(np.linspace(0, 1, sides + 1)[None, :], run[:, None]), axis=-1)
    return Part(points.reshape(-1, 3), uv.reshape(-1, 2), grid_triangles(len(profile), sides + 1)[:, ::-1])


def plate(outer, inner, thickness: float, origin, normal, up) -> Part:
    """
    A flat part cut from sheet: the area between two outlines (or all of the outer one when `inner`
    is None), `thickness` thick, lying in the plane through `origin` across `normal`. The outlines
    are (n, 2) in that plane, x along `right = up x normal`, y along `up`, and when there are two
    they must have the same number of points.
    """
    outer = np.asarray(outer, dtype=np.float64)
    normal = unit(normal)
    up = unit(np.asarray(up) - normal * np.dot(up, normal))
    right = np.cross(up, normal)
    origin = np.asarray(origin, dtype=np.float64)

    def lift(points: np.ndarray, offset: float) -> np.ndarray:
        return origin + points[:, :1] * right + points[:, 1:2] * up + normal * offset

    n = len(outer)
    parts = []
    half = thickness / 2
    index = np.arange(n)
    following = (index + 1) % n
    # Which way round the outline goes decides which way the faces look.
    area = 0.5 * np.sum(outer[:, 0] * np.roll(outer[:, 1], -1) - np.roll(outer[:, 0], -1) * outer[:, 1])
    ccw = area > 0
    for offset, front in ((half, True), (-half, False)):
        if inner is None:
            centre = outer.mean(axis=0, keepdims=True)
            position = np.concatenate([lift(centre, offset), lift(outer, offset)])
            triangles = np.stack([np.zeros(n, dtype=np.int64), index + 1, following + 1], axis=1)
            uv = np.concatenate([centre, outer])
        else:
            inner_points = np.asarray(inner, dtype=np.float64)
            position = np.concatenate([lift(outer, offset), lift(inner_points, offset)])
            triangles = np.concatenate([np.stack([index, following, index + n], axis=1), np.stack([following, following + n, index + n], axis=1)])
            uv = np.concatenate([outer, inner_points])
        if front != ccw:
            triangles = triangles[:, ::-1]
        parts.append(Part(position, uv, triangles))
    for loop, outward in ((outer, True),) + (((np.asarray(inner, dtype=np.float64), False),) if inner is not None else ()):
        position = np.concatenate([lift(loop, half), lift(loop, -half)])
        triangles = np.concatenate([np.stack([index, index + n, following], axis=1), np.stack([following, index + n, following + n], axis=1)])
        if outward != ccw:
            triangles = triangles[:, ::-1]
        run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(loop, axis=0), axis=1))])
        uv = np.concatenate([np.stack([run, np.zeros(n)], axis=1), np.stack([run, np.full(n, thickness)], axis=1)])
        parts.append(Part(position, uv, triangles))
    return join(parts)


def circle(radius: float, points: int, turn: float = 0.0) -> np.ndarray:
    angle = np.arange(points) / points * TAU + turn
    return np.stack([np.cos(angle), np.sin(angle)], axis=1) * radius


def toothed(teeth: int, pitch_radius: float, depth: float = 0.0045, per_tooth: int = 2) -> np.ndarray:
    """The outline of a sprocket: a tip and a valley for every tooth."""
    points = []
    for k in range(teeth * per_tooth):
        angle = k / (teeth * per_tooth) * TAU
        phase = (k % per_tooth) / per_tooth
        radius = pitch_radius + depth * (0.75 if phase < 0.5 else -0.55)
        points.append([np.cos(angle) * radius, np.sin(angle) * radius])
    return np.array(points)


def box(centre, x, y, z, half, power: float = 6.0, sides: int = 8) -> Part:
    """A block with rounded edges: a squarish outline carried from one end to the other along `z`."""
    centre = np.asarray(centre, dtype=np.float64)
    x, y, z = unit(x), unit(y), unit(z)
    path = np.array([centre - z * half[2], centre + z * half[2]])
    del y
    return sweep(path, [[half[0], half[1]]], side=x, sides=sides, power=power, turn=TAU / sides / 2)


# ---------------------------------------------------------------------------------------------
# From pieces to a surface with normals


@dataclass
class Surface:
    """Corners ready to draw: every one has a normal, and follows up to four bones."""

    position: np.ndarray = field(default_factory=lambda: np.zeros((0, 3)))
    normal: np.ndarray = field(default_factory=lambda: np.zeros((0, 3)))
    uv: np.ndarray = field(default_factory=lambda: np.zeros((0, 2)))
    bones: np.ndarray = field(default_factory=lambda: np.zeros((0, 4), dtype=np.int64))
    weights: np.ndarray = field(default_factory=lambda: np.zeros((0, 4)))
    material: np.ndarray = field(default_factory=lambda: np.zeros(0, dtype=np.int64))
    # Parts with the same group do not shade each other (a wheel that spins is not darkened by the frame beside it).
    group: np.ndarray = field(default_factory=lambda: np.zeros(0, dtype=np.int64))
    shade: np.ndarray = field(default_factory=lambda: np.zeros(0))
    triangles: np.ndarray = field(default_factory=lambda: np.zeros((0, 3), dtype=np.int64))

    def add(self, other: Surface) -> None:
        at = len(self.position)
        for name in ("position", "normal", "uv", "bones", "weights", "material", "group", "shade"):
            setattr(self, name, np.concatenate([getattr(self, name), getattr(other, name)]))
        self.triangles = np.concatenate([self.triangles, other.triangles + at])

    def keep(self, triangles: np.ndarray) -> Surface:
        """Only these triangles, and the corners they use."""
        used = np.unique(triangles)
        renumber = np.full(len(self.position), -1, dtype=np.int64)
        renumber[used] = np.arange(len(used))
        return Surface(self.position[used], self.normal[used], self.uv[used], self.bones[used], self.weights[used], self.material[used], self.group[used], self.shade[used], renumber[triangles])


def smooth(part: Part, hard_deg: float = 38.0) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """
    Gives every corner a normal: smooth where neighbouring faces meet at less than `hard_deg`, a
    crisp edge where they meet at more. Returns position, normal, uv and triangles; corners are
    doubled where an edge is crisp.
    """
    position, triangles = part.position, part.triangles
    _, weld = np.unique(np.round(position, 6), axis=0, return_inverse=True)
    weld = weld.reshape(-1)
    corners = position[triangles]
    face = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    area = np.linalg.norm(face, axis=1)
    keep = area > 1e-14
    triangles, face, area = triangles[keep], face[keep], area[keep]
    direction = face / area[:, None]
    # For every welded point, the faces around it.
    corner_weld = weld[triangles].reshape(-1)
    corner_face = np.repeat(np.arange(len(triangles)), 3)
    order = np.argsort(corner_weld, kind="stable")
    starts = np.flatnonzero(np.diff(np.concatenate([[-1], corner_weld[order]])))
    ends = np.concatenate([starts[1:], [len(order)]])
    cos_hard = np.cos(np.radians(hard_deg))
    normals = np.zeros((len(triangles) * 3, 3))
    for start, end in zip(starts, ends):
        here = order[start:end]
        faces = corner_face[here]
        if end - start == 1:
            normals[here] = direction[faces]
            continue
        agree = direction[faces] @ direction[faces].T >= cos_hard
        normals[here] = agree.astype(np.float64) @ face[faces]
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
    flat = triangles.reshape(-1)
    key = np.concatenate([weld[flat][:, None].astype(np.float64), np.round(normals, 3), np.round(part.uv[flat], 5)], axis=1)
    _, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return position[flat][first], normals[first], part.uv[flat][first], inverse.reshape(-1, 3)


def surface_of(part: Part, bone: int, material: int, group: int = 0, hard_deg: float = 38.0, shade: float = 1.0) -> Surface:
    position, normal, uv, triangles = smooth(part, hard_deg)
    n = len(position)
    bones = np.zeros((n, 4), dtype=np.int64)
    bones[:, 0] = bone
    weights = np.zeros((n, 4))
    weights[:, 0] = 1
    return Surface(position, normal, uv, bones, weights, np.full(n, material, dtype=np.int64), np.full(n, group, dtype=np.int64), np.full(n, shade), triangles)
