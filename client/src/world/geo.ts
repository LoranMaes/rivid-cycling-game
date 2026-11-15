// Where the island is on the globe.
//
// It is fictional, but a recorded ride needs real coordinates for Strava and Garmin Connect to
// draw its map. The island is placed in open Atlantic, west-south-west of Cape Verde, where there
// is nothing: the map shows the ride's line on the sea.

/** The start of the Coastal loop, the world's origin. */
export const ISLAND_ON_EARTH = { latDeg: 13.25, lonDeg: -27.75 } as const;

const METRES_PER_DEGREE = 111_320;

/** @param x metres east of the origin @param z metres south of it */
export function toEarth(x: number, z: number): { latDeg: number; lonDeg: number } {
  return {
    latDeg: ISLAND_ON_EARTH.latDeg - z / METRES_PER_DEGREE,
    lonDeg: ISLAND_ON_EARTH.lonDeg + x / (METRES_PER_DEGREE * Math.cos((ISLAND_ON_EARTH.latDeg * Math.PI) / 180)),
  };
}
