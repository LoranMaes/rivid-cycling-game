# Rivid

An indoor cycling game: ride a photorealistic world on a smart trainer. "Rivid" (ride, vivid) is a
working name; it lives in `client/src/brand/brand.ts`. It has not been checked against trademarks.

This repository holds the trainer side (a bridge that talks to the trainer and sensors over
Bluetooth) and a web client with a start screen, a Devices screen, a developer overlay, and the
world: a volcanic island 14 km across with two roads to ride from the trainer or the simulator.

- **Coastal loop**: 9.3 km round, close to level (within 2% for nine tenths of it, 3.5% at most).
- **Volcano climb**: 8.5 km from the loop to the crater rim, 568 m up at 6.7% on average and 9.5% at
  most, with six hairpins. At the top the rider turns round and descends.

## Prerequisites

- [Rust](https://rustup.rs) (stable)
- Node 22 or newer, and [pnpm](https://pnpm.io)
- Chrome
- [uv](https://docs.astral.sh/uv/), to run the Python tools that build the world

```sh
pnpm install
pnpm assets:fetch   # downloads the sky and the scanned materials (about 120 MB, once)
pnpm world:build    # builds the island from elevation data (about 90 seconds)
```

The world and the assets are not in the repository; these two commands rebuild them.

## Run

| Command | What it does |
|---|---|
| `pnpm dev:sim` | Starts the bridge with a simulated trainer and heart-rate strap, and opens the client. No hardware needed. |
| `pnpm dev` | The same with real Bluetooth devices. |
| `pnpm scan` | Lists the fitness devices in Bluetooth range and exits. Use it to check Bluetooth access. |
| `pnpm world:build` | Rebuilds the island in `client/public/world/`. |
| `pnpm assets:fetch` | Downloads and prepares the sky and materials in `client/public/assets/`. |
| `pnpm shots` | Captures the review viewpoints into `docs/look/`. Needs the dev server running. |
| `pnpm --filter client footage` | Records the loops of riding that play behind the start screen, from the game, into `client/public/brand/routes/`. Needs the dev server. |
| `pnpm --filter client demo` | Records a demo video of the whole flow into `docs/demo/demo.mp4`. Needs the dev server and a bridge started with `--no-ble` and without `--sim`. |
| `pnpm flow` | Captures every step from start-up to riding into `docs/flow/`. Needs the dev server and a bridge started with `--no-ble` and without `--sim`. |
| `pnpm test` | Runs the Rust and client tests. |
| `pnpm lint` | Runs clippy and the TypeScript type check. |

The first start compiles the bridge, which takes a minute.

On the start screen, choose a route and press **Start riding**. Power from the trainer (or the
simulator) moves you along the road, and the road's gradient is sent back to the trainer. The loop
is ridden round and round; the climb up and back down. Esc leaves the ride.
`http://localhost:5173/?ride&route=climb` opens a ride directly (`route=loop` for the loop, `s=4000`
to start 4 km along it).

Coming up to the junction on the loop you are asked whether to turn onto the climb: right arrow to
turn, left to stay, or click. At the bottom of the climb you are back on the loop.

The ride pauses three seconds after you stop, and waits for your first pedal stroke at the start.

The sun stands where your clock says and moves as you ride; it never gets dark (the island holds its
first or last light). **Settings, Display** fixes the time of day instead, and sets the picture
quality: Sharpest, Balanced or Fastest. Whatever the choice, if frames fall below 45 a second the
resolution comes down in steps, and goes back up when there is room.

Leaving a ride after more than a few seconds shows its totals, with a button to save it as a .FIT file
for Garmin Connect or Strava. The file carries positions (the island is placed in open Atlantic,
west of Cape Verde), so the ride shows a map there. The same screen offers a picture of the ride on
the island's map, a title and a description to post with it. Your weight, bike weight and FTP are set under the profile button on the
start screen and stay on this computer.

Press the backquote key (`` ` ``) to open the developer overlay: raw sensor values, sliders for the
ERG target, the gradient and the simulator's power, and a physics check.

`http://localhost:5173/?world&s=300&az=205` shows the world alone from a fixed point, for judging
the look: `s` is metres along the road, `az` a compass bearing, and the arrow keys move and turn.

On macOS the app that starts the bridge needs Bluetooth permission. See
[docs/bluetooth-permissions.md](docs/bluetooth-permissions.md).

## Website

`site/` is the landing page: a static Astro site with Tailwind CSS v4. It sells Rivid and collects
early-access sign-ups through Buttondown.

| Command | What it does |
|---|---|
| `pnpm site:dev` | Starts the site at `http://localhost:4321` with live reload. |
| `pnpm site:build` | Builds the static site into `site/dist/`. |
| `pnpm site:check` | Type check, the pixel-unit check, unit and component tests, and a build. |
| `pnpm --filter site e2e` | Browser tests at six widths: layout, the sign-up form, no-JavaScript, reduced motion, the phone menu, accessibility and headline contrast. |
| `pnpm --filter site lighthouse` | Checks the speed budget against a running preview (`pnpm --filter site preview`). |
| `pnpm --filter client marketing [name]` | Re-renders the site's pictures and loops from the game into `site/src/assets/renders/` and `site/public/media/`. Needs the client dev server, plus a bridge in simulator mode for the ride-display pictures. |
| `node site/scripts/og.mjs` | Redraws the link-preview picture and the home-screen icon. |

Settings, at build time:

- `PUBLIC_BUTTONDOWN_USERNAME`: the Buttondown account that holds the list. Without it the forms say
  "Sign-up opens soon" instead of posting.
- `SITE_URL`: the site's address, for canonical links, the sitemap and link previews. Defaults to
  `https://rivid.app`, a placeholder.

Before going live, replace `[KBO-NUMBER]` and `[BUSINESS-ADDRESS]` in `site/src/content/site.ts`;
they show in the footer and on the privacy page.

All copy, prices, the roadmap and the FAQ live in `site/src/content/`; the components hold no text.
Colours live in `brand/tokens.css` and reach the site as role names (`surface`, `ink`, `accent`, …)
in `site/src/styles/global.css`. Pixel sizes are only allowed for borders, outlines, shadows and
filters; `pnpm site:check` fails on any other.

## Layout

| Path | What it is |
|---|---|
| `protocol/` | JSON Schema and example messages for the bridge protocol. The source of truth. |
| `crates/trainer-core/` | Rust library: Bluetooth, GATT parsing, trainer control, simulator. |
| `crates/bridge/` | Rust program: a WebSocket server on `127.0.0.1:8765` around `trainer-core`. |
| `client/` | The game client: Vite, TypeScript, Preact, three.js. |
| `site/` | The website (landing page): Astro and Tailwind. See "Website" below. |
| `brand/` | Colours and typeface shared by the game and the website (`tokens.css`). |
| `tools/` | Python tools that build the island and fetch the assets. |
| `docs/` | Design, plans, protocol description, architecture, licences. |

## Documents

- [Architecture](docs/architecture.md)
- [Protocol](docs/protocol.md)
- [Bluetooth permissions](docs/bluetooth-permissions.md)
- [Licences](docs/licenses.md)
- [First trainer test](docs/checkpoint-1.md)
- [Design of the free ride MVP](docs/superpowers/specs/2026-11-15-free-ride-mvp-design.md)
