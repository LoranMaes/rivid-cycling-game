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

## Since the third round of feedback (2026-11-15)

Built by several agents in parallel and put together afterwards. The second round was reviewed
independently and its findings fixed; this round was reviewed too (see "From the review of the
third round" below), except for the plants, which came after it.

Nobody has ridden any of this on a real trainer, and nobody has listened to the sound.

- **Sound going quiet (fixed 2026-11-16):** a ride nobody pedals is paused from its first frame,
  and pausing closed a gate over every effect, the sea, wind and birds included, so without a
  trainer there was a blip and then only faint music. Paused, the bike is now silent and the island
  is not. Found with the sound's own record: while riding, `copy(JSON.stringify(rividSound()))` in
  the browser's console gives the audio's state and the loudness of output, effects and music four
  times a second for the last two minutes, and any failure inside the sound.
- **Sound:** tuned by measurement only (levels, spectra, no clipping). Whether the chain sounds
  like a chain and the music is pleasant needs ears. Wind direction is ignored.
- **Night and weather:** one flat cloud layer, which at midday reads as painted on a ceiling. Rain
  has no splashes. The lamp casts no shadows and does not light the handlebars, other riders, the
  sea or the haze. Stars are invented. A moonless, overcast, rainy night is black outside the beam.
  Fog is not drawn: haze is capped so the road stays visible. Open-Meteo's free tier is for
  non-commercial use; selling the game needs a paid plan or another source.
- **Riders and the bike (rebuilt 2026-11-16):** a real body (the MakeHuman base mesh, CC0) in
  painted kit on a modelled road bike, for other riders and for the rider's own arms and bars.
  Everyone is the same man with the same face and kit; only colours and skin tone differ. Cloth is
  paint: no folds, no flapping. Skin is one photograph and hair a painted crop, convincing from
  1.2 m and not nearer. Movement is still worked out, not captured: nobody stands on the pedals,
  drinks or looks round, and fingers never move. The bike has no cables, bolts or valves, its
  cassette is a shaded cone, its chain a patterned ribbon and its spokes flat cards. The shoes are
  trainers painted white. Other riders are not lit by the rider's lamp, so at night they are dark
  shapes with lights; they cast only a simple shadow on the road and take none from the world.
  In the first-person view a sunlit arm burns out towards white, and the wrist bends a little
  oddly because the eye is set back for a flat screen. Without `pnpm assets:riders` the old plain
  shapes are drawn instead, which is what a fresh checkout shows.
- **Riding together:** anyone with the room code can join, read chat and connect to voice; there
  are no accounts and no moderation. Text chat has no screen yet. Voice has been exercised between
  two browser tabs on one machine with a fake microphone; nobody has heard it, and it has not
  crossed a real network (which may need a TURN server). The relay runs on this computer until it
  is hosted.
- **Desktop app:** builds and passes its smoke test unsigned on Apple Silicon. Signing,
  notarisation, Windows, the Intel build, the release workflow and a real update have never been
  run. Unsigned builds do not auto-update. The app's update prompt can appear in the middle of a
  ride. The app reaches a relay on this computer only (`RELAY_ORIGINS` in `desktop/src/config.js`).
- **Plants:** 199,042 of them (dry grass, bushes, succulents, iceplant, dead wood, shrubs, a few
  trees), costing about 0.5 to 2 ms a frame (measured on a busy machine). The strip beside the road is the thickest, and grass and succulents grow there even through lava; away from it the lava and the upper climb stay bare. Judged from stills only, never in motion, so shimmer and
  the wind's sway are unseen. The leafy tree changes visibly between its near and far form at 45 to
  60 m. Far plants are flat pictures and can be made out as such from a hairpin above. The scans
  are small plants enlarged up to 3.8 times; the trees are only 2.4 to 3.7 m. Iceplant reads as
  dark patches from afar. The plants are dark on dark ground and easy to miss under cloud; whether there should be more, or lighter ones, is a matter of taste (the knobs are `per_m2`, `verge` and `pioneer` in `tools/world/flora.py` and `tone` in `floraLod.ts`).
  Plants lean with a fixed wind direction, not the day's. One or two shapes per kind. There are no
  kilometre stones, signs, walls, birds or animals yet. The plants' shader repeats the far-shadow
  sums of `shaders.ts`: change one, change the other. `world:flora` must be run again after every
  `world:build`, and nothing checks that it was.
- **Coming down the climb** the rider arrives facing against the loop, so the view swings round
  177 degrees in a second and a half as they rejoin it. Only simulated, never ridden in the page.
- **The trainer stays on the gradient** the rider stopped on while the pause menu is open.
- The .FIT file's clock is ride time: a pause shortens the recorded day rather than leaving a gap.
- Strava and Garmin Connect get the map and the numbers from the file; the title, the description
  and the picture have to be added by hand.
- The start screen's footage shows late light whatever the time of day.
- `tools/assets/fetch.py` still downloads the sky photograph, which is no longer used.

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

## From the review of the third round, 2026-11-15

Fixed: a rider naming a road that is not one could stop everyone else's ride; a failing frame ended
the ride's loop; heart rate was sent to the room; a link could choose the relay; voice named a
public STUN server by default; one rider could push megabytes of signalling at another; the weather
request had no timeout; the packaged app took its bridge, game and bridge arguments from the
environment; the relay logged display names. Still open:

- Voice works between riders on the same network only until a build names STUN and TURN servers
  (`VITE_ICE_SERVERS`). That is the price of naming no outside service by default.
- Voice keeps at most 8 connections. In a bigger room with voice on, the pairs past that never
  connect, also not when a place frees up. The panel offers Mute, not a way to switch voice off
  again, and a refused microphone cannot be tried again without leaving the ride.
- "Nearby" is the listener's doing: the microphone goes to every rider with voice on, and distance
  only sets the volume. A changed client could listen to the whole room.
- Room codes are the only lock. Short ones can be guessed, and 64 connections fill the relay; the
  test named for guessing covers only a full relay.
- The client's end-to-end test of the relay uses whatever `target/debug/relay` is there and skips
  without one, so it can pass against an old build. `cargo test -p relay` is the real check.
- Desktop: when the bridge restarts on another port, or the page crashes, the page reloads and a
  ride in progress is lost.
- Desktop: the packaged app cannot be started with simulated devices any more
  (`RIVID_BRIDGE_ARGS` counts in a checkout only), so trying it without a trainer needs a checkout.
- Not reviewed: the shaders, the cockpit and rider geometry, the clouds, the sound's inner parts,
  the style sheet, and most test bodies.

## Not yet verified on hardware

All of `crates/trainer-core/src/ble.rs`. `docs/checkpoint-1.md` is the test for it.
