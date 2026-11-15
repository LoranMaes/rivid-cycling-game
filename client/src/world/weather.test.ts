import { describe, expect, it, vi } from "vitest";
import overcastEvening from "./fixtures/open-meteo-overcast-evening.json";
import rainyNight from "./fixtures/open-meteo-rainy-night.json";
import {
  CLEAR_SKY,
  createWeatherSource,
  describeWeather,
  mixWeather,
  OPEN_METEO_URL,
  rainStrength,
  readOpenMeteo,
  REFRESH_MS,
  REQUEST_TIMEOUT_MS,
  type Weather,
  WEATHER_PRESETS,
  weatherAt,
} from "./weather";

// Both fixtures are real answers for Fogo, recorded on 15 November 2026: the evening of that day
// (overcast, mist forecast for the night), and the night of 9 to 10 September 2026 (rain).
const utc = (iso: string): number => new Date(iso).getTime();
const FETCHED = utc("2026-11-15T18:50:00Z");

describe("the request", () => {
  it("sends the island's coordinates and nothing about the rider", () => {
    const url = new URL(OPEN_METEO_URL);
    expect(url.origin + url.pathname).toBe("https://api.open-meteo.com/v1/forecast");
    expect([...url.searchParams.keys()].sort()).toEqual(
      ["current", "elevation", "forecast_hours", "hourly", "latitude", "longitude", "past_hours", "timeformat", "timezone", "wind_speed_unit"].sort(),
    );
    // Fogo, Cape Verde.
    expect(Number(url.searchParams.get("latitude"))).toBeCloseTo(14.93, 2);
    expect(Number(url.searchParams.get("longitude"))).toBeCloseTo(-24.38, 2);
    // The answer must not depend on where or when the rider is.
    expect(url.searchParams.get("timezone")).toBe("GMT");
  });
});

describe("readOpenMeteo", () => {
  it("reads the weather of the moment from a real answer", () => {
    const report = readOpenMeteo(overcastEvening, FETCHED);
    expect(report?.fetchedAtMs).toBe(FETCHED);
    const now = weatherAt(report, utc("2026-11-15T18:45:00Z"));
    expect(now).toEqual({ cloudCover: 1, rainMmPerHour: 0, windMps: 1.49, windFromDeg: 228, visibilityM: 17520, temperatureC: 25.1 });
  });

  it("keeps the hours in order, with the current reading in place of the hour next to it", () => {
    const report = readOpenMeteo(overcastEvening, FETCHED);
    const times = report?.samples.map((entry) => entry.atMs) ?? [];
    expect(times).toEqual([...times].sort((a, b) => a - b));
    // 26 hours in the answer; 19:00 is within twenty minutes of the current reading at 18:45 and gives way to it.
    expect(times).toHaveLength(26);
    expect(times).toContain(utc("2026-11-15T18:45:00Z"));
    expect(times).not.toContain(utc("2026-11-15T19:00:00Z"));
    expect(times[0]).toBe(utc("2026-11-15T16:00:00Z"));
  });

  it("turns units into the game's: cover from 0 to 1, wind in metres a second", () => {
    const report = readOpenMeteo(overcastEvening, FETCHED);
    // 13:00 UTC the next day: 2% cloud, wind 2.86 m/s from 199 degrees, 28.8 degrees.
    const midday = weatherAt(report, utc("2026-11-16T14:00:00Z"));
    expect(midday.cloudCover).toBeCloseTo(0.02, 5);
    expect(midday.windMps).toBeCloseTo(2.86, 5);
    expect(midday.windFromDeg).toBeCloseTo(199, 5);
    expect(midday.temperatureC).toBeCloseTo(28.8, 5);
    // And the mist forecast for the small hours.
    expect(weatherAt(report, utc("2026-11-16T02:00:00Z")).visibilityM).toBe(220);
  });

  it("skips hours the service has no numbers for", () => {
    const report = readOpenMeteo(rainyNight, FETCHED);
    // The first two hours of this answer are all null.
    expect(report?.samples).toHaveLength(13);
    expect(report?.samples[0]?.atMs).toBe(utc("2026-09-10T00:00:00Z"));
  });

  it("takes the rain at an hour as the average of the hour before and the hour after", () => {
    const report = readOpenMeteo(rainyNight, FETCHED);
    // 4.0 mm fell between 06:00 and 07:00, 0.9 mm between 07:00 and 08:00.
    expect(weatherAt(report, utc("2026-09-10T07:00:00Z")).rainMmPerHour).toBeCloseTo(2.45, 5);
    // It had stopped by 10:00: 0.0 mm before and after.
    expect(weatherAt(report, utc("2026-09-10T11:00:00Z")).rainMmPerHour).toBe(0);
  });

  it("counts the current reading's rain over its own quarter of an hour", () => {
    const body = { ...overcastEvening, current: { ...overcastEvening.current, precipitation: 0.5, interval: 900 } };
    expect(weatherAt(readOpenMeteo(body, FETCHED), utc("2026-11-15T18:45:00Z")).rainMmPerHour).toBeCloseTo(2, 5);
  });

  it("refuses anything that is not an answer", () => {
    expect(readOpenMeteo({ error: true, reason: "Invalid value" }, FETCHED)).toBeNull();
    expect(readOpenMeteo("<html>Sign in to the hotel Wi-Fi</html>", FETCHED)).toBeNull();
    expect(readOpenMeteo(null, FETCHED)).toBeNull();
    expect(readOpenMeteo({ hourly: { time: 5 } }, FETCHED)).toBeNull();
    expect(readOpenMeteo({ hourly: { time: [1, 2], cloud_cover: ["a", "b"] } }, FETCHED)).toBeNull();
  });

  it("never returns a number that is not one", () => {
    for (const fixture of [overcastEvening, rainyNight]) {
      for (const { weather } of readOpenMeteo(fixture, FETCHED)?.samples ?? []) {
        for (const value of Object.values(weather)) expect(Number.isFinite(value)).toBe(true);
        expect(weather.cloudCover).toBeGreaterThanOrEqual(0);
        expect(weather.cloudCover).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("weatherAt", () => {
  const report = readOpenMeteo(rainyNight, FETCHED);

  it("reads between two hours in proportion", () => {
    // Cloud: 98% at 09:00, 73% at 10:00. Temperature 23.5 and 24.2.
    const between = weatherAt(report, utc("2026-09-10T09:30:00Z"));
    expect(between.cloudCover).toBeCloseTo(0.855, 5);
    expect(between.temperatureC).toBeCloseTo(23.85, 5);
    const quarter = weatherAt(report, utc("2026-09-10T09:15:00Z"));
    expect(quarter.cloudCover).toBeCloseTo(0.98 - 0.25 * 0.25, 5);
  });

  it("is clear when the report does not reach the moment, or there is none", () => {
    expect(weatherAt(report, utc("2026-09-12T00:00:00Z"))).toEqual(CLEAR_SKY);
    expect(weatherAt(report, utc("2026-09-09T12:00:00Z"))).toEqual(CLEAR_SKY);
    expect(weatherAt(null, utc("2026-09-10T05:00:00Z"))).toEqual(CLEAR_SKY);
  });

  it("holds the last known hour for a little while past it", () => {
    expect(weatherAt(report, utc("2026-09-10T12:30:00Z")).cloudCover).toBeCloseTo(0.88, 5);
  });
});

describe("mixWeather", () => {
  const calm: Weather = { ...CLEAR_SKY, windFromDeg: 350, windMps: 2 };
  const breeze: Weather = { ...CLEAR_SKY, windFromDeg: 20, windMps: 6 };

  it("turns the wind the short way round, through north", () => {
    expect(mixWeather(calm, breeze, 0.5).windFromDeg).toBeCloseTo(5, 6);
    expect(mixWeather(breeze, calm, 0.5).windFromDeg).toBeCloseTo(5, 6);
    expect(mixWeather(calm, breeze, 0.5).windMps).toBeCloseTo(4, 6);
    expect(mixWeather(calm, breeze, 0)).toEqual(calm);
  });
});

/** A fake service: counts requests and answers as told. */
function service(answer: () => Promise<unknown> | unknown, ok = true) {
  const calls: { url: string; init?: RequestInit }[] = [];
  return {
    calls,
    fetch: async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return { ok, json: async () => answer() };
    },
  };
}

function memory(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

describe("createWeatherSource", () => {
  const evening = new Date("2026-11-15T18:50:00Z");
  const later = (minutes: number): Date => new Date(evening.getTime() + minutes * 60_000);

  it("says clear until the service has answered, then the real weather", async () => {
    const online = service(() => overcastEvening);
    const source = createWeatherSource({ fetch: online.fetch, storage: null });
    expect(source.at(evening)).toEqual(CLEAR_SKY);
    expect(source.status(evening)).toBe("clear");
    await source.refresh(evening);
    expect(source.at(later(1)).cloudCover).toBe(1);
    expect(source.status(later(1))).toBe("live");
    expect(online.calls).toHaveLength(1);
  });

  it("asks for exactly the one address, without cookies or a referrer", async () => {
    const online = service(() => overcastEvening);
    const source = createWeatherSource({ fetch: online.fetch, storage: null });
    await source.refresh(evening);
    expect(online.calls[0]?.url).toBe(OPEN_METEO_URL);
    expect(online.calls[0]?.init).toEqual({ credentials: "omit", referrerPolicy: "no-referrer", signal: expect.any(AbortSignal) });
  });

  it("asks at most once every fifteen minutes, however often it is read", async () => {
    const online = service(() => overcastEvening);
    const source = createWeatherSource({ fetch: online.fetch, storage: null });
    for (let frame = 0; frame < 500; frame++) source.at(later(frame / 60));
    await source.refresh(later(9));
    expect(online.calls).toHaveLength(1);
    source.at(later(14.9));
    await source.refresh(later(14.9));
    expect(online.calls).toHaveLength(1);
    await source.refresh(later(15.1));
    expect(online.calls).toHaveLength(2);
    expect(REFRESH_MS).toBe(15 * 60_000);
  });

  it("falls back to a clear sky when offline, and does not hammer the service", async () => {
    const offline = { calls: 0, fetch: async () => { offline.calls += 1; throw new TypeError("Failed to fetch"); } };
    const source = createWeatherSource({ fetch: offline.fetch, storage: null });
    await source.refresh(evening);
    expect(source.at(later(1))).toEqual(CLEAR_SKY);
    expect(source.status(later(1))).toBe("clear");
    await source.refresh(later(5));
    expect(offline.calls).toBe(1);
    await source.refresh(later(16));
    expect(offline.calls).toBe(2);
  });

  it("gives up on an answer that never comes, and asks again later", async () => {
    vi.useFakeTimers();
    try {
      const signals: (AbortSignal | null | undefined)[] = [];
      const stalled = (_url: string, init?: RequestInit) => {
        signals.push(init?.signal);
        return new Promise<never>(() => {});
      };
      const source = createWeatherSource({ fetch: stalled, storage: null });
      let done = false;
      void source.refresh(evening).then(() => void (done = true));
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      expect(done).toBe(true);
      // The request itself is called off, not just forgotten.
      expect(signals[0]?.aborted).toBe(true);
      expect(source.at(later(1))).toEqual(CLEAR_SKY);
      void source.refresh(later(16));
      expect(signals).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats an error from the service, or nonsense, as no answer", async () => {
    for (const broken of [service(() => ({ error: true, reason: "nope" })), service(() => overcastEvening, false), service(() => { throw new SyntaxError("not JSON"); })]) {
      const source = createWeatherSource({ fetch: broken.fetch, storage: null });
      await source.refresh(evening);
      expect(source.at(later(1))).toEqual(CLEAR_SKY);
    }
  });

  it("keeps the forecast when a later request fails, and says so", async () => {
    let up = true;
    const flaky = service(() => { if (!up) throw new TypeError("Failed to fetch"); return overcastEvening; });
    const source = createWeatherSource({ fetch: flaky.fetch, storage: null });
    await source.refresh(evening);
    up = false;
    await source.refresh(later(120));
    // Two hours on, the forecast hours from the first answer still serve.
    expect(source.at(later(121)).cloudCover).toBe(1);
    expect(source.status(later(121))).toBe("forecast");
    // Two days on they do not.
    expect(source.at(later(2 * 24 * 60))).toEqual(CLEAR_SKY);
  });

  it("remembers the answer across visits, without asking again inside fifteen minutes", async () => {
    const storage = memory();
    const first = service(() => overcastEvening);
    await createWeatherSource({ fetch: first.fetch, storage }).refresh(evening);
    expect(storage.items.size).toBe(1);

    const second = service(() => overcastEvening);
    const source = createWeatherSource({ fetch: second.fetch, storage });
    expect(source.at(later(5)).cloudCover).toBe(1);
    await source.refresh(later(5));
    expect(second.calls).toHaveLength(0);
    await source.refresh(later(20));
    expect(second.calls).toHaveLength(1);
  });

  it("starts afresh when what was kept is damaged or cannot be read or written", async () => {
    const online = service(() => overcastEvening);
    for (const storage of [
      memory({ "rivid.weather.v1": "{not json" }),
      memory({ "rivid.weather.v1": JSON.stringify({ askedAtMs: "yesterday", report: 7 }) }),
      memory({ "rivid.weather.v1": JSON.stringify({ askedAtMs: 1, report: { fetchedAtMs: 1, samples: [{ atMs: 1, weather: { cloudCover: "lots" } }] } }) }),
      { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("full"); } },
    ]) {
      const source = createWeatherSource({ fetch: online.fetch, storage });
      expect(source.at(evening)).toEqual(CLEAR_SKY);
      await source.refresh(evening);
      expect(source.at(later(1)).cloudCover).toBe(1);
    }
  });

  it("stores only the weather itself", async () => {
    const storage = memory();
    await createWeatherSource({ fetch: service(() => overcastEvening).fetch, storage }).refresh(evening);
    const kept = JSON.parse([...storage.items.values()][0] ?? "{}");
    expect(Object.keys(kept).sort()).toEqual(["askedAtMs", "report"]);
    expect(Object.keys(kept.report).sort()).toEqual(["fetchedAtMs", "samples"]);
  });
});

describe("words and strengths", () => {
  it("names the weather", () => {
    expect(describeWeather(CLEAR_SKY)).toBe("Clear");
    expect(describeWeather(WEATHER_PRESETS.cloudy.weather)).toBe("A few clouds");
    expect(describeWeather({ ...CLEAR_SKY, cloudCover: 0.6 })).toBe("Cloudy");
    expect(describeWeather(WEATHER_PRESETS.overcast.weather)).toBe("Overcast");
    expect(describeWeather(WEATHER_PRESETS.drizzle.weather)).toBe("Drizzle");
    expect(describeWeather(WEATHER_PRESETS.rain.weather)).toBe("Heavy rain");
    expect(describeWeather({ ...CLEAR_SKY, rainMmPerHour: 2 })).toBe("Rain");
    expect(describeWeather({ ...CLEAR_SKY, visibilityM: 400 })).toBe("Mist");
  });

  it("rates rain from 0 to 1, rising fast at first", () => {
    expect(rainStrength(0)).toBe(0);
    expect(rainStrength(0.5)).toBeGreaterThan(0.15);
    expect(rainStrength(0.5)).toBeLessThan(0.3);
    expect(rainStrength(5)).toBeGreaterThan(0.8);
    expect(rainStrength(40)).toBeLessThanOrEqual(1);
    expect(rainStrength(-3)).toBe(0);
  });
});
