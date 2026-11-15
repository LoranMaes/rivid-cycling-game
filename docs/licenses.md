# Licences

The game is meant to be sold, so everything in it must allow commercial use.

**Rule:** MIT, Apache-2.0, BSD, ISC and similar permissive licences are fine. Anything copyleft
(GPL, LGPL, MPL, CC BY-SA) or non-commercial (CC BY-NC) is not added without a decision from Loran.

## Assets and data

Every texture, model, sky, sound and dataset gets a row here before it is committed.

| Asset or dataset | Source | Licence | Attribution required |
|---|---|---|---|
| (none yet) | | | |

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

**Client, shipped to the browser:** `preact`, `@preact/signals`, `@preact/signals-core`, all MIT.

Development-only tools (Vite, vitest, TypeScript, testing libraries, `jsonschema`) are not shipped.

## How to recheck

```sh
cargo metadata --format-version 1 | python3 -c "import json,sys,collections; print(collections.Counter(p.get('license') for p in json.load(sys.stdin)['packages']))"
pnpm licenses list --prod
```
