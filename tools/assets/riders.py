# /// script
# requires-python = "==3.11.*"
# dependencies = ["numpy", "scipy", "pillow", "bpy==5.0.1"]
# ///
"""Builds the rider and the road bike the game draws: for other riders on the road, and for the rider's own bars and hands.

Run with `uv run tools/assets/riders.py`. Output goes to client/public/assets/riders/. The first
run downloads about 290 MB into tools/assets/cache/riders/ (MakeHuman's asset pack is most of it)
and Blender as a Python module (about 220 MB, kept by uv); after that a run takes half a minute.

Where everything comes from, all of it free to use in a game that is sold (docs/licenses.md):

  the body     MakeHuman's base mesh, its shaping targets, its skeleton and skin weights, as kept
               in the MPFB2 add-on's repository, and a skin picture and a pair of shoes from
               MakeHuman's own asset pack. All CC0.
  the kit      painted here over the skin (rider_paint.py): jersey, bib shorts, socks, gloves,
               with their seams and hems as relief. Ours.
  the helmet, the glasses, the bike
               modelled here from measurements (rider_gear.py, rider_bike.py). Ours. No maker's
               shapes or markings are copied; the only name on anything is Rivid's.
  the tools    numpy, scipy (BSD), Pillow (MIT-CMU), Blender as `bpy` (GPL: it is run, not shipped;
               what it writes is ours).

How it goes:

  1. The body is shaped (a lean, fit young man of 1.80 m) and its skeleton is moved from standing
     into the pose the game's own solver calls its rest pose: on the bike, hands on the hoods, both
     feet at the same point of the pedal stroke (rider_human.py). Where the saddle, bars, pedals
     and joints are comes from tools/assets/rider_fit.json, which the game's tests write from
     client/src/world/riderModelPose.ts and check, so bike, body and solver cannot drift apart.
  2. From there on the body follows the solver's own handful of rigid bones (pelvis, chest, head,
     upper arms, forearms, thighs, shins, feet; the hands go with the bars). The game needs to
     know nothing of anatomy: it moves those bones and the graphics card moves the skin.
  3. Blender thins the body to what a rider at three metres is worth, and to much less for one
     far away. Helmet, glasses, shoes and bike are added, each corner is told how much of the sky
     it can see, and everything is packed into one file of numbers.
  4. The kit is painted through the triangles of the thinned mesh, so its hems are straight on
     the mesh that is actually drawn.

Written:
  rider.json         what follows, and where each mesh is in rider.bin (read by riderAsset.ts)
  rider.bin          four meshes: "near" and "far" (a whole rider and bike, about 25,000 and 4,000
                     triangles), "cockpitArms" and "cockpitBike" (the rider's own view, cut finer)
  rider-colour.jpg   the body: skin, hair and cloth, the jersey left white for each rider's colour
  rider-detail.jpg   its relief (two numbers of a normal) and roughness
  rider-kit.png      where the jersey's two colours go, what long sleeves and gloves would cover, what is skin
  rider-marks.png    the wordmark that goes on the frame, the rims and the jersey

`--sheet PATH` also writes pictures of the meshes drawn without a graphics card, for checking them by eye.
`--no-pictures` rebuilds the meshes alone and keeps the pictures made last time.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.spatial import cKDTree

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))

import rider_bike
import rider_blender
import rider_gear
import rider_human as human
import rider_paint
import rider_sheet
from rider_mesh import Part, Surface, surface_of

CACHE = HERE / "cache" / "riders"
OUT = HERE.parent.parent / "client" / "public" / "assets" / "riders"
FIT = HERE / "rider_fit.json"
HEADERS = {"User-Agent": "cycling-game-asset-fetch/0.1"}

# MakeHuman's base body, targets and skeleton, as kept in the MPFB2 add-on's repository, at one fixed commit.
MPFB = "https://raw.githubusercontent.com/makehumancommunity/mpfb2/9de0707fdc88438d7c53a1a2ac7937d9221e2431/src/mpfb/data"
# MakeHuman's own skins, shoes and so on.
SYSTEM_ASSETS = "https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip"


SKIN = "skins/young_caucasian_male/young_lightskinned_male_diffuse.png"

# The solver's rider (riderModelPose.ts) is this tall.
RIDER_TALL_M = 1.8


def log(message: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)


def fetch(url: str, path: Path) -> Path:
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        log(f"downloading {url.rsplit('/', 1)[-1]}")
        request = urllib.request.Request(url, headers=HEADERS)
        partial = path.with_suffix(path.suffix + ".part")
        with urllib.request.urlopen(request) as response, open(partial, "wb") as file:
            while chunk := response.read(1 << 20):
                file.write(chunk)
        partial.rename(path)
    return path


def mpfb(relative: str) -> Path:
    return fetch(f"{MPFB}/{relative}", CACHE / "mpfb2" / relative)


def system_assets() -> Path:
    """MakeHuman's asset pack, unpacked."""
    folder = CACHE / "makehuman" / "pack"
    if not (folder / "skins").exists():
        archive = fetch(SYSTEM_ASSETS, CACHE / "makehuman" / "system_assets_cc0.zip")
        log("unpacking MakeHuman's assets")
        with zipfile.ZipFile(archive) as pack:
            pack.extractall(folder)
    return folder


FORMAT_VERSION = 1
# MakeHuman's mesh is at its finest in the hands: thinned evenly, the two of them take a quarter of
# the body's triangles, for something that is wrapped round a brake hood and seldom looked at. So
# everything but the hands keeps its triangles a little longer. A little is all it takes: at 0.2
# for the head alone, a shin was left fifty triangles.
KEEP_ALL_BUT_HANDS = 0.01
KEEP_FACTOR = 1.0
# Triangles the body may have in each mesh. The bike and what the rider wears come on top.
BODY_TRIANGLES = {"near": 9_600, "far": 1_360}


def to_game_bones(rig: human.Rig, fit: dict) -> np.ndarray:
    """
    How much each of MakeHuman's bones belongs to each of the game's. The game's skeleton is the
    solver's handful of rigid pieces (riderModelPose.ts); the body was posed with MakeHuman's full
    skeleton, and from there on only has to follow those pieces. (bones of MakeHuman, bones of the game)
    """
    bone = fit["bone"]
    table = np.zeros((len(rig.names), len(bone)))

    def give(name: str, **shares: float) -> None:
        for game, share in shares.items():
            table[rig.index(name), bone[game]] = share

    for name in ("root", "spine05", "pelvis.L", "pelvis.R"):
        give(name, pelvis=1)
    give("spine04", pelvis=0.75, chest=0.25)
    give("spine03", pelvis=0.4, chest=0.6)
    give("spine02", pelvis=0.1, chest=0.9)
    give("spine01", chest=1)
    give("neck01", chest=0.7, head=0.3)
    give("neck02", chest=0.4, head=0.6)
    give("neck03", chest=0.15, head=0.85)
    for name in rig.below("head"):
        give(name, head=1)
    for side in ("L", "R"):
        give(f"breast.{side}", chest=1)
        give(f"clavicle.{side}", chest=1)
        give(f"shoulder01.{side}", **{"chest": 0.6, f"upperArm{side}": 0.4})
        for name in (f"upperarm01.{side}", f"upperarm02.{side}"):
            give(name, **{f"upperArm{side}": 1})
        for name in (f"lowerarm01.{side}", f"lowerarm02.{side}"):
            give(name, **{f"foreArm{side}": 1})
        # The hands hold the hoods, so they turn with the bars.
        for name in rig.below(f"wrist.{side}"):
            give(name, steer=1)
        for name in (f"upperleg01.{side}", f"upperleg02.{side}"):
            give(name, **{f"thigh{side}": 1})
        for name in (f"lowerleg01.{side}", f"lowerleg02.{side}"):
            give(name, **{f"shin{side}": 1})
        for name in rig.below(f"foot.{side}"):
            give(name, **{f"foot{side}": 1})
    missing = [name for name, row in zip(rig.names, table) if row.sum() == 0]
    if missing:
        raise ValueError(f"bones without a place in the game's skeleton: {missing}")
    return table


def four_bones(weights: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The four bones each corner follows most, and how much, adding up to one."""
    order = np.argsort(-weights, axis=1)[:, :4]
    kept = np.take_along_axis(weights, order, axis=1)
    kept /= np.maximum(kept.sum(axis=1, keepdims=True), 1e-12)
    order[kept == 0] = 0
    return order, kept


def body_surface(
    position: np.ndarray, faces: np.ndarray, face_uv: np.ndarray, uv: np.ndarray, weights: np.ndarray, triangles_wanted: int, keep: np.ndarray | None, material: int, carried: np.ndarray | None = None
) -> tuple[Surface, np.ndarray | None]:
    """
    Part of the posed body as a surface the game can draw, thinned to about `triangles_wanted`
    triangles; and whatever its points carried (see `rider_blender.thin`), now one row for every corner.
    """
    used = np.unique(faces)
    renumber = np.full(len(position), -1, dtype=np.int64)
    renumber[used] = np.arange(len(used))
    p, normal, corner_uv, w, triangles, carried_out = rider_blender.thin(
        position[used], renumber[faces], uv[face_uv], weights[used], triangles_wanted, None if keep is None else keep[used], KEEP_FACTOR, carried=None if carried is None else carried[used]
    )
    bones, shares = four_bones(w)
    n = len(p)
    surface = Surface(p, normal, corner_uv, bones, shares, np.full(n, material, dtype=np.int64), np.full(n, rider_bike.GROUP["body"], dtype=np.int64), np.ones(n), triangles)
    return surface, carried_out


def pack(meshes: dict[str, Surface]) -> tuple[bytes, dict]:
    """The meshes as one file of numbers, and where in it each part is. Read by riderAsset.ts."""
    blob = bytearray()
    listing: dict = {}

    def put(array: np.ndarray) -> int:
        while len(blob) % 4:
            blob.append(0)
        at = len(blob)
        blob.extend(array.tobytes())
        return at

    for name, surface in meshes.items():
        n = len(surface.position)
        normal = np.zeros((n, 4), dtype=np.int8)
        normal[:, :3] = np.round(surface.normal * 127)
        weights = np.round(surface.weights * 255).astype(np.int64)
        # Rounding must not lose or gain anything: what is over or short goes to the strongest bone.
        weights[:, 0] += 255 - weights.sum(axis=1)
        look = np.zeros((n, 4), dtype=np.uint8)
        look[:, 0] = surface.material
        look[:, 1] = np.round(np.clip(surface.shade, 0, 1) * 255)
        wide = n > 65535
        listing[name] = {
            "corners": n,
            "triangles": len(surface.triangles),
            "position": put(surface.position.astype("<f4")),
            "normal": put(normal),
            "uv": put(surface.uv.astype("<f4")),
            "bones": put(surface.bones.astype(np.uint8)),
            "weights": put(weights.astype(np.uint8)),
            "look": put(look),
            "index": put(surface.triangles.astype("<u4" if wide else "<u2")),
            "wideIndex": wide,
            "low": surface.position.min(axis=0).round(4).tolist(),
            "high": surface.position.max(axis=0).round(4).tolist(),
        }
    return bytes(blob), listing



SHOES = "shoes05"
# The share of the shoes' triangles that is kept.
SHOE_KEPT = 0.32


def carried_by(rig: human.Rig, posed: human.Posed, bone: str) -> np.ndarray:
    """The move a rigid thing makes when it follows one of MakeHuman's bones from standing to the riding pose, as a 4x4 matrix."""
    matrix = np.eye(4)
    matrix[:3, :3] = posed.turn[bone]
    matrix[:3, 3] = posed.head[bone] - posed.turn[bone] @ rig.head[bone]
    return matrix


def measure_head(body: human.Body, rig: human.Rig) -> rider_gear.Head:
    """What the helmet and glasses are fitted to, on the standing body."""
    skin_points = np.unique(body.faces[body.group_faces("body")])
    on_head = skin_points[rig.weights[skin_points][:, [rig.index(name) for name in ["neck03", *rig.below("head")]]].sum(axis=1) > 0.5]
    points = body.position[on_head]
    solid = body.position[skin_points[rig.weights[skin_points, rig.index("head")] > 0.9]]
    eye_l, eye_r = (body.position[body.joints[f"joint-{side}-eye"]].mean(axis=0) for side in "lr")
    front = points[points[:, 2] < solid[:, 2].min() + 0.06]
    return rider_gear.Head(
        points=points,
        skull=(solid.max(axis=0) + solid.min(axis=0)) / 2,
        eyes=(eye_l + eye_r) / 2,
        eye_out=float(abs(eye_r[0] - eye_l[0]) / 2),
        ear=points[np.argmax(points[:, 0])],
        chin=front[np.argmin(front[:, 1])],
    )


def gear(head: rider_gear.Head, rig: human.Rig, posed: human.Posed, fit: dict, fine: bool) -> Surface:
    """Helmet, straps and glasses, on the head in the riding pose."""
    material, bone, group = rider_bike.MATERIAL, fit["bone"]["head"], rider_bike.GROUP["body"]
    to_pose = carried_by(rig, posed, "head")
    out = Surface()
    shell, dark, anchors = rider_gear.helmet(head, fine)
    out.add(surface_of(shell.moved(to_pose), bone, material["helmet"], group, hard_deg=50))
    out.add(surface_of(dark.moved(to_pose), bone, material["vent"], group, hard_deg=50))
    if fine:
        out.add(surface_of(rider_gear.straps(head, anchors).moved(to_pose), bone, material["plastic"], group, hard_deg=60))
    lens, frame = rider_gear.glasses(head, fine)
    out.add(surface_of(lens.moved(to_pose), bone, material["lens"], group, hard_deg=80))
    if fine:
        out.add(surface_of(frame.moved(to_pose), bone, material["plastic"], group, hard_deg=60))
    return out


def eyes(body: human.Body, position: np.ndarray, rig: human.Rig, posed: human.Posed, fit: dict) -> Surface:
    """The eyeballs. Their texture coordinate says how far round from the front of the eye a point is."""
    out = Surface()
    gaze = posed.turn["head"] @ np.array([0.0, 0.0, -1.0])
    for side in "lr":
        faces = body.faces[body.group_faces(f"helper-{side}-eye")]
        used = np.unique(faces)
        renumber = np.full(len(position), -1, dtype=np.int64)
        renumber[used] = np.arange(len(used))
        points = position[used]
        centre = points.mean(axis=0)
        outward = points - centre
        outward /= np.maximum(np.linalg.norm(outward, axis=1, keepdims=True), 1e-9)
        round_from_front = np.arccos(np.clip(outward @ gaze, -1, 1)) / np.pi
        part = Part(points, np.stack([round_from_front, np.zeros(len(points))], axis=1), triangles_of(renumber[faces]))
        out.add(surface_of(part, fit["bone"]["head"], rider_bike.MATERIAL["eye"], rider_bike.GROUP["body"], hard_deg=180))
    return out


def shoes(body: human.Body, rig: human.Rig, posed: human.Posed, fit: dict) -> tuple[Surface, np.ndarray]:
    """MakeHuman's trainers on the feet, in the riding pose, and the points of the body they hide."""
    clothes = rider_gear.read_clothes(system_assets() / "clothes" / SHOES, SHOES, body)
    # MakeHuman hangs clothes from helper points that follow no bone, so each point of a shoe follows what the nearest skin does.
    skin_points = np.unique(body.faces[body.group_faces("body")])
    _, nearest = cKDTree(body.position[skin_points]).query(clothes.position)
    weights = rig.weights[skin_points[nearest]]
    position, _ = human.skin(rig, posed, clothes.position, weights)
    ankle_y = rig.head["foot.R"][1]
    floor_y = clothes.position[:, 1].min()
    # The mesh comes with socks: they are left out, as the body has its own painted on. The cut is
    # made a little way up the sock, where shoe-white meets the painted sock's white and cannot be seen.
    faces = clothes.faces[(clothes.position[clothes.faces][..., 1] < ankle_y + 0.04).all(axis=1)]
    face_height = clothes.position[faces][..., 1].max(axis=1)
    is_sole = face_height < floor_y + 0.021
    out = Surface()
    for part_faces, material in ((faces[~is_sole], "shoe"), (faces[is_sole], "sole")):
        used = np.unique(part_faces)
        renumber = np.full(len(position), -1, dtype=np.int64)
        renumber[used] = np.arange(len(used))
        # The place on the shoe (ahead of the ankle, above the ground) goes with each corner, for the shader's markings.
        place = np.stack([-(clothes.position[used, 2] - rig.head["foot.R"][2]), clothes.position[used, 1] - floor_y], axis=1)
        part = Part(position[used], place, triangles_of(renumber[part_faces]))
        # A trainer has more triangles than a rider's foot is worth.
        wanted = int(len(part.triangles) * SHOE_KEPT)
        thinned = rider_blender.thin(part.position, part.triangles, part.uv[part.triangles], np.ones((len(part.position), 1)), wanted)
        surface = surface_of(Part(thinned[0], thinned[2], thinned[4]), 0, rider_bike.MATERIAL[material], rider_bike.GROUP["body"], hard_deg=60)
        surface.bones[:, 0] = np.where(surface.position[:, 0] < 0, fit["bone"]["footL"], fit["bone"]["footR"])
        out.add(surface)
    return out, clothes.hides



def standing_facts(body: human.Body, rig: human.Rig, skin_faces: np.ndarray) -> np.ndarray:
    """
    What the painter needs to know about every point of the body as it stands, before it is posed:
    where it is, how far its surface faces up, and which part of the body it belongs to
    (rider_paint.CHANNELS). (points, 12)
    """
    standing = body.position
    triangles = triangles_of(body.faces[skin_faces])
    corners = standing[triangles]
    face_normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    normal = np.zeros_like(standing)
    for k in range(3):
        np.add.at(normal, triangles[:, k], face_normal)
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)

    def share(*names: str) -> np.ndarray:
        return rig.weights[:, [rig.index(name) for name in names]].sum(axis=1)

    hands = rig.below("wrist.L") + rig.below("wrist.R")
    return np.concatenate(
        [
            standing,
            normal[:, 1:2],
            np.stack(
                [
                    share("upperarm01.L", "upperarm02.L", "lowerarm01.L", "lowerarm02.L") + 0.4 * share("shoulder01.L"),
                    share("upperarm01.R", "upperarm02.R", "lowerarm01.R", "lowerarm02.R") + 0.4 * share("shoulder01.R"),
                    share("upperleg01.L", "upperleg02.L", "lowerleg01.L", "lowerleg02.L"),
                    share("upperleg01.R", "upperleg02.R", "lowerleg01.R", "lowerleg02.R"),
                    share("neck02", "neck03", *rig.below("head")),
                    share(*hands),
                    share(*[name for name in hands if name.startswith("finger") and name[8] in "23"]),
                    share(*rig.below("foot.L"), *rig.below("foot.R")),
                ],
                axis=1,
            ),
        ],
        axis=1,
    )


def paint_body(body: human.Body, rig: human.Rig, drawn: Surface, facts: np.ndarray, skin_path: Path) -> tuple[dict[str, np.ndarray], np.ndarray]:
    """
    The pictures that colour the body (see rider_paint.py), and the skin's average colour. The kit
    is painted through the triangles of the mesh that is drawn close to (`drawn`, with what each
    of its corners knows of the standing body in `facts`), so a hem that is straight on the body is
    straight on that mesh, whatever thinning did to it.
    """
    standing = body.position
    log("spreading the body over its texture")
    fields, covered = rider_paint.rasterise(drawn.uv, drawn.triangles, facts[drawn.triangles].astype(np.float32))
    fields = rider_paint.spread(fields, covered)
    head = standing[rig.weights[:, rig.index("head")] > 0.9]
    at = rider_paint.Landmarks(
        shoulder={side: human.shoulder_joint(rig, side) for side in "LR"},
        elbow={side: rig.head[f"lowerarm01.{side}"] for side in "LR"},
        wrist={side: rig.head[f"wrist.{side}"] for side in "LR"},
        hip={side: rig.head[f"upperleg01.{side}"] for side in "LR"},
        knee={side: rig.head[f"lowerleg01.{side}"] for side in "LR"},
        ankle={side: rig.head[f"foot.{side}"] for side in "LR"},
        neck=rig.head["neck01"],
        skull=(head.max(axis=0) + head.min(axis=0)) / 2,
        crown_y=float(head[:, 1].max()),
    )
    skin = np.asarray(Image.open(skin_path).convert("RGB").resize((rider_paint.SIZE, rider_paint.SIZE), Image.LANCZOS), dtype=np.float32) / 255
    marks = rider_paint.wordmark()
    log("painting the kit")
    colour, kit, detail, average = rider_paint.paint(fields, covered, skin, marks, at, log)
    return {"colour": colour, "kit": kit, "detail": detail, "marks": marks}, average


def save_pictures(pictures: dict[str, np.ndarray]) -> dict[str, str]:
    """Writes the pictures and returns their file names."""

    def bytes_of(image: np.ndarray) -> np.ndarray:
        return (np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8)

    Image.fromarray(bytes_of(pictures["colour"])).save(OUT / "rider-colour.jpg", quality=92, subsampling=0)
    # The relief is not colour: its three numbers are kept apart rather than shared out the way a photograph's are.
    Image.fromarray(bytes_of(pictures["detail"])).save(OUT / "rider-detail.jpg", quality=92, subsampling=0)
    Image.fromarray(bytes_of(pictures["kit"]), "RGBA").save(OUT / "rider-kit.png", optimize=True)
    Image.fromarray(bytes_of(pictures["marks"]), "L").convert("RGB").save(OUT / "rider-marks.png", optimize=True)
    return {"colour": "rider-colour.jpg", "detail": "rider-detail.jpg", "kit": "rider-kit.png", "marks": "rider-marks.png"}



def triangles_of(faces: np.ndarray) -> np.ndarray:
    return np.concatenate([faces[:, [0, 1, 2]], faces[:, [0, 2, 3]]])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sheet", type=Path, help="also write pictures of the meshes here, for checking by eye")
    parser.add_argument("--views", default="side,front,quarter,back,top,rear-quarter", help="which views the sheet shows")
    parser.add_argument("--detail", default="near", help="which bike the sheet shows: near, far or cockpit")
    parser.add_argument("--bike-only", action="store_true", help="leave the rider out of the sheet")
    parser.add_argument("--no-pictures", action="store_true", help="rebuild the meshes only, keeping the pictures made last time")
    parser.add_argument("--px", type=float, default=520, help="pixels per metre in the sheet")
    parser.add_argument("--columns", type=int, default=3)
    args = parser.parse_args()
    fit = json.loads(FIT.read_text())

    body = human.read_base(mpfb("3dobjs/base.obj"))
    for name, _ in human.SHAPE:
        mpfb(f"targets/{name}.target.gz")
    human.shape(body, CACHE / "mpfb2" / "targets", RIDER_TALL_M)
    rig = human.read_rig(mpfb("rigs/standard/rig.default.json"), mpfb("rigs/standard/weights.default.json"), body)
    skin_faces = body.group_faces("body")
    height = body.position[np.unique(body.faces[skin_faces])][:, 1]
    log(f"the body stands {height.max() - height.min():.3f} m tall")
    posed, _ = human.pose(rig, fit, body.position, log)
    position, _ = human.skin(rig, posed, body.position, rig.weights)

    bikes = {detail: rider_bike.build_bike(fit, detail) for detail in ("near", "far", "cockpit")}
    for detail, bike in bikes.items():
        log(f"bike, {detail}: {len(bike.triangles)} triangles, {len(bike.position)} corners")

    # --- the body, following the game's bones from here on
    game_weights = rig.weights @ to_game_bones(rig, fit)
    game_weights /= np.maximum(game_weights.sum(axis=1, keepdims=True), 1e-12)
    faces, face_uv = body.faces[skin_faces], body.face_uv[skin_faces]
    # The face and the hands keep their shape longest.
    keep = KEEP_ALL_BUT_HANDS * (1 - game_weights[:, fit["bone"]["steer"]])
    body_material = rider_bike.MATERIAL["body"]
    meshes: dict[str, Surface] = {}
    footwear, hidden = shoes(body, rig, posed, fit)
    in_shoe = np.zeros(len(position), dtype=bool)
    in_shoe[hidden] = True
    # Nor is the top of the head ever seen: it is inside the helmet.
    head = measure_head(body, rig)
    capped = np.zeros(len(position), dtype=bool)
    capped[rig.weights[:, rig.index("head")] > 0.9] = True
    capped &= rider_gear.under_helmet(head, body.position)
    barefoot = ~in_shoe[faces].all(axis=1) & ~capped[faces].all(axis=1)
    bareheaded = ~capped[faces].all(axis=1)
    facts = standing_facts(body, rig, skin_faces)
    painted: tuple[Surface, np.ndarray] | None = None
    for detail in ("near", "far"):
        near = detail == "near"
        # Close to, the feet are inside shoes. Far off the feet themselves do, painted as white as the socks.
        surface, known = body_surface(
            position, faces[barefoot] if near else faces[bareheaded], face_uv[barefoot] if near else face_uv[bareheaded], body.uv, game_weights, BODY_TRIANGLES[detail], keep if near and keep.any() else None, body_material, facts if near else None
        )
        if near and known is not None:
            painted = (Surface(surface.position.copy(), surface.normal, surface.uv.copy(), surface.bones, surface.weights, surface.material, surface.group, surface.shade, surface.triangles.copy()), known)
        log(f"body, {detail}: {len(surface.triangles)} triangles, {len(surface.position)} corners")
        first = surface.bones[surface.triangles[:, 0], 0]
        share = {name: int((first == index).sum()) for name, index in fit["bone"].items() if (first == index).any()}
        log(f"  triangles by the bone they follow most: {share}")
        worn = gear(head, rig, posed, fit, near)
        if near:
            worn.add(eyes(body, position, rig, posed, fit))
            worn.add(footwear)
        log(f"what is worn, {detail}: {len(worn.triangles)} triangles")
        surface.add(worn)
        surface.add(bikes[detail])
        meshes[detail] = surface
    arm_bones = [fit["bone"][name] for name in ("upperArmL", "upperArmR", "foreArmL", "foreArmR", "steer")]
    in_arm = game_weights[:, arm_bones].sum(axis=1) > 0.5
    arm_faces = in_arm[faces].all(axis=1)
    # Seen from the saddle the arms hang from elbows the game places, not from a chest: what little
    # of the shoulder is kept goes with the upper arm, or it would be left behind as the arm moves.
    arm_weights = game_weights.copy()
    trunk = [fit["bone"][name] for name in ("pelvis", "chest", "head")]
    for side, on_side in (("L", position[:, 0] < 0), ("R", position[:, 0] >= 0)):
        arm_weights[on_side, fit["bone"][f"upperArm{side}"]] += arm_weights[on_side][:, trunk].sum(axis=1)
    arm_weights[:, trunk] = 0
    meshes["cockpitArms"], _ = body_surface(position, faces[arm_faces], face_uv[arm_faces], body.uv, arm_weights, 10**9, None, body_material)
    meshes["cockpitBike"] = bikes["cockpit"]
    for name, surface in meshes.items():
        log(f"{name}: {len(surface.triangles)} triangles, {len(surface.position)} corners; opening it to the sky")
        surface.shade = rider_blender.openness(surface.position, surface.normal, surface.triangles, surface.group)

    blob, listing = pack(meshes)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "rider.bin").write_bytes(blob)
    info = {"version": FORMAT_VERSION, "file": "rider.bin", "bytes": len(blob), "material": rider_bike.MATERIAL, "bone": fit["bone"], "meshes": listing}
    if not args.no_pictures:
        assert painted is not None
        pictures, skin_colour = paint_body(body, rig, painted[0], painted[1], system_assets() / SKIN)
        info["textures"] = save_pictures(pictures)
        info["skin"] = np.round(skin_colour, 4).tolist()
    elif (OUT / "rider.json").exists():
        # Keep the pictures made last time.
        before = json.loads((OUT / "rider.json").read_text())
        info.update({key: before[key] for key in ("textures", "skin") if key in before})
    (OUT / "rider.json").write_text(json.dumps(info, indent=1) + "\n")
    log(f"wrote {OUT / 'rider.bin'} ({len(blob) / 1e6:.2f} MB)")

    if args.sheet:
        tris = triangles_of(body.faces[skin_faces])
        args.sheet.parent.mkdir(parents=True, exist_ok=True)
        bike = bikes[args.detail]
        tint = SHEET_TINT[bike.material]
        every = np.concatenate([position, bike.position])
        every_tris = np.concatenate([tris, bike.triangles + len(position)]) if not args.bike_only else bike.triangles + len(position)
        colour = np.concatenate([np.full((len(position), 3), 0.8) * np.array([1.0, 0.82, 0.7]), tint])
        bounds = (bike.position.min(axis=0), np.maximum(bike.position.max(axis=0), position.max(axis=0))) if not args.bike_only else (bike.position.min(axis=0), bike.position.max(axis=0))
        pictures = [rider_sheet.draw(every, every_tris, view, args.px, colour, bounds) for view in args.views.split(",")]
        rider_sheet.sheet(pictures, args.columns).save(args.sheet)
        log(f"wrote {args.sheet}")


# A colour for each material, for the sheet only.
SHEET_TINT = np.full((32, 3), 0.5)
for _name, _colour in {"paint": (0.1, 0.35, 0.5), "decal": (0.1, 0.35, 0.5), "carbon": (0.06, 0.06, 0.07), "tyre": (0.03, 0.03, 0.03), "tape": (0.05, 0.05, 0.05), "hood": (0.04, 0.04, 0.04), "alloy": (0.7, 0.7, 0.72), "steel": (0.5, 0.5, 0.52), "chain": (0.35, 0.33, 0.3), "cassette": (0.55, 0.55, 0.57), "saddle": (0.05, 0.05, 0.05), "plastic": (0.08, 0.08, 0.08), "bottle": (0.85, 0.85, 0.9), "rearLamp": (0.8, 0.05, 0.05), "frontLamp": (1.0, 1.0, 0.9), "screen": (0.1, 0.3, 0.3), "rim": (0.07, 0.07, 0.08), "helmet": (0.9, 0.9, 0.88), "vent": (0.03, 0.03, 0.03), "lens": (0.2, 0.15, 0.1), "shoe": (0.9, 0.9, 0.9), "sole": (0.05, 0.05, 0.05)}.items():
    SHEET_TINT[rider_bike.MATERIAL[_name]] = _colour


if __name__ == "__main__":
    main()
