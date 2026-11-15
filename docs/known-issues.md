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
- Looking towards the sun, the far ground is pale with haze.

## Since the second round of feedback (2026-11-15), not yet reviewed by a second pair of eyes

The junction choice, auto-pause, the moving sun, the settings area, the start screen, the share
picture and GPS in the .FIT file were built and tested but have not had an independent review.

- The sky is worked out with light followed only once through the air, then fitted to one
  photographed late-afternoon sky. It has no clouds, no stars and no night; midday is plain.
- The land's own shadows now come from horizon maps at 7 m a pixel (they were 3.6 m and for one
  sun only). Far shadow edges are softer than before.
- Strava and Garmin Connect get the map and the numbers from the file. The title, the description
  and the picture have to be added by hand: posting them needs Strava's API, an account system and
  a server to hold its key, and Strava's public API does not accept photos at all.
- The .FIT file's clock is ride time: a pause shortens the recorded day rather than leaving a gap.
- The start screen's footage shows late light whatever the time of day chosen.
- The junction prompt answers to the arrow keys and the mouse only; on a trainer a rider may not
  reach either. A handlebar button or a phone remote is the real answer.
- `tools/assets/fetch.py` still downloads the sky photograph, which is no longer used.
- The name Rivid has only had a quick web search for clashes among cycling apps.

## The island and its roads

- The climb is 8.5 km and tops out at 607 m, where the design asks for about 10 km. The southern
  crater rim, the nearest high ground to the loop, is 614 m; the higher eastern rim is too far.
- Three tenths of the climb is steeper than 8% (never above 9.5%), because the road follows the
  ground closely. A smoother profile would mean deeper cuttings.
- The road simply stops at the crater rim: no turning place, no viewpoint.
- The junction is two strips of asphalt laid over each other. The loop's edge line runs across the
  mouth of the climb, and the climb's own lines start on top of the loop.
- A ride can turn from the loop onto the climb at the junction, but the climb cannot be left half-way, and coming down you are put back on the loop facing the way the loop runs.
- Cuttings up to 8 m deep near the top have plain, even faces.
- The world is about 110 MB of files, loaded in one go when a ride starts.
- At the junction a few points of ground stand up to 8 cm through the loop's asphalt.
- Where the loop closes, its centre dash is 4.9 m long instead of 3 m and the asphalt texture is cut on a line.
- Boulders appear all at once 480 m away, a 64 m square of ground at a time.

## From the review of the island, 2026-11-15

- Sun glare: when the sun is hidden behind a bank but just outside the frame, the glare still shows,
  and pops as the sun crosses the edge. Only the cutting at the crater rim hides the sun.
- The resolution safety net measures the time between frames. A display or browser held to 30 frames
  a second (an energy saver, say) looks like a slow machine, and the resolution drops to its floor.
- The route choice on the start screen is two buttons; the arrow keys do not move between them.
- Cutting the ground into tiles holds the page for about half a second at the start of a ride,
  behind the loading screen.
- No tests cover the ride view itself, which rocks are shown near the rider, the refusal of an
  out-of-date world, or the world tool's height profiles.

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
