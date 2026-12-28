// Local preferences and persistent draft storage.
// Uses Herdr's native readTextFile / writeTextFile (cross-platform: macOS, Linux, Windows).
// Strictly guarded by checking() so `herdr-app check` performs zero disk or process side effects.

import { appHome, checking, exec, home, readTextFile, window as win, writeTextFile } from "herdr";
import { CONFIG_FILENAME, DATA_SUBDIR, SHARED_PREFIX } from "./brand.js";
import { REWRITE_BASE_NAME } from "./catalog.js";
import {
  DEFAULT_CONFIG,
  draftRecord,
  LEARN_KEYS,
  launchMayLearn,
  learningState,
  normalizeConfig,
  readDraftRecord,
  SHARED_ENTRY_NAMES,
} from "./config-core.js";
import { DEFAULT_SLOTS } from "./discovery-core.js";
import { emptyLearned, readLearned, serializeLearned } from "./learn-core.js";
import { registerHomePath, sanitizeForNetwork } from "./rewrite-core.js";
import { isFresh } from "./time-core.js";

export { DEFAULT_CONFIG, normalizeConfig, normalizeSlots } from "./config-core.js";

export function appBaseDir() {
  const base = appHome?.() || `${home()}/.config/herdr-app`;
  return String(base).replace(/[\\/]+$/, "");
}

export function configPath() {
  return `${appBaseDir()}/${CONFIG_FILENAME}`;
}

export function dataDir() {
  return `${appBaseDir()}/${DATA_SUBDIR}`;
}

export function draftPath() {
  return `${dataDir()}/draft.json`;
}

export function pastedDir() {
  return `${dataDir()}/pasted`;
}

export function historyPath() {
  return `${dataDir()}/history.jsonl`;
}

export function learnedPath() {
  return `${dataDir()}/learned.json`;
}

/**
 * The private folder the launch step starts the rewrite CLI in. The launch step names it, so the
 * uninstall list can never point at another folder than the one that is made. On Windows it sits
 * in the account's local app-data folder, whose path only the system knows, so it is given the
 * way a person can type it.
 */
function rewriteFolderPlace() {
  return win()?.platform === "windows"
    ? `%LOCALAPPDATA%\\${REWRITE_BASE_NAME}\\`
    : `${String(home()).replace(/\/+$/, "")}/${REWRITE_BASE_NAME}/`;
}

/**
 * Every place this mod writes, for the uninstall steps. Removing these (and the mod folder itself)
 * leaves nothing of the mod behind.
 */
export function writtenPlaces() {
  return [
    { place: configPath(), holds: "Your settings." },
    {
      place: draftPath(),
      holds:
        "The draft you have not sent yet. Emptied on launch and when the box is closed blank; dropped after 24 hours.",
    },
    {
      place: historyPath(),
      holds:
        "The last 500 launches: when, which router and how long it took, its scores, and the agent, model, effort and mode chosen. Never what you typed, a folder or a file name.",
    },
    {
      place: learnedPath(),
      holds:
        "Only while learning is on: the folders you launched into or ticked, the ones never to use, and the agent, model and effort you pick for each kind of job. Never what you typed. Forget everything in Settings removes it.",
    },
    { place: `${pastedDir()}/`, holds: "Screenshots pasted into the box. Removed after 7 days." },
    {
      place: `${appBaseDir()}/shared.json`,
      holds: `Herdr's own state file. This mod's entries are the ones named ${SHARED_ENTRY_NAMES.map((name) => `${SHARED_PREFIX}${name}`).join(", ")}: the unsent draft (same rules as above), which agents and models were found, and short-lived launch bookkeeping.`,
    },
    {
      place: rewriteFolderPlace(),
      holds:
        "The rewrite step's own folder. Each rewrite gets a new empty folder inside it to start its CLI in, removed when the rewrite ends if it is still empty. A rewrite on another machine uses the same folder in that machine's home.",
    },
  ];
}

export async function ensureDir(dir) {
  if (checking()) return;
  try {
    if (win()?.platform === "windows") {
      await exec("cmd", ["/c", "mkdir", dir], { timeout: 5000 }).catch(() => null);
    } else {
      await exec("mkdir", ["-p", dir], { timeout: 5000 }).catch(() => null);
    }
  } catch {}
  await restrictToOwner();
}

/**
 * Makes the mod's files readable by their owner only, where the platform has file modes. The data
 * folder goes first: once it is closed, nothing in it can be reached from another account,
 * whatever mode a file inside was created with. Called when the dialog opens and after any write
 * that creates a file.
 */
export async function restrictToOwner() {
  if (checking() || win()?.platform === "windows") return;
  await exec("chmod", ["700", dataDir()], { timeout: 5000 }).catch(() => null);
  await exec("chmod", ["600", configPath(), draftPath(), historyPath(), learnedPath()], { timeout: 5000 }).catch(
    () => null,
  );
}

export async function loadConfig() {
  if (checking()) return { ...DEFAULT_CONFIG, slots: { ...DEFAULT_SLOTS } };
  // Teach the outbound sanitizer this user's exact home folder (catches names with spaces).
  try {
    registerHomePath(home());
  } catch {}
  try {
    const raw = await readTextFile(configPath());
    if (!raw?.trim()) return { ...DEFAULT_CONFIG, slots: { ...DEFAULT_SLOTS } };
    return normalizeConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CONFIG, slots: { ...DEFAULT_SLOTS } };
  }
}

/** @typedef {import("./config-core.js").Config} Config */
/** @typedef {import("./learn-core.js").LearnedStore} LearnedStore */

/**
 * The learning settings in a settings file's text; the ones of a fresh start when it holds none.
 * @param {string | null} text
 * @returns {Partial<Config>}
 */
function learnSettingsIn(text) {
  /** @type {unknown} */
  let saved = null;
  try {
    saved = JSON.parse(text ?? "null");
  } catch {}
  const config = Object.entries(normalizeConfig(saved));
  return Object.fromEntries(config.filter(([key]) => LEARN_KEYS.includes(key)));
}

/**
 * Saves the settings. With `learnPatch` (an empty one included) the learning settings are the ones
 * now in the file with that change on top, whatever `nextConfig` says about them: a window opened
 * before a Forget must not switch learning back on when something else is changed in it.
 * @param {unknown} nextConfig
 * @param {{ learnPatch?: Partial<Config> | null }} [how]
 * @returns {Promise<{ ok: boolean, config?: Config, error?: string }>}
 */
export async function saveConfig(nextConfig, { learnPatch = null } = {}) {
  if (checking()) return { ok: false, error: "Skipped during check" };
  const target = configPath();
  for (let tries = 3; tries > 0; tries--) {
    const before = await readTextFile(target).catch(() => null);
    const clean = normalizeConfig(
      learnPatch ? { .../** @type {object} */ (nextConfig), ...learnSettingsIn(before), ...learnPatch } : nextConfig,
    );
    const text = `${JSON.stringify(clean, null, 2)}\n`;
    if ((before ?? "") === text) return { ok: true, config: clean };
    try {
      await writeTextFile(target, text, before);
      if (before === null) await restrictToOwner();
      return { ok: true, config: clean };
    } catch (err) {
      if (tries === 1) return { ok: false, error: sanitizeForNetwork(err?.message ?? err) };
    }
  }
  return { ok: false, error: "Could not save config" };
}

export async function loadDraft() {
  if (checking()) return null;
  try {
    const raw = await readTextFile(draftPath());
    if (!raw?.trim()) return null;
    const draft = readDraftRecord(JSON.parse(raw), Date.now());
    if (!draft) {
      // Blank, malformed or past its day: it must not stay on disk either.
      await saveDraft(null);
      return null;
    }
    const attachments = await dropMissingPastedImages(draft.attachments);
    if (!draft.text && attachments.length === 0) return null;
    return { text: draft.text, attachments };
  } catch {
    return null;
  }
}

// Pasted screenshots are auto-pruned after a few days; a restored draft must not point at files
// that are gone. Only our own pasted/clip-*.png files are checked (one exec, no shell interpolation).
async function dropMissingPastedImages(attachments) {
  const dir = pastedDir();
  const isOurs = (p) => {
    const norm = p.replace(/\\/g, "/");
    return norm.startsWith(`${dir.replace(/\\/g, "/")}/`) && /\/clip-[^/]*\.png$/i.test(norm);
  };
  const ours = attachments.filter((a) => isOurs(a.path));
  if (ours.length === 0) return attachments;
  let present = null;
  try {
    const res =
      win()?.platform === "windows"
        ? await exec(
            "powershell",
            [
              "-NoProfile",
              "-Command",
              "$args | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }",
              ...ours.map((a) => a.path),
            ],
            { timeout: 4000 },
          )
        : await exec(
            "sh",
            ["-c", 'for f do [ -f "$f" ] && printf "%s\\n" "$f"; done; exit 0', "sh", ...ours.map((a) => a.path)],
            { timeout: 4000 },
          );
    if (res?.code === 0) {
      present = new Set(
        String(res.stdout ?? "")
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean),
      );
    }
  } catch {}
  if (!present) return attachments; // Could not check: keep the draft as it was.
  return attachments.filter((a) => !isOurs(a.path) || present.has(a.path));
}

export async function saveDraft(draft) {
  if (checking()) return;
  const target = draftPath();
  const record = draftRecord(draft, Date.now());
  const payload = record ? `${JSON.stringify(record)}\n` : "";
  for (let tries = 3; tries > 0; tries--) {
    const before = await readTextFile(target).catch(() => null);
    if ((before ?? "") === payload) return;
    try {
      await writeTextFile(target, payload, before);
      if (before === null) await restrictToOwner();
      return;
    } catch {
      if (before === null && payload) await ensureDir(dataDir());
    }
  }
}

// ---- What was learned ----
//
// One file, read and written here and nowhere else. Whether it is a plain file only a shell call
// can tell, so every function takes that test as `plainFile(path)`, which answers "plain",
// "absent", "other" or "unknown" (learn-shell.js). Anything but the first two leaves the file
// untouched and learning paused.

/** @typedef {(path: string) => Promise<string>} FileTest */
/**
 * The learned file as it was read.
 * @typedef {{ ok: boolean, reason: string, store: LearnedStore, dropped: number }} LearnedRead
 */
/** @typedef {{ places: boolean, habits: boolean }} MayLearn */
/**
 * How a change to the file ended.
 * @typedef {object} LearnedChange
 * @property {boolean} ok
 * @property {string} reason "saved", "same", "dropped", or why it could not be saved
 * @property {boolean} changed
 * @property {LearnedStore} [store] the store as it now is
 * @property {string} [error]
 */

const LEARNED_TRIES = 20;
// As in history.js: a change is done well inside this, so a queue that has not moved for longer
// belongs to a window that closed.
const LEARNED_STALLED_MS = 3000;

/** @typedef {{ tail: Promise<unknown>, open: number, movedAt: number }} LearnedQueue */
// Herdr runs this module once for every open copy of the mod, so one queue covers the dialog and
// the corner runners. Two programs are told apart by compare-and-retry.
/** @returns {LearnedQueue} */
const emptyLearnedQueue = () => ({ tail: Promise.resolve(), open: 0, movedAt: 0 });
let learnedQueue = emptyLearnedQueue();
// When the person last pressed Forget or turned a switch off, known at once to every window of
// this app: the settings file may still be on its way to disk.
let forgottenAt = 0;

/**
 * Notes a Forget or a switch-off: no launch that started before it saves anything from now on.
 * @param {number} at in milliseconds
 */
export function markForgotten(at) {
  forgottenAt = Math.max(forgottenAt, at);
}

/**
 * @param {(moved: () => void) => Promise<LearnedChange>} work
 * @returns {Promise<LearnedChange>}
 */
function queueLearned(work) {
  if (learnedQueue.open > 0 && !isFresh(learnedQueue.movedAt, Date.now(), LEARNED_STALLED_MS)) {
    learnedQueue = emptyLearnedQueue();
  }
  const mine = learnedQueue;
  const moved = () => {
    mine.movedAt = Date.now();
  };
  if (mine.open === 0) moved();
  mine.open += 1;
  const result = mine.tail
    .then(() => work(moved))
    .catch((err) => ({ ok: false, reason: "failed", changed: false, error: sanitizeForNetwork(err?.message ?? err) }))
    .then((outcome) => {
      mine.open -= 1;
      return outcome;
    });
  mine.tail = result;
  return result;
}

/**
 * The file as it is now, with the text a write has to be compared with.
 * @param {FileTest} plainFile
 * @returns {Promise<LearnedRead & { text: string | null }>}
 */
async function readLearnedFile(plainFile) {
  /**
   * @param {string} reason
   * @returns {LearnedRead & { text: string | null }}
   */
  const paused = (reason) => ({ ok: false, reason, store: emptyLearned(), dropped: 0, text: null });
  const state = await plainFile(learnedPath());
  if (state === "absent") return { ...readLearned(null), text: null };
  if (state !== "plain") return paused(state === "other" ? "not-plain" : "unchecked");
  try {
    const text = await readTextFile(learnedPath());
    return { ...readLearned(text), text };
  } catch {
    return paused("unreadable");
  }
}

/**
 * What was learned so far. Never throws.
 * @param {FileTest} plainFile
 * @returns {Promise<LearnedRead>} `ok` false for a file that is left alone: `reason` is then "not-plain", "unchecked",
 *   "unreadable", "too-large", "damaged" or "newer", and the store is an empty one
 */
export async function loadLearned(plainFile) {
  if (checking()) return { ok: true, reason: "absent", store: emptyLearned(), dropped: 0 };
  const { text: _text, ...read } = await readLearnedFile(plainFile);
  return read;
}

/**
 * Changes what was learned: `change(store, may)` gives the new store, or the same one for no
 * change. It runs again on the newest copy when another window wrote in between, so both changes
 * land. Never throws.
 * @param {(store: LearnedStore, may: MayLearn) => LearnedStore} change
 * @param {{ plainFile: FileTest, today: string, launch?: { startedAt: unknown, realHome: unknown } | null }} how
 *   `plainFile`; `today` ("YYYY-MM-DD"); and for a change that comes from a launch
 *   `launch`: the settings are then read again first, `may` says which of
 *   the two parts are still switched on, and a launch that started before the last Forget or
 *   switch-off changes nothing
 * @returns {Promise<LearnedChange>}
 */
export function changeLearned(change, { plainFile, today, launch = null }) {
  if (checking()) return Promise.resolve({ ok: false, reason: "checking", changed: false });
  return queueLearned(async (moved) => {
    let error = "";
    for (let attempt = 1; attempt <= LEARNED_TRIES; attempt++) {
      moved();
      /** @type {MayLearn} */
      let may = { places: true, habits: true };
      if (launch) {
        const saved = await loadConfig();
        may = learningState(saved, launch.realHome, win()?.platform);
        const mayLearn = launchMayLearn(launch.startedAt, [saved.learnForgotAt], Date.now());
        if (!mayLearn || (!may.places && !may.habits)) return { ok: true, reason: "dropped", changed: false };
      }
      const now = await readLearnedFile(plainFile);
      if (!now.ok) return { ok: false, reason: now.reason, changed: false };
      const next = change(now.store, may);
      if (next === now.store) return { ok: true, reason: "same", changed: false, store: next };
      const text = serializeLearned(next, today);
      if (text === null) return { ok: false, reason: "too-large", changed: false };
      // The folder is closed to other accounts before the file is first there.
      if (now.text === null) await ensureDir(dataDir());
      // Forget may have been pressed while the file was read.
      if (launch && !launchMayLearn(launch.startedAt, [forgottenAt], Date.now())) {
        return { ok: true, reason: "dropped", changed: false };
      }
      try {
        await writeTextFile(learnedPath(), text, now.text);
        if (now.text !== null) return { ok: true, reason: "saved", changed: true, store: next };
        await restrictToOwner();
        // Two programs can both find no file and both create it: go round again when the other
        // one's file has replaced this one.
        if ((await readTextFile(learnedPath()).catch(/** @returns {null} */ () => null)) === text) {
          return { ok: true, reason: "saved", changed: true, store: next };
        }
      } catch (err) {
        error = sanitizeForNetwork(String(/** @type {Error} */ (err)?.message ?? err));
      }
    }
    return { ok: false, reason: "failed", changed: false, error };
  });
}

/**
 * Removes the learned file. `removeFile(path)` removes a plain file only and says what it found
 * (learn-shell.js). It waits its turn behind a write on its way, so that write cannot bring the
 * file back.
 * @param {FileTest} removeFile
 * @returns {Promise<LearnedChange>}
 */
export function forgetLearned(removeFile) {
  if (checking()) return Promise.resolve({ ok: false, reason: "checking", changed: false });
  return queueLearned(async (moved) => {
    moved();
    const reason = await removeFile(learnedPath());
    return { ok: reason === "removed" || reason === "absent", reason, changed: reason === "removed" };
  });
}
