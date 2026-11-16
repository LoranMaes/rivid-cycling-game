"""The pictures that colour the rider's body: skin, and the cycling kit painted over it.

Used by riders.py. Plain numpy, scipy and Pillow.

Lycra is skin-tight, so the kit is not a second mesh: it is paint. For every pixel of the body's
texture this works out which point of the standing body it covers, and from where that point is
(how far down the arm, how far above the knee, front or back of the chest) decides what is there:
jersey, bib shorts, sock, skin or hair. Hems, seams, the zip and the ribbing of a sock also go into
a height map, which becomes the relief the game lights.

Three pictures come out, each the size of MakeHuman's skin:

  colour   what the surface looks like, with the jersey left white: the game multiplies each
           rider's own colour in.
  kit      red: where the jersey's colour goes. green: where its second colour goes. blue: what a
           rider may or may not wear (up to a half: what long sleeves would cover as well; three
           quarters: the fingers of full gloves; one: short-fingered gloves). alpha: how much is skin.
  detail   red, green: the relief, as the x and y of a normal. blue: roughness.

A fourth, small one holds the wordmark that goes on the frame and the rims.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

SIZE = 2048


def srgb(linear) -> np.ndarray:
    """A colour as light, turned into what a picture file stores."""
    linear = np.asarray(linear, dtype=np.float32)
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * np.power(np.maximum(linear, 1e-9), 1 / 2.4) - 0.055)


def smoothstep(low: float, high: float, value: np.ndarray) -> np.ndarray:
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def rasterise(uv: np.ndarray, triangles_uv: np.ndarray, corner_values: np.ndarray, size: int = SIZE) -> tuple[np.ndarray, np.ndarray]:
    """
    Spreads values given at the corners of triangles over the texture. `uv` is (M, 2), `triangles_uv`
    (T, 3) into it, `corner_values` (T, 3, C). Returns the values (size, size, C), row 0 at the top
    of the picture (v = 1), and which pixels a triangle covers.
    """
    channels = corner_values.shape[2]
    out = np.zeros((size, size, channels), dtype=np.float32)
    covered = np.zeros((size, size), dtype=bool)
    px = uv[:, 0] * size - 0.5
    py = (1 - uv[:, 1]) * size - 0.5
    for t, (a, b, c) in enumerate(triangles_uv):
        xs = (px[a], px[b], px[c])
        ys = (py[a], py[b], py[c])
        x0, x1 = max(int(np.floor(min(xs))), 0), min(int(np.ceil(max(xs))) + 1, size)
        y0, y1 = max(int(np.floor(min(ys))), 0), min(int(np.ceil(max(ys))) + 1, size)
        if x0 >= x1 or y0 >= y1:
            continue
        area = (xs[1] - xs[0]) * (ys[2] - ys[0]) - (xs[2] - xs[0]) * (ys[1] - ys[0])
        if abs(area) < 1e-9:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1, dtype=np.float32), np.arange(y0, y1, dtype=np.float32))
        w0 = ((xs[1] - gx) * (ys[2] - gy) - (xs[2] - gx) * (ys[1] - gy)) / area
        w1 = ((xs[2] - gx) * (ys[0] - gy) - (xs[0] - gx) * (ys[2] - gy)) / area
        w2 = 1 - w0 - w1
        # A little over the edge, so neighbouring triangles leave no gaps between them.
        inside = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
        if not inside.any():
            continue
        values = w0[..., None] * corner_values[t, 0] + w1[..., None] * corner_values[t, 1] + w2[..., None] * corner_values[t, 2]
        out[y0:y1, x0:x1][inside] = values[inside]
        covered[y0:y1, x0:x1] |= inside
    return out, covered


def spread(image: np.ndarray, covered: np.ndarray) -> np.ndarray:
    """Fills the pixels no triangle covers with their nearest covered neighbour, so nothing dark bleeds in at a seam."""
    _, nearest = ndi.distance_transform_edt(~covered, return_indices=True)
    return image[nearest[0], nearest[1]]


def wordmark(width: int = 512, height: int = 128) -> np.ndarray:
    """RIVID in plain heavy slanted capitals, drawn here stroke by stroke: white on black, 0 to 1."""
    scale = 4
    image = Image.new("L", (width * scale, height * scale), 0)
    draw = ImageDraw.Draw(image)
    top, bottom = 0.16 * height * scale, 0.84 * height * scale
    tall = bottom - top
    stroke = int(0.2 * tall)
    slant = 0.2

    def at(x: float, y: float) -> tuple[float, float]:
        """A point of a letter: x in letter heights from the letter's left, y from 0 at the foot to 1 at the top."""
        return (cursor + (x + slant * y) * tall, bottom - y * tall)

    def line(points: list[tuple[float, float]]) -> None:
        draw.line([at(x, y) for x, y in points], fill=255, width=stroke, joint="curve")
        for x, y in (points[0], points[-1]):
            cx, cy = at(x, y)
            draw.ellipse([cx - stroke / 2, cy - stroke / 2, cx + stroke / 2, cy + stroke / 2], fill=255)

    def bowl(x0: float, y0: float, y1: float, reach: float) -> list[tuple[float, float]]:
        turn = np.linspace(-np.pi / 2, np.pi / 2, 24)
        return [(x0 + reach * np.cos(a), (y0 + y1) / 2 + (y1 - y0) / 2 * np.sin(a)) for a in turn]

    letters = {
        "R": (0.74, lambda: (line([(0.1, 0.0), (0.1, 1.0)]), line([(0.1, 1.0), (0.32, 1.0)] + bowl(0.32, 0.48, 1.0, 0.27)[::-1] + [(0.1, 0.48)]), line([(0.3, 0.48), (0.62, 0.0)]))),
        "I": (0.32, lambda: line([(0.1, 0.0), (0.1, 1.0)])),
        "V": (0.82, lambda: line([(0.06, 1.0), (0.36, 0.0), (0.66, 1.0)])),
        "D": (0.82, lambda: (line([(0.1, 0.0), (0.1, 1.0)]), line([(0.1, 1.0), (0.3, 1.0)] + bowl(0.3, 0.0, 1.0, 0.36)[::-1] + [(0.1, 0.0)]))),
    }
    text = "RIVID"
    total = sum(letters[letter][0] for letter in text) + slant
    cursor = (width * scale - total * tall) / 2
    for letter in text:
        advance, strokes = letters[letter]
        strokes()
        cursor += advance * tall
    small = image.resize((width, height), Image.LANCZOS)
    return np.asarray(small, dtype=np.float32) / 255


@dataclass
class Landmarks:
    """Where the standing body's joints are, in metres: what the kit is measured from."""

    shoulder: dict[str, np.ndarray]
    elbow: dict[str, np.ndarray]
    wrist: dict[str, np.ndarray]
    hip: dict[str, np.ndarray]
    knee: dict[str, np.ndarray]
    ankle: dict[str, np.ndarray]
    neck: np.ndarray  # where the neck leaves the trunk
    skull: np.ndarray  # the middle of the head
    crown_y: float


# The kit, in metres on the standing body.
KIT = {
    "sleeve_m": 0.215,  # from the shoulder joint to the sleeve's hem
    "cuff_m": 0.028,
    "leg_m": 0.325,  # from the hip joint to the hem of the shorts
    "gripper_m": 0.05,
    "sock_m": 0.15,  # above the ankle joint
    "collar_m": 0.022,
}

CHANNELS = {"x": 0, "y": 1, "z": 2, "ny": 3, "armL": 4, "armR": 5, "legL": 6, "legR": 7, "head": 8, "hand": 9, "fingers": 10, "foot": 11}


def paint(fields: np.ndarray, covered: np.ndarray, skin: np.ndarray, marks: np.ndarray, at: Landmarks, log=print) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """
    From the standing body spread over its texture (`fields`, see CHANNELS) and MakeHuman's skin
    picture (0 to 1, sRGB), makes the colour, kit and detail pictures (all 0 to 1), and returns
    with them the average colour of the skin, linear.
    """
    size = fields.shape[0]
    f = {name: fields[..., index] for name, index in CHANNELS.items()}
    position = fields[..., :3]
    x, y, z = f["x"], f["y"], f["z"]
    # How many metres of body one pixel covers, for edges a pixel soft and relief of the right depth.
    step = np.linalg.norm(np.gradient(position, axis=1), axis=2) + np.linalg.norm(np.gradient(position, axis=0), axis=2)
    texel = np.clip(ndi.median_filter(step / 2, size=5), 2e-4, 5e-3)

    def above(value: np.ndarray, threshold) -> np.ndarray:
        """1 where value is over the threshold, with an edge a pixel or so wide."""
        return np.clip((value - threshold) / (texel * 1.5) + 0.5, 0, 1)

    def line(distance: np.ndarray, half_width: float) -> np.ndarray:
        """1 within `half_width` metres of where `distance` is zero."""
        return np.clip((half_width - np.abs(distance)) / (texel * 1.2) + 0.5, 0, 1)

    def along(points: tuple[np.ndarray, np.ndarray, np.ndarray]) -> np.ndarray:
        """Metres from the first joint towards the second and on to the third, measured down the limb."""
        first, second, third = points
        upper = second - first
        upper_length = np.linalg.norm(upper)
        down = (position - first) @ (upper / upper_length)
        lower = third - second
        further = (position - second) @ (lower / np.linalg.norm(lower))
        return np.where(down > upper_length, upper_length + np.maximum(further, 0), down)

    arm = np.where(x < 0, along((at.shoulder["L"], at.elbow["L"], at.wrist["L"])), along((at.shoulder["R"], at.elbow["R"], at.wrist["R"])))
    leg = np.where(x < 0, along((at.hip["L"], at.knee["L"], at.ankle["L"])), along((at.hip["R"], at.knee["R"], at.ankle["R"])))
    arm_length = np.linalg.norm(at.elbow["R"] - at.shoulder["R"]) + np.linalg.norm(at.wrist["R"] - at.elbow["R"])
    leg_length = np.linalg.norm(at.knee["R"] - at.hip["R"]) + np.linalg.norm(at.ankle["R"] - at.knee["R"])
    on_arm = smoothstep(0.35, 0.65, f["armL"] + f["armR"] + f["hand"])
    on_leg = smoothstep(0.35, 0.65, f["legL"] + f["legR"] + f["foot"])
    on_head = f["head"]
    hip_y = at.hip["R"][1]
    front = -z  # metres ahead of the body's middle

    # --- where each garment is
    # The collar stands a little higher at the back of the neck than under the chin.
    collar_y = at.neck[1] + 0.012 - 0.22 * front
    below_collar = above(collar_y, y) * (1 - smoothstep(0.5, 0.9, on_head))
    # The jersey's hem hangs lower over the back, to cover it when the rider leans forward.
    hem_y = hip_y + 0.03 + 0.12 * front
    sleeve = above(KIT["sleeve_m"], arm)
    jersey = below_collar * (on_arm * sleeve + (1 - on_arm) * above(y, hem_y))
    long_sleeve = on_arm * above(arm, KIT["sleeve_m"]) * above(arm_length - 0.012, arm)
    shorts_leg = above(KIT["leg_m"], leg)
    shorts = (1 - on_arm) * shorts_leg * above(hem_y, y)
    sock = on_leg * above(leg, leg_length - KIT["sock_m"])
    cloth = np.clip(jersey + shorts + sock, 0, 1)
    # Hair: over the top and back of the head, down to the nape; shaved short, so it is paint too.
    from_skull = position - at.skull
    from_skull /= np.maximum(np.linalg.norm(from_skull, axis=2, keepdims=True), 1e-6)
    hairline = 0.1 + 0.52 * np.clip(-from_skull[..., 2], -1, 1) + 0.25 * np.clip(-from_skull[..., 2], 0, 1) ** 2
    # Not over the ears, which stand out to the side.
    hair = smoothstep(0.6, 0.95, on_head) * smoothstep(-0.04, 0.04, from_skull[..., 1] - hairline) * (1 - smoothstep(0.072, 0.082, np.abs(x)) * (1 - smoothstep(0.06, 0.1, y - at.skull[1])))

    # Gloves: short-fingered ones stop at the first knuckle and reach a little way up the wrist.
    cuff = on_arm * above(arm, arm_length - 0.035) * above(arm_length + 0.012, arm)
    glove = np.clip(np.maximum(smoothstep(0.35, 0.65, f["hand"]) - f["fingers"], cuff), 0, 1)
    glove = np.where(glove > 0.5, 1.0, np.where(f["fingers"] > 0.5, 0.5, 0.0))

    # --- seams, hems and other lines, as "1 on the line"
    side_seam = (1 - on_arm) * (1 - on_leg) * line(z - 0.012, 0.0012) * above(np.abs(x), 0.08)
    sleeve_seam = on_arm * sleeve * line(z - 0.01 - 0.25 * (arm - 0.1), 0.0011) * above(-f["ny"], 0.2)
    zip_line = (1 - on_arm) * above(front, 0.02) * line(x, 0.0022) * above(y, hem_y)
    back = above(-front, 0.02)
    pocket_top = hem_y + 0.16
    pockets = back * (1 - on_arm) * above(pocket_top + 0.004, y) * (line(y - pocket_top, 0.0014) * above(0.125, np.abs(x)) + (line(np.abs(x) - 0.045, 0.0011) + line(np.abs(x) - 0.125, 0.0011)) * above(pocket_top, y) * above(y, hem_y + 0.012))
    jersey_seams = jersey * np.clip(side_seam + sleeve_seam + pockets, 0, 1)
    # Bib shorts are cut from panels: one seam down the outside of each thigh, one round the back of it.
    outer = on_leg * shorts_leg * line(z - 0.02 + 0.2 * (np.abs(x) - 0.1), 0.0011) * above(np.abs(x), 0.12)
    inner = on_leg * shorts_leg * line(np.abs(x) - 0.105 - 0.35 * z, 0.0011) * above(z, 0.02)
    shorts_seams = shorts * np.clip(outer + inner, 0, 1)

    # --- colour: the skin picture, then cloth over it
    colour = skin.astype(np.float32).copy()
    kit = np.zeros((size, size, 4), dtype=np.float32)
    rough = np.full((size, size), 0.48, dtype=np.float32)
    rng = np.random.default_rng(11)
    grain = ndi.gaussian_filter(rng.random((size, size)).astype(np.float32), 0.7)
    grain = (grain - grain.mean()) / grain.std()

    def lay(mask: np.ndarray, value) -> None:
        colour[...] = colour * (1 - mask[..., None]) + np.asarray(value, dtype=np.float32) * mask[..., None]

    # Hair, cropped short: darker where it is thick, thinning to skin at its edge.
    strands = ndi.gaussian_filter(rng.random((size, size)).astype(np.float32), (0.6, 2.2))
    strands = (strands - strands.mean()) / strands.std()
    hair_colour = np.array([0.105, 0.075, 0.055]) * (1 + 0.22 * strands[..., None])
    lay(hair * 0.94, srgb(np.clip(hair_colour, 0, 1)))

    # Jersey: left white for the rider's colour, in panels of slightly different depth.
    # A little deeper in colour towards the hem, as cloth is where it is stretched less.
    shade = 1.0 - 0.07 * smoothstep(0.25, 0.0, y - hem_y) * (1 - on_arm)
    # The wordmark in the second colour: on the chest, and larger across the shoulders. It reads
    # from the rider's right to left on the chest, as seen from in front, and left to right on the back.
    def marked(half_width: float, middle_y: float, facing_front: bool) -> np.ndarray:
        u = 0.5 + x / (2 * half_width) * (-1 if facing_front else 1)
        v = 0.5 + (y - middle_y) / (2 * half_width / 4)
        inside = (u > 0) & (u < 1) & (v > 0) & (v < 1) & ((front > 0.03) if facing_front else (front < -0.03))
        px = np.clip((u * marks.shape[1]).astype(np.int64), 0, marks.shape[1] - 1)
        py = np.clip(((1 - v) * marks.shape[0]).astype(np.int64), 0, marks.shape[0] - 1)
        return np.where(inside, marks[py, px], 0.0)

    shoulder_y = at.shoulder["R"][1]
    mark = (marked(0.062, shoulder_y - 0.125, True) + marked(0.1, shoulder_y - 0.1, False)) * (1 - on_arm)
    sleeve_cuff = on_arm * above(arm, KIT["sleeve_m"] - KIT["cuff_m"])
    collar = above(y, collar_y - KIT["collar_m"]) * (1 - on_arm)
    second = jersey * np.clip(mark + sleeve_cuff + collar, 0, 1)
    first = jersey * (1 - second)
    lay(jersey, 1.0)
    colour *= (1 - jersey * (1 - shade))[..., None]
    lay(jersey * zip_line, srgb(0.03))
    lay(jersey_seams * 0.5, 0.55)
    kit[..., 0] = first * (1 - zip_line)
    kit[..., 1] = second * (1 - zip_line)
    rough = rough * (1 - jersey) + 0.72 * jersey

    # Shorts: black, a shade lighter where the gripper is, with a line of the rider's colour above it and the mark on the thigh.
    gripper = on_leg * shorts * above(leg, KIT["leg_m"] - KIT["gripper_m"])
    lay(shorts, srgb([0.022, 0.022, 0.025]))
    lay(gripper * 0.6, srgb([0.04, 0.04, 0.043]))
    stripe = on_leg * shorts * line(leg - (KIT["leg_m"] - KIT["gripper_m"] - 0.006), 0.003)
    lay(stripe, 1.0)
    kit[..., 0] = np.maximum(kit[..., 0], stripe)
    lay(shorts_seams * 0.6, srgb(0.008))
    rough = rough * (1 - shorts) + (0.5 + 0.12 * gripper) * shorts

    # Socks: white, ribbed, with two thin rings of the rider's colour below the top.
    lay(sock, srgb([0.72, 0.72, 0.69]))
    top = leg_length - KIT["sock_m"]
    rings = sock * (line(leg - top - 0.022, 0.0035) + line(leg - top - 0.034, 0.0035))
    lay(np.clip(rings, 0, 1), 1.0)
    kit[..., 0] = np.maximum(kit[..., 0], np.clip(rings, 0, 1))
    rough = rough * (1 - sock) + 0.86 * sock

    kit[..., 2] = np.where(glove >= 1, 1.0, np.where(glove >= 0.5, 0.75, long_sleeve * 0.5))
    # Cloth is never perfectly even.
    colour *= (1 + 0.035 * grain * cloth)[..., None]

    # --- relief
    height = np.zeros((size, size), dtype=np.float32)
    # Cloth lies over the skin: a step up at every hem, with the hem itself a little raised (it is folded and stitched).
    height += cloth * 0.0006
    hems = (
        jersey * (on_arm * line(arm - KIT["sleeve_m"] + 0.004, 0.004) + (1 - on_arm) * line(y - hem_y - 0.005, 0.005))
        + shorts * on_leg * line(leg - KIT["leg_m"] + 0.004, 0.004)
        + sock * line(leg - top - 0.004, 0.004)
    )
    height += np.clip(hems, 0, 1) * 0.0005
    # Seams are stitched down flat: a narrow groove. The zip is a ridge.
    height -= (jersey_seams + shorts_seams) * 0.0004
    height += jersey * zip_line * 0.0007
    # A sock's ribs run up and down the leg.
    around = np.arctan2(z - np.where(x < 0, at.ankle["L"][2], at.ankle["R"][2]), x - np.where(x < 0, at.ankle["L"][0], at.ankle["R"][0]))
    height += sock * 0.00022 * np.sin(around * 44)
    # Lycra pulls into fine creases where the body bends: under the arm, at the hip, behind the knee.
    creases = ndi.gaussian_filter(rng.random((size, size)).astype(np.float32), (1.2, 5.0))
    creases = (creases - creases.mean()) / creases.std()
    bends = np.clip(smoothstep(0.1, 0.0, np.abs(y - hip_y - 0.03)) * (1 - on_arm) + smoothstep(0.07, 0.0, np.abs(arm - 0.05)) * on_arm, 0, 1)
    height += cloth * (0.00012 + 0.0005 * bends) * creases
    # Skin: its own colour says where its pores and hairs are, near enough.
    luminance = skin @ np.array([0.3, 0.6, 0.1], dtype=np.float32)
    fine = luminance - ndi.gaussian_filter(luminance, 1.5)
    height += (1 - cloth) * (fine * 0.004 + 0.0001 * hair * strands)
    height = ndi.gaussian_filter(height, 0.6)
    height = spread(height, covered)
    # Slopes in metres per metre: a pixel is `texel` metres.
    slope_x = np.gradient(height, axis=1) / texel
    slope_y = -np.gradient(height, axis=0) / texel
    normal_x = np.clip(-slope_x, -0.9, 0.9)
    normal_y = np.clip(-slope_y, -0.9, 0.9)
    length = np.sqrt(normal_x**2 + normal_y**2 + 1)
    detail = np.zeros((size, size, 3), dtype=np.float32)
    detail[..., 0] = normal_x / length * 0.5 + 0.5
    detail[..., 1] = normal_y / length * 0.5 + 0.5
    rough = rough * (1 - hair) + 0.62 * hair
    detail[..., 2] = np.clip(rough + 0.03 * grain * cloth, 0, 1)
    is_skin = np.clip(1 - cloth - hair, 0, 1)
    kit[..., 3] = is_skin

    # What colour the skin is on average, where it shows: a rider's own skin colour is measured against this.
    shows = covered & (is_skin > 0.9) & (on_head < 0.5)
    linear = np.where(skin <= 0.04045, skin / 12.92, ((skin + 0.055) / 1.055) ** 2.4)
    average = linear[shows].mean(axis=0)
    log(f"  skin, on average: {np.round(average, 3).tolist()} linear")
    return spread(np.clip(colour, 0, 1), covered), spread(kit, covered), spread(detail, covered), average
