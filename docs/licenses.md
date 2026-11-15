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
| Animation library: GSAP 3 (with ScrollTrigger and SplitText), website only | https://gsap.com, via the `gsap` npm package | GreenSock Standard "no charge" licence (https://gsap.com/standard-license): free, including commercial use, all plugins included | No |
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

## How to recheck

```sh
cargo metadata --format-version 1 | python3 -c "import json,sys,collections; print(collections.Counter(p.get('license') for p in json.load(sys.stdin)['packages']))"
pnpm licenses list --prod
```
