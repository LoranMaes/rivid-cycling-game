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
  from a texture. Frame time on the M3 Pro, GPU made to finish each frame: about 11 ms at 2268x1473
  (1.5x CSS pixels, what the ride now uses), down from 18.5 ms. That is roughly 88 frames a second.

Still open, from Saltline's list:

- Sun glare and lens flare when the sun is in frame, and lens dirt.
- Haze lit by the sun with shafts of shadow through it (ray-marched; about 1 to 1.5 ms).
- Ambient occlusion computed on screen, for the creases between rocks and ground.
- Motion blur at speed, and a dynamic-resolution safety net for slower machines.

Still open, ours:

- Rocks only exist within about 115 m of the road. Beyond that the ground is texture on smooth shapes.
- The sky is clear with little cloud.
- Looking towards the sun, the far ground is pale with haze.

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
- World tool: the triangle winding test is inverted, so terrain triangles face down. Hidden because the
  terrain is drawn double-sided.
- Hub: an FTMS device without a Control Point cannot connect at all.

## Not yet verified on hardware

All of `crates/trainer-core/src/ble.rs`. `docs/checkpoint-1.md` is the test for it.
