import { COCKPITS, type CockpitView, QUALITY, type Quality, type Settings, type WeatherChoice } from "../settings/settings";
import { WEATHER_PRESETS, type WeatherPreset } from "../world/weather";
import { TIMES_OF_DAY, type TimeOfDay } from "../world/sun";

export interface DisplayScreenProps {
  settings: Settings;
  /** Called with every change; there is nothing to save separately. */
  onChange: (settings: Settings) => void;
}

const VOLUMES: { key: keyof Settings["volumes"]; label: string }[] = [
  { key: "master", label: "Everything" },
  { key: "effects", label: "Wind, road and bike" },
  { key: "music", label: "Music" },
];

/** How the ride looks and sounds: the view, picture quality, the time of day on the island, and the volume. */
export function DisplayScreen({ settings, onChange }: DisplayScreenProps) {
  return (
    <div class="display">
      <h1>Display</h1>

      <section class="choice-group">
        <h2 id="view-heading">From the saddle</h2>
        <div class="choices choices-four" role="radiogroup" aria-labelledby="view-heading">
          {(Object.keys(COCKPITS) as CockpitView[]).map((cockpit) => (
            <button
              key={cockpit}
              type="button"
              role="radio"
              class="choice"
              aria-checked={settings.cockpit === cockpit}
              onClick={() => onChange({ ...settings, cockpit })}
            >
              <b>{COCKPITS[cockpit].label}</b>
              <span>{COCKPITS[cockpit].note}</span>
            </button>
          ))}
        </div>
      </section>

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
          Island time is the real time of the place the island is modelled on: Fogo in Cape Verde, an hour behind
          Greenwich. When it is night there you ride at night, by moonlight and your lamp. Or fix the time of day.
        </p>
        <div class="choices choices-six" role="radiogroup" aria-labelledby="time-heading">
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

      <section class="choice-group">
        <h2 id="weather-heading">Weather on the island</h2>
        <p class="sheet-note">
          As it is there now, hour by hour: cloud, rain and wind over Fogo. Or choose your own. Weather data by
          Open-Meteo.com.
        </p>
        <div class="choices choices-six" role="radiogroup" aria-labelledby="weather-heading">
          {(["live", ...Object.keys(WEATHER_PRESETS)] as WeatherChoice[]).map((weather) => {
            const label = weather === "live" ? "As it is there now" : WEATHER_PRESETS[weather as WeatherPreset].label;
            return (
              <button
                key={weather}
                type="button"
                role="radio"
                class="choice"
                aria-checked={settings.weather === weather}
                aria-label={label}
                onClick={() => onChange({ ...settings, weather })}
              >
                <b>{label}</b>
              </button>
            );
          })}
        </div>
      </section>

      <section class="choice-group">
        <h2>Sound</h2>
        <p class="sheet-note">The wind, the road, the bike and the music are all made as you ride; nothing is recorded.</p>
        <div class="volumes">
          {VOLUMES.map(({ key, label }) => (
            <label key={key} class="volume">
              <span>{label}</span>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                aria-label={label}
                value={Math.round(settings.volumes[key] * 100)}
                onInput={(event) =>
                  onChange({ ...settings, volumes: { ...settings.volumes, [key]: Number(event.currentTarget.value) / 100 } })
                }
              />
              <output>{Math.round(settings.volumes[key] * 100)}</output>
            </label>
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
