import { describe, expect, it } from "vitest";
import type { RideSummary } from "./recorder";
import { rideStory } from "./story";

const summary: RideSummary = {
  startedAt: new Date("2026-11-15T16:00:00"),
  elapsedS: 2530,
  distanceM: 8460,
  climbedM: 568.4,
  averagePowerW: 213.6,
  maxPowerW: 412,
  averageHeartRateBpm: 151,
  maxHeartRateBpm: 171,
  averageCadenceRpm: 84,
  averageSpeedMps: 3.34,
};

describe("rideStory", () => {
  it("titles the ride after the road and the game", () => {
    expect(rideStory(["Volcano climb"], summary).title).toBe("Volcano climb on Rivid");
  });

  it("names both roads when the rider turned off at the junction", () => {
    expect(rideStory(["Coastal loop", "Volcano climb"], summary).title).toBe("Coastal loop and Volcano climb on Rivid");
    expect(rideStory(["Coastal loop", "Volcano climb", "Coastal loop"], summary).title).toBe("Coastal loop and Volcano climb on Rivid");
  });

  it("still has a title when no road is known", () => {
    expect(rideStory([], summary).title).toBe("A ride on Rivid");
  });

  it("describes the ride in a sentence and says where it was ridden", () => {
    expect(rideStory(["Volcano climb"], summary).description).toBe(
      "8.5 km and 568 m of climbing in 42 min, at 214 W on average. Ridden indoors on Rivid, on roads that exist nowhere else.",
    );
  });

  it("leaves out what was not measured, and counts hours", () => {
    const long = rideStory(["Coastal loop"], { ...summary, elapsedS: 4380, distanceM: 37_400, climbedM: 160, averagePowerW: null });
    expect(long.description).toBe(
      "37.4 km and 160 m of climbing in 1 h 13 min. Ridden indoors on Rivid, on roads that exist nowhere else.",
    );
  });
});
