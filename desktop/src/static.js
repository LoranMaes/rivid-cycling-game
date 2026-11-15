// Serves the built game from a folder as rivid://app/..., without Electron in sight so it can be
// tested with plain Node.
//
// A custom scheme rather than a local web server: the page's origin stays the same on every start
// (settings and the rider's profile live in localStorage, which is kept per origin), and no other
// program on the computer can reach the files or pose as the page.

import { open, stat } from "node:fs/promises";
import path from "node:path";

export const SCHEME = "rivid";
export const HOST = "app";
/** The origin of every page the app shows, and the one origin the bridge is told to accept. */
export const ORIGIN = `${SCHEME}://${HOST}`;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
};

/** The media type for a file name. Anything unknown is plain bytes, never something to run. */
export function contentType(file) {
  return TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
}

/**
 * The policy sent with every page. Everything comes from the app itself; the addresses outside
 * it are the bridge, named exactly, and the relays listed in config.js. No inline or evaluated
 * script, no frames, no plugins.
 *
 * `data:` and `blob:` images are the small ones the bundler inlines and the share picture the game
 * draws; `data:` fonts are inlined the same way.
 */
export function contentSecurityPolicy(bridgeUrl, relayOrigins = []) {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    ["connect-src 'self' data: blob:", bridgeUrl, ...relayOrigins].join(" "),
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/**
 * The file a request path stands for, or null if the path is malformed or leaves the folder.
 * "/" is the game's page.
 */
export function resolveFile(root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (!decoded.startsWith("/") || decoded.includes("\0") || decoded.includes("\\")) return null;
  if (decoded.split("/").includes("..")) return null;
  const base = path.resolve(root);
  const file = path.resolve(base, `.${decoded}`);
  if (file !== base && !file.startsWith(base + path.sep)) return null;
  return file === base || decoded.endsWith("/") ? path.join(file, "index.html") : file;
}

/**
 * Reads a Range header against a file of `size` bytes.
 * Returns null when there is no usable header (send the whole file), "unsatisfiable" when the
 * range lies outside the file, or the first and last byte to send. Only a single range is
 * understood, which is all browsers ask for; several ranges get the whole file.
 */
export function parseRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return null;
  if (match[1] === "") {
    // "bytes=-500": the last 500 bytes.
    const length = Number(match[2]);
    if (length === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - length), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (!Number.isSafeInteger(start) || start >= size || end < start) return "unsatisfiable";
  return { start, end };
}

const CHUNK_BYTES = 1024 * 1024;

/**
 * Bytes `start` to `end` of a file as a web stream that reads only when asked. A video element
 * drops requests half-way all the time; a stream that is cancelled closes its file and that is all.
 */
function fileStream(file, start, end) {
  let handle = null;
  let position = start;
  const close = async () => {
    const closing = handle;
    handle = null;
    await closing?.close().catch(() => {});
  };
  return new ReadableStream(
    {
      async pull(controller) {
        try {
          handle ??= await open(file, "r");
          const wanted = Math.min(CHUNK_BYTES, end - position + 1);
          const buffer = Buffer.allocUnsafeSlow(wanted);
          const { bytesRead } = wanted > 0 ? await handle.read(buffer, 0, wanted, position) : { bytesRead: 0 };
          if (bytesRead === 0) {
            await close();
            controller.close();
            return;
          }
          position += bytesRead;
          controller.enqueue(bytesRead === wanted ? buffer : buffer.subarray(0, bytesRead));
          if (position > end) {
            await close();
            controller.close();
          }
        } catch (error) {
          await close();
          // Cancelled while reading: nobody is listening any more.
          try {
            controller.error(error);
          } catch {}
        }
      },
      cancel: close,
    },
    { highWaterMark: 0 },
  );
}

function plain(status, text, headers = {}) {
  return new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", ...headers } });
}

/**
 * Makes the function that answers requests for the game's files.
 *
 * @param {{ root: string, bridgeUrl: () => string, relayOrigins?: string[] }} options `root` is
 *   the built client; `bridgeUrl` gives the bridge's address for the policy at the time a page is
 *   asked for; `relayOrigins` are the other servers the page may connect to.
 * @returns {(request: Request) => Promise<Response>}
 */
export function createStaticHandler({ root, bridgeUrl, relayOrigins = [] }) {
  return async function handle(request) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return plain(405, "Method not allowed", { allow: "GET, HEAD" });
    }
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return plain(400, "Bad request");
    }
    if (url.protocol !== `${SCHEME}:` || url.host !== HOST) return plain(404, "Not found");
    const file = resolveFile(root, url.pathname);
    if (!file) return plain(404, "Not found");

    let size;
    try {
      const info = await stat(file);
      if (!info.isFile()) return plain(404, "Not found");
      size = info.size;
    } catch {
      return plain(404, "Not found");
    }

    const type = contentType(file);
    const headers = {
      "content-type": type,
      "accept-ranges": "bytes",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    };
    if (type.startsWith("text/html")) {
      headers["content-security-policy"] = contentSecurityPolicy(bridgeUrl(), relayOrigins);
      // The page changes with every version of the app; never show a remembered one.
      headers["cache-control"] = "no-store";
    }

    const range = parseRange(request.headers.get("range"), size);
    if (range === "unsatisfiable") {
      return plain(416, "Range not satisfiable", { "content-range": `bytes */${size}` });
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : size - 1;
    headers["content-length"] = String(end - start + 1);
    if (range) headers["content-range"] = `bytes ${start}-${end}/${size}`;

    const body = request.method === "HEAD" || size === 0 ? null : fileStream(file, start, end);
    return new Response(body, { status: range ? 206 : 200, headers });
  };
}
