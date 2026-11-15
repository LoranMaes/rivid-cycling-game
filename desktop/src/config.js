// The few things about the app that are a choice rather than a consequence.

/**
 * Servers outside this computer that the game may open a connection to, as origins:
 * "wss://relay.example.com". Empty means the game talks to the bridge and to nothing else, and
 * the app stops anything it tries beyond that.
 *
 * Riding together (docs/multiplayer.md) needs its relay listed here before the app will let the
 * game reach it. Voice between riders does not pass through here; it is not a connection the
 * page asks the app for.
 */
export const RELAY_ORIGINS = [
  // The relay on this computer (`cargo run -p relay`). A hosted relay is added here as "wss://…".
  "ws://127.0.0.1:8787",
];

/**
 * Other services the game asks for something. The weather over the island comes from Open-Meteo:
 * the game sends it the island's coordinates and nothing about the rider (client/src/world/weather.ts).
 */
export const SERVICE_ORIGINS = ["https://api.open-meteo.com"];

/** Everything outside the app and its own bridge that the game may reach. */
export const OUTSIDE_ORIGINS = [...RELAY_ORIGINS, ...SERVICE_ORIGINS];
