# Known issues

Things found and deliberately left for later. Remove a line when it is fixed.

## The look

Done in the polish pass of 2026-11-15: rock and scree are laid from three sides on slopes, the ground is
darker, 7,000 loose rocks and boulders cast shadows near the road, and painted blocks edge the road above
drops.

Still open:

- Rocks only exist within about 115 m of the road. Beyond that the ground is texture on smooth shapes.
- The sky is clear with little cloud.
- Looking towards the sun, the far ground is pale with haze.
- Frame time on the M3 Pro after the polish pass, GPU made to finish each frame: 15 ms at the ride's
  resolution (1890x1228, 1.25x CSS pixels), about 66 frames a second. That is above 60 with little to
  spare; the ground shader is the cost.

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
