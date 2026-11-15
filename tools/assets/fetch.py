# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "pillow"]
# ///
"""Downloads the scanned materials and the sky the game uses, and prepares them for the renderer.

Run with `pnpm assets:fetch` (or `uv run tools/assets/fetch.py`). Output goes to client/public/assets/.
Everything comes from Poly Haven and is CC0. Each asset is listed in docs/licenses.md.

Per material, three images are written so the renderer needs few textures:
  albedo.jpg   colour
  normal.jpg   surface normal, OpenGL convention
  arh.jpg      R = ambient occlusion, G = roughness, B = height

For the sky, sky.json records where the sun is and what light the sky gives, measured from the image.
"""

from __future__ import annotations

import io
import json
import time
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).parent
CACHE = HERE / "cache"
OUT = HERE.parent.parent / "client" / "public" / "assets"
API = "https://api.polyhaven.com"
HEADERS = {"User-Agent": "cycling-game-asset-fetch/0.1"}

# name used by the game -> (Poly Haven id, resolution)
MATERIALS = {
    "lava": ("dark_rock", "2k"),
    "scree": ("gray_rocks", "2k"),
    "ash": ("moon_01", "2k"),
    "cinder": ("gravelly_sand", "2k"),
    "asphalt": ("asphalt_02", "2k"),
}
SKY = ("qwantani_late_afternoon_puresky", "4k")


def log(message: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)


def fetch(url: str, path: Path) -> Path:
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        log(f"downloading {url.rsplit('/', 1)[-1]}")
        request = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(request) as response:
            path.write_bytes(response.read())
    return path


def files(asset_id: str) -> dict:
    request = urllib.request.Request(f"{API}/files/{asset_id}", headers=HEADERS)
    with urllib.request.urlopen(request) as response:
        return json.load(response)


def image(listing: dict, kind: str, resolution: str, asset_id: str) -> Image.Image:
    entry = listing[kind][resolution]
    fmt = "jpg" if "jpg" in entry else "png"
    path = fetch(entry[fmt]["url"], CACHE / asset_id / f"{kind}_{resolution}.{fmt}")
    return Image.open(path)


def prepare_material(name: str, asset_id: str, resolution: str) -> None:
    listing = files(asset_id)
    out = OUT / "materials" / name
    out.mkdir(parents=True, exist_ok=True)
    image(listing, "Diffuse", resolution, asset_id).convert("RGB").save(out / "albedo.jpg", quality=92)
    image(listing, "nor_gl", resolution, asset_id).convert("RGB").save(out / "normal.jpg", quality=95)
    arm = image(listing, "arm", resolution, asset_id).convert("RGB")
    height = image(listing, "Displacement", resolution, asset_id).convert("L").resize(arm.size)
    ao, rough, _metal = arm.split()
    # Stretch the height to the full range; only its relative shape is used, to blend materials.
    h = np.asarray(height, np.float32)
    lo, hi = np.percentile(h, [1, 99])
    height = Image.fromarray(np.clip((h - lo) / max(hi - lo, 1) * 255, 0, 255).astype(np.uint8))
    Image.merge("RGB", (ao, rough, height)).save(out / "arh.jpg", quality=92)
    log(f"material {name}: {asset_id} at {resolution}")


# ------------------------------------------------------------------------------------ the sky


def read_hdr(path: Path) -> np.ndarray:
    """Reads a Radiance .hdr image into float32 RGB (rows from the top)."""
    data = path.read_bytes()
    stream = io.BytesIO(data)
    while True:
        line = stream.readline()
        if line in (b"\n", b""):
            break
    size = stream.readline().split()
    height, width = int(size[1]), int(size[3])
    raw = np.frombuffer(stream.read(), np.uint8)
    rgbe = np.zeros((height, width, 4), np.uint8)
    pos = 0
    for y in range(height):
        if raw[pos] != 2 or raw[pos + 1] != 2:
            raise ValueError("only run-length encoded .hdr files are supported")
        pos += 4
        for channel in range(4):
            x = 0
            while x < width:
                count = int(raw[pos])
                pos += 1
                if count > 128:
                    count -= 128
                    rgbe[y, x : x + count, channel] = raw[pos]
                    pos += 1
                else:
                    rgbe[y, x : x + count, channel] = raw[pos : pos + count]
                    pos += count
                x += count
    scale = np.ldexp(1.0, rgbe[..., 3].astype(np.int32) - 136).astype(np.float32)
    return rgbe[..., :3].astype(np.float32) * scale[..., None]


def sh9(direction: np.ndarray) -> np.ndarray:
    """The nine second-order spherical harmonics for unit directions of shape (..., 3)."""
    x, y, z = direction[..., 0], direction[..., 1], direction[..., 2]
    return np.stack(
        [
            np.full_like(x, 0.282095),
            0.488603 * y,
            0.488603 * z,
            0.488603 * x,
            1.092548 * x * y,
            1.092548 * y * z,
            0.315392 * (3 * z * z - 1),
            1.092548 * x * z,
            0.546274 * (x * x - y * y),
        ],
        axis=-1,
    )


def prepare_sky(asset_id: str, resolution: str) -> None:
    listing = files(asset_id)
    path = fetch(listing["hdri"][resolution]["hdr"]["url"], CACHE / asset_id / f"sky_{resolution}.hdr")
    out = OUT / "sky"
    out.mkdir(parents=True, exist_ok=True)
    (out / "sky.hdr").write_bytes(path.read_bytes())

    log("measuring the sky")
    rgb = read_hdr(path)
    height, width, _ = rgb.shape
    # Equirectangular: column -> azimuth, row -> elevation. Directions use x east, y up, z south,
    # with the image centre looking along -z, matching how the renderer maps it.
    v = (np.arange(height) + 0.5) / height
    u = (np.arange(width) + 0.5) / width
    elevation = (0.5 - v) * np.pi
    azimuth = (u - 0.5) * 2 * np.pi
    cos_el = np.cos(elevation)[:, None]
    direction = np.stack(
        [
            np.sin(azimuth)[None, :] * cos_el,
            np.broadcast_to(np.sin(elevation)[:, None], (height, width)),
            -np.cos(azimuth)[None, :] * cos_el,
        ],
        axis=-1,
    )
    solid_angle = (np.pi / height) * (2 * np.pi / width) * np.broadcast_to(cos_el, (height, width))
    luminance = rgb @ np.array([0.2126, 0.7152, 0.0722], np.float32)

    # The sun: the luminance-weighted centre of the brightest pixels.
    peak = luminance >= np.percentile(luminance, 99.995)
    weight = (luminance * solid_angle)[peak]
    sun = (direction[peak] * weight[:, None]).sum(axis=0)
    sun /= np.linalg.norm(sun)
    sun_elevation = float(np.degrees(np.arcsin(sun[1])))
    sun_azimuth_in_image = float(np.degrees(np.arctan2(sun[0], -sun[2])))

    # Light from the sun's disc and its glare, taken out of the sky so it is not counted twice.
    near_sun = (direction @ sun) > np.cos(np.radians(4.0))
    sun_irradiance = (rgb[near_sun] * solid_angle[near_sun][:, None]).sum(axis=0)
    sky_only = rgb.copy()
    ring = ((direction @ sun) > np.cos(np.radians(8.0))) & ~near_sun
    sky_only[near_sun] = np.median(rgb[ring], axis=0)

    # The image holds no ground. Below the horizon, use the light dark lava would bounce back up.
    upper_irradiance = (sky_only * solid_angle[..., None] * np.clip(direction[..., 1:2], 0, 1)).sum(axis=(0, 1))
    ground_radiance = (upper_irradiance + sun_irradiance * max(sun[1], 0)) / np.pi * 0.12
    below = direction[..., 1] < 0
    sky_only[below] = ground_radiance

    coefficients = (sky_only[..., None, :] * sh9(direction)[..., :, None] * solid_angle[..., None, None]).sum(axis=(0, 1))
    horizon = np.abs(elevation) < np.radians(3.0)
    horizon_colour = np.median(rgb[horizon].reshape(-1, 3), axis=0)
    zenith_colour = np.median(rgb[: height // 12].reshape(-1, 3), axis=0)

    info = {
        "file": "sky.hdr",
        "source": asset_id,
        "sunElevationDeg": sun_elevation,
        "sunAzimuthInImageDeg": sun_azimuth_in_image,
        "sunIrradiance": [float(c) for c in sun_irradiance],
        "sh9": [[float(c) for c in row] for row in coefficients],
        "horizonColour": [float(c) for c in horizon_colour],
        "zenithColour": [float(c) for c in zenith_colour],
    }
    (out / "sky.json").write_text(json.dumps(info, indent=2) + "\n")
    log(
        f"sky {asset_id}: sun {sun_elevation:.1f} deg above the horizon, at {sun_azimuth_in_image:.1f} deg in the image; "
        f"sun irradiance {np.round(sun_irradiance, 2)}, horizon {np.round(horizon_colour, 2)}, zenith {np.round(zenith_colour, 2)}"
    )


def main() -> None:
    for name, (asset_id, resolution) in MATERIALS.items():
        prepare_material(name, asset_id, resolution)
    prepare_sky(*SKY)
    log(f"done: {OUT}")


if __name__ == "__main__":
    main()
