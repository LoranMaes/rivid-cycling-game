# The desktop app

Rivid as an app to double-click: the game in a window, with the trainer bridge started and stopped
for you. Built with Electron, packaged with electron-builder, updated through GitHub Releases.

Verified on macOS on Apple Silicon. The Windows and Intel Mac builds, signing, notarisation and
updating are prepared but have never run; [what is not verified](#what-is-not-verified) lists them.

## Commands

| Command | What it does |
|---|---|
| `pnpm desktop:dev` | The app around the Vite dev server, so changes to the game show at once. Builds a debug bridge first. |
| `pnpm desktop:build` | Builds the release bridge and the game, and packages `desktop/dist/mac-arm64/Rivid.app` with a `.dmg` and a `.zip` beside it. About two minutes. |
| `pnpm desktop:smoke` | Starts the packaged app in a test mode and checks that it works. See [the smoke test](#the-smoke-test). |
| `pnpm desktop:test` | Unit tests of the app's own code. |
| `pnpm --filter rivid-desktop start` | The app from the checkout, with the built game instead of the dev server. |
| `pnpm --filter rivid-desktop icons` | Draws the icons again from `client/public/favicon.svg`. |

`RIVID_BRIDGE_ARGS="--sim --no-ble" pnpm desktop:dev` rides without a trainer and without asking
for Bluetooth. `RIVID_BRIDGE_BIN` and `RIVID_CLIENT_DIR` point a checkout at another bridge or
another built game. The packaged app ignores all three: with its signature and its Bluetooth and
microphone permissions, nothing in the environment may change what it runs or serves.

`pnpm desktop:build` needs the world: run `pnpm assets:fetch` and `pnpm world:build` once first.
It builds the game with Vite alone, without the type check that `pnpm --filter client build` runs.

## How it fits together

```
Rivid.app
  Electron main process (desktop/src)
    ├─ starts  Resources/bridge/bridge --supervised --port <free port> --allow-origin rivid://app
    └─ serves  Resources/client/  as  rivid://app/   →  window: rivid://app/?bridge=ws://127.0.0.1:<port>
```

| File | What it holds |
|---|---|
| `desktop/src/main.js` | Start-up, the window, quitting. |
| `desktop/src/bridge.js` | Starts the bridge, restarts it when it dies, stops it. |
| `desktop/src/static.js` | Serves the game's files, and writes the Content-Security-Policy. |
| `desktop/src/security.js` | What the window may load, open and ask permission for. |
| `desktop/src/updater.js`, `update-gate.js` | Updates, and the rule for when they are on. |
| `desktop/src/config.js` | Servers outside the computer the game may connect to. Empty today. |
| `desktop/src/smoke.js` | The checks behind the test mode. |
| `desktop/electron-builder.config.mjs` | Packaging: what goes in, icons, signing, installers. |
| `desktop/update-feed.json` | Where updates come from. Empty today. |
| `desktop/build/` | Icons and the macOS entitlements. |
| `desktop/scripts/` | `prepare.mjs` builds and stages the bridge and the game; `dev.mjs`, `smoke.mjs`, `make-icons.mjs`. |

### The bridge

The app picks a free port, starts the bridge on it and waits for its `READY ws://127.0.0.1:<port>`
line. If the port was taken in the meantime it tries another. Three flags were added to the bridge
for this; without them it behaves as before.

| Flag | Meaning |
|---|---|
| `--port <n>` | Existed already. `0` now lets the system choose; the `READY` line says which port it was. |
| `--allow-origin <origin>` | A web origin that may connect, for example `rivid://app`. Repeatable. It **replaces** the default (any `http` page on `localhost` or `127.0.0.1`), so the app's bridge accepts the app's pages and no web page in a browser. Programs that send no Origin are let in as before. |
| `--supervised` | Prints the `READY` line, and stops when standard input closes. The app holds that pipe, so the bridge goes whenever the app does, a crash or a force-quit included. |

- **Quit**: the bridge's input is closed and it is sent a TERM signal. The app does not wait for it.
- **The bridge dies**: it is started again on the same port, after 0.2, 1, 2, 4 and 8 seconds, and
  the game reconnects by itself. If it keeps dying, a dialog offers **Try Again** or **Quit**.
- **It cannot start at all**: a dialog says so, with the reason and the path of the log file.
- Remembered devices are kept in the app's own folder (below), not in the `cycling-game` folder
  that `pnpm dev` uses. The two do not share them.
- `RUST_LOG=debug` makes the bridge log every connection, with its origin.

### The game's pages

The built game is served from inside the app at `rivid://app/`, not from a web server and not
from `file://`. The address is the same on every start, which keeps the rider's settings and
profile (they live in `localStorage`, per origin); a local server on a changing port would lose
them. The scheme is registered as standard and secure, so `fetch`, modules, video (with range
requests) and WebGL work as in Chrome, and the microphone can be asked for.

What the window is held to:

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, no preload script, no
  `<webview>`.
- A Content-Security-Policy on every page: everything from `'self'`, no inline or evaluated
  script or style, and `connect-src` naming only the bridge's address (and the relays in
  `config.js`).
- Every request that is not to the app's own files, the bridge or a listed relay is cancelled and
  logged, whatever the page asks for.
- Links to `http`, `https` or `mailto` open in the system browser. The window never navigates
  away and never opens another window.
- Permissions: full screen, writing to the clipboard, and the microphone (audio only, for voice
  chat). Everything else is refused, the camera included.
- Electron's fuses are set so the app cannot be made to run as plain Node, take `NODE_OPTIONS`
  or `--inspect`, or load code from outside its own archive, whose contents are checked.
- Cookie encryption is left **off**, on purpose. The game keeps no cookies, and with it on,
  Chromium asks macOS for a key in the keychain. A build with a new identity (every unsigned
  build) then gets a keychain dialog, and until the rider answers it the page's connection to
  the bridge hangs without an error. The smoke test caught exactly that.

**Riding together** needs one line here: the relay's origin (for example
`wss://relay.example.com`) in `RELAY_ORIGINS` in `desktop/src/config.js`. Until then the app
blocks the connection. Voice between riders needs nothing more.

### Where things are kept

| | macOS | Windows |
|---|---|---|
| Settings, profile, remembered devices | `~/Library/Application Support/Rivid/` | `%APPDATA%\Rivid\` |
| Log (`main.log`, the bridge's lines included) | `~/Library/Logs/Rivid/` | `%APPDATA%\Rivid\logs\` |

**Help > Show Log Files** opens the log folder. The app run from a checkout uses `Rivid Dev`
instead of `Rivid`, so development never touches a rider's data.

### Other choices built in

- One copy at a time: starting Rivid again brings the running window forward.
- Closing the window quits the app, on macOS too, so the trainer is free for other apps.
- The display is kept awake while the window is showing.
- The game keeps running when another window covers it (`backgroundThrottling: false`).
- On a computer with two graphics cards the fast one is asked for.

## Permissions on macOS

The bridge runs as a child of the app, so macOS shows the app's reasons, from its `Info.plist`:

- **Bluetooth** (`NSBluetoothAlwaysUsageDescription`): asked the first time the bridge opens
  Bluetooth, which is at the app's first start.
- **Microphone** (`NSMicrophoneUsageDescription`): asked when the game first asks for the
  microphone. Nothing does yet.

The hardened-runtime entitlements are in `desktop/build/entitlements.mac.plist`: JIT (Chromium
needs it), Bluetooth and audio input. They are applied to the app, its helper processes and the
bridge inside it.

A build made without a Developer ID gets a new identity each time, so macOS asks for Bluetooth
again after every `pnpm desktop:build`.

## Building without signing

`pnpm desktop:build` with nothing set in the environment gives a working app with an **ad-hoc**
signature. It runs on the Mac that built it. It uses the hardened runtime like a release, with one
extra entitlement (`entitlements.mac.adhoc.plist`) that an ad-hoc signature needs to load its own
frameworks.

Sent to someone else, macOS refuses it ("Apple could not verify…"); they would have to allow it
under **System Settings > Privacy & Security > Open Anyway**. It never updates itself. It is for
testing, not for friends.

## Signing and notarisation

Nothing about signing is in the repository. It is switched on by environment variables when
`pnpm desktop:build` runs (or by the secrets of the same purpose in the workflow).

**macOS** needs an Apple Developer Program membership (99 USD a year) and from it:

| Variable | What it is |
|---|---|
| `CSC_LINK` | A **Developer ID Application** certificate with its private key, exported as `.p12`: the file's path, or its contents in base64. |
| `CSC_KEY_PASSWORD` | The password of that `.p12`. |
| `CSC_NAME` | Instead of the two above, on a Mac that has the certificate in its keychain: its name, for example `Loran Maes (TEAMID1234)`. |
| `APPLE_API_KEY` | For notarisation: the path of an App Store Connect API key file (`AuthKey_XXXX.p8`). |
| `APPLE_API_KEY_ID` | That key's ID. |
| `APPLE_API_ISSUER` | The issuer ID shown with the key in App Store Connect. |

`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` work in place of the three
`APPLE_API_*` variables. Signed but not notarised, the app opens on no Mac but the one that built
it; the build warns about it.

An "Apple Development" certificate, which is what this Mac has in its keychain today, cannot sign
an app for other people. The Developer ID Application certificate is made by the account holder
under Certificates, Identifiers & Profiles.

**Windows**: `WIN_CSC_LINK` (a code-signing certificate as `.pfx`, path or base64) and
`WIN_CSC_KEY_PASSWORD`. Certificates issued today mostly live on a hardware token or in a cloud
service and cannot be exported to a file; those need `win.signtoolOptions` or
`win.azureSignOptions` in `electron-builder.config.mjs`, which is not set up.

## Updates

Where updates come from is set in one place, `desktop/update-feed.json`:

```json
{ "owner": "the GitHub user or organisation", "repo": "the repository whose Releases hold the installers" }
```

It is empty. While it is empty, builds carry no feed and never look for updates.

The repository named there must be **public**, or at least its releases must be readable without
signing in: the apps on riders' computers have no GitHub account. If the code is to stay private,
use a second, public repository only for releases.

Updates are **on only** in a packaged build, made with a feed, that is signed (a Developer ID on
macOS, a valid signature on Windows). They are never on in development. The reason for the last
condition: **macOS will not install an update into an app that is not signed**, and an unsigned
Windows download cannot be told from a forged one. `update-gate.js` holds the rule; the log says at
each start whether updates are on and, if not, why.

When they are on: the app looks 15 seconds after start and every 4 hours, downloads a new version
in the background, and then shows a dialog, **Restart to update** or **Later**. With Later the
update is installed the next time the app quits. The app menu has **Check for Updates…**. An
update is the whole app, about 260 MB, because the world is inside it.

A rider only gets a release once it is **published**; drafts and pre-releases are ignored.

### Releasing

1. Set `version` in `desktop/package.json`, commit.
2. Tag that commit `v<version>` and push the tag.
3. The workflow builds, tests and makes a **draft** release with the installers and the
   `latest-mac.yml` and `latest.yml` files the apps read.
4. Check the draft, then publish it on GitHub. Apps in the field pick it up within 4 hours.

### The workflow

`.github/workflows/desktop-release.yml`. **Untested: it has never run.** It builds the game once,
then macOS (arm64 and x64 in one job) and Windows (x64, NSIS installer), runs the unit tests and a
quick smoke test on each, and creates the draft release only if both passed. A manual run
(**Run workflow**) does everything except the release.

It refuses to start if the tag and `desktop/package.json` disagree, or if `update-feed.json` is
empty. Secrets it reads, all optional (without them the builds are unsigned):

| Secret | Used for |
|---|---|
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` | The Developer ID certificate, as base64, and its password. |
| `APPLE_API_KEY_P8`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | Notarisation: the contents of the `.p8` file, and its two IDs. |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | The Windows certificate, as base64, and its password. |
| `RELEASES_TOKEN` | Only if `update-feed.json` names another repository than the one the workflow runs in: a token that may create releases there. |

## The smoke test

`pnpm desktop:smoke` starts the packaged app with `--smoke-test=<file>`. In that mode the app
uses a simulated trainer and no Bluetooth, keeps its data in a temporary folder, shows a small
window without taking the keyboard, runs the checks in `desktop/src/smoke.js`, writes the outcome
and quits. The script then checks what only an outsider can. It exits with 0 only if all of it
passed. About 25 seconds.

1. The bridge starts on a port the app chose.
2. The game's page loads from `rivid://app`, as a secure context, and `localStorage` works.
3. The connection is open, seen from three sides: the page's WebSocket was accepted, the bridge
   logged a page from `rivid://app` and welcomed it, and the game no longer shows "Bridge offline".
4. A video of the start screen plays, and a range request gets its piece.
5. The bridge is killed; it is restarted on the same port and the game reconnects.
6. `?world` loads the world and draws it (`window.worldReady`), on a WebGL2 canvas; a screenshot
   is kept and must not be blank.
7. `?ride` does the same for a ride, connected to the simulated trainer.
8. The updater is in the app, and off in a build that is not a signed release.
9. Nothing was refused by the Content-Security-Policy, blocked, or failed to load.
10. The app quits by itself; the bridge process is gone and its port is closed.
11. A second run: the app is killed outright, and the bridge still stops by itself.

`--quick` leaves out 6 and 7, for a build server without a graphics card. `--dev` tests the
checkout instead of the package, `--app <path>` another copy, `--out <folder>` chooses where the
result, the app's log and the screenshots go.

When the world is not drawn, the failure says what the page showed, whether frames were being
produced at all, whether the graphics process died or the WebGL context was lost, and how much
memory was free.

## Size

| | Size |
|---|---|
| `Rivid.app` | 443 MB |
| of which Electron | 243 MB |
| of which the game and its world | 188 MB |
| of which the bridge | 5 MB |
| `.dmg` | 265 MB |
| `.zip` | 260 MB |

## What is not verified

- **Signing and notarisation**: no Developer ID was available. The hardened runtime and the
  entitlements have been exercised only with an ad-hoc signature.
- **Updates end to end**: checked only that a build with a feed carries `app-update.yml` and
  `latest-mac.yml`, and that such a build, unsigned, keeps updates off. No update has ever been
  downloaded or installed.
- **Windows**: nothing has been built or run. The NSIS installer, the bridge on Windows, the
  check for a valid signature and stopping the bridge there are all untried.
- **The Intel Mac build**: not built; this Mac has no `x86_64-apple-darwin` Rust target installed.
- **The workflow**: never run.
- **The Bluetooth prompt in the packaged app**: every test ran with `--no-ble`, so that no dialog
  appeared on a computer in use. That the app's reason is the one shown has not been seen.
- **The microphone**: nothing in the game asks for it yet.

## Known gaps

- The game's banner still says "Bridge offline, retrying…" while the app is restarting the bridge.
  A wording for the app would be a change in the client.
- The "Restart to update" dialog can appear during a ride. The app cannot tell that a ride is
  under way; the client would have to say so.
- A save of a `.FIT` file or the share picture goes through Chromium's download, with a save
  dialog. It works but has not been part of the smoke test.
- The Content-Security-Policy allows no inline styles. The start screen, the world and a ride run
  clean under it; the settings screens, the summary and the share picture have not been watched for
  violations.
- The window's size and place are not remembered.
- Electron's own generic usage strings for the camera and audio capture are still in `Info.plist`.
  The app never asks for either.
