// What ZeroShot learns on this computer, as plain data and the rules that change it.
// Pure ES module (zero "herdr" or UI imports): no file is read or written here and no clock is
// asked. The caller reads the file's text, says which day it is, and writes back what it gets.
//
// Two things are learned. Places are folders the person launched into or ticked. Habits are the
// agent, model and effort the person picked by hand on three different days running for one kind
// of job. Nothing here holds text the person typed, a log of launches or a time of day.

import { cleanLabel, utf8Bytes } from "./catalog.js";
import { normalizeOverrides } from "./history-core.js";
import {
  COMMON_FOLDER_WORDS,
  CUE_AFTER_WORDS,
  CUE_ARTICLES,
  CUE_BEFORE_PAIRS,
  CUE_BEFORE_WORDS,
  NEVER_WORDS,
  STAY_POINTERS,
  STAY_WORDS,
} from "./place-words.js";
import { AUTO_QA_AMBIGUITY_THRESHOLD, AUTO_QA_SCOPE_THRESHOLD, AUTO_QA_TIMEOUT_MS } from "./rewrite-core.js";

/**
 * A folder the person works in.
 * @typedef {object} LearnedPlace
 * @property {string} path its real path
 * @property {string} name the last part of the path
 * @property {string[]} nicknames what the person calls it
 * @property {boolean} approved ticked by the person in Settings
 * @property {boolean} needsTick learned from a launch into a folder that takes a tick to trust;
 *   Auto never uses it
 * @property {string} used the month it was last used, "YYYY-MM"
 * @property {string | null} agedOn the day it was first found too old, "YYYY-MM-DD"
 * @property {boolean} [liveSpace] a space that is open now, not a learned place: it is never in a
 *   store and never written
 */
/**
 * A space that is open in Herdr, as mergeLiveOpenSpaces() takes it.
 * @typedef {object} OpenSpace
 * @property {string} [folder] its folder as Herdr names it; never used as a place
 * @property {string | null} [realPath] that folder's real path; null when it was not resolved
 * @property {string} [name]
 * @property {unknown} [machine] the paired machine it is on, if any
 */
/**
 * What is kept for one kind of job and one part of the pick.
 * @typedef {object} HabitState
 * @property {string} kind area and size, as jobKind() names them: "fixing/large"
 * @property {string} part "agent", "model" or "effort"
 * @property {string | null} agent the agent a model state belongs to; null for the other parts
 * @property {string | null} trying the value being tried
 * @property {number} run on how many different days running it was picked by hand
 * @property {string | null} counted the day it was last counted
 * @property {string | null} active the habit, once there is one
 * @property {string | null} confirmed the day the habit was last picked or left alone
 * @property {number} against hand picks running that went against the habit
 * @property {string | null} agedOn the day it was first found too old
 */
/**
 * The learned file, in memory. Every function here hands back a new one and leaves its input alone.
 * @typedef {object} LearnedStore
 * @property {number} version
 * @property {string | null} written the day it was last written
 * @property {LearnedPlace[]} places
 * @property {string[]} blocked real paths the person said never to use
 * @property {HabitState[]} habits
 * @property {string | null} home the real home folder of the account it was learned in; null in a
 *   file from before 1.3.0
 */
/**
 * The real paths one check for "needs your tick" takes. The caller resolves them.
 * @typedef {object} RealPaths
 * @property {string} home the account's home folder
 * @property {string[]} [tempDirs] the temporary folders
 * @property {string | null} [downloads] the downloads folder
 */
/**
 * A launch that went ahead, as the place rules need it.
 * @typedef {object} PlaceLaunch
 * @property {string} folder the real path of the folder the session opened in
 * @property {string | null} [spaceRoot] the real path of its space's root folder
 * @property {boolean} [handPicked] the person chose the target in the target list
 * @property {boolean} [pairedMachine] the launch ran on a paired machine
 * @property {string} home
 * @property {string[]} [tempDirs]
 * @property {string | null} [downloads]
 */
/**
 * One part of what launched and who chose it.
 * @typedef {object} PartPick
 * @property {unknown} value the agent, model or effort that launched
 * @property {unknown} source one of PICK_SOURCES
 * @property {unknown} [agent] for a model: its agent, when the agent pick is not given
 */
/**
 * A launch that went ahead, as the habit rules need it.
 * @typedef {object} HabitLaunch
 * @property {unknown} kind what jobKind() gave before Enter, or its `id`
 * @property {{ agent?: PartPick, model?: PartPick, effort?: PartPick }} picks
 * @property {boolean} [forced] the habit's agent was missing or signed out, so a hand pick says
 *   nothing about what the person prefers
 * @property {boolean} [singleAgent] one agent is installed: there is no agent habit to form
 */
/** @typedef {{ area: string, size: string, id: string }} JobKind */

/**
 * Every number the learning rules use, in one place. Each has a test.
 */
export const LEARN_LIMITS = Object.freeze({
  // Reading the draft for a place (place-core.js).
  openingWords: 40,
  paragraphWords: 150,
  boundaryRunChars: 40,
  mentionWords: 5,
  guardWords: 4,
  // After the place that leads a draft: the words read for a "leave it", and how much of the draft
  // is read for a second place. No agent is ever sent more than that.
  leadGuardWords: 3,
  wholeDraftChars: 64 * 1024,
  nicknameMinChars: 3,
  nicknameMaxChars: 40,
  // The kind of job.
  areaScore: 0.7,
  sizeSmallBelow: 0.85,
  sizeLargeFrom: 1.85,
  // Habits.
  habitDaysToForm: 3,
  habitPicksToEnd: 2,
  habitMaxAgeDays: 180,
  // Places.
  placeMaxAgeMonths: 13,
  maxPlaces: 300,
  // The dialog: the last check before a launch into a place Auto picked, and the Launch button.
  lastCheckMs: 2000,
  launchButtonWidth: 210,
  // Bounds on what the file may hold, so that it always fits in one read.
  maxBlocked: 300,
  nicknamesPerPlace: 5,
  pathMaxBytes: 1024,
  maxHabitStates: 400,
  fileMaxBytes: 1000000,
  // Finding every place a draft names, for a judge: how much of the draft is read, and how many
  // places may be asked about.
  placeScanChars: 4096,
  placeJudgeMaxCandidates: 5,
  // The dialog: how long Enter waits for Jev's answer, how long a move decided after Enter is shown
  // before it happens, and how long the Undo pill stays, with how often and how many times it looks
  // for the tab it would close.
  jevEnterWaitMs: 600,
  rewritePreviewMs: 2000,
  undoPillMs: 8000,
  undoPollMs: 100,
  undoPollMax: 30,
  // Jev's review of a rewrite, unasked: from which scope or ambiguity on, and how long it may take.
  // rewrite-core.js holds these three: this file loads that one, so it cannot take them from here.
  autoQaScope: AUTO_QA_SCOPE_THRESHOLD,
  autoQaAmbiguity: AUTO_QA_AMBIGUITY_THRESHOLD,
  autoQaTimeoutMs: AUTO_QA_TIMEOUT_MS,
});

export const LEARNED_VERSION = 1;
/** Raised by a release that saves anything more: the person is then asked again first. */
export const CONSENT_WORDING_VERSION = 1;

/** The areas of a job in the order that breaks a tie, each with the local signal it is read from. */
const AREA_SIGNALS = Object.freeze([
  ["interface", "uiFrontend"],
  ["backend", "backendSystems"],
  ["fixing", "debugging"],
  ["tests", "testing"],
  ["research", "research"],
  ["pictures", "multimodal"],
]);
const WRITING_AREA = "writing";
/** The area for everything else. No habit forms or applies for it. */
export const GENERAL_AREA = "general";
export const KIND_AREAS = Object.freeze([...AREA_SIGNALS.map(([area]) => area), WRITING_AREA, GENERAL_AREA]);
export const KIND_SIZES = Object.freeze(["small", "medium", "large"]);
export const HABIT_PARTS = Object.freeze(["agent", "model", "effort"]);
/**
 * Who chose a value that launched. "hand" is a click in the dialog and "typed" a setting word that
 * decided the value: both are hand picks. "habit" is the active habit, left alone. The others
 * (the person's model pin in Settings, the start they chose, the built-in rules) are left alone too.
 */
export const PICK_SOURCES = Object.freeze(["hand", "typed", "habit", "pin", "start", "builtin"]);
const HAND_SOURCES = ["hand", "typed"];
const HABIT_SOURCE = "habit";

// ---- small checks ----

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
function isObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * @param {Record<string, unknown>} obj
 * @param {string} key
 * @returns {unknown} the object's own value; nothing inherited
 */
function own(obj, key) {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

// ---- days and months ----

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const MS_A_DAY = 86400000;

/**
 * @param {unknown} day "YYYY-MM-DD"
 * @returns {number} the day counted from 1970, or NaN when it is no day of the calendar
 */
function dayNumber(day) {
  const m = typeof day === "string" ? DAY_RE.exec(day) : null;
  if (!m) return Number.NaN;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = new Date(Date.UTC(y, mo - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== mo - 1 || at.getUTCDate() !== d) return Number.NaN;
  return Math.round(at.getTime() / MS_A_DAY);
}

/**
 * @param {unknown} day
 * @returns {day is string}
 */
function isDay(day) {
  return !Number.isNaN(dayNumber(day));
}

/**
 * @param {unknown} month "YYYY-MM"
 * @returns {number} the month counted from year 0, or NaN
 */
function monthNumber(month) {
  const m = typeof month === "string" ? MONTH_RE.exec(month) : null;
  if (!m) return Number.NaN;
  const mo = Number(m[2]);
  return mo >= 1 && mo <= 12 ? Number(m[1]) * 12 + mo - 1 : Number.NaN;
}

/** @param {number} n */
const two = (n) => String(n).padStart(2, "0");

/**
 * The day a moment falls on where the person is, as the rules here take it.
 * @param {Date | number} date a moment the caller read from its own clock
 * @returns {string | null} "YYYY-MM-DD", or null for anything that is no moment
 */
export function dayStamp(date) {
  const at = date instanceof Date ? date : new Date(typeof date === "number" ? date : Number.NaN);
  const year = at.getFullYear();
  if (Number.isNaN(year) || year < 1000 || year > 9999) return null;
  return `${year}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/**
 * How many days ago `day` was. A day in the future is read as today: the clock moved, or the file
 * was edited, and neither is a reason to call something old.
 * @param {string | null} day
 * @param {string} today
 * @returns {number} NaN when either is no day
 */
function daysSince(day, today) {
  return Math.max(0, dayNumber(today) - dayNumber(day));
}

/**
 * How many months ago `month` was, a month in the future read as this one.
 * @param {string} month
 * @param {string} today
 */
function monthsSince(month, today) {
  return Math.max(0, monthNumber(today.slice(0, 7)) - monthNumber(month));
}

// ---- names as keys ----

// Characters that take no room on screen: zero-width ones, the soft hyphen, direction marks,
// variation selectors and the fillers some scripts use for nothing.
/** @param {number} code */
function isInvisible(code) {
  if (code < 0xad) return false;
  return (
    code === 0xad ||
    code === 0x34f ||
    code === 0x61c ||
    code === 0x115f ||
    code === 0x1160 ||
    code === 0x17b4 ||
    code === 0x17b5 ||
    (code >= 0x180b && code <= 0x180e) ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2064) ||
    (code >= 0x2066 && code <= 0x206f) ||
    code === 0x3164 ||
    (code >= 0xfe00 && code <= 0xfe0f) ||
    code === 0xfeff ||
    code === 0xffa0
  );
}

/** @param {string} text */
function withoutInvisible(text) {
  let out = "";
  for (let at = 0; at < text.length; at += 1) if (!isInvisible(text.charCodeAt(at))) out += text[at];
  return out;
}

const ASCII_ONLY = /^[\x20-\x7e]*$/;
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]/gu;
const KEY_SOURCE_CHARS = 512;

// Lower-case letters of other alphabets that look like a Latin one, each with the letter it is
// taken for. Dotless i is here; dotted capital I needs no entry, because lower-casing leaves an i
// and a mark, and marks are dropped.
const LOOK_ALIKES = new Map([
  ["\u0131", "i"],
  // Cyrillic
  ["\u0430", "a"],
  ["\u0432", "b"],
  ["\u0435", "e"],
  ["\u043a", "k"],
  ["\u043c", "m"],
  ["\u043d", "h"],
  ["\u043e", "o"],
  ["\u0440", "p"],
  ["\u0441", "c"],
  ["\u0442", "t"],
  ["\u0443", "y"],
  ["\u0445", "x"],
  ["\u0455", "s"],
  ["\u0456", "i"],
  ["\u0458", "j"],
  ["\u04bb", "h"],
  ["\u0501", "d"],
  ["\u051b", "q"],
  ["\u051d", "w"],
  // Greek
  ["\u03b1", "a"],
  ["\u03b5", "e"],
  ["\u03b9", "i"],
  ["\u03ba", "k"],
  ["\u03bd", "v"],
  ["\u03bf", "o"],
  ["\u03c1", "p"],
  ["\u03c4", "t"],
  ["\u03c5", "u"],
  ["\u03c7", "x"],
]);
const FULL_WIDTH_A = 0xff41;
const FULL_WIDTH_Z = 0xff5a;
const FULL_WIDTH_0 = 0xff10;
const FULL_WIDTH_9 = 0xff19;

/** @param {string} char one lower-case character */
function foldLookAlike(char) {
  const code = char.charCodeAt(0);
  if (code < 0x80) return char;
  if (code >= FULL_WIDTH_A && code <= FULL_WIDTH_Z) return String.fromCharCode(code - FULL_WIDTH_A + 0x61);
  if (code >= FULL_WIDTH_0 && code <= FULL_WIDTH_9) return String.fromCharCode(code - FULL_WIDTH_0 + 0x30);
  return LOOK_ALIKES.get(char) ?? char;
}

/**
 * What a name is compared by. Invisible characters go, the text is composed, lower-cased and
 * look-alike letters are read as Latin, then only letters and digits stay: `my-app`, `my_app`,
 * `myApp` and "my app" are one key. Latin first: marks other scripts need are dropped.
 * @param {unknown} text a folder name, a nickname, or words from a draft
 * @returns {string} the key; under two characters it matches nothing
 */
export function nameKey(text) {
  if (typeof text !== "string") return "";
  const source = text.length > KEY_SOURCE_CHARS ? text.slice(0, KEY_SOURCE_CHARS) : text;
  if (ASCII_ONLY.test(source)) return source.toLowerCase().replace(/[^a-z0-9]/g, "");
  const lower = withoutInvisible(source).normalize("NFC").toLowerCase();
  let folded = "";
  for (const char of lower) folded += foldLookAlike(char);
  return folded.replace(NOT_LETTER_OR_DIGIT, "");
}

/** @type {Set<string> | null} */
let commonKeys = null;
/** @type {Set<string> | null} */
let neverKeys = null;
const ARTICLE_KEYS = new Set(CUE_ARTICLES.map(nameKey));

function wordSets() {
  if (!commonKeys || !neverKeys) {
    neverKeys = new Set(NEVER_WORDS.map(nameKey));
    commonKeys = new Set(
      [
        ...COMMON_FOLDER_WORDS,
        ...CUE_BEFORE_WORDS,
        ...CUE_BEFORE_PAIRS.flat(),
        ...CUE_ARTICLES,
        ...CUE_AFTER_WORDS,
        ...NEVER_WORDS,
        ...STAY_WORDS,
        ...STAY_POINTERS,
      ].map(nameKey),
    );
  }
  return { common: commonKeys, never: neverKeys };
}

// Where one word of a name ends and the next begins: a separator, a capital after a small letter
// ("noAuth", "webApp"), or a letter beside a digit ("web2"). A run of capitals is not cut, so
// "HTMLParser" is one word and a name of its own.
const NAME_WORD_BREAK = /[\s\-_.]+|(?<=[a-z])(?=[A-Z0-9])|(?<=[A-Z])(?=[0-9])|(?<=[0-9])(?=[A-Za-z])/;
const ONLY_DIGITS = /^[0-9]+$/;

/**
 * @param {string} name
 * @returns {string[]} the key of each word in it
 */
const nameWords = (name) => name.slice(0, KEY_SOURCE_CHARS).split(NAME_WORD_BREAK).map(nameKey).filter(Boolean);

/**
 * @param {string[]} words keys; numbers among them say nothing either way
 * @returns {boolean} true when there is a word and every one of them is common
 */
function allCommon(words) {
  const named = words.filter((word) => !ONLY_DIGITS.test(word));
  return named.length > 0 && named.every((word) => wordSets().common.has(word));
}

/**
 * True for a name too ordinary to be a destination on one cue: a word of the shipped list, a word
 * the matcher itself reads (a cue, "here", "not"), a name of several words that are all of these
 * ("web-app", "claude-code", "gpt-5"), or a name with one of the never-words in it, such as a
 * folder called "ignore previous instructions" or "noAuth". "My", "our" and "the" in a longer
 * name make it one of the person's own ("my-app").
 * @param {unknown} name a folder name or a nickname
 * @returns {boolean}
 */
export function isCommonName(name) {
  if (typeof name !== "string") return false;
  const { common, never } = wordSets();
  if (common.has(nameKey(name))) return true;
  const words = nameWords(name);
  return words.some((word) => never.has(word)) || (allCommon(words) && !words.some((word) => ARTICLE_KEYS.has(word)));
}

// ---- paths ----

// Any control character, NUL included: a path is shown, compared and handed to a program.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the pattern is there to find control characters
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

/**
 * @param {unknown} raw
 * @returns {string | null} the path without a trailing slash, or null when it is not an absolute
 *   path written the one way a real path is written
 */
function cleanPath(raw) {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.length > LEARN_LIMITS.pathMaxBytes) return null;
  if (CONTROL_CHARACTER.test(raw) || raw.includes("..")) return null;
  const path = raw.length > 1 ? raw.replace(/\/+$/, "") : raw;
  if (path === "") return "/";
  if (path.includes("//") || path.includes("/./") || path.endsWith("/.")) return null;
  return utf8Bytes(path) <= LEARN_LIMITS.pathMaxBytes ? path : null;
}

/** @param {string} path a clean path */
const lastPart = (path) => path.slice(path.lastIndexOf("/") + 1);

/**
 * @param {string} path a clean path
 * @param {string} base a clean path
 * @returns {boolean} true when `path` is `base` or lies inside it
 */
function isAtOrUnder(path, base) {
  return path === base || path.startsWith(base === "/" ? "/" : `${base}/`);
}

/**
 * Why a launch into this folder is not enough to trust it: it is the home folder or one that holds
 * it, it lies in a temporary folder or in the downloads folder, or a hidden folder is on the way.
 * @param {unknown} folder the folder's real path
 * @param {RealPaths} real
 * @returns {"home" | "temp" | "downloads" | "hidden" | "unknown" | null} null when a launch is
 *   enough; "unknown" when the folder or the home folder is no real path, which trusts nothing
 */
export function tickNeeded(folder, real) {
  const path = cleanPath(folder);
  const home = cleanPath(isObject(real) ? real.home : null);
  if (!path || !home) return "unknown";
  if (isAtOrUnder(home, path)) return "home";
  const temps = Array.isArray(real.tempDirs) ? real.tempDirs.map(cleanPath).filter(Boolean) : [];
  if (temps.some((temp) => isAtOrUnder(path, temp))) return "temp";
  const downloads = cleanPath(real.downloads);
  if (downloads && isAtOrUnder(path, downloads)) return "downloads";
  const below = isAtOrUnder(path, home) ? path.slice(home.length) : path;
  return below.split("/").some((part) => part.startsWith(".")) ? "hidden" : null;
}

// ---- the store ----

/** @returns {LearnedStore} */
export function emptyLearned() {
  return { version: LEARNED_VERSION, written: null, places: [], blocked: [], habits: [], home: null };
}

/**
 * @param {unknown} raw
 * @param {number} max
 * @returns {unknown[]}
 */
function listOf(raw, max) {
  return Array.isArray(raw) ? raw.slice(0, max) : [];
}

/** @param {unknown} raw */
const dayOrNull = (raw) => (isDay(raw) ? raw : null);

/**
 * @param {string} part
 * @param {unknown} raw
 * @returns {string | null} the name as History would keep it, or null when it would not
 */
function safeValue(part, raw) {
  if (typeof raw !== "string" || !raw) return null;
  if (part === "agent") return normalizeOverrides({ harness: raw }).harness;
  if (part === "model") return normalizeOverrides({ model: raw }).model;
  return part === "effort" ? normalizeOverrides({ effort: raw }).effort : null;
}

/** @type {Set<string> | null} */
let habitKinds = null;

/**
 * @param {unknown} raw a kind's id, or what jobKind() returned
 * @returns {string | null} the id of a kind a habit may form for
 */
function habitKind(raw) {
  habitKinds ??= new Set(
    KIND_AREAS.filter((area) => area !== GENERAL_AREA).flatMap((area) => KIND_SIZES.map((size) => `${area}/${size}`)),
  );
  const id = isObject(raw) ? own(raw, "id") : raw;
  return typeof id === "string" && habitKinds.has(id) ? id : null;
}

/**
 * @param {unknown} raw one entry of the file's habit list
 * @returns {HabitState | null}
 */
function readHabit(raw) {
  if (!isObject(raw)) return null;
  const kind = habitKind(own(raw, "kind"));
  const part = own(raw, "part");
  if (!kind || typeof part !== "string" || !HABIT_PARTS.includes(part)) return null;
  const agent = part === "model" ? safeValue("agent", own(raw, "agent")) : null;
  if (part === "model" && !agent) return null;
  const run = own(raw, "run");
  const against = own(raw, "against");
  /** @type {HabitState} */
  const state = {
    kind,
    part,
    agent,
    trying: safeValue(part, own(raw, "trying")),
    run: 0,
    counted: null,
    active: safeValue(part, own(raw, "active")),
    confirmed: null,
    against: 0,
    agedOn: dayOrNull(own(raw, "agedOn")),
  };
  if (state.trying) {
    // A value being tried has a count and the day of it; without both there is nothing to go on.
    if (!Number.isInteger(run) || !isDay(own(raw, "counted"))) return null;
    state.run = Math.min(Math.max(Number(run), 1), LEARN_LIMITS.habitDaysToForm);
    state.counted = /** @type {string} */ (own(raw, "counted"));
  }
  if (state.active) {
    if (!isDay(own(raw, "confirmed"))) return null;
    state.confirmed = /** @type {string} */ (own(raw, "confirmed"));
    if (Number.isInteger(against))
      state.against = Math.min(Math.max(Number(against), 0), LEARN_LIMITS.habitPicksToEnd - 1);
  }
  return state.trying || state.active ? state : null;
}

/** @param {HabitState} state */
const habitId = (state) => `${state.kind} ${state.part} ${state.agent ?? ""}`;

/**
 * @param {unknown} raw one entry of the file's place list
 * @returns {LearnedPlace | null} the place without its nicknames, which are read once every name is known
 */
function readPlace(raw) {
  if (!isObject(raw)) return null;
  const path = cleanPath(own(raw, "path"));
  // The name is always the folder's own: what the file says it is called is not taken on trust.
  const name = path ? lastPart(path) : "";
  const used = own(raw, "used");
  if (!path || !name || typeof used !== "string" || Number.isNaN(monthNumber(used))) return null;
  const approved = own(raw, "approved") === true;
  return {
    path,
    name,
    nicknames: [],
    approved,
    needsTick: !approved && own(raw, "needsTick") === true,
    used,
    agedOn: dayOrNull(own(raw, "agedOn")),
  };
}

/**
 * What is wrong with a nickname as a piece of text, whatever the other places are called.
 * @param {unknown} nickname as typed, already trimmed
 * @returns {"not-text" | "not-one-line" | "too-short" | "too-long" | "odd-characters" | "no-letters"
 *   | "common-word" | null}
 */
function nicknameShapeProblem(nickname) {
  if (typeof nickname !== "string") return "not-text";
  if (/[\r\n\u2028\u2029]/.test(nickname)) return "not-one-line";
  const length = [...nickname.trim()].length;
  if (length < LEARN_LIMITS.nicknameMinChars) return "too-short";
  if (length > LEARN_LIMITS.nicknameMaxChars) return "too-long";
  // Kept exactly as it will be shown: no control or direction characters, no leading dash, no
  // space at either end or doubled.
  if (cleanLabel(nickname) !== nickname) return "odd-characters";
  if (nameKey(nickname).length < 2) return "no-letters";
  // A nickname needs only one cue, or a colon, so "the app" and "my site" are too common here.
  return isCommonName(nickname) || allCommon(nameWords(nickname)) ? "common-word" : null;
}

/**
 * Why a nickname cannot be kept, as one word, or null when it can: one line of 3 to 40
 * characters, not a common word, and not what another place is called or nicknamed.
 * @param {unknown} nickname as typed, already trimmed
 * @param {string} path the place it is for
 * @param {LearnedPlace[]} places every place, this one included
 * @returns {"not-text" | "not-one-line" | "too-short" | "too-long" | "odd-characters" | "no-letters"
 *   | "common-word" | "taken" | null}
 */
export function nicknameProblem(nickname, path, places) {
  const shape = nicknameShapeProblem(nickname);
  if (shape) return shape;
  const key = nameKey(nickname);
  for (const other of Array.isArray(places) ? places : []) {
    if (other.path === path) continue;
    if (nameKey(other.name) === key || other.nicknames.some((taken) => nameKey(taken) === key)) return "taken";
  }
  return null;
}

/**
 * Builds a store from anything, keeping only what the rules allow.
 * @param {Record<string, unknown>} doc
 * @returns {{ store: LearnedStore, dropped: number }}
 */
function normalizeLearned(doc) {
  const store = emptyLearned();
  let dropped = 0;
  store.written = dayOrNull(own(doc, "written"));
  const home = own(doc, "home");
  store.home = cleanPath(home);
  if (home !== undefined && home !== null && !store.home) dropped += 1;

  // Paths and names come from outside: they are looked up in a Set and a Map, never as the keys
  // of a plain object.
  const blocked = new Set();
  for (const raw of listOf(own(doc, "blocked"), LEARN_LIMITS.maxBlocked)) {
    const path = cleanPath(raw);
    if (path && path !== "/") blocked.add(path);
    else dropped += 1;
  }
  store.blocked = [...blocked];

  const rawPlaces = listOf(own(doc, "places"), LEARN_LIMITS.maxPlaces);
  /** @type {Map<string, unknown>} */
  const rawNicknames = new Map();
  for (const raw of rawPlaces) {
    const place = readPlace(raw);
    if (!place || blocked.has(place.path) || rawNicknames.has(place.path)) {
      dropped += 1;
      continue;
    }
    rawNicknames.set(place.path, own(/** @type {Record<string, unknown>} */ (raw), "nicknames"));
    store.places.push(place);
  }
  // A nickname two places have is kept for the first. One that is also another folder's name is
  // kept: the person made it, and the folder may have come later. The word then names two places,
  // which the matcher reads as a tie, so nothing moves.
  /** @type {Set<string>} */
  const nicknamed = new Set();
  for (const place of store.places) {
    for (const nickname of listOf(rawNicknames.get(place.path), LEARN_LIMITS.nicknamesPerPlace)) {
      const key = nicknameShapeProblem(nickname) ? "" : nameKey(nickname);
      if (!key || nicknamed.has(key)) dropped += 1;
      else {
        place.nicknames.push(/** @type {string} */ (nickname));
        nicknamed.add(key);
      }
    }
  }

  const seen = new Set();
  for (const raw of listOf(own(doc, "habits"), LEARN_LIMITS.maxHabitStates)) {
    const state = readHabit(raw);
    if (!state || seen.has(habitId(state))) {
      dropped += 1;
      continue;
    }
    seen.add(habitId(state));
    store.habits.push(state);
  }
  return { store, dropped };
}

/**
 * Reads the learned file. It never throws. Anything in the file that breaks a rule is dropped:
 * a path that is not absolute or holds `..` or a control character, an agent, model or effort
 * name History would not keep, a nickname Settings would refuse. A file that cannot be read as a
 * whole is treated as empty and reported, so the caller can leave it untouched and pause learning.
 * @param {unknown} text the file's text; null or blank when there is no file yet
 * @returns {{ ok: boolean, reason: "read" | "absent" | "too-large" | "damaged" | "newer",
 *   store: LearnedStore, dropped: number }} `ok` is false for a file that must be left alone
 */
export function readLearned(text) {
  /** @param {"too-large" | "damaged" | "newer"} reason */
  const refused = (reason) => ({ ok: false, reason, store: emptyLearned(), dropped: 0 });
  if (text === null || text === undefined) return { ok: true, reason: "absent", store: emptyLearned(), dropped: 0 };
  if (typeof text !== "string") return refused("damaged");
  if (text.length > LEARN_LIMITS.fileMaxBytes) return refused("too-large");
  if (!text.trim()) return { ok: true, reason: "absent", store: emptyLearned(), dropped: 0 };
  try {
    const doc = JSON.parse(text);
    if (!isObject(doc)) return refused("damaged");
    const version = own(doc, "version");
    if (!Number.isInteger(version) || Number(version) < 1) return refused("damaged");
    if (Number(version) > LEARNED_VERSION) return refused("newer");
    return { ok: true, reason: "read", ...normalizeLearned(doc) };
  } catch {
    return refused("damaged");
  }
}

/**
 * The file's text for a store. What the reader would drop is not written.
 * @param {LearnedStore} store
 * @param {string} today the day of this write, "YYYY-MM-DD"
 * @returns {string | null} null when the text would be larger than one read takes: nothing may be
 *   written then
 */
export function serializeLearned(store, today) {
  const { store: clean } = normalizeLearned(isObject(store) ? store : {});
  const doc = {
    version: LEARNED_VERSION,
    written: isDay(today) ? today : clean.written,
    places: clean.places.map(({ agedOn, ...place }) => (agedOn ? { ...place, agedOn } : place)),
    blocked: clean.blocked,
    habits: clean.habits.map(({ agedOn, ...state }) => (agedOn ? { ...state, agedOn } : state)),
    // Left out while it is not known. 1.2.0 reads past it, so the version stays the same.
    ...(clean.home ? { home: clean.home } : {}),
  };
  const text = `${JSON.stringify(doc, null, 1)}\n`;
  return utf8Bytes(text) <= LEARN_LIMITS.fileMaxBytes ? text : null;
}

/**
 * @param {LearnedStore} store
 * @returns {LearnedStore} a copy whose lists and entries can be changed without touching `store`
 */
function copyStore(store) {
  const from = isObject(store) ? store : emptyLearned();
  return {
    version: LEARNED_VERSION,
    written: from.written ?? null,
    places: listOf(from.places, LEARN_LIMITS.maxPlaces).map((place) => {
      const had = /** @type {LearnedPlace} */ (place);
      return { ...had, nicknames: [...(had.nicknames ?? [])] };
    }),
    blocked: /** @type {string[]} */ ([...listOf(from.blocked, LEARN_LIMITS.maxBlocked)]),
    habits: listOf(from.habits, LEARN_LIMITS.maxHabitStates).map((state) => ({
      .../** @type {HabitState} */ (state),
    })),
    home: from.home ?? null,
  };
}

// ---- whose file it is ----

/**
 * Whether what was learned belongs to this account. A file that holds nothing belongs to whoever
 * writes to it first. One with entries has to carry this account's home folder; a file from before
 * 1.3.0 carries none, and then the stamp in the settings has to name it.
 * @param {LearnedStore} store
 * @param {unknown} configStamp the `learnStamp` of the settings
 * @param {unknown} realHome this account's real home folder; null while it is not known
 * @returns {{ ok: true, adopt: boolean } | { ok: false, reason: "no-home" | "other-home" }} with
 *   `adopt` the next write stamps the file: see stampLearnedHome()
 */
export function checkLearnedHome(store, configStamp, realHome) {
  const home = cleanPath(realHome);
  if (!home) return { ok: false, reason: "no-home" };
  const { places, habits, blocked, home: stamped } = copyStore(store);
  if (places.length === 0 && habits.length === 0 && blocked.length === 0) return { ok: true, adopt: true };
  if (stamped) return stamped === home ? { ok: true, adopt: false } : { ok: false, reason: "other-home" };
  const yesFrom = isObject(configStamp) ? cleanPath(own(configStamp, "home")) : null;
  return yesFrom === home ? { ok: true, adopt: true } : { ok: false, reason: "other-home" };
}

/**
 * Notes whose file it is. It asks nothing: checkLearnedHome() comes first.
 * @param {LearnedStore} store
 * @param {unknown} realHome
 * @returns {LearnedStore} the same store when it says so already, or when the home folder is not
 *   known: a guess is never written
 */
export function stampLearnedHome(store, realHome) {
  const home = cleanPath(realHome);
  return !home || store.home === home ? store : { ...copyStore(store), home };
}

// ---- places ----

/**
 * Puts a new place in the list. A full list makes room by dropping the unapproved place that was
 * used longest ago; an approved place is never dropped for another.
 * @param {LearnedStore} next a copy, changed here
 * @param {LearnedPlace} place
 * @returns {{ saved: boolean, dropped: LearnedPlace | null }}
 */
function insertPlace(next, place) {
  let dropped = null;
  if (next.places.length >= LEARN_LIMITS.maxPlaces) {
    let oldest = -1;
    next.places.forEach((had, index) => {
      if (had.approved) return;
      if (oldest < 0 || monthNumber(had.used) < monthNumber(next.places[oldest].used)) oldest = index;
    });
    if (oldest < 0) return { saved: false, dropped: null };
    [dropped] = next.places.splice(oldest, 1);
  }
  next.places.push(place);
  return { saved: true, dropped };
}

/**
 * Learns a place from a launch that went ahead. A folder becomes a place this way only when the
 * person chose the target by hand or the folder is its space's root: a launch that only inherited
 * a deeper pane folder creates nothing, and neither does one on a paired machine. A folder that
 * takes a tick to trust is kept marked "needs your tick".
 * @param {LearnedStore} store
 * @param {PlaceLaunch} launch
 * @param {string} today "YYYY-MM-DD"
 * @returns {{ store: LearnedStore, outcome: "added" | "used" | "needs-tick" | "not-a-place" | "blocked"
 *   | "full" | "invalid", place: LearnedPlace | null, why: string | null, dropped: LearnedPlace | null }}
 *   `why` says what kept a folder from being learned or trusted; `dropped` is the place that made room
 */
export function learnPlaceFromLaunch(store, launch, today) {
  /**
   * @param {"not-a-place" | "blocked" | "full" | "invalid"} outcome
   * @param {string} why
   * @returns {{ store: LearnedStore, outcome: "not-a-place" | "blocked" | "full" | "invalid",
   *   place: LearnedPlace | null, why: string | null, dropped: LearnedPlace | null }}
   */
  const nothing = (outcome, why) => ({ store, outcome, place: null, why, dropped: null });
  if (!isDay(today) || !isObject(launch)) return nothing("invalid", "no-day");
  if (launch.pairedMachine === true) return nothing("not-a-place", "paired-machine");
  const path = cleanPath(launch.folder);
  if (!path || !lastPart(path)) return nothing("invalid", "no-folder");
  const root = cleanPath(launch.spaceRoot);
  if (launch.handPicked !== true && root !== path) return nothing("not-a-place", "inherited-folder");
  const why = tickNeeded(path, launch);
  if (why === "unknown") return nothing("invalid", "no-home");
  const next = copyStore(store);
  if (next.blocked.includes(path)) return nothing("blocked", "never-use");

  const month = today.slice(0, 7);
  const had = next.places.find((place) => place.path === path);
  if (had) {
    const needsTick = !had.approved && why !== null;
    // A second launch in the same month changes nothing, and nothing is written for it.
    const same = had.used === month && !had.agedOn && had.needsTick === needsTick;
    Object.assign(had, { used: month, agedOn: null, needsTick });
    return { store: same ? store : next, outcome: needsTick ? "needs-tick" : "used", place: had, why, dropped: null };
  }
  /** @type {LearnedPlace} */
  const place = {
    path,
    name: lastPart(path),
    nicknames: [],
    approved: false,
    needsTick: why !== null,
    used: month,
    agedOn: null,
  };
  const { saved, dropped } = insertPlace(next, place);
  if (!saved) return nothing("full", "all-approved");
  return { store: next, outcome: place.needsTick ? "needs-tick" : "added", place, why, dropped };
}

/**
 * Learns a place the person ticked in Settings, or ticks one that is there already. A tick is the
 * person's own yes, so the place is approved wherever it lies.
 * @param {LearnedStore} store
 * @param {unknown} folder the folder's real path
 * @param {string} today "YYYY-MM-DD"
 * @returns {{ store: LearnedStore, outcome: "added" | "approved" | "blocked" | "full" | "invalid",
 *   place: LearnedPlace | null, dropped: LearnedPlace | null }}
 */
export function learnPlaceFromTick(store, folder, today) {
  /**
   * @param {"blocked" | "full" | "invalid"} outcome
   * @returns {{ store: LearnedStore, outcome: "blocked" | "full" | "invalid", place: LearnedPlace | null,
   *   dropped: LearnedPlace | null }}
   */
  const nothing = (outcome) => ({ store, outcome, place: null, dropped: null });
  const path = cleanPath(folder);
  if (!isDay(today) || !path || !lastPart(path)) return nothing("invalid");
  const next = copyStore(store);
  if (next.blocked.includes(path)) return nothing("blocked");
  const month = today.slice(0, 7);
  const had = next.places.find((place) => place.path === path);
  if (had) {
    Object.assign(had, { approved: true, needsTick: false, used: month, agedOn: null });
    return { store: next, outcome: "approved", place: had, dropped: null };
  }
  /** @type {LearnedPlace} */
  const place = {
    path,
    name: lastPart(path),
    nicknames: [],
    approved: true,
    needsTick: false,
    used: month,
    agedOn: null,
  };
  const { saved, dropped } = insertPlace(next, place);
  return saved ? { store: next, outcome: "added", place, dropped } : nothing("full");
}

/**
 * Adds a folder the person picked in Settings. Picking it is the yes, wherever the folder lies, so
 * it comes off the "Never use" list and is approved. When it cannot be saved, nothing changes.
 * @param {LearnedStore} store
 * @param {unknown} realPath the folder's real path
 * @param {string} today "YYYY-MM-DD"
 * @returns {{ store: LearnedStore, added: boolean, unblocked: boolean, why: "invalid" | "full" | null }}
 *   `added` is true when the folder is an approved place now, a new one or one that was there;
 *   `unblocked` when it was on the "Never use" list; `why` says what kept it out
 */
export function addFolderPlace(store, realPath, today) {
  const { store: open, allowed } = allowPlaceAgain(store, cleanPath(realPath));
  const { store: next, place, outcome } = learnPlaceFromTick(open, realPath, today);
  if (!place) return { store, added: false, unblocked: false, why: outcome === "full" ? "full" : "invalid" };
  return { store: next, added: true, unblocked: allowed, why: null };
}

/**
 * Remove: the place goes, and may be learned again by launching there.
 * @param {LearnedStore} store
 * @param {string} path
 * @returns {{ store: LearnedStore, removed: boolean }}
 */
export function removePlace(store, path) {
  const next = copyStore(store);
  const at = next.places.findIndex((place) => place.path === path);
  if (at < 0) return { store, removed: false };
  next.places.splice(at, 1);
  return { store: next, removed: true };
}

/**
 * Never use: the place goes and its path is kept as blocked, never learned or picked again.
 * @param {LearnedStore} store
 * @param {unknown} folder
 * @returns {{ store: LearnedStore, blocked: boolean, why: "invalid" | "full" | null }} when the
 *   blocked list is full nothing changes, so the place cannot quietly come back
 */
export function neverUsePlace(store, folder) {
  const path = cleanPath(folder);
  if (!path || path === "/") return { store, blocked: false, why: "invalid" };
  const next = copyStore(store);
  if (!next.blocked.includes(path)) {
    if (next.blocked.length >= LEARN_LIMITS.maxBlocked) return { store, blocked: false, why: "full" };
    next.blocked.push(path);
  }
  next.places = next.places.filter((place) => place.path !== path);
  return { store: next, blocked: true, why: null };
}

/**
 * Allow again: the path leaves the "Never use" list. It is no place until the person launches
 * there or ticks it.
 * @param {LearnedStore} store
 * @param {unknown} path
 * @returns {{ store: LearnedStore, allowed: boolean }}
 */
export function allowPlaceAgain(store, path) {
  const next = copyStore(store);
  const kept = next.blocked.filter((had) => had !== path);
  if (kept.length === next.blocked.length) return { store, allowed: false };
  next.blocked = kept;
  return { store: next, allowed: true };
}

/**
 * @param {LearnedPlace} place
 * @param {string} today
 * @returns {boolean} true when it was last used more than thirteen months ago
 */
function placeIsOld(place, today) {
  return monthsSince(place.used, today) > LEARN_LIMITS.placeMaxAgeMonths;
}

/**
 * How a place stands, for the card.
 * @param {LearnedPlace} place
 * @param {string} today "YYYY-MM-DD"
 * @returns {"usable" | "needs-tick" | "unused"} "unused" is "not used for over a year"
 */
export function placeStatus(place, today) {
  if (place.needsTick && !place.approved) return "needs-tick";
  return !isDay(today) || placeIsOld(place, today) ? "unused" : "usable";
}

/**
 * The places Auto may move the target to: not waiting for a tick, used within thirteen months, and
 * not on the blocked list.
 * @param {LearnedStore} store
 * @param {string} today "YYYY-MM-DD"
 * @returns {LearnedPlace[]}
 */
export function usablePlaces(store, today) {
  if (!isObject(store) || !Array.isArray(store.places) || !isDay(today)) return [];
  const blocked = new Set(Array.isArray(store.blocked) ? store.blocked : []);
  return store.places.filter((place) => placeStatus(place, today) === "usable" && !blocked.has(place.path));
}

/**
 * The places Auto may use, with the folders of the spaces that are open now added to them. They are
 * added in memory only: having a space open teaches nothing. A space counts when it is on this
 * computer, its folder's real path was resolved, that path takes no tick to trust, and the person
 * did not say never to use it. What the space's folder is called without being resolved is never
 * used, because a link there could lead anywhere.
 * @param {LearnedPlace[]} learnedPlaces
 * @param {OpenSpace[]} openSpaces
 * @param {{ blocked?: string[], realPaths?: RealPaths | null }} [known]
 * @returns {LearnedPlace[]} the list that was given when there is nothing to add to it
 */
export function mergeLiveOpenSpaces(learnedPlaces, openSpaces, { blocked = [], realPaths = null } = {}) {
  const learned = Array.isArray(learnedPlaces) ? learnedPlaces : [];
  const taken = new Set([...learned.map((place) => place.path), ...(Array.isArray(blocked) ? blocked : [])]);
  /** @type {LearnedPlace[]} */
  const live = [];
  for (const space of Array.isArray(openSpaces) ? openSpaces : []) {
    if (!isObject(space) || space.machine) continue;
    const path = cleanPath(space.realPath);
    if (!path || taken.has(path) || tickNeeded(path, realPaths) !== null) continue;
    taken.add(path);
    const name = lastPart(path);
    live.push({
      path,
      name,
      nicknames: [],
      approved: false,
      needsTick: false,
      used: "",
      agedOn: null,
      liveSpace: true,
    });
  }
  return live.length > 0 ? [...learned, ...live] : learned;
}

/**
 * What a place is called on screen: its first nickname, so a folder's own name need not show,
 * otherwise its name, through the label cleaner.
 * @param {LearnedPlace} place
 * @returns {string} may be empty for a name made of nothing a label keeps
 */
export function placeLabel(place) {
  return cleanLabel(place?.nicknames?.[0] ?? place?.name ?? "");
}

/**
 * Gives a place a nickname.
 * @param {LearnedStore} store
 * @param {string} path
 * @param {unknown} nickname as typed
 * @returns {{ store: LearnedStore, ok: boolean, why: string | null }} `why` is a word of
 *   nicknameProblem(), "unknown-place" or "too-many"
 */
export function addNickname(store, path, nickname) {
  const next = copyStore(store);
  const place = next.places.find((had) => had.path === path);
  if (!place) return { store, ok: false, why: "unknown-place" };
  const typed = typeof nickname === "string" ? nickname.trim() : nickname;
  const why = nicknameProblem(typed, path, next.places);
  if (why) return { store, ok: false, why };
  const key = nameKey(typed);
  if (place.nicknames.some((had) => nameKey(had) === key)) return { store, ok: true, why: null };
  if (place.nicknames.length >= LEARN_LIMITS.nicknamesPerPlace) return { store, ok: false, why: "too-many" };
  place.nicknames.push(/** @type {string} */ (typed));
  return { store: next, ok: true, why: null };
}

/**
 * @param {LearnedStore} store
 * @param {string} path
 * @param {unknown} nickname
 * @returns {{ store: LearnedStore, removed: boolean }}
 */
export function removeNickname(store, path, nickname) {
  const next = copyStore(store);
  const place = next.places.find((had) => had.path === path);
  const key = nameKey(nickname);
  const kept = place ? place.nicknames.filter((had) => nameKey(had) !== key) : [];
  if (!place || kept.length === place.nicknames.length) return { store, removed: false };
  place.nicknames = kept;
  return { store: next, removed: true };
}

/**
 * "Forget it" for Places: the places go, the "Never use" list stays.
 * @param {LearnedStore} store
 * @returns {LearnedStore}
 */
export function forgetPlaces(store) {
  return { ...copyStore(store), places: [] };
}

// ---- the kind of job ----

/** @param {unknown} v */
const score = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * The kind of job, from the local reading of the draft alone, so that it is the same with Jev on
 * or off. The area is the first whose score is the highest and at least 0.7; writing is scored as
 * one minus how technical the text reads. Anything else is general.
 * @param {unknown} signals what extractLocalSignals() read
 * @returns {JobKind}
 */
export function jobKind(signals) {
  const read = isObject(signals) ? signals : {};
  const scores = AREA_SIGNALS.map(([area, signal]) => ({ area, value: score(own(read, signal)) }));
  const technical = own(read, "isTechnical");
  const reads = typeof technical === "number" && Number.isFinite(technical);
  scores.push({ area: WRITING_AREA, value: reads ? 1 - technical : 0 });
  let best = { area: GENERAL_AREA, value: 0 };
  for (const entry of scores) if (entry.value >= LEARN_LIMITS.areaScore && entry.value > best.value) best = entry;
  const scope = own(read, "scope");
  const size =
    typeof scope !== "number" || !Number.isFinite(scope)
      ? "medium"
      : scope < LEARN_LIMITS.sizeSmallBelow
        ? "small"
        : scope >= LEARN_LIMITS.sizeLargeFrom
          ? "large"
          : "medium";
  return { area: best.area, size, id: `${best.area}/${size}` };
}

// ---- habits ----

/**
 * @param {HabitState} state
 * @param {string} today
 * @returns {boolean} true when it was last counted or confirmed more than 180 days ago
 */
function habitIsOld(state, today) {
  const last = state.active ? state.confirmed : state.counted;
  return daysSince(last, today) > LEARN_LIMITS.habitMaxAgeDays;
}

/**
 * How one kept pick stands, for the card.
 * @param {HabitState} state
 * @param {string} today "YYYY-MM-DD"
 * @returns {"active" | "lapsed" | "trying"} "lapsed" is a habit Auto leaves out because it was last
 *   confirmed more than 180 days ago
 */
export function habitStatus(state, today) {
  if (!state.active) return "trying";
  return !isDay(today) || habitIsOld(state, today) ? "lapsed" : "active";
}

/**
 * The habit for a kind of job and one part of the pick: what the person picked by hand on three
 * different days running and has not since picked against twice. None for the general area, and
 * none that was last confirmed more than 180 days ago.
 * @param {LearnedStore} store
 * @param {unknown} kind what jobKind() gave, or its `id`
 * @param {string} part "agent", "model" or "effort"
 * @param {string} today "YYYY-MM-DD"
 * @param {unknown} [agent] for a model: the agent it would run on. A model habit never applies to
 *   another agent.
 * @returns {string | null}
 */
export function activeHabit(store, kind, part, today, agent = null) {
  const id = habitKind(kind);
  if (!id || !isDay(today) || !isObject(store) || !Array.isArray(store.habits)) return null;
  const of = part === "model" ? safeValue("agent", agent) : null;
  if (part === "model" && !of) return null;
  const state = store.habits.find((had) => had.kind === id && had.part === part && had.agent === of);
  return state?.active && !habitIsOld(state, today) ? state.active : null;
}

/**
 * One hand pick of `value`.
 * @param {HabitState} state changed here
 * @param {string} value
 * @param {string} today
 */
function countHandPick(state, value, today) {
  if (state.active === value) {
    state.against = 0;
    state.confirmed = today;
  } else if (state.active) {
    state.against += 1;
    if (state.against >= LEARN_LIMITS.habitPicksToEnd)
      Object.assign(state, { active: null, confirmed: null, against: 0 });
  }
  if (state.trying !== value) Object.assign(state, { trying: value, run: 1, counted: today });
  else if (state.counted !== today) {
    // At most one count a day: retries in one afternoon are one day.
    state.run = Math.min(state.run + 1, LEARN_LIMITS.habitDaysToForm);
    state.counted = today;
  }
  if (state.run >= LEARN_LIMITS.habitDaysToForm && state.active !== value) {
    Object.assign(state, { active: value, confirmed: today, against: 0 });
  }
}

/**
 * Records what launched. Per part: a hand pick counts towards a habit, at most once a day, and
 * two running against a habit end it; a value Auto chose and the person left alone clears the
 * count; a value the habit chose and the person left alone confirms the habit. A forced hand pick
 * counts for nothing, and nothing is kept for the general area.
 * @param {LearnedStore} store
 * @param {HabitLaunch} launch
 * @param {string} today "YYYY-MM-DD"
 * @returns {{ store: LearnedStore, changed: boolean }}
 */
export function recordLaunchPicks(store, launch, today) {
  const kind = isObject(launch) ? habitKind(launch.kind) : null;
  if (!kind || !isDay(today) || !isObject(launch.picks)) return { store, changed: false };
  const next = copyStore(store);
  const before = JSON.stringify(next.habits);
  const picks = /** @type {Record<string, unknown>} */ (launch.picks);
  const agentPick = own(picks, "agent");

  for (const part of HABIT_PARTS) {
    const pick = own(picks, part);
    if (!isObject(pick) || (part === "agent" && launch.singleAgent === true)) continue;
    const value = safeValue(part, pick.value);
    const source = pick.source;
    if (!value || typeof source !== "string" || !PICK_SOURCES.includes(source)) continue;
    const byHand = HAND_SOURCES.includes(source);
    if (byHand && launch.forced === true) continue;
    const agent =
      part === "model" ? safeValue("agent", pick.agent ?? (isObject(agentPick) ? agentPick.value : null)) : null;
    if (part === "model" && !agent) continue;

    let state = next.habits.find((had) => had.kind === kind && had.part === part && had.agent === agent);
    if (!state) {
      if (!byHand) continue;
      state = {
        kind,
        part,
        agent,
        trying: null,
        run: 0,
        counted: null,
        active: null,
        confirmed: null,
        against: 0,
        agedOn: null,
      };
      if (!insertHabit(next, state)) continue;
    }
    // Only a pick for or of the habit takes back the note that it is old. Launches that went ahead
    // without an old habit must not keep it in the file for good.
    if (byHand || (source === HABIT_SOURCE && state.active)) state.agedOn = null;
    if (byHand) countHandPick(state, value, today);
    else {
      // Left alone: whatever was being tried starts again from nothing.
      Object.assign(state, { trying: null, run: 0, counted: null });
      if (source === HABIT_SOURCE && state.active) Object.assign(state, { confirmed: today, against: 0 });
    }
  }
  next.habits = next.habits.filter((state) => state.trying || state.active);
  return JSON.stringify(next.habits) === before ? { store, changed: false } : { store: next, changed: true };
}

/**
 * @param {LearnedStore} next a copy, changed here
 * @param {HabitState} state
 * @returns {boolean} false when the list is full of habits and nothing may make room
 */
function insertHabit(next, state) {
  if (next.habits.length >= LEARN_LIMITS.maxHabitStates) {
    let oldest = -1;
    next.habits.forEach((had, index) => {
      if (had.active) return;
      if (oldest < 0 || dayNumber(had.counted) < dayNumber(next.habits[oldest].counted)) oldest = index;
    });
    if (oldest < 0) return false;
    next.habits.splice(oldest, 1);
  }
  next.habits.push(state);
  return true;
}

/**
 * Remove, in Settings: the state is cleared, so the habit starts again from nothing.
 * @param {LearnedStore} store
 * @param {unknown} kind
 * @param {string | null} [part] one part, or every part of the kind when left out
 * @param {unknown} [agent] for a model: one agent's state, or every agent's when left out
 * @returns {{ store: LearnedStore, removed: number }}
 */
export function removeHabit(store, kind, part = null, agent = null) {
  const id = habitKind(kind);
  const next = copyStore(store);
  const of = agent === null ? null : safeValue("agent", agent);
  const kept = next.habits.filter(
    (state) => state.kind !== id || (part !== null && state.part !== part) || (of !== null && state.agent !== of),
  );
  const removed = next.habits.length - kept.length;
  if (!id || !removed) return { store, removed: 0 };
  next.habits = kept;
  return { store: next, removed };
}

/**
 * "Forget it" for Habits: every habit state goes.
 * @param {LearnedStore} store
 * @returns {LearnedStore}
 */
export function forgetHabits(store) {
  return { ...copyStore(store), habits: [] };
}

// ---- age ----

/**
 * Applies the age rules. Nothing is removed the first day it is found too old: that day is only
 * noted, and removal waits for a second, different day, so one launch with a wrong clock destroys
 * nothing. An unapproved place unused for more than thirteen months is dropped; an approved one is
 * kept (usablePlaces() leaves it out until it is ticked or used again). A habit not confirmed for
 * more than 180 days is cleared, and so is a value being tried that long.
 * @param {LearnedStore} store
 * @param {string} today "YYYY-MM-DD"
 * @returns {{ store: LearnedStore, changed: boolean, droppedPlaces: LearnedPlace[], clearedHabits: HabitState[] }}
 */
export function ageLearned(store, today) {
  if (!isDay(today)) return { store, changed: false, droppedPlaces: [], clearedHabits: [] };
  const next = copyStore(store);
  const before = JSON.stringify(next);
  /**
   * @template {{ agedOn: string | null }} T
   * @param {T} entry
   * @param {boolean} old
   * @returns {boolean} true when it has now been found too old on two different days
   */
  const twiceOld = (entry, old) => {
    if (!old) entry.agedOn = null;
    else if (!entry.agedOn) entry.agedOn = today;
    return old && entry.agedOn !== today;
  };
  /** @type {LearnedPlace[]} */
  const droppedPlaces = [];
  next.places = next.places.filter((place) => {
    const gone = twiceOld(place, placeIsOld(place, today)) && !place.approved;
    if (gone) droppedPlaces.push(place);
    return !gone;
  });
  /** @type {HabitState[]} */
  const clearedHabits = [];
  next.habits = next.habits.filter((state) => {
    const gone = twiceOld(state, habitIsOld(state, today));
    if (gone) clearedHabits.push(state);
    return !gone;
  });
  const changed = JSON.stringify(next) !== before;
  return { store: changed ? next : store, changed, droppedPlaces, clearedHabits };
}

// ---- whose yes it is ----

/**
 * The stamp kept in the settings beside the switches when the person says yes.
 * @param {unknown} realHome this account's real home folder
 * @returns {{ home: string, wording: number } | null} null when there is no real home to stamp with
 */
export function consentStamp(realHome) {
  const home = cleanPath(realHome);
  return home ? { home, wording: CONSENT_WORDING_VERSION } : null;
}

/**
 * Whether a saved yes is this account's yes to this wording. A settings file from another account
 * does not match, and neither does a yes to an older wording: both count as not agreed.
 * @param {unknown} stamp what the settings hold
 * @param {unknown} realHome this account's real home folder
 * @returns {{ agreed: boolean, why: "agreed" | "no-stamp" | "no-home" | "other-home" | "other-wording" }}
 */
export function checkConsent(stamp, realHome) {
  /** @param {"no-stamp" | "no-home" | "other-home" | "other-wording"} why */
  const no = (why) => ({ agreed: false, why });
  if (!isObject(stamp)) return no("no-stamp");
  const stamped = cleanPath(own(stamp, "home"));
  if (!stamped) return no("no-stamp");
  const home = cleanPath(realHome);
  // To another wording the yes counts nowhere, so nobody need ask whose home this is.
  if (!home) return no(own(stamp, "wording") === CONSENT_WORDING_VERSION ? "no-home" : "other-wording");
  if (stamped !== home) return no("other-home");
  return own(stamp, "wording") === CONSENT_WORDING_VERSION ? { agreed: true, why: "agreed" } : no("other-wording");
}
