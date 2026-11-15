import { useEffect, useState } from "preact/hooks";
import type { Device, Metric, State, TrainerLink } from "../trainer/link";
import type { DeviceStatus, ServiceKind } from "../trainer/protocol.gen";

const SERVICE_LABELS: Record<ServiceKind, string> = {
  ftms: "Trainer",
  cyclingPower: "Power",
  heartRate: "Heart rate",
  csc: "Speed and cadence",
};

const STATUS_LABELS: Record<DeviceStatus, string> = {
  discovered: "Not connected",
  connecting: "Connecting…",
  connected: "Connected",
  reconnecting: "Reconnecting…",
};

/** Which services can supply each metric. Mirrors the bridge's source priority. */
const METRICS: { metric: Metric; label: string; services: ServiceKind[] }[] = [
  { metric: "power", label: "Power", services: ["cyclingPower", "ftms"] },
  { metric: "cadence", label: "Cadence", services: ["csc", "cyclingPower", "ftms"] },
  { metric: "heartRate", label: "Heart rate", services: ["heartRate", "ftms"] },
  { metric: "speed", label: "Speed", services: ["ftms", "csc"] },
  { metric: "control", label: "Resistance control", services: ["ftms"] },
];

function deviceName(state: State, id: string | null): string {
  if (id === null) return "none";
  return state.devices.find((device) => device.id === id)?.name ?? id;
}

export function DevicesScreen({ link, onRide }: { link: TrainerLink; onRide?: () => void }) {
  const state = link.state.value;
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(
    () =>
      link.onEvent((event) => {
        if (event.type === "error") setProblem(event.message);
      }),
    [link],
  );

  if (!state) return null;

  /** Runs a command, clearing the previous problem and showing this one's, if any. */
  const run = (command: Promise<void>): void => {
    setProblem(null);
    command.catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)));
  };

  return (
    <div class="devices">
      <header class="devices-header">
        <h1>Devices</h1>
        <label class="switch">
          <input
            type="checkbox"
            aria-label="Simulator mode"
            checked={state.simulatorMode}
            onChange={() => run(link.setSimulatorMode(!state.simulatorMode))}
          />
          Simulator mode
        </label>
        <button type="button" disabled={state.scanning} onClick={() => run(link.scanDevices())}>
          {state.scanning ? "Scanning…" : "Scan for devices"}
        </button>
        {onRide && (
          <button type="button" class="cta small" onClick={onRide}>
            Ride
          </button>
        )}
      </header>

      {problem && (
        <p class="problem" role="alert">
          {problem}
        </p>
      )}

      {state.devices.length === 0 ? (
        <p class="empty">No devices yet. Wake your trainer and sensors, then scan. Or switch on simulator mode.</p>
      ) : (
        <ul class="device-list">
          {state.devices.map((device) => (
            <DeviceRow key={device.id} device={device} link={link} run={run} />
          ))}
        </ul>
      )}

      <section class="sources">
        <h2>Where each reading comes from</h2>
        <p class="sheet-note">
          A trainer measures power and cadence itself. Connect a separate power meter only if you prefer its numbers;
          it is then used automatically.
        </p>
        {METRICS.map(({ metric, label, services }) => {
          const capable = state.devices.filter(
            (device) =>
              (device.status === "connected" || device.status === "reconnecting") &&
              device.services.some((service) => services.includes(service)),
          );
          return (
            <label key={metric} class="source">
              <span>{label}</span>
              <select
                aria-label={`${label} source`}
                value={state.sourceOverrides[metric] ?? ""}
                onChange={(event) => run(link.setSource(metric, event.currentTarget.value || null))}
              >
                <option value="">Automatic ({deviceName(state, state.sources[metric])})</option>
                {capable.map((device) => (
                  <option key={device.id} value={device.id}>
                    {device.name}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </section>
    </div>
  );
}

function DeviceRow({ device, link, run }: { device: Device; link: TrainerLink; run: (command: Promise<void>) => void }) {
  return (
    <li class={`device device-${device.status}`}>
      <div class="device-main">
        <strong>{device.name}</strong>
        <span class="device-services">
          {device.services.map((service) => (
            <span key={service} class="tag">
              {SERVICE_LABELS[service]}
            </span>
          ))}
          {device.kind === "simulated" && <span class="tag tag-sim">Simulated</span>}
        </span>
      </div>
      <span class="device-status">{STATUS_LABELS[device.status]}</span>
      {device.status === "discovered" ? (
        <button type="button" onClick={() => run(link.connectDevice(device.id))}>
          Connect
        </button>
      ) : (
        <button type="button" onClick={() => run(link.disconnectDevice(device.id))}>
          Disconnect
        </button>
      )}
    </li>
  );
}
