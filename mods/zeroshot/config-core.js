// Pure configuration defaults and allowlist-based normalizers (zero "herdr" imports).
// Safe against prototype pollution: always constructs fresh plain objects with fixed allowlisted keys.

import { normalizeLaunchMode, REWRITE_AGENT_IDS } from "./catalog.js";
import {
  normalizeCloudflareModel,
  normalizeDecisionOrder,
  normalizeOllamaModel,
  normalizeOllamaOrigin,
} from "./decision-core.js";
import { DEFAULT_SLOTS, parseSlotPin } from "./discovery-core.js";
import { normalizeOverrides } from "./history-core.js";
import { CONSENT_WORDING_VERSION, checkConsent, consentStamp } from "./learn-core.js";
import { normalizeReservePct, QUOTA_LIMITS } from "./quota-core.js";
import { validateSaveArgv } from "./save-core.js";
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
 * @property {boolean} cloudflareEnabled opt-in switch for Cloudflare Workers AI Clef; counts only with `cloudflareConsent`
 * @property {boolean} cloudflareConsent the person said yes to sending drafts to Cloudflare Workers AI
 * @property {"clef" | "clef-flash"} cloudflareModel measured Cloudflare Workers AI model id
 * @property {boolean} ollamaEnabled opt-in switch for Ollama Clef Flash; counts only while resolved host matches `ollamaOrigin`
 * @property {string | null} ollamaOrigin exact consented Ollama origin (e.g. `http://127.0.0.1:11434`)
 * @property {string} ollamaModel `"auto"` or a safe Clef tag such as `"clef-flash:9b-mxfp8"`
 * @property {import("./decision-core.js").DecisionProviderId[]} decisionOrder ordered System One provider priority
 * @property {boolean} quotaEnabled read live local CLI usage when agents are signed in (macOS/Linux)
 * @property {boolean} quotaAutoSwitch let Auto switch to another signed-in agent when the chosen one
 *   is at its reserve or limit; acts only as quotaAutoSwitchEffective() says
 * @property {boolean} quotaPaceEffort step Auto effort down one level when an agent is near its limit (85%+)
 * @property {number} quotaReservePct interactive headroom reserve percentage (0..50)
 * @property {number} quotaRules which release's rules the auto-switch was last settled under: 0
 *   before 1.5.0, QUOTA_RULES_VERSION from there on
 * @property {boolean} quotaNoticeShown false only while the line that says the auto-switch was
 *   turned on is still to be shown: until then nothing is switched
 * @property {string[]} saveCommand the program a saved draft is handed to, then its arguments;
 *   empty for the built-in notes file
 * @property {boolean} saveCommandInvalid the file holds a save command that cannot be used: nothing
 *   is saved anywhere until the person settles it
 * @property {"same" | "any" | "never"} rewriteImages which rewrite may see attached pictures (D112):
 *   one by the service the session is about to use, one by any company, or none
 * @property {boolean} rewriteImagesNoticeShown the one line that says so was shown, or the person
 *   set it in Settings; counts as effectiveRewriteImages() says
 * @property {boolean} authBypass launch although no agent reports a sign-in
 * @property {import("./discovery-core.js").SlotPins} slots
 * @property {import("./catalog.js").ModelEntry[]} extraModels at most 32, as written by the
 *   person: each is checked where it is used
 * @property {boolean} learnPlaces the Places switch; counts as learningState() says
 * @property {boolean} learnHabits the Habits switch; counts as learningState() says
 * @property {string | null} learnStart what Auto starts from: an agent's id, LEARN_START_BUILTIN
 *   for ZeroShot's own suggestions, null while the person has not said
 * @property {{ home: string, wording: number } | null} learnStamp whose yes the switches are, and
 *   to which wording
 * @property {boolean} learnAsked the person answered the strip that offers learning
 * @property {number} learnForgotAt when the person last pressed Forget or turned a switch off, in
 *   milliseconds; 0 for never
 * @property {number} learnRules which release's rules the two switches were last settled under: 0
 *   before 1.3.0, LEARN_RULES_VERSION from there on
 * @property {boolean} learnNoticeShown the one line that says learning is on was shown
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
  cloudflareEnabled: false,
  cloudflareConsent: false,
  cloudflareModel: "clef",
  ollamaEnabled: false,
  ollamaOrigin: null,
  ollamaModel: "auto",
  decisionOrder: Object.freeze(
    /** @type {import("./decision-core.js").DecisionProviderId[]} */ (["typesafe", "cloudflare", "ollama"]),
  ),
  quotaEnabled: true,
  quotaAutoSwitch: false,
  quotaPaceEffort: true,
  quotaReservePct: QUOTA_LIMITS.defaultReservePct,
  // Off here, and on for someone who never said no: only resolveConfigOnLoad() does that.
  quotaRules: 0,
  quotaNoticeShown: false,
  saveCommand: Object.freeze(/** @type {string[]} */ ([])),
  saveCommandInvalid: false,
  rewriteImages: /** @type {"same" | "any" | "never"} */ ("same"),
  // Until this is true no picture goes to a rewrite, whatever the line above says by itself.
  rewriteImagesNoticeShown: false,
  authBypass: false, // Escape hatch ("Test & Continue") for custom API-key/proxy setups
  slots: Object.freeze({ ...DEFAULT_SLOTS }),
  extraModels: Object.freeze([]),
  // Off here, so that anything that falls back to these defaults learns nothing. A first start turns
  // both on, and only resolveConfigOnLoad() does that.
  learnPlaces: false,
  learnHabits: false,
  learnStart: null,
  learnStamp: null,
  learnAsked: false,
  learnForgotAt: 0,
  learnRules: 0,
  learnNoticeShown: false,
});

/** The settings that belong to learning. They are saved apart from the others: see saveConfig(). */
export const LEARN_KEYS = Object.freeze([
  "learnPlaces",
  "learnHabits",
  "learnStart",
  "learnStamp",
  "learnAsked",
  "learnForgotAt",
  "learnRules",
  "learnNoticeShown",
]);
/** The rules of 1.3.0: learning is on from the start, and a switch counts as it is written. */
export const LEARN_RULES_VERSION = 2;
/** The rules of 1.5.0: the auto-switch is on from the start, and off once the person says so. */
export const QUOTA_RULES_VERSION = 2;
/** The answer "ZeroShot's suggestions" to the start question. */
export const LEARN_START_BUILTIN = "builtin";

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
 * @param {unknown} raw the `learnStart` entry of a settings file
 * @returns {string | null}
 */
function normalizeStart(raw) {
  if (typeof raw !== "string") return null;
  if (raw === LEARN_START_BUILTIN) return raw;
  // The safe-name test of History, which turns "auto" down as well.
  return normalizeOverrides({ harness: raw }).harness;
}

/**
 * @param {unknown} raw the `learnStamp` entry of a settings file
 * @returns {{ home: string, wording: number } | null}
 */
function normalizeStamp(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = /** @type {Record<string, unknown>} */ (raw);
  const home = Object.hasOwn(obj, "home") ? (consentStamp(obj.home)?.home ?? null) : null;
  const wording = Object.hasOwn(obj, "wording") ? obj.wording : null;
  if (!home || typeof wording !== "number" || !Number.isInteger(wording) || wording < 1) return null;
  return { home, wording };
}

/**
 * @param {unknown} raw
 * @returns {raw is number}
 */
function isRulesVersion(raw) {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0;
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
  const cloudflareConsent = has("cloudflareConsent") && obj.cloudflareConsent === true;
  const ollamaOrigin = has("ollamaOrigin") ? normalizeOllamaOrigin(obj.ollamaOrigin) : null;
  const extraModels = has("extraModels") && Array.isArray(obj.extraModels) ? obj.extraModels.slice(0, 32) : [];
  const save = validateSaveArgv(has("saveCommand") ? obj.saveCommand : null);
  const saveCommand = save.argv ?? [];
  return {
    defaultLaunchMode: mode,
    translatorEffort: tEff,
    focusOnLaunch:
      has("focusOnLaunch") && typeof obj.focusOnLaunch === "boolean" ? obj.focusOnLaunch : DEFAULT_CONFIG.focusOnLaunch,
    yolo: has("yolo") && typeof obj.yolo === "boolean" ? obj.yolo : DEFAULT_CONFIG.yolo,
    jevEnabled: jevConsent && has("jevEnabled") && obj.jevEnabled === true,
    jevConsent,
    cloudflareEnabled: cloudflareConsent && has("cloudflareEnabled") && obj.cloudflareEnabled === true,
    cloudflareConsent,
    cloudflareModel: has("cloudflareModel") ? normalizeCloudflareModel(obj.cloudflareModel) : "clef",
    ollamaEnabled: ollamaOrigin !== null && has("ollamaEnabled") && obj.ollamaEnabled === true,
    ollamaOrigin,
    ollamaModel: has("ollamaModel") ? normalizeOllamaModel(obj.ollamaModel) : "auto",
    decisionOrder: has("decisionOrder")
      ? normalizeDecisionOrder(obj.decisionOrder)
      : normalizeDecisionOrder(DEFAULT_CONFIG.decisionOrder),
    quotaEnabled:
      has("quotaEnabled") && typeof obj.quotaEnabled === "boolean" ? obj.quotaEnabled : DEFAULT_CONFIG.quotaEnabled,
    quotaAutoSwitch:
      has("quotaAutoSwitch") && typeof obj.quotaAutoSwitch === "boolean"
        ? obj.quotaAutoSwitch
        : DEFAULT_CONFIG.quotaAutoSwitch,
    quotaPaceEffort:
      has("quotaPaceEffort") && typeof obj.quotaPaceEffort === "boolean"
        ? obj.quotaPaceEffort
        : DEFAULT_CONFIG.quotaPaceEffort,
    quotaReservePct: has("quotaReservePct") ? normalizeReservePct(obj.quotaReservePct) : DEFAULT_CONFIG.quotaReservePct,
    quotaRules: has("quotaRules") && isRulesVersion(obj.quotaRules) ? obj.quotaRules : 0,
    quotaNoticeShown: has("quotaNoticeShown") && obj.quotaNoticeShown === true,
    saveCommand,
    // Any other setting that is saved writes the emptied command back. The mark goes with it, so
    // that the text does not end up in a file the person did not choose. saveCommandPatch() ends it.
    saveCommandInvalid:
      !save.ok || (saveCommand.length === 0 && has("saveCommandInvalid") && obj.saveCommandInvalid === true),
    rewriteImages: has("rewriteImages") ? normalizeRewriteImages(obj.rewriteImages) : DEFAULT_CONFIG.rewriteImages,
    rewriteImagesNoticeShown: has("rewriteImagesNoticeShown") && obj.rewriteImagesNoticeShown === true,
    authBypass: has("authBypass") && typeof obj.authBypass === "boolean" ? obj.authBypass : DEFAULT_CONFIG.authBypass,
    slots: normalizeSlots(has("slots") ? obj.slots : null, extraModels),
    extraModels,
    learnPlaces: has("learnPlaces") && obj.learnPlaces === true,
    learnHabits: has("learnHabits") && obj.learnHabits === true,
    learnStart: has("learnStart") ? normalizeStart(obj.learnStart) : null,
    learnStamp: has("learnStamp") ? normalizeStamp(obj.learnStamp) : null,
    learnAsked: has("learnAsked") && obj.learnAsked === true,
    learnForgotAt:
      has("learnForgotAt") &&
      typeof obj.learnForgotAt === "number" &&
      Number.isFinite(obj.learnForgotAt) &&
      obj.learnForgotAt > 0
        ? obj.learnForgotAt
        : 0,
    learnRules:
      has("learnRules") && typeof obj.learnRules === "number" && Number.isInteger(obj.learnRules) && obj.learnRules > 0
        ? obj.learnRules
        : 0,
    learnNoticeShown: has("learnNoticeShown") && obj.learnNoticeShown === true,
  };
}

/** @type {readonly unknown[]} */
const REWRITE_IMAGE_MODES = Object.freeze(["same", "any", "never"]);

/**
 * @param {unknown} raw what the settings file says about pictures; anything that is no answer is a no
 * @returns {Config["rewriteImages"]}
 */
function normalizeRewriteImages(raw) {
  return REWRITE_IMAGE_MODES.includes(raw) ? /** @type {Config["rewriteImages"]} */ (raw) : "never";
}

/**
 * Whether a settings file holds a learning entry of the wrong type. Read before it is cleaned up:
 * afterwards a broken "no" looks like no answer at all.
 * @param {Record<string, unknown>} raw
 * @returns {boolean}
 */
function learningIsMalformed(raw) {
  /** @param {string} key */
  const oddSwitch = (key) => Object.hasOwn(raw, key) && typeof raw[key] !== "boolean";
  if (["learnPlaces", "learnHabits", "learnAsked"].some(oddSwitch)) return true;
  // A number too large for the file's format is read as infinity.
  return Object.hasOwn(raw, "learnForgotAt") && !Number.isFinite(raw.learnForgotAt);
}

/**
 * Whether nobody has answered yet: a file from before learning existed, or one of 1.2.0 whose
 * switches were never touched. Any trace of an answer makes it false.
 * @param {Record<string, unknown>} raw
 * @returns {boolean}
 */
function neverAnswered(raw) {
  /** @param {string} key */
  const has = (key) => Object.hasOwn(raw, key);
  if (!LEARN_KEYS.some(has)) return true;
  return (
    !has("learnRules") &&
    has("learnPlaces") &&
    raw.learnPlaces === false &&
    has("learnHabits") &&
    raw.learnHabits === false &&
    !(has("learnAsked") && raw.learnAsked) &&
    (!has("learnForgotAt") || raw.learnForgotAt === 0) &&
    !(has("learnStamp") && raw.learnStamp)
  );
}

/**
 * The auto-switch a start goes by, from what the file held. 1.4.0 wrote its "off" on every save, so
 * an off of that time cannot be told from a no. It is turned on, and waits for the line that says
 * so, with its "Turn off", to be shown (D104). An entry of the wrong type turns it off.
 * @param {Record<string, unknown> | null} saved null when there is no file
 * @param {Config} config the same settings, cleaned up
 * @returns {Pick<Config, "quotaAutoSwitch" | "quotaRules" | "quotaNoticeShown">}
 */
function quotaSwitchOnLoad(saved, config) {
  /** @param {string} key */
  const has = (key) => saved !== null && Object.hasOwn(saved, key);
  /**
   * @param {boolean} quotaAutoSwitch
   * @param {boolean} quotaNoticeShown
   */
  const settled = (quotaAutoSwitch, quotaNoticeShown) => ({
    quotaAutoSwitch,
    quotaRules: Math.max(config.quotaRules, QUOTA_RULES_VERSION),
    quotaNoticeShown,
  });
  const malformed =
    (has("quotaAutoSwitch") && typeof saved.quotaAutoSwitch !== "boolean") ||
    (has("quotaRules") && !isRulesVersion(saved.quotaRules)) ||
    (has("quotaNoticeShown") && typeof saved.quotaNoticeShown !== "boolean");
  if (malformed) return settled(false, true);
  if (!has("quotaAutoSwitch") && !has("quotaRules")) return settled(true, true);
  if (config.quotaRules < QUOTA_RULES_VERSION) return settled(true, config.quotaAutoSwitch);
  // Another setting saved before the line was shown has written the new rules already. The line is
  // still to come then, and a switch nobody was told about must not start acting without it.
  const stillToShow = config.quotaAutoSwitch && saved.quotaNoticeShown === false;
  return settled(config.quotaAutoSwitch, !stillToShow);
}

/**
 * Whether Auto may switch agents by itself now: the switch is on, and the person was told.
 * @param {Partial<Config> | null} config
 * @returns {boolean}
 */
export function quotaAutoSwitchEffective(config) {
  return config?.quotaAutoSwitch === true && config?.quotaNoticeShown === true;
}

/**
 * The change for the pictures setting, for a press in Settings or on the "Turn off" link. Either
 * way the person knows, so the line that tells them is not shown again.
 * @param {Config["rewriteImages"]} mode
 * @returns {Pick<Config, "rewriteImages" | "rewriteImagesNoticeShown">}
 */
export function rewriteImagesPatch(mode) {
  return { rewriteImages: normalizeRewriteImages(mode), rewriteImagesNoticeShown: true };
}

/**
 * Which rewrite may see pictures right now. "Same service" is on without anyone having chosen it, so
 * it counts only once the line that says so was shown. "Any company" is always somebody's choice.
 * @param {Partial<Config> | null} config a damaged settings file reads as "never"
 * @returns {Config["rewriteImages"]}
 */
export function effectiveRewriteImages(config) {
  if (config?.rewriteImages === "any") return "any";
  return config?.rewriteImages === "same" && config.rewriteImagesNoticeShown === true ? "same" : "never";
}

/**
 * The provider in a Pi model's id, "google" in "google/gemini-2.5-pro".
 * @param {{ id?: string, isDefault?: boolean } | null | undefined} model
 * @returns {string | null} null for the model Pi is set up with: nobody here knows whose it is
 */
function piProviderOf(model) {
  if (!model || model.isDefault === true) return null;
  return /^([^/\s]+)\/[^\s]+$/.exec(String(model.id ?? ""))?.[1].toLowerCase() ?? null;
}

/**
 * Whether the pictures of one launch may go to its rewrite, and why not. What cannot be shown to be
 * the same service counts as another company.
 * @param {object} launch
 * @param {Config["rewriteImages"]} launch.mode what effectiveRewriteImages() gave
 * @param {string | null} [launch.rewriteHarness] the agent that does the rewrite
 * @param {{ id?: string, isDefault?: boolean, supportsImages?: boolean } | null} [launch.rewriteModel]
 * @param {string | null} [launch.launchHarness] the agent the session starts with, once it is known
 * @param {{ id?: string, isDefault?: boolean } | null} [launch.launchModel]
 * @param {string | null} [launch.platform]
 * @param {string | null} [launch.machine] the paired machine the launch goes to
 * @returns {{ allowed: boolean, reason: string | null }} the reason is a short line for the person
 */
export function rewriteImagesAllowedFor({
  mode,
  rewriteHarness = null,
  rewriteModel = null,
  launchHarness = null,
  launchModel = null,
  platform = null,
  machine = null,
}) {
  /** @param {string} reason */
  const no = (reason) => ({ allowed: false, reason });
  if (mode !== "same" && mode !== "any") return no("Pictures are not sent to the rewrite");
  if (platform === "windows") return no("Not available on Windows");
  if (machine) return no("Not available for another machine");
  if (!REWRITE_AGENT_IDS.includes(rewriteHarness)) return no("The rewrite agent does not take pictures");
  if (mode === "same" && rewriteHarness !== launchHarness) return no("Different service");
  if (rewriteHarness === "claude") return { allowed: true, reason: null };
  if (rewriteModel?.supportsImages !== true) return no("The chosen Pi model does not read pictures");
  if (mode === "any") return { allowed: true, reason: null };
  const provider = piProviderOf(rewriteModel);
  return provider !== null && provider === piProviderOf(launchModel)
    ? { allowed: true, reason: null }
    : no("Different service");
}

/**
 * The change that sets the save command, for a press in Settings. An empty one is the built-in
 * notes file, chosen on purpose, so a mark left by a command that could not be used ends here.
 * @param {string[]} argv as parseSaveCommand() gave it
 * @returns {Pick<Config, "saveCommand" | "saveCommandInvalid">}
 */
export function saveCommandPatch(argv) {
  return { saveCommand: argv, saveCommandInvalid: false };
}

/**
 * The settings a start goes by, from what the file held. This is the one place that turns learning
 * or the auto-switch on without a press. Learning is turned on only for someone who has never
 * answered: every "no", every Forget and every single switch stays as it was. A file that cannot be
 * read, or whose learning entries are not of their type, turns no learning on.
 * @param {unknown} raw the settings file as parsed; not looked at unless `fileState` is "parsed"
 * @param {"absent" | "parsed" | "damaged"} fileState "damaged" for a file that could not be read or
 *   parsed
 * @param {unknown} platform "macos", "linux" or "windows", where nothing is ever turned on
 * @returns {{ config: Config, learningBlockedByDamage: boolean }} with `learningBlockedByDamage`
 *   the file must be left as it is: nothing may be written over it
 */
export function resolveConfigOnLoad(raw, fileState, platform) {
  const file = fileState === "parsed" && raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  const saved = /** @type {Record<string, unknown> | null} */ (file);
  const damaged = !saved && fileState !== "absent";
  const config = normalizeConfig(saved);
  // Windows reads no usage (D96), so there is nothing to switch agents by. loaded() settles the rest.
  const off = { ...config, learnPlaces: false, learnHabits: false, quotaAutoSwitch: false };
  // A file that cannot be read may hold a "no".
  const quiet = { ...off, ...(damaged ? { rewriteImages: /** @type {const} */ ("never") } : {}) };
  if (damaged || platform === "windows") return { config: quiet, learningBlockedByDamage: damaged };

  const learnRules = Math.max(config.learnRules, LEARN_RULES_VERSION);
  /** @param {Config} settled */
  const loaded = (settled) => ({
    config: { ...settled, ...quotaSwitchOnLoad(saved, config), learnRules },
    learningBlockedByDamage: false,
  });
  if (saved && learningIsMalformed(saved)) return loaded(off);
  if (!saved || neverAnswered(saved)) {
    const learnStart = saved && Object.hasOwn(saved, "learnPlaces") ? config.learnStart : LEARN_START_BUILTIN;
    return loaded({ ...config, learnPlaces: true, learnHabits: true, learnStart });
  }
  // Someone who turned a switch on under 1.2.0 said yes then: the line that says so is not for them.
  const saidYesBefore = !Object.hasOwn(saved, "learnRules") && (config.learnPlaces || config.learnHabits);
  return loaded({ ...config, learnNoticeShown: config.learnNoticeShown || saidYesBefore });
}

// ---- Learning: what is switched on ----

/**
 * @typedef {Pick<Config, "learnPlaces" | "learnHabits" | "learnStart" | "learnStamp" | "learnAsked"
 *   | "learnForgotAt" | "learnRules" | "learnNoticeShown">} LearnSettings
 */

/**
 * What learning may do right now.
 * @typedef {object} LearningState
 * @property {boolean} places the Places switch is on and counts
 * @property {boolean} habits the Habits switch is on and counts
 * @property {string | null} start the agent Auto starts from; null for the built-in rules
 * @property {"windows" | "damaged" | "off" | "agreed" | "no-stamp" | "no-home" | "other-home"
 *   | "other-wording"} why "off" when both switches are off, "agreed" when at least one counts, else
 *   why none does
 */

/**
 * Whether the switches were settled under the rules of 1.3.0: then they count as they are written,
 * with no stamp. Whose learned file it is, checkLearnedHome() in learn-core.js says.
 * @param {Partial<LearnSettings> | null} config
 * @returns {boolean}
 */
function countsAsWritten(config) {
  return config?.learnRules >= LEARN_RULES_VERSION;
}

/**
 * Whether the switches in the settings count, and why not when they do not.
 * @param {Partial<LearnSettings> | null} config
 * @param {unknown} realHome
 * @returns {ReturnType<typeof checkConsent>}
 */
function standing(config, realHome) {
  return countsAsWritten(config) ? { agreed: true, why: "agreed" } : checkConsent(config?.learnStamp, realHome);
}

/**
 * Whether the settings may still count: a switch is on under the rules of 1.3.0, or there is a yes
 * from before them. Without either there is nothing to look up: no program is started to learn
 * whose account this is, and the learned file is not read.
 * @param {Partial<LearnSettings>} config
 * @returns {boolean}
 */
export function yesMayCount(config) {
  if (countsAsWritten(config) && (config.learnPlaces === true || config.learnHabits === true)) return true;
  return config.learnStamp?.wording === CONSENT_WORDING_VERSION;
}

/**
 * What counts now. A switch counts while it is exactly on. Settings from before 1.3.0 that did not
 * go through resolveConfigOnLoad() need more: the yes behind the switch was given by this account
 * to the wording this release shows. On Windows nothing has been run, so nothing counts there, and
 * nothing counts after a settings file that could not be read.
 * @param {Partial<LearnSettings> | null} config
 * @param {unknown} realHome this account's real home folder; null while it is not known
 * @param {unknown} platform "macos", "linux" or "windows"
 * @param {{ damaged?: boolean }} [file] `damaged` is resolveConfigOnLoad()'s `learningBlockedByDamage`
 * @returns {LearningState}
 */
export function learningState(config, realHome, platform, { damaged = false } = {}) {
  /**
   * @param {LearningState["why"]} why
   * @returns {LearningState}
   */
  const off = (why) => ({ places: false, habits: false, start: null, why });
  if (platform === "windows") return off("windows");
  if (damaged) return off("damaged");
  const places = config?.learnPlaces === true;
  const habits = config?.learnHabits === true;
  if (!places && !habits) return off("off");
  const { agreed, why } = standing(config, realHome);
  if (!agreed) return off(why);
  const start = habits ? (config?.learnStart ?? null) : null;
  return { places, habits, start: start === LEARN_START_BUILTIN ? null : start, why };
}

/**
 * The person's settings with one switch turned on. The press is a yes, so it is stamped with this
 * account where its real home is known; where it is not, the switch is turned on all the same. In
 * settings from before 1.3.0, a switch whose own yes no longer counts is not carried along, and
 * neither is a start chosen in another account. Otherwise the other switch is left out: it stays as
 * the file has it, where another window may have turned it off.
 * @param {Partial<LearnSettings>} config
 * @param {"places" | "habits"} which
 * @param {unknown} realHome
 * @returns {Partial<LearnSettings>} the change to save
 */
export function learnOnPatch(config, which, realHome) {
  const learnStamp = consentStamp(realHome);
  const { agreed, why } = standing(config, realHome);
  const foreignStamp = checkConsent(config?.learnStamp, realHome).why === "other-home";
  return {
    learnRules: LEARN_RULES_VERSION,
    ...(agreed ? {} : { learnPlaces: false, learnHabits: false }),
    ...(which === "places" ? { learnPlaces: true } : { learnHabits: true }),
    ...(learnStamp && !foreignStamp ? { learnStamp } : {}),
    learnAsked: true,
    learnNoticeShown: true,
    ...(why === "other-home" || foreignStamp ? { learnStart: null } : {}),
  };
}

/**
 * One switch turned off. The moment is kept: a launch that started before it saves nothing.
 * @param {"places" | "habits"} which
 * @param {number} now
 * @returns {Partial<LearnSettings>}
 */
export function learnOffPatch(which, now) {
  const off = which === "places" ? { learnPlaces: false } : { learnHabits: false };
  return { learnRules: LEARN_RULES_VERSION, ...off, learnForgotAt: now };
}

/**
 * Forget everything: both switches off and the yes taken back. The rules version is written with
 * them, so that the next start reads two switches turned off and not someone who never answered.
 * The start stays, it is a setting the person chose and not something learned.
 * @param {number} now
 * @returns {Partial<LearnSettings>}
 */
export function forgetPatch(now) {
  return {
    learnRules: LEARN_RULES_VERSION,
    learnPlaces: false,
    learnHabits: false,
    learnStamp: null,
    learnForgotAt: now,
    learnNoticeShown: true,
  };
}

/**
 * Whether a launch may still save what it learned: it started after the last Forget or switch-off.
 * A time of forgetting that lies in the future means the clock moved back or the file was edited:
 * it says nothing, and must not stop learning until that day comes.
 * @param {unknown} startedAt when the launch was started, in milliseconds
 * @param {number[]} forgotten the times of forgetting that are known
 * @param {number} now
 * @returns {boolean}
 */
export function launchMayLearn(startedAt, forgotten, now) {
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return false;
  return forgotten.every((at) => at > now || startedAt > at);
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
