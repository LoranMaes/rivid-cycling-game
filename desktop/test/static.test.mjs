import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { contentSecurityPolicy, contentType, createStaticHandler, ORIGIN, parseRange, resolveFile } from "../src/static.js";

const root = mkdtempSync(path.join(os.tmpdir(), "rivid-static-"));
mkdirSync(path.join(root, "assets"));
mkdirSync(path.join(root, "world"));
writeFileSync(path.join(root, "index.html"), "<!doctype html><title>Rivid</title>");
writeFileSync(path.join(root, "assets", "app.js"), "export {};");
writeFileSync(path.join(root, "world", "ground.bin"), Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256)));
writeFileSync(path.join(root, "empty.bin"), "");
// A file next to the folder, which no request may reach.
writeFileSync(`${root}-secret.txt`, "secret");

const handle = createStaticHandler({ root, bridgeUrl: () => "ws://127.0.0.1:50123" });
const get = (pathname, headers = {}, method = "GET") => handle(new Request(`${ORIGIN}${pathname}`, { method, headers }));

test("the root is the game's page, with the policy naming the bridge", async () => {
  const response = await get("/?bridge=ws%3A%2F%2F127.0.0.1%3A50123");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(await response.text(), /<title>Rivid/);
  const policy = response.headers.get("content-security-policy");
  assert.match(policy, /connect-src 'self' data: blob: ws:\/\/127\.0\.0\.1:50123(;|$)/);
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /script-src 'self'(;|$)/);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|\*|https?:/);
});

test("scripts are served as scripts and unknown files as plain bytes", async () => {
  const script = await get("/assets/app.js");
  assert.equal(script.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(script.headers.get("x-content-type-options"), "nosniff");
  assert.equal(script.headers.get("content-security-policy"), null);
  assert.equal(contentType("ground.bin"), "application/octet-stream");
  assert.equal(contentType("loop.MP4"), "video/mp4");
});

test("a file is sent whole, with its length", async () => {
  const response = await get("/world/ground.bin");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-length"), "1000");
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.equal(bytes.length, 1000);
  assert.equal(bytes[999], 999 % 256);
});

test("a range is sent as that piece only", async () => {
  const response = await get("/world/ground.bin", { range: "bytes=10-19" });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-range"), "bytes 10-19/1000");
  assert.equal(response.headers.get("content-length"), "10");
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);

  const tail = await get("/world/ground.bin", { range: "bytes=-5" });
  assert.equal(tail.headers.get("content-range"), "bytes 995-999/1000");
  assert.equal((await tail.arrayBuffer()).byteLength, 5);

  const beyond = await get("/world/ground.bin", { range: "bytes=2000-" });
  assert.equal(beyond.status, 416);
  assert.equal(beyond.headers.get("content-range"), "bytes */1000");
});

test("a request dropped half-way closes quietly", async () => {
  const response = await get("/world/ground.bin");
  const reader = response.body.getReader();
  await reader.cancel();
  // And the next request is served as usual.
  assert.equal((await (await get("/world/ground.bin")).arrayBuffer()).byteLength, 1000);
});

test("HEAD and empty files have no body", async () => {
  const head = await get("/world/ground.bin", {}, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), "1000");
  assert.equal(head.body, null);
  const empty = await get("/empty.bin");
  assert.equal(empty.status, 200);
  assert.equal((await empty.arrayBuffer()).byteLength, 0);
});

test("nothing outside the folder can be reached", async () => {
  const name = path.basename(root);
  for (const pathname of [
    `/../${name}-secret.txt`,
    `/%2e%2e/${name}-secret.txt`,
    `/..%2f${name}-secret.txt`,
    `/assets/..%2f..%2f${name}-secret.txt`,
    `/assets/%2e%2e%5c..%5c${name}-secret.txt`,
    "/%00",
    "/%zz",
    "/missing.js",
    "/assets",
    "/world/",
  ]) {
    const response = await get(pathname);
    assert.equal(response.status, 404, pathname);
    assert.doesNotMatch(await response.text(), /secret/, pathname);
  }
  assert.equal(resolveFile(root, `/../${name}-secret.txt`), null);
  assert.equal(resolveFile(root, "/assets/app.js"), path.join(root, "assets", "app.js"));
  assert.equal(resolveFile(root, "/"), path.join(root, "index.html"));
});

test("only this app's address and only reading are answered", async () => {
  assert.equal((await handle(new Request("rivid://elsewhere/index.html"))).status, 404);
  assert.equal((await get("/index.html", {}, "POST")).status, 405);
});

test("range headers are read strictly", () => {
  assert.equal(parseRange(null, 100), null);
  assert.equal(parseRange("items=0-5", 100), null);
  assert.equal(parseRange("bytes=0-5,10-15", 100), null);
  assert.equal(parseRange("bytes=-", 100), null);
  assert.deepEqual(parseRange("bytes=0-", 100), { start: 0, end: 99 });
  assert.deepEqual(parseRange("bytes=90-500", 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange("bytes=-500", 100), { start: 0, end: 99 });
  assert.equal(parseRange("bytes=100-", 100), "unsatisfiable");
  assert.equal(parseRange("bytes=5-2", 100), "unsatisfiable");
  assert.equal(parseRange("bytes=-0", 100), "unsatisfiable");
  assert.equal(parseRange("bytes=0-", 0), "unsatisfiable");
});

test("a relay is let in by name and nothing else with it", () => {
  const policy = contentSecurityPolicy("ws://127.0.0.1:1234", ["wss://relay.example.com"]);
  assert.match(policy, /connect-src 'self' data: blob: ws:\/\/127\.0\.0\.1:1234 wss:\/\/relay\.example\.com(;|$)/);
  assert.match(policy, /script-src 'self'(;|$)/);
});

test("the policy allows nothing from the internet", () => {
  const policy = contentSecurityPolicy("ws://127.0.0.1:1234");
  for (const directive of ["object-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'", "style-src 'self'"]) {
    assert.ok(policy.includes(directive), directive);
  }
});
