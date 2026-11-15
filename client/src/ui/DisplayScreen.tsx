import { QUALITY, type Quality, type Settings } from "../settings/settings";
import { TIMES_OF_DAY, type TimeOfDay } from "../world/sun";

export interface DisplayScreenProps {
  settings: Settings;
  /** Called with every change; there is nothing to save separately. */
  onChange: (settings: Settings) => void;
}

/** How the ride looks: picture quality, the time of day on the island, the frame-rate readout. */
export function DisplayScreen({ settings, onChange }: DisplayScreenProps) {
  return (
    <div class="display">
      <h1>Display</h1>

      <section class="choice-group">
        <h2 id="quality-heading">Picture quality</h2>
        <p class="sheet-note">
          Whatever you choose, the ride lowers its resolution by itself if it cannot hold 45 frames a second, and raises
          it again when it can.
        </p>
        <div class="choices" role="radiogroup" aria-labelledby="quality-heading">
          {(Object.keys(QUALITY) as Quality[]).map((quality) => (
            <button
              key={quality}
              type="button"
              role="radio"
              class="choice"
              aria-checked={settings.quality === quality}
              onClick={() => onChange({ ...settings, quality })}
            >
              <b>{QUALITY[quality].label}</b>
              <span>{QUALITY[quality].note}</span>
            </button>
          ))}
        </div>
      </section>

      <section class="choice-group">
        <h2 id="time-heading">Time of day on the island</h2>
        <p class="sheet-note">
          The sun stands where your clock says. It never gets dark: before dawn the island holds its first light, after
          dusk its last.
        </p>
        <div class="choices choices-small" role="radiogroup" aria-labelledby="time-heading">
          {(Object.keys(TIMES_OF_DAY) as TimeOfDay[]).map((time) => (
            <button
              key={time}
              type="button"
              role="radio"
              class="choice"
              aria-checked={settings.timeOfDay === time}
              aria-label={TIMES_OF_DAY[time].label}
              onClick={() => onChange({ ...settings, timeOfDay: time })}
            >
              <b>{TIMES_OF_DAY[time].label}</b>
            </button>
          ))}
        </div>
      </section>

      <label class="switch">
        <input
          type="checkbox"
          aria-label="Show the frame rate while riding"
          checked={settings.showFrameRate}
          onChange={() => onChange({ ...settings, showFrameRate: !settings.showFrameRate })}
        />
        Show the frame rate while riding
      </label>
    </div>
  );
}
