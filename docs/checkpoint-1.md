# Checkpoint 1: first contact with the trainer

The first test with real hardware. Everything up to here was built against the simulator, so this
is where trainer problems are meant to surface. It takes about 15 minutes.

Write the result after each step. Anything odd is useful, including "felt fine".

## Before you start

1. Close Garmin Connect, Tacx Training and any other training app on this Mac and on your phone, and
   switch off or move away your bike computer. They can hold the sensors.
2. Plug in the Flux S. Put on the HRM-Pro. Spin the cranks to wake the Assioma pedals.
3. Run `pnpm scan`. All three should be listed. If macOS asks for Bluetooth permission, allow it.
   See [bluetooth-permissions.md](bluetooth-permissions.md) if nothing shows up.

   Result:

## Connect

4. Run `pnpm dev`. Chrome opens on the Devices screen.
5. Press **Scan for devices**, then **Connect** on the Flux S, the Assioma and the HRM-Pro.

   Result (did all three connect, how long did it take):

6. Under **Data sources**, power and cadence should show the Assioma on Automatic, heart rate the
   HRM-Pro, and resistance control the Flux S.

   Result:

## Live data

7. Open the developer overlay with the backquote key (`` ` ``). Pedal. Power, cadence and heart rate
   should follow your effort within about a second.

   Result:

8. Note the line under **Trainer** that lists what the Flux S reports: ERG, simulation, power range.

   Result (copy the line):

9. Set the **Power** source to the Flux S and compare its reading with the pedals at a steady effort.

   Result (Assioma W / Flux S W):

   Set it back to Automatic.

## Resistance

10. Gradient slider: 0%, then 4%, 8%, 10% and 12%, about 20 seconds each at a steady cadence in the
    same gear.

    Result (does each step feel harder, how quickly does it change, where does it stop getting harder):

11. Gradient −5%. Resistance should drop to very light.

    Result:

12. ERG slider to 150 W, then 200 W. The trainer should hold each power whatever your cadence.

    Result (what the overlay shows for power, how long it takes to settle):

## Dropouts

13. Set the gradient to 6%. Pull the trainer's power plug, wait 10 seconds, plug it back in.
    The Flux S should show **Reconnecting…**, come back by itself, and feel like 6% again without
    touching the slider.

    Result (how long until it was back, did the resistance return):

14. Take off the HRM-Pro for 10 seconds. Heart rate should go to a dash, not stay at the last number,
    and return when you put it back on.

    Result:

15. Stop the bridge with Ctrl+C. The client should show "Bridge offline, retrying…". Run `pnpm dev`
    again: the page should recover and the devices reconnect by themselves.

    Result:

## Anything else

Anything that felt late, jumpy or wrong:
