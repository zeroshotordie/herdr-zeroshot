// Local preferences and persistent draft storage.
// Uses Herdr's native readTextFile / writeTextFile (cross-platform: macOS, Linux, Windows).
// Strictly guarded by checking() so `herdr-app check` performs zero disk or process side effects.

import { appHome, checking, exec, home, readTextFile, window as win, writeTextFile } from "herdr";
import { CONFIG_FILENAME, DATA_SUBDIR, SHARED_PREFIX } from "./brand.js";
import { psLiteral, REWRITE_BASE_NAME } from "./catalog.js";
import {
  draftRecord,
  LEARN_KEYS,
  launchMayLearn,
  learningState,
  normalizeConfig,
  readDraftRecord,
  resolveConfigOnLoad,
  SHARED_ENTRY_NAMES,
} from "./config-core.js";
import { checkLearnedHome, emptyLearned, readLearned, serializeLearned, stampLearnedHome } from "./learn-core.js";
import { registerHomePath, sanitizeForNetwork } from "./rewrite-core.js";
import { appendNoteContent, NOTES_FILENAME, NOTES_FILES_DIRNAME, removeBuiltInNote } from "./save-core.js";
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

export function notesPath() {
  return `${dataDir()}/${NOTES_FILENAME}`;
}

export function notesFilesDir() {
  return `${dataDir()}/${NOTES_FILES_DIRNAME}`;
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
        "Learning is on until you switch it off in Settings: the folders you launch into or add, the ones never to use, the agent, model and effort you pick for each kind of job, and which home folder the file belongs to. Never what you typed. Forget everything in Settings removes it.",
    },
    { place: `${pastedDir()}/`, holds: "Screenshots pasted into the box. Removed after 7 days." },
    {
      place: notesPath(),
      holds:
        "Your own saved notes in plain text (Save without launching). Never sent anywhere, and never deleted by Forget or uninstall: move it somewhere safe before removing the data folder.",
    },
    {
      place: `${notesFilesDir()}/`,
      holds:
        "Copies of pasted screenshots linked from your saved notes, kept outside the 7-day cleanup. Never deleted by Forget or uninstall.",
    },
    {
      place: `${appBaseDir()}/shared.json`,
      holds: `Herdr's own state file. This mod's entries are the ones named ${SHARED_ENTRY_NAMES.map((name) => `${SHARED_PREFIX}${name}`).join(", ")}: the unsent draft (same rules as above), which agents and models were found, and short-lived launch bookkeeping.`,
    },
    {
      place: rewriteFolderPlace(),
      holds:
        "The rewrite step's own folder. Each rewrite gets a new empty folder inside it to start its CLI in, removed when the rewrite ends if it is still empty. When attached pictures go to the rewrite, copies of them are in that folder while it runs and are removed with it; what a stopped rewrite left is removed by a rewrite a day or more later. A rewrite on another machine uses the same folder in that machine's home.",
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
  await exec("chmod", ["600", configPath(), draftPath(), historyPath(), learnedPath(), notesPath()], {
    timeout: 5000,
  }).catch(() => null);
}

/** @typedef {import("./config-core.js").Config} Config */
/** @typedef {import("./learn-core.js").LearnedStore} LearnedStore */
/** @typedef {ReturnType<typeof resolveConfigOnLoad>} LoadedConfig */

/** What saveConfig() says instead of writing over a settings file it cannot read. */
export const SETTINGS_DAMAGED_ERROR = "Your settings file could not be read, so it was left as it is.";

/**
 * The settings in the text of a settings file. Only a file that is not there is a fresh start:
 * anything else that does not hold settings is damaged, and turns nothing on. So is a blank one:
 * it may have been cut off, and have held a "no".
 * @param {string | null | undefined} text null when there is no file
 * @returns {LoadedConfig}
 */
function settingsIn(text) {
  const platform = win()?.platform;
  if (text === null || text === undefined) return resolveConfigOnLoad(null, "absent", platform);
  try {
    return resolveConfigOnLoad(JSON.parse(text), "parsed", platform);
  } catch {
    return resolveConfigOnLoad(null, "damaged", platform);
  }
}

/**
 * The settings, and whether the file they come from is damaged: then nothing is learned and nothing
 * is written over it. Never throws.
 * @returns {Promise<LoadedConfig>}
 */
export async function loadConfigWithState() {
  if (checking()) return { config: normalizeConfig(null), learningBlockedByDamage: false };
  // Teach the outbound sanitizer this user's exact home folder (catches names with spaces).
  try {
    registerHomePath(home());
  } catch {}
  try {
    return settingsIn(await readTextFile(configPath()));
  } catch {
    return resolveConfigOnLoad(null, "damaged", win()?.platform);
  }
}

/** @returns {Promise<Config>} */
export async function loadConfig() {
  return (await loadConfigWithState()).config;
}

/**
 * The learning settings among the ones a settings file gave.
 * @param {LoadedConfig} saved
 * @returns {Partial<Config>}
 */
function learnSettingsIn({ config }) {
  return Object.fromEntries(Object.entries(config).filter(([key]) => LEARN_KEYS.includes(key)));
}

/**
 * The save command as it stands in a settings file, when it is one that cannot be used.
 * @param {string | null} text
 * @returns {{ saveCommand?: unknown }}
 */
function brokenSaveCommandIn(text) {
  const raw = JSON.parse(text ?? "{}");
  return Object.hasOwn(raw, "saveCommand") ? { saveCommand: raw.saveCommand } : {};
}

/**
 * Saves the settings. With `learnPatch` (an empty one included) the learning settings are the ones
 * now in the file with that change on top, whatever `nextConfig` says about them: a window opened
 * before a Forget must not switch learning back on when something else is changed in it. Without
 * it, a learning setting that `nextConfig` leaves out stays as the file has it.
 *
 * A damaged settings file is never written over: it may hold a "no" that cannot be read. A save
 * command that cannot be used stays in the file as the person typed it until another one is set.
 * @param {unknown} nextConfig
 * @param {{ learnPatch?: Partial<Config> | null, configPatch?: Partial<Config> | null, learningBlockedByDamage?: boolean }} [how]
 *   `learningBlockedByDamage` is what loadConfigWithState() said when `nextConfig` was read: those
 *   settings are then not the person's own, and are not saved even if the file was repaired since.
 *   `configPatch` applies only its named keys on top of the latest on-disk settings so a stale
 *   window cannot turn a paused provider or quota switch back on.
 * @returns {Promise<{ ok: boolean, config?: Config, error?: string }>}
 */
export async function saveConfig(
  nextConfig,
  { learnPatch = null, configPatch = null, learningBlockedByDamage = false } = {},
) {
  if (checking()) return { ok: false, error: "Skipped during check" };
  if (learningBlockedByDamage) return { ok: false, error: SETTINGS_DAMAGED_ERROR };
  const target = configPath();
  for (let tries = 3; tries > 0; tries--) {
    /** @type {string | null} */
    let before;
    try {
      before = await readTextFile(target);
    } catch {
      return { ok: false, error: SETTINGS_DAMAGED_ERROR };
    }
    const saved = settingsIn(before);
    if (saved.learningBlockedByDamage) return { ok: false, error: SETTINGS_DAMAGED_ERROR };
    const next = /** @type {object} */ (nextConfig);
    const inFile = learnSettingsIn(saved);
    const base = learnPatch ? { ...next, ...inFile, ...learnPatch } : { ...inFile, ...next };
    const clean = normalizeConfig(configPatch ? { ...saved.config, ...configPatch } : base);
    const typed = saved.config.saveCommandInvalid && clean.saveCommandInvalid ? brokenSaveCommandIn(before) : {};
    const text = `${JSON.stringify({ ...clean, ...typed }, null, 2)}\n`;
    if ((before ?? "") === text) return { ok: true, config: clean };
    try {
      await writeTextFile(target, text, before);
      if (before === null) await restrictToOwner();
      return { ok: true, config: clean };
    } catch (err) {
      if (tries === 1) return { ok: false, error: sanitizeForNetwork(/** @type {Error} */ (err)?.message ?? err) };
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
  const windows = win()?.platform === "windows";
  let present = null;
  try {
    // PowerShell may print a letter such as an umlaut as another one, so it answers with numbers.
    const res = windows
      ? await exec(
          "powershell",
          [
            "-NoProfile",
            "-Command",
            `$n = 0; @(${ours.map((a) => psLiteral(a.path)).join(", ")}) | ForEach-Object { if (Test-Path -LiteralPath $_ -PathType Leaf) { $n }; $n++ }`,
          ],
          { timeout: 4000 },
        )
      : await exec(
          "sh",
          ["-c", 'for f do [ -f "$f" ] && printf "%s\\n" "$f"; done; exit 0', "sh", ...ours.map((a) => a.path)],
          { timeout: 4000 },
        );
    if (res?.code === 0) {
      const lines = String(res.stdout ?? "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      present = new Set(windows ? lines.map((n) => ours[Number(n)]?.path) : lines);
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
 * @param {{ plainFile: FileTest, today: string, realHome?: unknown,
 *   launch?: { startedAt: unknown, realHome: unknown } | null }} how
 *   `plainFile`; `today` ("YYYY-MM-DD"); for a change made in Settings `realHome`, this account's
 *   real home folder or null while it is not known; and for a change that comes from a launch
 *   `launch`: the settings are then read again first, `may` says which of
 *   the two parts are still switched on, and a launch that started before the last Forget or
 *   switch-off changes nothing. With either, a file that holds what another account learned is
 *   left as it is, and the reason is then "other-home" or "no-home"
 * @returns {Promise<LearnedChange>}
 */
export function changeLearned(change, { plainFile, today, realHome, launch = null }) {
  if (checking()) return Promise.resolve({ ok: false, reason: "checking", changed: false });
  return queueLearned(async (moved) => {
    let error = "";
    for (let attempt = 1; attempt <= LEARNED_TRIES; attempt++) {
      moved();
      /** @type {MayLearn} */
      let may = { places: true, habits: true };
      const owner = launch ? launch.realHome : realHome;
      const { config: saved, learningBlockedByDamage: damaged } = await loadConfigWithState();
      if (launch) {
        may = learningState(saved, owner, win()?.platform, { damaged });
        const mayLearn = launchMayLearn(launch.startedAt, [saved.learnForgotAt], Date.now());
        if (!mayLearn || (!may.places && !may.habits)) return { ok: true, reason: "dropped", changed: false };
      }
      const now = await readLearnedFile(plainFile);
      if (!now.ok) return { ok: false, reason: now.reason, changed: false };
      const whose = owner === undefined ? null : checkLearnedHome(now.store, saved.learnStamp, owner);
      if (whose?.ok === false) return { ok: false, reason: whose.reason, changed: false };
      const changed = change(now.store, may);
      if (changed === now.store) return { ok: true, reason: "same", changed: false, store: changed };
      const next = whose?.adopt ? stampLearnedHome(changed, owner) : changed;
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

// ---- Built-in notes file (D105) ----

const NOTES_TRIES = 20;
const NOTES_PAUSE_MIN_MS = 15;
const NOTES_PAUSE_SPREAD_MS = 35;

/**
 * Whether the note stands in the file, at the start of a line.
 * @param {string | null} text
 * @param {string} block
 */
const holdsNote = (text, block) => Boolean(text?.startsWith(block) || text?.includes(`\n${block}`));

/**
 * Appends one formatted note block to `notes.md` with compare-and-retry, owner-only permissions,
 * and (on POSIX) a plain-file / non-symlink check (D68). Never treats a read error as absent (P1-7).
 * The note is read back before it counts as saved: the window and a command line can both find the
 * file unchanged and both write it, and then one note is gone.
 * @param {string} block formatted by formatBuiltInNote()
 * @param {{ plainFile?: FileTest, sleep?: import("./time-core.js").HostSleep | null }} [opts] `sleep`
 *   spreads out the tries of programs that save in the same moment
 * @returns {Promise<{ ok: boolean, path?: string, error?: string }>}
 */
export async function appendBuiltInNote(block, { plainFile, sleep = null } = {}) {
  if (checking()) return { ok: false, error: "Skipped during check" };
  const target = notesPath();
  const isWindows = win()?.platform === "windows";
  let error = "Could not save to notes.md.";
  let written = false;
  for (let attempt = 0; attempt < NOTES_TRIES; attempt++) {
    if (attempt > 0) await sleep?.(NOTES_PAUSE_MIN_MS + Math.floor(Math.random() * NOTES_PAUSE_SPREAD_MS));
    if (!isWindows && typeof plainFile === "function") {
      const state = await plainFile(target);
      if (state !== "plain" && state !== "absent") {
        return {
          ok: false,
          error:
            state === "other"
              ? "notes.md or its folder is a link or folder, not a plain file."
              : "Could not verify notes.md before saving.",
        };
      }
    }
    /** @type {string | null} */
    let before;
    try {
      before = await readTextFile(target);
    } catch {
      return { ok: false, error: "Could not read notes.md (it may be over 1 MiB or unreadable). Your draft is kept." };
    }
    // It was there all along, and only the look at it had failed.
    if (written && holdsNote(before, block)) return { ok: true, path: target };
    const appended = appendNoteContent(before, block);
    if (!appended.ok || typeof appended.text !== "string") {
      return { ok: false, error: appended.error || "Could not format note." };
    }
    if (before === null) await ensureDir(dataDir());
    try {
      await writeTextFile(target, appended.text, before);
      written = true;
      if (before === null) await restrictToOwner();
      const after = await readTextFile(target).catch(/** @returns {null} */ () => null);
      if (holdsNote(after, block)) return { ok: true, path: target };
      error = "notes.md was replaced by another program while the note was being saved.";
    } catch (err) {
      error = sanitizeForNetwork(/** @type {Error} */ (err)?.message ?? err);
    }
  }
  return { ok: false, error };
}

/**
 * Removes the exact appended note block from `notes.md` on Save Undo. Refuses to modify `notes.md`
 * if the file is not plain (D68) or if the block was edited or duplicated ambiguously.
 * @param {string} block
 * @param {{ plainFile?: FileTest }} [opts]
 * @returns {Promise<{ ok: boolean, reason?: string }>}
 */
export async function undoBuiltInNote(block, { plainFile } = {}) {
  if (checking()) return { ok: false, reason: "checking" };
  const target = notesPath();
  const isWindows = win()?.platform === "windows";
  for (let tries = NOTES_TRIES; tries > 0; tries--) {
    if (!isWindows && typeof plainFile === "function") {
      const state = await plainFile(target);
      if (state !== "plain") return { ok: false, reason: state };
    }
    /** @type {string | null} */
    let before;
    try {
      before = await readTextFile(target);
    } catch {
      return { ok: false, reason: "unreadable" };
    }
    if (typeof before !== "string") return { ok: false, reason: "absent" };
    const removed = removeBuiltInNote(before, block);
    if (!removed.ok || typeof removed.text !== "string") return { ok: false, reason: "changed" };
    try {
      await writeTextFile(target, removed.text, before);
      return { ok: true };
    } catch {
      if (tries === 1) return { ok: false, reason: "write-failed" };
    }
  }
  return { ok: false, reason: "write-failed" };
}
