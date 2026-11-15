# Free Ride MVP: design

Date: 2026-11-15
Status: draft, awaiting Loran's approval
Scope: step 1 of 3. Step 2 (workouts and block builder) and step 3 (Garmin import) get their own designs.

Items marked **(call)** were decided by the designer, not by Loran, and are open to correction.

References:
- Loran's original phase 1 prompt (Dutch): `docs/original-prompt-fase1.md`. Section 7 of this design restates its bridge scope; where they differ, this design wins.
- Saltline, the visual inspiration: https://claude.ai/artifact/R3r4Wuy8wJrJar8SaA7oPo

## 1. Intent

Loran is a fullstack developer and triathlete building an indoor cycling game that should end up clearly better than Zwift and its competitors, and eventually be sold or run on subscriptions. The original plan started with a BLE bridge and a test page. That cannot be reviewed as a game, so the first deliverable is now a ride: Loran gets on the bike, rides a world in first person, and judges it.

Loran's test for "this is going the right way", in order:

1. The world looks photorealistic and well built.
2. In a free ride, the road going up makes the trainer harder, and he has to shift his real gears to keep riding.

Step 1 exists to pass those two tests. Everything else in this step supports them.

The inspiration for the visual bar is "Saltline", a three.js game that looks real using only procedural shaders. It gets away with that because it shows a wet container port: hard man-made surfaces under overcast light, no terrain, no vegetation. A cycling world is the harder case, which is why this design uses real elevation data and scanned materials.

## 2. Goals

- One command starts everything and opens the game in Chrome on Loran's MacBook Pro (M3 Pro, 18 GB).
- Ride a volcanic island in first person along a fixed road, on one of two routes chosen in the menu before the ride:
  - **Coastal Loop**: about 10 km, flat (grades mostly within ±2%), repeats until the rider stops.
  - **Volcano Climb**: leaves the loop at a junction, climbs about 10 km at 6 to 7% average and never above 10%, reaches a summit above the treeline, then descends the same road back to the junction.
- The Tacx Flux S connects over Bluetooth. Power from the trainer drives speed on screen. The road gradient is sent to the trainer so resistance follows the terrain.
- A simulator mode gives a fake trainer, so the game is fully rideable with no hardware.
- A heads-up display shows power, cadence, heart rate, speed, gradient, distance, elapsed time, elevation gained, and a small elevation profile of the route with the rider's position.
- A local rider profile stores what the physics needs.
- Each ride is recorded and can be saved as a .FIT file.

## 3. Non-goals for step 1

- Workouts, the block builder and ERG-mode rides in the game (step 2). The bridge and protocol do support ERG already, see section 7.
- Garmin Connect import (step 3).
- Third-person camera, a visible rider or avatar, other riders, multiplayer, races.
- Steering, braking input, or choosing a direction at the junction while riding.
- Weather and time-of-day changes. There is one fixed lighting setup.
- Accounts, login against a server, cloud sync.
- A packaged installable app, phone builds, and the Unreal Engine client.

## 4. Anti-goals

These would make step 1 a failure even if it runs:

- A world that reads as a video game or as stylised, the way Zwift does.
- Anything in frame that looks fake. If an element cannot be made convincing, leave it out. An emptier world that looks real beats a fuller one that does not.
- Resistance that lags behind the road, jumps, or disagrees with what the screen shows.
- Choices that only work on desktop and would have to be undone for phones.
- Any asset, dataset or dependency whose licence blocks selling the game.

## 5. Constraints

- **Target machine:** MacBook Pro M3 Pro, 18 GB, built-in display (120 Hz), full screen, current Chrome.
- **Frame rate, decided by Loran:** the look comes first. Target 60 frames per second. When look and frame rate conflict, the frame rate may drop to a steady 45 before the image is softened. Dynamic resolution scaling is allowed below that. The frame rate is not capped: where there is headroom the game runs at the display's refresh rate, 120 Hz and above, so high-refresh monitors benefit. The ride physics runs on its own fixed timestep and must behave the same at any frame rate.
- **Later platforms:** iOS, Android, macOS, Windows. Nothing in step 1 has to run there, but the structure must not prevent it (section 6). Step 1 is built and tested on macOS only **(call)**. The Rust code avoids macOS-only dependencies so a Windows build stays possible, and the Windows Bluetooth note in section 12 is written from documentation, untested.
- **Trainer:** Tacx Flux S. Bluetooth FTMS. The bike has real gears, so there is no virtual shifting. It simulates gradients up to roughly 10% and cannot drive the wheel, so descents are low resistance only. The builder should confirm the exact limits from the trainer's reported feature flags and ranges.
- **Other sensors:** a Garmin HRM-Pro heart-rate strap and a Favero Assioma Duo power meter, both over Bluetooth. Power and cadence can therefore come from the pedals while the trainer handles resistance, which is the source-priority case of the original prompt. The Speed and Cadence service stays in scope but can only be checked with spec fixtures.
- **Hardware access:** the trainer is not set up near the MacBook during development. Loran will set it up and ride when asked, so real-hardware testing happens at the checkpoints in section 13, and everything in between is built against the simulator.
- **Licences:** only assets, data and libraries that allow commercial use. Keep a manifest listing each asset or dataset, its source URL, its licence, and any required attribution.
- **Language:** code, comments and docs in English.
- **Repo:** the folder is empty and not yet a git repository. Commit after each working step.
- **Toolchain on the machine:** Node 26, pnpm, Python 3 with uv. Rust is not installed yet.

## 6. Architecture

```
[Flux S, HR strap] --BLE--> [trainer-core (Rust library)]
                                     |
                            [bridge (Rust program)] <--WebSocket JSON--> [client (TypeScript, three.js)]
```

Loran's original architecture is kept: all hardware talk lives outside the game, and the game is a client of a versioned WebSocket protocol. One change **(call)**: the trainer logic is a library, and the bridge is a thin program around it. A separate bridge process cannot run on iOS or Android, but a phone app can embed the same library later and speak the same messages in-process.

Proposed layout **(call)**, replacing the `/bridge` and `/test-ui` folders of the original prompt:

| Path | What it is |
|---|---|
| `protocol/` | JSON Schemas for every message. Single source of truth, versioned from the first commit. |
| `crates/trainer-core/` | Rust library: Bluetooth scanning and connections, GATT parsers, FTMS control, source priority, reconnect, simulator. Knows nothing about WebSockets. |
| `crates/bridge/` | Rust program: WebSocket server on localhost, config file, wires messages to `trainer-core`. |
| `client/` | The game: Vite, TypeScript, three.js. |
| `tools/` | Offline scripts that turn elevation data and the road layout into the files the game loads. |
| `docs/` | Architecture, protocol description, Bluetooth permission notes, asset licence manifest. |

The standalone test page from the original prompt is folded into the client **(call)** as a Devices screen plus a developer overlay, described in section 9. One app is easier to keep working than two.

The client talks to the trainer through one interface with a WebSocket implementation behind it. Nothing else in the client knows the transport, so a phone build can swap in an in-process implementation.

## 7. Bridge and protocol

This is the phase 1 scope of Loran's original prompt, kept in full so that step 2 needs no rework here.

**Bluetooth services**

- Fitness Machine (FTMS, 0x1826): Indoor Bike Data (0x2AD2), Feature (0x2ACC), Control Point (0x2AD9), Status (0x2ADA). Control Point operations: Request Control, Reset, Set Target Power (ERG), Set Indoor Bike Simulation Parameters (grade, wind, Crr, CdA). Read the feature flags first and only use what the trainer supports.
- Cycling Power (0x1818), measurement 0x2A63, for a separate power meter.
- Heart Rate (0x180D), 0x2A37.
- Cycling Speed and Cadence (0x1816), 0x2A5B.

**Behaviour**

- Scan, connect, and remember chosen devices in a local config file.
- Reconnect automatically after a drop. The client must keep running and show the state.
- Source priority is configurable, for example power from a power meter while control goes to the trainer.
- Simulator mode: a fake trainer and heart-rate source that produce plausible data and react to commands. Raising the grade at constant power should lower cadence or speed the way a real trainer would feel. The simulator also accepts a target power from the developer overlay so the game can be driven without pedalling.
- The server listens on localhost only.

**Messages (version 1)**

- Telemetry, bridge to client, 4 to 10 Hz: power, cadence, heart rate, speed, timestamp, per-device status.
- Commands, client to bridge: `setErgTarget(watts)`, `setSimulation(gradePct, windMps, crr, cda)`, `scanDevices`, `connectDevice(id)`, `disconnectDevice(id)`.
- Events: device connected, device lost, control granted, errors.
- Every message carries the protocol version. A handshake on connect lets either side reject a version it does not understand. Commands get an acknowledgement or an error.

**Tests**

- Unit tests for every byte parser using real byte fixtures from the Bluetooth specifications.
- Tests that drive the simulator through the protocol end to end.

## 8. The ride

**Physics.** The client owns the ride simulation. On a fixed timestep it takes power from telemetry and the gradient at the rider's position, and solves the standard cycling power balance (gravity, rolling resistance, air drag, drivetrain loss, inertia) for speed, then advances the rider along the road. The trainer's own reported speed is ignored, because wheel speed depends on the gear. Defaults for drag area, rolling resistance and drivetrain loss are constants the builder picks from common road-bike values; mass comes from the profile.

**Gradient to the trainer.** The gradient is sampled a few metres around the rider and smoothed, then sent with `setSimulation` when it changes meaningfully, at most a few times per second. The value sent is clamped to what the trainer supports. A "trainer difficulty" setting scales it; the default is 100% **(call)**, because Loran wants the climb to force real shifting.

**Descents.** The trainer cannot drive the wheel. On screen the bike still rolls and accelerates downhill under the physics, even at zero power.

**Corners (call).** There is no brake input, and a first-person camera taking a hairpin at 80 km/h looks wrong and can cause motion sickness. Speed is therefore limited by corner tightness, as if the rider braked sensibly into each bend.

**Camera, agreed with Loran.** Rider eye height, looking along the road, with a slight lean into corners. Nothing of the bike or rider is in frame. A cockpit is only wanted once it can be a convincing one, and it arrives with the third-person work later.

**Ride flow.** Menu: choose a route and start. Pause and resume. Ending a ride shows a short summary (time, distance, elevation, average and maximum power, average heart rate) with a button to save the .FIT file. If the trainer drops mid-ride the ride pauses and resumes on reconnect.

## 9. Screens

- **Home**: route choice with distance, elevation gain and profile for each route, a Start button, and links to Devices and Profile.
- **Devices**: scan, list, connect and disconnect, show which device supplies power, cadence, heart rate and control, and a switch for simulator mode. This replaces the device list of the original test page.
- **Profile**: name, rider weight, bike weight, FTP, optional maximum heart rate, units (metric by default). Stored locally on the machine behind a small storage interface, so it can move to real accounts later. Agreed with Loran: a local profile for testing now, with login arriving together with real accounts.
- **Ride**: the world plus the heads-up display from section 2.
- **Developer overlay**, toggled by a key: raw telemetry, sliders for ERG target and for gradient override, simulator power, frame time, and the physics inputs and outputs. This covers the ERG slider, grade slider and physics check of the original test page.

The look of the menus and heads-up display is left to the builder, with one rule: the display stays small and quiet so the world remains the picture.

## 10. The world

### Approaches considered

| Approach | Upside | Downside |
|---|---|---|
| 1. Fully procedural, like Saltline | No downloads, endlessly tweakable | Rock and lava up close tend to look generated; landforms look invented |
| 2. Real elevation data plus scanned materials | Real landforms look real | Less of an own world; detail limited by data resolution |
| 3. Hybrid | Real large-scale shapes, own island, convincing close-up detail | Most work |

**Chosen: 3, hybrid. Loran picked it**, because passing the photorealism test matters more than build effort, and because an own fictional island suits a product that will be sold.

How to run the app was also considered **(call)**: a browser client plus the Rust bridge now, because it is the fastest route to something rideable and keeps Loran's architecture. Wrapping it as an installable desktop and phone app is a later packaging step. Talking to the trainer straight from the browser with Web Bluetooth was rejected: it drops the bridge Loran specified and does not work on iOS. Starting in Unreal Engine was rejected for now: the work happens mostly in its editor, where the builder cannot see or tune the result.

### What the island is

A fictional volcanic island, roughly 10 to 15 km across, in the spirit of Lanzarote or the upper slopes of Tenerife. A coastal plain of lava fields with the sea on one side carries the loop. A central volcano carries the climb, with switchbacks, bare lava and rock, and long views to the sea from the upper slopes.

```
            ▲ summit, crater rim
           /│   climb: switchbacks, bare rock, long views
          / │
   ______/  │
  ( coastal loop )── junction ── climb
   lava fields, sea alongside
```

### How it is built

- **Large shapes** come from open elevation data of a real volcanic island, licensed for commercial use, then cropped, scaled and reshaped into a fictional island that fits the two routes. It is not a replica of a real place.
- **The road** is laid out by the builder as a path over that terrain to meet the route numbers in section 2. The ground is cut and filled to the road so it sits in the landscape with believable banks. Two-lane asphalt with worn markings, plus only road furniture that holds up visually, such as guard rails on exposed bends, low stone walls, distance markers.
- **Surfaces** use scanned CC0 material sets (rock, basalt, volcanic gravel, asphalt), blended by slope, height and noise, with measures against visible tiling and extra procedural detail near the camera.
- **Vegetation**: none on the climb. On the coast, sparse dry scrub only if it survives the "nothing fake in frame" rule; otherwise bare.
- **Sea**: seen mostly at a distance. Reflection, sun glint and shoreline foam are enough.
- **Light**: one fixed setup, clear late afternoon, low sun. A real HDR sky provides sky and ambient light, with a matching sun for shadows. Distance haze is required; it is what makes the island read as large.
- **Finish**: film-style tone mapping, anti-aliasing, ambient occlusion, restrained bloom.
- **Performance**: terrain detail scales with distance so the whole island is visible from the summit while holding 60 frames per second on the target machine. Quality settings are structured as tiers so lower tiers for phones can be added later; only the top tier is tuned now.

### Look review gate

The look is the biggest risk, so it is tested first. Before the full island is built, the builder makes a short stretch of road, about 1 km, rideable with the simulator. **Loran reviews it and says go or no-go on the visual bar.** The full island is built only after a go.

What the stretch must contain **(call)**:

- It sits high on the climb, on the real reshaped terrain, so the frame includes both the close-up road and rock and the long view down to the coast and sea with distance haze. The long view is the riskiest part, so the terrain pipeline and distance detail come before the gate. Away from the stretch, the island only needs to be good enough to look right from afar.
- Final quality for materials, light and finish along the stretch.
- It runs full screen on the MacBook within the frame-rate rule of section 5.

How it is judged **(call)**: Loran rides it live in simulator mode. The builder also collects a small set of reference photographs of real roads on volcanic terrain and puts captures from the game next to them. The builder keeps a script that captures screenshots from fixed viewpoints, for this comparison and to catch regressions later.

If the answer is no-go **(call)**: Loran names what looks wrong, and the builder iterates on the stretch. If two rounds of that do not get to a go, work stops and the approach goes back to Loran, including the options of bought assets or a different engine.

## 11. Ride recording

The client records one sample per second: time, power, cadence, heart rate, speed, distance, altitude. At the end of a ride it produces a .FIT file marked as a virtual cycling activity, downloaded through the browser, for manual upload to Garmin Connect or Strava. No GPS positions are written in step 1 **(call)**, since the island is fictional; a map position can be added later. The builder must check that the FIT library's licence allows commercial use.

## 12. Start-up and documentation

- A README with one command that starts the bridge and the client, and a variant for simulator mode.
- A note on Bluetooth permissions for macOS (the app that launches the bridge needs Bluetooth permission) and for Windows.
- The protocol described in `docs/`, generated from or checked against the schemas.
- The asset licence manifest.

## 13. Done when

- With the Flux S connected, Loran rides the Coastal Loop and the Volcano Climb and descent from start to finish.
- On the climb, resistance follows the gradient closely enough that he has to shift.
- Speed on screen is believable for his power and weight.
- The same rides work in simulator mode with no hardware.
- The ride saves a .FIT file that Garmin Connect or Strava accepts.
- The HRM-Pro connects and heart rate shows in the ride and in the .FIT file.
- Parser, protocol and physics tests pass.
- The game meets the frame-rate rule of section 5 on the M3 Pro.
- Loran judges the world photorealistic. This is his call, and the look review gate is the first check on it.

**Checkpoints where Loran sets up the trainer and rides (call):**

1. **First contact**, as soon as the bridge works against the simulator: scan, connect the Flux S and the HRM-Pro, see live power, cadence and heart rate, and move the gradient slider in the developer overlay to feel resistance change. This is deliberately early, so that trainer problems surface before the game depends on them.
2. **Climb feel**, once the look review stretch is rideable: ride it on the trainer and check that resistance follows the road and forces shifting.
3. **Full rides**, at the end: both routes start to finish, a drop and reconnect mid-ride, and a .FIT upload.

## 14. Left to the builder

- three.js rendering backend (WebGPU with a WebGL fallback is the starting assumption) and the exact finish effects.
- Terrain level-of-detail scheme, texture resolutions, asset loading and caching.
- Which elevation dataset and which CC0 material sets, within the licence rule.
- Language of the offline tools, and whether large assets are committed or fetched by a script with pinned sources.
- User interface approach for menus and the heads-up display.
- Config file format and location for the bridge.
- Order of work, apart from the look review gate coming before the full island.

## 15. Later steps, for context only

- **Step 2: workouts.** Block builder, workout player, ERG targets through the existing `setErgTarget`.
- **Step 3: Garmin import**, with workout-file import as a fallback. Note for the commercial goal: the unofficial Garmin libraries named in the original prompt log in with a user's own credentials against private endpoints. That is workable for personal use but not for a product sold to others, which needs Garmin's official developer programme.
- **After that:** third person and a visible rider, multiplayer, races, accounts, packaged desktop and phone apps, and the decision on whether an Unreal Engine client is still wanted given the phone target.
