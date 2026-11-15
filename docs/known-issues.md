# Known issues

Things found and deliberately left for later. Remove a line when it is fixed.

## The look (for the review of the first stretch)

- Banks beside the road are soft where the texture laid from above meets the one laid from the side.
- The ground reads as brown desert more than dark lava; lava flows are faint.
- No boulders, rocks or other small geometry: the ground is texture on smooth shapes.
- The sky is clear with little cloud. The sun's shadows near the camera are sharp but few things cast them.
- No road furniture (guard rails, walls, markers).
- Frame time on the M3 Pro, measured with the GPU made to finish each frame: 16 ms at 2268x1473 and
  25.6 ms at 3024x1964. The ride renders at 1.25x CSS pixels to stay above 60 frames per second.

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
