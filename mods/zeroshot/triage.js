// Herdr execution adapter: connects the ZeroShot v2 flipped pipeline (Flagship Translator ->
// Final Jev/Local Route) to authenticated local CLIs, Herdr's tab.new / space.new commands,
// privacy-safe routing history, and toast notifications.

import { checking, exec, home, notify, run, spaces, window as win } from "herdr";
import { DISPLAY_NAME } from "./brand.js";
import {
  acceptRewriteFolder,
  buildClaudeStreamJsonParts,
  buildLaunchCommand,
  buildTranslatorCommand,
  cleanLabel,
  formatEffortBadge,
  harnessById,
  normalizeLaunchMode,
  REWRITE_AGENT_IDS,
  REWRITE_AGENT_LABELS,
  REWRITE_BASE_NAME,
  REWRITE_FOLDER_BASE_NOT_PRIVATE,
  REWRITE_FOLDER_NO_HOME,
  REWRITE_TEMP_FILES,
  rewriteFolderCommand,
  rewriteFolderRemoval,
} from "./catalog.js";
import { resolveDecisionChain } from "./decision-core.js";
import { resolveSlotModelForHarness } from "./discovery-core.js";
import { appendRoutingHistory } from "./history.js";
import { queryDecisionInterrogation, queryDecisionRouting, queryJevInterrogation, queryJevRouting } from "./jev.js";
import { LEARN_LIMITS } from "./learn-core.js";
import { activeRateLimitCooldown, classifyTranslatorRateLimit, recordRateLimitCooldown } from "./quota.js";
import {
  extractStructured,
  parseJsonLoose,
  parseStreamJsonResult,
  REWRITE_IMAGE_LIMITS,
  REWRITE_SCHEMA,
  registerHomePath,
  sanitizeForNetwork,
  TRANSLATOR_SYSTEM_PROMPT,
  uniqueTabTitle,
} from "./rewrite-core.js";
import { REWRITE_MIN_STEP_MS, runLaunchPipeline, toastReason } from "./rewrite-pipeline.js";
import { hasLaunchableText } from "./save-core.js";

// How a rejected host call reads when the program ran past its limit: the host says "took longer
// than 65 s and was stopped", other layers say "timed out".
const RAN_OUT_OF_TIME = /took longer than|timed out/i;
const REFUSED_AN_OPTION = /unknown option|unknown argument|unrecognized option|unexpected argument/i;
const TRANSLATOR_FOLDER_TIMEOUT_MS = 5000;
const NO_TRANSLATOR_FOLDER = "could not make an empty folder to run the rewrite in";
const FOLDER_STEP_TOO_SLOW = "making the folder for the rewrite took longer than 5 s";
const NO_PRIVATE_HOME = "this account's home folder is missing, or other accounts can write to it";
const BASE_NOT_PRIVATE = `${REWRITE_BASE_NAME} in your home folder is not a private folder of this account: move it away and launch again`;
const OUT_OF_TIME = "the rewrite ran out of time";
// Longest a finished launch waits for its history line. A normal write takes milliseconds; the
// bound only stops a stalled disk from holding the caller's overlay open.
const HISTORY_WRITE_WAIT_MS = 2000;

// Ids of the jobs that have opened their tab. This module is loaded once and shared by the dialog
// and every corner runner, and it outlives them, so one submission that reaches the launch twice
// (a second runner for it, a repeated Enter) still opens one tab. Bounded by count: it needs no
// clock and waits for nothing.
const LAUNCHED_JOBS_REMEMBERED = 200;
const launchedJobIds = new Set();

/** True the first time a job id asks, false after that. A job without an id is always let through. */
function claimLaunch(jobId) {
  if (typeof jobId !== "string" || !jobId) return true;
  if (launchedJobIds.has(jobId)) return false;
  launchedJobIds.add(jobId);
  if (launchedJobIds.size > LAUNCHED_JOBS_REMEMBERED) launchedJobIds.delete(launchedJobIds.values().next().value);
  return true;
}

/**
 * Resolves with what `promise` resolved to, or with null when it rejected or `ms` passed first
 * (the timer needs the host `sleep`). Never rejects.
 */
function settleWithin(promise, ms, sleep) {
  const settled = Promise.resolve(promise).catch(() => null);
  if (typeof sleep !== "function") return settled;
  try {
    const timer = Promise.resolve(sleep(ms)).then(
      () => null,
      () => null,
    );
    return Promise.race([settled, timer]);
  } catch {
    return settled;
  }
}

/** @typedef {(ms: number) => Promise<unknown>} HostSleep  the host's wait: over after `ms` */

/**
 * Settles as `work` does, or rejects as out of time once `ms` have passed on the host `sleep`.
 * Herdr is asked to stop a program at its limit, and this is the clock that does not wait for it
 * to: the mod cannot stop a program, so one that outlives its limit runs on and its answer is
 * dropped. With no `sleep`, or one that fails, only the host's limit is left.
 * @param {Promise<any>} work  a call to the host, whose answers are not typed here
 * @param {number} ms
 * @param {HostSleep | null} sleep
 * @returns {Promise<any>}
 */
function endsWithin(work, ms, sleep) {
  if (typeof sleep !== "function") return work;
  let timer;
  try {
    timer = Promise.resolve(sleep(ms));
  } catch {
    return work;
  }
  const timeUp = timer.then(
    () => Promise.reject(Object.assign(new Error(`timed out after ${ms} ms`), { ranOutOfTime: true })),
    () => new Promise(() => {}),
  );
  return Promise.race([work, timeUp]);
}

const isLocalWindows = (machine) => !machine && win()?.platform === "windows";

/**
 * Makes the fresh empty folder a translator CLI starts in, on the machine the CLI runs on.
 * Resolves with `{ folder }`, or with `{ reason }` when there is none. Never rejects.
 *
 * A coding CLI reads settings from the folder it starts in, and in print mode it asks nobody before
 * running the programs those settings name. Started in the person's project, a downloaded
 * repository could run programs as the person. Started here, there is nothing for it to find.
 * @param {string | null} machine  the paired machine the CLI runs on, or none for this computer
 * @param {HostSleep | null} sleep
 * @returns {Promise<{ folder?: string, reason?: string }>}
 */
async function makeTranslatorFolder(machine, sleep) {
  const windows = isLocalWindows(machine);
  let localHome = null;
  let res;
  try {
    // This computer's home is known, so the answer is held to it. A home that cannot be told
    // leaves nothing to hold the answer to.
    if (!machine && !windows) {
      localHome = home();
      if (!localHome) return { reason: NO_TRANSLATOR_FOLDER };
    }
    const { bin, args } = rewriteFolderCommand({ windows });
    const made = exec(bin, args, { on: machine || null, timeout: TRANSLATOR_FOLDER_TIMEOUT_MS });
    res = await endsWithin(made, TRANSLATOR_FOLDER_TIMEOUT_MS, sleep);
  } catch (err) {
    return { reason: RAN_OUT_OF_TIME.test(String(err?.message ?? err)) ? FOLDER_STEP_TOO_SLOW : NO_TRANSLATOR_FOLDER };
  }
  if (res?.code === REWRITE_FOLDER_NO_HOME) return { reason: NO_PRIVATE_HOME };
  if (res?.code === REWRITE_FOLDER_BASE_NOT_PRIVATE) return { reason: BASE_NOT_PRIVATE };
  const folder = res?.code === 0 ? acceptRewriteFolder(res.stdout, { windows, localHome }) : null;
  return folder ? { folder } : { reason: NO_TRANSLATOR_FOLDER };
}

/** Never rejects. `withImages` when pictures were asked for: the mod's own copies may be in it. */
async function removeTranslatorFolder(folder, machine, withImages = false) {
  try {
    const removal = rewriteFolderRemoval(folder, { windows: isLocalWindows(machine), withImages });
    if (removal) await exec(removal.bin, removal.args, { on: machine || null, timeout: TRANSLATOR_FOLDER_TIMEOUT_MS });
  } catch {}
}

// ---- Pictures for the rewrite (D112) ----
//
// A rewrite never sees the person's own file. Each picture is copied once into the rewrite's private
// folder, under a name of ours, and the copy is what is checked, made smaller and sent. So a file
// that changes, or is swapped for a link, between the check and the use changes nothing. The scripts
// below are fixed texts: a path reaches them as an argument and is never part of a command.

const PICTURE_STEP_TIMEOUT_MS = 15000;
// A large photo may be copied whole only where sips can make it smaller.
const PICTURE_COPY_MAX_BYTES = 25 * 1024 * 1024;
const NO_PICTURE_READ = "no attached picture could be read for the rewrite";
// How the services behind Claude Code and Pi word a refusal that is about a picture.
const ABOUT_A_PICTURE = /\b(?:images?|pictures?)\b|image_url|media[_ ]type|multimodal/i;
// Where the typed text starts in what buildTranslatorUserPayload() makes. Without text it is not there.
const TYPED_TEXT_LABEL = "\n\nUser Raw Input:\n";

const PICTURE_COPIES = REWRITE_TEMP_FILES.filter((name) => /^img-\d\.(?!raw$)/.test(name));
const ALL_TEMP_FILES = REWRITE_TEMP_FILES.join(" ");

// $1 the most bytes of one picture, $2 of all, $3 the longest edge in pixels, $4 how many pictures,
// $5 the most bytes to copy where sips can shrink them, or 0 where there is no sips; then the paths.
// Prints the names of the copies that are ready, one a line. sips is given our own names only: it
// has no "--", and a path could read as an option. It sees a file only once its first bytes are
// those of a picture.
const PREPARE_PICTURES = [
  "umask 077",
  "ready=no",
  `trap 'rm -f ${REWRITE_TEMP_FILES.filter((name) => name.endsWith(".raw")).join(" ")}; [ "$ready" = yes ] || rm -f ${ALL_TEMP_FILES}' EXIT`,
  "trap 'exit 143' HUP INT TERM",
  "max=$1; total=$2; edge=$3; most=$4; cap=$1; shrink=no",
  'if [ "$5" -gt 0 ] && command -v sips >/dev/null 2>&1; then shrink=yes; cap=$5; fi',
  "shift 5",
  "kind_of() {",
  '  case $(head -c 12 < "$1" | od -An -v -tx1 | tr -d " \\n") in',
  "    89504e47*) echo png ;;",
  "    ffd8ff*) echo jpg ;;",
  "    47494638*) echo gif ;;",
  "    52494646????????57454250) echo webp ;;",
  "  esac",
  "}",
  'size_of() { wc -c < "$1" | tr -d " "; }',
  'edge_of() { printf "%s\\n" "$seen" | sed -n "s/^ *$1: *\\([0-9][0-9]*\\).*/\\1/p"; }',
  "count=0; sum=0; names=",
  "for p do",
  '  [ "$count" -lt "$most" ] || break',
  "  case $p in /*) ;; *) continue ;; esac",
  '  [ -f "$p" ] && [ ! -L "$p" ] || continue',
  "  raw=img-$count.raw",
  '  head -c "$((cap + 1))" 2>/dev/null < "$p" > "$raw" || { rm -f "$raw"; continue; }',
  '  kind=$(kind_of "$raw"); bytes=$(size_of "$raw"); copy=$raw',
  '  if [ -z "$kind" ] || [ "$bytes" -gt "$cap" ]; then rm -f "$raw"; continue; fi',
  '  if [ "$shrink" = yes ]; then',
  '    seen=$(sips -g pixelWidth -g pixelHeight "$raw" 2>/dev/null)',
  "    long=0",
  "    for side in $(edge_of pixelWidth) $(edge_of pixelHeight); do",
  '      if [ "$side" -gt "$long" ]; then long=$side; fi',
  "    done",
  '    if [ "$bytes" -gt "$max" ] || [ "$long" -gt "$edge" ]; then',
  // -Z also makes a small picture larger, so it is given only for one that is too long.
  '      fit=; if [ "$long" -gt "$edge" ]; then fit="-Z $edge"; fi',
  "      small=img-$count.jpg",
  '      if sips $fit -s format jpeg "$raw" --out "$small" >/dev/null 2>&1 && [ "$(kind_of "$small")" = jpg ]; then',
  '        kind=jpg; copy=$small; bytes=$(size_of "$small")',
  '      else rm -f "$small"; fi',
  "    fi",
  "  fi",
  '  if [ "$bytes" -gt "$max" ] || [ "$((sum + bytes))" -gt "$total" ]; then rm -f "$raw" "$copy"; continue; fi',
  "  file=img-$count.$kind",
  '  if [ "$copy" != "$file" ]; then mv "$copy" "$file" || { rm -f "$copy"; continue; }; fi',
  '  rm -f "$raw"',
  '  names="$names $file"; count=$((count + 1)); sum=$((sum + bytes))',
  "done",
  "ready=yes",
  "printf '%s\\n' $names",
].join("\n");

// The arguments come in pairs: "text" and a piece of the message, or "file" and the name of a copy.
// The base64 goes from one program into the next and the file, never through an argument or a variable.
const WRITE_MESSAGE = [
  "umask 077",
  "written=no",
  `trap '[ "$written" = yes ] || rm -f in.jsonl' EXIT`,
  "trap 'exit 143' HUP INT TERM",
  'while [ "$#" -gt 1 ]; do',
  "  case $1 in",
  "    text) printf '%s' \"$2\" || exit 1 ;;",
  '    file) [ -s "$2" ] || exit 1; base64 < "$2" | tr -d "\\n" || exit 1 ;;',
  "  esac",
  "  shift 2",
  "done > in.jsonl || exit 1",
  "written=yes",
].join("\n");

// Runs the program in "$@" on that message and ends with its exit code. The shell stays, so that the
// copies go with it; told to stop, it stops the program first.
const RUN_ON_MESSAGE = [
  `trap 'rm -f ${ALL_TEMP_FILES}' EXIT`,
  "run=",
  `trap '[ -z "$run" ] || kill "$run" 2>/dev/null; exit 143' HUP INT TERM`,
  '"$@" < in.jsonl &',
  "run=$!",
  'wait "$run"',
  "exit $?",
].join("\n");

/** @param {unknown} path */
const isPlainPath = (path) => typeof path === "string" && path.startsWith("/") && !/[\0\r\n]/.test(path);

/**
 * One fixed script run in the rewrite's folder.
 * @param {string} script
 * @param {string[]} args
 * @param {{ folder: string, timeoutMs: number, sleep: HostSleep | null }} how
 * @returns {Promise<string | null>} what it printed, or null when it failed or took too long
 */
async function runInFolder(script, args, { folder, timeoutMs, sleep }) {
  try {
    const asked = exec("sh", ["-c", script, "sh", ...args], { cwd: folder, timeout: timeoutMs });
    const res = await endsWithin(asked, timeoutMs, sleep);
    return res?.code === 0 ? String(res.stdout ?? "") : null;
  } catch {
    return null;
  }
}

/**
 * Copies the pictures into the rewrite's folder, checks the copies and, for Claude Code, writes the
 * message they go in. What is no picture, a link, too large or not there is left out. Never rejects.
 * @param {string} id the agent that does the rewrite
 * @param {string[]} paths
 * @param {string} payload the text that goes with them
 * @param {{ folder: string, deadline: number, sleep: HostSleep | null }} how
 * @returns {Promise<string[]>} the copies that are ready, by name; none means a rewrite without any
 */
async function preparePictures(id, paths, payload, { folder, deadline, sleep }) {
  const time = () => Math.min(PICTURE_STEP_TIMEOUT_MS, deadline - Date.now() - REWRITE_MIN_STEP_MS);
  const plain = paths.filter(isPlainPath).slice(0, REWRITE_IMAGE_LIMITS.maxImages);
  if (plain.length === 0 || time() <= 0) return [];
  const { maxBytesPerImage, maxTotalBytes, maxEdgePx, maxImages } = REWRITE_IMAGE_LIMITS;
  const shrinkable = win()?.platform === "macos" ? PICTURE_COPY_MAX_BYTES : 0;
  const limits = [maxBytesPerImage, maxTotalBytes, maxEdgePx, maxImages, shrinkable].map(String);
  const printed = await runInFolder(PREPARE_PICTURES, [...limits, ...plain], { folder, timeoutMs: time(), sleep });
  const files = (printed ?? "").split("\n").filter((name) => PICTURE_COPIES.includes(name));
  if (files.length === 0 || id !== "claude") return files;

  const parts = buildClaudeStreamJsonParts(
    payload,
    files.map((file) => ({ file })),
  );
  if (!parts || time() <= 0) return [];
  const pairs = parts.flatMap((part) => ("text" in part ? ["text", part.text] : ["file", part.image]));
  const written = await runInFolder(WRITE_MESSAGE, pairs, { folder, timeoutMs: time(), sleep });
  return written === null ? [] : files;
}

/**
 * Whether the person typed something the rewrite can go by without the pictures.
 * @param {unknown} userPayload
 */
function hasTypedRequest(userPayload) {
  const text = String(userPayload ?? "");
  const at = text.indexOf(TYPED_TEXT_LABEL);
  return at >= 0 && hasLaunchableText(text.slice(at + TYPED_TEXT_LABEL.length));
}

async function runTranslatorCli(
  providerId,
  systemPrompt,
  payload,
  folder,
  model,
  effort,
  machine,
  timeoutMs,
  schema = REWRITE_SCHEMA,
  /** @type {string[]} */ imageFiles = [],
) {
  const spec = buildTranslatorCommand(providerId, {
    systemPrompt,
    payload,
    model,
    effort,
    schema,
    ...(imageFiles.length > 0 ? { imageFiles } : {}),
  });
  if (!spec) throw new Error(`${providerId} cannot do the rewrite`);
  // With pictures Claude Code reads its request from a file and answers one line at a time.
  const streamed = imageFiles.length > 0 && providerId === "claude";
  const call = streamed ? { bin: "sh", args: ["-c", RUN_ON_MESSAGE, "sh", spec.bin, ...spec.args] } : spec;
  /** @param {unknown} stdout */
  const readEnvelope = (stdout) => (streamed ? parseStreamJsonResult(stdout) : parseJsonLoose(stdout));
  /**
   * @param {any} err
   * @param {any} rl what the rate limit check said
   */
  const refusal = (err, rl) => {
    if (rl?.isRateLimit) err.rateLimitInfo = rl;
    else err.pictureRefused = imageFiles.length > 0 && ABOUT_A_PICTURE.test(err.message);
    return err;
  };

  const started = Date.now();
  let res;
  try {
    res = await exec(call.bin, call.args, { cwd: folder, on: machine || null, timeout: timeoutMs });
  } catch (err) {
    // The host rejects when a program cannot start and when it ran past its limit. The caller
    // says which of the two it was.
    const message = String(err?.message ?? err);
    const failure = new Error(message);
    failure.ranOutOfTime = Date.now() - started >= timeoutMs || RAN_OUT_OF_TIME.test(message);
    throw failure;
  }
  const env = readEnvelope(res.stdout);
  if (res.code !== 0) {
    // The stream holds more than the answer, so only its result line is ever quoted.
    const stdout = streamed ? String(env?.result ?? "") : res.stdout;
    const said = ((streamed && stdout) || res.stderr || stdout || `${spec.bin} exited ${res.code}`).trim();
    // Every option is there to keep the rewrite step shut in, so none is dropped for a CLI that
    // does not know it (an older one). The person is told what to do about it instead.
    if (REFUSED_AN_OPTION.test(said)) {
      const { label } = harnessById(providerId);
      throw new Error(`${label} does not know an option the rewrite step needs: update ${label}`);
    }
    const rl = classifyTranslatorRateLimit(providerId, {
      code: res.code,
      stdout: res.stdout,
      stderr: res.stderr,
      env,
    });
    throw refusal(new Error(said), rl);
  }
  if (providerId === "claude" && env?.is_error) {
    const rl = classifyTranslatorRateLimit(providerId, {
      code: res.code,
      stdout: res.stdout,
      stderr: res.stderr,
      env,
    });
    throw refusal(new Error(String(env.result || "Claude Code reported an error")), rl);
  }
  const structured = extractStructured(env);
  if (!structured?.rewritten_prompt) {
    throw new Error(`${spec.bin} returned no rewrite`);
  }
  return structured;
}

/**
 * Runs the rewrite on the one CLI that `translatorSpec` names, on `machine` when one is given.
 * The typed text goes to one company per launch: when that CLI fails or runs past `timeoutMs`,
 * no other is tried, and the caller is handed the plan's word on what the person can do.
 *
 * The host gives no handle on a running program, so a cancel cannot stop the CLI already started:
 * it runs to its end or its limit and the reply is thrown away.
 *
 * The folder step, the CLI and the wait for the folder's removal all end inside `timeoutMs`, on
 * the host `sleep` when one is given.
 *
 * With `imagesForRewrite` the pictures at `imagePaths` go along, as checked copies. When none of them
 * can, or the service turns them down and there is time left, the same program is asked once more
 * with the text alone; a draft that is only pictures has no text to ask with. The answer's
 * `usedImages` is true when the run it speaks of was given at least one.
 */
export async function invokeTranslator(
  {
    systemPrompt,
    userPayload,
    translatorSpec,
    timeoutMs,
    schema = REWRITE_SCHEMA,
    imagesForRewrite = false,
    imagePaths = /** @type {string[]} */ ([]),
  },
  { slots, extraModels, discoveredModels, machine = null, isCancelled, sleep = null },
) {
  if (isCancelled?.()) return { ok: false, error: "Cancelled" };
  try {
    registerHomePath(home());
  } catch {}
  // The last gate before a CLI is started: whatever the plan names, only a listed CLI runs, and
  // only one.
  const id = Array.isArray(translatorSpec?.candidates)
    ? translatorSpec.candidates.find((candidate) => REWRITE_AGENT_IDS.includes(candidate))
    : undefined;
  if (!id) {
    return { ok: false, error: translatorSpec?.reason || `The rewrite needs ${REWRITE_AGENT_LABELS}, signed in` };
  }

  // P1-4: skip calling a rewrite CLI that is already in a live local rate-limit cooldown (D36 preserved).
  if (!machine && activeRateLimitCooldown(id)) {
    const { label } = harnessById(id);
    return {
      ok: false,
      error: `${label} is cooling down after a rate limit`,
      whatToDo: translatorSpec.ifItFails,
    };
  }

  const effort = translatorSpec?.effort || "medium";
  const deadline = Date.now() + timeoutMs;
  const model =
    id === translatorSpec?.harness && translatorSpec?.model
      ? translatorSpec.model
      : resolveSlotModelForHarness("translator", id, { slots, extraModels, discoveredModels });

  // No folder, no rewrite: the project folder is never the fallback.
  const { folder, reason } = await makeTranslatorFolder(machine, sleep);
  if (!folder) return { ok: false, error: reason };

  const withPictures = imagesForRewrite === true && Array.isArray(imagePaths) && imagePaths.length > 0;
  const takesPictures =
    withPictures && !machine && !isLocalWindows(machine) && (id !== "pi" || model?.supportsImages === true);
  /** The copies that go along in the run under way. @type {string[]} */
  let files = [];
  /** @param {number} left */
  const rewrite = (left) => {
    // The rule about pictures is for a rewrite that has some.
    const system = withPictures && files.length === 0 ? TRANSLATOR_SYSTEM_PROMPT : systemPrompt;
    const ran = runTranslatorCli(id, system, userPayload, folder, model, effort, machine, left, schema, files);
    return endsWithin(ran, left, sleep);
  };

  let t0 = Date.now();
  try {
    if (takesPictures) {
      const ready = await preparePictures(id, imagePaths, userPayload, { folder, deadline, sleep });
      if (isCancelled?.()) return { ok: false, error: "Cancelled", usedImages: false };
      files = ready;
      t0 = Date.now();
    }
    if (withPictures && files.length === 0 && !hasTypedRequest(userPayload)) {
      return { ok: false, error: NO_PICTURE_READ, usedImages: false };
    }
    const left = deadline - t0;
    if (left < REWRITE_MIN_STEP_MS) return { ok: false, error: OUT_OF_TIME, usedImages: false };
    let structured;
    try {
      structured = await rewrite(left);
    } catch (err) {
      const again = deadline - Date.now();
      const refused = /** @type {any} */ (err)?.pictureRefused === true;
      const textAlone = refused && hasTypedRequest(userPayload) && !isCancelled?.();
      if (!textAlone || again < REWRITE_MIN_STEP_MS) throw err;
      files = [];
      structured = await rewrite(again);
    }
    return {
      ok: true,
      provider: id,
      model: model?.id ?? null,
      structured,
      latencyMs: Date.now() - t0,
      usedImages: files.length > 0,
    };
  } catch (err) {
    // Also the path for a CLI too old to know a flag it is given (Claude Code before 2.1.169
    // rejects --safe-mode). The text launches as typed under a notice that says so.
    const rlInfo = /** @type {any} */ (err)?.rateLimitInfo;
    if (!machine && rlInfo?.isRateLimit && rlInfo.cooldown) {
      recordRateLimitCooldown(id, rlInfo.cooldown);
    }
    const error = err?.ranOutOfTime
      ? `${OUT_OF_TIME} (${id} did not answer)`
      : rlInfo?.isRateLimit
        ? `${harnessById(id).label} hit a rate limit`
        : sanitizeForNetwork(err?.message ?? err ?? `${id} translation failed`);
    return { ok: false, error, whatToDo: translatorSpec.ifItFails, usedImages: files.length > 0 };
  } finally {
    // The removal is asked for in every case and waited for only while there is time: an empty
    // folder it leaves is taken by the sweep of a later folder step.
    const wait = Math.min(TRANSLATOR_FOLDER_TIMEOUT_MS, Math.max(0, deadline - Date.now()));
    await settleWithin(removeTranslatorFolder(folder, machine, takesPictures), wait, sleep);
  }
}

// ---- Where the launch goes, and what was open before it ----

/** @typedef {import("./submit-core.js").Target} Target */
/**
 * @typedef {object} PlaceHooks
 * @property {((path: string) => Promise<"there" | "gone" | "unknown">) | null} [confirmPlace] the
 *   last check of the folder
 * @property {((shown: { place: any, fromName: string, ms: number }) => Promise<"proceed" | "stay" | "cancel">) | null}
 *   [onPreviewPostEnterMove] shows where the work is about to open and settles with what the person
 *   chose, or "proceed" when they let it pass
 * @property {((place: any) => Target | null) | null} [resolveTargetForPlace] null when the target is
 *   in that place already
 * @property {() => any[]} getSpaces
 * @property {() => boolean} isCancelled
 */

// How long the person is shown a folder they have not seen yet, before the agent starts in it.
const MOVE_PREVIEW_MS = LEARN_LIMITS.rewritePreviewMs;

/**
 * The spaces open now, or null when Herdr could not say. Never throws: a launch does not hang on it.
 * @param {() => any[]} getSpaces
 * @returns {any[] | null}
 */
function openSpaces(getSpaces) {
  try {
    const open = getSpaces();
    return Array.isArray(open) ? open : null;
  } catch {
    return null;
  }
}

/**
 * The ids of what is open now. Undo closes only what was not there before, so both are null, never
 * empty, when Herdr could not say: an empty list would make every open tab look new.
 * @param {() => any[]} getSpaces
 * @returns {{ beforeSpaces: Set<string> | null, beforeTabs: Set<string> | null }}
 */
function snapshotOpen(getSpaces) {
  const open = openSpaces(getSpaces);
  if (!open) return { beforeSpaces: null, beforeTabs: null };
  return {
    beforeSpaces: new Set(open.map((space) => space?.id)),
    beforeTabs: new Set(open.flatMap((space) => (space?.tabs ?? []).map((/** @type {any} */ tab) => tab?.id))),
  };
}

/**
 * The job for the place the rewrite step chose.
 * @param {any} job
 * @param {any} place
 * @param {any} target what resolveTargetForPlace() gave
 * @param {() => any[]} getSpaces
 */
function jobForPlace(job, place, target, getSpaces) {
  const createNewSpace = Boolean(target.createNewSpace || !target.spaceId);
  const open = createNewSpace ? null : openSpaces(getSpaces)?.find((space) => space?.id === target.spaceId);
  const tabNames = (open?.tabs ?? []).map((/** @type {any} */ tab) => tab?.name).filter(Boolean);
  return {
    ...job,
    spaceId: createNewSpace ? null : target.spaceId,
    spaceName: target.spaceName,
    machine: target.machine ?? null,
    folder: target.folder,
    createNewSpace,
    newSpaceName: createNewSpace ? (target.newSpaceName ?? target.auto?.label ?? target.spaceName) : undefined,
    placeRealPath: place.path,
    targetOrigin: "auto",
    existingTabNames: target.existingTabNames ?? tabNames,
  };
}

/**
 * Takes the launch to the place the rewrite step chose after Enter, once the folder is known to be
 * there (D56) and the person has been shown it and had time to say no (W2). Any doubt about the
 * folder ends the launch; any doubt about the answer, and a move that cannot be shown (D88), leaves
 * the target where the person saw it.
 * @param {any} job
 * @param {any} result what the pipeline returned
 * @param {PlaceHooks} hooks
 * @returns {Promise<{ job?: any, result?: any, stopped?: any }>} the job and result to launch, or
 *   what to return instead of launching
 */
async function followJudgedPlace(
  job,
  result,
  { confirmPlace, onPreviewPostEnterMove, resolveTargetForPlace, getSpaces, isCancelled },
) {
  const place = result.judgedPlace;
  const asked = { job, result };
  if (!place || job.targetOrigin === "hand" || job.targetOrigin === "auto") return asked;
  if (confirmPlace) {
    let found = "unknown";
    try {
      found = await confirmPlace(place.path);
    } catch {}
    if (found !== "there") return { stopped: { cancelled: true, placeMissing: true, place, found } };
  }
  if (isCancelled()) return { stopped: { cancelled: true } };
  const target = resolveTargetForPlace?.(place) ?? null;
  if (!target) return asked;

  const movedJob = jobForPlace(job, place, target, getSpaces);
  const moved = {
    job: movedJob,
    result: { ...result, tabTitle: uniqueTabTitle(result.cleanTitle, result.plan.mode, movedJob.existingTabNames) },
  };
  if (!onPreviewPostEnterMove) return asked;
  let decision = "stay";
  try {
    decision = await onPreviewPostEnterMove({ place, fromName: job.spaceName, ms: MOVE_PREVIEW_MS });
  } catch {}
  if (decision === "cancel") return { stopped: { cancelled: true } };
  return decision === "proceed" ? moved : asked;
}

/**
 * Execute the full dispatch flow and open a Herdr tab or space.
 * Supports `isCancelled()` so a "Launch Raw" click inside the floating corner runner aborts
 * cleanly before launching a second tab, and optional `sleep` for QuickJS-native fetch timeouts.
 * `onLaunched({ finalJob, tabTitle, launch, plan, beforeSpaces, beforeTabs })` fires synchronously
 * the moment the tab opens: `finalJob` is the job as it launched, which is another one than `job`
 * when the rewrite step moved it, and the two sets hold the ids open just before. The promise
 * resolves only after the history line is on disk (or the bounded wait is over), so a caller may
 * close its overlay as soon as this returns.
 */
export async function executeDispatch(
  job,
  onStage = () => {},
  {
    isCancelled = () => false,
    sleep = null,
    onLaunched = null,
    confirmPlace = /** @type {PlaceHooks["confirmPlace"]} */ (null),
    onPreviewPostEnterMove = /** @type {PlaceHooks["onPreviewPostEnterMove"]} */ (null),
    resolveTargetForPlace = /** @type {PlaceHooks["resolveTargetForPlace"]} */ (null),
    getSpaces = spaces,
  } = {},
) {
  if (checking()) return null;
  try {
    registerHomePath(home());
  } catch {}

  const mode = normalizeLaunchMode(job?.launchMode ?? "translate");
  const decisionChain =
    job?.decisionConfig && job?.providerStatus ? resolveDecisionChain(job.decisionConfig, job.providerStatus) : [];
  const useChain = decisionChain.length > 0;
  const hasTypesafeInChain = decisionChain.some((entry) => entry.provider === "typesafe");
  const systemOneOnlyNonJev = useChain && !hasTypesafeInChain;

  const result = await runLaunchPipeline(
    {
      ...job,
      launchMode: mode,
      ...(useChain ? { jevAvailable: true, systemOneOnlyNonJev } : {}),
    },
    {
      onStage,
      isCancelled,
      queryRoutingJev:
        job.jevEnabled === true && job.jevAvailable
          ? (prompt, opts) => queryJevRouting(prompt, { ...opts, sleep })
          : null,
      // The review shares the rewrite step's time budget: past it, the draft goes out unreviewed.
      queryInterrogationJev:
        job.jevEnabled === true && job.jevAvailable
          ? (payload, { timeoutMs, ...opts }) =>
              settleWithin(queryJevInterrogation(payload, { ...opts, sleep }), timeoutMs, sleep)
          : null,
      ...(useChain
        ? {
            queryRoutingJev: /** @param {any} prompt @param {any} opts */ (prompt, opts) =>
              queryDecisionRouting(prompt, {
                ...opts,
                decisionConfig: job.decisionConfig,
                providerStatus: job.providerStatus,
                purpose: "launch",
                sleep,
              }),
            ...(hasTypesafeInChain
              ? {
                  queryInterrogationJev: /** @param {any} payload @param {any} opts */ (
                    payload,
                    { timeoutMs, ...opts },
                  ) =>
                    settleWithin(
                      queryDecisionInterrogation(payload, {
                        ...opts,
                        decisionConfig: job.decisionConfig,
                        providerStatus: job.providerStatus,
                        timeoutMs,
                        sleep,
                      }),
                      timeoutMs,
                      sleep,
                    ),
                }
              : {}),
          }
        : {}),
      callTranslator:
        mode === "raw"
          ? null
          : (args) =>
              invokeTranslator(args, {
                slots: job.slots,
                extraModels: job.extraModels,
                discoveredModels: job.discoveredModels,
                machine: job.machine || null,
                isCancelled,
                sleep,
              }),
    },
  );

  if (!result || result.cancelled || isCancelled()) {
    return { cancelled: true };
  }

  const going = await followJudgedPlace(job, result, {
    confirmPlace,
    onPreviewPostEnterMove,
    resolveTargetForPlace,
    getSpaces,
    isCancelled,
  });
  if (going.stopped) return going.stopped;
  // "Launch Raw Now" and Cancel can come while the folder is checked or shown.
  if (isCancelled()) return { cancelled: true };
  return await openLaunch(going.job, going.result, { sleep, onLaunched, getSpaces });
}

/**
 * Opens the tab or space of a finished plan, says so, and writes the History line.
 * @param {any} job the job as it launches
 * @param {Awaited<ReturnType<typeof runLaunchPipeline>>} result
 * @param {{ sleep: HostSleep | null, onLaunched: ((launched: any) => void) | null, getSpaces: () => any[] }} host
 */
async function openLaunch(job, result, { sleep, onLaunched, getSpaces }) {
  const { plan, finalPrompt, jevResult } = result;
  const tabTitle = cleanLabel(result.tabTitle) || DISPLAY_NAME;
  const launch = buildLaunchCommand({
    harness: plan.harness,
    model: plan.model,
    effort: plan.effort,
    title: tabTitle,
    prompt: finalPrompt,
    yolo: Boolean(job.yolo),
    platform: job.machine ? null : (win()?.platform ?? null),
    availableHarnesses: job.availableHarnesses,
    extraModels: job.extraModels,
    discoveredModels: job.discoveredModels,
  });

  const focus = job.focusOnLaunch !== false;

  // Claimed here, with nothing awaited before the launch call, and not on arrival: "Launch Raw
  // Now" sends the same job a second time while the first is still being cancelled.
  if (!claimLaunch(job.id)) return { ...result, launch: null, duplicate: true };
  const { beforeSpaces, beforeTabs } = snapshotOpen(getSpaces);
  try {
    if (job.createNewSpace || !job.spaceId) {
      const args = {
        name: cleanLabel(job.newSpaceName) || tabTitle,
        tab: tabTitle,
        argv: launch.argv,
        focus,
      };
      if (job.folder) args.folder = job.folder;
      if (job.machine) args.machine = job.machine;
      if (launch.usesTaskField && launch.task) args.task = launch.task;
      run("space.new", args);
    } else {
      const args = {
        space: job.spaceId,
        name: tabTitle,
        argv: launch.argv,
        focus,
      };
      if (job.folder) args.folder = job.folder;
      if (launch.usesTaskField && launch.task) args.task = launch.task;
      run("tab.new", args);
    }
  } catch (err) {
    // No tab opened, so the job may be sent again.
    launchedJobIds.delete(job.id);
    throw err;
  }

  // The tab is open. Tell the caller now, before the awaited write below, so it can lock its own
  // Raw / Cancel controls and never launch the same job twice.
  try {
    onLaunched?.({ finalJob: job, tabTitle, launch, plan, beforeSpaces, beforeTabs });
  } catch {}

  // Privacy-safe history write. It never fails the launch and never holds it for long (bounded
  // wait); a write that fails or does not finish is said in a toast of its own. It is awaited
  // before returning because closing a mod copy cancels its pending host calls: a caller that
  // closed its overlay right after dispatch used to lose the line.
  const historyWrite = appendRoutingHistory({
    tier: plan.tier,
    latencyMs: plan.jevMeta?.latencyMs ?? result.totalLatencyMs,
    answers: jevResult?.answers ?? null,
    localSignals: plan.signals,
    mode: plan.mode,
    harness: launch.harness,
    model: launch.model?.id ?? null,
    effort: launch.effort ?? null,
    overrides: {
      harness: job.overrideHarness,
      model: job.overrideModel,
      effort: job.overrideEffort,
    },
    extraModels: job.extraModels,
  });

  const harnessName = harnessById(launch.harness, job.availableHarnesses).short;
  const effortStr = launch.effort ? formatEffortBadge(launch.effort) : "Auto";
  const where = job.machine ? `@${job.machine}` : cleanLabel(job.spaceName) || "New space";
  const notRewritten = typeof result.rewriteFailure === "string";
  const polishNote = result.usedRewrite
    ? result.findings
      ? " · Translated + Jev QA"
      : " · Translated"
    : notRewritten
      ? ` · Not rewritten (sent as typed)${result.rewriteFailure ? `: ${result.rewriteFailure}` : ""}`
      : result.translationBypassed
        ? " · Sent as typed: no rewrite needed"
        : "";
  const bgNote = focus ? "" : " (background)";
  const habitNote = plan.habitNote ? ` · ${plan.habitNote}` : "";
  const quotaNote = plan.quotaNote ? ` · ${plan.quotaNote}` : "";
  const cutNote = launch.windowsArgvTruncated
    ? " · Cut to fit the Windows command line: the rest of the text was not sent"
    : launch.promptTruncated
      ? " · Cut to 64 KB: the rest of the text was not sent"
      : "";

  const toast = {
    title: `${DISPLAY_NAME} · ${tabTitle}`,
    body: `${harnessName} (${launch.model.short}, ${effortStr}) in ${where}${habitNote}${quotaNote}${polishNote}${bgNote}${cutNote}`,
    level: plan.degradedFromJev || cutNote || notRewritten ? "warning" : "success",
    timeout: 5500,
    ...(job.spaceId && !focus ? { action: { name: "space.select", args: { id: job.spaceId } } } : {}),
  };
  if (plan.quotaStatus === "reserved" || plan.quotaStatus === "exhausted") toast.level = "warning";
  notify(toast);

  const recorded = await settleWithin(historyWrite, HISTORY_WRITE_WAIT_MS, sleep);
  if (!recorded?.ok) {
    const why = toastReason(recorded?.error ?? "the write did not finish in time");
    notify({
      title: `${DISPLAY_NAME} · History`,
      body: `This launch was not saved to History: ${why}`,
      level: "warning",
      timeout: 5500,
    });
  }
  return { ...result, launch, finalJob: job, tabTitle };
}
