#!/usr/bin/env node
// Gets the two things the app is made of ready: the bridge program and the built game.
//
//   node scripts/prepare.mjs                 debug bridge for this computer, and the game
//   node scripts/prepare.mjs --release       release bridge, for packaging
//   --arch arm64,x64                         which processors to build the bridge for (default: this one)
//   --skip-client                            leave client/dist as it is (a dev server, or CI that fetched it)
//   --skip-bridge                            leave the staged bridge as it is
//
// The bridge is copied to desktop/stage/bridge/<os>-<arch>/, where electron-builder picks it up.

import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(desktopDir, "..");
const flags = process.argv.slice(2);
const flagValue = (name) => {
  const at = flags.indexOf(name);
  return at >= 0 ? flags[at + 1] : undefined;
};

const release = flags.includes("--release");
const osName = process.platform === "darwin" ? "mac" : process.platform === "win32" ? "win" : "linux";
const exe = process.platform === "win32" ? "bridge.exe" : "bridge";
const TARGETS = {
  mac: { arm64: "aarch64-apple-darwin", x64: "x86_64-apple-darwin" },
  win: { x64: "x86_64-pc-windows-msvc", arm64: "aarch64-pc-windows-msvc" },
  linux: { x64: "x86_64-unknown-linux-gnu", arm64: "aarch64-unknown-linux-gnu" },
};

function fail(message) {
  console.error(`\nprepare: ${message}`);
  process.exit(1);
}

function run(command, args, cwd) {
  console.log(`> ${command} ${args.join(" ")}`);
  // pnpm is a .cmd file on Windows, which only a shell can start.
  const result = spawnSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
  if (result.error) fail(`could not run ${command}: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} ${args[0]} failed`);
}

function cargo() {
  const home = path.join(os.homedir(), ".cargo", "bin", process.platform === "win32" ? "cargo.exe" : "cargo");
  const onPath = spawnSync("cargo", ["--version"], { stdio: "ignore", shell: process.platform === "win32" }).status === 0;
  if (onPath) return "cargo";
  if (existsSync(home)) return home;
  return fail("cargo was not found. Install Rust from https://rustup.rs");
}

if (!flags.includes("--skip-bridge")) {
  const archs = (flagValue("--arch") ?? process.arch).split(",");
  for (const arch of archs) {
    const target = TARGETS[osName][arch];
    if (!target) fail(`no bridge can be built for ${osName} ${arch}`);
    const profile = release ? "release" : "debug";
    const args = ["build", "-p", "bridge", ...(release ? ["--release"] : [])];
    // This computer's own kind is built the usual way, sharing what "pnpm dev" already compiled.
    const cross = arch !== process.arch;
    if (cross) args.push("--target", target);
    run(cargo(), args, repoDir);
    const built = path.join(repoDir, "target", ...(cross ? [target] : []), profile, exe);
    if (!existsSync(built)) fail(`the bridge was built but ${built} is not there`);
    const staged = path.join(desktopDir, "stage", "bridge", `${osName}-${arch}`);
    mkdirSync(staged, { recursive: true });
    copyFileSync(built, path.join(staged, exe));
    chmodSync(path.join(staged, exe), 0o755);
    console.log(`bridge (${profile}, ${arch}) -> ${path.relative(repoDir, path.join(staged, exe))}`);
  }
}

const dist = path.join(repoDir, "client", "dist");
if (!flags.includes("--skip-client")) {
  // Vite alone, without the type check "pnpm --filter client build" runs first: packaging should
  // not stop for a type error in a file nobody ships. "pnpm lint" is where types are checked.
  run("pnpm", ["--filter", "client", "exec", "vite", "build"], repoDir);
}
const has = (...parts) => existsSync(path.join(dist, ...parts));
if (!has("index.html")) fail(`there is no built game in ${dist}`);
if (!has("world") || readdirSync(path.join(dist, "world")).length === 0) {
  fail('the built game has no world. Run "pnpm assets:fetch" and "pnpm world:build", then build again.');
}
console.log(`game -> ${path.relative(repoDir, dist)}`);
