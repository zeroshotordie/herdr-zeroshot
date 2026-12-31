// What the mod's own modules ask of Herdr (the "herdr" import), answered by plain Node for the
// command line (D106). cli.mjs puts this file in the place of "herdr", so settings, discovery,
// quota, the rewrite step and History run the very same code in a script as in the window.
// Node's standard library only. Herdr's window never loads this file.
//
// What it must keep to: no shell ever reads an argument, no program starts in the folder the
// command was run in unless it is told to, a program that runs too long is ended with everything
// it started, and Herdr's shared.json is neither read nor written (any mod can write in it).

import buffer from "node:buffer";
import childProcess from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import timers from "node:timers";
import util from "node:util";
import { BUILTIN_HARNESSES } from "./catalog.js";
import { herdrPlatform } from "./cli-core.js";

const READ_MAX_BYTES = 1024 * 1024;
const OUTPUT_MAX_BYTES = 8 * 1024 * 1024;
const EXEC_TIMEOUT_MS = 30_000;
const EXEC_TIMEOUT_MAX_MS = 600_000;
const HC_TIMEOUT_MS = 10_000;
const LS_TIMEOUT_MS = 5000;
const DO_TIMEOUT_MS = 30_000;
// A program that has ended may leave another one running that holds its output open, as a save
// command that syncs in the background does. Its answer is taken this long after it ended.
const PIPE_GRACE_MS = 1000;
// How much longer `hc` itself is given, so that it can say the program on the other machine ran
// out of time and end it there.
const HC_MARGIN_MS = 3000;
// A write holds its lock file for some milliseconds. One this old was left by a program that was
// ended in the middle of a write.
const LOCK_STALE_MS = 5000;
const LOCK_WAIT_MS = 4000;
const LOCK_LOOK_MIN_MS = 8;
const LOCK_LOOK_SPREAD_MS = 20;

const isWindows = process.platform === "win32";

// ---- Stand-ins for tests ----

/** @type {Record<string, (...args: any[]) => any>} */
let overrides = {};
/** @type {Map<string, unknown>} */
const sharedEntries = new Map();
/** @type {any[]} */
let knownSpaces = [];
/** @type {string[] | null} */
let warningSink = null;

/**
 * Answers the named calls in another way from now on, until resetCliHost().
 * @param {Record<string, (...args: any[]) => any>} replacements
 */
export function setCliHostOverrides(replacements) {
  overrides = { ...overrides, ...replacements };
}

/** Back to the real calls, with nothing remembered. */
export function resetCliHost() {
  overrides = {};
  sharedEntries.clear();
  knownSpaces = [];
  warningSink = null;
}

/**
 * @template {(...args: any[]) => any} F
 * @param {string} name
 * @param {F} real
 * @returns {F}
 */
const hostCall = (name, real) => /** @type {F} */ ((...args) => (overrides[name] ?? real)(...args));

// ---- This computer ----

export const checking = hostCall("checking", () => false);
export const home = hostCall("home", () => os.homedir());
export const appHome = hostCall(
  "appHome",
  () => process.env.HERDR_APP_HOME || path.join(os.homedir(), ".config", "herdr-app"),
);
export const window = hostCall("window", () => ({ platform: herdrPlatform(process.platform), visible: true }));

// ---- Programs ----

/** The programs running now, each the leader of its own group. @type {Set<childProcess.ChildProcess>} */
const running = new Set();
let endsThemAtExit = false;

/**
 * Ends a program and everything it started.
 * @param {childProcess.ChildProcess} child
 */
function endTree(child) {
  if (!child.pid) return;
  try {
    if (isWindows) {
      childProcess.spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { windowsHide: true, timeout: 5000 });
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
  } catch {
    child.kill("SIGKILL");
  }
}

/** @param {string} file */
function canRun(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * A program by its name on PATH, or by its path. Folders on PATH that are not a whole path are
 * passed over: they would mean the folder the command was run in.
 * @param {string} bin
 * @returns {string | null}
 */
function findProgram(bin) {
  const endings = isWindows && !path.extname(bin) ? (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";") : [""];
  const folders = /[\\/]/.test(bin) ? [""] : (process.env.PATH ?? "").split(path.delimiter).filter(path.isAbsolute);
  for (const folder of folders) {
    for (const ending of endings) {
      const file = folder ? path.join(folder, `${bin}${ending}`) : `${bin}${ending}`;
      if (canRun(file)) return file;
    }
  }
  return null;
}

/**
 * Runs a program on this computer. Its answer is its exit code and what it printed, 8 MiB of each
 * at most. Rejects when it cannot start and when it ran past its time.
 * @param {string} bin
 * @param {string[]} args
 * @param {{ cwd?: string | null, timeout: number }} how
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
function runHere(bin, args, { cwd, timeout }) {
  // A coding CLI reads settings from the folder it starts in, and those may name programs to run.
  // The folder this command was run in may be a repository somebody else wrote.
  const folder = cwd || os.homedir();
  // Windows itself looks in the current folder before PATH.
  const program = isWindows ? findProgram(bin) : bin;
  if (!program) return Promise.reject(new Error(`cannot start ${bin}: it was not found`));
  return new Promise((resolve, reject) => {
    const child = childProcess.spawn(program, args, {
      cwd: folder,
      env: isWindows ? process.env : { ...process.env, PWD: folder },
      shell: false,
      detached: !isWindows,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    running.add(child);
    if (!endsThemAtExit) {
      endsThemAtExit = true;
      // A group of its own gets no Ctrl+C from the terminal, so it is ended here.
      process.once("exit", () => running.forEach(endTree));
    }

    /** @param {import("node:stream").Readable} stream */
    const collect = (stream) => {
      /** @type {buffer.Buffer[]} */
      const parts = [];
      let room = OUTPUT_MAX_BYTES;
      stream.on("data", (part) => {
        if (room > 0) parts.push(part.subarray(0, room));
        room -= part.length;
      });
      return () => buffer.Buffer.concat(parts).toString("utf8");
    };
    const said = collect(child.stdout);
    const complained = collect(child.stderr);

    /** @type {timers.Timeout | undefined} */
    let grace;
    const limit = timers.setTimeout(() => {
      endTree(child);
      finish(() => reject(new Error(`${path.basename(bin)} timed out after ${Math.round(timeout / 1000)} s`)));
    }, timeout);
    /** @param {() => void} settle */
    const finish = (settle) => {
      timers.clearTimeout(limit);
      timers.clearTimeout(grace);
      running.delete(child);
      child.stdout?.destroy();
      child.stderr?.destroy();
      settle();
    };
    /** @param {number | null} code */
    const answer = (code) => finish(() => resolve({ code: code ?? -1, stdout: said(), stderr: complained() }));
    child.once("error", (err) => finish(() => reject(new Error(`cannot start ${bin}: ${err.message}`))));
    child.once("close", answer);
    child.once("exit", (code) => {
      timers.clearTimeout(limit);
      grace = timers.setTimeout(() => answer(code), PIPE_GRACE_MS);
    });
  });
}

/**
 * What `hc` says when it could not do its part, as against what the program said.
 * @param {string} stderr
 * @returns {string | null}
 */
function hcComplaint(stderr) {
  try {
    const { error } = JSON.parse(stderr);
    return typeof error?.kind === "string" ? String(error.message ?? error.kind) : null;
  } catch {
    return null;
  }
}

/**
 * Runs a program on a paired machine, where its home is the folder it starts in by default.
 * @param {string} machine
 * @param {string} bin
 * @param {string[]} args
 * @param {{ cwd?: string | null, timeout: number }} how
 */
async function runThere(machine, bin, args, { cwd, timeout }) {
  const seconds = String(Math.ceil(timeout / 1000));
  const where = ["--on", machine, ...(cwd ? ["--cwd", cwd] : []), "--timeout", seconds];
  const ended = await runHere("hc", ["exec", ...where, "--", bin, ...args], { timeout: timeout + HC_MARGIN_MS });
  if (ended.code === 124 && /^\[hc\] timed out/m.test(ended.stderr)) {
    throw new Error(`${bin} timed out after ${seconds} s`);
  }
  const complaint = ended.code === 0 ? null : hcComplaint(ended.stderr);
  if (complaint) throw new Error(complaint);
  return ended;
}

export const exec = hostCall(
  "exec",
  /**
   * @param {string} bin
   * @param {string[]} [args]
   * @param {{ cwd?: string | null, on?: string | null, timeout?: number }} [how]
   */
  async (bin, args = [], { cwd = null, on = null, timeout = EXEC_TIMEOUT_MS } = {}) => {
    const how = { cwd, timeout: Math.min(EXEC_TIMEOUT_MAX_MS, Math.max(1, timeout)) };
    return on ? runThere(on, bin, args, how) : runHere(bin, args, how);
  },
);

export const hc = hostCall("hc", (/** @type {string[]} */ args) => exec("hc", args, { timeout: HC_TIMEOUT_MS }));

// ---- Files ----

/**
 * @param {string} file
 * @returns {string | null} null when there is no such file
 */
function readNow(file) {
  /** @type {number | undefined} */
  let handle;
  try {
    handle = fs.openSync(file, "r");
    const stat = fs.fstatSync(handle);
    if (!stat.isFile()) throw new Error(`${path.basename(file)} is not a file`);
    if (stat.size > READ_MAX_BYTES) throw new Error(`${path.basename(file)} is over 1 MiB`);
    /** @type {Uint8Array[]} */
    const chunks = [];
    let total = 0;
    const chunk = buffer.Buffer.allocUnsafe(Math.min(Math.max(stat.size, 4096), 65536));
    for (;;) {
      const n = fs.readSync(handle, chunk, 0, chunk.length, null);
      if (n === 0) break;
      total += n;
      if (total > READ_MAX_BYTES) throw new Error(`${path.basename(file)} is over 1 MiB`);
      chunks.push(buffer.Buffer.from(chunk.subarray(0, n)));
    }
    // Text that is no UTF-8 is refused: read with replacements and written back, it would be lost.
    return new util.TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer.Buffer.concat(chunks, total));
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") return null;
    throw err;
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
  }
}

const ABSENT_THERE = 44;
const READ_THERE = `[ -e "$1" ] || exit ${ABSENT_THERE}; exec head -c ${READ_MAX_BYTES + 1} "$1"`;

export const readTextFile = hostCall(
  "readTextFile",
  /**
   * @param {string} file
   * @param {{ on?: string | null }} [how]
   * @returns {Promise<string | null>}
   */
  async (file, { on = null } = {}) => {
    if (!on) return readNow(file);
    const { code, stdout, stderr } = await exec("sh", ["-c", READ_THERE, "sh", file], { on });
    if (code === ABSENT_THERE) return null;
    if (code !== 0) throw new Error(stderr.trim() || `could not read ${path.basename(file)}`);
    if (buffer.Buffer.byteLength(stdout) > READ_MAX_BYTES) throw new Error(`${path.basename(file)} is over 1 MiB`);
    return stdout;
  },
);

/**
 * Puts the text under its name when no file has that name yet.
 * @param {string} made a finished file beside it
 * @param {string} file
 */
function takeNewName(made, file) {
  try {
    fs.linkSync(made, file);
  } catch (err) {
    // Some disks know no second name for a file. One that is there by now is left alone.
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "EEXIST" || fs.existsSync(file)) throw err;
    fs.renameSync(made, file);
  }
}

/** @param {string} file @returns {string} where a link leads; the path itself when nothing is there */
function realTarget(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
}

/** @param {unknown} err @returns {boolean} another program holds the lock file */
function isHeld(err) {
  const { code = "" } = /** @type {NodeJS.ErrnoException} */ (err);
  // Windows says "not allowed" for a name whose file is just being removed.
  return code === "EEXIST" || (isWindows && ["EPERM", "EACCES", "EBUSY"].includes(code));
}

/**
 * Makes a file beside `target` that only one program can make, so that no other command line
 * writes `target` until it is released. Herdr's window takes no lock: whoever adds to a file it
 * writes too has to read it back.
 * @param {string} target
 * @returns {Promise<{ isOurs: () => boolean, release: () => void }>}
 */
async function takeLock(target) {
  const lock = path.join(path.dirname(target), `.${path.basename(target)}.lock`);
  const mark = crypto.randomUUID();
  const until = process.uptime() * 1000 + LOCK_WAIT_MS;
  const isOurs = () => {
    try {
      return fs.readFileSync(lock, "utf8") === mark;
    } catch {
      return false;
    }
  };
  for (;;) {
    try {
      const handle = fs.openSync(lock, "wx", 0o600);
      try {
        fs.writeFileSync(handle, mark);
      } catch (err) {
        fs.rmSync(lock, { force: true });
        throw err;
      } finally {
        fs.closeSync(handle);
      }
      // One that was taken over as a stale one is somebody else's by now.
      return { isOurs, release: () => isOurs() && fs.rmSync(lock, { force: true }) };
    } catch (err) {
      if (!isHeld(err)) throw err;
      const made = fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
      // The clock may have been moved back since, so a time far ahead is no better than an old one.
      if (made !== undefined && Math.abs(Date.now() - made) > LOCK_STALE_MS) {
        fs.rmSync(lock, { force: true });
        continue;
      }
      if (process.uptime() * 1000 > until) throw new Error(`${path.basename(target)} is in use by another program`);
    }
    const pause = LOCK_LOOK_MIN_MS + Math.random() * LOCK_LOOK_SPREAD_MS;
    await new Promise((resolve) => timers.setTimeout(resolve, pause));
  }
}

export const writeTextFile = hostCall(
  "writeTextFile",
  /**
   * Writes the whole file, and only when it still holds what the caller read. Of several command
   * lines one writes at a time, so that none can pass that check and then lose another's text.
   * @param {string} file
   * @param {string} text
   * @param {string | null} [expected] null when there was no file
   */
  async (file, text, expected = null) => {
    const mustBeAsRead = () => {
      if (readNow(file) !== expected) throw new Error(`${path.basename(file)} changed since it was read`);
    };
    // A settings file that is a link into somebody's own folder stays one.
    const target = realTarget(file);
    const lock = await takeLock(target);
    const made = path.join(path.dirname(target), `.${path.basename(target)}.${crypto.randomUUID()}.tmp`);
    // Nothing is waited for from here on.
    try {
      mustBeAsRead();
      const mode = expected === null ? 0o600 : fs.statSync(target).mode & 0o777;
      const handle = fs.openSync(made, "wx", mode);
      try {
        fs.writeFileSync(handle, text);
        if (!isWindows) fs.fchmodSync(handle, mode);
        fs.fsyncSync(handle);
      } finally {
        fs.closeSync(handle);
      }
      // A disk that stood still may have cost us the lock, and Herdr's window never asked for it.
      if (!lock.isOurs()) throw new Error(`${path.basename(file)} is in use by another program`);
      mustBeAsRead();
      if (expected === null) takeNewName(made, target);
      else fs.renameSync(made, target);
    } finally {
      fs.rmSync(made, { force: true });
      lock.release();
    }
    return null;
  },
);

// The command line's own questions about paths: Herdr has no such calls, and only cli-run.js asks.

export const absolutePath = hostCall("absolutePath", (/** @type {string} */ from, /** @type {string} */ to) =>
  path.resolve(from, to),
);

export const pathKind = hostCall(
  "pathKind",
  /**
   * @param {string} file
   * @returns {Promise<"folder" | "file" | "other" | "absent">}
   */
  async (file) => {
    try {
      const stat = await fs.promises.stat(file);
      return stat.isDirectory() ? "folder" : stat.isFile() ? "file" : "other";
    } catch {
      return "absent";
    }
  },
);

export const realPath = hostCall(
  "realPath",
  /**
   * @param {string} file
   * @returns {Promise<string | null>}
   */
  (file) => fs.promises.realpath(file).catch(() => null),
);

// ---- Herdr ----

/**
 * Starts `herdr-app`, which finds the window by HERDR_APP_HOME. It is never asked twice: a call
 * that ran out of time may have been carried out.
 * @param {string[]} args
 * @param {number} timeout
 * @returns {Promise<{ ok: boolean, code: number, stdout: string, stderr: string, timedOut: boolean }>}
 */
async function askHerdr(args, timeout) {
  try {
    const ended = await exec("herdr-app", args, { timeout });
    return { ok: ended.code === 0, ...ended, timedOut: false };
  } catch (err) {
    const stderr = String(/** @type {Error} */ (err)?.message ?? err);
    return { ok: false, code: -1, stdout: "", stderr, timedOut: /timed out/.test(stderr) };
  }
}

export const refreshSpaces = hostCall(
  "refreshSpaces",
  /** @returns {Promise<{ ok: boolean, spaces: any[], error: string | null }>} */
  async () => {
    const { ok, stdout, stderr } = await askHerdr(["ls"], LS_TIMEOUT_MS);
    try {
      const { spaces: open, error } = JSON.parse(stdout);
      if (ok && Array.isArray(open)) {
        knownSpaces = open;
        return { ok: true, spaces: open, error: null };
      }
      if (typeof error === "string") return { ok: false, spaces: [], error };
    } catch {}
    return { ok: false, spaces: [], error: stderr.trim() || "Herdr did not say which spaces are open." };
  },
);

/** The spaces as they were at the last refreshSpaces(). */
export const spaces = hostCall("spaces", () => knownSpaces);

export const runHerdrDo = hostCall(
  "runHerdrDo",
  /**
   * @param {string} command
   * @param {Record<string, unknown> | string} [args] an object, or the JSON it makes
   * @param {{ timeout?: number }} [how]
   */
  (command, args = {}, { timeout = DO_TIMEOUT_MS } = {}) =>
    askHerdr(["do", command, typeof args === "string" ? args : JSON.stringify(args)], timeout),
);

export const run = hostCall("run", (/** @type {string} */ command, /** @type {any} */ args) =>
  runHerdrDo(command, args),
);

// ---- The agents ----

// Looks in the PATH a login shell has there, as Herdr does for the sessions it starts.
const FIND_THERE = 'for bin do command -v "$bin" >/dev/null 2>&1 && printf "%s\\n" "$bin"; done; exit 0';

/** @returns {Promise<Record<string, any>>} what the person changed in Herdr's table of programs */
async function ownPrograms() {
  try {
    const { programs } = JSON.parse((await readTextFile(path.join(appHome(), "programs.json"))) ?? "{}");
    return programs && typeof programs === "object" && !Array.isArray(programs) ? programs : {};
  } catch {
    // Herdr goes on with its built-in table when the file is damaged, and so does this.
    return {};
  }
}

/** @param {unknown} line */
const isLaunchLine = (line) =>
  Array.isArray(line) && line.length > 0 && line.every((part) => typeof part === "string" && part !== "");

export const knownAgents = hostCall(
  "knownAgents",
  /**
   * The agents people can start, and whether each is installed.
   * @param {{ on?: string | null }} [how]
   */
  async ({ on = null } = {}) => {
    const own = new Map(Object.entries(await ownPrograms()));
    const table = BUILTIN_HARNESSES.map(({ id, label, icon, tint, binary }) => ({
      key: id,
      name: label,
      icon,
      tint,
      run: [binary],
    }));
    const listed = new Set(table.map(({ key }) => key));
    const agents = [
      ...table.map((agent) => ({ ...agent, ...own.get(agent.key) })),
      ...[...own].filter(([key]) => !listed.has(key)).map(([key, entry]) => ({ name: key, ...entry, key })),
    ].filter((agent) => isLaunchLine(agent.run));

    const bins = [...new Set(agents.map((agent) => agent.run[0]))];
    /** @type {Set<string>} */
    let found;
    if (on) {
      const { code, stdout, stderr } = await exec("sh", ["-lc", FIND_THERE, "sh", ...bins], { on, timeout: 10_000 });
      if (code !== 0) throw new Error(stderr.trim() || `could not look for agents on ${on}`);
      found = new Set(stdout.split(/\r?\n/));
    } else found = new Set(bins.filter((bin) => findProgram(bin) !== null));
    return agents.map((agent) => ({ ...agent, installed: found.has(agent.run[0]) }));
  },
);

// ---- What the window would show or remember ----

/**
 * From now on, what the modules would say in a toast is added to this list. It is never printed
 * from here: standard output holds the command's answer alone.
 * @param {string[] | null} list
 */
export function collectWarnings(list) {
  warningSink = list;
}

export const notify = hostCall(
  "notify",
  /** @param {{ title?: string, body?: string, level?: string } | null} toast */
  (toast) => {
    const text = [toast?.title, toast?.body].filter(Boolean).join(": ");
    if (text) warningSink?.push(text);
    return null;
  },
);

export const shared = hostCall("shared", (/** @type {string} */ key) => sharedEntries.get(key));
export const setShared = hostCall("setShared", (/** @type {string} */ key, /** @type {unknown} */ value) => {
  sharedEntries.set(key, value);
  return null;
});
