# Look Review Stretch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** About 1 km of road high on the volcano, at final quality for materials, light and finish, rideable in simulator mode, for Loran's go or no-go on the visual bar.

**Architecture:** An offline Python tool turns real elevation data into a fictional island: a crack-free triangle mesh that is dense near the road and coarse far away, plus baked maps (normals, sun shadow, sky visibility, colour variation). The client renders it with three.js on WebGL2 using hand-written physically based shaders, a real HDR sky, distance haze, and a film-style finish. A fixed-timestep ride loop moves the camera along the road from trainer power.

**Tech Stack:** Python (numpy, scipy, pillow, tifffile) run through `uv`; three.js r187; GLSL; headless Chrome for screenshots.

**Spec:** `docs/superpowers/specs/2026-11-15-free-ride-mvp-design.md`, section 10 (the world and the look review gate), section 8 (the ride), section 5 (frame-rate rule).

**This is plan 2 of 3.** Plan 1 (trainer bridge) is done. Loran asked to continue straight into this plan without stopping for Checkpoint 1.

## Global Constraints

- Everything in frame must look real. If an element cannot be made convincing, leave it out.
- Only assets and data that allow commercial use, each listed in `docs/licenses.md` with source, licence and attribution.
- One fixed lighting setup: clear late afternoon, low sun.
- Nothing of the bike or rider in frame. Camera at rider eye height.
- Frame rate: the look comes first; target 60 frames per second on the M3 Pro full screen, never below a steady 45 before softening the image; no frame cap.
- Ride physics runs on a fixed timestep and behaves the same at any frame rate.
- Generated world data and downloaded assets are not committed; scripts rebuild them.
- Code, comments and docs in English.

## Decisions made while planning

- **Elevation data:** Copernicus DEM GLO-30 of Fogo, Cape Verde (free for commercial use with attribution). Mirrored east-west, scaled 0.5 horizontally and 0.3 vertically: a fictional island of 13.1 by 13.8 km with an 831 m peak. It is not a replica.
- **WebGL2, not WebGPU, for this stretch.** Hand-written GLSL on WebGL2 is the path with the most predictable result, and it is what Saltline uses. WebGPU can be revisited once the look is approved.
- **Static adaptive mesh, not runtime level of detail.** The route is fixed, so the terrain is triangulated once offline: 1 m spacing at the road, growing to 60 m and more far away. No popping, no cracks, one draw call.
- **Sun shadows and sky visibility are baked.** The lighting is fixed, so terrain shadows are computed offline over the whole island.
- **Sky:** a real CC0 HDR sky from Poly Haven for both the background and the light.

## Review Focus

1. **A slow machine or a backgrounded tab.** A long frame must not make the bike jump ahead or the physics explode: the ride loop caps the time it will catch up.
2. **The end of the road.** Reaching either end of the stretch must not throw or leave the camera in the air: the stretch loops back and forth.
3. **No bridge.** The world must still load and be viewable without a bridge, with zero power.
4. **Missing world data.** If the world files are not built, the screen says how to build them instead of showing a black canvas.
5. **Telemetry gaps.** Power going to "no value" mid-ride counts as zero power, not as the last value.

---

### Task 1: World-building tool

**Files:** `tools/world/build.py`, `tools/world/README.md`; output in `client/public/world/` (ignored by git).

- [ ] Reshape the island, add small-scale relief, and put the sea floor below sea level.
- [ ] Lay out a 1 km road stretch with one hairpin on a flank facing the sea: gradient 5 to 8%, never above 10%, flatter in the hairpin.
- [ ] Carve the terrain to the road with cut slopes no steeper than 150% and fill slopes no steeper than 67%.
- [ ] Bake island maps: surface normal, sun shadow, sky visibility, colour variation.
- [ ] Triangulate: dense at the road, coarse far away, nothing deep under water.
- [ ] Write `world.json` (sizes, sun direction, file names), the mesh buffers, the maps and the road centreline.
- [ ] Verify: the script prints the road's length, gradient range and the triangle count, and writes a top-down preview image.

### Task 2: Assets

**Files:** `tools/assets/fetch.py`; output in `client/public/assets/` (ignored by git); `docs/licenses.md`.

- [ ] Download the HDR sky and the rock, gravel and asphalt texture sets from Poly Haven at fixed resolutions.
- [ ] Record each in `docs/licenses.md`.

### Task 3: Route sampling and ride loop (test-driven)

**Files:** `client/src/ride/route.ts`, `client/src/ride/rideLoop.ts`, tests beside them.

**Interfaces:**

```ts
// route.ts
export interface RoutePoint { x: number; y: number; z: number; tx: number; ty: number; tz: number; gradePct: number; curvature: number }
export interface Route { length: number; at(distanceM: number): RoutePoint }
export function createRoute(samples: Float32Array, spacingM: number): Route;   // samples: x, y, z per point

// rideLoop.ts
export interface RideState { distanceM: number; speedMps: number; gradePct: number; elapsedS: number; direction: 1 | -1 }
export function createRide(route: Route, params: RideParams): {
  state: RideState;
  /** Advances by real time `dtS`, using fixed 1/100 s steps, catching up at most 0.25 s. */
  advance(dtS: number, powerW: number | null): void;
};
export function cornerSpeedLimit(curvature: number): number;   // m/s, lateral acceleration capped at 4 m/s²
```

- [ ] Tests: position and gradient interpolate between samples; gradient matches rise over run; curvature of a circle of radius R is 1/R; `advance` gives the same distance for 60 one-sixtieth steps as for 6 tenth steps (within 1%); a 5 s frame advances no more than 0.25 s of ride; `null` power is zero power; speed never exceeds the corner limit by more than 1%; reaching the end turns the ride around.
- [ ] Implement.

### Task 4: Renderer

**Files:** `client/src/world/` (`loadWorld.ts`, `renderer.ts`, `sky.ts`, `terrain.ts`, `road.ts`, `sea.ts`, `shaders/*.glsl.ts`, `post.ts`).

- [ ] Load world data and assets with a progress screen and a clear message when files are missing.
- [ ] HDR pipeline: half-float target with multisampling, bloom, tone mapping, output.
- [ ] Sky from the HDR image; sun direction and colour taken from it; sky irradiance for ambient light.
- [ ] Terrain material: scanned rock, gravel and ash blended by slope, height and the colour map; tiling broken up at several scales; baked shadow and sky visibility; distance haze.
- [ ] Road: mesh along the centreline, asphalt with worn painted lines, gravel shoulder.
- [ ] Sea: sky reflection, sun glint, shoreline foam.
- [ ] Verify with screenshots from fixed viewpoints; iterate until it holds up beside reference photographs.

### Task 5: Ride view

**Files:** `client/src/ui/RideView.tsx`, `client/src/ui/App.tsx`, `client/scripts/screenshot.mjs`.

- [ ] A Ride button on the Devices screen opens the world. Escape returns.
- [ ] The camera follows the road at eye height with a slight lean into corners.
- [ ] A small heads-up display: speed, power, gradient, distance.
- [ ] The gradient goes to the trainer through `setSimulation`, smoothed and throttled.
- [ ] The developer overlay gains frame time.
- [ ] `pnpm shots` captures the fixed viewpoints into `docs/look/`.

### Task 6: Performance and hand-over

- [ ] Measure frame time full screen on the M3 Pro; tune resolution scale to meet the frame-rate rule.
- [ ] Whole-branch code review, one fix pass.
- [ ] Hand over to Loran for the go or no-go, with the screenshots and the commands to ride it.
