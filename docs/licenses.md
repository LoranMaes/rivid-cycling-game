# Licences

The game is meant to be sold, so everything in it must allow commercial use.

**Rule:** MIT, Apache-2.0, BSD, ISC and similar permissive licences are fine. Anything copyleft
(GPL, LGPL, MPL, CC BY-SA) or non-commercial (CC BY-NC) is not added without a decision from Loran.

## Assets and data

Every texture, model, sky, sound and dataset gets a row here before it is committed.

| Asset or dataset | Source | Licence | Attribution required |
|---|---|---|---|
| Terrain shape: Copernicus DEM GLO-30, tiles N14 W025 and N15 W025 (Fogo, Cape Verde), mirrored and rescaled | https://copernicus-dem-30m.s3.amazonaws.com | Free for any use, including commercial, with attribution | Yes: "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved" |
| Sky: `qwantani_late_afternoon_puresky` (4k HDR) | https://polyhaven.com/a/qwantani_late_afternoon_puresky | CC0 | No |
| Ground, lava: `dark_rock` (2k) | https://polyhaven.com/a/dark_rock | CC0 | No |
| Ground, scree: `gray_rocks` (2k) | https://polyhaven.com/a/gray_rocks | CC0 | No |
| Ground, ash: `moon_01` (2k) | https://polyhaven.com/a/moon_01 | CC0 | No |
| Ground, cinder: `gravelly_sand` (2k) | https://polyhaven.com/a/gravelly_sand | CC0 | No |
| Road: `asphalt_02` (2k) | https://polyhaven.com/a/asphalt_02 | CC0 | No |
| Start-screen picture: `client/public/brand/hero.jpg` | Generated on 2026-11-15 with Google Gemini (gemini-3-pro-image) from our own prompt | Google's terms give the user the rights to generated output; AI-generated images may not be protectable by copyright. Check the terms in force before release. | No |
| Typeface: Archivo (variable) | https://fonts.google.com/specimen/Archivo, via `@fontsource-variable/archivo` | SIL Open Font License 1.1: free to use and bundle in a commercial product | No; the licence text ships with the package |
| Logo and mark | Drawn for this project (`client/src/brand/Logo.tsx`, `client/public/favicon.svg`) | Ours | No |

The Copernicus attribution is also written into `client/public/world/world.json` by the build tool. It must
be shown in the game's credits before release.

## Code dependencies

Checked on 2026-11-15 with `cargo metadata` and `pnpm licenses list --prod`.

**Rust** (293 packages in the lock file): MIT, Apache-2.0, or both for all but the following.

| Package | Licence | Note |
|---|---|---|
| ICU and Unicode data crates | Unicode-3.0 | Permissive. |
| `r-efi` | MIT OR Apache-2.0 OR LGPL-2.1-or-later | Used under MIT. |
| `webpki-root-certs` | CDLA-Permissive-2.0 | Permissive data licence. In the lock file only; not compiled into the bridge. |

`directories` was removed because it pulls in `option-ext` (MPL-2.0, weak copyleft). The config
folder is now found with a few lines of our own.

**Client, shipped to the browser:** `preact`, `@preact/signals`, `@preact/signals-core`, `three`, all MIT.

Development-only tools (Vite, vitest, TypeScript, testing libraries, `jsonschema`) are not shipped.

`@garmin/fitsdk` is used in tests only, to read back the .FIT files our own encoder writes. It is under
Garmin's FIT SDK licence, not an open-source one, and is deliberately not part of what ships: the
encoder in `client/src/ride/fit.ts` is ours.

**Relay** (`crates/relay`): `tokio-tungstenite`, `futures-util`, `clap`, `tracing-subscriber` and what
they pull in, all MIT or Apache-2.0. Rechecked on 2026-11-16 (289 packages): besides the table above,
`rustls-webpki` and `untrusted` (ISC), `foldhash` (Zlib) and `subtle` (BSD-3-Clause), all permissive.

**Desktop app** (`desktop/`), checked on 2026-11-16 with `pnpm licenses list --prod` and the packages'
own `package.json`:

| Package | Licence | Note |
|---|---|---|
| `electron` | MIT | Ships Chromium (BSD and other permissive licences) and FFmpeg as a separate library (LGPL-2.1). Electron's `LICENSE` and `LICENSES.chromium.html` are in every packaged app and must stay there. |
| `electron-updater` and what it pulls in | MIT, ISC (`semver`), BlueOak-1.0.0 (`graceful-fs`, `sax`), Python-2.0 (`argparse`) | All permissive. Shipped inside the app. |
| `electron-builder` | MIT | Build tool, not shipped. |

## Services

| Service | Used for | Terms | Note |
|---|---|---|---|
| Open-Meteo forecast API (`api.open-meteo.com`) | The live weather over the island; only the island's fixed coordinates are sent | The free API is for **non-commercial use only**, up to 10,000 requests a day. The data is CC BY 4.0: "Weather data by Open-Meteo.com", shown on the Display settings screen. | **Not allowed in a paid Rivid as it stands.** Before selling: their commercial plan (another host and a key), another source, or live weather off by default. |

No other outside service is contacted. Voice names no STUN or TURN server unless a build is given one.

## How to recheck

```sh
cargo metadata --format-version 1 | python3 -c "import json,sys,collections; print(collections.Counter(p.get('license') for p in json.load(sys.stdin)['packages']))"
pnpm licenses list --prod
```

## Plants

The island's plants are scanned models from Poly Haven, fetched at 1k textures and converted by
`tools/assets/models.py` into `client/public/assets/flora/` (not in the repository). All are CC0;
none needs attribution. They belong with the table under "Assets and data" above.

| Asset | Used for | Source | Licence | Attribution required |
|---|---|---|---|---|
| Model: `grass_bermuda_01` (1k) | Tufts of dry grass, put together from its single sprigs | https://polyhaven.com/a/grass_bermuda_01 | CC0 | No |
| Model: `wild_rooibos_bush` (1k), its plants c and d | Low twiggy bushes | https://polyhaven.com/a/wild_rooibos_bush | CC0 | No |
| Model: `cheiridopsis_succulent` (1k), its plants a and b | Succulents | https://polyhaven.com/a/cheiridopsis_succulent | CC0 | No |
| Model: `crystalline_iceplant` (1k), its plant a | Iceplant mats near the sea | https://polyhaven.com/a/crystalline_iceplant | CC0 | No |
| Model: `dead_quiver_branch_01` (1k) | Dead wood | https://polyhaven.com/a/dead_quiver_branch_01 | CC0 | No |
| Model: `searsia_lucida` (1k), its plants d and e | A leafy shrub and a small bushy tree | https://polyhaven.com/a/searsia_lucida | CC0 | No |
| Model: `quiver_tree_02` (1k) | A small tree with a crown of rosettes | https://polyhaven.com/a/quiver_tree_02 | CC0 | No |

The Python tools are not shipped. Those that prepare the plants use numpy and scipy (BSD-3-Clause),
Pillow (MIT-CMU) and meshoptimizer with its Python wrapper (MIT), all run with `uv`.
