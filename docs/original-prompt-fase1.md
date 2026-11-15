# Project: eigen indoor cycling game (Zwift-alternatief) — Fase 1

## Context
Ik bouw voor persoonlijk gebruik een indoor cycling game die beter moet zijn dan Zwift. Uiteindelijk wordt het een Unreal Engine 5-client met zelf ontworpen, fotorealistische werelden. Mijn smart trainer en sensoren moeten verbinden, en ik moet de workouts kunnen rijden die in mijn Garmin Connect-kalender staan.

Ik ben fullstack developer en triatleet. Je mag technisch en to the point zijn. Schrijf code, comments en docs in het Engels, en praat met mij in het Nederlands.

**Mijn setup (vul aan):**
- Smart trainer: `<merk/model>`
- Overige sensoren: `<hartslagband, powermeter, cadanssensor>`
- OS van de machine waarop de bridge draait: `<Windows/macOS>`

## Architectuur (vast)
Game-engines zijn slecht in Bluetooth. Daarom komt alle hardware-communicatie in een aparte **bridge-service**. De game wordt later gewoon een client.

```
[Trainer/sensoren] --BLE--> [bridge (Rust)] --WebSocket JSON--> [clients: test-UI nu, UE5 later]
                                   ^
                    [workout-service (Python), fase 2]
```

Monorepo:
- `/bridge`: Rust, `btleplug` + `tokio` + `tokio-tungstenite`
- `/test-ui`: één simpele webpagina (vanilla TS of Vite) om de bridge te testen zonder game
- `/protocol`: JSON-schema's van alle berichten (single source of truth)
- `/docs`: architectuur en protocolbeschrijving

## Fase 1: wat ik nu wil

### 1. BLE-bridge
Ondersteun deze GATT-services:
- **FTMS** (0x1826): Indoor Bike Data (0x2AD2), Fitness Machine Feature (0x2ACC), Control Point (0x2AD9), Fitness Machine Status (0x2ADA)
  - Control Point: Request Control (0x00), Reset (0x01), Set Target Power (0x05, ERG), Set Indoor Bike Simulation Parameters (0x11: grade, wind, Crr, CdA)
  - Lees eerst de Feature-flags en gebruik alleen wat de trainer ondersteunt
- **Cycling Power** (0x1818): measurement 0x2A63, voor een aparte powermeter
- **Heart Rate** (0x180D): 0x2A37
- **Cycling Speed & Cadence** (0x1816): 0x2A5B

Vereisten:
- Scannen, verbinden en de gekozen devices onthouden in een lokaal configbestand
- Automatisch opnieuw verbinden bij een drop, zonder dat de client crasht
- Bronprioriteit instelbaar: bv. vermogen van de powermeter, ERG-controle via de trainer
- **Simulator-modus**: een fake trainer die realistische data genereert en op commando's reageert. Zo kan ik ontwikkelen zonder hardware
- Unit tests voor alle byte-parsers, met echte byte-fixtures uit de Bluetooth-specs

### 2. WebSocket-protocol (in `/protocol`)
- Telemetry (bridge → client, ±4–10 Hz): power, cadence, heartRate, speed, timestamp, device-status
- Commands (client → bridge): `setErgTarget(watts)`, `setSimulation(gradePct, windMps, crr, cda)`, `scanDevices`, `connectDevice(id)`, `disconnectDevice(id)`
- Events: deviceConnected, deviceLost, controlGranted, errors
- Versieer het protocol vanaf dag één

### 3. Test-UI
- Live waarden: vermogen, cadans, hartslag, snelheid
- Device-lijst met scannen en verbinden
- Slider voor de ERG-target en voor de helling (sim-mode)
- Eenvoudige snelheidsberekening op basis van vermogen, helling, massa, CdA en Crr, zodat ik de fysica kan valideren

## Werkwijze
1. Begin met een kort plan en stel me eerst je vragen: trainermodel, OS en onduidelijkheden. Schrijf pas daarna code.
2. Werk in kleine, testbare stappen en commit na elke werkende stap.
3. Zorg voor een README waarmee ik alles met één commando start, ook in simulator-modus.
4. Bluetooth-permissions op macOS en Windows: documenteer wat nodig is.

## Latere fases (nu niet bouwen, wel rekening mee houden)
- **Fase 2: workout-service (Python).** Geplande workouts ophalen uit de Garmin Connect-kalender via de onofficiële `garth`/`garminconnect`-libraries (de officiële API kan alleen schrijven). Daarna omzetten naar een intern workout-formaat (stappen met duur, target in watt of %FTP, ramps) en een workout-engine die ERG-targets naar de bridge stuurt. Na de rit een .FIT-bestand exporteren voor upload naar Garmin en Strava.
- **Fase 3:** een UE5-client die via WebSocket verbindt. Avatar-snelheid komt uit de fysica, de helling van de weg gaat terug naar de bridge (sim-mode).
- **Fase 4:** zelf ontworpen werelden met PCG en Megascans.

Ontwerp het protocol en de bridge zo dat fases 2 en 3 er zonder refactor op kunnen aansluiten.
