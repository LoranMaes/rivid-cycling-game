// A small log file, so a friend who hits a problem has something to send.

import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";

const MAX_BYTES = 2 * 1024 * 1024;

/**
 * @param {string} dir Folder for main.log. The previous log is kept as main.old.log once it is large.
 * @param {{ echo?: boolean }} [options] `echo` also prints each line, for development.
 */
export function createLog(dir, { echo = false } = {}) {
  const file = path.join(dir, "main.log");
  let usable = true;
  try {
    mkdirSync(dir, { recursive: true });
    if (statSync(file, { throwIfNoEntry: false })?.size > MAX_BYTES) {
      renameSync(file, path.join(dir, "main.old.log"));
    }
  } catch {
    usable = false;
  }
  const write = (level, parts) => {
    const text = parts.map((part) => (part instanceof Error ? (part.stack ?? part.message) : String(part))).join(" ");
    const line = `${new Date().toISOString()} ${level} ${text}\n`;
    if (echo) process.stdout.write(line);
    if (!usable) return;
    try {
      appendFileSync(file, line);
    } catch {
      usable = false;
    }
  };
  return {
    file,
    dir,
    info: (...parts) => write("info ", parts),
    warn: (...parts) => write("warn ", parts),
    error: (...parts) => write("error", parts),
  };
}
