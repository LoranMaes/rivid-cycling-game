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

- [x] **Task A, the world tool for long routes.** `tools/world/build.py` works along the roads: relief from a noise function of position, cut and fill at points against the nearest road sample, the 3 m island grid carved along every route for the baked maps, a mesh in distance bands (1 m at the road to 96 m far away), rocks and blocks along all routes.
- [x] **Task B, the two routes.** Coastal loop 9.34 km (23 to 40 m, within 3.5%); Volcano climb 8.46 km from a junction on the loop to the crater rim (39 to 607 m, 6.7% on average, 9.5% at most, six hairpins). The tool prints each route's figures and fails outside its limits. `world.json` version 2 lists the routes.
- [x] **Task C, routes in the client.** `createRoute(..., closed)`; the ride goes round a loop and turns at the ends of the climb; route choice on the start screen; a road mesh per route; terrain in tiles (`world/tiles.ts`) and rocks in cells near the rider (`world/chunks.ts`, `world/props.ts`); viewpoints and the flow recaptured on both routes.
- [x] **Task D, finish.** Resolution safety net (`ride/resolution.ts`). Branch review: see the hand-over.

Rulings made on the way:

- The climb ends at 607 m after 8.46 km, not above 700 m after about 10 km: the southern rim is 614 m high and the higher eastern rim is too far from the loop. Costs a shorter climb than designed.
- The loop's limit is 3.5%, with nine tenths of it within 2%: the coast is not level enough for 2% throughout without long embankments.
- Roads are surveyed on ground smoothed over 55 m, not 80 m: at 80 m the road cut 13 m deep through the rim.
- The junction is two overlapping strips, the climb's given a depth offset so they do not flicker. Not "drawn cleanly"; listed in `docs/known-issues.md`.
- A route's "climbing" on the start screen is every rise added up, not highest minus lowest, so the loop shows what a lap costs.

## Still to do

- [ ] Checkpoint 3 with Loran: both routes start to finish on the trainer, a drop and reconnect mid-ride, a .FIT upload.

## Review Focus

1. A ride started before the world finished loading and left at once must not write a summary.
2. A .FIT file for a ride with no sensors at all must still be accepted by Garmin's decoder.
3. Storage that is blocked or full must not break the profile screen or the ride.
4. On the loop, distance past the end must wrap without a jump in the camera or the gradient sent to the trainer.
5. At the junction, the rider must stay on the chosen route.
