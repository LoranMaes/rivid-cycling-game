import { useState } from "preact/hooks";
import { encodeFit, fitFileName } from "../ride/fit";
import { formatDuration } from "./RideHud";
import type { RideResult } from "./RideView";

export interface RideSummaryScreenProps {
  result: RideResult;
  /** Hands a finished file to the browser to save. */
  saveFile: (name: string, bytes: Uint8Array) => void;
  onDone: () => void;
}

const show = (value: number | null, digits = 0): string => (value === null ? "–" : value.toFixed(digits));

/** What the ride came to, and the file to take it to Garmin Connect or Strava. */
export function RideSummaryScreen({ result, saveFile, onDone }: RideSummaryScreenProps) {
  const { summary } = result;
  const [saved, setSaved] = useState<string | null>(null);

  const save = (): void => {
    const name = fitFileName(summary.startedAt);
    saveFile(name, encodeFit(result.samples, summary));
    setSaved(name);
  };

  const facts: [id: string, label: string, value: string][] = [
    ["time", "Time", formatDuration(summary.elapsedS)],
    ["distance", "Distance", `${(summary.distanceM / 1000).toFixed(2)} km`],
    ["climbed", "Climbed", `${summary.climbedM.toFixed(0)} m`],
    ["speed", "Average speed", `${(summary.averageSpeedMps * 3.6).toFixed(1)} km/h`],
    ["power", "Average power", `${show(summary.averagePowerW)} W`],
    ["max-power", "Maximum power", `${show(summary.maxPowerW)} W`],
    ["heart-rate", "Average heart rate", `${show(summary.averageHeartRateBpm)} bpm`],
    ["max-heart-rate", "Maximum heart rate", `${show(summary.maxHeartRateBpm)} bpm`],
  ];

  return (
    <main class="sheet">
      <div class="sheet-body">
        <h1>Ride complete</h1>
        <dl class="summary">
          {facts.map(([id, label, value]) => (
            <div key={id}>
              <dd data-testid={`summary-${id}`}>{value}</dd>
              <dt>{label}</dt>
            </div>
          ))}
        </dl>
        <p class="sheet-note">
          {saved
            ? `Saved ${saved}. Upload it to Garmin Connect or Strava to add the ride to your training log.`
            : "Save the ride as a .FIT file to upload it to Garmin Connect or Strava."}
        </p>
        <div class="sheet-actions">
          <button type="button" class="cta small" onClick={save}>
            Save .FIT file
          </button>
          <button type="button" class="quiet" onClick={onDone}>
            Done
          </button>
        </div>
      </div>
    </main>
  );
}

/** Saves a file through the browser's download. */
export function downloadFile(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
