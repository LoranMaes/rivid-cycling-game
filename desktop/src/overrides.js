// Settings a developer may pass through the environment (RIVID_BRIDGE_BIN, RIVID_CLIENT_DIR,
// RIVID_BRIDGE_ARGS). They count in a checkout only. The packaged app has the rider's Bluetooth
// and microphone permissions and a signature people trust, so nothing in the environment may make
// it run another program, serve another page, or let another origin drive the trainer.

/**
 * @param {string} name
 * @param {{ packaged: boolean, env?: Record<string, string | undefined> }} where
 * @returns {string | undefined} the value, or nothing when packaged, unset or empty
 */
export function developerOverride(name, { packaged, env = process.env }) {
  if (packaged) return undefined;
  return env[name] || undefined;
}
