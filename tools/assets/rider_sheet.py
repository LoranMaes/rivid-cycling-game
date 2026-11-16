"""Pictures of the meshes riders.py makes, drawn without a graphics card, for checking them by eye."""

from __future__ import annotations

import numpy as np
from PIL import Image

VIEWS = {
    # name: (the way the eye looks, up)
    "side": ((-1.0, 0.0, 0.0), (0.0, 1.0, 0.0)),
    "left": ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0)),
    "front": ((0.0, 0.0, 1.0), (0.0, 1.0, 0.0)),
    "back": ((0.0, 0.0, -1.0), (0.0, 1.0, 0.0)),
    "top": ((0.0, -1.0, 0.0), (0.0, 0.0, -1.0)),
    "quarter": ((-0.6, -0.25, -0.76), (0.0, 1.0, 0.0)),
    "rear-quarter": ((-0.6, -0.25, 0.76), (0.0, 1.0, 0.0)),
}


def draw(position: np.ndarray, triangles: np.ndarray, view: str = "side", px_per_m: float = 600, colour: np.ndarray | None = None, bounds: tuple[np.ndarray, np.ndarray] | None = None) -> Image.Image:
    """One picture of a mesh, lit from over the eye's shoulder. `colour` is one colour per point, 0 to 1."""
    look, up = (np.array(v) for v in VIEWS[view])
    look = look / np.linalg.norm(look)
    right = np.cross(look, up)
    right /= np.linalg.norm(right)
    up = np.cross(right, look)
    low, high = bounds if bounds is not None else (position.min(axis=0), position.max(axis=0))
    corners = np.array([[x, y, z] for x in (low[0], high[0]) for y in (low[1], high[1]) for z in (low[2], high[2])])
    u0, u1 = (corners @ right).min(), (corners @ right).max()
    v0, v1 = (corners @ up).min(), (corners @ up).max()
    width, height = int((u1 - u0) * px_per_m) + 8, int((v1 - v0) * px_per_m) + 8
    sx = (position @ right - u0) * px_per_m + 4
    sy = (v1 - position @ up) * px_per_m + 4
    depth = position @ look
    image = np.full((height, width, 3), 0.16, dtype=np.float32)
    nearest = np.full((height, width), np.inf, dtype=np.float32)
    corners3 = position[triangles]
    normal = np.cross(corners3[:, 1] - corners3[:, 0], corners3[:, 2] - corners3[:, 0])
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)
    light = np.array([-0.35, 0.75, 0.0]) - look * 0.6
    light /= np.linalg.norm(light)
    shade = 0.28 + 0.72 * np.clip(normal @ light, 0, 1)
    facing = normal @ look < 0
    for t in np.flatnonzero(facing):
        a, b, c = triangles[t]
        xs, ys = (sx[a], sx[b], sx[c]), (sy[a], sy[b], sy[c])
        x0, x1 = max(int(min(xs)), 0), min(int(max(xs)) + 1, width)
        y0, y1 = max(int(min(ys)), 0), min(int(max(ys)) + 1, height)
        if x0 >= x1 or y0 >= y1:
            continue
        area = (xs[1] - xs[0]) * (ys[2] - ys[0]) - (xs[2] - xs[0]) * (ys[1] - ys[0])
        if abs(area) < 1e-9:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
        w0 = ((xs[1] - gx) * (ys[2] - gy) - (xs[2] - gx) * (ys[1] - gy)) / area
        w1 = ((xs[2] - gx) * (ys[0] - gy) - (xs[0] - gx) * (ys[2] - gy)) / area
        w2 = 1 - w0 - w1
        inside = (w0 >= 0) & (w1 >= 0) & (w2 >= 0)
        z = w0 * depth[a] + w1 * depth[b] + w2 * depth[c]
        win = inside & (z < nearest[y0:y1, x0:x1])
        if not win.any():
            continue
        nearest[y0:y1, x0:x1][win] = z[win]
        if colour is None:
            tint = np.array([0.82, 0.8, 0.78])[None, :] * np.ones((int(win.sum()), 1))
        else:
            tint = w0[win, None] * colour[a] + w1[win, None] * colour[b] + w2[win, None] * colour[c]
        image[y0:y1, x0:x1][win] = tint * shade[t]
    return Image.fromarray((np.clip(image, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8))


def sheet(pictures: list[Image.Image], columns: int = 3) -> Image.Image:
    width = max(p.width for p in pictures)
    height = max(p.height for p in pictures)
    rows = (len(pictures) + columns - 1) // columns
    out = Image.new("RGB", (width * columns, height * rows), (30, 30, 30))
    for i, picture in enumerate(pictures):
        out.paste(picture, ((i % columns) * width, (i // columns) * height))
    return out
