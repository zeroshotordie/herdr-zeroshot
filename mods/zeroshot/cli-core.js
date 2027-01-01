// The contract of the command line (D106, D107): which flags there are, where a launch goes, what
// is handed to `herdr-app do`, and what is printed. Every flag, exit code and JSON field here is one
// that scripts come to rely on: one may be added, none may change or go.
// Pure ES module (zero "herdr", Node or UI imports): cli-run.js does the work.

import { DISPLAY_NAME, MOD_SLUG } from "./brand.js";
import { cleanLabel, EFFORT_LEVELS, LAUNCH_MODES, normalizeHarnessId, utf8Bytes } from "./catalog.js";
import { toastReason } from "./rewrite-pipeline.js";

export const CLI_SCHEMA_VERSION = 1;
/** Done; failed while running; refused before anything was done. */
export const CLI_EXIT = Object.freeze({ OK: 0, RUNTIME: 1, REFUSED: 2 });
export const CLI_STDIN_MAX_BYTES = 512 * 1024;
export const CLI_STDIN_TIMEOUT_MS = 5000;
/** Linux takes 128 KB in one argument, Windows about 32,000 characters in a whole command line. */
export const CLI_HERDR_DO_MAX_BYTES_POSIX = 120 * 1024;
export const CLI_HERDR_DO_MAX_BYTES_WINDOWS = 28 * 1024;

const ATTACH_MAX = 8;
const VALUE_MAX_CHARS = 4096;
const TIMEOUT_MIN_SEC = 5;
const TIMEOUT_MAX_SEC = 120;
const TIMEOUT_DEFAULT_SEC = 75;
const AGENT_ID = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const MODEL_ID = /^[a-z0-9][a-z0-9._:+@/-]{0,95}$/i;
// What `herdr-app do pane.focus --terminal` is given: it ends up in a line people paste in a shell.
const TERMINAL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;

const EFFORTS = EFFORT_LEVELS.map((level) => level.id);
const MODES = LAUNCH_MODES.map((mode) => mode.id);

/**
 * Herdr's word for a platform. Passed on as Node says it, Windows would be taken for a system
 * where learning and usage checks run.
 * @param {unknown} nodePlatform what Node's process.platform says
 * @returns {"macos" | "windows" | "linux"}
 */
export function herdrPlatform(nodePlatform) {
  if (nodePlatform === "darwin") return "macos";
  return nodePlatform === "win32" ? "windows" : "linux";
}

// ---- Arguments ----

/**
 * What the command line asks for. A text that was not given is null.
 * @typedef {object} CliOptions
 * @property {boolean} help
 * @property {boolean} version
 * @property {boolean} dryRun
 * @property {boolean} rewrite with `dryRun`, run the rewrite all the same
 * @property {boolean} json
 * @property {boolean} save save the text and launch nothing
 * @property {string | null} agent the agent's id as the catalog spells it, or "auto"
 * @property {string | null} model
 * @property {string | null} effort
 * @property {string | null} mode
 * @property {string | null} folder
 * @property {string | null} space an id or a name
 * @property {string | null} newSpace
 * @property {string | null} machine
 * @property {string[]} attach
 * @property {boolean} focus false unless asked for
 * @property {boolean} noYolo
 * @property {boolean} noQuota
 * @property {boolean | null} autoPlace true for --auto-place, false for --no-auto-place, else null
 * @property {number} timeoutSec
 * @property {string} prompt the words that are no flag, with a space between them
 * @property {boolean} readStdin the prompt was given as "-"
 */

/**
 * @typedef {object} CliParse
 * @property {boolean} ok
 * @property {number} exitCode
 * @property {string | null} error
 * @property {CliOptions | null} opts null when refused
 */

/** @returns {CliOptions} */
const noOptions = () => ({
  help: false,
  version: false,
  dryRun: false,
  rewrite: false,
  json: false,
  save: false,
  agent: null,
  model: null,
  effort: null,
  mode: null,
  folder: null,
  space: null,
  newSpace: null,
  machine: null,
  attach: [],
  focus: false,
  noYolo: false,
  noQuota: false,
  autoPlace: null,
  timeoutSec: TIMEOUT_DEFAULT_SEC,
  prompt: "",
  readStdin: false,
});

/** @type {Map<string, Partial<CliOptions>>} */
const SWITCHES = new Map([
  ["--help", { help: true }],
  ["--version", { version: true }],
  ["--dry-run", { dryRun: true }],
  ["--rewrite", { rewrite: true }],
  ["--json", { json: true }],
  ["--save", { save: true }],
  ["--focus", { focus: true }],
  ["--background", { focus: false }],
  ["--no-yolo", { noYolo: true }],
  ["--no-quota", { noQuota: true }],
  ["--auto-place", { autoPlace: true }],
  ["--no-auto-place", { autoPlace: false }],
]);
const SHORT = new Map([
  ["-h", "--help"],
  ["-V", "--version"],
]);

/**
 * @param {string[]} known
 * @returns {(value: string) => string | null}
 */
const oneOf = (known) => (value) => (known.includes(value) ? null : `must be one of ${known.join(", ")}`);
/** @param {string} value */
const anyText = (value) => (value.trim() ? null : "needs a value");

/** @param {string} value */
const secondsProblem = (value) =>
  /^\d{1,3}(?:\.\d{1,3})?$/.test(value) && Number(value) >= TIMEOUT_MIN_SEC && Number(value) <= TIMEOUT_MAX_SEC
    ? null
    : `needs seconds from ${TIMEOUT_MIN_SEC} to ${TIMEOUT_MAX_SEC}`;

/**
 * A flag that takes a value: the option it sets, what is wrong with a value or null, and how the
 * value is kept when not as it was typed.
 * @typedef {object} ValueFlag
 * @property {string} option
 * @property {(value: string) => string | null} problem
 * @property {(value: string) => unknown} [keep]
 */

/** @type {[string, ValueFlag][]} */
const VALUE_FLAGS = [
  [
    "--agent",
    {
      option: "agent",
      problem: (value) => (AGENT_ID.test(normalizeHarnessId(value)) ? null : "needs an agent's id, such as claude"),
      keep: normalizeHarnessId,
    },
  ],
  [
    "--model",
    { option: "model", problem: (value) => (MODEL_ID.test(value) ? null : "needs a model's id, such as sonnet") },
  ],
  ["--effort", { option: "effort", problem: oneOf(EFFORTS) }],
  ["--mode", { option: "mode", problem: oneOf(MODES) }],
  ["--folder", { option: "folder", problem: anyText }],
  ["--space", { option: "space", problem: anyText }],
  [
    "--new-space",
    { option: "newSpace", problem: (value) => (cleanLabel(value) ? null : "needs a name"), keep: cleanLabel },
  ],
  ["--machine", { option: "machine", problem: anyText }],
  ["--attach", { option: "attach", problem: anyText }],
  ["--timeout", { option: "timeoutSec", problem: secondsProblem, keep: (value) => Number(value) }],
];
const VALUES = new Map(VALUE_FLAGS);

const EXCLUSIVE = [
  ["--space", "--new-space"],
  ["--focus", "--background"],
  ["--auto-place", "--no-auto-place"],
];

/**
 * What was typed, as it can be repeated in a message: one line, and not all of a long text.
 * @param {string} text
 */
const quoted = (text) => JSON.stringify(text.length > 40 ? `${text.slice(0, 40)}…` : text);

/**
 * Reads the arguments. Anything unclear is refused before something is launched on a guess.
 * @param {unknown} argv the arguments after the script's own name
 * @returns {CliParse}
 */
export function parseCliArgs(argv) {
  /**
   * @param {string} error
   * @returns {CliParse}
   */
  const refused = (error) => ({ ok: false, exitCode: CLI_EXIT.REFUSED, error, opts: null });
  const given = (Array.isArray(argv) ? argv : []).map((arg) => String(arg));
  const opts = noOptions();
  /** @type {string[]} */
  const words = [];
  /** @type {Set<string>} */
  const seen = new Set();

  for (let i = 0; i < given.length; i++) {
    const arg = given[i];
    if (arg === "--") {
      words.push(...given.slice(i + 1));
      break;
    }
    if (arg === "-") {
      opts.readStdin = true;
      continue;
    }
    if (!arg.startsWith("-")) {
      words.push(arg);
      continue;
    }
    const equals = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const typed = equals === -1 ? arg : arg.slice(0, equals);
    const name = SHORT.get(typed) ?? typed;
    const flip = SWITCHES.get(name);
    const taker = VALUES.get(name);
    if (flip) {
      if (equals !== -1) return refused(`${name} takes no value.`);
      Object.assign(opts, flip);
      seen.add(name);
      continue;
    }
    if (!taker) {
      // A prompt that starts with a dash ends up here, and what is printed ends up in logs.
      const [word] = typed.split(/\s/, 1);
      return refused(`Unknown option ${quoted(word)}. Put -- before a prompt that starts with a dash.`);
    }
    if (name !== "--attach" && seen.has(name)) return refused(`${name} was given twice.`);
    seen.add(name);
    let value = arg.slice(equals + 1);
    if (equals === -1) {
      i += 1;
      // A flag where a value belongs means that the value was forgotten.
      if (i >= given.length || given[i].startsWith("-")) return refused(`${name} needs a value.`);
      value = given[i];
    }
    if (/[\0\r\n]/.test(value) || value.length > VALUE_MAX_CHARS) return refused(`${name} needs one short line.`);
    const problem = taker.problem(value);
    if (problem) return refused(`${name} ${problem}.`);
    if (taker.option === "attach") opts.attach.push(value);
    else Object.assign(opts, { [taker.option]: taker.keep ? taker.keep(value) : value });
  }

  for (const [one, other] of EXCLUSIVE) {
    if (seen.has(one) && seen.has(other)) return refused(`${one} and ${other} cannot be used together.`);
  }
  if (opts.attach.length > ATTACH_MAX) return refused(`--attach can be given ${ATTACH_MAX} times at most.`);
  if (opts.readStdin && words.length > 0) return refused("Give the prompt as text or as -, not both.");
  opts.prompt = words.join(" ");
  return { ok: true, exitCode: CLI_EXIT.OK, error: null, opts };
}

// ---- Where it goes ----

/**
 * An open space as `herdr-app ls` lists it, with `realFolder` where its real path was looked up.
 * @typedef {object} OpenSpace
 * @property {string} id
 * @property {string} [name]
 * @property {string | null} [folder]
 * @property {string | null} [realFolder]
 * @property {string | null} [machine]
 * @property {boolean} [active]
 * @property {{ id?: string, name?: string, terminals?: { terminal?: string }[] }[]} [tabs]
 */

/**
 * The target fields of a job, as the dialog names them.
 * @typedef {object} CliTarget
 * @property {string | null} spaceId
 * @property {string} spaceName
 * @property {string | null} machine
 * @property {string} folder "" for the paired machine's own starting folder
 * @property {boolean} createNewSpace
 * @property {string | null} newSpaceName
 * @property {"hand" | "start"} targetOrigin "hand" when a flag says where: nothing moves it then
 * @property {string[]} existingTabNames
 */

/**
 * @typedef {object} CliTargetAnswer
 * @property {boolean} ok
 * @property {number} exitCode
 * @property {string | null} error
 * @property {CliTarget | null} target null when refused
 */

/** @param {string} path */
const isWindowsPath = (path) => /^(?:[a-z]:[\\/]|\\\\)/i.test(path);
/** @param {string} path */
const isAbsolute = (path) => path.startsWith("/") || isWindowsPath(path);

/**
 * A folder on this computer with the home folder in the place of its leading "~". Shells fill that
 * in for `--folder ~/x`, and most of them not for `--folder=~/x`.
 * @param {string} folder
 * @param {string | null | undefined} home
 * @returns {string}
 */
export function expandHome(folder, home) {
  if (!home) return folder;
  const leading = isWindowsPath(home) ? /^~(?=$|[\\/])/ : /^~(?=$|\/)/;
  return folder.replace(leading, () => home.replace(/[\\/]+$/, ""));
}

/**
 * A folder as an absolute path without "." and "..". Whether it is there is for the caller to see.
 * @param {string} folder
 * @param {string} cwd
 * @returns {string}
 */
function absoluteFolder(folder, cwd) {
  const whole = isAbsolute(folder) ? folder : `${cwd}/${folder}`;
  const windows = isWindowsPath(whole);
  const slashed = windows ? whole.replaceAll("\\", "/") : whole;
  const root = /^(?:[a-z]:\/|\/\/[^/]+\/[^/]+\/?|\/)/i.exec(slashed)?.[0] ?? "";
  /** @type {string[]} */
  const parts = [];
  for (const part of slashed.slice(root.length).split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  const gap = parts.length > 0 && !root.endsWith("/") ? "/" : "";
  const path = `${root}${gap}${parts.join("/")}`;
  return windows ? path.replaceAll("/", "\\") : path;
}

/**
 * A path as two paths are compared: without its last slash and, on Windows, without regard to
 * capitals or to which slash was typed.
 * @param {string | null | undefined} path
 * @returns {string}
 */
function pathKey(path) {
  const text = String(path ?? "");
  const same = isWindowsPath(text) ? text.replaceAll("\\", "/").toLowerCase() : text;
  return same.replace(/\/+$/, "");
}

/**
 * The open space on this computer a folder belongs to: the one that stands there, else the nearest
 * one around it. A space at the home folder or at the root of the disk is around everything, so it
 * counts only for its own folder.
 * @param {OpenSpace[]} local
 * @param {string} folder
 * @param {string | null} home
 * @returns {OpenSpace | null}
 */
function spaceAround(local, folder, home) {
  const key = pathKey(folder);
  /** @type {{ space: OpenSpace, length: number } | null} */
  let best = null;
  for (const space of local) {
    for (const at of [space.folder, space.realFolder]) {
      if (!at) continue;
      const root = pathKey(at);
      const around = root !== "" && root !== pathKey(home) && key.startsWith(`${root}/`);
      if (root !== key && !around) continue;
      const nearer = !best || root.length > best.length || (root.length === best.length && space.active === true);
      if (nearer) best = { space, length: root.length };
    }
  }
  return best?.space ?? null;
}

/**
 * Where a launch goes. A flag decides; without one it is the folder the command was run in, in the
 * open space that folder belongs to, or in a new one.
 * @param {object} input
 * @param {Partial<CliOptions>} input.cliOpts
 * @param {string} input.cwd
 * @param {OpenSpace[] | null} [input.openSpaces] null when Herdr could not say
 * @param {string | null} [input.home]
 * @returns {CliTargetAnswer}
 */
export function resolveCliTarget({ cliOpts, cwd, openSpaces = [], home = null }) {
  /**
   * @param {string} error
   * @returns {CliTargetAnswer}
   */
  const refused = (error) => ({ ok: false, exitCode: CLI_EXIT.REFUSED, error, target: null });
  const { space: wanted = null, newSpace = null, machine = null, folder = null } = cliOpts ?? {};
  const spaces = (Array.isArray(openSpaces) ? openSpaces : []).filter((space) => typeof space?.id === "string");
  /**
   * @param {OpenSpace | null} space null for a new one
   * @param {string} at
   * @returns {CliTargetAnswer}
   */
  const going = (space, at) => ({
    ok: true,
    exitCode: CLI_EXIT.OK,
    error: null,
    target: {
      spaceId: space?.id ?? null,
      spaceName: cleanLabel(space ? space.name : newSpace),
      machine: (space ? space.machine : machine) ?? null,
      folder: at,
      createNewSpace: !space,
      newSpaceName: space ? null : newSpace,
      targetOrigin: wanted || newSpace || machine || folder ? "hand" : "start",
      existingTabNames: (space?.tabs ?? []).map((tab) => tab?.name).filter((name) => typeof name === "string" && name),
    },
  });

  /** @type {OpenSpace | null} */
  let named = null;
  if (wanted) {
    const byId = spaces.filter((space) => space.id === wanted);
    const byName = spaces.filter((space) => space.name === wanted);
    const byAnyCase = spaces.filter((space) => space.name?.toLowerCase() === wanted.toLowerCase());
    const found = [byId, byName, byAnyCase].find((list) => list.length > 0) ?? [];
    if (found.length === 0) return refused(`No open space is called ${quoted(wanted)}.`);
    if (found.length > 1) return refused(`${found.length} open spaces are called ${quoted(wanted)}: use its id.`);
    named = found[0];
    if (machine && machine !== named.machine)
      return refused(`The space ${quoted(wanted)} is not on ${quoted(machine)}.`);
  }

  const remote = named ? Boolean(named.machine) : Boolean(machine);
  // The folder this command was run in says nothing about another machine.
  if (remote && folder && !isAbsolute(folder) && !/^~(?:\/|$)/.test(folder)) {
    return refused("On a paired machine --folder needs the whole path.");
  }
  const at = folder ? (remote ? folder : absoluteFolder(expandHome(folder, home), cwd)) : null;
  if (named) return going(named, at ?? named.folder ?? "");
  if (remote) return going(null, at ?? "");
  const here = at ?? cwd;
  if (newSpace) return going(null, here);
  return going(
    spaceAround(
      spaces.filter((space) => !space.machine),
      here,
      home,
    ),
    here,
  );
}

// ---- Herdr ----

/**
 * @typedef {object} HerdrDoArgs
 * @property {boolean} ok
 * @property {number} exitCode
 * @property {string | null} error
 * @property {string[] | null} args what herdr-app is started with; null when refused
 */

/**
 * The call that opens the tab or the space. It is measured first: too long for one argument, it
 * would fail after everything else was done.
 * @param {object} input
 * @param {Partial<CliTarget> & { focusOnLaunch?: boolean }} input.job
 * @param {string} input.tabTitle
 * @param {Pick<import("./catalog.js").LaunchCommand, "argv" | "task" | "usesTaskField">} input.launch
 * @param {string | null} [input.platform] of this computer: "macos", "linux" or "windows"
 * @returns {HerdrDoArgs}
 */
export function buildHerdrDoArgs({ job, tabTitle, launch, platform = null }) {
  const title = cleanLabel(tabTitle) || DISPLAY_NAME;
  const newSpace = Boolean(job.createNewSpace || !job.spaceId);
  /** @type {Record<string, unknown>} */
  const payload = newSpace
    ? { name: cleanLabel(job.newSpaceName) || title, tab: title, argv: launch.argv }
    : { space: job.spaceId, name: title, argv: launch.argv };
  // A script that says nothing about it does not take the window over (D108).
  payload.focus = job.focusOnLaunch === true;
  if (job.folder) payload.folder = job.folder;
  if (newSpace && job.machine) payload.machine = job.machine;
  if (launch.usesTaskField && launch.task) payload.task = launch.task;

  const json = JSON.stringify(payload);
  const windows = platform === "windows";
  // Windows takes one command line, in which each quote, and each backslash before one, is doubled.
  const size = utf8Bytes(windows ? json.replace(/(\\*)"/g, '$1$1\\"') : json);
  if (size > (windows ? CLI_HERDR_DO_MAX_BYTES_WINDOWS : CLI_HERDR_DO_MAX_BYTES_POSIX)) {
    const error = "The prompt is too long to hand to Herdr. Attach the long part as a file instead.";
    return { ok: false, exitCode: CLI_EXIT.REFUSED, error, args: null };
  }
  return {
    ok: true,
    exitCode: CLI_EXIT.OK,
    error: null,
    args: ["do", newSpace ? "space.new" : "tab.new", json],
  };
}

/**
 * @param {unknown} text
 * @returns {Record<string, unknown> | null} the object in a program's output, if that is what it is
 */
function jsonObject(text) {
  try {
    const value = JSON.parse(String(text ?? ""));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
const safeId = (value) => (typeof value === "string" && TERMINAL_ID.test(value) ? value : null);

/**
 * What `herdr-app do` answered. Herdr promises the terminal and not the space or the tab: those are
 * in `herdr-app ls`, see locateTerminalInSpaces(). A call that went well but whose answer cannot be
 * read did open the tab. It is no failure: a script that tried again would start a second agent.
 * @param {unknown} stdout
 * @param {unknown} stderr
 * @param {unknown} exitCode
 * @returns {{ ok: boolean, terminal: string | null, spaceId: string | null, tabId: string | null, error: string | null }}
 */
export function parseHerdrDoResult(stdout, stderr, exitCode) {
  const answer = jsonObject(stdout);
  const complaint = answer?.error ?? jsonObject(stderr)?.error ?? null;
  if (exitCode !== 0 || answer?.error) {
    const said = typeof complaint === "string" ? complaint : String(stderr ?? "");
    const error = toastReason(said) || "Herdr did not open the tab.";
    return { ok: false, terminal: null, spaceId: null, tabId: null, error };
  }
  return {
    ok: true,
    terminal: safeId(answer?.terminal),
    spaceId: safeId(answer?.spaceId ?? answer?.space),
    tabId: safeId(answer?.tabId ?? answer?.tab),
    error: null,
  };
}

/**
 * @param {OpenSpace[] | null | undefined} openSpaces
 * @param {unknown} terminalId
 * @returns {{ spaceId: string, tabId: string | null, spaceName: string } | null} where that terminal is
 */
export function locateTerminalInSpaces(openSpaces, terminalId) {
  if (typeof terminalId !== "string" || !terminalId || !Array.isArray(openSpaces)) return null;
  for (const space of openSpaces) {
    for (const tab of space?.tabs ?? []) {
      if (!(tab?.terminals ?? []).some((one) => one?.terminal === terminalId)) continue;
      return { spaceId: space.id, tabId: tab.id ?? null, spaceName: cleanLabel(space.name) };
    }
  }
  return null;
}

// ---- What is printed ----

/** @typedef {{ name: string, folder: string }} CliPlace */

/**
 * What a run came to. Whatever is left out is printed as null, false or an empty list.
 * @typedef {object} CliResult
 * @property {boolean} ok
 * @property {number} [exitCode]
 * @property {string | null} [error]
 * @property {"launch" | "dry-run" | "save"} [action]
 * @property {boolean} [dryRun]
 * @property {string | null} [agent]
 * @property {string | null} [model]
 * @property {string | null} [effort]
 * @property {string | null} [mode]
 * @property {string | null} [machine]
 * @property {string | null} [folder]
 * @property {string | null} [spaceId]
 * @property {string | null} [spaceName]
 * @property {string | null} [tabId]
 * @property {string | null} [tabTitle]
 * @property {string | null} [terminal]
 * @property {CliPlace | null} [place] set only when the text moved the launch to another place
 * @property {CliPlace | null} [placeSuggestion] a place the text may mean; the launch stayed
 * @property {boolean} [rewriteNeeded]
 * @property {boolean} [usedRewrite]
 * @property {string | null} [rewriteFailure]
 * @property {string | null} [quotaSwitchedFrom]
 * @property {string | null} [quotaWarning]
 * @property {string | null} [savedTo] the notes file, or the program the text was handed to
 * @property {string[]} [warnings]
 * @property {string | null} [finalPrompt] printed for a dry run only
 */

/** @param {unknown} value */
const textOrNull = (value) => (typeof value === "string" && value ? value : null);

/**
 * @param {CliPlace | null | undefined} place
 * @returns {CliPlace | null}
 */
const placeOrNull = (place) => (place ? { name: String(place.name ?? ""), folder: String(place.folder ?? "") } : null);

/**
 * A text on one line, with nothing in it that a terminal would act on.
 * @param {unknown} text
 */
const oneLine = (text) =>
  String(text ?? "")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the pattern is there to find control characters
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, " ")
    .trim();

/** @param {CliPlace} place */
const placeLine = ({ name, folder }) => oneLine(`${name} (${folder})`);

/**
 * The output of a run, with a line break at its end. Each field is named here, so nothing else a
 * result carries is printed. The prompt is printed for a dry run alone: what a real launch prints
 * ends up in the logs of whatever started it.
 * @param {CliResult} result
 * @param {{ json?: boolean }} [how]
 * @returns {string}
 */
export function formatCliOutput(result, { json = false } = {}) {
  const dryRun = result.dryRun === true;
  const terminal = safeId(result.terminal);
  const report = {
    schema: CLI_SCHEMA_VERSION,
    ok: result.ok === true,
    exitCode: result.exitCode ?? (result.ok === true ? CLI_EXIT.OK : CLI_EXIT.RUNTIME),
    error: textOrNull(result.error),
    action: result.action ?? (dryRun ? "dry-run" : "launch"),
    dryRun,
    agent: textOrNull(result.agent),
    model: textOrNull(result.model),
    effort: textOrNull(result.effort),
    mode: textOrNull(result.mode),
    machine: textOrNull(result.machine),
    folder: textOrNull(result.folder),
    spaceId: textOrNull(result.spaceId),
    spaceName: textOrNull(result.spaceName),
    tabId: textOrNull(result.tabId),
    tabTitle: textOrNull(result.tabTitle),
    terminal,
    focusCommand: terminal ? `herdr-app do pane.focus --terminal ${terminal}` : null,
    place: placeOrNull(result.place),
    placeSuggestion: placeOrNull(result.placeSuggestion),
    rewriteNeeded: result.rewriteNeeded === true,
    usedRewrite: result.usedRewrite === true,
    rewriteFailure: textOrNull(result.rewriteFailure),
    quotaSwitchedFrom: textOrNull(result.quotaSwitchedFrom),
    quotaWarning: textOrNull(result.quotaWarning),
    savedTo: textOrNull(result.savedTo),
    warnings: (Array.isArray(result.warnings) ? result.warnings : []).map((warning) => String(warning)),
    ...(dryRun ? { finalPrompt: String(result.finalPrompt ?? "") } : {}),
  };
  if (json) return `${JSON.stringify(report)}\n`;

  /** @type {[string, unknown][]} */
  const rows = [
    // First, since nobody was shown it before the agent started.
    ["Place", report.place && placeLine(report.place)],
    ["Error", report.ok ? null : (report.error ?? "Something went wrong.")],
    ["Saved to", report.savedTo],
    ["Agent", report.agent],
    ["Model", report.model],
    ["Effort", report.effort],
    ["Machine", report.machine],
    ["Folder", report.folder],
    ["Space", report.spaceName ?? report.spaceId],
    ["Tab", report.tabTitle ?? report.tabId],
    ["Terminal", report.terminal],
    ["Focus", report.focusCommand],
    ["Could also be meant for", report.placeSuggestion && placeLine(report.placeSuggestion)],
    ["Switched from", report.quotaSwitchedFrom],
    ["Quota", report.quotaWarning],
    ["Not rewritten", report.rewriteFailure],
    ...report.warnings.map((warning) => /** @type {[string, unknown]} */ (["Warning", warning])),
    ["Dry run", dryRun ? "nothing was launched" : null],
  ];
  const lines = rows.filter(([, value]) => value).map(([name, value]) => `${name}: ${oneLine(value)}`);
  if (dryRun && report.finalPrompt) lines.push("", report.finalPrompt);
  return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}

export const CLI_USAGE = `${DISPLAY_NAME}: start an agent on a prompt, from a script.

Usage:
  node <mod folder>/cli.mjs [options] [--] <prompt>
  node <mod folder>/cli.mjs [options] -          read the prompt from standard input

The mod folder is mods/${MOD_SLUG} in Herdr's own folder. Herdr has to be running. The agent, the
model and the effort are picked as in the ${DISPLAY_NAME} window unless you name them.

What it does:
      --dry-run           print the plan and the prompt, launch nothing
      --rewrite           with --dry-run, run the rewrite too
      --save              save the text without launching, as set up in Settings
      --json              print one JSON object
      --timeout <sec>     longest wait, ${TIMEOUT_MIN_SEC} to ${TIMEOUT_MAX_SEC} (default ${TIMEOUT_DEFAULT_SEC})
  -h, --help              print this text
  -V, --version           print the version

Who does it:
      --agent <id>        the agent, such as claude or codex
      --model <id>        the model
      --effort <level>    ${EFFORTS.join(", ")}
      --mode <mode>       ${MODES.join(", ")}
      --no-yolo           keep the agent's permission questions for this launch
      --no-quota          do not check how much quota is left

Where it goes (by default the folder you run it in):
      --folder <path>     the folder the agent starts in
      --space <id|name>   an open space
      --new-space <name>  a new space
      --machine <name>    a paired machine
      --auto-place        let a place named anywhere in the prompt move the launch
      --no-auto-place     do not even move to a place the prompt starts with
      --attach <path>     add a file, ${ATTACH_MAX} at most; a picture can be launched or saved without
                          any text
      --focus             show the new tab
      --background        leave the window as it is (default)

Exit codes: ${CLI_EXIT.OK} done, ${CLI_EXIT.RUNTIME} failed while running, ${CLI_EXIT.REFUSED} refused before anything was done.
`;
