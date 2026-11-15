// The weather over the island: the real weather over Fogo, read as the game's own.
//
// The numbers come from Open-Meteo (https://open-meteo.com), which needs no key. Its free service
// is for NON-COMMERCIAL use only, at up to 10,000 requests a day; a paid Rivid needs their
// commercial plan (same answers, another host and a key) or another source. Their data is
// licensed CC BY 4.0, so "Weather data by Open-Meteo.com" belongs wherever the game gives credit.
//
// Only the island's own coordinates are sent. Nothing about the rider goes out: no position, no
// account, no cookies, no referrer. (A browser still names the site that is asking, in the Origin
// header, and the service sees the IP address the request comes from, as any server does.)
//
// The answer covers the last hour or two and the next day, hour by hour. It is kept (also across
// reloads) and read off for the moment being shown, so the weather changes smoothly while riding
// and the service is asked at most once every fifteen minutes. Without an answer the sky is clear.

/** The game's own idea of the weather at one moment. */
export interface Weather {
  /** How much of the sky is covered by cloud: 0 clear, 1 overcast. */
  cloudCover: number;
  /** Rain falling now, in millimetres an hour: 0.3 is drizzle, 2 a steady rain, 8 a downpour. */
  rainMmPerHour: number;
  /** Wind speed in metres a second, ten metres above the ground. */
  windMps: number;
  /** The compass bearing the wind blows from: 0 north, 90 east. */
  windFromDeg: number;
  /** How far one can see, in metres. */
  visibilityM: number;
  temperatureC: number;
}

/** The weather when nothing is known: a clear day in the trade wind. */
export const CLEAR_SKY: Weather = {
  cloudCover: 0,
  rainMmPerHour: 0,
  windMps: 4,
  windFromDeg: 50,
  visibilityM: 40_000,
  temperatureC: 24,
};

/** Weather a rider can choose instead of the real thing, and what the viewer's `weather=` takes. */
export const WEATHER_PRESETS = {
  clear: { label: "Clear", weather: CLEAR_SKY },
  cloudy: { label: "Scattered cloud", weather: { ...CLEAR_SKY, cloudCover: 0.45, windMps: 6, visibilityM: 30_000 } },
  overcast: { label: "Overcast", weather: { ...CLEAR_SKY, cloudCover: 1, windMps: 5, visibilityM: 20_000, temperatureC: 21 } },
  drizzle: { label: "Drizzle", weather: { ...CLEAR_SKY, cloudCover: 0.95, rainMmPerHour: 0.5, windMps: 4, visibilityM: 9_000, temperatureC: 20 } },
  rain: { label: "Rain", weather: { ...CLEAR_SKY, cloudCover: 1, rainMmPerHour: 5, windMps: 8, visibilityM: 5_000, temperatureC: 19 } },
} as const satisfies Record<string, { label: string; weather: Weather }>;
export type WeatherPreset = keyof typeof WEATHER_PRESETS;

/** The middle of Fogo. These two numbers are all that is ever sent. */
const FOGO = { latitude: 14.93, longitude: -24.38 };
/** The height the answer is worked out for: the roads run from the coast to 600 m. */
const ROAD_HEIGHT_M = 250;
const VARIABLES = "temperature_2m,precipitation,cloud_cover,wind_speed_10m,wind_direction_10m,visibility";

/** The one request the game makes. Times come back as seconds since 1970, wind in metres a second. */
export const OPEN_METEO_URL =
  "https://api.open-meteo.com/v1/forecast" +
  `?latitude=${FOGO.latitude}&longitude=${FOGO.longitude}&elevation=${ROAD_HEIGHT_M}` +
  `&current=${VARIABLES}&hourly=${VARIABLES}` +
  "&wind_speed_unit=ms&timeformat=unixtime&timezone=GMT&past_hours=2&forecast_hours=24";

/** The service is asked again no sooner than this after the last time, whether that worked or not. */
export const REFRESH_MS = 15 * 60_000;
/** An answer not here after this long is given up on, so that a stalled connection cannot stop the asking for good. */
export const REQUEST_TIMEOUT_MS = 15_000;
/** A known hour still counts this long before the first and after the last one. */
const EDGE_MS = 45 * 60_000;
const STORAGE_KEY = "rivid.weather.v1";

export interface WeatherSample {
  /** Milliseconds since 1970. */
  atMs: number;
  weather: Weather;
}

/** One answer from the service, as the game keeps it: the weather at a row of moments, oldest first. */
export interface WeatherReport {
  fetchedAtMs: number;
  samples: WeatherSample[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);
const turn = (deg: number): number => ((deg % 360) + 360) % 360;

/** One moment's numbers as the service names them, or null when any of them is missing. */
function sample(atS: unknown, row: Record<string, unknown>, rainMmPerHour: number | null): WeatherSample | null {
  const time = finite(atS);
  const cloud = finite(row.cloud_cover);
  const wind = finite(row.wind_speed_10m);
  const from = finite(row.wind_direction_10m);
  const temperature = finite(row.temperature_2m);
  if (time === null || cloud === null || wind === null || from === null || temperature === null || rainMmPerHour === null) return null;
  return {
    atMs: time * 1000,
    weather: {
      cloudCover: clamp(cloud / 100, 0, 1),
      rainMmPerHour: Math.max(rainMmPerHour, 0),
      windMps: Math.max(wind, 0),
      windFromDeg: turn(from),
      // The service leaves visibility out for some hours; clear air is the fair guess.
      visibilityM: Math.max(finite(row.visibility) ?? CLEAR_SKY.visibilityM, 50),
      temperatureC: temperature,
    },
  };
}

/**
 * Reads an answer from Open-Meteo. Returns null for anything that is not one: an error message,
 * a page from a captive portal, numbers where lists should be.
 */
export function readOpenMeteo(body: unknown, fetchedAtMs: number): WeatherReport | null {
  if (!isRecord(body) || !isRecord(body.hourly) || !Array.isArray(body.hourly.time)) return null;
  const hourly = body.hourly;
  const column = (name: string): unknown[] => (Array.isArray(hourly[name]) ? (hourly[name] as unknown[]) : []);
  const times = column("time");
  const names = ["temperature_2m", "cloud_cover", "wind_speed_10m", "wind_direction_10m", "visibility"];
  const rain = column("precipitation").map(finite);

  const samples: WeatherSample[] = [];
  times.forEach((time, i) => {
    // Rain is reported as the millimetres that fell in the hour up to each time. The rate at the
    // time itself is taken as the average of the hour before and the hour after.
    const before = rain[i] ?? null;
    const after = rain[i + 1] ?? before;
    const rate = before === null || after === null ? null : (before + after) / 2;
    const row = Object.fromEntries(names.map((name) => [name, column(name)[i]]));
    const read = sample(time, row, rate);
    if (read) samples.push(read);
  });

  // "current" is the weather of the last quarter of an hour, with its rain counted over that time.
  if (isRecord(body.current)) {
    const fell = finite(body.current.precipitation);
    const overS = finite(body.current.interval) ?? 900;
    const now = sample(body.current.time, body.current, fell === null ? null : (fell * 3600) / Math.max(overS, 1));
    if (now) {
      // It replaces any hourly figure within twenty minutes of it, so the two do not fight.
      const kept = samples.filter((entry) => Math.abs(entry.atMs - now.atMs) > 20 * 60_000);
      samples.length = 0;
      samples.push(...kept, now);
    }
  }

  if (samples.length === 0) return null;
  samples.sort((a, b) => a.atMs - b.atMs);
  return { fetchedAtMs, samples };
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** The weather part of the way from one to another. The wind turns the short way round. */
export function mixWeather(a: Weather, b: Weather, t: number): Weather {
  const swing = ((b.windFromDeg - a.windFromDeg + 540) % 360) - 180;
  return {
    cloudCover: mix(a.cloudCover, b.cloudCover, t),
    rainMmPerHour: mix(a.rainMmPerHour, b.rainMmPerHour, t),
    windMps: mix(a.windMps, b.windMps, t),
    windFromDeg: turn(a.windFromDeg + swing * t),
    visibilityM: mix(a.visibilityM, b.visibilityM, t),
    temperatureC: mix(a.temperatureC, b.temperatureC, t),
  };
}

/** The weather at a moment, read off between the two known moments either side. Clear when the report does not reach. */
export function weatherAt(report: WeatherReport | null, atMs: number): Weather {
  const samples = report?.samples ?? [];
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (!first || !last || atMs < first.atMs - EDGE_MS || atMs > last.atMs + EDGE_MS) return CLEAR_SKY;
  if (atMs <= first.atMs) return first.weather;
  if (atMs >= last.atMs) return last.weather;
  let low = 0;
  let high = samples.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((samples[middle]?.atMs ?? 0) <= atMs) low = middle;
    else high = middle;
  }
  const a = samples[low] ?? first;
  const b = samples[high] ?? last;
  return mixWeather(a.weather, b.weather, (atMs - a.atMs) / Math.max(b.atMs - a.atMs, 1));
}

export interface WeatherSource {
  /**
   * The weather over the island at a moment. Answers at once from what is known, and asks the
   * service in the background when that is due. Cheap enough to call every frame.
   */
  at(now: Date): Weather;
  /** "live": from an answer under an hour old. "forecast": from an older one. "clear": nothing known, clear sky assumed. */
  status(now: Date): "live" | "forecast" | "clear";
  /** Asks the service now if fifteen minutes have passed since the last time. Resolves when done; never rejects. */
  refresh(now: Date): Promise<void>;
}

export interface WeatherSourceOptions {
  /** Defaults to the browser's own. */
  fetch?: (url: string, init?: RequestInit) => Promise<{ ok: boolean; json(): Promise<unknown> }>;
  /** Where the last answer is kept between visits. Defaults to localStorage; null keeps nothing. */
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
}

interface Kept {
  /** When the service was last asked, whether or not it answered. */
  askedAtMs: number;
  report: WeatherReport | null;
}

function isWeather(value: unknown): value is Weather {
  return (
    isRecord(value) &&
    ["cloudCover", "rainMmPerHour", "windMps", "windFromDeg", "visibilityM", "temperatureC"].every((key) => finite(value[key]) !== null)
  );
}

/** What was kept from an earlier visit, or nothing if it is missing or not what this version wrote. */
function readKept(text: string | null): Kept {
  const nothing: Kept = { askedAtMs: Number.NEGATIVE_INFINITY, report: null };
  if (!text) return nothing;
  try {
    const kept: unknown = JSON.parse(text);
    if (!isRecord(kept) || finite(kept.askedAtMs) === null) return nothing;
    const report = kept.report;
    const valid =
      isRecord(report) &&
      finite(report.fetchedAtMs) !== null &&
      Array.isArray(report.samples) &&
      report.samples.every((entry) => isRecord(entry) && finite(entry.atMs) !== null && isWeather(entry.weather));
    return { askedAtMs: kept.askedAtMs as number, report: valid ? (report as unknown as WeatherReport) : null };
  } catch {
    return nothing;
  }
}

export function createWeatherSource(options: WeatherSourceOptions = {}): WeatherSource {
  const ask = options.fetch ?? ((url, init) => fetch(url, init));
  let storage = options.storage;
  if (storage === undefined) {
    try {
      storage = globalThis.localStorage ?? null;
    } catch {
      storage = null; // a browser that refuses storage altogether
    }
  }

  let kept: Kept = { askedAtMs: Number.NEGATIVE_INFINITY, report: null };
  try {
    kept = readKept(storage?.getItem(STORAGE_KEY) ?? null);
  } catch {
    // Storage that cannot be read is the same as an empty one.
  }
  let asking: Promise<void> | null = null;

  const keep = (): void => {
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(kept));
    } catch {
      // Full or forbidden: the weather still works for this visit.
    }
  };

  function refresh(now: Date): Promise<void> {
    if (asking) return asking;
    const nowMs = now.getTime();
    // A clock set back must not stop the weather for good.
    if (nowMs - kept.askedAtMs < REFRESH_MS && nowMs >= kept.askedAtMs) return Promise.resolve();
    kept = { ...kept, askedAtMs: nowMs };
    keep();
    asking = (async () => {
      const patience = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tooLate = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          patience.abort();
          reject(new Error("the weather service did not answer"));
        }, REQUEST_TIMEOUT_MS);
      });
      try {
        // No cookies and no referrer: the service learns the island's coordinates and little else.
        const answer = (async () => {
          const response = await ask(OPEN_METEO_URL, { credentials: "omit", referrerPolicy: "no-referrer", signal: patience.signal });
          return response.ok ? readOpenMeteo(await response.json(), nowMs) : null;
        })();
        // Raced as well as aborted: a stand-in for fetch, or a body that stalls, may ignore the signal.
        answer.catch(() => {});
        const report = await Promise.race([answer, tooLate]);
        if (report) {
          kept = { askedAtMs: nowMs, report };
          keep();
        }
      } catch {
        // Offline, blocked, too slow, or not an answer: keep what is known; the forecast hours still serve.
      } finally {
        clearTimeout(timer);
        asking = null;
      }
    })();
    return asking;
  }

  return {
    at(now) {
      void refresh(now);
      return weatherAt(kept.report, now.getTime());
    },
    status(now) {
      const nowMs = now.getTime();
      const samples = kept.report?.samples ?? [];
      const first = samples[0];
      const last = samples[samples.length - 1];
      if (!kept.report || !first || !last || nowMs < first.atMs - EDGE_MS || nowMs > last.atMs + EDGE_MS) return "clear";
      return nowMs - kept.report.fetchedAtMs < 60 * 60_000 ? "live" : "forecast";
    },
    refresh,
  };
}

/** Rain from 0 (dry) to 1 (a downpour), the way it feels rather than the way it measures. */
export function rainStrength(rainMmPerHour: number): number {
  return 1 - Math.exp(-Math.max(rainMmPerHour, 0) / 2.5);
}

/** A few words for the weather, for the start screen. */
export function describeWeather(weather: Weather): string {
  if (weather.rainMmPerHour >= 4) return "Heavy rain";
  if (weather.rainMmPerHour >= 1) return "Rain";
  if (weather.rainMmPerHour >= 0.1) return "Drizzle";
  if (weather.visibilityM < 1500) return "Mist";
  if (weather.cloudCover >= 0.85) return "Overcast";
  if (weather.cloudCover >= 0.5) return "Cloudy";
  if (weather.cloudCover >= 0.15) return "A few clouds";
  return "Clear";
}
