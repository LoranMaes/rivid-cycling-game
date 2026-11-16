"""What the rider wears that is not skin-tight: a helmet with its straps, glasses, and shoes.

Used by riders.py. The helmet and the glasses are modelled here around the rider's own head, in
the pose it stands in; the shoes are MakeHuman's own (a pair of trainers, CC0), fitted to the feet
the way MakeHuman fits clothes, and painted as cycling shoes by the game's shader. No maker's
design is copied: the helmet is the generic shape of a vented road helmet.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
from rider_human import MH_TO_GAME, Body
from rider_mesh import Part, grid_triangles, join, sweep, unit


@dataclass
class Head:
    """What the gear is measured from, on the standing body: metres, x to the rider's right, y up, z back."""

    points: np.ndarray  # every point of the head's skin
    skull: np.ndarray  # its middle
    eyes: np.ndarray  # midway between the eyes
    eye_out: float  # each eye's distance from the middle
    ear: np.ndarray  # the right ear, where it stands furthest out
    chin: np.ndarray

    @property
    def half_width(self) -> float:
        """Half the head's width above the ears."""
        above = self.points[self.points[:, 1] > self.ear[1] + 0.035]
        return float(np.abs(above[:, 0]).max())

    def reach(self, direction) -> float:
        """How far the head reaches from its middle in a direction."""
        return float(((self.points - self.skull) @ unit(direction)).max())

    def out_at(self, y: float, z: float) -> float:
        """How far out the side of the head is at a height and depth: the largest x of the skin near there."""
        near = (np.abs(self.points[:, 1] - y) < 0.012) & (np.abs(self.points[:, 2] - z) < 0.012)
        return float(np.abs(self.points[near, 0]).max()) if near.any() else 0.0


def under_helmet(head: Head, points: np.ndarray, margin_m: float = 0.022) -> np.ndarray:
    """Which points of the standing body are well up inside the helmet, where nothing can see them."""
    brow_y, nape_y, front, back = _rim(head)
    z = np.clip((points[:, 2] - (head.skull[2] - front)) / (front + back), 0, 1)
    rim_y = brow_y + (nape_y - brow_y) * z
    return points[:, 1] > rim_y + margin_m


def _rim(head: Head) -> tuple[float, float, float, float]:
    """The helmet's rim: its height above the brows and at the nape, and how far it reaches ahead of and behind the middle of the head."""
    foam = FOAM_M
    return head.eyes[1] + 0.03, head.skull[1] - 0.06, head.reach([0, 0.25, -1]) + foam * 0.9, head.reach([0, 0.1, 1]) + foam * 1.25


# The shell stands off the head by the thickness of its foam.
FOAM_M = 0.023


def helmet(head: Head, fine: bool) -> tuple[Part, Part, list[np.ndarray]]:
    """
    A vented road helmet: its shell, the dark of its vents and underside, and where its straps
    leave it (right side: front, then rear). The shell is half of a long rounded shape whose two
    points are at the brow and at the back of the head, so its ribs run from front to back and
    draw together at each end, as a helmet's do.
    """
    foam = FOAM_M
    half_width = head.half_width + foam
    top = head.reach([0, 1, 0]) + foam
    # The rim: just above the brows in front, down to the nape behind.
    brow_y, nape_y, front, back = _rim(head)
    centre = np.array([0.0, (brow_y + nape_y) / 2, head.skull[2] + (back - front) / 2])
    length = (front + back) / 2
    rim_slope = (nape_y - brow_y) / (2 * length)  # the rim drops towards the back
    height = top + head.skull[1] - centre[1]

    def shell(s: np.ndarray, a: np.ndarray, sunk: np.ndarray) -> np.ndarray:
        """Points of the shell: `s` from the brow (0) to the tail (pi), `a` from the right rim (0) over the top to the left (pi)."""
        # Squarer than an ellipse from the side, and fuller at the back than at the front.
        along = -np.cos(s)
        swell = np.sin(s) ** 0.8
        x = half_width * np.cos(a) * swell * (1 - 0.06 * along)
        y = height * np.sin(a) ** 0.85 * swell * (1 - 0.1 * along * (along > 0))
        z = length * np.sign(along) * np.abs(along) ** 0.9
        point = np.stack([x, y + rim_slope * z, z], axis=-1)
        # Sunk towards the middle of the head where there is a vent.
        inward = point / np.maximum(np.linalg.norm(point, axis=-1, keepdims=True), 1e-9)
        return centre + point - inward * sunk[..., None]

    if fine:
        # Vents: six channels with ribs between, in two rows with a bridge across the top.
        wall = 0.014
        vent_a = [(0.13, 0.215), (0.265, 0.36), (0.405, 0.48), (0.52, 0.595), (0.64, 0.735), (0.785, 0.87)]
        vent_s = [(0.2, 0.47), (0.53, 0.83)]

        def samples(spans: list[tuple[float, float]], ends: tuple[float, ...], between: int) -> np.ndarray:
            values = list(ends)
            for low, high in spans:
                values += [low, low + wall, high - wall, high]
                values += list(np.linspace(low + wall, high - wall, between + 2)[1:-1])
            return np.unique(np.round(np.array(values), 5)) * np.pi

        # Enough rings between the vents, too, for the shell to be round rather than faceted.
        a = samples(vent_a, (0.0, 0.035, 0.07, 0.1, 0.9, 0.93, 0.965, 1.0, 0.5, 0.24, 0.3825, 0.6175, 0.76), 1)
        s = samples(vent_s, (0.03, 0.065, 0.1, 0.15, 0.5, 0.87, 0.91, 0.945, 0.975), 3)

        def inside(values: np.ndarray, spans: list[tuple[float, float]]) -> np.ndarray:
            out = np.zeros(len(values), dtype=bool)
            for low, high in spans:
                out |= (values > (low + wall * 0.5) * np.pi) & (values < (high - wall * 0.5) * np.pi)
            return out

        sunk_points = np.outer(inside(s, vent_s), inside(a, vent_a))
    else:
        a = np.linspace(0, np.pi, 9)
        s = np.linspace(0.06, 0.94, 8) * np.pi
        sunk_points = np.zeros((len(s), len(a)), dtype=bool)
    ss, aa = np.meshgrid(s, a, indexing="ij")
    points = shell(ss, aa, sunk_points * 0.011)
    uv = np.stack([aa / np.pi, ss / np.pi], axis=-1)
    triangles = grid_triangles(len(s), len(a))[:, ::-1]
    # A cell is vent if any of its corners is sunk: the walls of a vent are as dark as its floor.
    cell_sunk = sunk_points[:-1, :-1] | sunk_points[1:, :-1] | sunk_points[:-1, 1:] | sunk_points[1:, 1:]
    triangle_sunk = np.concatenate([cell_sunk.reshape(-1), cell_sunk.reshape(-1)])
    grid = Part(points.reshape(-1, 3), uv.reshape(-1, 2), triangles)
    # The two ends are closed with a fan each, and the underside of the rim turns in to the head.
    caps = []
    for row, tip_s in ((0, 0.0), (len(s) - 1, np.pi)):
        tip = shell(np.array([tip_s]), np.array([np.pi / 2]), np.zeros(1))[0]
        ring = points[row]
        fan = np.array([[0, k + 1, k + 2] for k in range(len(a) - 1)])
        if row == 0:
            fan = fan[:, ::-1]
        caps.append(Part(np.concatenate([tip[None, :], ring]), np.concatenate([[[0.5, tip_s / np.pi]], uv[row]]), fan))
    front_tip, back_tip = caps[0].position[0], caps[1].position[0]
    rim = np.concatenate([[front_tip], points[:, 0], [back_tip], points[::-1, -1]])
    inner = centre + (rim - centre) * np.array([0.8, 1.0, 0.86]) + np.array([0.0, 0.004, 0.0])
    count = len(rim)
    index = np.arange(count)
    following = (index + 1) % count
    under = Part(np.concatenate([rim, inner]), np.zeros((count * 2, 2)), np.concatenate([np.stack([index, following, index + count], axis=1), np.stack([following, following + count, index + count], axis=1)]))
    shell_part = join([Part(grid.position, grid.uv, triangles[~triangle_sunk])] + caps)
    dark = [under]
    if triangle_sunk.any():
        dark.append(Part(grid.position, grid.uv, triangles[triangle_sunk]))
    # Straps leave the rim ahead of the ear and behind it.
    front_strap = shell(np.array([0.4 * np.pi]), np.array([0.0]), np.zeros(1))[0]
    rear_strap = shell(np.array([0.68 * np.pi]), np.array([0.0]), np.zeros(1))[0]
    return shell_part, join(dark), [front_strap, rear_strap]


def straps(head: Head, anchors: list[np.ndarray]) -> Part:
    """The helmet's straps, right and left: two down each side of the ear to a buckle, and one under the chin."""
    parts = []
    clear = 0.0025
    back = np.array([0.0, 0.0, 1.0])
    for mirror in (1.0, -1.0):

        def on_face(y: float, z: float, lift: float = clear, mirror: float = mirror) -> np.ndarray:
            return np.array([mirror * (head.out_at(y, z) + lift), y, z])

        buckle_y, buckle_z = head.ear[1] - 0.05, head.ear[2] - 0.012
        buckle = on_face(buckle_y, buckle_z)
        for anchor in anchors:
            start = anchor * np.array([mirror * 0.93, 1.0, 1.0]) + np.array([0.0, 0.004, 0.0])
            middle = on_face((start[1] + buckle_y) / 2, (start[2] + buckle_z) / 2)
            parts.append(sweep([start, middle, buckle], [[0.0075, 0.0009]], back, 4, 4.0, turn=np.pi / 4))
        under_jaw = np.array([0.0, head.chin[1] - 0.004, head.chin[2] + 0.04])
        jaw = on_face((buckle_y + under_jaw[1]) / 2 + 0.004, (buckle_z + under_jaw[2]) / 2 + 0.004)
        corner = np.array([mirror * 0.034, under_jaw[1] + 0.006, under_jaw[2] + 0.004])
        parts.append(sweep([buckle, jaw, corner, under_jaw], [[0.0075, 0.0009]], back, 4, 4.0, turn=np.pi / 4))
    return join(parts)


def glasses(head: Head, fine: bool) -> tuple[Part, Part]:
    """Sports glasses: one lens that wraps round the face, and a frame along its top with an arm back to each ear."""
    # The lens stands off the eyes; its curve is flatter across the face than round the sides.
    reach_x = head.eye_out + 0.044
    front_z = head.eyes[2] - 0.031
    depth = 0.062
    span = np.radians(74)
    columns = 17 if fine else 7
    rows = 4 if fine else 2
    angle = np.linspace(-span, span, columns)
    x = reach_x * np.sin(angle) / np.sin(span)
    z = front_z + depth * (1 - np.cos(angle)) / (1 - np.cos(span))
    top = head.eyes[1] + 0.024 - 0.006 * (angle / span) ** 2
    # The lower edge rises over the nose and curves up towards the temples.
    bottom = head.eyes[1] - 0.031 + 0.017 * np.exp(-((angle / 0.2) ** 2)) + 0.012 * (np.abs(angle) / span) ** 3
    share = np.linspace(0, 1, rows)
    y = top[None, :] + (bottom - top)[None, :] * share[:, None]
    # A lens bulges a little from top to bottom as well.
    bulge = 0.004 * np.sin(share * np.pi)[:, None]
    points = np.stack([np.broadcast_to(x, y.shape), y, z[None, :] - bulge * np.cos(angle)[None, :]], axis=-1)
    uv = np.stack(np.broadcast_arrays(np.linspace(0, 1, columns)[None, :], share[:, None]), axis=-1)
    triangles = grid_triangles(rows, columns)
    lens_front = Part(points.reshape(-1, 3), uv.reshape(-1, 2), triangles)
    # Seen from behind as well: the same sheet facing the other way.
    lens = join([lens_front, Part(lens_front.position, lens_front.uv, triangles[:, ::-1])])
    frame_parts = [sweep(points[0] + np.array([0.0, 0.0015, -0.0005]), [[0.0022, 0.0034]], [0.0, 0.0, 1.0], 4, 3.0, turn=np.pi / 4)]
    for mirror in (1.0, -1.0):
        hinge = points[0, -1 if mirror > 0 else 0] + np.array([0.0, -0.004, 0.0])
        over_ear = np.array([mirror * (head.out_at(head.ear[1] + 0.02, head.ear[2] - 0.005) + 0.004), head.ear[1] + 0.022, head.ear[2] + 0.002])
        tip = over_ear + np.array([-mirror * 0.004, -0.012, 0.03])
        frame_parts.append(sweep([hinge, (hinge + over_ear) / 2 + np.array([mirror * 0.003, 0.0, 0.0]), over_ear, tip], [[0.0016, 0.0045], [0.0016, 0.0035], [0.0016, 0.003], [0.0016, 0.0025]], [1.0, 0.0, 0.0], 4, 3.0, turn=np.pi / 4))
    return lens, join(frame_parts)


# ---------------------------------------------------------------------------------------------
# MakeHuman's clothes


@dataclass
class Clothes:
    """A piece of MakeHuman clothing fitted to a body: its points on the standing body, and which of the body's points it hides."""

    position: np.ndarray
    uv: np.ndarray
    faces: np.ndarray  # (F, 4)
    face_uv: np.ndarray
    # For each point, the three points of the body it hangs from and how much of each.
    hangs_from: np.ndarray
    shares: np.ndarray
    hides: np.ndarray  # points of the body


def read_clothes(folder: Path, name: str, body: Body) -> Clothes:
    """Reads a .mhclo file and its mesh, and fits the mesh to the body as it now stands."""
    position_count = 0
    uv: list[list[float]] = []
    faces: list[list[int]] = []
    face_uv: list[list[int]] = []
    for line in (folder / f"{name}.obj").read_text().splitlines():
        if line.startswith("v "):
            position_count += 1
        elif line.startswith("vt "):
            uv.append([float(v) for v in line.split()[1:3]])
        elif line.startswith("f "):
            corners = [corner.split("/") for corner in line.split()[1:]]
            if len(corners) == 3:
                corners.append(corners[2])
            faces.append([int(c[0]) - 1 for c in corners])
            face_uv.append([int(c[1]) - 1 for c in corners])
    scale = {}
    hangs_from: list[list[int]] = []
    shares: list[list[float]] = []
    offsets: list[list[float]] = []
    hides: list[int] = []
    section = ""
    for line in (folder / f"{name}.mhclo").read_text().splitlines():
        parts = line.split()
        if not parts or line.startswith("#"):
            continue
        if parts[0] in ("x_scale", "y_scale", "z_scale"):
            axis = "xyz".index(parts[0][0])
            # A length on the body that the clothes' own offsets are measured against.
            scale[axis] = abs(body.position[int(parts[1]), axis] - body.position[int(parts[2]), axis]) / float(parts[3])
        elif parts[0] == "verts":
            section = "verts"
        elif parts[0] == "delete_verts":
            section = "delete"
        elif section == "verts" and len(parts) == 9:
            hangs_from.append([int(v) for v in parts[:3]])
            shares.append([float(v) for v in parts[3:6]])
            offsets.append([float(v) for v in parts[6:9]])
        elif section == "verts" and len(parts) == 1 and parts[0].lstrip("-").isdigit():
            hangs_from.append([int(parts[0])] * 3)
            shares.append([1.0, 0.0, 0.0])
            offsets.append([0.0, 0.0, 0.0])
        elif section == "delete":
            k = 0
            while k < len(parts):
                if k + 2 < len(parts) and parts[k + 1] == "-":
                    hides.extend(range(int(parts[k]), int(parts[k + 2]) + 1))
                    k += 3
                else:
                    hides.append(int(parts[k]))
                    k += 1
    if len(hangs_from) != position_count:
        raise ValueError(f"{name}: {len(hangs_from)} fitted points for a mesh of {position_count}")
    hang = np.array(hangs_from)
    share = np.array(shares)
    # The offsets are in MakeHuman's own axes, which face the other way from the game's.
    offset = np.array(offsets) * np.array([scale[0], scale[1], scale[2]]) * np.sign(MH_TO_GAME)
    position = (body.position[hang] * share[..., None]).sum(axis=1) + offset
    return Clothes(position, np.array(uv), np.array(faces), np.array(face_uv), hang, share, np.array(sorted(set(hides)), dtype=np.int64))
