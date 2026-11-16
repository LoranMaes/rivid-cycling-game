"""The road bike, modelled from its measurements.

Used by riders.py. Where the wheels, the bottom bracket, the saddle and the bars are comes from the
game's own bike fit (tools/assets/rider_fit.json, written from riderModelPose.ts), so the bike, the
rider's pose and the pedalling all agree. Everything else is what such a bike is made of today:
a carbon frame with a dropped rear triangle and a tapered head tube, deep carbon rims on 28 mm
tyres, disc brakes, a compact drop bar with the shifters' hoods on its shoulders, two chainrings
and a derailleur at each end of the chain. No maker's shapes or markings are copied.

Axes: x to the rider's right, y up, z backwards, metres. The chain is on the right, the brake
discs on the left.
"""

from __future__ import annotations

import numpy as np
from rider_mesh import TAU, Part, Surface, box, circle, curve_through, lathe, plate, surface_of, sweep, toothed, unit

# What a surface is made of. The game's shader (riderShaders.ts) knows these numbers.
MATERIAL = {
    "body": 0,  # skin and kit: coloured by the body's textures
    "paint": 1,  # the frame's lacquer
    "carbon": 2,  # bare carbon under a satin coat: rims, cranks, seatpost, stem
    "tyre": 3,
    "tape": 4,
    "hood": 5,  # the rubber over a shifter
    "alloy": 6,  # bright aluminium
    "steel": 7,  # spokes, discs, bolts
    "chain": 8,
    "cassette": 9,
    "saddle": 10,
    "shoe": 11,
    "sole": 12,
    "helmet": 13,
    "vent": 14,  # the dark inside of a helmet
    "lens": 15,
    "plastic": 16,  # black, slightly shiny: straps, glasses' frame, cages, lamps' bodies, computer
    "bottle": 17,
    "rearLamp": 18,
    "frontLamp": 19,
    "screen": 20,
    "eye": 21,
    "decal": 22,  # paint with the wordmark on it
    "rim": 23,  # carbon with the rim's markings
    "glove": 24,
    "ring": 25,  # a chainring: black, its teeth worn bright
}

GROUP = {"frame": 0, "steer": 1, "rearWheel": 2, "frontWheel": 3, "crank": 4, "body": 5, "pedals": 6}

CUT = {
    # sides round a tube, a bar; steps along the bar; segments round a wheel; sides round a tyre
    "near": {"tube": 10, "thin": 6, "bar": 8, "bar_steps": 56, "wheel": 40, "tyre": 8, "round": 14, "fine": True, "front_only": False},
    "far": {"tube": 5, "thin": 4, "bar": 5, "bar_steps": 20, "wheel": 18, "tyre": 4, "round": 8, "fine": False, "front_only": False},
    "cockpit": {"tube": 20, "thin": 10, "bar": 16, "bar_steps": 130, "wheel": 72, "tyre": 10, "round": 28, "fine": True, "front_only": True},
}

X = np.array([1.0, 0.0, 0.0])
Y = np.array([0.0, 1.0, 0.0])


def at(ahead: float, up: float, right: float = 0.0) -> np.ndarray:
    return np.array([right, up, -ahead])


def matrix_of(values) -> np.ndarray:
    """A 4x4 matrix as the game writes them: column by column."""
    return np.array(values, dtype=np.float64).reshape(4, 4).T


def spin(angle: float, about: np.ndarray) -> np.ndarray:
    """A turn about the x axis through a point, as a 4x4 matrix."""
    c, s = np.cos(angle), np.sin(angle)
    turn = np.array([[1, 0, 0], [0, c, -s], [0, s, c]], dtype=np.float64)
    out = np.eye(4)
    out[:3, :3] = turn
    out[:3, 3] = about - turn @ about
    return out


def belt(circles: list[tuple[np.ndarray, float, int]], per_turn: int = 18) -> np.ndarray:
    """
    The line of a chain round wheels, in a plane. Each wheel is (centre, radius, sense): +1 where
    the chain goes round it anticlockwise, -1 clockwise. Returns the closed line as (n, 2) points.
    """
    count = len(circles)
    leave, arrive = [], []
    for k in range(count):
        (a, ra, sa), (b, rb, sb) = circles[k], circles[(k + 1) % count]
        across = b - a
        heading = np.arctan2(across[1], across[0]) - np.arcsin((sb * rb - sa * ra) / np.linalg.norm(across))
        left = np.array([-np.sin(heading), np.cos(heading)])
        leave.append(a - sa * ra * left)
        arrive.append(b - sb * rb * left)
    points = []
    for k in range(count):
        centre, radius, sense = circles[k]
        start, end = arrive[k - 1] - centre, leave[k] - centre
        a0, a1 = np.arctan2(start[1], start[0]), np.arctan2(end[1], end[0])
        sweep_angle = (a1 - a0) * sense % TAU
        steps = max(int(np.ceil(sweep_angle / TAU * per_turn)), 1)
        for step in range(steps + 1):
            angle = a0 + sense * sweep_angle * step / steps
            points.append(centre + radius * np.array([np.cos(angle), np.sin(angle)]))
    return np.array(points)


def bar_path(bar_centre: np.ndarray, hood_out: float, steps: int) -> np.ndarray:
    """The centre line of a compact drop bar, from the left end round to the right end."""
    half = [
        (0.06, 0.0, 0.0), (0.13, 0.0, 0.0), (hood_out - 0.026, 0.006, 0.0), (hood_out - 0.006, 0.03, -0.002), (hood_out, 0.062, -0.007),
        (hood_out + 0.001, 0.084, -0.026), (hood_out + 0.003, 0.085, -0.062), (hood_out + 0.006, 0.066, -0.1), (hood_out + 0.009, 0.03, -0.121), (hood_out + 0.012, -0.03, -0.127),
    ]  # fmt: skip
    right = [bar_centre + at(a, u, r) for r, a, u in half]
    left = [p * np.array([-1.0, 1.0, 1.0]) for p in right][::-1]
    return curve_through(left + [bar_centre] + right, steps)


def build_bike(fit: dict, detail: str, lamp: dict | None = None) -> Surface:
    """The whole bike in the solver's rest pose; `detail` is "near", "far" or "cockpit" (the front end only, finely cut)."""
    cut = CUT[detail]
    bone = fit["bone"]
    bike = {name: np.array(value) if isinstance(value, list) else value for name, value in fit["bike"].items()}
    rider = {name: np.array(value) if isinstance(value, list) else value for name, value in fit["rider"].items()}
    rest = [matrix_of(values) for values in fit["rest"]["bones"]]
    lamp = lamp or fit["lamp"]
    bb, rear_axle, front_axle = bike["bb"], bike["rearAxle"], bike["frontAxle"]
    seat_up, steer_up, head_top, head_bottom, steerer_top, bar_centre = bike["seatUp"], bike["steerUp"], bike["headTop"], bike["headBottom"], bike["steererTop"], bike["barCentre"]
    wheel_r = bike["wheelRadiusM"]
    hood_out = bike["hoodOutM"]
    M = MATERIAL
    out = Surface()
    fine, front_only = cut["fine"], cut["front_only"]

    def put(part: Part, bone_name: str, material: str, group: str, hard: float = 38.0, moved: np.ndarray | None = None) -> None:
        if moved is not None:
            part = part.moved(moved)
        out.add(surface_of(part, bone[bone_name], M[material], GROUP[group], hard))

    def both(part: Part, *args, **kwargs) -> None:
        put(part, *args, **kwargs)
        put(part.mirrored(), *args, **kwargs)

    def side(point: np.ndarray, right: float) -> np.ndarray:
        return np.array([right, point[1], point[2]])

    tube, thin, round_ = cut["tube"], cut["thin"], cut["round"]
    # Rings are turned half a step, so no corner lies on the bike's middle: the wordmark on each side then keeps to its side.
    half_step = TAU / tube / 2

    # ------------------------------------------------------------------------------------- frame
    seat_top = bb + seat_up * 0.5
    top_tube_back = bb + seat_up * 0.478
    top_tube_front = head_top - steer_up * 0.034
    down_tube_top = head_bottom + steer_up * 0.04
    down = unit(down_tube_top - bb)
    down_length = float(np.linalg.norm(down_tube_top - bb))
    if not front_only:
        put(sweep([bb, seat_top], [[0.0175, 0.024, 0.02], [0.0165, 0.023, 0.019]], X, tube, 2.3, turn=half_step), "frame", "paint", "frame")
        put(sweep([top_tube_back, top_tube_front], [[0.019, 0.013, 0.015], [0.024, 0.016, 0.018]], X, tube, 2.5, caps=(False, False), turn=half_step), "frame", "paint", "frame")
        # The down tube carries the wordmark on each side: its texture coordinates are where on the mark a point is.
        part = sweep([bb, down_tube_top], [[0.028, 0.031, 0.029], [0.026, 0.034, 0.028]], X, tube, 2.6, caps=(False, False), turn=half_step)
        along = (part.position - bb) @ down / down_length
        above = (part.position - bb) @ np.cross(X, down)
        mark_from, mark_to, mark_half = 0.3, 0.86, 0.021
        u = (along - mark_from) / (mark_to - mark_from)
        u = np.where(part.position[:, 0] > 0, u, 1 - u)
        put(part.with_uv(np.stack([u, 0.5 + above / (2 * mark_half)], axis=1)), "frame", "decal", "frame")
        put(lathe([[-0.043, 0.0], [-0.043, 0.027], [0.043, 0.027], [0.043, 0.0]], bb, X, round_), "frame", "paint", "frame")
        rear_end = at(-0.402, rear_axle[1] + 0.004)
        stay_top = bb + seat_up * 0.395
        both(sweep(curve_through([side(bb + at(-0.02, 0.004), 0.034), side(bb + at(-0.2, 0.03), 0.06), side(rear_end, 0.069)], 6 if fine else 3), [[0.0085, 0.017], [0.008, 0.013], [0.0075, 0.01]], X, thin, 2.4), "frame", "paint", "frame")
        both(sweep(curve_through([side(stay_top, 0.02), side(stay_top + at(-0.12, -0.12), 0.05), side(rear_end + at(0.0, 0.012), 0.069)], 6 if fine else 3), [[0.0065, 0.0105], [0.006, 0.009], [0.006, 0.008]], X, thin, 2.2), "frame", "paint", "frame")
        if fine:
            # Dropouts, and the ends of the axle through the rear hub.
            both(box(side(rear_axle + at(0.004, -0.004), 0.0705), X, Y, [0.0, 0.3, 1.0], [0.004, 0.02, 0.016], 4.0, 6), "frame", "paint", "frame")
            put(lathe([[-0.079, 0.0], [-0.079, 0.007], [0.079, 0.007], [0.079, 0.0]], rear_axle, X, 8), "frame", "steel", "frame")
        # --- seatpost, its clamp, and the saddle on its rails
        saddle = rider["saddle"]
        post_top = saddle - seat_up * 0.052
        put(sweep([seat_top - seat_up * 0.03, post_top], [[0.0125, 0.019, 0.015]], X, tube, 2.3, turn=half_step), "frame", "carbon", "frame")

        def seat(ahead: float, below: float, right: float = 0.0) -> np.ndarray:
            return saddle + at(ahead, -below, right)

        shell = curve_through([seat(-0.14, 0.004), seat(-0.1, 0.011), seat(-0.03, 0.017), seat(0.05, 0.017), seat(0.11, 0.016), seat(0.138, 0.019)], 14 if fine else 5)
        sizes = [[0.03, 0.014, 0.009], [0.07, 0.016, 0.011], [0.064, 0.016, 0.013], [0.036, 0.015, 0.013], [0.021, 0.013, 0.011], [0.014, 0.01, 0.009]]
        # The outline is a flat-topped pad: its sweep runs backwards, so that "up" in the outline is up on the bike.
        put(sweep(shell[::-1], sizes[::-1], -X, tube + 2 if fine else tube, 2.7), "frame", "saddle", "frame", hard=60)
        if fine:
            rail = curve_through([seat(0.1, 0.03, 0.01), seat(0.045, 0.047, 0.021), seat(-0.045, 0.047, 0.022), seat(-0.105, 0.03, 0.032)], 8)
            both(sweep(rail, 0.0035, Y, 5), "frame", "steel", "frame")
            put(box(post_top + seat_up * 0.004, X, Y, [0.0, 0.2, 1.0], [0.024, 0.01, 0.026], 4.0, 8), "frame", "carbon", "frame")
            # A band round the top of the seat tube, where the post goes in.
            put(sweep([seat_top - seat_up * 0.012, seat_top + seat_up * 0.004], [[0.019, 0.026, 0.022]], X, tube, 2.3, turn=half_step), "frame", "carbon", "frame")
        # --- the rear lamp, on the back of the seatpost
        rear_lamp = np.array(lamp["rear"])
        put(sweep([rear_lamp - seat_up * 0.024, rear_lamp + seat_up * 0.024], [[0.0115, 0.011, 0.006]], X, 8, 3.2, turn=TAU / 16), "frame", "rearLamp", "frame")
        # --- bottles in their cages: one on the down tube, one on the seat tube
        inside_down = np.array([0.0, -down[2], down[1]])
        inside_seat = np.array([0.0, seat_up[2], -seat_up[1]])
        for foot, axis, inward in ((bb + down * 0.2 + inside_down * 0.071, down, inside_down), (bb + seat_up * 0.13 + inside_seat * 0.062, seat_up, inside_seat)):
            profile = [[0.0, 0.0], [0.0, 0.03], [0.008, 0.0365], [0.092, 0.0365], [0.1, 0.0335], [0.112, 0.0335], [0.12, 0.0365], [0.152, 0.0365], [0.176, 0.028], [0.186, 0.0185]]
            put(lathe(profile if fine else profile[1::2], foot, axis, round_ if fine else 6), "frame", "bottle", "frame", hard=50)
            if fine:
                put(lathe([[0.186, 0.0185], [0.19, 0.0165], [0.212, 0.0165], [0.216, 0.012], [0.216, 0.0]], foot, axis, 10), "frame", "plastic", "frame")
                # The cage: an arm up each side, a foot under the bottle, and the plate against the tube.
                for mirror in (1.0, -1.0):
                    arm = [foot - inward * 0.036 - axis * 0.004, foot + X * mirror * 0.03 - inward * 0.024 + axis * 0.02, foot + X * mirror * 0.039 + inward * 0.004 + axis * 0.1, foot + X * mirror * 0.03 + inward * 0.026 + axis * 0.135]
                    put(sweep(curve_through(arm, 7), [[0.0035, 0.0055]], inward, 4, 3.0), "frame", "plastic", "frame")
                put(sweep([foot - inward * 0.041 - axis * 0.01, foot - inward * 0.041 + axis * 0.13], [[0.009, 0.003]], X, 4, 3.0), "frame", "plastic", "frame")

    # The head tube, tapered: wider below, where the larger bearing is.
    put(sweep(curve_through([head_bottom - steer_up * 0.002, head_bottom + steer_up * 0.05, head_top - steer_up * 0.04, head_top], 8 if fine else 3), [[0.03, 0.034, 0.03], [0.027, 0.035, 0.027], [0.0245, 0.03, 0.025], [0.0235, 0.026, 0.0235]], X, tube, 2.2, turn=half_step), "frame", "paint", "frame")
    if front_only:
        # What the rider sees of the frame over the bars: the first stretch of the top tube and of the down tube.
        put(sweep([top_tube_front + unit(top_tube_back - top_tube_front) * 0.3, top_tube_front], [[0.022, 0.0145, 0.0165], [0.024, 0.016, 0.018]], X, tube, 2.5, caps=(True, False), turn=half_step), "frame", "paint", "frame")
        put(sweep([down_tube_top - down * 0.32, down_tube_top], [[0.0265, 0.033, 0.0285], [0.026, 0.034, 0.028]], X, tube, 2.6, caps=(True, False), turn=half_step), "frame", "paint", "frame")

    # ------------------------------------------------------------------------- fork, stem, bars
    rake = np.array([0.0, steer_up[2], -steer_up[1]])  # square to the steering axis, pointing ahead
    crown = head_bottom - steer_up * 0.016
    fork_length = float((head_bottom - front_axle) @ steer_up)
    put(sweep([side(crown, -0.05), side(crown, 0.05)], [[0.0135, 0.024]], steer_up, tube, 2.2), "steer", "paint", "steer")
    blade = []
    for share in np.linspace(0.0, 1.0, 9 if fine else 4):
        down_fork = 0.02 + (fork_length - 0.02) * share
        blade.append(head_bottom - steer_up * down_fork + rake * (0.045 * share**1.7) + X * (0.047 + 0.006 * share))
    both(sweep(blade, [[0.0115, 0.026, 0.02], [0.0105, 0.022, 0.017], [0.009, 0.016, 0.013], [0.0075, 0.011, 0.01]], X, tube, 2.2), "steer", "paint", "steer")
    if fine:
        put(lathe([[-0.063, 0.0], [-0.063, 0.006], [0.063, 0.006], [0.063, 0.0]], front_axle, X, 8), "steer", "steel", "steer")
    # Headset cover, spacers, the stem's clamp on the steerer, and the cap on top.
    put(lathe([[0.0, 0.0245], [0.004, 0.0245], [0.012, 0.019], [0.012, 0.0178], [0.02, 0.0178]], head_top, steer_up, round_), "steer", "carbon", "steer", hard=30)
    put(lathe([[0.019, 0.0], [0.019, 0.0205], [0.0605, 0.0205], [0.0625, 0.0185], [0.0625, 0.006], [0.0605, 0.006], [0.0605, 0.0]], head_top, steer_up, round_), "steer", "carbon", "steer", hard=30)
    stem_dir = unit(bar_centre - steerer_top)
    stem_up = unit(np.cross(X, stem_dir) * -1)
    put(sweep([steerer_top + stem_dir * 0.012, bar_centre - stem_dir * 0.012], [[0.0185, 0.0175], [0.0195, 0.0185]], X, tube, 3.2, turn=half_step), "steer", "carbon", "steer")
    put(lathe([[-0.023, 0.0], [-0.023, 0.0215], [0.023, 0.0215], [0.023, 0.0]], bar_centre, X, round_), "steer", "carbon", "steer", hard=30)
    if fine:
        for right in (-0.015, 0.015):
            for up in (-0.013, 0.013):
                put(lathe([[0.0, 0.0038], [0.005, 0.0038], [0.005, 0.0]], bar_centre + X * right + stem_up * up + stem_dir * 0.019, stem_dir, 6), "steer", "steel", "steer")

    # Drop bars: bare by the stem, taped from there to the ends.
    path = bar_path(bar_centre, hood_out, cut["bar_steps"])
    bare = np.abs(path[:, 0]) <= 0.072
    first, last = int(np.argmax(bare)), int(len(path) - np.argmax(bare[::-1]) - 1)
    put(sweep(path[first : last + 1], [[0.0122, 0.0122], [0.0159, 0.0159], [0.0159, 0.0159], [0.0159, 0.0159], [0.0122, 0.0122]], Y, cut["bar"], caps=(False, False)), "steer", "carbon", "steer")
    for piece in (path[: first + 1][::-1], path[last:]):
        tape = sweep(piece, 0.0149, Y, cut["bar"], caps=(False, True))
        put(tape, "steer", "tape", "steer")
        if fine:
            # The finishing strip at the inner end of the tape, and the plug in the bar's end.
            put(sweep([piece[0], piece[0] + unit(piece[1] - piece[0]) * 0.011], 0.0153, Y, cut["bar"], caps=(False, False)), "steer", "plastic", "steer")
            end = unit(piece[-1] - piece[-2])
            put(lathe([[0.0, 0.0149], [0.003, 0.0149], [0.005, 0.012], [0.005, 0.0]], piece[-1], end, cut["bar"]), "steer", "plastic", "steer")

    def bar(right: float, ahead: float, up: float) -> np.ndarray:
        return bar_centre + at(ahead, up, right)

    for mirror in (1.0, -1.0):
        out_m = mirror * (hood_out + 0.001)
        # The hood: a rubber body from the bar's shoulder forward to its horn, and the housing that hangs below it.
        steps = 9 if fine else 4
        body = curve_through([bar(out_m, 0.05, -0.004), bar(out_m, 0.078, 0.004), bar(out_m * 0.995, 0.108, 0.012), bar(out_m * 0.99, 0.132, 0.024), bar(out_m * 0.987, 0.146, 0.04), bar(out_m * 0.986, 0.149, 0.05)], steps)
        put(sweep(body, [[0.0155, 0.0155, 0.017], [0.017, 0.016, 0.022], [0.0165, 0.016, 0.024], [0.015, 0.016, 0.022], [0.0125, 0.013, 0.013], [0.009, 0.007, 0.007]], X, tube, 2.5), "steer", "hood", "steer")
        if fine:
            lever = curve_through([bar(out_m * 0.99, 0.134, 0.006), bar(out_m * 0.995, 0.143, -0.022), bar(out_m * 1.005, 0.141, -0.062), bar(out_m * 1.03, 0.126, -0.1), bar(out_m * 1.05, 0.112, -0.118)], 9)
            put(sweep(lever, [[0.0085, 0.0045], [0.0105, 0.004], [0.0105, 0.0035], [0.0095, 0.0035], [0.008, 0.0035]], X, 6, 2.6), "steer", "carbon", "steer", hard=50)
            # The shift paddle tucked behind the brake lever.
            paddle = curve_through([bar(out_m * 0.985, 0.128, -0.012), bar(out_m * 0.985, 0.13, -0.045), bar(out_m * 1.0, 0.122, -0.078)], 6)
            put(sweep(paddle, [[0.0065, 0.0022], [0.0085, 0.002], [0.0075, 0.002]], X, 6, 2.6), "steer", "plastic", "steer", hard=50)
        # The band that clamps the shifter to the bar.
        put(sweep([bar(out_m, 0.064, -0.004), bar(out_m, 0.074, -0.012)], 0.0166, Y, cut["bar"], caps=(False, False)), "steer", "plastic", "steer")

    # The computer on its mount ahead of the stem, and the lamp under it.
    computer_centre = bar_centre + at(0.072, 0.018)
    tilt = np.radians(24)
    screen_up = np.array([0.0, np.cos(tilt), np.sin(tilt)])  # out of the glass, towards the rider's eye
    screen_ahead = np.array([0.0, np.sin(tilt), -np.cos(tilt)])
    if fine:
        put(sweep(curve_through([bar_centre + at(0.016, -0.014), bar_centre + at(0.045, -0.012), computer_centre - screen_up * 0.012], 6), [[0.011, 0.0045]], X, 6, 3.0), "steer", "plastic", "steer")
        put(sweep([computer_centre - screen_ahead * 0.043, computer_centre + screen_ahead * 0.043], [[0.0275, 0.0085]], X, 12 if detail == "near" else 24, 5.0, turn=TAU / 24), "steer", "plastic", "steer", hard=50)
        # The glass: a flat sheet just proud of the case, with texture coordinates that run across and up the display.
        half_w, half_h = 0.0245, 0.0392
        corners = np.array([computer_centre + screen_up * 0.0088 + X * sx * half_w + screen_ahead * sy * half_h for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
        put(Part(corners, np.array([[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]]), np.array([[0, 1, 2], [0, 2, 3]])), "steer", "screen", "steer")
    front_lamp = np.array(lamp["front"])
    ahead = np.array([0.0, 0.0, -1.0])
    put(lathe([[-0.056, 0.0], [-0.056, 0.011], [-0.05, 0.0155], [-0.004, 0.0165], [0.0, 0.0155]], front_lamp, ahead, 10 if fine else 5), "steer", "plastic", "steer", hard=40)
    put(lathe([[-0.001, 0.0155], [0.0, 0.0145], [0.0025, 0.0]], front_lamp, ahead, 10 if fine else 5), "steer", "frontLamp", "steer", hard=40)

    # ------------------------------------------------------------------------------------ wheels
    def wheel(axle: np.ndarray, name: str, rear: bool) -> None:
        segments = cut["wheel"]
        angle = np.arange(segments) / segments * TAU
        ring = lambda radius: axle + np.stack([np.zeros(segments), np.cos(angle), np.sin(angle)], axis=1) * radius
        tyre_r = 0.0142
        put(sweep(ring(wheel_r - tyre_r), [[tyre_r, tyre_r, tyre_r * 0.94]], X, cut["tyre"], 2.0, closed=True), name, "tyre", name)
        # A deep carbon rim: wide at the tyre, drawn in to a blunt edge where the spokes leave it.
        if fine:
            section = np.array([[0.0128, 0.0], [0.0138, -0.01], [0.0128, -0.024], [0.0085, -0.037], [0.0, -0.0425], [-0.0085, -0.037], [-0.0128, -0.024], [-0.0138, -0.01], [-0.0128, 0.0]])
        else:
            section = np.array([[0.0135, 0.0], [0.011, -0.03], [0.0, -0.0425], [-0.011, -0.03], [-0.0135, 0.0]])
        # Texture coordinates of a rim: the way round the wheel, and the way in from the tyre (0) to the spokes (1) on either side.
        part = sweep(ring(wheel_r - 2 * tyre_r + 0.002), [[1.0, 1.0]], X, shape=section[::-1], closed=True)
        radial = np.linalg.norm(part.position[:, 1:] - axle[1:], axis=1)
        around = part.uv[:, 1] / part.uv[:, 1].max()
        depth = np.clip((wheel_r - 2 * tyre_r + 0.002 - radial) / 0.0425, 0, 1)
        put(part.with_uv(np.stack([around, depth], axis=1)), name, "rim", name, hard=50)
        half_hub = 0.066 if rear else 0.05
        flange = (-0.034, 0.02) if rear else (-0.03, 0.034)
        hub = [[-half_hub, 0.0], [-half_hub, 0.0095], [flange[0] - 0.004, 0.0105], [flange[0], 0.022], [flange[0] + 0.003, 0.022], [flange[0] + 0.01, 0.0125], [flange[1] - 0.01, 0.0125], [flange[1] - 0.003, 0.022], [flange[1], 0.022], [flange[1] + 0.004, 0.0105], [half_hub, 0.0095], [half_hub, 0.0]]
        put(lathe(hub if fine else [hub[1], hub[3], hub[8], hub[10]], axle, X, round_ if fine else 6), name, "carbon", name, hard=35)
        # The brake disc, on the left: a steel track on a spider.
        disc_x = -0.052 if rear else -0.041
        if fine:
            points = 36 if detail == "near" else 72
            put(plate(circle(0.08, points), circle(0.066, points), 0.0018, side(axle, disc_x), X, Y), name, "steel", name, hard=30)
            turn = np.arange(points) / points * TAU
            spider = np.stack([np.cos(turn), np.sin(turn)], axis=1) * (0.034 + 0.03 * np.abs(np.cos(turn * 3)) ** 1.5)[:, None]
            put(plate(spider, circle(0.018, points), 0.002, side(axle, disc_x + 0.0005), X, Y), name, "plastic", name, hard=30)
        else:
            put(plate(circle(0.08, 10), circle(0.05, 10), 0.002, side(axle, disc_x), X, Y), name, "steel", name)
        if rear:
            # The cassette: a cone of sprockets, the largest innermost. The shader draws the sprockets on it.
            put(lathe([[0.019, 0.03], [0.019, 0.0625], [0.0215, 0.0625], [0.058, 0.0245], [0.058, 0.014], [0.064, 0.014], [0.064, 0.0]], axle, X, round_ + 4 if fine else 8), name, "cassette", name, hard=30)

    if not front_only:
        wheel(rear_axle, "rearWheel", True)
    wheel(front_axle, "frontWheel", False)
    if fine:
        # Brake calipers: one behind the left fork blade, one on the left chainstay.
        put(box(front_axle + np.array([-0.043, 0.062, 0.05]), X, Y, steer_up, [0.014, 0.017, 0.03], 3.5, 8), "steer", "plastic", "steer")
        if not front_only:
            put(box(rear_axle + np.array([-0.05, 0.03, -0.075]), X, Y, [0.0, 0.35, -1.0], [0.013, 0.016, 0.03], 3.5, 8), "frame", "plastic", "frame")
    if front_only:
        return out

    # -------------------------------------------------------------------------------- drivetrain
    crank_m = bike["crankM"]
    crank_rest = rest[bone["crank"]]
    chainline = 0.0455
    big_r, small_r = 0.0127 / (2 * np.sin(np.pi / 50)), 0.0127 / (2 * np.sin(np.pi / 34))
    # Modelled with the right crank straight up, then turned to where the solver's rest pose has it.
    put(lathe([[-0.07, 0.0], [-0.07, 0.012], [0.07, 0.012], [0.07, 0.0]], bb, X, 8), "crank", "carbon", "crank", moved=crank_rest)
    for sign in (1.0, -1.0):
        eye = bb + Y * sign * crank_m
        arm = sweep([side(bb, sign * 0.066), side(bb + Y * sign * crank_m * 0.5, sign * 0.07), side(eye, sign * 0.073)], [[0.0085, 0.02], [0.007, 0.015], [0.0065, 0.0125]], X, tube if fine else 4, 3.0)
        put(arm, "crank", "carbon", "crank", moved=crank_rest)
        put(lathe([[0.0, 0.0], [0.0, 0.0065], [0.03, 0.0065]], side(eye, sign * 0.076), X * sign, 6), "crank", "steel", "crank", moved=crank_rest)
    ring_points = 50 if fine else 12
    if fine:
        # The large ring is a solid one, as fast bikes have: a dark plate from its teeth in to the crank's own spider.
        put(plate(circle(0.056, 32), None, 0.008, side(bb, 0.056), X, Y), "crank", "carbon", "crank", hard=30, moved=crank_rest)
        put(plate(toothed(25, big_r, 0.0035, 2), circle(0.052, ring_points), 0.0032, side(bb, chainline + 0.0035), X, Y), "crank", "ring", "crank", hard=30, moved=crank_rest)
        put(plate(circle(small_r + 0.002, ring_points), circle(0.05, ring_points), 0.0028, side(bb, chainline - 0.0035), X, Y), "crank", "ring", "crank", hard=30, moved=crank_rest)
    else:
        put(plate(circle(big_r, ring_points), circle(0.04, ring_points), 0.004, side(bb, chainline + 0.003), X, Y), "crank", "ring", "crank", moved=crank_rest)

    # Pedals follow the feet: modelled about the axle, the way the shoe points along -z.
    for name, sign in (("pedalL", -1.0), ("pedalR", 1.0)):
        pedal = sweep([[0, -0.004, -0.05], [0, -0.006, -0.03], [0, -0.007, 0.012], [0, -0.004, 0.03]], [[0.022, 0.0045], [0.031, 0.0075], [0.029, 0.0085], [0.016, 0.005]], X, 8 if fine else 4, 3.0)
        put(pedal, name, "carbon", "pedals", moved=rest[bone[name]])

    # The chain: over the large ring, back along the bottom, through the derailleur's two wheels, round a middle sprocket.
    def flat(point: np.ndarray) -> np.ndarray:
        return np.array([-point[2], point[1]])

    cog_r = 0.0127 / (2 * np.sin(np.pi / 19))
    jockey_r = 0.0127 / (2 * np.sin(np.pi / 11)) - 0.002
    upper_jockey, lower_jockey = at(-0.393, 0.266), at(-0.371, 0.204)
    line = belt([(flat(bb), big_r, -1), (flat(lower_jockey), jockey_r, -1), (flat(upper_jockey), jockey_r, 1), (flat(rear_axle), cog_r, -1)], 22 if fine else 8)
    chain_path = np.stack([np.full(len(line), chainline), line[:, 1], -line[:, 0]], axis=1)
    put(sweep(chain_path, [[0.0036, 0.0042]], X, 4, 4.0, closed=True, turn=TAU / 8), "frame", "chain", "frame", hard=60)
    if fine:
        # The rear derailleur: its body hung under the dropout, and the cage that carries the two wheels.
        knuckle = side(rear_axle + at(-0.006, -0.032), 0.074)
        put(box(knuckle, X, Y, [0.0, 0.5, 1.0], [0.009, 0.013, 0.014], 3.5, 8), "frame", "plastic", "frame")
        put(sweep([knuckle, side(upper_jockey + at(0.0, 0.006), chainline + 0.016)], [[0.008, 0.013], [0.0075, 0.011]], X, 6, 3.0), "frame", "carbon", "frame")
        for jockey in (upper_jockey, lower_jockey):
            put(plate(toothed(11, jockey_r - 0.001, 0.002, 2), None, 0.004, side(jockey, chainline), X, Y), "frame", "plastic", "frame", hard=30)
        for offset in (0.0055, -0.0055):
            put(sweep([side(upper_jockey + at(0.004, 0.012), chainline + offset), side(lower_jockey + at(0.004, -0.012), chainline + offset)], [[0.0011, 0.011]], X, 4, 4.0, turn=TAU / 8), "frame", "carbon", "frame", hard=60)
        # The front derailleur: a cage over the top of the large ring, on the seat tube.
        top = np.linspace(np.radians(58), np.radians(118), 6)
        for offset in (0.0065, -0.0065):
            arc = np.stack([np.full(6, chainline + 0.003 + offset), bb[1] + (big_r + 0.004) * np.sin(top), bb[2] + (big_r + 0.004) * np.cos(top)], axis=1)
            put(sweep(arc, [[0.0011, 0.011]], X, 4, 4.0, turn=TAU / 8), "frame", "alloy", "frame", hard=60)
        put(box(bb + seat_up * 0.118 + np.array([0.026, 0.0, -0.004]), X, Y, seat_up, [0.012, 0.014, 0.018], 3.5, 8), "frame", "plastic", "frame")
    return out
