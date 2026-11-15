// Keeps the window to the game and nothing else: no pages from the internet, no new windows, no
// device access beyond what the game needs.

import { app, session, shell, systemPreferences } from "electron";

/** Addresses a link may open in the rider's browser. */
function isExternalLink(url) {
  try {
    return ["https:", "http:", "mailto:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

function originOf(url) {
  try {
    const parsed = new URL(url);
    // URL.origin is "null" for schemes it does not know, so put it together by hand.
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

/**
 * @param {object} options
 * @param {string} options.pageOrigin The origin the game is served from.
 * @param {() => string | null} options.bridgeUrl The bridge's address right now.
 * @param {string[]} [options.extraOrigins] More origins the game itself may come from (the dev
 *   server, and its WebSocket for live reload).
 * @param {string[]} [options.relayOrigins] Servers the game may connect to and nothing more:
 *   they get no permissions and the window never goes there.
 * @param {(url: string) => void} [options.onBlocked] Told about every request that was stopped.
 * @param {{ warn: Function }} options.log
 */
export function lockDown({ pageOrigin, bridgeUrl, extraOrigins = [], relayOrigins = [], onBlocked = () => {}, log }) {
  const defaultSession = session.defaultSession;

  // Requests: the app's own files, the bridge, and things made inside the page. Nothing else
  // leaves the window, whatever the page asks for.
  defaultSession.webRequest.onBeforeRequest((details, respond) => {
    const url = details.url;
    const origin = originOf(url);
    const allowed =
      origin === pageOrigin ||
      extraOrigins.includes(origin) ||
      relayOrigins.includes(origin) ||
      (bridgeUrl() !== null && origin === bridgeUrl()) ||
      url.startsWith("blob:") ||
      url.startsWith("data:") ||
      url.startsWith("devtools:") ||
      url.startsWith("chrome-extension:");
    if (!allowed) {
      log.warn(`blocked a request to ${url}`);
      onBlocked(url);
    }
    respond({ cancel: !allowed });
  });

  // Permissions: full screen, copying to the clipboard, and the microphone for voice chat.
  // No camera, no location, no notifications, no screen capture.
  const mayAsk = (permission, requestingOrigin, details) => {
    if (requestingOrigin !== pageOrigin && !extraOrigins.includes(requestingOrigin)) return false;
    if (permission === "fullscreen" || permission === "clipboard-sanitized-write") return true;
    if (permission === "media") {
      const kinds = details?.mediaTypes ?? (details?.mediaType ? [details.mediaType] : []);
      return kinds.length > 0 && kinds.every((kind) => kind === "audio");
    }
    return false;
  };
  defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) =>
    mayAsk(permission, originOf(requestingOrigin), details),
  );
  defaultSession.setPermissionRequestHandler(async (_contents, permission, respond, details) => {
    let granted = mayAsk(permission, originOf(details.requestingUrl ?? ""), details);
    if (granted && permission === "media" && process.platform === "darwin") {
      // macOS asks the rider itself, with the reason from the app's Info.plist.
      granted = await systemPreferences.askForMediaAccess("microphone").catch(() => false);
    }
    respond(granted);
  });

  app.on("web-contents-created", (_event, contents) => {
    // A link out of the game opens in the rider's browser; the app never opens a second window.
    contents.setWindowOpenHandler(({ url }) => {
      if (isExternalLink(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    const stayInside = (event, url) => {
      const origin = originOf(url);
      if (origin === pageOrigin || extraOrigins.includes(origin) || url.startsWith("devtools:")) return;
      event.preventDefault();
      if (isExternalLink(url)) void shell.openExternal(url);
    };
    contents.on("will-navigate", stayInside);
    contents.on("will-redirect", stayInside);
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });
}
