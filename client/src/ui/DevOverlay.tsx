import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { DEFAULT_RIDE_PARAMS, type RideParams, steadyStateSpeed, stepSpeed } from "../ride/physics";
import type { State, Telemetry, TrainerLink } from "../trainer/link";
import { latestThrottle } from "./throttle";

/** Sliders send at most this often while dragged; the final value always goes out. */
const SLIDER_INTERVAL_MS = 250;
const PHYSICS_STEP_MS = 20;

function show(value: number | null | undefined, unit: string, digits = 0): string {
  return `${value == null ? "–" : value.toFixed(digits)} ${unit}`;
}

function describeCapabilities(state: State | null): string {
  const capabilities = state?.capabilities;
  if (!capabilities) return "No trainer connected";
  const range =
    capabilities.powerMinW === null || capabilities.powerMaxW === null
      ? "power range not reported"
      : `${capabilities.powerMinW} to ${capabilities.powerMaxW} W`;
  return `ERG ${capabilities.erg ? "yes" : "no"} · Simulation ${capabilities.simulation ? "yes" : "no"} · ${range}`;
}

function describeControl(state: State | null): string {
  const control = state?.control;
  if (!control || control.deviceId === null) return "No trainer to control";
  const granted = control.granted ? "control granted" : "control not granted";
  if (control.mode === "erg") return `ERG ${control.ergWatts ?? "–"} W (${granted})`;
  if (control.mode === "simulation") return `Simulation ${control.simulation?.gradePct ?? "–"}% (${granted})`;
  return `No target set (${granted})`;
}

export function DevOverlay({ link }: { link: TrainerLink }) {
  const state = link.state.value;
  const telemetry: Telemetry | null = link.telemetry.value;

  const [ergWatts, setErgWatts] = useState(150);
  const [gradePct, setGradePct] = useState(0);
  const [simPowerW, setSimPowerW] = useState(150);
  const [riderKg, setRiderKg] = useState(75);
  const [bikeKg, setBikeKg] = useState(8);
  const [liveSpeed, setLiveSpeed] = useState(0);

  // Commands fail quietly here: the Devices screen and the control line above show the outcome.
  const send = useMemo(
    () => ({
      erg: latestThrottle((watts: number) => link.setErgTarget(watts), SLIDER_INTERVAL_MS),
      grade: latestThrottle(
        (grade: number) =>
          link.setSimulation({
            gradePct: grade,
            windMps: 0,
            crr: DEFAULT_RIDE_PARAMS.crr,
            cda: DEFAULT_RIDE_PARAMS.cda,
          }),
        SLIDER_INTERVAL_MS,
      ),
      simPower: latestThrottle((watts: number) => link.setSimulatorInput({ powerW: watts }), SLIDER_INTERVAL_MS),
    }),
    [link],
  );

  const params: RideParams = { ...DEFAULT_RIDE_PARAMS, massKg: riderKg + bikeKg };
  const powerW = telemetry?.powerW ?? 0;

  // The interval reads the latest inputs through a ref, so it is set up only once.
  const inputs = useRef({ powerW, gradePct, params });
  inputs.current = { powerW, gradePct, params };
  useEffect(() => {
    let speed = 0;
    const timer = setInterval(() => {
      const now = inputs.current;
      speed = stepSpeed(speed, now.powerW, now.gradePct, 0, now.params, PHYSICS_STEP_MS / 1000);
      setLiveSpeed(speed);
    }, PHYSICS_STEP_MS);
    return () => clearInterval(timer);
  }, []);

  const numberOf = (event: Event): number => Number((event.currentTarget as HTMLInputElement).value);

  return (
    <aside class="overlay">
      <h2>Developer overlay</h2>

      <section>
        <h3>From the devices</h3>
        <dl>
          <dt>Power</dt>
          <dd data-testid="raw-power">{show(telemetry?.powerW, "W")}</dd>
          <dt>Cadence</dt>
          <dd data-testid="raw-cadence">{show(telemetry?.cadenceRpm, "rpm")}</dd>
          <dt>Heart rate</dt>
          <dd data-testid="raw-heart-rate">{show(telemetry?.heartRateBpm, "bpm")}</dd>
          <dt>Device speed</dt>
          <dd data-testid="raw-speed">{show(telemetry?.speedKph, "km/h", 1)}</dd>
        </dl>
      </section>

      <section>
        <h3>Trainer</h3>
        <p data-testid="capabilities">{describeCapabilities(state)}</p>
        <p data-testid="control">{describeControl(state)}</p>
        <label>
          <span>ERG target: {ergWatts} W</span>
          <input
            type="range"
            aria-label="ERG target"
            min={0}
            max={600}
            step={5}
            value={ergWatts}
            onInput={(event) => {
              const watts = numberOf(event);
              setErgWatts(watts);
              send.erg(watts);
            }}
          />
        </label>
        <label>
          <span>Gradient: {gradePct.toFixed(1)}%</span>
          <input
            type="range"
            aria-label="Gradient"
            min={-10}
            max={15}
            step={0.1}
            value={gradePct}
            onInput={(event) => {
              const grade = numberOf(event);
              setGradePct(grade);
              send.grade(grade);
            }}
          />
        </label>
        {state?.simulatorMode && (
          <label>
            <span>Simulator power: {simPowerW} W</span>
            <input
              type="range"
              aria-label="Simulator power"
              min={0}
              max={600}
              step={5}
              value={simPowerW}
              onInput={(event) => {
                const watts = numberOf(event);
                setSimPowerW(watts);
                send.simPower(watts);
              }}
            />
          </label>
        )}
      </section>

      <section>
        <h3>Physics check</h3>
        <label>
          <span>Rider weight (kg)</span>
          <input
            type="number"
            aria-label="Rider weight (kg)"
            min={30}
            max={200}
            value={riderKg}
            onInput={(event) => setRiderKg(numberOf(event))}
          />
        </label>
        <label>
          <span>Bike weight (kg)</span>
          <input
            type="number"
            aria-label="Bike weight (kg)"
            min={3}
            max={30}
            value={bikeKg}
            onInput={(event) => setBikeKg(numberOf(event))}
          />
        </label>
        <dl>
          <dt>Speed these inputs settle at</dt>
          <dd data-testid="steady-speed">{(steadyStateSpeed(powerW, gradePct, 0, params) * 3.6).toFixed(1)} km/h</dd>
          <dt>Speed right now</dt>
          <dd data-testid="live-speed">{(liveSpeed * 3.6).toFixed(1)} km/h</dd>
        </dl>
        <p class="hint">
          Uses {show(powerW, "W")} from the devices, the gradient slider, and a total of {riderKg + bikeKg} kg.
        </p>
      </section>
    </aside>
  );
}
