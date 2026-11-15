// Where riding together reaches outside this computer. Both answers come from how the app was
// built, never from a link somebody passed on: a link may only point at this computer itself.

/** A relay started on this computer, as `cargo run -p relay` does. */
export const DEFAULT_RELAY_URL = "ws://127.0.0.1:8787";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function relayAddress(text: string | null | undefined): URL | null {
  if (!text?.trim()) return null;
  try {
    const url = new URL(text.trim());
    return url.protocol === "ws:" || url.protocol === "wss:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * The relay to ride through.
 * @param asked the relay named in the page's address, if any
 * @param build.configured the relay this build was made for (`VITE_RELAY_URL`)
 * @param build.dev whether this is a development build, where any relay may be named
 */
export function chooseRelay(asked: string | null, build: { configured: string | undefined; dev: boolean }): string {
  const fallback = relayAddress(build.configured) ? (build.configured as string).trim() : DEFAULT_RELAY_URL;
  const url = relayAddress(asked);
  if (!url || !asked) return fallback;
  // The name and the ride go to the relay, so a link must not be able to choose somebody else's.
  const here = LOOPBACK_HOSTS.has(url.hostname) && !url.username && !url.password;
  return build.dev || here ? asked.trim() : fallback;
}

/**
 * The STUN and TURN servers voice may use, from `VITE_ICE_SERVERS` (a JSON list, as WebRTC takes
 * it). None unless the build names some: a STUN server learns the rider's IP address, so that is
 * a choice for whoever hosts the game, not a default.
 */
export function iceServersFrom(configured: string | undefined): RTCIceServer[] {
  if (!configured?.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(configured);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const servers: RTCIceServer[] = [];
  for (const entry of parsed as unknown[]) {
    if (typeof entry !== "object" || entry === null) return [];
    const { urls, username, credential } = entry as Record<string, unknown>;
    const list = Array.isArray(urls) ? urls : [urls];
    if (list.length === 0 || !list.every((url) => typeof url === "string" && /^(stun|stuns|turn|turns):/.test(url))) return [];
    servers.push({
      urls: urls as string | string[],
      ...(typeof username === "string" ? { username } : {}),
      ...(typeof credential === "string" ? { credential } : {}),
    });
  }
  return servers;
}
