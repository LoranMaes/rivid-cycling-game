# Bluetooth permissions

The bridge talks to the trainer, power meter and heart-rate strap over Bluetooth Low Energy.

## macOS

macOS asks for permission the first time a program uses Bluetooth. The permission belongs to the
app that started the bridge: Terminal, iTerm, your editor, or whichever app runs `pnpm dev`.

1. Run `pnpm scan`. It prints "Opening Bluetooth" and waits.
2. When macOS shows "… would like to use Bluetooth", choose **Allow**.
3. The scan then lists the fitness devices in range and exits.

If you chose "Don't Allow", or no dialog appears and the scan reports that Bluetooth is not ready:

1. Open **System Settings > Privacy & Security > Bluetooth**.
2. Switch on the app that starts the bridge. Add it with the **+** button if it is not listed.
3. Quit and reopen that app, then run `pnpm scan` again.

The bridge never waits for the dialog. It starts at once, and Bluetooth requests fail with
"Bluetooth is not ready" until access is granted. Devices it remembers are retried by themselves.

## Devices that do not show up

A Bluetooth sensor usually accepts one connection at a time. If the trainer, the pedals or the strap
is missing from the scan:

- Close Garmin Connect, Tacx Training, Zwift and any other training app on this Mac, your phone and
  your bike computer. A paired head unit often grabs the sensors first.
- Wake the device: pedal a few turns, spin the cranks, wet the strap's contacts and put it on.
- Check that Bluetooth is switched on in the menu bar.

The Garmin HRM-Pro allows two Bluetooth connections at once, so it can stay paired to a watch.

## Windows

Untested. Desktop programs need no per-app Bluetooth permission on Windows 10 and 11. Bluetooth
must be switched on under **Settings > Bluetooth & devices**, and the adapter must support
Bluetooth Low Energy.
