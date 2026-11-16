"""The person on the bike: the MakeHuman base body, shaped, and sat on the bike in the riding pose.

Used by riders.py. Everything here is plain numpy.

MakeHuman's body is a mesh of 13,380 points that stands with its arms out, a set of "targets"
(lists of point offsets that make it male, lean, muscular, ...), a skeleton whose joints are tied to
small cubes in the mesh, and a table saying how much every point follows every bone. The body is
shaped with targets, its skeleton is moved into the pose the game's own solver calls its rest pose
(riderModelPose.ts: both feet at the same point of the stroke, hands on the hoods), and the points
follow.

Axes are the game's: x to the rider's right, y up, z backwards, metres. MakeHuman's own are
decimetres with the body facing +z, so a body is turned half a turn about y on the way in.
"""

from __future__ import annotations

import gzip
import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

DEG = np.pi / 180


def unit(v: np.ndarray) -> np.ndarray:
    v = np.asarray(v, dtype=np.float64)
    return v / max(np.linalg.norm(v), 1e-12)


def rotation(axis: np.ndarray, angle: float) -> np.ndarray:
    """A turn of `angle` radians about `axis`, as a 3x3 matrix."""
    x, y, z = unit(axis)
    c, s = np.cos(angle), np.sin(angle)
    t = 1 - c
    return np.array([[t * x * x + c, t * x * y - s * z, t * x * z + s * y], [t * x * y + s * z, t * y * y + c, t * y * z - s * x], [t * x * z - s * y, t * y * z + s * x, t * z * z + c]])


def frame(along: np.ndarray, front: np.ndarray) -> np.ndarray:
    """Axes with y along `along` and z as near `front` as that allows, as the columns of a matrix."""
    y = unit(along)
    z = unit(np.asarray(front, dtype=np.float64) - y * np.dot(front, y))
    return np.stack([np.cross(y, z), y, z], axis=1)


def turn_between(along0: np.ndarray, front0: np.ndarray, along1: np.ndarray, front1: np.ndarray) -> np.ndarray:
    """The turn that takes a limb lying along `along0`, facing `front0`, to lie along `along1` facing `front1`."""
    return frame(along1, front1) @ frame(along0, front0).T


def slerp(a: np.ndarray, b: np.ndarray, t: float) -> np.ndarray:
    """Part of the way from one turn to another."""
    relative = b @ a.T
    angle = np.arccos(np.clip((np.trace(relative) - 1) / 2, -1, 1))
    if angle < 1e-8:
        return a.copy()
    axis = np.array([relative[2, 1] - relative[1, 2], relative[0, 2] - relative[2, 0], relative[1, 0] - relative[0, 1]])
    return rotation(axis, angle * t) @ a


def twist_about(turn: np.ndarray, axis: np.ndarray) -> float:
    """How far `turn` twists about `axis`, in radians, leaving out its swing."""
    axis = unit(axis)
    # A vector square to the axis, and where the turn takes it, both flattened onto the plane across the axis.
    side = unit(np.cross(axis, [0.3, 0.5, 0.81]))
    moved = turn @ side
    moved = moved - axis * np.dot(moved, axis)
    if np.linalg.norm(moved) < 1e-9:
        return 0.0
    moved = unit(moved)
    return float(np.arctan2(np.dot(np.cross(side, moved), axis), np.dot(side, moved)))


# ---------------------------------------------------------------------------------------------
# Reading MakeHuman's files


@dataclass
class Body:
    """The base mesh. `faces` are four-cornered; `face_uv` indexes `uv` corner by corner."""

    position: np.ndarray  # (N, 3) metres, the game's axes, standing
    uv: np.ndarray  # (M, 2)
    faces: np.ndarray  # (F, 4) into position
    face_uv: np.ndarray  # (F, 4) into uv
    face_group: np.ndarray  # (F,) into groups
    groups: list[str]
    joints: dict[str, np.ndarray] = field(default_factory=dict)  # the small cubes: name -> its points

    def group_faces(self, *names: str) -> np.ndarray:
        wanted = [self.groups.index(name) for name in names]
        return np.isin(self.face_group, wanted)


MH_TO_GAME = np.array([-0.1, 0.1, -0.1])


def read_base(path: Path) -> Body:
    position: list[list[float]] = []
    uv: list[list[float]] = []
    faces: list[list[int]] = []
    face_uv: list[list[int]] = []
    face_group: list[int] = []
    groups: list[str] = []
    for line in path.read_text().splitlines():
        if line.startswith("v "):
            position.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("vt "):
            uv.append([float(x) for x in line.split()[1:3]])
        elif line.startswith("g "):
            groups.append(line.split()[1])
        elif line.startswith("f "):
            corners = [corner.split("/") for corner in line.split()[1:]]
            if len(corners) != 4:
                raise ValueError("the base mesh is expected to be all four-cornered faces")
            faces.append([int(c[0]) - 1 for c in corners])
            face_uv.append([int(c[1]) - 1 for c in corners])
            face_group.append(len(groups) - 1)
    body = Body(np.array(position) * MH_TO_GAME, np.array(uv), np.array(faces), np.array(face_uv), np.array(face_group), groups)
    for index, name in enumerate(groups):
        if name.startswith("joint-"):
            body.joints[name] = np.unique(body.faces[body.face_group == index])
    return body


def read_target(path: Path) -> tuple[np.ndarray, np.ndarray]:
    """A target: the points it moves, and by how much (already in the game's axes and metres)."""
    opener = gzip.open if path.suffix == ".gz" else open
    index: list[int] = []
    offset: list[list[float]] = []
    with opener(path, "rt") as file:
        for line in file:
            parts = line.split()
            if len(parts) == 4 and not line.startswith("#"):
                index.append(int(parts[0]))
                offset.append([float(parts[1]), float(parts[2]), float(parts[3])])
    return np.array(index, dtype=np.int64), np.array(offset, dtype=np.float64).reshape(-1, 3) * MH_TO_GAME


@dataclass
class Rig:
    names: list[str]  # parents before children
    parent: dict[str, str | None]
    head: dict[str, np.ndarray]
    tail: dict[str, np.ndarray]
    weights: np.ndarray  # (N, bones)

    def index(self, name: str) -> int:
        return self.names.index(name)

    def children(self, name: str) -> list[str]:
        return [other for other in self.names if self.parent[other] == name]

    def below(self, name: str) -> list[str]:
        """A bone and everything that hangs from it."""
        found = [name]
        for other in self.names:
            if self.parent[other] in found and other not in found:
                found.append(other)
        return found


def read_rig(rig_path: Path, weights_path: Path, body: Body) -> Rig:
    bones = json.loads(rig_path.read_text())
    table = json.loads(weights_path.read_text())["weights"]

    def place(how: dict) -> np.ndarray:
        strategy = how["strategy"]
        if strategy == "CUBE":
            return body.position[body.joints[how["cube_name"]]].mean(axis=0)
        if strategy == "VERTEX":
            return body.position[how["vertex_index"]].copy()
        if strategy == "MEAN":
            return body.position[how["vertex_indices"]].mean(axis=0)
        raise ValueError(f"unknown way of placing a joint: {strategy}")

    names: list[str] = []
    waiting = list(bones)
    while waiting:
        for name in list(waiting):
            parent = bones[name].get("parent") or None
            if parent is None or parent in names:
                names.append(name)
                waiting.remove(name)
    weights = np.zeros((len(body.position), len(names)))
    for name, pairs in table.items():
        if name in names and pairs:
            pairs = np.array(pairs)
            weights[pairs[:, 0].astype(np.int64), names.index(name)] = pairs[:, 1]
    return Rig(
        names,
        {name: bones[name].get("parent") or None for name in names},
        {name: place(bones[name]["head"]) for name in names},
        {name: place(bones[name]["tail"]) for name in names},
        weights,
    )


# ---------------------------------------------------------------------------------------------
# Shaping


# A fit young man who rides a lot: lean, with more muscle than average, mostly in the legs.
SHAPE = [
    ("macrodetails/universal-male-young-averagemuscle-averageweight", 0.42),
    ("macrodetails/universal-male-young-maxmuscle-averageweight", 0.28),
    ("macrodetails/universal-male-young-averagemuscle-minweight", 0.18),
    ("macrodetails/universal-male-young-maxmuscle-minweight", 0.12),
    ("macrodetails/caucasian-male-young", 1.0),
    ("macrodetails/proportions/male-young-averagemuscle-averageweight-idealproportions", 0.5),
    ("legs/l-upperleg-muscle-incr", 0.5),
    ("legs/r-upperleg-muscle-incr", 0.5),
    ("legs/l-lowerleg-muscle-incr", 0.6),
    ("legs/r-lowerleg-muscle-incr", 0.6),
    ("stomach/stomach-tone-incr", 0.5),
    ("torso/torso-vshape-incr", 0.15),
]


def shape(body: Body, targets: Path, tall_m: float, recipe: list[tuple[str, float]] = SHAPE) -> None:
    """Applies the targets, then makes the body `tall_m` tall, standing on the ground."""
    for name, amount in recipe:
        index, offset = read_target(targets / f"{name}.target.gz")
        body.position[index] += offset * amount
    skin_points = np.unique(body.faces[body.group_faces("body")])
    low, high = body.position[skin_points, 1].min(), body.position[skin_points, 1].max()
    body.position[:, 1] -= low
    body.position *= tall_m / (high - low)


# The middle of the shoulder joint lies this far along MakeHuman's "shoulder01" bone, which runs
# from the end of the collar bone out to the top of the arm.
SHOULDER_JOINT_ALONG = 0.6


def shoulder_joint(rig: Rig, side: str) -> np.ndarray:
    name = f"shoulder01.{side}"
    return rig.head[name] + (rig.tail[name] - rig.head[name]) * SHOULDER_JOINT_ALONG


# ---------------------------------------------------------------------------------------------
# Posing


@dataclass
class Posed:
    """Where each bone has gone: a point `p` that follows bone b ends at head[b] + turn[b] @ stretch(p - rest_head[b])."""

    turn: dict[str, np.ndarray]
    head: dict[str, np.ndarray]
    stretch: dict[str, float]
    # The line a bone stretches along, where that is not its own length (the upper arm's two bones stretch along the arm).
    axis: dict[str, np.ndarray] = field(default_factory=dict)

    def along(self, rig: Rig, bone: str) -> np.ndarray:
        return unit(self.axis[bone]) if bone in self.axis else unit(rig.tail[bone] - rig.head[bone])

    def carry(self, rig: Rig, bone: str, point: np.ndarray) -> np.ndarray:
        along = self.along(rig, bone)
        local = point - rig.head[bone]
        local = local + along * np.dot(local, along) * (self.stretch[bone] - 1)
        return self.head[bone] + self.turn[bone] @ local


def skin(rig: Rig, posed: Posed, position: np.ndarray, weights: np.ndarray, normal: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray | None]:
    """Moves points (and, if given, their normals) with the bones they follow."""
    out = np.zeros_like(position)
    out_normal = np.zeros_like(position) if normal is not None else None
    for b, name in enumerate(rig.names):
        w = weights[:, b]
        used = w > 0
        if not used.any():
            continue
        along = posed.along(rig, name)
        local = position[used] - rig.head[name]
        local = local + np.outer(local @ along, along) * (posed.stretch[name] - 1)
        out[used] += w[used, None] * (posed.head[name] + local @ posed.turn[name].T)
        if normal is not None and out_normal is not None:
            out_normal[used] += w[used, None] * (normal[used] @ posed.turn[name].T)
    if out_normal is not None:
        out_normal /= np.maximum(np.linalg.norm(out_normal, axis=1, keepdims=True), 1e-12)
    return out, out_normal


FINGERS = {2: "index", 3: "middle", 4: "ring", 5: "little"}

# How the hand lies on a brake hood. Angles in degrees.
GRIP = {
    # The way the fingers point from the wrist (ahead and down onto the hood), and the way the palm
    # faces (down onto the hood, turned partly in towards the bike), for the right hand.
    "fingers": (-0.03, -0.3, -1.0),
    "palm": (-0.55, -0.83, 0.0),
    # Each finger curls at its three joints: the first lies along the front of the hood, the others wrap round under it.
    "curl": {2: (34, 46, 24), 3: (52, 58, 30), 4: (60, 64, 34), 5: (64, 66, 36)},
    # The fingers fan a little: degrees about the palm's own direction, positive towards the thumb.
    "spread": {2: 6, 3: 1, 4: -4, 5: -9},
    # The thumb comes round the inside of the hood: about the fingers' direction, then curled.
    "thumb_in": 30,
    "thumb_down": 30,
    "thumb_curl": (6, 20, 26),
}


def pose(rig: Rig, fit: dict, body_position: np.ndarray, log=print) -> tuple[Posed, dict]:
    """Moves the skeleton from standing to the solver's rest pose on the bike."""
    joints = {name: np.array(value) for name, value in fit["rest"]["joints"].items()}
    rider = fit["rider"]
    forward = np.array([0.0, 0.0, -1.0])
    across = np.array([1.0, 0.0, 0.0])
    posed = Posed({}, {}, {})
    notes: dict = {}

    def follow(name: str) -> None:
        parent = rig.parent[name]
        if parent is None:
            posed.turn[name] = np.eye(3)
            posed.head[name] = rig.head[name].copy()
        else:
            posed.turn[name] = posed.turn[parent].copy()
            posed.head[name] = posed.carry(rig, parent, rig.head[name])
        posed.stretch[name] = 1.0

    def chain(names: list[str]) -> None:
        for name in rig.names:
            if name in names:
                follow(name)

    # --- the trunk: tipped forward at the hips, the back rounded, until the shoulders are where the solver has them
    hip_rest = (rig.head["upperleg01.L"] + rig.head["upperleg01.R"]) / 2
    shoulder_rest = (shoulder_joint(rig, "L") + shoulder_joint(rig, "R")) / 2
    hip = np.array(rider["hip"])
    # Reaching for the bars rolls the shoulders forward of the chest, so the chest itself sits a little further back.
    # They are also shrugged a little towards the ears, as the arms take some of the rider's weight.
    chest_target = np.array(rider["shoulder"]) + np.array([0.0, -0.018, 0.03])
    spine = ["spine05", "spine04", "spine03", "spine02", "spine01"]
    # Most of the bend is low in the back; the chest stays fairly flat.
    share = {"spine05": 0.14, "spine04": 0.26, "spine03": 0.3, "spine02": 0.2, "spine01": 0.1}
    round_back = 34 * DEG
    upper = [name for name in rig.names if name not in rig.below("upperleg01.L") and name not in rig.below("upperleg01.R")]
    tilt = 45 * DEG
    spread = 1.0
    for _ in range(12):
        for name in upper:
            follow(name)
            if name == "root":
                posed.turn[name] = rotation(across, -tilt)
                posed.head[name] = hip + posed.turn[name] @ (rig.head[name] - hip_rest)
            elif name in spine:
                parent = rig.parent[name]
                assert parent is not None
                # Spread apart along the back, or drawn together, so the trunk is the solver's length.
                carried = posed.carry(rig, parent, rig.head[name])
                posed.head[name] = posed.head[parent] + (carried - posed.head[parent]) * spread
                posed.turn[name] = rotation(across, -round_back * share[name]) @ posed.turn[parent]
        now = (posed.carry(rig, "shoulder01.L", shoulder_joint(rig, "L")) + posed.carry(rig, "shoulder01.R", shoulder_joint(rig, "R"))) / 2
        have, want = now - hip, chest_target - hip
        tilt += np.arctan2(have[1], -have[2]) - np.arctan2(want[1], -want[2])
        spread *= 1 + (np.linalg.norm(want) / np.linalg.norm(have) - 1) * 1.25
    notes["pelvis_tilt_deg"] = tilt / DEG
    notes["trunk_spread"] = spread
    notes["chest_miss_mm"] = float(np.linalg.norm(now - chest_target) * 1000)
    notes["trunk_rest_m"] = float(np.linalg.norm(shoulder_rest - hip_rest))

    for side, sign in (("L", -1.0), ("R", 1.0)):
        # --- the shoulder girdle: the collar bone swings the shoulder joint to where the solver has it
        shoulder = joints[f"shoulder{side}"]
        elbow = joints[f"elbow{side}"]
        wrist = joints[f"wrist{side}"]
        clavicle = f"clavicle.{side}"
        joint_rest = shoulder_joint(rig, side)
        was = posed.carry(rig, f"shoulder01.{side}", joint_rest) - posed.head[clavicle]
        wanted = shoulder - posed.head[clavicle]
        swing_axis = np.cross(was, wanted)
        swing = np.arctan2(np.linalg.norm(swing_axis), np.dot(was, wanted))
        arm = rig.below(clavicle)
        chain(arm)
        posed.turn[clavicle] = rotation(swing_axis, swing) @ posed.turn[clavicle]
        posed.stretch[clavicle] = float(np.linalg.norm(wanted) / np.linalg.norm(was))
        chain(arm[1:])
        notes[f"clavicle_swing_deg_{side}"] = swing / DEG
        notes[f"clavicle_stretch_{side}"] = posed.stretch[clavicle]

        # --- the arm: its rest pose points out and down with the point of the elbow to the back
        pole = unit(np.array([sign * 0.5, -0.8, 0.3]))
        back = np.array([0.0, 0.0, 1.0])
        cap, upper_arm, lower_arm, hand = f"shoulder01.{side}", f"upperarm01.{side}", f"lowerarm01.{side}", f"wrist.{side}"
        rest_upper = rig.head[lower_arm] - joint_rest
        rest_lower = rig.head[hand] - rig.head[lower_arm]
        arm_turn = turn_between(rest_upper, back, elbow - shoulder, pole)
        arm_stretch = float(np.linalg.norm(elbow - shoulder) / np.linalg.norm(rest_upper))
        # The cap of the shoulder goes half way with the arm, about the joint.
        posed.turn[cap] = slerp(posed.turn[clavicle], arm_turn, 0.5)
        posed.head[cap] = shoulder + posed.turn[cap] @ (rig.head[cap] - joint_rest)
        for name in (upper_arm, f"upperarm02.{side}"):
            posed.turn[name] = arm_turn
            posed.stretch[name] = arm_stretch
            posed.axis[name] = rest_upper
            from_joint = rig.head[name] - joint_rest
            from_joint = from_joint + unit(rest_upper) * np.dot(from_joint, unit(rest_upper)) * (arm_stretch - 1)
            posed.head[name] = shoulder + arm_turn @ from_joint
        chain(rig.below(f"upperarm02.{side}")[1:])
        posed.turn[lower_arm] = turn_between(rest_lower, back, wrist - elbow, pole)
        posed.head[lower_arm] = elbow
        posed.stretch[lower_arm] = float(np.linalg.norm(wrist - elbow) / np.linalg.norm(rest_lower))
        posed.axis[lower_arm] = rest_lower
        chain(rig.below(lower_arm)[1:])
        posed.stretch[f"lowerarm02.{side}"] = posed.stretch[lower_arm]
        posed.axis[f"lowerarm02.{side}"] = rest_lower
        notes[f"upper_arm_stretch_{side}"] = arm_stretch
        notes[f"fore_arm_stretch_{side}"] = posed.stretch[lower_arm]

        # --- the hand on the hood
        knuckles = [rig.head[f"finger{i}-1.{side}"] for i in (2, 3, 4, 5)]
        rest_fingers = unit(np.mean(knuckles, axis=0) - rig.head[hand])
        rest_across = knuckles[0] - knuckles[3]  # little finger to first finger
        rest_palm = unit(np.cross(rest_fingers, rest_across))
        # The palm faces down when the body stands with its arms out.
        if rest_palm[1] > 0:
            rest_palm = -rest_palm
        mirror = np.array([sign, 1.0, 1.0])
        to_fingers = unit(np.array(GRIP["fingers"]) * mirror)
        to_palm = np.array(GRIP["palm"]) * mirror
        hand_turn = turn_between(rest_fingers, rest_palm, to_fingers, to_palm)
        # The forearm twists towards the hand along its length; MakeHuman gives the lower half its own bone for that.
        fore_axis = unit(wrist - elbow)
        twist = twist_about(hand_turn @ posed.turn[lower_arm].T, fore_axis)
        posed.turn[f"lowerarm02.{side}"] = rotation(fore_axis, twist * 0.62) @ posed.turn[lower_arm]
        posed.turn[lower_arm] = rotation(fore_axis, twist * 0.12) @ posed.turn[lower_arm]
        posed.head[f"lowerarm02.{side}"] = posed.carry(rig, lower_arm, rig.head[f"lowerarm02.{side}"])
        chain(rig.below(f"lowerarm02.{side}")[1:])
        posed.turn[hand] = hand_turn
        posed.head[hand] = wrist
        chain(rig.below(hand)[1:])
        notes[f"forearm_twist_deg_{side}"] = twist / DEG

        for finger, curls in GRIP["curl"].items():
            direction = unit(rig.tail[f"finger{finger}-1.{side}"] - rig.head[f"finger{finger}-1.{side}"])
            hinge = unit(np.cross(direction, rest_palm))
            for joint, curl in enumerate(curls, start=1):
                name = f"finger{finger}-{joint}.{side}"
                parent = rig.parent[name]
                assert parent is not None
                posed.turn[name] = posed.turn[parent] @ rotation(hinge, curl * DEG)
                if joint == 1:
                    # Positive spread turns a finger towards the thumb: about the palm's direction, mirrored for the left hand.
                    posed.turn[name] = posed.turn[name] @ rotation(rest_palm, -sign * GRIP["spread"][finger] * DEG)
                posed.head[name] = posed.carry(rig, parent, rig.head[name])
                posed.stretch[name] = 1.0
        # The thumb: brought round under the palm about the way the fingers point, then bent at its joints.
        # Axes made with a cross product mirror themselves from one hand to the other; the others need the sign.
        thumb_dir = unit(rig.tail[f"finger1-1.{side}"] - rig.head[f"finger1-1.{side}"])
        thumb_hinge = unit(np.cross(thumb_dir, rest_palm))
        for joint, curl in enumerate(GRIP["thumb_curl"], start=1):
            name = f"finger1-{joint}.{side}"
            parent = rig.parent[name]
            assert parent is not None
            local = rotation(thumb_hinge, curl * DEG)
            if joint == 1:
                local = rotation(rest_fingers, sign * GRIP["thumb_in"] * DEG) @ rotation(thumb_hinge, GRIP["thumb_down"] * DEG) @ local
            posed.turn[name] = posed.turn[parent] @ local
            posed.head[name] = posed.carry(rig, parent, rig.head[name])
            posed.stretch[name] = 1.0

        # --- the leg
        hip_joint, knee, ankle = joints[f"hip{side}"], joints[f"knee{side}"], joints[f"ankle{side}"]
        thigh, shin, foot = f"upperleg01.{side}", f"lowerleg01.{side}", f"foot.{side}"
        leg = rig.below(thigh)
        chain(leg)
        rest_thigh = rig.head[shin] - rig.head[thigh]
        rest_shin = rig.head[foot] - rig.head[shin]
        front = (knee - hip_joint) + (knee - ankle)
        posed.turn[thigh] = turn_between(rest_thigh, forward, knee - hip_joint, front)
        posed.head[thigh] = hip_joint
        posed.stretch[thigh] = float(np.linalg.norm(knee - hip_joint) / np.linalg.norm(rest_thigh))
        posed.axis[thigh] = rest_thigh
        chain(leg[1:])
        posed.stretch[f"upperleg02.{side}"] = posed.stretch[thigh]
        posed.axis[f"upperleg02.{side}"] = rest_thigh
        chain(rig.below(f"upperleg02.{side}")[1:])
        posed.turn[shin] = turn_between(rest_shin, forward, ankle - knee, front)
        posed.head[shin] = knee
        posed.stretch[shin] = float(np.linalg.norm(ankle - knee) / np.linalg.norm(rest_shin))
        posed.axis[shin] = rest_shin
        chain(rig.below(shin)[1:])
        posed.stretch[f"lowerleg02.{side}"] = posed.stretch[shin]
        posed.axis[f"lowerleg02.{side}"] = rest_shin
        chain(rig.below(f"lowerleg02.{side}")[1:])
        notes[f"thigh_stretch_{side}"] = posed.stretch[thigh]
        notes[f"shin_stretch_{side}"] = posed.stretch[shin]
        # The foot: straight ahead (a standing body's feet turn out a little), toes down by the solver's ankling angle.
        toes = rig.head[f"toe2-1.{side}"] - rig.head[foot]
        splay = np.arctan2(toes[0], -toes[2])
        foot_bone = np.array(fit["rest"]["bones"][fit["bone"][f"foot{side}"]]).reshape(4, 4).T[:3, :3]
        posed.turn[foot] = foot_bone @ rotation([0, 1, 0], splay)
        posed.head[foot] = ankle
        chain(rig.below(foot)[1:])
        notes[f"foot_splay_deg_{side}"] = splay / DEG

    # --- neck and head: the head is held up to look along the road, the neck bends back to carry it there
    head_points = body_position[rig.weights[:, rig.index("head")] > 0.9]
    skull_rest = (head_points.max(axis=0) + head_points.min(axis=0)) / 2
    look_down = 6 * DEG
    head_turn = rotation(across, -look_down)
    head_at = np.array(rider["head"]) - head_turn @ (skull_rest - rig.head["head"])
    neck = ["neck01", "neck02", "neck03"]
    chest_turn = posed.turn["spine01"]
    neck_from = posed.carry(rig, "spine01", rig.head["neck01"])
    rest_length = np.linalg.norm(rig.head["head"] - rig.head["neck01"])
    notes["neck_stretch"] = float(np.linalg.norm(head_at - neck_from) / rest_length)
    notes["neck_rest_m"] = float(rest_length)
    for step, name in enumerate(neck):
        t = np.linalg.norm(rig.head[name] - rig.head["neck01"]) / rest_length
        posed.turn[name] = slerp(chest_turn, head_turn, (step + 1) / (len(neck) + 1))
        posed.head[name] = neck_from + (head_at - neck_from) * t
        posed.stretch[name] = 1.0
    chain(rig.below("head"))
    posed.turn["head"] = head_turn
    posed.head["head"] = head_at
    chain(rig.below("head")[1:])
    for name, value in notes.items():
        log(f"  {name}: {value:.3f}")
    return posed, notes
