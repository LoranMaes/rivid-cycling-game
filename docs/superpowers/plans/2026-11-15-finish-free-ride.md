# Finish the Free Ride Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Complete step 1 of the design: the whole island with both routes, the rider's profile, a summary at the end of a ride, and .FIT export.

**Spec:** `docs/superpowers/specs/2026-11-15-free-ride-mvp-design.md`, sections 2, 8, 9, 10, 11.

**This is plan 3 of 3.** Plans 1 (trainer bridge) and 2 (look review stretch) are done. Loran approved carrying on while his feedback on the look and his first ride on real hardware are still to come.

## Done on 2026-11-15

- [x] **Rider profile.** `client/src/profile/profile.ts` (validated, kept in local storage behind `ProfileStore`), `ProfileScreen.tsx`, a profile button on the start screen. The ride uses the profile's weights; the display's W/kg uses the rider's.
- [x] **Ride recording.** `client/src/ride/recorder.ts`: one sample a second and the ride's totals.
- [x] **End-of-ride summary.** `RideSummaryScreen.tsx`. Leaving a ride of more than 5 s shows it; shorter rides go straight home.
- [x] **.FIT export.** `client/src/ride/fit.ts`, our own encoder (file id, timer events, records, lap, session marked as a virtual ride, activity). Tests read every file back with Garmin's decoder and check its checksums and values. No GPS positions, as the design says.

## Still to do

### Task A: The world tool for long routes

The tool builds a 0.75 m grid of ground over the bounding box of the road. That works for 1 km and cannot work for 20 km. Change it to work along the road:

- [ ] Evaluate small-scale relief at points (a noise function of position) instead of on a grid, so mesh vertices, rocks and blocks can be placed anywhere without a patch.
- [ ] Cut and fill at points: for a vertex near the road, clamp its height between the cut and fill slopes from the nearest road sample.
- [ ] Keep the island-wide 3 m grid for the baked maps, carved along every route.
- [ ] Rocks and blocks along all routes, in chunks so the client can draw only those near the rider.

### Task B: Lay out the two routes

- [ ] **Coastal Loop:** about 10 km, gradients mostly within 2%, closed. Follow a low contour around part of the island and close it with a return leg.
- [ ] **Volcano Climb:** leaves the loop at a junction, about 10 km at 6 to 7% and never above 10%, to a summit above 700 m, by traverses and hairpins. The current stretch becomes part of it.
- [ ] The tool prints each route's length, climb and gradient range and fails if a limit is broken.
- [ ] `world.json` lists the routes; each has its own centreline file.

### Task C: Routes in the client

- [ ] `Route` for a closed loop (distance wraps) and for an out-and-back climb (the rider turns at the summit).
- [ ] Start screen: choose the route, each with its length, climb and profile.
- [ ] Road meshes for every route; the junction drawn cleanly.
- [ ] Draw only the rocks, blocks and near shadows around the rider.
- [ ] Screenshots from fixed points on both routes; check the frame rate along both.

### Task D: Finish

- [ ] A resolution safety net: lower the render scale when frames run long, raise it again when there is room.
- [ ] Review the branch, fix what it finds, update the docs.
- [ ] Checkpoint 3 with Loran: both routes start to finish on the trainer, a drop and reconnect mid-ride, a .FIT upload.

## Review Focus

1. A ride started before the world finished loading and left at once must not write a summary.
2. A .FIT file for a ride with no sensors at all must still be accepted by Garmin's decoder.
3. Storage that is blocked or full must not break the profile screen or the ride.
4. On the loop, distance past the end must wrap without a jump in the camera or the gradient sent to the trainer.
5. At the junction, the rider must stay on the chosen route.
