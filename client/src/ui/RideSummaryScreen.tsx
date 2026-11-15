import { useEffect, useState } from "preact/hooks";
import { BRAND } from "../brand/brand";
import { encodeFit, fitFileName } from "../ride/fit";
import type { RideSummary } from "../ride/recorder";
import { rideStory } from "../ride/story";
import { formatDuration } from "./RideHud";
import { ISLAND_MAP_URL } from "./RideMap";
import type { RideResult } from "./RideView";
import { shareCardPng } from "./shareCard";

export interface RideSummaryScreenProps {
  result: RideResult;
  /** Hands a finished file to the browser to save. */
  saveFile: (name: string, bytes: Uint8Array) => void;
  onDone: () => void;
}

const show = (value: number | null, digits = 0): string => (value === null ? "–" : value.toFixed(digits));

/**
 * What a ride comes to, as shown at its end and, part of the way, in the pause menu: a name for
 * each figure, what it is called, and the figure with its unit.
 */
export function rideFacts(summary: RideSummary): [id: string, label: string, value: string][] {
  return [
    ["time", "Time", formatDuration(summary.elapsedS)],
    ["distance", "Distance", `${(summary.distanceM / 1000).toFixed(2)} km`],
    ["climbed", "Climbed", `${summary.climbedM.toFixed(0)} m`],
    ["speed", "Average speed", `${(summary.averageSpeedMps * 3.6).toFixed(1)} km/h`],
    ["power", "Average power", `${show(summary.averagePowerW)} W`],
    ["max-power", "Maximum power", `${show(summary.maxPowerW)} W`],
    ["heart-rate", "Average heart rate", `${show(summary.averageHeartRateBpm)} bpm`],
    ["max-heart-rate", "Maximum heart rate", `${show(summary.maxHeartRateBpm)} bpm`],
  ];
}

/** What the ride came to, the file to take it to Garmin Connect or Strava, and what to post with it. */
export function RideSummaryScreen({ result, saveFile, onDone }: RideSummaryScreenProps) {
  const { summary } = result;
  const [saved, setSaved] = useState<string | null>(null);
  const [copied, setCopied] = useState<"title" | "description" | null>(null);
  const story = rideStory(result.routeNames, summary);
  const fileName = fitFileName(summary.startedAt);

  // The picture for sharing: the ride on the island's map. Drawn once; `null` where it cannot be.
  const [picture, setPicture] = useState<{ bytes: Uint8Array; url: string } | null>(null);
  useEffect(() => {
    let current = true;
    let url: string | null = null;
    void shareCardPng(
      {
        title: story.title,
        facts: [
          { value: `${(summary.distanceM / 1000).toFixed(1)} km`, label: "Distance" },
          { value: `${summary.climbedM.toFixed(0)} m`, label: "Climbed" },
          { value: formatDuration(summary.elapsedS), label: "Time" },
          { value: `${show(summary.averagePowerW)} W`, label: "Average power" },
        ],
        track: result.track,
        island: result.island,
      },
      ISLAND_MAP_URL,
    ).then((bytes) => {
      if (!current || !bytes) return;
      url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/png" }));
      setPicture({ bytes, url });
    });
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [result]);

  const save = (): void => {
    saveFile(fileName, encodeFit(result.samples, summary));
    setSaved(fileName);
  };
  const copy = (what: "title" | "description"): void => {
    void navigator.clipboard?.writeText(story[what]).then(
      () => setCopied(what),
      () => {},
    );
  };

  const facts = rideFacts(summary);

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
            : "Save the ride as a .FIT file to upload it to Garmin Connect or Strava. It carries the ride\u2019s map."}
        </p>
        <div class="sheet-actions">
          <button type="button" class="cta small" onClick={save}>
            Save .FIT file
          </button>
          <button type="button" class="quiet" onClick={onDone}>
            Done
          </button>
        </div>

        <section class="share" aria-label="For sharing">
          {picture && <img class="share-picture" src={picture.url} alt={`${story.title}: the ride on the island\u2019s map`} />}
          <div class="share-words">
            <h2>To post with it</h2>
            <p class="share-line">
              <b data-testid="share-title">{story.title}</b>
              <button type="button" aria-label="Copy the title" onClick={() => copy("title")}>
                {copied === "title" ? "Copied" : "Copy"}
              </button>
            </p>
            <p class="share-line">
              <span data-testid="share-description">{story.description}</span>
              <button type="button" aria-label="Copy the description" onClick={() => copy("description")}>
                {copied === "description" ? "Copied" : "Copy"}
              </button>
            </p>
            <button
              type="button"
              disabled={!picture}
              onClick={() => picture && saveFile(fileName.replace(/\.fit$/, ".png"), picture.bytes)}
            >
              Save the picture
            </button>
            <p class="sheet-note">
              Strava draws the map and the numbers from the file. The title, the description and the picture are for you
              to add there; {BRAND.name} cannot post them for you yet.
            </p>
          </div>
        </section>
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
