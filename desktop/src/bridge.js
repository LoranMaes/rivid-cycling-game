// Starts the bridge (the program that talks to the trainer) and keeps it running.
// Plain Node, no Electron, so it can be tested on its own.
//
// The bridge is started with --supervised: it prints "READY ws://127.0.0.1:<port>" once it is
// listening, and stops by itself when its standard input closes. That pipe closes when this
// process ends in any way at all, a crash included, so a bridge is never left behind holding the
// trainer's Bluetooth connection.

import { spawn as nodeSpawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { createServer } from "node:net";

/** A port on this computer that nothing is listening on right now. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.once("error", reject);
    probe.listen({ host: "127.0.0.1", port: 0 }, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** The bridge did not start. `output` is the last of what it printed, for the log and the message. */
export class BridgeStartError extends Error {
  constructor(message, output = "") {
    super(message);
    this.name = "BridgeStartError";
    this.output = output;
  }
}

const READY = /^READY (ws:\/\/127\.0\.0\.1:(\d+))\s*$/;
const KEPT_LINES = 40;

/**
 * Events:
 * - `restarted` ({ url, pid, moved }): the bridge had died and is running again. `moved` is true
 *   when it had to take another port, so pages must be told the new address.
 * - `down` (error): it keeps dying and the restarts have been given up. Call `start()` to try again.
 */
export class BridgeSupervisor extends EventEmitter {
  /**
   * @param {object} options
   * @param {string} options.binary Path of the bridge program.
   * @param {string} options.origin The one web origin allowed to connect.
   * @param {string} [options.configPath] Where the bridge keeps its remembered devices.
   * @param {string[]} [options.extraArgs] More flags, such as --sim and --no-ble.
   * @param {Record<string, string>} [options.env] Environment variables for the bridge, on top of
   *   this process's own; RUST_LOG=debug makes it say more.
   * @param {(line: string) => void} [options.log] Receives every line the bridge prints.
   * @param {number} [options.readyTimeoutMs] How long to wait for the READY line.
   * @param {number[]} [options.restartDelaysMs] Waits before each restart in a row; when they run
   *   out, the supervisor gives up.
   * @param {number} [options.stableAfterMs] Running this long counts as healthy again.
   * @param {() => Promise<number>} [options.pickPort]
   * @param {typeof nodeSpawn} [options.spawn]
   */
  constructor(options) {
    super();
    this.options = {
      extraArgs: [],
      env: {},
      log: () => {},
      readyTimeoutMs: 15_000,
      restartDelaysMs: [200, 1_000, 2_000, 4_000, 8_000],
      stableAfterMs: 30_000,
      pickPort: freePort,
      spawn: nodeSpawn,
      ...options,
    };
    this.child = null;
    /** A bridge that has been started but has not yet said it is ready. */
    this.starting = null;
    this.port = null;
    this.stopping = false;
    this.failuresInARow = 0;
    this.restartTimer = null;
    this.stableTimer = null;
    this.output = [];
  }

  /** The address pages connect to, or null while there is no bridge. */
  get url() {
    return this.port === null ? null : `ws://127.0.0.1:${this.port}`;
  }

  get pid() {
    return this.child?.pid ?? null;
  }

  /**
   * Starts the bridge on a free port and waits until it listens. A port can be taken between
   * choosing it and using it, so a failed start is tried again on another one.
   * @returns {Promise<{ url: string, pid: number }>}
   */
  async start() {
    this.stopping = false;
    this.failuresInARow = 0;
    clearTimeout(this.restartTimer);
    if (this.child) return { url: this.url, pid: this.pid };
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.#launch(await this.options.pickPort());
        return { url: this.url, pid: this.pid };
      } catch (error) {
        lastError = error;
        // A program that is missing or may not be run will not do better on another port.
        if (error.code === "ENOENT" || error.code === "EACCES") break;
      }
    }
    throw lastError;
  }

  /**
   * Stops the bridge and stops restarting it. Does not wait: closing its input and sending the
   * signal is enough, and quitting must never hang on a child process.
   */
  stop() {
    this.stopping = true;
    clearTimeout(this.restartTimer);
    clearTimeout(this.stableTimer);
    for (const child of [this.child, this.starting]) {
      if (!child) continue;
      try {
        child.stdin?.end();
      } catch {}
      try {
        child.kill();
      } catch {}
    }
  }

  #remember(line) {
    this.output.push(line);
    if (this.output.length > KEPT_LINES) this.output.shift();
    this.options.log(line);
  }

  #launch(port) {
    const { binary, origin, configPath, extraArgs, readyTimeoutMs, spawn } = this.options;
    const args = ["--supervised", "--port", String(port), "--allow-origin", origin];
    if (configPath) args.push("--config", configPath);
    args.push(...extraArgs);
    this.output = [];

    return new Promise((resolve, reject) => {
      let settled = false;
      let child;
      const fail = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.starting === child) this.starting = null;
        reject(error);
      };
      try {
        child = spawn(binary, args, {
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
          // Plain log lines: they go to a file, not a terminal.
          env: { ...process.env, NO_COLOR: "1", ...this.options.env },
        });
      } catch (error) {
        const failure = new BridgeStartError(`The bridge could not be started: ${error.message}`);
        failure.code = error.code;
        return reject(failure);
      }
      this.starting = child;
      const timer = setTimeout(() => {
        fail(new BridgeStartError(`The bridge did not report ready within ${readyTimeoutMs / 1000} s.`, this.output.join("\n")));
        try {
          child.kill("SIGKILL");
        } catch {}
      }, readyTimeoutMs);

      const onLine = (line) => {
        const ready = READY.exec(line);
        if (!ready) return this.#remember(line);
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.starting = null;
        this.child = child;
        this.port = Number(ready[2]);
        this.stableTimer = setTimeout(() => {
          this.failuresInARow = 0;
        }, this.options.stableAfterMs);
        this.stableTimer.unref?.();
        resolve();
      };
      for (const stream of [child.stdout, child.stderr]) {
        let rest = "";
        stream.setEncoding("utf8");
        stream.on("data", (chunk) => {
          const lines = (rest + chunk).split(/\r?\n/);
          rest = lines.pop();
          for (const line of lines) if (line) onLine(line);
        });
        stream.on("end", () => {
          if (rest) onLine(rest);
        });
      }
      // The bridge ignores its input; this only stops a broken pipe from raising an error here.
      child.stdin.on("error", () => {});

      child.once("error", (error) => {
        const failure = new BridgeStartError(`The bridge could not be started: ${error.message}`, this.output.join("\n"));
        failure.code = error.code;
        fail(failure);
      });
      child.once("exit", (code, signal) => {
        const how = signal ? `was stopped by ${signal}` : `ended with code ${code}`;
        if (!settled) {
          return fail(new BridgeStartError(`The bridge ${how} before it was ready.`, this.output.join("\n")));
        }
        if (this.child !== child) return;
        this.child = null;
        clearTimeout(this.stableTimer);
        this.#remember(`[app] the bridge ${how}`);
        if (!this.stopping) this.#restart();
      });
    });
  }

  /** Brings a dead bridge back, on the same port if it can so pages reconnect by themselves. */
  #restart() {
    const delays = this.options.restartDelaysMs;
    if (this.failuresInARow >= delays.length) {
      const error = new BridgeStartError("The bridge keeps stopping.", this.output.join("\n"));
      this.port = null;
      this.emit("down", error);
      return;
    }
    const delay = delays[this.failuresInARow];
    this.failuresInARow += 1;
    this.restartTimer = setTimeout(async () => {
      if (this.stopping) return;
      const before = this.port;
      try {
        await this.#launch(before);
      } catch {
        if (this.stopping) return;
        try {
          // The old port may have been taken in the meantime.
          await this.#launch(await this.options.pickPort());
        } catch {
          if (!this.stopping) this.#restart();
          return;
        }
      }
      if (this.stopping) return this.stop();
      this.emit("restarted", { url: this.url, pid: this.pid, moved: this.port !== before });
    }, delay);
  }
}
