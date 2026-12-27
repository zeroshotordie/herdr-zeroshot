// Pure configuration defaults and allowlist-based normalizers (zero "herdr" imports).
// Safe against prototype pollution: always constructs fresh plain objects with fixed allowlisted keys.

import { normalizeLaunchMode, REWRITE_AGENT_IDS } from "./catalog.js";
import { DEFAULT_SLOTS, parseSlotPin } from "./discovery-core.js";
import { isFresh } from "./time-core.js";

/**
 * The person's settings, as normalizeConfig() returns them and as the settings file holds them.
 * @typedef {object} Config
 * @property {"translate" | "raw" | "jev_qa"} defaultLaunchMode
 * @property {string} translatorEffort "low", "medium", "high" or "xhigh"
 * @property {boolean} focusOnLaunch
 * @property {boolean} yolo true to hand the agents their skip-permissions flags
 * @property {boolean} jevEnabled the switch for cloud routing; counts only with `jevConsent`
 * @property {boolean} jevConsent the person said yes to the draft being sent as it is typed
 * @property {boolean} authBypass launch although no agent reports a sign-in
 * @property {import("./discovery-core.js").SlotPins} slots
 * @property {import("./catalog.js").ModelEntry[]} extraModels at most 32, as written by the
 *   person: each is checked where it is used
 */

/**
 * A file added to a draft.
 * @typedef {object} Attachment
 * @property {string} path
 * @property {string} [name] the file's name without its folder
 * @property {boolean} [isImage]
 */

/**
 * An unsent draft as it is kept.
 * @typedef {object} DraftRecord
 * @property {string} text
 * @property {Attachment[]} attachments
 * @property {number} at when it was saved, in milliseconds
 */

const VALID_TRANSLATOR_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);
const SLOT_KEYS = ["translator", "deep", "balanced", "fast"];

export const DEFAULT_CONFIG = Object.freeze({
  defaultLaunchMode: "translate", // "translate" | "raw" | "jev_qa"
  translatorEffort: "medium", // "low" | "medium" | "high" | "xhigh"
  focusOnLaunch: true,
  yolo: false, // Safe by default: user must explicitly opt in to skip-permissions flags
  // Cloud routing sends the draft as it is typed, so both stay false until the person turns it on.
  // jevConsent records that one yes; a config file written before it existed counts as a no.
  jevEnabled: false,
  jevConsent: false,
  authBypass: false, // Escape hatch ("Test & Continue") for custom API-key/proxy setups
  slots: Object.freeze({ ...DEFAULT_SLOTS }),
  extraModels: Object.freeze([]),
});

// The rewrite step runs only on the CLIs of REWRITE_AGENT_IDS. A saved choice that names any other
// agent is read as no choice ("same as the agent"), so the text is never sent to an agent the
// rewrite step no longer uses and the launch needs no fix in Settings first.
/**
 * @param {string} saved
 * @param {import("./catalog.js").ModelEntry[]} extraModels
 * @returns {string}
 */
function rewriteChoiceOnLoad(saved, extraModels) {
  const agent = parseSlotPin(saved, extraModels)?.harness;
  return agent && !REWRITE_AGENT_IDS.includes(agent) ? "auto" : saved;
}

/**
 * @param {unknown} raw free-form: the `slots` entry of a settings file, of any type
 * @param {import("./catalog.js").ModelEntry[]} [extraModels]
 * @returns {import("./discovery-core.js").SlotPins} a pin for each of the four slots
 */
export function normalizeSlots(raw, extraModels = []) {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : {};
  /** @type {import("./discovery-core.js").SlotPins} */
  const out = {};
  for (const key of SLOT_KEYS) {
    const val = Object.hasOwn(obj, key) && typeof obj[key] === "string" ? obj[key].trim() : "";
    out[key] = val ? val.slice(0, 96) : "auto";
  }
  out.translator = rewriteChoiceOnLoad(out.translator, extraModels);
  return out;
}

/**
 * @param {unknown} raw free-form: a settings file as parsed, of any type
 * @returns {Config}
 */
export function normalizeConfig(raw) {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : {};
  /** @param {string} k */
  const has = (k) => Object.hasOwn(obj, k);
  const mode =
    has("defaultLaunchMode") && typeof obj.defaultLaunchMode === "string"
      ? normalizeLaunchMode(obj.defaultLaunchMode)
      : DEFAULT_CONFIG.defaultLaunchMode;
  const rawEffort =
    has("translatorEffort") && typeof obj.translatorEffort === "string"
      ? obj.translatorEffort.trim().toLowerCase()
      : "";
  const tEff = VALID_TRANSLATOR_EFFORTS.has(rawEffort) ? rawEffort : DEFAULT_CONFIG.translatorEffort;
  const jevConsent = has("jevConsent") && obj.jevConsent === true;
  const extraModels = has("extraModels") && Array.isArray(obj.extraModels) ? obj.extraModels.slice(0, 32) : [];
  return {
    defaultLaunchMode: mode,
    translatorEffort: tEff,
    focusOnLaunch:
      has("focusOnLaunch") && typeof obj.focusOnLaunch === "boolean" ? obj.focusOnLaunch : DEFAULT_CONFIG.focusOnLaunch,
    yolo: has("yolo") && typeof obj.yolo === "boolean" ? obj.yolo : DEFAULT_CONFIG.yolo,
    jevEnabled: jevConsent && has("jevEnabled") && obj.jevEnabled === true,
    jevConsent,
    authBypass: has("authBypass") && typeof obj.authBypass === "boolean" ? obj.authBypass : DEFAULT_CONFIG.authBypass,
    slots: normalizeSlots(has("slots") ? obj.slots : null, extraModels),
    extraModels,
  };
}

// ---- Unsent draft ----

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * What is stored for a draft, or null when there is nothing worth keeping (blank text, no files).
 * @param {{ text?: unknown, attachments?: unknown } | null} draft
 * @param {number} now
 * @returns {DraftRecord | null}
 */
export function draftRecord(draft, now) {
  const text = typeof draft?.text === "string" ? draft.text : "";
  const attachments = Array.isArray(draft?.attachments) ? draft.attachments : [];
  if (!text.trim() && attachments.length === 0) return null;
  return { text, attachments, at: now };
}

/**
 * A stored draft read back, or null when it is blank, malformed or more than a day old. A draft
 * saved before drafts carried a time has no known age and is dropped the same way.
 * @param {Partial<DraftRecord> | null} stored the draft file as parsed, or the shared entry: the
 *   shape it should have. Every field is checked here before it is kept.
 * @param {number} now
 * @returns {Pick<DraftRecord, "text" | "attachments"> | null}
 */
export function readDraftRecord(stored, now) {
  if (!stored || typeof stored !== "object" || !isFresh(stored.at, now, DRAFT_TTL_MS)) return null;
  const attachments = Array.isArray(stored.attachments)
    ? stored.attachments.filter((a) => a && typeof a.path === "string" && a.path.length > 0).slice(0, 8)
    : [];
  const record = draftRecord({ text: stored.text, attachments }, stored.at);
  return record && { text: record.text, attachments: record.attachments };
}

// ---- Everything this mod leaves on the machine ----

// Names of this mod's entries in Herdr's shared state file. A test reads every sharedKey call in
// the mod's source and fails when a name is missing here, so the uninstall steps cannot fall behind.
export const SHARED_ENTRY_NAMES = Object.freeze([
  "draft.v1",
  "known-agents.v1",
  "discovery.v2",
  "request.v1",
  "runner-job.v2",
  "runner-win.v2",
  "job-status.v1",
  "worker-heartbeat.v1",
]);
