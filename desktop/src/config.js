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
export const RELAY_ORIGINS = [];
