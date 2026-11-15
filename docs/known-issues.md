# Known issues

Things found and deliberately left for later. Remove a line when it is fixed.

## The look

Done so far:

- Polish pass: rock and scree laid from three sides on slopes, darker ground, 7,000 loose rocks and
  boulders casting shadows near the road, painted blocks edging the road above drops.
- Realism pass, after studying how Saltline (the reference Loran pointed to) gets its look. Its
  realism comes mostly from lighting, atmosphere and the finished image, not from its surfaces. Taken
  over: a wide threshold-free bloom, the eye adapting to brightness, ACES blended with AgX, a gentle
  contrast and colour grade, vignette, film grain and dither, shadows that are sharp where they touch
  and soft far away, roughness added where fine bumps blur away (no sparkle in low sun), and a
  smooth reading of the baked light map up close.
- Optimisation: the ground shader reads only the materials present at each point and takes its noise
  from a texture.
- Glare around the sun when it is in or near the frame.
- The whole island: 3.1 million triangles of ground, drawn as tiles so only those in view cost
  anything; 140,000 rocks, of which only those within a few hundred metres are on the graphics card.
  Frame time on the M3 Pro, GPU made to finish each frame, at 2268x1473 (1.5x CSS pixels, what the
  ride uses): 9.6 to 12.3 ms at the places measured on both routes. That is 80 to 100 frames a second.
- A resolution safety net: below 45 frames a second the ride lowers its resolution in steps.

Still open, from Saltline's list:

- Lens dirt.
- Haze lit by the sun with shafts of shadow through it (ray-marched; about 1 to 1.5 ms).
- Ambient occlusion computed on screen, for the creases between rocks and ground.
- Motion blur at speed.

Still open, ours:

- Rocks only exist within about 115 m of the road. Beyond that the ground is texture on smooth shapes.
- The sky is clear with little cloud.
- Looking towards the sun, the far ground is pale with haze.

## The island and its roads

- The climb is 8.5 km and tops out at 607 m, where the design asks for about 10 km. The southern
  crater rim, the nearest high ground to the loop, is 614 m; the higher eastern rim is too far.
- Three tenths of the climb is steeper than 8% (never above 9.5%), because the road follows the
  ground closely. A smoother profile would mean deeper cuttings.
- The road simply stops at the crater rim: no turning place, no viewpoint.
- The junction is two strips of asphalt laid over each other. The loop's edge line runs across the
  mouth of the climb, and the climb's own lines start on top of the loop.
- Each ride starts at its route's own start. You cannot ride from the loop onto the climb.
- Cuttings up to 8 m deep near the top have plain, even faces.
- The world is about 110 MB of files, loaded in one go when a ride starts.

## Code, from the whole-branch review of 2026-11-15

- Hub: a device entry's generation restarts at 0 when the entry is re-created, so switching simulator
  mode off and on quickly can report a device as lost once.
- Bluetooth: scans re-report every device the library remembers, so devices that went away stay listed.
- Bluetooth: a lost link is noticed only through the adapter's event stream. Add a periodic check.
- Client: commands time out after 5 s, but a Bluetooth connect can take about 30 s, which can show a
  false "did not answer".
- Ride: if WebGL2 cannot start, the screen stays on "Loading…". A missing sky file shows a parser
  error instead of the hint to build the assets.
- Ride: without a bridge the world is reachable only through `?ride`, and Esc then leaves a blank page.
- Ride: the camera pitches into the road over the last 2 m before turning round at either end.
- Hub: an FTMS device without a Control Point cannot connect at all.

## Not yet verified on hardware

All of `crates/trainer-core/src/ble.rs`. `docs/checkpoint-1.md` is the test for it.
