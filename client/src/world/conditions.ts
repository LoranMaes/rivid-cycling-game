// The moment on the island, put together for the renderer: the one thing a ride has to ask for
// each frame.

import { isMoonlit, islandMoon } from "./moon";
import type { Conditions } from "./scene";
import { describeLight, islandSun, type TimeOfDay } from "./sun";
import { CLEAR_SKY, describeWeather, type Weather } from "./weather";

/**
 * What the world should look like now, for `WorldView.setConditions`.
 * @param now the real moment; the island keeps Fogo's time, not the rider's
 * @param time the time of day the rider chose ("clock" follows the island's own, night included)
 * @param weather from a `WeatherSource`, a preset, or left out for a clear sky
 */
export function islandConditions(now: Date, time: TimeOfDay, weather: Weather = CLEAR_SKY): Conditions {
  return {
    sun: islandSun(now, time),
    moon: islandMoon(now, time),
    weather,
    // The clouds drift by the real clock, whatever time of day is shown.
    timeS: now.getTime() / 1000,
  };
}

/** A few words for the light and the weather on the island, for the start screen: "Moonlit night, a few clouds". */
export function describeConditions(now: Date, time: TimeOfDay, weather: Weather = CLEAR_SKY): string {
  const light = describeLight(islandSun(now, time), isMoonlit(islandMoon(now, time)));
  const sky = describeWeather(weather);
  return sky === "Clear" ? light : `${light}, ${sky.toLowerCase()}`;
}
