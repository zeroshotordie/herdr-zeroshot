// Four-role ZeroShot Herdr mod (pure QuickJS, zero Node, zero layout edits):
//   "modal"           — Overlay-only 760x540 dialog opened via shortcut or Command Palette (place: "none").
//   "runner"          — Pure-Herdr 320x46 floating corner pill (kind: "window", frame: "none") that runs
//                       Flagship Translation -> Final Jev/Local Route in the background while you keep working,
//                       with a 1-click "Raw" bypass and automatic draft protection.
//   "undo"            — 360x48 corner pill shown for 8 seconds after every launch: closes the session it
//                       opened and brings the text back. What the launch taught is saved once it goes.
//                       After a save into the notes file it takes that note out again instead.
//   "trigger"         — Optional sidebar button for users who prefer a pinned launcher. A block of the
//                       layout names no role and has no overlay, which is how the mod knows it is one.
//
// ZeroShot v2 architecture:
//   - Works out of the box with no API key (the local router + Herdr knownAgents() + live `agy models`).
//   - Flipped Translate -> Route pipeline: a first check sends clear short prompts and stack traces as typed; messy
//     brain dumps go to your Flagship Translator (medium effort default) first, then Final Jev/Local Route
//     reads BOTH scrubbed raw + scrubbed brief so rewrites never inflate scope.
//   - Non-blocking live 3-frontier auth readiness (Claude Code, Gemini/Antigravity, Codex): auto-excludes
//     confirmed signed-out CLIs from Auto-routing, offers 1-click native OAuth sign-in, and never falsely
//     locks out API-key, Bedrock, Vertex, Pi, or OpenCode setups.

import { h_flex, Input, InputState, Popover, ScrollHandle, Textarea, TextareaState, v_flex } from "gpui-base";
import { div, image, svg, View } from "gpui-kit";
import {
  checking,
  closeOverlay,
  focused,
  home,
  keys,
  knownAgents,
  layout,
  machines,
  nextCommand,
  notify,
  openOverlay,
  panes,
  pickFiles,
  pickFolder,
  props,
  run,
  setShared,
  settings,
  shared,
  spaces,
  theme,
  window as win,
} from "herdr";
import {
  BRAND,
  CONFIG_FILENAME,
  DATA_SUBDIR,
  DISPLAY_NAME,
  MOD_SLUG,
  modIcon,
  OPEN_ACTION,
  sharedKey,
} from "./brand.js";
import {
  cleanLabel,
  EFFORT_LEVELS,
  harnessById,
  LAUNCH_MODES,
  modelById,
  modelsForHarness,
  normalizeLaunchMode,
  reconcileEffortSelection,
  resolveAvailableHarnesses,
  supportedEffortsForSelection,
  TRANSLATOR_EFFORT_LEVELS,
} from "./catalog.js";
import {
  clearRequest,
  clearRunnerJob,
  enqueueRequest,
  RUNNER_WIN_KEY,
  readJobStatus,
  readRequest,
  setJobStatus,
  stageRunnerJob,
  sweepStaleChannelState,
  touchWorker,
  workerAlive,
} from "./channel.js";
import { grabClipboardImage, pruneStalePastedImages } from "./clipboard.js";
import {
  appendBuiltInNote,
  changeLearned,
  DEFAULT_CONFIG,
  forgetLearned,
  loadConfig,
  loadConfigWithState,
  loadDraft,
  loadLearned,
  markForgotten,
  notesFilesDir,
  pastedDir,
  restrictToOwner,
  saveConfig,
  saveDraft,
  undoBuiltInNote,
} from "./config.js";
import {
  draftRecord,
  effectiveRewriteImages,
  forgetPatch,
  LEARN_KEYS,
  LEARN_START_BUILTIN,
  learningState,
  learnOffPatch,
  learnOnPatch,
  QUOTA_RULES_VERSION,
  quotaAutoSwitchEffective,
  readDraftRecord,
  rewriteImagesAllowedFor,
  rewriteImagesPatch,
  saveCommandPatch,
  yesMayCount,
} from "./config-core.js";
import {
  anySystemOneConfigured,
  CLOUDFLARE_MODELS,
  cloudflareRoutingLapsed,
  DECISION_LIMITS,
  DECISION_PROVIDERS,
  DEFAULT_OLLAMA_ORIGIN,
  normalizeDecisionOrder,
  OLLAMA_KNOWN_MODELS,
  ollamaOriginLapsed,
  recommendedOllamaPullCommand,
  resolveDecisionChain,
} from "./decision-core.js";
import {
  FRONTIER_HARNESSES,
  FRONTIER_LOGIN_COMMANDS,
  filterRoutableHarnesses,
  openFrontierLogin,
  probeAgentsAndModels,
  readCachedDiscovery,
  resolveAllCapabilitySlots,
  resolveTranslatorSpec,
  slotChoices,
} from "./discovery.js";
import { readRoutingHistory } from "./history.js";
import {
  decideRouteFromJev,
  detectDecisionProviders,
  formatRouteDiagnostics,
  queryDecisionRouting,
  queryJevPlaceDestination,
  queryJevRouting,
  testDecisionProvider,
  testJevConnection,
} from "./jev.js";
import { buildJevPlacePayload, freezeLearned } from "./jev-core.js";
import {
  addFolderPlace,
  addNickname,
  ageLearned,
  allowPlaceAgain,
  checkLearnedHome,
  consentStamp,
  dayStamp,
  emptyLearned,
  jobKind,
  LEARN_LIMITS,
  learnPlaceFromLaunch,
  learnPlaceFromTick,
  mergeLiveOpenSpaces,
  neverUsePlace,
  placeLabel,
  recordLaunchPicks,
  removeHabit,
  removeNickname,
  removePlace,
  usablePlaces,
} from "./learn-core.js";
import { confirmPlace, plainFileState, removePlainFile, resolveRealPaths } from "./learn-shell.js";
import { decidePlace, extractPlaceCandidates, indexPlaces } from "./place-core.js";
import { clearRateLimitCooldown, probeAgentQuotas, readEvaluatedQuotas } from "./quota.js";
import { checkTranslatorQuotaLimit, freezeQuotaVerdict } from "./quota-core.js";
import { rewriteImagePaths, sanitizeForNetwork } from "./rewrite-core.js";
import { shouldTranslatePrompt } from "./rewrite-pipeline.js";
import { extractLocalSignals, readTypedSettings, routeLocally } from "./router-local.js";
import { preservePastedAttachments, removePreservedAttachments, runSaveCommand } from "./save.js";
import {
  buildSaveExecSpec,
  formatBuiltInNote,
  formatSaveCommand,
  NOTES_FILENAME,
  parseSaveCommand,
  windowsProgramProblem,
} from "./save-core.js";
import {
  COMPOSE_MODE_IDS,
  permissionSwitchText,
  REWRITE_CHOICE_LABEL,
  rewriteChoices,
  rewriteChoiceText,
  SETTINGS_MODE_LABELS,
  settingsModeNote,
} from "./settings-core.js";
import {
  autoTargetText,
  CLOUD_ROUTING_NOTICE,
  CLOUDFLARE_ROUTING_NOTICE,
  cloudflareRoutingPatch,
  cloudRoutingAllowed,
  cloudRoutingLapsed,
  cloudRoutingOn,
  cloudRoutingPatch,
  countActiveOverrides,
  countOf,
  decideLaunch,
  footerPlaceHint,
  forgetFailure,
  forgetQuestion,
  forgottenText,
  habitCountText,
  habitLaunch,
  habitRows,
  hasLaunchableDraft,
  hasLaunchableText,
  LEARN_CARD,
  LEARN_PASSIVE_NOTICE,
  LEARN_ROWS,
  launchButtonText,
  launchStillCurrent,
  learnCardNotes,
  learnedForRouting,
  learnFooterLine,
  learnFooterTip,
  learnSaveFailure,
  longTextNotice,
  matchLaunchedTab,
  neverRows,
  nicknameHelp,
  OLLAMA_REQUIREMENTS_NOTE,
  ollamaRoutingNotice,
  ollamaRoutingPatch,
  PLACE_CHECK_TEXT,
  placeCheckFailure,
  placeRow,
  planUndoClose,
  QUOTA_AUTOSWITCH_NOTICE,
  QUOTA_MIGRATION_NOTICE,
  sameDraft,
  shortenMiddle,
  startChoices,
  targetAtEnter,
  targetForPlace,
  UNDO_TOOLTIP,
} from "./submit-core.js";
import { isFresh, settledWithin } from "./time-core.js";
import { executeDispatch } from "./triage.js";

const DRAFT_SHARED_KEY = sharedKey("draft.v1");
const AGENTS_CACHE_KEY = sharedKey("known-agents.v1");
const JEV_DEBOUNCE_MS = 400;
const JEV_MIN_CHARS = 10;
const DRAFT_SAVE_MS = 250;
// How long a window that has launched waits for its saved draft to be cleared before it closes.
const DRAFT_CLEAR_WAIT_MS = 1500;
// How long it waits, at the same time, for what the launch taught to be saved.
const LEARN_SAVE_WAIT_MS = 2000;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|heic|heif|svg|bmp|tiff?)$/i;
// The Customize tray: two rows of controls at a fixed height.
const TRAY_HEIGHT = 96;
// How many answers about the places a draft names are kept while the dialog is open.
const PLACE_ANSWERS_KEPT = 32;
/** Why a change made in the Learning card was not saved, for the reasons that lie in whose file it is. */
const CARD_REFUSALS = new Map([
  ["no-home", "Your home folder could not be checked, so nothing was saved. Try again."],
  ["other-home", "What was learned belongs to another account, so it was left alone."],
]);
// The room two chips have side by side in the footer's second line, in pixels at 12 pixels a letter.
const PAIRED_QUOTA_CHIP_WIDTH = 270;
const PAIRED_PLACE_CHIP_WIDTH = 200;
const SAVE_COMMAND_INVALID =
  "Your save command in Settings is invalid. Fix or clear it in Settings > Save without launching.";
const SAVE_COMMAND_TEXT_ONLY =
  "Your save command takes text only. Type a few words to save with it. The pictures stay in the editor.";
const IMAGES_NOTICE = `${DISPLAY_NAME} sends attached picture files (including location details) to your rewrite when it uses the same service as the launch.`;
const IMAGES_DISCLOSURE =
  "Picture files go as-is, including hidden details such as a photo's location. They are not blanked like text and are never sent to Jev or Clef.";
/** @type {{ id: import("./config-core.js").Config["rewriteImages"], label: string }[]} */
const IMAGES_MODES = [
  { id: "same", label: "Same service only" },
  { id: "any", label: "Also another company" },
  { id: "never", label: "Never" },
];
const SETTINGS_DAMAGED_SAVE_ERROR =
  "Your settings file could not be read, so it is not known where to save. Nothing was saved.";
const SETTINGS_SLOW_SAVE_ERROR =
  "Your settings file is still being read, so it is not known where to save. Nothing was saved. Try again in a moment.";
// How long a press of Save waits for the settings when it comes before they were read.
const SETTINGS_READ_WAIT_MS = 5000;
const SAVE_COMMAND_EXAMPLE = "my-notes add -- {text}";
const LEARN_DAMAGED_NOTE = `Your settings file could not be read, so learning is off and nothing is written over that file. Repair or remove ${CONFIG_FILENAME}, then open ${DISPLAY_NAME} again.`;

// ---- The corner every small window opens in ----
//
// Undo pills and rewrite pills stand below each other, each in a slot of its own while it is open.
const CORNER_SLOTS = 8;
const CORNER_SLOT_PX = 56;
/** @type {Set<number>} */
const occupiedCornerSlots = new Set();

/** @returns {number | null} the lowest free slot, or null when all of them are taken */
function claimCornerSlot() {
  for (let slot = 0; slot < CORNER_SLOTS; slot++) {
    if (occupiedCornerSlots.has(slot)) continue;
    occupiedCornerSlots.add(slot);
    return slot;
  }
  return null;
}

/** @param {number | null} slot null is nobody's, and frees nothing */
function releaseCornerSlot(slot) {
  if (slot !== null) occupiedCornerSlots.delete(slot);
}

/**
 * Where a window in that slot opens. With every slot taken it goes over the first one.
 * @param {number | null} slot
 */
const cornerPosition = (slot) => ({ x: 24, y: 24 + (slot ?? 0) * CORNER_SLOT_PX });

// ---- Launches that can still be undone ----
//
// Herdr runs this module once for all of its windows, so the dialog, the corner runners and the
// Undo pills share what follows. None of it goes to Herdr's state file.
const UNDO_WIN_KEY = `${MOD_SLUG}-undo`;
const UNDO_CLAIMS_KEPT = 200;
const UNDO_TICK_MS = 200;
// A pointer left lying on the pill holds it open for this long at most.
const UNDO_HOVER_MAX_MS = 30000;
// The window that launched saves its History line and clears its draft first; past this, Undo goes on.
const UNDO_CLEAR_WAIT_MS = 5000;
/** The tabs an Undo pill took for its own: no other one may close them. @type {Set<string>} */
const claimedUndoTabIds = new Set();
// Undo closed their sessions, so these may be the only copies of those prompts.
const UNDO_RESTORES_KEPT = 5;
/** Undone drafts nobody took back yet, the newest first: for the next dialogs. @type {UndoRestore[]} */
const pendingUndoRestores = [];
/** Launches whose pill still looks for its tab. @type {Set<UndoPoll>} */
const pollingUndoLaunches = new Set();
/** The dialog that is open: asking Herdr to open it again would close it. @type {any} */
let activeModalView = null;
/** By launch: settles once the window that launched is done with the draft. @type {Map<string, Promise<void>>} */
const draftClearPromises = new Map();

/** @param {UndoRestore} restore */
function pushUndoRestore(restore) {
  if (!restore.draft.trim() && restore.attachments.length === 0) return;
  pendingUndoRestores.unshift(restore);
  pendingUndoRestores.length = Math.min(pendingUndoRestores.length, UNDO_RESTORES_KEPT);
}

/** @param {UndoRestore} restore */
const draftOf = ({ draft, attachments }) => ({ text: draft, attachments });

/**
 * Takes one of them: the one that is in the box already, so that it is not offered beside itself,
 * or else the newest.
 * @param {{ text: string, attachments: import("./config-core.js").Attachment[] } | null} [inBox]
 * @returns {UndoRestore | null}
 */
function shiftUndoRestore(inBox = null) {
  const same = inBox ? pendingUndoRestores.findIndex((one) => sameDraft(draftOf(one), inBox)) : -1;
  return pendingUndoRestores.splice(Math.max(same, 0), 1)[0] ?? null;
}

const stop = (_e, cx) => cx.stop_propagation();
const later = (cx, fn) =>
  cx.spawn(async (cx) => {
    await cx.sleep(0);
    return fn(cx);
  });

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function tilde(path) {
  if (!path) return "";
  const norm = (p) =>
    String(p)
      .replace(/^\/private(?=\/tmp\/|\/var\/)/, "")
      .replace(/[\\/]+$/, "");
  const h = norm(home());
  const clean = norm(path);
  if (clean === h) return "~";
  if (clean.startsWith(`${h}/`) || clean.startsWith(`${h}\\`)) return `~${clean.slice(h.length)}`;
  return path;
}

function formatShortcut(raw, mac) {
  const fallback = mac ? BRAND.shortcut.macos : BRAND.shortcut.other;
  const spec = raw || fallback;
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const map = new Map([
    ["ctrl", "control"],
    ["alt", "alt"],
    ["shift", "shift"],
    ["fn", "function"],
    ["cmd", "platform"],
    ["super", "platform"],
    ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const parts = String(spec).trim().split("-");
  const held = new Set();
  let key = "";
  for (let i = 0; i < parts.length; i++) {
    const lower = parts[i].toLowerCase();
    const mod = map.get(lower);
    if (mod && i < parts.length - 1) held.add(mod);
    else key = lower;
  }
  const keyText = key ? key.charAt(0).toUpperCase() + key.slice(1) : "";
  return [
    ...Object.keys(labels)
      .filter((m) => held.has(m))
      .map((m) => labels[m]),
    keyText,
  ].join(mac ? "" : "+");
}

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

/**
 * Adds a 2-hex alpha channel to a `#rrggbb` theme color, falling back cleanly for named colors.
 * @param {unknown} color
 * @param {string} alphaHex
 * @param {string} fallback
 */
function tintHex(color, alphaHex, fallback) {
  return typeof color === "string" && HEX_COLOR_RE.test(color) ? `${color}${alphaHex}` : fallback;
}

function triggerShortcut(mac) {
  const binding = keys().find(
    (k) =>
      k.section === "global" &&
      (k.action === OPEN_ACTION || k.action === `{"command":"mod.open","args":{"name":"${MOD_SLUG}"}}`),
  );
  return formatShortcut(binding?.keys, mac);
}

function defaultSpaceTarget() {
  const space = spaces().find((s) => s.active) ?? null;
  const f = focused();
  const focusedPane = panes().find((p) => p.focused) ?? null;
  const cwd = (f?.space === space?.id && f?.cwd ? f.cwd : null) || focusedPane?.cwd || space?.folder || home();
  return {
    spaceId: space?.id ?? null,
    spaceName: space?.name ?? "New space",
    machine: space?.machine ?? null,
    folder: cwd,
    createNewSpace: !space,
  };
}

/** @typedef {import("./learn-core.js").LearnedPlace} LearnedPlace */
/** @typedef {import("./learn-core.js").LearnedStore} LearnedStore */
/** @type {import("./config-core.js").LearningState} */
const LEARNING_OFF = Object.freeze({ places: false, habits: false, start: null, why: "off" });
/** @type {import("./place-core.js").PlaceCandidates} */
const NO_CANDIDATES = Object.freeze({ candidates: [], nonCurrent: [], reason: "no-place" });

/**
 * What Undo puts back into the dialog.
 * @typedef {object} UndoRestore
 * @property {string} draft
 * @property {import("./config-core.js").Attachment[]} attachments
 * @property {any} target where the dialog stood before Auto moved it
 * @property {{ harness: string, model: string, effort: string, launchMode: string, focusOnLaunch: boolean, quotaStayHarness?: string | null }} picks
 * @property {boolean} [autoTarget] true when nobody had picked the target by hand and nothing was
 *   launched into it: it goes on following the draft
 * @property {boolean} [sessionKept] true when Undo kept the session open instead of closing it
 */
/**
 * What an Undo pill is handed when it opens.
 * @typedef {object} UndoData
 * @property {string} jobId
 * @property {UndoRestore} restore
 * @property {string[] | null} beforeSpaces the ids of the spaces open just before; null when
 *   Herdr could not say
 * @property {string[] | null} beforeTabs
 * @property {string | null} targetSpaceId
 * @property {boolean} createNewSpace
 * @property {string} tabTitle
 * @property {string | null} previousSpaceId what the person was looking at just before
 * @property {string | null} previousTabId
 * @property {boolean} wasBackground
 * @property {string} launchedWhere
 * @property {string} summary the agent and effort
 * @property {any} learningJob
 * @property {any} learningResult
 * @property {string | null} spaceRoot
 */
/**
 * What the Undo pill of a save into the notes file is handed when it opens.
 * @typedef {object} SaveUndoData
 * @property {UndoRestore} restore
 * @property {string} block the note as it stands in the file
 * @property {string[]} copiedFiles the screenshots copied beside the file for it
 */
/**
 * A launch whose Undo pill looks for its tab, by what it looks for.
 * @typedef {object} UndoPoll
 * @property {string} jobId
 * @property {string | null} targetSpaceId
 * @property {boolean} createNewSpace
 * @property {string} tabTitle
 * @property {boolean} mixedUp another launch looks for the same: neither gets Undo
 */

/**
 * The names of the tabs open in a space: a new tab gets a name that is not among them.
 * @param {string | null} spaceId
 * @returns {string[]}
 */
function tabNamesIn(spaceId) {
  const space = spaceId ? spaces().find(/** @param {any} s */ (s) => s.id === spaceId) : null;
  return (space?.tabs ?? []).map(/** @param {any} tab */ (tab) => tab?.name).filter(Boolean);
}

/**
 * The folders the dialog compares places with: where it opened, and those of the open spaces on
 * this computer.
 * @param {any} start the target the dialog opened with
 * @returns {string[]}
 */
function localFolders(start) {
  const open = spaces().filter(/** @param {any} s */ (s) => !s.machine);
  const folders = [start.machine ? "" : start.folder, ...open.map(/** @param {any} s */ (s) => s.folder)];
  return [...new Set(folders.filter(Boolean))];
}

/**
 * The folder of the space a launch goes into. Read at the launch: later the space may be gone.
 * @param {any} job
 * @returns {string | null}
 */
function launchRoot(job) {
  if (job.createNewSpace || !job.spaceId) return job.folder ?? null;
  return spaces().find(/** @param {any} s */ (s) => s.id === job.spaceId)?.folder ?? null;
}

/**
 * Saves what a launch taught, once it went ahead: the folder as a place, the hand picks towards
 * habits. The job says what was switched on at Enter; the settings are read again before the
 * write. Never throws and never holds the launch: it runs after it, and only the wait for the
 * window to close is bounded by it.
 * @param {any} job
 * @param {any} result what the launch step returned
 * @param {any} cx Herdr's context
 * @param {string | null} [root] the folder of the space it launched into, as launchRoot() says
 */
function saveLearning(job, result, cx, root = launchRoot(job)) {
  if (!result?.launch || typeof job.startedAt !== "number") return Promise.resolve();
  /** @param {number} ms */
  const sleep = (ms) => cx.sleep(ms);
  const work = async () => {
    const real = await resolveRealPaths([job.folder, root], sleep);
    if (!real) return { ok: false, reason: "failed", error: "its folder could not be checked" };
    const today = dayStamp(Date.now()) ?? "";
    const agents = Array.isArray(job.availableHarnesses) ? job.availableHarnesses : [];
    const picks = {
      kind: job.kind,
      sources: result.plan?.pickSources ?? job.pickSources,
      launch: result.launch,
      handEffort: job.overrideEffort,
      typedEffort: readTypedSettings(job.rawPrompt).effort,
      usable: filterRoutableHarnesses(agents, job.authMap, { authBypass: job.authBypass }).routable.map((h) => h.id),
      installed: agents.length,
    };
    return changeLearned(
      (store, may) => {
        let next = store;
        if (may.places && job.targetOrigin) {
          next = learnPlaceFromLaunch(
            next,
            {
              folder: real.paths[0] ?? "",
              spaceRoot: real.paths[1],
              handPicked: job.targetOrigin === "hand",
              pairedMachine: Boolean(job.machine),
              home: real.home ?? "",
              tempDirs: real.tempDirs,
              downloads: real.downloads,
            },
            today,
          ).store;
        }
        next = ageLearned(next, today).store;
        if (may.habits && job.kind) next = recordLaunchPicks(next, habitLaunch(picks, next, today), today).store;
        return next;
      },
      {
        plainFile: /** @param {string} path */ (path) => plainFileState(path, sleep),
        today,
        launch: { startedAt: job.startedAt, realHome: real.home },
      },
    );
  };
  const told = work()
    .catch((err) => ({ ok: false, reason: "failed", error: err?.message ?? err }))
    .then((outcome) => {
      // A file that is left alone pauses learning, and the card in Settings says so.
      if (outcome.ok || (outcome.reason !== "failed" && outcome.reason !== "too-large")) return;
      notify({
        title: `${DISPLAY_NAME} · Learning`,
        body: `Launched, but nothing was learned from it: ${sanitizeForNetwork(outcome.error || "the file is full")}`,
        level: "warning",
        timeout: 5500,
      });
    });
  return settledWithin(told, LEARN_SAVE_WAIT_MS, sleep);
}

/**
 * What Undo of this launch puts back. A launch that came through the sidebar worker carries only
 * the fields that may stand in Herdr's state file, so its own settings are the ones put back.
 * @param {any} job
 * @returns {UndoRestore}
 */
function restoreFor(job) {
  if (job.undo) return job.undo;
  const { spaceId, spaceName, machine, folder, createNewSpace } = job;
  return {
    draft: String(job.rawPrompt ?? ""),
    attachments: (Array.isArray(job.attachments) ? job.attachments : []).map(asAttachment),
    target: { spaceId, spaceName, machine, folder, createNewSpace },
    picks: {
      harness: job.overrideHarness ?? "auto",
      model: job.overrideModel ?? "auto",
      effort: job.overrideEffort ?? "auto",
      launchMode: job.launchMode ?? "translate",
      focusOnLaunch: job.focusOnLaunch !== false,
      ...(job.quotaStayHarness ? { quotaStayHarness: job.quotaStayHarness } : {}),
    },
  };
}

/** @param {string} path */
function asAttachment(path) {
  const name = path.split(/[\\/]/).pop() || path;
  return { path, name, isImage: IMAGE_EXT_RE.test(name) };
}

/**
 * Opens the corner pill with Undo for a launch that just went ahead.
 * @param {any} launched what the launch step says of it
 * @param {{ space?: string, tab?: string } | null} before what the person was looking at
 * @returns {boolean} false when no window could be opened: nothing is there to undo it then, and
 *   nobody else will save what it taught
 */
function openUndoPill({ finalJob, tabTitle, launch, plan, beforeSpaces, beforeTabs }, before) {
  const {
    undo: _undo,
    placeCandidates: _candidates,
    placeKnown: _known,
    quota: _quota,
    quotaVerdict: _quotaVerdict,
    quotaSwitchHarness: _quotaSwitch,
    quotaStayHarness: _quotaStay,
    decisionConfig: _decisionConfig,
    providerStatus: _providerStatus,
    imagesForRewrite: _images,
    imagePaths: _imagePaths,
    shownAgent: _shownAgent,
    ...learningJob
  } = finalJob;
  const where = finalJob.machine
    ? `@${finalJob.machine}`
    : cleanLabel(finalJob.newSpaceName || finalJob.spaceName) || "a new space";
  const effort = EFFORT_LEVELS.find((level) => level.id === launch.effort)?.short;
  /** @type {UndoData} */
  const undoData = {
    jobId: finalJob.id,
    restore: restoreFor(finalJob),
    beforeSpaces: beforeSpaces ? [...beforeSpaces] : null,
    beforeTabs: beforeTabs ? [...beforeTabs] : null,
    targetSpaceId: finalJob.spaceId ?? null,
    createNewSpace: Boolean(finalJob.createNewSpace || !finalJob.spaceId),
    tabTitle,
    previousSpaceId: before?.space ?? null,
    previousTabId: before?.tab ?? null,
    wasBackground: finalJob.focusOnLaunch === false,
    launchedWhere: where,
    summary: [harnessById(launch.harness, finalJob.availableHarnesses).short, effort].filter(Boolean).join(" "),
    learningJob,
    // Without the command line: it holds the whole prompt, and nothing is learned from that.
    learningResult: {
      launch: { harness: launch.harness, model: { id: launch.model?.id }, effort: launch.effort },
      plan: { pickSources: plan?.pickSources },
    },
    spaceRoot: launchRoot(finalJob),
  };
  return openUndoWindow(finalJob.id, { undoData });
}

/**
 * Opens the corner pill with Undo for a note that was just saved into the notes file.
 * @param {SaveUndoData} undoData
 * @returns {boolean} false when no window could be opened: the note then stays
 */
function openSaveUndoPill(undoData) {
  return openUndoWindow(`save.${Date.now()}`, { undoKind: "save", undoData });
}

/**
 * @param {string} id of what is to be undone: each has a window of its own
 * @param {{ undoKind?: "save", undoData: UndoData | SaveUndoData }} what
 * @returns {boolean}
 */
function openUndoWindow(id, what) {
  const cornerSlot = claimCornerSlot();
  try {
    openOverlay({
      mod: MOD_SLUG,
      props: { role: "undo", ...what, cornerSlot },
      kind: "window",
      frame: "none",
      key: `${UNDO_WIN_KEY}.${id}`,
      width: 360,
      height: 48,
      at: cornerPosition(cornerSlot),
    });
    return true;
  } catch {
    releaseCornerSlot(cornerSlot);
    return false;
  }
}

/**
 * Follows one launch from every window that can start one: opens its Undo pill the moment the tab
 * is there, and leaves what it taught to that pill, which saves it only when nobody pressed Undo.
 * @param {any} job
 * @param {() => void} [onLaunched]
 */
function followLaunch(job, onLaunched = () => {}) {
  /** @type {any} */
  let before = null;
  let pill = false;
  let letGo = () => {};
  return {
    hooks: {
      // The launch step asks this last thing before it opens the tab.
      getSpaces: () => {
        before = focused();
        return spaces();
      },
      onLaunched: /** @param {any} launched */ (launched) => {
        onLaunched();
        const { id } = launched.finalJob;
        draftClearPromises.set(
          id,
          new Promise((resolve) => {
            letGo = () => {
              draftClearPromises.delete(id);
              resolve();
            };
          }),
        );
        pill = openUndoPill(launched, before);
      },
    },
    /**
     * @param {any} result what the launch step returned
     * @param {any} cx Herdr's context
     */
    learn: (result, cx) => (pill ? Promise.resolve() : saveLearning(result?.finalJob ?? job, result, cx)),
    /** The window that launched is done with the draft. */
    finished: () => letGo(),
  };
}

/**
 * Gives an undone draft back: to the dialog when it is open, else to the next one, which is opened.
 * A different draft that was not sent yet is never written over.
 * @param {UndoRestore} restore
 * @param {(ms: number) => Promise<unknown>} sleep
 */
async function bringBack(restore, sleep) {
  if (activeModalView) {
    activeModalView.handBack(restore);
    return;
  }
  pushUndoRestore(restore);
  const waiting = readDraftRecord(shared(DRAFT_SHARED_KEY), Date.now());
  const draft = draftOf(restore);
  if (!waiting || sameDraft(waiting, draft)) {
    setShared(DRAFT_SHARED_KEY, draftRecord(draft, Date.now()));
    await settledWithin(saveDraft(draft), DRAFT_CLEAR_WAIT_MS, sleep);
  }
  // Opened by hand meanwhile: that dialog took the draft, and opening it again would close it.
  if (!activeModalView) run("mod.open", { name: MOD_SLUG });
}

/**
 * The target for a place the rewrite step chose after Enter, from what the dialog knew at Enter.
 * @param {LearnedPlace} place
 * @param {{ already: string[], folders: [string, string][], home: string | null }} known
 */
function judgedTarget(place, known) {
  const real = new Map(known.folders);
  return targetForPlace(place, {
    already: known.already,
    spaces: spaces().map(/** @param {any} s */ (s) => ({ ...s, realFolder: real.get(s.folder) ?? s.folder })),
    home: known.home,
  });
}

/**
 * @param {LearnedPlace} place
 * @param {string} found what the check of its folder said
 */
const missingPlace = (place, found) =>
  placeCheckFailure(
    { path: place.path, label: placeLabel(place) || "the folder you named", parent: null, newSpace: false },
    found,
  );

/**
 * @typedef {{ harness: string, model: any }} LaunchedAgent the agent a launch starts, and its model
 *   where that is known
 */
/**
 * The attached pictures that go to the rewrite of one launch (D112). This is the one place that
 * asks, for what the dialog shows, for Enter, and again where a corner window or the sidebar runs
 * the launch.
 * @param {import("./config-core.js").Config["rewriteImages"]} mode what effectiveRewriteImages() gave
 * @param {{ paths: string[], launchMode: string, machine: string | null, translatorSpec: () => any, launched: () => LaunchedAgent | null }} launch
 *   `launched` gives null while it is not settled which agent that is: no service is the same as
 *   one nobody knows yet
 * @returns {string[]} their paths; none when they stay here
 */
function picturesForRewrite(mode, { paths, launchMode, machine, translatorSpec, launched }) {
  const pictures = rewriteImagePaths(paths);
  if (mode === "never" || pictures.length === 0 || normalizeLaunchMode(launchMode) === "raw") return [];
  const spec = translatorSpec();
  const agent = launched();
  const { allowed } = rewriteImagesAllowedFor({
    mode,
    rewriteHarness: spec.candidates[0] ?? null,
    rewriteModel: spec.model ?? null,
    launchHarness: agent?.harness ?? null,
    launchModel: agent?.model ?? null,
    platform: win()?.platform ?? null,
    machine,
  });
  return allowed ? pictures : [];
}

/**
 * The job with its pictures held to the settings file as it is at this moment. What the job itself
 * says about them is not believed: the answer is worked out again from the file and the attachments.
 * @param {any} job
 * @param {import("./config-core.js").Config} config as just read from the file
 */
function withPicturesBySettings(job, config) {
  const { imagesForRewrite: _said, imagePaths: _paths, ...plain } = job;
  const picked = modelById(job.overrideModel, job.extraModels, job.discoveredModels);
  const harness = picked?.harness ?? job.overrideHarness;
  const pictures = picturesForRewrite(effectiveRewriteImages(config), {
    paths: Array.isArray(job.attachments) ? job.attachments : [],
    launchMode: job.launchMode,
    machine: job.machine ?? null,
    translatorSpec: () =>
      resolveTranslatorSpec({
        availableHarnesses: job.availableHarnesses,
        authMap: job.authMap,
        authBypass: job.authBypass,
        slots: job.slots,
        extraModels: job.extraModels,
        discoveredModels: job.discoveredModels,
        translatorEffort: job.translatorEffort,
        pickedHarness: harness,
      }),
    // Without what the dialog showed, only a hand pick of an agent that is there says who it is.
    launched: () =>
      job.shownAgent ??
      (job.availableHarnesses?.some(/** @param {any} one */ (one) => one.id === harness)
        ? { harness, model: picked ?? null }
        : null),
  });
  return pictures.length > 0 ? { ...plain, imagesForRewrite: true, imagePaths: pictures } : plain;
}

/**
 * Where a press of Save puts the text, in a word or two.
 * @param {{ saveCommand: readonly string[] }} config
 */
function saveDestination({ saveCommand }) {
  if (saveCommand.length === 0) return NOTES_FILENAME;
  return cleanLabel(saveCommand[0].split(/[\\/]/).at(-1), 48) || "your save command";
}

function wasSingleNewlineInsert(prev, next) {
  if (next.length !== prev.length + 1) return false;
  let i = 0;
  while (i < prev.length && prev[i] === next[i]) i++;
  return next[i] === "\n" && prev.slice(i) === next.slice(i + 1);
}

function effortRangeText(model) {
  if (!model?.efforts || model.efforts.length === 0) return "Fixed";
  const shortOf = (id) => EFFORT_LEVELS.find((e) => e.id === id)?.short ?? id;
  return `${shortOf(model.efforts[0])}–${shortOf(model.efforts[model.efforts.length - 1])}`;
}

function formatShortTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function harnessMark(harnessId, size, t, availableHarnesses, muted = false) {
  if (!harnessId || harnessId === "auto") {
    return svg(modIcon("spark"))
      .size(size)
      .flex_none()
      .text_color(muted ? t.muted : t.accent);
  }
  const meta = harnessById(harnessId, availableHarnesses);
  if (meta?.icon) {
    if (meta.tint) {
      return svg(meta.icon)
        .size(size)
        .flex_none()
        .text_color(muted ? t.muted : t.foreground);
    }
    return image(meta.icon).size(size).flex_none();
  }
  return svg(modIcon("bolt"))
    .size(size)
    .flex_none()
    .text_color(muted ? t.muted : t.accent);
}

/**
 * What is open and asked in the Learning card. Nothing of it is kept when Settings closes.
 * @typedef {object} CardState
 * @property {{ kind: "forget" } | null} ask
 * @property {string | null} message how the last press ended, when that needs saying
 * @property {boolean} failed that message is about something that did not work
 * @property {boolean} busy a press is being carried out
 * @property {number} places how many place rows are drawn; 0 while the list is folded
 * @property {number} habits the same for the habit list
 * @property {number} nevers and for the folders never to use
 * @property {string | null} openPlace the path of the row that is open
 * @property {string | null} nicknameProblem
 * @property {Set<string>} missing the places whose folder is gone
 */
/** @returns {CardState} */
const freshCard = () => ({
  ask: null,
  message: null,
  failed: false,
  busy: false,
  places: 0,
  habits: 0,
  nevers: 0,
  openPlace: null,
  nicknameProblem: null,
  missing: new Set(),
});

/**
 * A line of small text that wraps.
 * @param {any} t the theme
 * @param {string} line
 * @param {any} [color]
 */
const smallText = (t, line, color = t.dim) => div().w_full().text_size(11).text_color(color).child(line);

/**
 * @param {any} t the theme
 * @param {string} id
 * @param {string} label
 * @param {(cx: any) => void} onClick
 */
function smallButton(t, id, label, onClick) {
  return h_flex()
    .id(id)
    .h(28)
    .px(10)
    .flex_none()
    .items_center()
    .rounded(6)
    .border_1()
    .border_color(t.input)
    .bg(t.raised)
    .text_size(12)
    .font_medium()
    .text_color(t.foreground)
    .cursor_pointer()
    .tab_index(0)
    .hover(/** @param {any} s */ (s) => s.bg(t.hover))
    .on_mouse_down("left", stop)
    .on_click(/** @type {(event: any, cx: any) => void} */ ((_e, cx) => onClick(cx)))
    .child(label);
}

/**
 * One row of a list in the card, clickable as a whole.
 * @param {any} t the theme
 * @param {string} id
 * @param {(cx: any) => void} onClick
 */
function listRow(t, id, onClick) {
  return h_flex()
    .id(id)
    .w_full()
    .h(28)
    .px(10)
    .gap(8)
    .items_center()
    .rounded(6)
    .cursor_pointer()
    .tab_index(0)
    .hover(/** @param {any} s */ (s) => s.bg(t.hover))
    .on_mouse_down("left", stop)
    .on_click(/** @type {(event: any, cx: any) => void} */ ((_e, cx) => onClick(cx)));
}

/**
 * The footer's second line, where it can be clicked.
 * @param {any} t the theme
 * @param {string} id
 * @param {string} line
 * @param {string} tip
 * @param {(cx: any) => void} onClick
 * @param {boolean} [alone] false for one that shares the line with another
 */
function footerNote(t, id, line, tip, onClick, alone = true) {
  return (
    div()
      .id(id)
      .when(alone, /** @param {any} el */ (el) => el.w_full())
      .min_w(0)
      .truncate()
      .text_size(11)
      .text_color(t.accent)
      .cursor_pointer()
      .tab_index(0)
      .hover(/** @param {any} s */ (s) => s.text_color(t.foreground))
      .tooltip(tip)
      .on_mouse_down("left", stop)
      // Enter belongs to the note while it has the focus: the window would launch the draft instead.
      .on_key_down(
        /** @type {(event: any, cx: any) => void} */ (
          (e, cx) => {
            if (e.key !== "enter" && e.key !== "space") return;
            cx.stop_propagation();
            onClick(cx);
          }
        ),
      )
      .on_click(/** @type {(event: any, cx: any) => void} */ ((_e, cx) => onClick(cx)))
      .child(line)
  );
}

/**
 * One line of small text above the text box, with something to press at its end.
 * @param {any} t the theme
 * @param {string} id
 * @param {string} text
 * @param {any} button
 */
function lineAboveEditor(t, id, text, button) {
  return h_flex()
    .id(id)
    .h(16)
    .flex_none()
    .px(18)
    .gap(8)
    .items_center()
    .text_size(11)
    .text_color(t.dim)
    .child(div().min_w(0).truncate().child(text))
    .child(button);
}

/**
 * @param {any} t the theme
 * @param {string} id
 * @param {string} label
 * @param {(cx: any) => void} onClick
 */
function textLink(t, id, label, onClick) {
  return div()
    .id(id)
    .flex_none()
    .text_size(11)
    .text_color(t.accent)
    .cursor_pointer()
    .hover(/** @param {any} s */ (s) => s.text_color(t.foreground))
    .on_mouse_down("left", stop)
    .on_click(/** @type {(event: any, cx: any) => void} */ ((_e, cx) => onClick(cx)))
    .child(label);
}

export default class RouterModalView extends View {
  init(_props, cx) {
    this.isCheck = checking();
    this.role = props()?.role ?? (this.isCheck || props()?.overlay ? "modal" : "trigger");
    /** The corner slot this window stands in, until it goes. @type {number | null} */
    this.cornerSlot = props()?.cornerSlot ?? null;
    /** @type {UndoPoll | null} */
    this.undoPoll = null;

    // ---- Role 1: Floating Pure-Herdr Corner Runner Window (320x46, frame: "none") ----
    if (this.role === "runner") {
      this.closed = false;
      this.cancelled = false;
      this.launched = false;
      this.jobId = props()?.jobId ?? null;
      // Job travels strictly in-memory via openOverlay props (never persisted to shared.json).
      this.job = this.isCheck ? null : (props()?.job ?? null);
      this.stageText = "Translating brief…";
      this.movePreview = null;

      if (!this.isCheck && this.job) {
        this.startRunnerJob(cx);
      } else if (!this.isCheck && !this.job) {
        later(cx, () => this.closeSelfOverlay());
      }
      return;
    }

    // ---- Undo pill (360x48, frame: "none"), open for a few seconds after a launch ----
    if (this.role === "undo") {
      this.startUndoPill(cx);
      return;
    }

    // ---- Role 2: Sidebar Trigger Button ----
    if (this.role === "trigger") {
      this.activeJobs = 0;
      /** Live block width from on_size_change so collapsing the sidebar to a rail updates at once. @type {number | null} */
      this.triggerWidth = null;
      const existing = readRequest(shared);
      this.lastRequestId = existing?.id ?? null;
      if (!this.isCheck) {
        // A request already sitting there at mount is left over (crash/quit/older build): drop it.
        if (existing) clearRequest(setShared, shared, existing.id);
        touchWorker(setShared);
        cx.timer.every(5000, () => touchWorker(setShared));
        cx.spawn(async () => {
          for (;;) {
            const cmd = await nextCommand();
            if (cmd === "open") run("mod.open", { name: MOD_SLUG });
          }
        });
      }
      return;
    }

    // ---- Role 3: Main Compose Modal (Standalone 760x540 Dialog) ----
    this.closed = false;
    this.viewMode = "compose"; // "compose" | "settings" | "history"
    this.config = { ...DEFAULT_CONFIG, slots: { ...DEFAULT_CONFIG.slots } };
    this.learningBlockedByDamage = false;
    // Until the file was read, `config` holds the built-in settings and not the person's own.
    this.settingsRead = this.isCheck;
    /** @type {() => void} */
    this.settingsAreRead = () => {};
    /** Over when the settings were read, or the window closed before that. @type {Promise<void>} */
    this.settingsReady = new Promise((resolve) => {
      this.settingsAreRead = resolve;
    });
    this.target = defaultSpaceTarget();
    // Where the dialog opened; who chose the target since ("start", "auto" or "hand"); and the
    // target as last drawn, which is the one Enter launches into.
    this.startTarget = this.target;
    this.targetOrigin = "start";
    this.shownTarget = null;
    this.placeCheck = null;
    this.placeFailure = null;
    this.nicknameInput = null;

    // Learning: off until the settings say otherwise and the account's real home is known.
    this.learning = LEARNING_OFF;
    this.learned = { ok: true, reason: "absent", store: emptyLearned(), dropped: 0 };
    this.placeIndex = null;
    this.realHome = null;
    // Why the learned file is left alone although it can be read: it is another account's, or whose
    // account this is could not be told.
    this.learnedHomeError = null;
    // The real paths looked up for this window: of the folders the rules compare with, and of the
    // open spaces' folders. A space whose folder is not in the map is never offered.
    this.realPathsInfo = null;
    this.resolvedSpacePaths = new Map();
    /** @type {{ key: string, answer: Promise<import("./learn-shell.js").ResolvedPaths | null> } | null} */
    this.realPathsInFlight = null;
    // The places Auto may use now, open spaces among them. Those are never written anywhere.
    this.activePlacesList = /** @type {LearnedPlace[]} */ ([]);
    this.kindCache = null;
    this.planWithoutHabit = null;
    this.learnedLoaded = false;
    // Whether the file itself was looked at, and not only whose account this is.
    this.learnedSeen = false;
    // The line that says learning is on was drawn; it is noted as shown when this window goes.
    this.noticeDrawn = false;
    // The same for the line that says the auto-switch is on, and what of its answer is still to be
    // saved: closing the window cancels a write that was started before.
    this.quotaNoticeDrawn = false;
    /** @type {Partial<import("./config-core.js").Config> | null} */
    this.quotaNoticePatch = null;
    // The same for the line that says pictures go to the rewrite: none goes before it was read.
    this.imagesNoticeDrawn = false;
    /** @type {Partial<import("./config-core.js").Config> | null} */
    this.imagesNoticePatch = null;
    this.launchedHere = false;
    this.card = freshCard();

    // Which place the draft means, as far as Jev was asked: its last answer, with the text and the
    // words it was about, and the answers so far by question.
    this.placeCandidates = NO_CANDIDATES;
    this.placeAnswer = null;
    this.placeJevSeq = 0;
    this.placeJevTimer = null;
    this.placeJevPending = false;
    this.placeJevCache = new Map();
    this.placeJevSettled = null;
    this.movePreview = null;
    this.settingsScroll = ScrollHandle.new();

    // Cached knownAgents + discovery for instant zero-shift render on open.
    const cacheMap = shared(AGENTS_CACHE_KEY);
    const cacheKey = this.target.machine ?? "";
    const cachedKnown = cacheMap && typeof cacheMap === "object" ? cacheMap[cacheKey] : null;
    this.availableHarnesses = resolveAvailableHarnesses(cachedKnown);
    this.agentsLoaded = Boolean(cachedKnown);
    this.noAgentsInstalled =
      Array.isArray(cachedKnown) && resolveAvailableHarnesses(cachedKnown, { allowEmpty: true }).length === 0;

    const cachedDisc = readCachedDiscovery(this.target.machine);
    this.authMap = cachedDisc.authMap;
    this.discoveredModels = cachedDisc.discoveredModels;
    this.discoveryChecking = false;

    // Routing overrides (always start Auto on open).
    this.harness = "auto";
    this.model = "auto";
    this.effort = "auto";
    this.launchMode = this.config.defaultLaunchMode;
    this.focusOnLaunch = this.config.focusOnLaunch;
    this.customizeOpen = false;

    // Draft text + attachments.
    const storedDraft = shared(DRAFT_SHARED_KEY);
    const savedShared = readDraftRecord(storedDraft, Date.now());
    // Blank or past its day: it is not shown, and it does not stay in Herdr's state file either.
    if (storedDraft && !savedShared && !this.isCheck) setShared(DRAFT_SHARED_KEY, null);
    // A launch just undone comes back here, once. A different draft typed since is left as it is.
    const undone = this.isCheck ? null : shiftUndoRestore(savedShared);
    const typedSince = Boolean(savedShared && undone) && !sameDraft(savedShared, draftOf(undone));
    const restore = undone && !typedSince ? undone : null;
    /** The undone draft offered above the box. @type {UndoRestore | null} */
    this.undoOffer = restore ? shiftUndoRestore() : undone;
    const initialText = restore?.draft ?? savedShared?.text ?? "";
    const initialAtts = [...(restore?.attachments ?? savedShared?.attachments ?? [])];
    this.text = initialText;
    this.attachments = initialAtts;
    this.dirty = Boolean(restore);
    this.draftTimer = null;

    this.editorHeight = 332;
    this.lastNewlineAt = 0;
    this.textBeforeNewline = initialText;
    this.editor = TextareaState.new({
      value: this.text,
      placeholder: `Type half an idea. ${DISPLAY_NAME} picks the folder, agent and rewrite automatically.\n\nEnter launches · Shift+Enter adds a line · Paste or drop screenshots or files.`,
    });
    this.editor.set_soft_wrap(true);
    this.editorFocused = true;

    // Popovers, Settings UI & submission state.
    this.targetMenuOpen = false;
    this.modelMenuOpen = false;
    this.expandedSlot = null;
    this.copiedInstallId = null;
    this.submitting = false;
    // The text is being saved without a launch.
    this.saving = false;
    // A route or place check came due while a save ran, and waits for its end.
    this.askAfterSave = false;
    /** The box in Settings for the save command, made when Settings is opened. @type {any} */
    this.saveCommandInput = null;
    /** @type {string | null} */
    this.saveCommandProblem = null;
    this.launchJobId = null;
    this.rawInFlight = false;
    this.stageText = "";
    this.error = null;
    this.activeSubmitSeq = 0;

    // Live routing preview state: the local router's, then System One (Jev / Cloudflare Clef / Ollama Clef).
    this.jevKeyStatus = { checked: false, available: false, source: null };
    /** @type {import("./decision-core.js").DecisionProviderStatus} */
    this.providerStatus = {
      typesafe: { checked: false, available: false, source: null },
      cloudflare: { checked: false, available: false, source: null },
      ollama: {
        checked: false,
        available: false,
        origin: DEFAULT_OLLAMA_ORIGIN,
        baseUrl: DEFAULT_OLLAMA_ORIGIN,
        loopback: true,
        model: null,
        pulledModels: [],
        version: null,
        tooOld: false,
        error: null,
      },
    };
    this.jevLapsed = false;
    this.cloudflareLapsed = false;
    this.ollamaLapsed = false;
    this.jevTestResult = null;
    this.jevTesting = false;
    /** @type {string | null} */
    this.providerTesting = null;
    /** @type {Record<string, any>} */
    this.providerTestResults = {};
    this.copiedSnippet = false;
    this.copiedOllamaSnippet = false;
    this.jevSeq = 0;
    this.jevTimer = null;
    this.jevLoading = false;
    this.ollamaPreviewInFlight = false;
    /** @type {{ seq: number, promptText: string } | null} */
    this.ollamaPreviewQueued = null;
    this.jevRaw = null;
    this.jevRawPrompt = "";
    this.jevFallbackReason = null;
    /** @type {Map<string, import("./quota-core.js").AgentQuotaState>} */
    this.quotaStates = new Map();
    this.quotaChecking = false;
    /** @type {string | null} */
    this.quotaSwitchHarness = null;
    /** The agent kept for this one launch although it is at its reserve or limit. @type {string | null} */
    this.quotaStayHarness = null;
    if (restore) this.takePicks(restore);
    this.routePlan = this.hasSomethingToRoute() ? this.computeLocalPlan() : null;
    // The route as last drawn, and what it was the answer to.
    /** @type {typeof this.routePlan} */
    this.shownPlan = null;
    this.shownPlanFor = "";

    // History drawer state.
    this.historyData = {
      entries: [],
      total: 0,
      malformed: 0,
      summary: { total: 0, jevCount: 0, localCount: 0, byMode: {}, byHarness: {}, medianJevMs: null },
    };
    this.historyLoading = false;

    this.editor.on("change", (_e, cx) => {
      const prev = this.text;
      const next = this.editor.value();
      if (wasSingleNewlineInsert(prev, next)) {
        this.lastNewlineAt = Date.now();
        this.textBeforeNewline = prev;
      }
      this.text = next;
      this.dirty = true;
      this.error = null;
      this.jevFallbackReason = null;
      if (!this.isCheck) {
        this.syncDraft(cx);
        this.followDraft();
        this.askAboutPlaces(cx);
        this.updateRoutePreview(cx);
      }
      cx.notify();
    });

    this.editor.on("focus", (_e, cx) => {
      this.editorFocused = true;
      cx.notify();
    });

    this.editor.on("blur", (_e, cx) => {
      this.editorFocused = false;
      cx.notify();
    });

    // Clipboard screenshot paste (`Cmd+V` / `Ctrl+V` when clipboard holds an image).
    this.editor.on("paste_other", (_e, cx) => {
      if (this.isCheck || this.submitting) return;
      cx.spawn(async (cx) => {
        const res = await grabClipboardImage();
        if (this.closed) return;
        if (res.ok && res.path) {
          this.addAttachments([res.path], cx);
        } else if (res.error) {
          this.error = `Could not paste image: ${sanitizeForNetwork(res.error)}`;
          cx.notify();
        }
      });
    });

    // Enter submits; Shift+Enter inserts a newline without submitting.
    this.editor.on("submit", (e, cx) => {
      const justInsertedNewline = isFresh(this.lastNewlineAt, Date.now(), 40);
      if (e?.shift) {
        if (!justInsertedNewline) {
          this.editor.replace("\n");
          this.text = this.editor.value();
          if (!this.isCheck) this.syncDraft(cx);
          this.followDraft();
          this.askAboutPlaces(cx);
          cx.notify();
        }
        return;
      }
      if (justInsertedNewline && !e?.secondary) {
        this.editor.set_value(this.textBeforeNewline);
        this.text = this.textBeforeNewline;
        if (!this.isCheck) this.syncDraft(cx);
      }
      this.submit(cx);
    });

    this.handle = cx.focus_handle();

    if (!this.isCheck) {
      activeModalView = this;
      this.listenForUndo(cx);
      this.editor.focus();
      cx.timer.after(60, () => {
        if (!this.closed && this.viewMode === "compose" && !this.noAgentsInstalled) this.editor.focus();
      });

      // Async hydration: config, disk draft, installed agents, live auth/models, stale screenshot prune, and providers.
      cx.spawn(async (cx) => {
        pruneStalePastedImages(7).catch(() => null);
        restrictToOwner().catch(() => null);
        sweepStaleChannelState(shared, setShared);
        const [loaded, diskDraft] = await Promise.all([
          loadConfigWithState(),
          !this.text && this.attachments.length === 0 ? loadDraft() : Promise.resolve(null),
        ]);
        if (this.closed) return;

        const cfg = loaded.config;
        this.config = cfg;
        this.learningBlockedByDamage = loaded.learningBlockedByDamage;
        this.settingsRead = true;
        this.settingsAreRead();
        cx.notify();
        this.launchMode = restore?.picks.launchMode ?? cfg.defaultLaunchMode;
        this.focusOnLaunch = restore?.picks.focusOnLaunch ?? cfg.focusOnLaunch;
        this.applyLearning();

        const providers = await detectDecisionProviders({
          forceRefresh: true,
          checkOllama: cfg.ollamaEnabled === true,
          consentedOllamaOrigin: cfg.ollamaEnabled ? cfg.ollamaOrigin : null,
          configuredOllamaModel: cfg.ollamaModel,
          sleep: (ms) => cx.sleep(ms),
        });
        if (this.closed) return;
        this.providerStatus = providers;
        this.jevKeyStatus = {
          checked: true,
          available: Boolean(providers.typesafe?.available),
          source: providers.typesafe?.source ?? null,
        };
        this.lapseCloudRouting(cx);

        if (cfg.quotaEnabled && !this.target.machine) {
          this.quotaStates = readEvaluatedQuotas(
            this.availableHarnesses.map((h) => h.id),
            {
              machine: this.target.machine,
              reservePct: cfg.quotaReservePct,
              modelByHarness: this.modelByHarnessNow(),
            },
          );
        }

        if (diskDraft && !this.dirty && !this.text && this.attachments.length === 0) {
          this.text = diskDraft.text;
          this.attachments = diskDraft.attachments;
          if (diskDraft.text) this.editor.set_value(diskDraft.text);
          this.shareDraft();
        }

        this.refreshInstalledAgents(cx);
        this.updateRoutePreview(cx);
        cx.notify();
        await this.loadLearning(cx);
        if (!this.closed) this.askAboutPlaces(cx);
      });
    }
  }

  /** @param {any} cx Herdr's context */
  async close(cx) {
    this.closed = true;
    this.settingsAreRead?.();
    if (activeModalView === this) activeModalView = null;
    this.jevTimer?.cancel();
    this.placeJevTimer?.cancel();
    this.draftTimer?.cancel();
    this.saveCommandInput?.release?.();
    this.saveCommandInput = null;
    this.letGoOfShared();
    if (this.role === "undo") {
      if (this.undoData) await this.keepLearning(cx);
      return;
    }
    if (!this.isCheck && this.role === "runner" && !this.launched && !this.cancelled && this.job) {
      clearRunnerJob(setShared, shared, this.jobId);
      notify({
        title: `${DISPLAY_NAME} paused`,
        body: "Translation stopped before launch. Your draft is saved.",
        level: "info",
        timeout: 4000,
      });
    }
    if (!this.isCheck && this.role === "modal") {
      // Closed blank means cleared in both places; anything else is kept, stamped with the time.
      this.keepUndoOffer();
      this.shareDraft();
      const noticeSeen = this.launchedHere && this.noticeDrawn && this.config.learnNoticeShown !== true;
      this.countQuotaNotice();
      this.countImagesNotice();
      /** @type {Partial<import("./config-core.js").Config>} */
      const seen = {
        ...(noticeSeen ? { learnNoticeShown: true } : {}),
        ...this.quotaNoticePatch,
        ...this.imagesNoticePatch,
      };
      await Promise.all([
        saveDraft({ text: this.text, attachments: this.attachments }),
        // Here and not at the launch: closing the window cancels a write that was started before.
        // Only these entries: the rest of what this window holds may be older than the file.
        Object.keys(seen).length > 0 ? saveConfig(this.config, { learnPatch: seen, configPatch: seen }) : null,
      ]);
    }
  }

  closeSelfOverlay() {
    this.letGoOfShared();
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  /**
   * Gives back what this window holds in the memory all windows share: its corner slot, once, since
   * another window may stand in it by a second call, and its place among the launches that look for
   * their tab.
   */
  letGoOfShared() {
    releaseCornerSlot(this.cornerSlot);
    this.cornerSlot = null;
    this.stopPolling();
  }

  /**
   * On every way out: an undone draft nobody took back yet is not lost. In a blank box it becomes
   * the draft, unless the box is blank because its text was just launched; then, and beside another
   * draft, the next dialog offers it.
   */
  keepUndoOffer() {
    const offer = this.undoOffer;
    if (!offer) return;
    this.undoOffer = null;
    if (this.launchedHere || !this.boxIsBlank()) {
      pushUndoRestore(offer);
      return;
    }
    this.text = offer.draft;
    this.attachments = [...offer.attachments];
  }

  boxIsBlank() {
    return !this.text.trim() && this.attachments.length === 0;
  }

  closeModal() {
    // On its way out: Undo must not hand a draft to it any more.
    if (activeModalView === this) activeModalView = null;
    this.keepUndoOffer();
    this.jevTimer?.cancel();
    this.placeJevTimer?.cancel();
    this.draftTimer?.cancel();
    this.closeSelfOverlay();
  }

  // ---- Pure-Herdr Corner Runner Window Methods ----

  /**
   * Resolves once the saved draft is gone. The caller waits for that before it closes its window:
   * closing cancels the window's pending file calls, and a clear lost that way brings the text
   * just launched back the next time the dialog opens.
   */
  clearMatchingDraftAfterLaunch(job, cx) {
    const cur = shared(DRAFT_SHARED_KEY);
    if (cur && !sameDraft(cur, { text: job.rawPrompt, attachments: job.attachments })) return Promise.resolve();
    setShared(DRAFT_SHARED_KEY, null);
    return settledWithin(saveDraft(null), DRAFT_CLEAR_WAIT_MS, (ms) => cx.sleep(ms));
  }

  startRunnerJob(cx) {
    const job = this.job;
    // Dispatch keeps running after the tab opens (it awaits the history write), so lock
    // Raw / Cancel at that moment instead of when it returns.
    const launch = followLaunch(job, () => {
      this.launched = true;
      this.movePreview = null;
    });
    cx.spawn(async (cx) => {
      try {
        const res = await executeDispatch(
          // Another window may have said no to pictures since Enter.
          job.imagesForRewrite ? withPicturesBySettings(job, await loadConfig()) : job,
          (stage) => {
            if (this.closed || this.cancelled) return;
            this.stageText = stage;
            cx.notify();
          },
          {
            isCancelled: () => this.cancelled || this.closed,
            sleep: (ms) => cx.sleep(ms),
            ...launch.hooks,
            ...this.placeHooks(job, cx),
          },
        );
        const saved = launch.learn(res, cx);
        // Raw / Cancel set `cancelled` together with `launched`, so `cancelled` alone tells a
        // takeover apart from our own launch.
        if (this.closed || this.cancelled) return;
        if (res?.placeMissing) {
          this.runnerPlaceMissing(res);
          return;
        }
        if (res?.cancelled) return;
        this.launched = true;
        await Promise.all([this.clearMatchingDraftAfterLaunch(job, cx), saved]);
        clearRunnerJob(setShared, shared, this.jobId);
        this.closeSelfOverlay();
      } catch (err) {
        if (this.closed || this.cancelled) return;
        const msg = sanitizeForNetwork(err?.message ?? err ?? `${DISPLAY_NAME} failed.`);
        clearRunnerJob(setShared, shared, this.jobId);
        notify({
          title: `${DISPLAY_NAME} failed`,
          body: `${msg} Your draft was kept.`,
          level: "error",
          timeout: 7000,
        });
        this.closeSelfOverlay();
      } finally {
        launch.finished();
      }
    });
  }

  /**
   * The folder the rewrite chose is gone or did not answer: nothing was launched, and the draft is
   * still where it was.
   * @param {{ place: LearnedPlace, found: string }} missing
   */
  runnerPlaceMissing({ place, found }) {
    this.cancelled = true;
    this.launched = true;
    clearRunnerJob(setShared, shared, this.jobId);
    notify({
      title: `${DISPLAY_NAME} · Not launched`,
      body: missingPlace(place, found).full,
      level: "warning",
      timeout: 8000,
    });
    this.closeSelfOverlay();
  }

  /**
   * What the launch step may do with a place the rewrite chose. Nothing when it has no place to
   * choose.
   * @param {any} job
   * @param {any} cx Herdr's context, of the task the launch runs in
   */
  placeHooks(job, cx) {
    if (!job.placeCandidates || !job.placeKnown) return {};
    return {
      confirmPlace: /** @param {string} path */ (path) =>
        confirmPlace(path, /** @param {number} ms */ (ms) => cx.sleep(ms)),
      resolveTargetForPlace: /** @param {LearnedPlace} place */ (place) => judgedTarget(place, job.placeKnown),
      onPreviewPostEnterMove: /** @param {any} shown */ (shown) => this.showMove(shown, cx),
    };
  }

  /**
   * Shows for a moment where the work is about to open, with the way to stop it.
   * @param {{ place: LearnedPlace, fromName: string, ms: number }} move
   * @param {any} cx Herdr's context
   * @returns {Promise<"proceed" | "stay" | "cancel">} "proceed" when nothing was pressed in `ms`
   */
  showMove({ place, fromName, ms }, cx) {
    return new Promise((/** @type {(choice: "proceed" | "stay" | "cancel") => void} */ resolve) => {
      const preview = {
        name: placeLabel(place) || "the folder you named",
        fromName: cleanLabel(fromName) || "this space",
        /**
         * @param {"proceed" | "stay" | "cancel"} choice
         * @param {any} cx Herdr's context
         */
        choose: (choice, cx) => {
          if (this.movePreview !== preview) return;
          this.movePreview = null;
          resolve(choice);
          if (!this.closed) cx.notify();
        },
      };
      this.movePreview = preview;
      cx.notify();
      cx.spawn(async (/** @type {any} */ cx) => {
        await cx.sleep(ms);
        preview.choose("proceed", cx);
      });
    });
  }

  runnerLaunchRawNow(cx) {
    if (this.launched || !this.job) return;
    this.cancelled = true;
    this.launched = true;
    this.movePreview = null;
    this.stageText = "Launching raw…";
    cx.notify();

    const { placeCandidates: _candidates, placeKnown: _known, ...asTyped } = this.job;
    const rawJob = { ...asTyped, launchMode: "raw" };
    const launch = followLaunch(rawJob);
    cx.spawn(async (cx) => {
      try {
        const res = await executeDispatch(rawJob, () => {}, { sleep: (ms) => cx.sleep(ms), ...launch.hooks });
        const saved = launch.learn(res, cx);
        await Promise.all([this.clearMatchingDraftAfterLaunch(rawJob, cx), saved]);
      } catch (err) {
        notify({
          title: `${DISPLAY_NAME} raw launch failed`,
          body: sanitizeForNetwork(err?.message ?? err ?? "Could not launch tab."),
          level: "error",
          timeout: 6500,
        });
      } finally {
        launch.finished();
        clearRunnerJob(setShared, shared, this.jobId);
        this.closeSelfOverlay();
      }
    });
  }

  runnerCancelKeepDraft() {
    if (this.launched) return;
    this.cancelled = true;
    this.launched = true;
    clearRunnerJob(setShared, shared, this.jobId);
    notify({
      title: `${DISPLAY_NAME} cancelled`,
      body: "Draft kept. Press shortcut to reopen.",
      level: "info",
      timeout: 3000,
    });
    this.closeSelfOverlay();
  }

  renderRunner() {
    const t = theme();
    const move = this.movePreview;
    return h_flex()
      .id("zs-runner-pill")
      .size_full()
      .px(12)
      .gap(8)
      .items_center()
      .rounded(10)
      .border_1()
      .border_color(t.accent)
      .bg(t.popover)
      .shadow_lg()
      .child(svg(modIcon("ring")).size(13).flex_none().text_color(t.accent).spin(900))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12)
          .font_medium()
          .text_color(t.foreground)
          .child(move ? `Opening in ${shortenMiddle(move.name, 90)}…` : this.stageText),
      )
      .when(
        move !== null,
        /** @param {any} el */ (el) =>
          el.child(
            smallButton(t, "zs-runner-stay", `Stay in ${shortenMiddle(move.fromName, 60)}`, (cx) =>
              move.choose("stay", cx),
            ).tooltip(`Launch in ${move.fromName} after all`),
          ),
      )
      .when(
        move === null,
        /** @param {any} el */ (el) =>
          el.child(
            h_flex()
              .id("zs-runner-raw")
              .h(26)
              .px(9)
              .flex_none()
              .items_center()
              .rounded(6)
              .border_1()
              .border_color(t.input)
              .bg(t.raised)
              .text_size(11.5)
              .font_semibold()
              .text_color(t.foreground)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).border_color(t.accent))
              .tooltip("Skip the rewrite and launch your text as typed")
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => this.runnerLaunchRawNow(cx))
              .child("Raw ↵"),
          ),
      )
      .child(
        h_flex()
          .id("zs-runner-cancel")
          .size(22)
          .flex_none()
          .items_center()
          .justify_center()
          .rounded(5)
          .text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer()
          .tooltip(move ? "Do not launch, and keep the draft" : "Cancel translation and keep draft")
          .on_mouse_down("left", stop)
          .on_click(() => this.runnerCancelKeepDraft())
          .child(svg(modIcon("close")).size(12)),
      );
  }

  // ---- The Undo pill ----

  /** @param {any} cx Herdr's context */
  startUndoPill(cx) {
    this.closed = false;
    /** What there is to undo: a launch, or a note saved into the notes file. */
    this.undoKind = props()?.undoKind === "save" ? "save" : "launch";
    /** @type {any} UndoData for a launch, SaveUndoData for a note */
    this.undoData = this.isCheck ? null : (props()?.undoData ?? null);
    /** The launched tab, once it is certain which one that is. @type {ReturnType<typeof matchLaunchedTab>} */
    this.launchedTab = null;
    this.undoClaimed = false;
    this.undone = false;
    this.leaving = false;
    this.learnStarted = false;
    this.hovered = false;
    if (this.isCheck) return;
    if (!this.undoData) {
      later(cx, () => this.closeSelfOverlay());
      return;
    }
    if (this.undoKind === "launch") cx.spawn(async (/** @type {any} */ cx) => this.findLaunchedTab(cx));
    cx.spawn(async (/** @type {any} */ cx) => this.countDown(cx));
  }

  /**
   * Looks for the tab the launch opened. Undo is offered only once exactly one tab can be it. While
   * two launches look for a tab of the same title in the same place, nothing tells which is whose,
   * so neither gets Undo. Both stay on the list for the time they would have looked, so that a third
   * one is not given a tab of theirs.
   * @param {any} cx Herdr's context
   */
  async findLaunchedTab(cx) {
    const data = this.undoData;
    const { jobId, targetSpaceId, createNewSpace, tabTitle } = data;
    /** @type {UndoPoll} */
    const mine = { jobId, targetSpaceId, createNewSpace, tabTitle, mixedUp: false };
    /** @param {UndoPoll} poll */
    const wanted = (poll) => JSON.stringify([poll.createNewSpace ? "new" : poll.targetSpaceId, poll.tabTitle]);
    for (const other of pollingUndoLaunches) {
      if (other.jobId === jobId || wanted(other) !== wanted(mine)) continue;
      other.mixedUp = true;
      mine.mixedUp = true;
    }
    pollingUndoLaunches.add(mine);
    this.undoPoll = mine;
    await this.pollForTab(data, mine, cx);
    this.stopPolling();
  }

  /** Also when the pill goes first: its tasks end with it, and would leave the launch on the list. */
  stopPolling() {
    if (this.undoPoll) pollingUndoLaunches.delete(this.undoPoll);
    this.undoPoll = null;
  }

  /**
   * @param {UndoData} data
   * @param {UndoPoll} mine
   * @param {any} cx Herdr's context
   */
  async pollForTab(data, mine, cx) {
    const beforeSpaces = data.beforeSpaces ? new Set(data.beforeSpaces) : null;
    const beforeTabs = data.beforeTabs ? new Set(data.beforeTabs) : null;
    for (let tries = 0; tries < LEARN_LIMITS.undoPollMax; tries++) {
      if (tries > 0) await cx.sleep(LEARN_LIMITS.undoPollMs);
      if (this.closed || this.leaving) return;
      if (mine.mixedUp) continue;
      const found = matchLaunchedTab({
        ...data,
        beforeSpaces,
        beforeTabs,
        afterSpaces: spaces(),
        claimedTabIds: claimedUndoTabIds,
      });
      if (!found) continue;
      claimedUndoTabIds.add(found.tabId);
      if (claimedUndoTabIds.size > UNDO_CLAIMS_KEPT) {
        claimedUndoTabIds.delete(claimedUndoTabIds.values().next().value);
      }
      this.launchedTab = found;
      cx.notify();
      return;
    }
  }

  /**
   * Takes the pill away after its time. The time stands still under the pointer, within a limit.
   * @param {any} cx Herdr's context
   */
  async countDown(cx) {
    let left = LEARN_LIMITS.undoPillMs;
    let held = 0;
    while (left > 0) {
      await cx.sleep(UNDO_TICK_MS);
      if (this.closed || this.leaving || this.undoClaimed) return;
      if (this.hovered && held < UNDO_HOVER_MAX_MS) held += UNDO_TICK_MS;
      else left -= UNDO_TICK_MS;
    }
    await this.leaveUndoPill(cx);
  }

  /**
   * The pill goes without Undo: now what the launch taught is saved.
   * @param {any} cx Herdr's context
   */
  async leaveUndoPill(cx) {
    if (this.leaving || this.undoClaimed) return;
    this.leaving = true;
    cx.notify();
    await this.keepLearning(cx);
    this.closeSelfOverlay();
  }

  /**
   * Saves what the launch taught, once, and never after Undo.
   * @param {any} cx Herdr's context
   */
  keepLearning(cx) {
    // A note teaches nothing.
    if (this.undoKind === "save") return Promise.resolve();
    if (this.undone || this.learnStarted) return Promise.resolve();
    this.learnStarted = true;
    const { learningJob, learningResult, spaceRoot } = this.undoData;
    return saveLearning(learningJob, learningResult, cx, spaceRoot);
  }

  /**
   * Takes the saved note out of the notes file, with the screenshots copied for it, and brings the
   * draft back. A note that is no longer there as it was written stays, and so do its screenshots.
   * @param {any} cx Herdr's context
   */
  pressSaveUndo(cx) {
    if (this.undoClaimed || this.leaving) return;
    this.undoClaimed = true;
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      /** @param {number} ms */
      const sleep = (ms) => cx.sleep(ms);
      const { block, copiedFiles, restore } = /** @type {SaveUndoData} */ (this.undoData);
      try {
        const removed = await undoBuiltInNote(block, {
          plainFile: /** @param {string} path */ (path) => plainFileState(path, sleep),
        }).catch(() => ({ ok: false, reason: "failed" }));
        if (removed.ok) await removePreservedAttachments(copiedFiles, { notesFilesDirPath: notesFilesDir() });
        else {
          const changed = ["changed", "absent", "other"].includes(removed.reason);
          notify({
            title: `${DISPLAY_NAME} · Undo`,
            body: changed
              ? `Draft restored; ${NOTES_FILENAME} was changed since saving`
              : `Draft restored; the note could not be taken out of ${NOTES_FILENAME}`,
            level: "warning",
            timeout: 6500,
          });
        }
        await bringBack(restore, sleep);
      } finally {
        this.closeSelfOverlay();
      }
    });
  }

  /** @param {any} cx Herdr's context */
  pressUndo(cx) {
    if (this.undoClaimed || this.leaving || !this.launchedTab) return;
    this.undoClaimed = true;
    this.undone = true;
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      /** @param {number} ms */
      const sleep = (ms) => cx.sleep(ms);
      const { jobId, restore } = this.undoData;
      // A draft cleared after it was put back would be lost.
      await settledWithin(draftClearPromises.get(jobId), UNDO_CLEAR_WAIT_MS, sleep);
      let closed = "closed";
      try {
        closed = this.closeLaunchedTab();
      } catch (err) {
        closed = "kept";
        notify({
          title: `${DISPLAY_NAME} · Undo`,
          body: `The session could not be closed: ${sanitizeForNetwork(/** @type {any} */ (err)?.message ?? err)}`,
          level: "warning",
          timeout: 6500,
        });
      }
      try {
        await bringBack(closed === "kept" ? { ...restore, sessionKept: true } : restore, sleep);
      } finally {
        this.closeSelfOverlay();
      }
    });
  }

  /**
   * Closes what the launch opened and nothing else, from what is open at this moment.
   * @returns {"closed" | "kept" | "none"}
   */
  closeLaunchedTab() {
    const { previousSpaceId, previousTabId, wasBackground } = this.undoData;
    const now = focused();
    const openSpaces = spaces();
    const plan = planUndoClose({
      afterSpaces: openSpaces,
      createdTabId: this.launchedTab.tabId,
      createdSpaceId: this.launchedTab.spaceId,
      wasNewSpace: this.launchedTab.wasNewSpace,
      focusedSpaceId: now?.space ?? null,
      focusedTabId: now?.tab ?? null,
      previousSpaceId,
      previousTabId,
      wasBackground,
    });
    if (plan.closeKind === "none") {
      const tab = openSpaces
        .flatMap(/** @param {any} s */ (s) => s.tabs ?? [])
        .find(/** @param {any} t */ (t) => t.id === this.launchedTab.tabId);
      if (typeof tab?.panes === "number" && tab.panes > 1) {
        notify({
          title: `${DISPLAY_NAME} · Undo`,
          body: "Session kept open because you split another pane into it. Your draft is back.",
          level: "info",
          timeout: 5500,
        });
        return "kept";
      }
      return "none";
    }
    run(plan.closeKind === "space" ? "space.close" : "tab.close", { id: plan.closeId, confirmed: true });
    if (!plan.restoreFocus) return "closed";
    try {
      run("space.select", { id: plan.restoreSpaceId });
      if (plan.restoreTabId) run("tab.select", { id: plan.restoreTabId });
    } catch {}
    return "closed";
  }

  renderUndo() {
    const t = theme();
    // On its way out, while what the launch taught is written: there is nothing left to press.
    if (!this.undoData || this.leaving) return div().id("zs-undo-gone").size_full();
    const { launchedWhere, summary } = this.undoData;
    const note = this.undoKind === "save";
    const done = note ? `Saved to ${NOTES_FILENAME}` : `Opened in ${launchedWhere} · ${summary}`;
    const text = this.undoClaimed ? (note ? "Taking the note out…" : "Closing the session…") : done;
    return h_flex()
      .id("zs-undo-pill")
      .size_full()
      .px(12)
      .gap(8)
      .items_center()
      .rounded(10)
      .border_1()
      .border_color(t.border)
      .bg(t.popover)
      .shadow_lg()
      .on_hover(
        /** @type {(hovered: boolean) => void} */ (
          (hovered) => {
            this.hovered = hovered;
          }
        ),
      )
      .child(svg(modIcon("check")).size(13).flex_none().text_color(t.done))
      .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().text_color(t.foreground).child(text))
      .children(
        (note || this.launchedTab) && !this.undoClaimed
          ? [
              smallButton(t, "zs-undo-btn", "Undo", (cx) =>
                note ? this.pressSaveUndo(cx) : this.pressUndo(cx),
              ).tooltip(note ? `Take the note out of ${NOTES_FILENAME} and bring your text back` : UNDO_TOOLTIP),
            ]
          : [],
      )
      .child(
        h_flex()
          .id("zs-undo-close")
          .size(22)
          .tab_index(0)
          .flex_none()
          .items_center()
          .justify_center()
          .rounded(5)
          .text_color(t.dim)
          .cursor_pointer()
          .hover(/** @param {any} s */ (s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(note ? "Keep the note" : "Keep the session")
          .on_mouse_down("left", stop)
          .on_click(
            /** @type {(event: any, cx: any) => void} */ (
              (_e, cx) => cx.spawn(async (/** @type {any} */ cx) => this.leaveUndoPill(cx))
            ),
          )
          .child(svg(modIcon("close")).size(12)),
      );
  }

  // ---- Taking an undone draft back ----

  /**
   * Waits for Undo pills to hand a draft over, for as long as the dialog is open. They cannot
   * redraw this window themselves: only its own context can.
   * @param {any} cx Herdr's context
   */
  listenForUndo(cx) {
    /** @type {UndoRestore[]} */
    const handed = [];
    let wake = () => {};
    /** @param {UndoRestore} restore */
    this.handBack = (restore) => {
      handed.push(restore);
      wake();
    };
    cx.spawn(async (/** @type {any} */ cx) => {
      while (!this.closed) {
        if (handed.length === 0) {
          await new Promise((/** @type {(over: void) => void} */ resolve) => {
            wake = resolve;
          });
        }
        for (const restore of handed.splice(0)) this.takeBack(restore, cx);
      }
    });
  }

  /**
   * An undone draft goes into an empty box. Beside another draft it is offered, and one offered
   * before it waits its turn.
   * @param {UndoRestore} restore
   * @param {any} cx Herdr's context
   */
  takeBack(restore, cx) {
    if (this.closed) {
      pushUndoRestore(restore);
      return;
    }
    if (this.boxIsBlank() && !this.submitting) this.putBack(restore, cx);
    else {
      if (this.undoOffer) pushUndoRestore(this.undoOffer);
      this.undoOffer = restore;
    }
    cx.notify();
  }

  /**
   * Puts an undone launch back as it was: its text, files, target and settings.
   * @param {UndoRestore} restore
   * @param {any} cx Herdr's context
   */
  putBack(restore, cx) {
    const { machine } = this.target;
    this.text = restore.draft;
    this.attachments = [...restore.attachments];
    this.dirty = true;
    this.error = null;
    this.editor.set_value(this.text);
    this.takePicks(restore);
    this.syncDraft(cx);
    if (this.target.machine !== machine) this.refreshInstalledAgents(cx);
    this.followDraft();
    this.askAboutPlaces(cx);
    this.updateRoutePreview(cx);
    if (this.viewMode === "compose" && !this.noAgentsInstalled) this.editor.focus();
    cx.notify();
  }

  /**
   * The target counts as picked by hand from now on, so the same words do not move it again: also
   * when its space is gone by now and the one the dialog is in takes its place.
   * @param {any} target
   */
  takeTarget(target) {
    const gone = target.spaceId && !spaces().some(/** @param {any} s */ (s) => s.id === target.spaceId);
    this.setTarget({ ...(gone ? this.target : target) }, "hand");
  }

  /** @param {UndoRestore} restore */
  takePicks({ target, picks, autoTarget }) {
    if (!autoTarget) this.takeTarget(target);
    this.harness = picks.harness;
    this.model = picks.model;
    this.effort = picks.effort;
    this.launchMode = picks.launchMode;
    this.focusOnLaunch = picks.focusOnLaunch;
    this.quotaSwitchHarness = null;
    this.quotaStayHarness = picks.quotaStayHarness ?? null;
  }

  /**
   * "Restore previous draft". The draft it takes the place of is offered in turn, so neither is lost.
   * @param {any} cx Herdr's context
   */
  swapUndoOffer(cx) {
    const restore = this.undoOffer;
    if (!restore || this.submitting) return;
    this.undoOffer = this.boxIsBlank() ? shiftUndoRestore() : this.currentRestore();
    this.putBack(restore, cx);
  }

  /**
   * "Dismiss": this one is not wanted, and an older one that waits is offered next.
   * @param {any} cx Herdr's context
   */
  dismissUndoOffer(cx) {
    this.undoOffer = shiftUndoRestore();
    cx.notify();
  }

  /** The dialog as it is now, for an Undo. */
  currentRestore() {
    return {
      draft: this.text,
      attachments: [...this.attachments],
      target: this.targetOrigin === "auto" ? this.startTarget : this.target,
      picks: {
        harness: this.harness,
        model: this.model,
        effort: this.effort,
        launchMode: this.launchMode,
        focusOnLaunch: this.focusOnLaunch,
        ...(this.quotaStayHarness ? { quotaStayHarness: this.quotaStayHarness } : {}),
      },
    };
  }

  // ---- Installed Agent Auto-Discovery + Live Auth & Model Probes ----

  refreshInstalledAgents(cx, { forceProbes = false } = {}) {
    if (this.isCheck) return;
    const machine = this.target.machine ?? null;
    const cacheKey = machine ?? "";
    const cachedDisc = readCachedDiscovery(machine);
    this.authMap = cachedDisc.authMap;
    this.discoveredModels = cachedDisc.discoveredModels;

    cx.spawn(async (cx) => {
      try {
        const list = await knownAgents({ on: machine });
        if (this.closed) return;
        const prev = shared(AGENTS_CACHE_KEY);
        setShared(AGENTS_CACHE_KEY, {
          ...(prev && typeof prev === "object" ? prev : {}),
          [cacheKey]: list,
        });
        const realInstalled = resolveAvailableHarnesses(list, { allowEmpty: true });
        this.noAgentsInstalled = realInstalled.length === 0;
        this.availableHarnesses = realInstalled.length > 0 ? realInstalled : resolveAvailableHarnesses(null);
        this.agentsLoaded = true;

        // If a manually selected harness isn't installed on the newly chosen machine, reset to Auto.
        if (this.harness !== "auto" && !this.availableHarnesses.some((h) => h.id === this.harness)) {
          this.harness = "auto";
          this.model = "auto";
          this.effort = reconcileEffortSelection(
            "auto",
            "auto",
            this.effort,
            this.config.extraModels,
            this.discoveredModels,
          );
        }
        this.recomputePlan();
        cx.notify();

        if (realInstalled.length > 0) {
          this.runAuthAndModelProbes(cx, { force: forceProbes });
        }
      } catch {
        // Keep current fallback harnesses calmly.
      }
    });
  }

  runAuthAndModelProbes(cx, { force = false } = {}) {
    if (this.isCheck || this.noAgentsInstalled) return;
    const machine = this.target.machine ?? null;
    const harnessesSnap = [...this.availableHarnesses];
    this.discoveryChecking = true;
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const res = await probeAgentsAndModels(harnessesSnap, { machine, force });
        if (this.closed || (this.target.machine ?? null) !== machine) return;
        this.authMap = res.authMap || {};
        this.discoveredModels = Array.isArray(res.discoveredModels) ? res.discoveredModels : [];
        this.discoveryChecking = false;
        if (!machine && this.config.quotaEnabled) {
          this.quotaStates = readEvaluatedQuotas(
            harnessesSnap.map((h) => h.id),
            {
              machine,
              reservePct: this.config.quotaReservePct,
              modelByHarness: this.modelByHarnessNow(),
            },
          );
          this.runQuotaProbes(cx, { force });
        } else {
          this.quotaStates = new Map();
          this.quotaChecking = false;
        }
        this.recomputePlan();
        cx.notify();
      } catch {
        if (this.closed) return;
        this.discoveryChecking = false;
        cx.notify();
      }
    });
  }

  /**
   * Active model per installed harness for scoped quota windows (P1-6).
   * Uses `Object.create(null)` so external agent ids never hit `Object.prototype`.
   * Under Auto (no hand-picked model), passes `plannedModel` only when explicitly supplied
   * for a scoped re-evaluation; otherwise `null` so no stale previous plan hides a scoped cap.
   * @param {{ harness?: string, id?: string } | null} [plannedModel]
   * @returns {Record<string, string | null>}
   */
  modelByHarnessNow(plannedModel = null) {
    /** @type {Record<string, string | null>} */
    const map = Object.create(null);
    const selected = modelById(this.model, this.config.extraModels, this.discoveredModels);
    for (const h of this.availableHarnesses) {
      if (selected && selected.harness === h.id) {
        map[h.id] = selected.id;
      } else if (plannedModel && plannedModel.harness === h.id && plannedModel.id) {
        map[h.id] = plannedModel.id;
      } else {
        map[h.id] = null;
      }
    }
    return map;
  }

  /**
   * @param {any} cx
   * @param {{ force?: boolean }} [opts]
   */
  runQuotaProbes(cx, { force = false } = {}) {
    const machine = this.target.machine ?? null;
    if (this.isCheck || this.noAgentsInstalled || machine || !this.config.quotaEnabled) {
      this.quotaStates = new Map();
      this.quotaChecking = false;
      return;
    }
    const harnessesSnap = [...this.availableHarnesses];
    const authSnap = { ...this.authMap };
    const modelByHarness = this.modelByHarnessNow();
    this.quotaChecking = true;
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const res = await probeAgentQuotas(harnessesSnap, authSnap, {
          machine,
          force,
          enabled: this.config.quotaEnabled,
          reservePct: this.config.quotaReservePct,
          modelByHarness,
          sleep: /** @param {number} ms */ (ms) => cx.sleep(ms),
        });
        if (this.closed || (this.target.machine ?? null) !== machine) return;
        this.quotaStates = res.states ?? new Map();
        this.quotaChecking = false;
        this.recomputePlan();
        cx.notify();
      } catch {
        if (this.closed) return;
        this.quotaChecking = false;
        cx.notify();
      }
    });
  }

  refreshQuotaEvaluations() {
    if (this.target.machine || !this.config.quotaEnabled) {
      this.quotaStates = new Map();
      return;
    }
    this.quotaStates = readEvaluatedQuotas(
      this.availableHarnesses.map((h) => h.id),
      {
        machine: this.target.machine,
        reservePct: this.config.quotaReservePct,
        modelByHarness: this.modelByHarnessNow(),
      },
    );
  }

  activeDecisionChain() {
    /** @type {import("./decision-core.js").DecisionProviderStatus} */
    const status = {
      ...this.providerStatus,
      typesafe: this.jevKeyStatus?.checked ? this.jevKeyStatus : this.providerStatus?.typesafe,
    };
    return resolveDecisionChain(this.config, status);
  }

  hasActiveDecisionProvider() {
    return this.activeDecisionChain().length > 0;
  }

  /** @returns {import("./jev-core.js").QuotaRoutingOptions | null} */
  quotaInput() {
    if (this.target.machine) return null;
    const hasStates = this.config.quotaEnabled && this.quotaStates && this.quotaStates.size > 0;
    if (!hasStates && !this.quotaSwitchHarness && !this.quotaStayHarness) return null;
    return {
      states: hasStates ? this.quotaStates : new Map(),
      autoSwitch: quotaAutoSwitchEffective(this.config),
      paceEffort: this.config.quotaPaceEffort !== false,
      switchHarness: this.quotaSwitchHarness,
      stayHarness: this.quotaStayHarness,
    };
  }

  /**
   * Who would rewrite the draft. Only a hand pick counts here, as it does in the launch step: the
   * agent Auto chose for the task never decides who rewrites.
   */
  translatorSpecNow() {
    const model = modelById(this.model, this.config.extraModels, this.discoveredModels);
    return resolveTranslatorSpec({
      availableHarnesses: this.availableHarnesses,
      authMap: this.authMap,
      authBypass: this.config.authBypass,
      slots: this.config.slots,
      extraModels: this.config.extraModels,
      discoveredModels: this.discoveredModels,
      translatorEffort: this.config.translatorEffort,
      pickedHarness: model?.harness ?? this.harness,
    });
  }

  /**
   * Why no rewrite will run although the draft could use one: nobody is named for it, and the agent
   * that would do it is at its reserve or limit. The launch step is told the same at Enter.
   * @returns {ReturnType<typeof checkTranslatorQuotaLimit>}
   */
  translatorLimitedNow(translatorSpec = this.translatorSpecNow()) {
    const quotaStates = this.quotaInput()?.states ?? null;
    return checkTranslatorQuotaLimit({ translatorSpec, slots: this.config.slots, quotaStates });
  }

  /** What a route is the answer to: the text and the person's own choices, without any usage reading. */
  routeQuestion() {
    const { harness, model, effort, quotaSwitchHarness, quotaStayHarness } = this;
    return JSON.stringify([this.text.trim(), harness, model, effort, quotaSwitchHarness, quotaStayHarness]);
  }

  /**
   * The route Enter goes by: the one on screen, when a usage reading that came in since has moved
   * the same draft to another agent. Nobody has seen that one yet.
   * @returns {ReturnType<typeof routeLocally> | null}
   */
  planAtEnter() {
    const { shownPlan: shown, routePlan: now } = this;
    if (!shown || !now || shown.harness === now.harness || this.shownPlanFor !== this.routeQuestion()) return now;
    return now.quotaSwitchedFrom || shown.quotaSwitchedFrom ? shown : now;
  }

  // ---- Learning ----

  /**
   * Reads what was learned, and looks up where the open spaces really are. Does nothing, and
   * starts no program, while both switches are off or the settings hold no yes that could count.
   * @param {any} cx Herdr's context
   */
  async loadLearning(cx) {
    if (this.isCheck || !yesMayCount(this.config) || (!this.config.learnPlaces && !this.config.learnHabits)) return;
    await this.readLearning(cx);
  }

  /**
   * The real paths of the folders the dialog compares places with, in one call; the same question
   * asked twice at once is one call. A folder on a drive that does not answer costs the open
   * spaces their place on the list, not the rest of learning: the home folder is then asked for
   * by itself.
   * @param {any} cx Herdr's context
   * @param {string[]} folders
   * @returns {Promise<import("./learn-shell.js").ResolvedPaths | null>}
   */
  lookUpFolders(cx, folders) {
    const key = JSON.stringify(folders);
    if (this.realPathsInFlight?.key === key) return this.realPathsInFlight.answer;
    /** @param {number} ms */
    const sleep = (ms) => cx.sleep(ms);
    const ask = async () => {
      const real = await resolveRealPaths(folders, sleep);
      if (real || folders.length === 0 || this.closed) return real;
      return resolveRealPaths([], sleep);
    };
    /** @type {NonNullable<typeof this.realPathsInFlight>} */
    const asked = { key, answer: ask() };
    this.realPathsInFlight = asked;
    return asked.answer.finally(() => {
      if (this.realPathsInFlight === asked) this.realPathsInFlight = null;
    });
  }

  /**
   * Finds out whose account this is and, when what was learned is its own, takes it over.
   * @param {any} cx Herdr's context
   */
  async readLearning(cx) {
    if (win()?.platform === "windows") return this.applyLearning();
    const folders = this.config.learnPlaces ? localFolders(this.startTarget) : [];
    const real = await this.lookUpFolders(cx, folders);
    if (this.closed) return;
    this.realHome = real?.home ?? null;
    this.realPathsInfo = real ? { home: real.home, tempDirs: real.tempDirs, downloads: real.downloads } : null;
    this.resolvedSpacePaths = new Map(
      folders.flatMap((folder, at) => (real?.paths[at] ? [[folder, real.paths[at]]] : [])),
    );
    const read = await loadLearned(
      /** @param {string} path */ (path) => plainFileState(path, /** @param {number} ms */ (ms) => cx.sleep(ms)),
    );
    if (this.closed) return;
    const whose = checkLearnedHome(read.store, this.config.learnStamp, this.realHome);
    this.learnedHomeError = whose.ok === false ? whose.reason : null;
    this.learned = whose.ok ? read : { ...read, store: emptyLearned() };
    this.learnedSeen = true;
    this.learnedLoaded = true;
    this.applyLearning();
    this.recomputePlan();
    this.askAboutPlaces(cx);
    cx.notify();
  }

  /**
   * The places Auto may use now: the learned ones and, in memory only, the folders of the spaces
   * that are open. None at all while the learned file cannot be used: the folders the person said
   * never to use are then not known either.
   * @returns {LearnedPlace[]}
   */
  placesNow() {
    if (!this.learning.places || !this.learnedLoaded || !this.learned.ok) return [];
    const { store } = this.learned;
    const open = spaces()
      .filter(/** @param {any} s */ (s) => !s.machine && s.folder)
      .map(/** @param {any} s */ (s) => ({ id: s.id, realPath: this.resolvedSpacePaths.get(s.folder) ?? null }));
    return mergeLiveOpenSpaces(usablePlaces(store, dayStamp(Date.now()) ?? ""), open, {
      blocked: store.blocked,
      realPaths: this.realPathsInfo,
    });
  }

  /** Works out what counts now from the settings and the store, then follows the draft again. */
  applyLearning() {
    const counts = learningState(this.config, this.realHome, win()?.platform, {
      damaged: this.learningBlockedByDamage,
    });
    this.learning = this.learnedHomeError ? { ...LEARNING_OFF, why: this.learnedHomeError } : counts;
    this.kindCache = null;
    /** @param {LearnedPlace[]} list */
    const names = (list) => JSON.stringify(list.map(({ path, name, nicknames }) => [path, name, nicknames]));
    const places = this.placesNow();
    // Jev's answers are about one list of places, so they go when the list is another one.
    if (names(places) !== names(this.activePlacesList)) {
      this.placeJevCache.clear();
      this.placeAnswer = null;
    }
    this.activePlacesList = places;
    this.placeIndex = this.learning.places ? indexPlaces(places) : null;
    this.followDraft();
  }

  // ---- Which folder the draft asks to work in ----

  /**
   * @param {string} folder
   * @returns {string | null} its real path; the folder as it is called when that was not looked up
   */
  realFolder(folder) {
    return this.resolvedSpacePaths.get(folder) ?? folder ?? null;
  }

  /** The folders the dialog stands in as it opened: naming one of them is no move. */
  startPaths() {
    const { folder, spaceId } = this.startTarget;
    const space = spaces().find(/** @param {any} s */ (s) => s.id === spaceId);
    return [folder, space?.folder].map((path) => this.realFolder(path)).filter(Boolean);
  }

  /**
   * The places the draft names, for a judge to say which of them it asks to work in.
   * @param {string} text
   * @param {string[]} already
   * @returns {import("./place-core.js").PlaceCandidates}
   */
  findCandidates(text, already) {
    const current = already.find((path) => this.activePlacesList.some((place) => place.path === path)) ?? null;
    const pairedMachine = Boolean(this.startTarget.machine);
    const found = extractPlaceCandidates(text, this.placeIndex, { pairedMachine, current });
    const candidates = found.candidates.map((named) => ({ ...named, isCurrent: already.includes(named.place.path) }));
    return { ...found, candidates, nonCurrent: candidates.filter((named) => !named.isCurrent) };
  }

  /**
   * Moves the target to the place the draft asks for, or back to where the dialog opened. A place
   * the draft leads with moves it at once. Jev's answer, when there is one, may move it for any
   * other wording; it takes a leading place back only when it is sure the place is not meant.
   * @param {string} [text]
   */
  followDraft(text = this.text) {
    if (this.submitting) return;
    this.placeCandidates = NO_CANDIDATES;
    if (this.targetOrigin === "hand") return;
    const start = this.startTarget;
    if (!this.learning.places) {
      if (this.targetOrigin === "auto") this.setTarget(start, "start");
      return;
    }
    const already = this.startPaths();
    const leads = decidePlace(text, this.placeIndex, { pairedMachine: Boolean(start.machine) });
    this.placeCandidates = this.findCandidates(text, already);
    let place = leads.action === "move" ? /** @type {LearnedPlace} */ (leads.place) : null;
    const said = this.heldAnswer()?.verdict;
    if (said?.action === "move") place = said.place;
    else if (said?.veto === true) place = null;
    const moved = this.placeTarget(place, already);
    this.setTarget(moved ?? start, moved ? "auto" : "start");
  }

  /**
   * @param {LearnedPlace | null} place
   * @param {string[]} already
   */
  placeTarget(place, already) {
    return targetForPlace(place, {
      already,
      spaces: spaces().map(/** @param {any} s */ (s) => ({ ...s, realFolder: this.realFolder(s.folder) })),
      places: this.activePlacesList,
      home: this.realHome,
    });
  }

  /** The words of the draft that name a place, as one text. */
  candidateWords() {
    return this.placeCandidates.candidates.map((named) => named.surface).join("|");
  }

  /**
   * Jev's last answer, while the draft names the same places in the same words. It stays in force
   * while a new check runs, so the target does not jump back and forth as the person types on.
   */
  heldAnswer() {
    const answer = this.placeAnswer;
    if (!answer || !cloudRoutingOn(this.config, this.jevKeyStatus)) return null;
    return answer.words === this.candidateWords() ? answer : null;
  }

  /**
   * Jev answered for exactly this text.
   * @param {string} [text]
   */
  placeIsSettled(text = this.text) {
    return this.heldAnswer()?.text === text.trim();
  }

  /** The places a judge is still wanted for. */
  openCandidates() {
    if (!this.learning.places || this.targetOrigin !== "start" || this.placeIsSettled()) return [];
    return this.placeCandidates.nonCurrent;
  }

  /**
   * Whether the rewrite step can say which place is meant: it runs in this mode, and an agent is
   * there to do it that is not at its limit.
   * @param {string} mode
   */
  rewriteCanJudge(mode) {
    if (mode === "raw") return false;
    const spec = this.translatorSpecNow();
    return spec.candidates.length > 0 && !this.translatorLimitedNow(spec);
  }

  /**
   * Has Jev say which place the draft means, once the person pauses. A request of its own beside
   * the routing one, and only when the draft names a place other than the one it is in.
   * @param {any} cx Herdr's context
   */
  askAboutPlaces(cx) {
    if (this.submitting) return;
    this.placeJevTimer?.cancel();
    this.placeJevTimer = null;
    // Whatever is on its way was asked about an older draft.
    this.placeJevSeq += 1;
    this.placeJevPending = false;
    if (this.isCheck || !cloudRoutingOn(this.config, this.jevKeyStatus)) return;
    if (this.placeCandidates.nonCurrent.length === 0 || this.placeIsSettled()) return;
    if (this.saving) {
      this.askAfterSave = true;
      return;
    }
    const seq = this.placeJevSeq;
    this.placeJevPending = true;
    this.placeJevTimer = cx.timer.after(
      JEV_DEBOUNCE_MS,
      /** @param {any} cx */ (cx) => {
        this.placeJevTimer = null;
        this.runPlaceCheck(seq, cx);
      },
    );
  }

  /**
   * @param {number} seq
   * @param {any} cx Herdr's context
   */
  runPlaceCheck(seq, cx) {
    if (seq !== this.placeJevSeq || this.closed) return;
    const text = this.text.trim();
    const words = this.candidateWords();
    const { candidates } = this.placeCandidates;
    const question = buildJevPlacePayload(text, candidates);
    /** @param {any} verdict null when Jev gave none */
    const settle = (verdict) => {
      this.placeJevPending = false;
      this.placeAnswer = verdict?.ok ? { text, words, verdict } : null;
      this.followDraft();
      this.placeJevSettled?.();
      cx.notify();
    };
    const known = question ? this.placeJevCache.get(question.cacheKey) : null;
    if (!question || known) {
      settle(known);
      return;
    }
    const list = this.activePlacesList;
    cx.spawn(async (/** @type {any} */ cx) => {
      /** @type {any} */
      let verdict = null;
      try {
        verdict = await queryJevPlaceDestination(text, candidates, {
          sleep: /** @param {number} ms */ (ms) => cx.sleep(ms),
        });
      } catch {
        // No answer: the rules, the rewrite step or the person decides.
      }
      if (this.closed) return;
      if (verdict?.ok && list === this.activePlacesList) this.rememberVerdict(question.cacheKey, verdict);
      if (seq === this.placeJevSeq) settle(verdict);
    });
  }

  /**
   * @param {string} key
   * @param {any} verdict
   */
  rememberVerdict(key, verdict) {
    this.placeJevCache.delete(key);
    this.placeJevCache.set(key, verdict);
    if (this.placeJevCache.size > PLACE_ANSWERS_KEPT) {
      this.placeJevCache.delete(this.placeJevCache.keys().next().value);
    }
  }

  /**
   * The chip in the footer: the person says themselves that the named place is meant.
   * @param {LearnedPlace} place
   * @param {any} cx Herdr's context
   */
  takePlace(place, cx) {
    const target = this.placeTarget(place, this.startPaths());
    if (target) this.selectTarget(target, cx);
  }

  /**
   * @param {any} target
   * @param {"start" | "auto" | "hand"} origin who chose it
   */
  setTarget(target, origin) {
    this.target = target;
    this.targetOrigin = origin;
  }

  /** The kind of job the draft reads as, from the local reading alone. */
  currentKind() {
    const text = this.text.trim();
    const context = { hasImages: this.hasImages(), attachmentCount: this.attachments.length };
    const had = this.kindCache;
    if (had?.text === text && had.hasImages === context.hasImages && had.attachmentCount === context.attachmentCount) {
      return had.kind;
    }
    const kind = jobKind(extractLocalSignals(text, context)).id;
    this.kindCache = { text, ...context, kind };
    return kind;
  }

  /** What routing is told of what was learned; null with Habits off. */
  learnedNow() {
    if (!this.learning.habits) return null;
    return learnedForRouting(this.learning, this.learned.store, this.currentKind(), dayStamp(Date.now()) ?? "");
  }

  /** What the job carries of learning, frozen at Enter. Nothing at all with both switches off. */
  learningFields() {
    const { places, habits } = this.learning;
    if (!places && !habits) return {};
    return {
      startedAt: Date.now(),
      ...(habits
        ? {
            kind: this.currentKind(),
            learned: freezeLearned(this.routePlan, this.learnedNow()),
            pickSources: this.routePlan?.pickSources,
            habitPicks: this.routePlan?.habitPicks,
            habitNote: this.routePlan?.habitNote,
          }
        : {}),
    };
  }

  /**
   * Where the job goes, and what is still to be found out about that after Enter.
   * @param {{ rawPrompt: string, launchMode: string, imagesForRewrite?: boolean }} job
   */
  targetFields({ rawPrompt, launchMode, imagesForRewrite = false }) {
    const { spaceId, spaceName, machine, folder, createNewSpace, auto } = this.target;
    const { places } = this.learning;
    // Only when nobody has said yet which place is meant: Jev's answer is not judged again.
    const judged =
      places &&
      this.targetOrigin === "start" &&
      this.placeCandidates.nonCurrent.length > 0 &&
      !this.placeIsSettled(rawPrompt) &&
      // A rewrite that sees pictures is not asked about the folder: a picture must not choose it.
      !imagesForRewrite &&
      this.rewriteCanJudge(launchMode);
    return {
      spaceId,
      spaceName,
      machine,
      folder,
      createNewSpace,
      existingTabNames: createNewSpace ? [] : tabNamesIn(spaceId),
      ...(places ? { targetOrigin: this.targetOrigin } : {}),
      ...(places && auto && this.targetOrigin === "auto" ? { placeRealPath: auto.path } : {}),
      ...(auto?.newSpace ? { newSpaceName: auto.label } : {}),
      ...(judged
        ? {
            placeCandidates: this.placeCandidates.candidates,
            // For the place the rewrite step may choose. It stays in memory, as the places do.
            placeKnown: {
              already: this.startPaths(),
              folders: [...this.resolvedSpacePaths],
              home: this.realHome,
            },
          }
        : {}),
    };
  }

  // ---- Learning: the line above the text box and the card ----

  signedOutEverywhere() {
    return filterRoutableHarnesses(this.availableHarnesses, this.authMap, { authBypass: this.config.authBypass })
      .allConfirmedSignedOut;
  }

  /** Whether the one line that says learning is on belongs on screen now. */
  noticeIsDue() {
    return (
      (this.learning.places || this.learning.habits) &&
      this.config.learnNoticeShown !== true &&
      this.viewMode === "compose" &&
      !this.dirty &&
      !this.submitting &&
      this.attachments.length === 0 &&
      !this.error &&
      !this.undoOffer &&
      !this.signedOutEverywhere() &&
      longTextNotice(this.text) === null
    );
  }

  /**
   * Whether the one line that says the auto-switch is now on belongs on screen: for someone whose
   * settings come from 1.4.0, before it may act (D104). Without usage checks it cannot act at all.
   */
  quotaNoticeIsDue() {
    return (
      this.config.quotaAutoSwitch === true &&
      this.config.quotaNoticeShown !== true &&
      this.config.quotaEnabled &&
      this.viewMode === "compose" &&
      !this.submitting &&
      !this.error &&
      !this.undoOffer &&
      !this.signedOutEverywhere()
    );
  }

  /**
   * Counts the line as read once it was drawn and left alone: from here on the auto-switch may act.
   * @returns {boolean} whether it counted just now
   */
  countQuotaNotice() {
    if (!this.quotaNoticeDrawn || this.config.quotaNoticeShown === true) return false;
    this.config = { ...this.config, quotaNoticeShown: true };
    this.quotaNoticePatch = { quotaNoticeShown: true };
    return true;
  }

  /**
   * The person launched with the line on screen. Typing does not count: people open the dialog and
   * type at once, and the line has to stay long enough to be read.
   * @param {any} cx Herdr's context
   */
  readQuotaNotice(cx) {
    if (this.isCheck || !this.countQuotaNotice()) return;
    const patch = this.quotaNoticePatch;
    cx.spawn(async () => {
      const { learningBlockedByDamage } = this;
      const saved = await saveConfig(this.config, { learnPatch: {}, configPatch: patch, learningBlockedByDamage });
      if (saved.ok && this.quotaNoticePatch === patch) this.quotaNoticePatch = null;
    });
  }

  // ---- Pictures in the rewrite (D112) ----

  /**
   * The agent this launch starts, as far as it is settled. On Auto, with a router still to be asked
   * at Enter, it is not: the one on screen may not be the one that starts.
   * @returns {LaunchedAgent | null}
   */
  launchedAgentNow() {
    const plan = this.routePlan;
    if (!plan) return null;
    const settled =
      !hasLaunchableText(this.text) || !this.hasActiveDecisionProvider() || Boolean(this.matchingCachedJev());
    if (settled) return { harness: plan.harness, model: plan.model };
    const model = modelById(this.model, this.config.extraModels, this.discoveredModels);
    return plan.harness === (model?.harness ?? this.harness) ? { harness: plan.harness, model } : null;
  }

  /**
   * The pictures that go to the rewrite of the draft as it is.
   * @param {import("./config-core.js").Config["rewriteImages"]} [mode]
   * @param {string} [launchMode]
   */
  picturesNow(mode = effectiveRewriteImages(this.config), launchMode = this.launchMode) {
    return picturesForRewrite(mode, {
      paths: this.attachments.map(/** @param {any} file */ (file) => file.path),
      launchMode,
      machine: this.target.machine ?? null,
      translatorSpec: () => this.translatorSpecNow(),
      launched: () => this.launchedAgentNow(),
    });
  }

  /**
   * Whether the one line that says pictures go to the rewrite belongs on screen: the first time one
   * would go. Once drawn it stays while a picture is attached, so it does not come and go as the
   * person types.
   */
  imagesNoticeIsDue() {
    return (
      this.settingsRead &&
      this.config.rewriteImages === "same" &&
      this.config.rewriteImagesNoticeShown !== true &&
      this.viewMode === "compose" &&
      !this.submitting &&
      !this.error &&
      !this.undoOffer &&
      !this.signedOutEverywhere() &&
      this.hasImages() &&
      (this.imagesNoticeDrawn || (this.picturesNow("same").length > 0 && !this.translatorLimitedNow()))
    );
  }

  /**
   * Counts the line as read once it was drawn and the person launched or closed the window: from
   * the next launch on, pictures may go.
   * @returns {boolean} whether it counted just now
   */
  countImagesNotice() {
    if (!this.imagesNoticeDrawn || this.config.rewriteImagesNoticeShown === true) return false;
    this.config = { ...this.config, rewriteImagesNoticeShown: true };
    this.imagesNoticePatch = { rewriteImagesNoticeShown: true };
    return true;
  }

  /** @param {any} cx Herdr's context */
  readImagesNotice(cx) {
    if (this.isCheck || !this.countImagesNotice()) return;
    const patch = this.imagesNoticePatch;
    cx.spawn(async () => {
      const { learningBlockedByDamage } = this;
      const saved = await saveConfig(this.config, { learnPatch: {}, configPatch: patch, learningBlockedByDamage });
      if (saved.ok && this.imagesNoticePatch === patch) this.imagesNoticePatch = null;
    });
  }

  /**
   * An answer about pictures, from Settings or beside the line. It is kept until it is saved:
   * closing the window cancels a write that was started before.
   * @param {import("./config-core.js").Config["rewriteImages"]} mode
   * @param {any} cx Herdr's context
   */
  setRewriteImages(mode, cx) {
    const patch = rewriteImagesPatch(mode);
    this.imagesNoticePatch = patch;
    this.updateConfigPatch(patch, cx);
  }

  /** @param {any} cx Herdr's context */
  openLearningCard(cx) {
    this.openDrawer("settings", cx);
    // The card is the last but one in Settings; the note about sign-in checks comes and goes.
    this.settingsScroll.scroll_to_item(this.config.authBypass ? 4 : 3);
  }

  /**
   * Opening Settings reads the file again while a switch is on or one was turned off with
   * something kept, so that the card shows it. After Forget everything no program is started and
   * no file is read.
   * @param {any} cx Herdr's context
   */
  refreshCard(cx) {
    this.card = freshCard();
    if (this.isCheck || !yesMayCount(this.config)) return;
    cx.spawn(async (/** @type {any} */ cx) => this.readLearning(cx));
  }

  /**
   * Shows how a press in the card ended.
   * @param {string | null} message
   * @param {any} cx Herdr's context
   * @param {boolean} [failed]
   */
  tellCard(message, cx, failed = message !== null) {
    this.card.message = message;
    this.card.failed = failed;
    cx.notify();
  }

  /**
   * Carries out one press in the card at a time; another one meanwhile is dropped.
   * @param {any} cx Herdr's context
   * @param {(cx: any) => Promise<void>} work
   */
  inCard(cx, work) {
    if (this.card.busy || this.isCheck) return;
    const card = this.card;
    card.busy = true;
    card.message = null;
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        await work(cx);
      } finally {
        card.busy = false;
        if (!this.closed) cx.notify();
      }
    });
  }

  /**
   * Changes the learning settings: here at once, then in the file. A yes that could not be saved
   * is taken back here too, because nothing is learned without it.
   * @param {Partial<import("./config-core.js").LearnSettings>} patch
   * @param {any} cx Herdr's context
   * @returns {Promise<boolean>}
   */
  async saveLearnSettings(patch, cx) {
    /** @type {import("./config-core.js").Config} */
    const before = this.config;
    this.config = { ...before, ...patch };
    this.applyLearning();
    this.recomputePlan();
    cx.notify();
    if (this.isCheck) return false;
    const { learningBlockedByDamage } = this;
    const saved = await saveConfig(this.config, { learnPatch: patch, configPatch: patch, learningBlockedByDamage });
    if (this.closed) return saved.ok;
    if (saved.ok) this.adoptLearnSettings(saved.config);
    else if (patch.learnPlaces || patch.learnHabits) this.adoptLearnSettings(before);
    if (!saved.ok) this.tellCard(`Could not save settings: ${saved.error}`, cx);
    return saved.ok;
  }

  /** @param {any} from settings as they are in the file: another window may have changed them */
  adoptLearnSettings(from) {
    const theirs = Object.entries(from).filter(([key]) => LEARN_KEYS.includes(key));
    this.config = { ...this.config, ...Object.fromEntries(theirs) };
    this.applyLearning();
    this.recomputePlan();
  }

  /**
   * One change to what was learned, made in the card.
   * @param {(store: LearnedStore) => LearnedStore} change
   * @param {any} cx Herdr's context
   * @returns {Promise<boolean>}
   */
  async changeInCard(change, cx) {
    const plainFile = /** @param {string} path */ (path) =>
      plainFileState(path, /** @param {number} ms */ (ms) => cx.sleep(ms));
    const today = dayStamp(Date.now()) ?? "";
    const outcome = await changeLearned(change, { plainFile, today, realHome: this.realHome });
    if (this.closed) return outcome.ok;
    if (outcome.store) this.learned = { ok: true, reason: "read", store: outcome.store, dropped: 0 };
    if (!outcome.ok) this.tellCard(CARD_REFUSALS.get(outcome.reason) ?? learnSaveFailure(outcome), cx);
    this.applyLearning();
    this.recomputePlan();
    return outcome.ok;
  }

  /**
   * Whether the person has this switch on, also while nothing learned can be used.
   * @param {"places" | "habits"} which
   */
  switchedOn(which) {
    return which === "places" ? this.config.learnPlaces : this.config.learnHabits;
  }

  /**
   * One switch, at once and with no question. Off is a pause: what was learned stays in the file
   * and is there again when it is turned on. Only Forget everything removes it.
   * @param {"places" | "habits"} which
   * @param {any} cx Herdr's context
   */
  toggleLearning(which, cx) {
    this.inCard(cx, async (cx) => {
      this.card.ask = null;
      if (this.switchedOn(which)) {
        const now = Date.now();
        markForgotten(now);
        // The stamp says that the file may be looked at, so that Settings goes on showing what was kept.
        const learnStamp = this.config.learnStamp ?? (this.learnedHomeError ? null : consentStamp(this.realHome));
        await this.saveLearnSettings({ ...learnOffPatch(which, now), learnStamp }, cx);
        return;
      }
      if (!this.realHome) await this.readLearning(cx);
      if (!this.realHome) return this.tellCard(LEARN_CARD.noHome, cx);
      const patch = learnOnPatch(this.config, which, this.realHome);
      // The file does not say it is this account's. The stamp would claim it, and a press on a
      // switch is no yes to that: only Forget everything lets go of such a file.
      if (this.learnedHomeError === "other-home") delete patch.learnStamp;
      if (await this.saveLearnSettings(patch, cx)) await this.readLearning(cx);
    });
  }

  /** @param {any} cx Herdr's context */
  forgetEverything(cx) {
    /** @type {(cx: any) => Promise<void>} */
    const work = async (cx) => {
      const now = Date.now();
      const { learnStamp } = this.config;
      markForgotten(now);
      const saved = await this.saveLearnSettings(forgetPatch(now), cx);
      const removed = await forgetLearned(
        /** @param {string} path */ (path) => removePlainFile(path, /** @param {number} ms */ (ms) => cx.sleep(ms)),
      );
      if (this.closed) return;
      this.card = { ...freshCard(), busy: true, message: this.card.message, failed: this.card.failed };
      if (removed.ok) {
        this.learned = { ok: true, reason: "absent", store: emptyLearned(), dropped: 0 };
        this.learnedHomeError = null;
      }
      this.applyLearning();
      this.recomputePlan();
      if (!removed.ok) {
        // The file is still there. The stamp says whose it is, so that Settings goes on showing it.
        if (learnStamp) await this.saveLearnSettings({ learnStamp }, cx);
        this.tellCard(forgetFailure(removed.reason), cx);
      } else if (saved) this.tellCard(forgottenText(this.config.learnStart), cx, false);
      this.card.busy = false;
    };
    this.inCard(cx, work);
  }

  /**
   * "Add folder…": any folder on this computer, wherever it lies. Picking it is the yes, so it also
   * comes off the list of folders never to use.
   * @param {any} cx Herdr's context
   */
  addFolder(cx) {
    this.inCard(cx, async (cx) => {
      /** @type {string | null} */
      let picked = null;
      try {
        picked = await pickFolder({ prompt: `Add a project folder for ${DISPLAY_NAME}` });
      } catch (err) {
        return this.tellCard(
          `Could not pick a folder: ${sanitizeForNetwork(/** @type {any} */ (err)?.message ?? err)}`,
          cx,
        );
      }
      if (this.closed || !picked) return;
      const real = await resolveRealPaths([picked], /** @param {number} ms */ (ms) => cx.sleep(ms));
      if (this.closed) return;
      const path = real?.paths[0] ?? null;
      if (!path) return this.tellCard("That folder could not be checked, so it was not added. Try again.", cx);
      const today = dayStamp(Date.now()) ?? "";
      /** @type {ReturnType<typeof addFolderPlace> | null} */
      let done = null;
      const saved = await this.changeInCard((store) => {
        done = addFolderPlace(store, path, today);
        return done.store;
      }, cx);
      if (this.closed || !saved || !done) return;
      const name = cleanLabel(path.slice(path.lastIndexOf("/") + 1)) || "the folder";
      if (done.why === "full") {
        this.tellCard(`It keeps at most ${LEARN_LIMITS.maxPlaces} places. Remove one to add another.`, cx);
      } else if (done.why) this.tellCard("That folder cannot be added.", cx);
      else {
        const allowed = done.unblocked ? " It is no longer on the list of folders never to use." : "";
        this.tellCard(`Added ${name}. Auto may open work there.${allowed}`, cx, false);
      }
    });
  }

  /**
   * Draws `rows` rows of the place list and marks those whose folder is gone.
   * @param {number} rows
   * @param {any} cx Herdr's context
   */
  unfoldPlaces(rows, cx) {
    this.card.places = rows;
    cx.notify();
    const shown = this.learned.store.places.slice(0, rows).map((place) => place.path);
    if (shown.length === 0 || this.isCheck) return;
    const card = this.card;
    cx.spawn(async (/** @type {any} */ cx) => {
      const real = await resolveRealPaths(shown, /** @param {number} ms */ (ms) => cx.sleep(ms));
      if (this.closed || !real) return;
      card.missing = new Set(shown.filter((path, at) => real.paths[at] !== path));
      cx.notify();
    });
  }

  /**
   * @param {string} path
   * @param {any} cx Herdr's context
   */
  openPlaceRow(path, cx) {
    this.card.openPlace = this.card.openPlace === path ? null : path;
    this.card.nicknameProblem = null;
    this.nicknameInput?.release?.();
    this.nicknameInput = InputState.new({ placeholder: "Nickname" });
    this.nicknameInput.on(
      "submit",
      /** @type {(event: any, cx: any) => void} */ ((_e, cx) => this.saveNickname(path, cx)),
    );
    cx.notify();
  }

  /**
   * @param {string} path
   * @param {any} cx Herdr's context
   */
  saveNickname(path, cx) {
    const typed = this.nicknameInput.value();
    this.inCard(cx, async (cx) => {
      /** @type {string | null} */
      let why = null;
      const saved = await this.changeInCard((store) => {
        const added = addNickname(store, path, typed);
        why = added.why;
        return added.store;
      }, cx);
      this.card.nicknameProblem = why ? nicknameHelp(why) : null;
      if (saved && !why) this.nicknameInput.set_value("");
    });
  }

  /**
   * One change to the store from a button in a row.
   * @param {(store: LearnedStore) => { store: LearnedStore }} rule
   * @param {any} cx Herdr's context
   */
  changeRow(rule, cx) {
    this.inCard(cx, async (cx) => {
      await this.changeInCard((store) => rule(store).store, cx);
    });
  }

  // ---- Draft Sync ----

  shareDraft() {
    setShared(DRAFT_SHARED_KEY, draftRecord({ text: this.text, attachments: this.attachments }, Date.now()));
  }

  syncDraft(cx) {
    this.shareDraft();
    this.draftTimer?.cancel();
    this.draftTimer = cx.timer.after(DRAFT_SAVE_MS, (cx) => {
      this.draftTimer = null;
      cx.spawn(async () => {
        await saveDraft({ text: this.text, attachments: this.attachments });
      });
    });
  }

  /** Empties the dialog and the saved draft. Resolves once the saved draft is gone. */
  clearDraft(cx) {
    this.text = "";
    this.attachments = [];
    this.editor.set_value("");
    this.routePlan = null;
    this.jevRaw = null;
    this.jevRawPrompt = "";
    this.jevFallbackReason = null;
    this.quotaSwitchHarness = null;
    this.quotaStayHarness = null;
    this.shownPlan = null;
    this.error = null;
    setShared(DRAFT_SHARED_KEY, null);
    return this.isCheck ? Promise.resolve() : settledWithin(saveDraft(null), DRAFT_CLEAR_WAIT_MS, (ms) => cx.sleep(ms));
  }

  // ---- Two-Tier Live Routing Preview ----

  hasImages() {
    return this.attachments.some((a) => a.isImage);
  }

  /** Text of any kind, or a picture that can be launched by itself. */
  hasSomethingToRoute() {
    return Boolean(this.text.trim()) || hasLaunchableDraft(this.text, this.attachments);
  }

  currentOverrides() {
    return {
      overrideHarness: this.harness,
      overrideModel: this.model,
      overrideEffort: this.effort,
    };
  }

  matchingCachedJev() {
    const trimmed = this.text.trim();
    if (this.hasActiveDecisionProvider() && this.jevRaw && this.jevRawPrompt === trimmed) {
      return this.jevRaw;
    }
    return null;
  }

  /**
   * @param {string | null} degradedReason
   * @param {import("./jev-core.js").Learned | null} learned
   */
  computeLocalPlan(degradedReason = null, learned = this.learnedNow()) {
    const quota = this.quotaInput();
    return routeLocally(this.text.trim(), {
      hasImages: this.hasImages(),
      attachmentCount: this.attachments.length,
      overrides: this.currentOverrides(),
      availableHarnesses: this.availableHarnesses,
      authMap: this.authMap,
      authBypass: this.config.authBypass,
      extraModels: this.config.extraModels,
      discoveredModels: this.discoveredModels,
      slots: this.config.slots,
      learned,
      ...(quota ? { quota } : {}),
      degradedFromJev: Boolean(degradedReason),
      degradedReason,
    });
  }

  /**
   * The route for the draft as it is, from Jev's answer when there is one.
   * @param {import("./jev-core.js").Learned | null} learned
   */
  routeWith(learned) {
    const cached = this.matchingCachedJev();
    if (!cached) return this.computeLocalPlan(this.jevFallbackReason, learned);
    const quota = this.quotaInput();
    return decideRouteFromJev(cached, {
      overrides: this.currentOverrides(),
      availableHarnesses: this.availableHarnesses,
      authMap: this.authMap,
      authBypass: this.config.authBypass,
      extraModels: this.config.extraModels,
      discoveredModels: this.discoveredModels,
      slots: this.config.slots,
      ...(learned ? { learned, typed: readTypedSettings(this.text.trim()) } : {}),
      ...(quota ? { quota } : {}),
    });
  }

  recomputePlan() {
    this.planWithoutHabit = null;
    if (!this.hasSomethingToRoute()) {
      this.routePlan = null;
      return;
    }
    const ids = this.availableHarnesses.map((h) => h.id);
    const hasScoped =
      !this.target.machine &&
      this.config.quotaEnabled &&
      (this.quotaStates?.get("claude")?.scopedWindows?.length ?? 0) > 0;
    if (hasScoped && this.model === "auto") {
      const base = readEvaluatedQuotas(ids, {
        machine: this.target.machine,
        reservePct: this.config.quotaReservePct,
        modelByHarness: this.modelByHarnessNow(null),
      });
      if ((base.get("claude")?.scopedWindows?.length ?? 0) > 0) {
        this.quotaStates = base;
      }
    }
    const learned = this.learnedNow();
    let plan = this.routeWith(learned);
    // P1-6: when Auto routes to a specific Claude model family and scoped weekly limits exist,
    // re-evaluate against that exact model family once so an Opus/Sonnet cap is never missed.
    if (hasScoped && this.model === "auto" && plan.harness === "claude" && plan.model?.id) {
      const scoped = readEvaluatedQuotas(ids, {
        machine: this.target.machine,
        reservePct: this.config.quotaReservePct,
        modelByHarness: this.modelByHarnessNow(plan.model),
      });
      const prevC = this.quotaStates.get("claude");
      const nextC = scoped.get("claude");
      if (
        nextC &&
        nextC.scopedWindows.length > 0 &&
        (nextC.status !== prevC?.status || nextC.usable !== prevC?.usable)
      ) {
        this.quotaStates = scoped;
        plan = this.routeWith(learned);
      }
    }
    this.routePlan = plan;
    // For the footer's tooltip: worked out here, once, and not each time the window is drawn.
    if (Object.keys(this.routePlan.habitPicks ?? {}).length > 0) {
      this.planWithoutHabit = this.routeWith({ mainAgent: learned?.mainAgent ?? null, habit: {} });
    }
  }

  updateRoutePreview(cx) {
    this.jevTimer?.cancel();
    this.jevTimer = null;
    const trimmed = this.text.trim();

    if (!this.hasSomethingToRoute()) {
      this.jevSeq += 1;
      this.jevLoading = false;
      this.jevRaw = null;
      this.jevRawPrompt = "";
      this.routePlan = null;
      return;
    }

    // The local router runs on every keystroke (its measured time in Herdr's engine: router-local.js).
    this.recomputePlan();

    // System One (Jev / Cloudflare Clef / Ollama Clef) then updates the preview once turned on.
    const chain = this.activeDecisionChain();
    // "fix this" beside a picture is a whole request, so a short one is asked about too. A draft of
    // pictures alone has nothing in it to ask about.
    const hasImages = this.hasImages();
    const askable = hasImages ? hasLaunchableText(trimmed) : trimmed.length >= JEV_MIN_CHARS;
    if (chain.length === 0 || !askable) {
      if (hasImages) this.jevSeq += 1;
      this.jevLoading = false;
      return;
    }
    if (this.matchingCachedJev()) {
      return;
    }
    if (this.saving) {
      this.askAfterSave = true;
      return;
    }

    const seq = ++this.jevSeq;
    const debounceMs = chain[0]?.provider === "ollama" ? DECISION_LIMITS.previewDebounceLocalMs : JEV_DEBOUNCE_MS;
    this.jevTimer = cx.timer.after(debounceMs, (/** @type {any} */ cx) => {
      this.jevTimer = null;
      this.runJevPreview(seq, trimmed, cx);
    });
  }

  /**
   * @param {number} seq
   * @param {string} promptText
   * @param {any} cx
   */
  runJevPreview(seq, promptText, cx) {
    if (seq !== this.jevSeq || this.submitting || this.closed) return;
    const chain = this.activeDecisionChain();
    if (chain.length === 0) return;
    const usesOllama = chain.some((target) => target.provider === "ollama");
    if (usesOllama && this.ollamaPreviewInFlight) {
      this.ollamaPreviewQueued = { seq, promptText };
      return;
    }
    if (usesOllama) this.ollamaPreviewInFlight = true;
    this.jevLoading = true;
    cx.notify();

    const hasImages = this.hasImages();
    const attCount = this.attachments.length;
    const useLegacyJev = chain.length === 1 && chain[0]?.provider === "typesafe";
    const configSnap = { ...this.config };
    /** @type {import("./decision-core.js").DecisionProviderStatus} */
    const statusSnap = {
      ...this.providerStatus,
      typesafe: this.jevKeyStatus?.checked ? this.jevKeyStatus : this.providerStatus?.typesafe,
    };

    cx.spawn(async (/** @type {any} */ cx) => {
      try {
        const res = useLegacyJev
          ? await queryJevRouting(promptText, {
              hasImages,
              attachmentCount: attCount,
              sleep: /** @param {number} ms */ (ms) => cx.sleep(ms),
            })
          : await queryDecisionRouting(promptText, {
              hasImages,
              attachmentCount: attCount,
              decisionConfig: configSnap,
              providerStatus: statusSnap,
              purpose: "preview",
              sleep: /** @param {number} ms */ (ms) => cx.sleep(ms),
            });
        if (seq !== this.jevSeq || this.closed) return;
        this.jevRaw = res;
        this.jevRawPrompt = promptText;
        this.jevLoading = false;
        this.jevFallbackReason = null;
        this.recomputePlan();
      } catch (err) {
        if (seq !== this.jevSeq || this.closed) return;
        this.jevLoading = false;
        this.jevRaw = null;
        this.jevRawPrompt = "";
        // Fall back to the local router: never red-error block the user!
        this.jevFallbackReason = sanitizeForNetwork(
          /** @type {any} */ (err)?.message ?? err ?? "System One unreachable",
        );
        this.recomputePlan();
      } finally {
        if (usesOllama) {
          this.ollamaPreviewInFlight = false;
          const queued = this.ollamaPreviewQueued;
          this.ollamaPreviewQueued = null;
          if (queued && queued.seq === this.jevSeq && !this.closed && !this.submitting) {
            this.runJevPreview(queued.seq, queued.promptText, cx);
          }
        }
      }
      cx.notify();
    });
  }

  // ---- Controls & Actions ----

  machineOfflineStatus(machineName) {
    if (!machineName) return null;
    const found = (machines?.() ?? []).find((m) => m?.name === machineName);
    if (!found) return "unavailable";
    if (found.layout === "unavailable") return "offline";
    if (found.layout === "loading") return "connecting";
    return null;
  }

  selectTarget(nextTarget, cx) {
    const machineChanged = nextTarget.machine !== this.target.machine;
    this.setTarget({ ...nextTarget }, "hand");
    this.followDraft();
    this.askAboutPlaces(cx);
    this.targetMenuOpen = false;
    this.error = null;
    if (machineChanged) {
      this.quotaSwitchHarness = null;
      this.quotaStayHarness = null;
      this.quotaStates = new Map();
      this.refreshInstalledAgents(cx);
    }
    // Where the work opens says nothing about the draft, so Jev is not asked again.
    this.recomputePlan();
    if (!this.noAgentsInstalled) this.editor.focus();
    cx.notify();
  }

  pickNewSpaceFolder(cx) {
    this.targetMenuOpen = false;
    cx.spawn(async (cx) => {
      try {
        const folder = await pickFolder({ prompt: "Choose Space Folder" });
        if (this.closed || !folder) return;
        const name = folder.split(/[\\/]/).filter(Boolean).pop() || "New space";
        this.selectTarget(
          {
            spaceId: null,
            spaceName: name,
            machine: null,
            folder,
            createNewSpace: true,
          },
          cx,
        );
      } catch (err) {
        this.error = `Could not pick folder: ${sanitizeForNetwork(err?.message ?? err)}`;
        cx.notify();
      }
    });
  }

  selectHarness(nextHarness, cx) {
    this.harness = nextHarness;
    this.quotaSwitchHarness = null;
    this.quotaStayHarness = null;
    if (nextHarness === "auto") {
      this.model = "auto";
    } else if (this.model !== "auto") {
      const m = modelById(this.model, this.config.extraModels, this.discoveredModels);
      if (!m || m.harness !== nextHarness) this.model = "auto";
    }
    this.effort = reconcileEffortSelection(
      this.harness,
      this.model,
      this.effort,
      this.config.extraModels,
      this.discoveredModels,
    );
    this.modelMenuOpen = false;
    this.error = null;
    this.recomputePlan();
    cx.notify();
  }

  selectModel(nextModelId, cx) {
    this.quotaSwitchHarness = null;
    this.quotaStayHarness = null;
    if (!nextModelId || nextModelId === "auto") {
      this.model = "auto";
    } else {
      const m = modelById(nextModelId, this.config.extraModels, this.discoveredModels);
      if (m) {
        this.harness = m.harness;
        this.model = m.id;
      }
    }
    this.effort = reconcileEffortSelection(
      this.harness,
      this.model,
      this.effort,
      this.config.extraModels,
      this.discoveredModels,
    );
    this.modelMenuOpen = false;
    this.error = null;
    this.refreshQuotaEvaluations();
    this.recomputePlan();
    this.editor.focus();
    cx.notify();
  }

  selectEffort(nextEffort, cx) {
    const supported = supportedEffortsForSelection(
      this.harness,
      this.model,
      this.config.extraModels,
      this.discoveredModels,
    );
    if (nextEffort !== "auto" && !supported.includes(nextEffort)) return;
    this.effort = nextEffort;
    this.error = null;
    this.recomputePlan();
    cx.notify();
  }

  selectLaunchMode(modeId, cx) {
    // "Translate" is what Always QA is called here too: going back to it is going back to the default.
    const always = modeId === "translate" && this.config.defaultLaunchMode === "jev_qa";
    this.launchMode = always ? "jev_qa" : modeId;
    this.error = null;
    cx.notify();
  }

  /** How many settings of this launch the person set by hand. */
  overrideCount() {
    return countActiveOverrides({
      harness: this.harness,
      model: this.model,
      effort: this.effort,
      launchMode: this.launchMode,
      defaultLaunchMode: this.config.defaultLaunchMode,
      focusOnLaunch: this.focusOnLaunch,
      defaultFocusOnLaunch: this.config.focusOnLaunch,
      targetOrigin: this.targetOrigin,
      placesOn: this.learning.places,
    });
  }

  /**
   * Opens or folds the Customize tray. The text box gives and takes the room, the window stays.
   * @param {any} cx Herdr's context
   */
  toggleCustomize(cx) {
    if (this.viewMode !== "compose" || this.noAgentsInstalled) return;
    this.customizeOpen = !this.customizeOpen;
    this.editorHeight = Math.max(80, this.editorHeight + (this.customizeOpen ? -TRAY_HEIGHT : TRAY_HEIGHT));
    this.modelMenuOpen = false;
    this.editor.focus();
    cx.notify();
  }

  resetOverrides(cx) {
    this.harness = "auto";
    this.model = "auto";
    this.effort = "auto";
    this.launchMode = this.config.defaultLaunchMode;
    this.focusOnLaunch = this.config.focusOnLaunch;
    this.modelMenuOpen = false;
    this.quotaSwitchHarness = null;
    this.quotaStayHarness = null;
    this.error = null;
    if (this.targetOrigin === "hand") {
      const machineChanged = this.target.machine !== this.startTarget.machine;
      this.setTarget(this.startTarget, "start");
      this.followDraft();
      this.askAboutPlaces(cx);
      if (machineChanged) this.refreshInstalledAgents(cx);
    }
    this.recomputePlan();
    this.editor.focus();
    cx.notify();
  }

  addAttachments(paths, cx) {
    if (!Array.isArray(paths) || paths.length === 0) return;
    const seen = new Set(this.attachments.map((a) => a.path));
    let added = false;
    for (const raw of paths) {
      const p = String(raw ?? "").trim();
      if (!p || seen.has(p) || this.attachments.length >= 8) continue;
      seen.add(p);
      this.attachments.push(asAttachment(p));
      added = true;
    }
    if (added) {
      this.dirty = true;
      this.syncDraft(cx);
      this.updateRoutePreview(cx);
      cx.notify();
    }
  }

  removeAttachment(path, cx) {
    const next = this.attachments.filter((a) => a.path !== path);
    if (next.length !== this.attachments.length) {
      this.attachments = next;
      this.dirty = true;
      this.syncDraft(cx);
      this.updateRoutePreview(cx);
      cx.notify();
    }
  }

  openFilePicker(cx) {
    if (this.submitting) return;
    cx.spawn(async (cx) => {
      try {
        const paths = await pickFiles({ prompt: "Attach", multiple: true });
        if (!this.closed && paths?.length) this.addAttachments(paths, cx);
      } catch (err) {
        this.error = `Could not open file picker: ${sanitizeForNetwork(err?.message ?? err)}`;
        cx.notify();
      }
    });
  }

  openDrawer(tab, cx) {
    this.targetMenuOpen = false;
    this.modelMenuOpen = false;
    this.expandedSlot = null;
    this.viewMode = tab;
    if (tab === "settings") {
      this.refreshCard(cx);
      this.openSaveCard();
    }
    if (tab === "history" && !this.isCheck) {
      this.loadHistoryDrawer(cx);
    }
    cx.notify();
  }

  closeDrawer(cx) {
    this.viewMode = "compose";
    this.expandedSlot = null;
    cx.notify();
    cx.timer.after(20, () => {
      if (!this.closed && this.viewMode === "compose" && !this.noAgentsInstalled) this.editor.focus();
    });
  }

  loadHistoryDrawer(cx) {
    this.historyLoading = true;
    cx.spawn(async (cx) => {
      const data = await readRoutingHistory(30);
      if (this.closed) return;
      this.historyData = data;
      this.historyLoading = false;
      cx.notify();
    });
  }

  updateConfigPatch(patch, cx) {
    const next = {
      ...this.config,
      ...patch,
      slots: patch.slots ? { ...this.config.slots, ...patch.slots } : this.config.slots,
    };
    this.config = next;
    if ("defaultLaunchMode" in patch) this.launchMode = next.defaultLaunchMode;
    if ("focusOnLaunch" in patch) this.focusOnLaunch = next.focusOnLaunch;
    const routingChanged =
      "jevEnabled" in patch ||
      "cloudflareEnabled" in patch ||
      "cloudflareModel" in patch ||
      "ollamaEnabled" in patch ||
      "ollamaOrigin" in patch ||
      "ollamaModel" in patch ||
      "decisionOrder" in patch;
    if (routingChanged) {
      this.jevRaw = null;
      this.jevRawPrompt = "";
      this.jevFallbackReason = null;
      this.placeJevCache.clear();
      this.placeAnswer = null;
    }
    if ("quotaEnabled" in patch || "quotaAutoSwitch" in patch) this.quotaStayHarness = null;
    // A later answer about the auto-switch takes the place of the one given beside the line.
    if ("quotaAutoSwitch" in patch && patch !== this.quotaNoticePatch) this.quotaNoticePatch = null;
    if ("quotaEnabled" in patch) {
      if (next.quotaEnabled && !this.target.machine) {
        this.refreshQuotaEvaluations();
        this.runQuotaProbes(cx, { force: false });
      } else {
        this.quotaStates = new Map();
        this.quotaSwitchHarness = null;
        this.quotaChecking = false;
      }
    } else if ("quotaReservePct" in patch) {
      this.refreshQuotaEvaluations();
    }
    this.recomputePlan();
    if (routingChanged) this.updateRoutePreview(cx);
    // System One may have been switched on or off: its word about the folder comes and goes with that.
    this.followDraft();
    this.askAboutPlaces(cx);
    cx.notify();
    if (!this.isCheck) {
      cx.spawn(async (cx) => {
        const { learningBlockedByDamage } = this;
        const res = await saveConfig(next, { learnPatch: {}, configPatch: patch, learningBlockedByDamage });
        if (res.ok && this.quotaNoticePatch === patch) this.quotaNoticePatch = null;
        if (res.ok && this.imagesNoticePatch === patch) this.imagesNoticePatch = null;
        if (this.closed) return;
        if (res.ok) this.adoptLearnSettings(res.config);
        else {
          this.error = `Could not save settings: ${res.error}`;
          cx.notify();
        }
      });
    }
  }

  launchFrontierSignIn(harnessId) {
    // It closes this window, which would cut a save short.
    if (this.saving) return;
    const opened = openFrontierLogin(harnessId, {
      spaceId: this.target.spaceId,
      folder: this.target.folder,
      machine: this.target.machine,
    });
    if (opened) {
      notify({
        title: `${DISPLAY_NAME} · Sign In`,
        body: `Complete ${FRONTIER_LOGIN_COMMANDS[harnessId]?.label ?? harnessId} in the new tab, then reopen ${DISPLAY_NAME}.`,
        level: "info",
        timeout: 6000,
      });
      this.closeModal();
    }
  }

  /**
   * Called with every fresh answer about the key, so no yes outlives the key it was given for.
   * @param {any} cx Herdr's context: the host module comes without types
   */
  lapseCloudRouting(cx) {
    /** @type {Record<string, unknown>} */
    const patch = {};
    if (cloudRoutingLapsed(this.config, this.jevKeyStatus)) {
      this.jevLapsed = true;
      Object.assign(patch, cloudRoutingPatch(false));
    }
    if (cloudflareRoutingLapsed(this.config, this.providerStatus?.cloudflare)) {
      this.cloudflareLapsed = true;
      Object.assign(patch, cloudflareRoutingPatch(false));
    }
    if (ollamaOriginLapsed(this.config, this.providerStatus?.ollama)) {
      this.ollamaLapsed = true;
      Object.assign(patch, { ollamaEnabled: false });
    }
    if (Object.keys(patch).length > 0) this.updateConfigPatch(patch, cx);
  }

  runJevTest(cx) {
    if (this.jevTesting || this.isCheck) return;
    this.jevTesting = true;
    this.jevTestResult = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const res = await testJevConnection(this.target.folder, { sleep: (ms) => cx.sleep(ms) });
      if (this.closed) return;
      this.jevTesting = false;
      this.jevTestResult = res;
      this.jevKeyStatus = { checked: true, available: res.ok || Boolean(res.source), source: res.source ?? null };
      this.providerStatus = {
        ...this.providerStatus,
        typesafe: { ...this.jevKeyStatus },
      };
      this.lapseCloudRouting(cx);
      this.updateRoutePreview(cx);
      cx.notify();
    });
  }

  /** @param {any} cx */
  toggleOllamaRouting(cx) {
    if (this.isCheck) return;
    if (this.config.ollamaEnabled) {
      this.ollamaLapsed = false;
      this.updateConfigPatch(ollamaRoutingPatch(false, null), cx);
      return;
    }
    if (this.providerTesting === "ollama") return;
    const shownOrigin = this.providerStatus?.ollama?.origin || this.config.ollamaOrigin || DEFAULT_OLLAMA_ORIGIN;
    this.providerTesting = "ollama";
    this.providerTestResults = { ...this.providerTestResults, ollama: null };
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      const providers = await detectDecisionProviders({
        checkOllama: true,
        configuredOllamaModel: this.config.ollamaModel,
        sleep: /** @param {number} ms */ (ms) => cx.sleep(ms),
        forceRefresh: true,
      });
      if (this.closed) return;
      this.providerTesting = null;
      this.providerStatus = providers;
      this.jevKeyStatus = {
        checked: true,
        available: Boolean(providers.typesafe?.available),
        source: providers.typesafe?.source ?? null,
      };
      const ol = providers.ollama;
      if (ol.available && ol.origin) {
        // P2-2: if OLLAMA_HOST changed since the notice was shown, display the new origin and require a second click to confirm.
        if (ol.origin !== shownOrigin) {
          this.providerTestResults = {
            ...this.providerTestResults,
            ollama: {
              ok: false,
              error: `OLLAMA_HOST resolved to ${ol.origin}. Review the notice above and click again to confirm.`,
            },
          };
          cx.notify();
          return;
        }
        this.ollamaLapsed = false;
        this.updateConfigPatch(ollamaRoutingPatch(true, ol.origin), cx);
      } else {
        const pullHint = recommendedOllamaPullCommand({
          platform: win()?.platform ?? "",
          configuredModel: this.config.ollamaModel,
        });
        const msg =
          ol.error ||
          (ol.tooOld
            ? `Ollama ${ol.version} is too old. Upgrade to Ollama 0.40.1 or newer for Clef.`
            : `Ollama is not running on this host or has no Clef model installed. Run: ${pullHint}`);
        this.providerTestResults = { ...this.providerTestResults, ollama: { ok: false, error: msg } };
        cx.notify();
      }
    });
  }

  /**
   * @param {"typesafe" | "cloudflare" | "ollama"} providerId
   * @param {any} cx
   */
  runProviderTest(providerId, cx) {
    if (this.isCheck || this.providerTesting) return;
    this.providerTesting = providerId;
    this.providerTestResults = { ...this.providerTestResults, [providerId]: null };
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      const res = await testDecisionProvider(providerId, {
        cloudflareModel: this.config.cloudflareModel,
        ollamaModel: this.config.ollamaModel,
        sleep: /** @param {number} ms */ (ms) => cx.sleep(ms),
      });
      if (this.closed) return;
      if (res.status) {
        this.providerStatus = res.status;
        this.jevKeyStatus = {
          checked: true,
          available: Boolean(res.status.typesafe?.available),
          source: res.status.typesafe?.source ?? null,
        };
      }
      this.lapseCloudRouting(cx);
      this.providerTesting = null;
      this.providerTestResults = { ...this.providerTestResults, [providerId]: res };
      this.updateRoutePreview(cx);
      cx.notify();
    });
  }

  /**
   * @param {import("./decision-core.js").DecisionProviderId} providerId
   * @param {number} delta
   * @param {any} cx
   */
  moveDecisionProvider(providerId, delta, cx) {
    const order = [...normalizeDecisionOrder(this.config.decisionOrder)];
    const idx = order.indexOf(providerId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= order.length) return;
    const [item] = order.splice(idx, 1);
    order.splice(nextIdx, 0, item);
    this.updateConfigPatch({ decisionOrder: order }, cx);
  }

  /**
   * @param {string} harnessId
   * @param {any} cx
   */
  clearCooldown(harnessId, cx) {
    clearRateLimitCooldown(harnessId, { machine: this.target.machine ?? null });
    this.refreshQuotaEvaluations();
    this.recomputePlan();
    cx.notify();
  }

  // ---- Submit & Pure-Herdr Corner Runner Handoff ----

  /**
   * The whole job: what was in the box at Enter, and where that goes now.
   * @param {boolean} [forceRaw]
   * @param {ReturnType<typeof this.draftAtEnter>} [asked]
   */
  buildJob(forceRaw = false, asked = this.draftAtEnter(forceRaw)) {
    return { ...asked, ...this.targetFields(asked) };
  }

  /** The job but for where it goes: that may still change in the moment after Enter. */
  draftAtEnter(forceRaw = false) {
    const trimmed = this.text.trim();
    const cachedJev = this.matchingCachedJev();
    const quota = this.quotaInput();
    this.routePlan = this.planAtEnter();
    const frozenVerdict = quota ? freezeQuotaVerdict(this.routePlan, this.translatorLimitedNow()) : null;
    const launchMode = forceRaw ? "raw" : this.launchMode;
    const pictures = this.picturesNow(undefined, launchMode);
    const decisionConfig = anySystemOneConfigured(this.config) ? { ...this.config } : null;
    const statusSnap = decisionConfig
      ? {
          ...this.providerStatus,
          typesafe: this.jevKeyStatus?.checked ? this.jevKeyStatus : this.providerStatus?.typesafe,
        }
      : null;

    return {
      rawPrompt: trimmed,
      overrideHarness: this.harness,
      overrideModel: this.model,
      overrideEffort: this.effort,
      launchMode,
      translatorEffort: this.config.translatorEffort,
      focusOnLaunch: this.focusOnLaunch,
      yolo: this.config.yolo,
      jevEnabled: cloudRoutingAllowed(this.config),
      jevAvailable: this.jevKeyStatus.available,
      ...(decisionConfig ? { decisionConfig, providerStatus: statusSnap } : {}),
      ...(quota
        ? {
            quota: {
              ...quota,
              states: quota.states instanceof Map ? Object.fromEntries(quota.states) : quota.states,
              ...(frozenVerdict ? { frozenVerdict } : {}),
            },
            quotaVerdict: frozenVerdict,
            quotaSwitchHarness: this.quotaSwitchHarness,
            quotaStayHarness: this.quotaStayHarness,
          }
        : {}),
      availableHarnesses: this.availableHarnesses,
      authMap: this.authMap,
      authBypass: this.config.authBypass,
      extraModels: this.config.extraModels,
      discoveredModels: this.discoveredModels,
      slots: this.config.slots,
      attachments: this.attachments.map((a) => a.path),
      hasImages: this.hasImages(),
      ...(pictures.length > 0
        ? { imagesForRewrite: true, imagePaths: pictures, shownAgent: this.launchedAgentNow() }
        : {}),
      cachedJev,
      undo: this.currentRestore(),
      ...this.learningFields(),
    };
  }

  submit(cx, { forceRaw = false } = {}) {
    if (this.learning.places && !this.submitting) {
      const shown = targetAtEnter(this);
      if (shown !== this.target) this.setTarget(shown, shown.auto ? "auto" : "start");
    }
    const decision = decideLaunch(
      {
        text: this.text,
        attachments: this.attachments,
        noAgentsInstalled: this.noAgentsInstalled,
        submitting: this.submitting,
        saving: this.saving,
        jobId: this.launchJobId,
        rawInFlight: this.rawInFlight,
        machine: this.target.machine,
        machineState: this.machineOfflineStatus(this.target.machine),
        allSignedOut: filterRoutableHarnesses(this.availableHarnesses, this.authMap, {
          authBypass: this.config.authBypass,
        }).allConfirmedSignedOut,
      },
      { forceRaw },
      () => crypto.randomUUID(),
    );
    if (!decision.go) {
      if (decision.error) {
        this.error = decision.error;
        cx.notify();
      }
      return;
    }
    this.launchJobId = decision.jobId;

    this.jevTimer?.cancel();
    this.draftTimer?.cancel();
    // The launch step decides whether a rewrite is possible and tells the person why not, so the
    // job carries the mode they chose.
    const asked = { ...this.draftAtEnter(forceRaw), id: decision.jobId };
    if (this.placeJevPending && !this.submitting) this.waitForPlace(asked, cx);
    else this.sendJob(asked, cx);
  }

  /**
   * @param {any} asked the job without its target
   * @param {any} cx Herdr's context
   */
  sendJob(asked, cx) {
    const job = this.buildJob(false, asked);
    // A place Auto picked, and one the person took from the chip, was not opened by them today.
    if (this.target.auto && !this.submitting) this.checkPlaceThenLaunch(job, cx);
    else this.launchJob(job, cx);
  }

  /**
   * Enter came before Jev said which folder is meant: its answer is waited for a moment. One that
   * comes later no longer counts, and the launch goes where the screen said. Esc takes it back.
   * @param {any} asked the job without its target, as it was at Enter
   * @param {any} cx Herdr's context
   */
  waitForPlace(asked, cx) {
    const check = {};
    this.placeCheck = check;
    this.submitting = true;
    this.rawInFlight = true;
    this.error = null;
    this.stageText = PLACE_CHECK_TEXT;
    const answered = new Promise((/** @type {(over: null) => void} */ resolve) => {
      this.placeJevSettled = () => resolve(null);
    });
    if (this.placeJevTimer) {
      this.placeJevTimer.cancel();
      this.placeJevTimer = null;
      this.runPlaceCheck(this.placeJevSeq, cx);
    }
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      await settledWithin(answered, LEARN_LIMITS.jevEnterWaitMs, /** @param {number} ms */ (ms) => cx.sleep(ms));
      if (this.closed || this.placeCheck !== check) return;
      const inTime = !this.placeJevPending;
      this.placeJevSeq += 1;
      this.placeJevPending = false;
      this.placeJevSettled = null;
      this.stopPlaceCheck();
      if (inTime) {
        this.followDraft(asked.rawPrompt);
        this.shownTarget = this.target;
      }
      this.sendJob(asked, cx);
      cx.notify();
    });
  }

  /**
   * The last check before a launch into a place Auto picked: its folder is there and is still the
   * folder that was stored. While it runs another press does nothing and Esc takes this one back.
   * @param {any} job
   * @param {any} cx Herdr's context
   */
  checkPlaceThenLaunch(job, cx) {
    const { auto } = this.target;
    const check = { auto };
    this.placeCheck = check;
    this.submitting = true;
    this.rawInFlight = true;
    this.error = null;
    this.stageText = PLACE_CHECK_TEXT;
    cx.notify();
    cx.spawn(async (/** @type {any} */ cx) => {
      const found = await confirmPlace(auto.path, /** @param {number} ms */ (ms) => cx.sleep(ms));
      if (this.closed || this.placeCheck !== check) return;
      this.stopPlaceCheck();
      if (found === "there") this.launchJob(job, cx);
      else {
        this.placeFailure = placeCheckFailure(auto, found);
        this.error = this.placeFailure.short;
      }
      cx.notify();
    });
  }

  stopPlaceCheck() {
    this.placeCheck = null;
    this.submitting = false;
    this.rawInFlight = false;
    this.stageText = "";
  }

  /**
   * @param {any} job
   * @param {any} cx Herdr's context
   */
  launchJob(job, cx) {
    this.rawInFlight = job.launchMode === "raw";
    this.launchedHere = true;
    this.readQuotaNotice(cx);
    // The job was made before this, so the launch that was made under the line sends no picture yet.
    this.readImagesNotice(cx);

    const gate = shouldTranslatePrompt(job.rawPrompt, {
      launchMode: job.launchMode,
      cachedJev: job.cachedJev,
      hasImages: job.hasImages,
      attachmentCount: job.attachments.length,
      placeCandidates: job.placeCandidates,
      canJudgePlaceWithRewrite: Boolean(job.placeCandidates),
      imagesForRewrite: job.imagesForRewrite === true,
    });
    // With the rewrite's agent at its limit the text goes as typed: there is nothing to wait for.
    const rewrites = gate.translate && !job.quotaVerdict?.translatorLimited;

    // When translation is actually needed, hand off to our pure-Herdr 320x46 floating corner
    // runner window (unique key per job so concurrent launches never kill an in-flight runner)
    // and close the 760x540 modal.
    if (!this.isCheck && rewrites) {
      // Enter can arrive again before this window is gone: busy from here on, so it opens no
      // second corner runner for the same text (RT-26).
      this.submitting = true;
      this.shareDraft();
      saveDraft({ text: this.text, attachments: this.attachments }).catch(() => null);

      const openRunnerPill = () => {
        const jobId = stageRunnerJob(setShared);
        const cornerSlot = claimCornerSlot();
        try {
          openOverlay({
            mod: MOD_SLUG,
            props: { role: "runner", jobId, job, cornerSlot },
            kind: "window",
            frame: "none",
            key: `${RUNNER_WIN_KEY}.${jobId}`,
            width: 320,
            height: 46,
            at: cornerPosition(cornerSlot),
          });
        } catch (err) {
          releaseCornerSlot(cornerSlot);
          throw err;
        }
      };

      if (workerAlive(shared)) {
        // Optional sidebar trigger worker mounted: still use corner runner for 1-click Raw escape!
        try {
          openRunnerPill();
          this.closeModal();
          return;
        } catch {
          enqueueRequest(setShared, job);
          this.closeModal();
          return;
        }
      }

      try {
        openRunnerPill();
        this.closeModal();
        return;
      } catch {
        // If overlay window spawning ever fails, fall back cleanly to inline progress + Launch Raw.
      }
    }

    // Raw mode, or a prompt that needs no rewrite (or fallback if runner window unavailable).
    const seq = ++this.activeSubmitSeq;
    const launch = followLaunch(job);
    this.submitting = true;
    this.movePreview = null;
    this.error = null;
    this.stageText = rewrites ? "Translating brief…" : "Launching…";
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const res = await executeDispatch(
          job,
          (stage) => {
            if (!launchStillCurrent(seq, this)) return;
            this.stageText = stage;
            cx.notify();
          },
          // A launch overtaken by "Launch Raw Now" is told to stop, so it opens no tab of its own.
          {
            sleep: (ms) => cx.sleep(ms),
            isCancelled: () => !launchStillCurrent(seq, this),
            ...launch.hooks,
            ...this.placeHooks(job, cx),
          },
        );
        const saved = launch.learn(res, cx);
        if (!launchStillCurrent(seq, this)) return;
        if (res?.cancelled) {
          // Taken back while the folder was shown, or the folder is not there. The draft stays.
          this.submitting = false;
          this.stageText = "";
          if (res.placeMissing) {
            this.placeFailure = missingPlace(res.place, res.found);
            this.error = this.placeFailure.short;
          }
          cx.notify();
          return;
        }
        // Waited for, because closing cancels this window's pending file calls: a clear lost
        // that way brings the text just launched back the next time the dialog opens.
        await Promise.all([this.clearDraft(cx), saved]);
        this.submitting = false;
        this.closeModal();
      } catch (err) {
        if (!launchStillCurrent(seq, this)) return;
        this.submitting = false;
        this.stageText = "";
        this.error = sanitizeForNetwork(err?.message ?? err ?? `${DISPLAY_NAME} launch failed.`);
        cx.notify();
      } finally {
        launch.finished();
      }
    });
  }

  // ---- Save without launching (D105) ----

  /**
   * Where a press of Save puts the text, or why it goes nowhere. Settings that cannot be read, or a
   * command that cannot be used, never mean "use the notes file": the text would end up where
   * nobody looks for it.
   * @param {string} text
   * @param {import("./config-core.js").Attachment[]} attachments
   * @returns {import("./save-core.js").SaveSpec}
   */
  saveSpecFor(text, attachments) {
    if (this.learningBlockedByDamage) return { ok: false, error: SETTINGS_DAMAGED_SAVE_ERROR };
    if (this.config.saveCommandInvalid) return { ok: false, error: SAVE_COMMAND_INVALID };
    // Pictures alone: the notes file can list them, and a program that is given the text gets nothing.
    if (!hasLaunchableText(text) && hasLaunchableDraft(text, attachments)) {
      return this.config.saveCommand.length > 0
        ? { ok: false, error: SAVE_COMMAND_TEXT_ONLY }
        : { ok: true, mode: "notes" };
    }
    return buildSaveExecSpec(this.config.saveCommand, text, { home: home(), platform: win()?.platform });
  }

  /**
   * Keeps the text without starting anything: in the notes file, or through the person's own save
   * command. It routes nothing, asks no agent and no server, and leaves no trace in History or in
   * what was learned. The draft goes only once the text is safely elsewhere.
   * @param {any} cx Herdr's context
   */
  saveDraftThought(cx) {
    if (this.saving || this.submitting || this.noAgentsInstalled || this.isCheck) return;
    // Pressed before the settings were read: the text waits for them, and a blank one need not.
    const waits = !this.settingsRead && hasLaunchableDraft(this.text, this.attachments);
    let spec = waits ? null : this.saveSpecFor(this.text, this.attachments);
    if (spec && !spec.ok) {
      this.error = spec.error;
      cx.notify();
      return;
    }

    const savedText = this.text;
    const savedAttachments = [...this.attachments];
    const elsewhere = Boolean(this.target.machine);
    const restore = { ...this.currentRestore(), autoTarget: this.targetOrigin !== "hand" };
    // A route or place check still waiting for a pause in the typing would send the text out.
    const asking = Boolean(this.jevTimer || this.placeJevTimer);
    this.jevTimer?.cancel();
    this.jevTimer = null;
    this.placeJevTimer?.cancel();
    this.placeJevTimer = null;
    this.saving = true;
    this.askAfterSave = asking;
    this.error = null;
    cx.notify();

    cx.spawn(async (/** @type {any} */ cx) => {
      const sleep = /** @param {number} ms */ (ms) => cx.sleep(ms);
      if (!spec) {
        await settledWithin(this.settingsReady, SETTINGS_READ_WAIT_MS, sleep);
        if (this.closed) return;
        spec = this.settingsRead
          ? this.saveSpecFor(savedText, savedAttachments)
          : { ok: false, error: SETTINGS_SLOW_SAVE_ERROR };
      }
      /** @type {{ ok: boolean, error?: string, undo?: { block: string, copiedFiles: string[] } }} */
      let saved;
      try {
        if (!spec.ok) saved = { ok: false, error: spec.error };
        else if (spec.mode === "command") {
          const command = /** @type {{ bin: string, args: string[], program: string }} */ (spec);
          saved = await runSaveCommand(command, { sleep });
        } else saved = await this.saveToNotes(savedText, savedAttachments, cx);
      } catch (err) {
        saved = { ok: false, error: sanitizeForNetwork(/** @type {any} */ (err)?.message ?? err) };
      }
      if (saved.ok) {
        const left = spec.mode === "command" ? savedAttachments.length : 0;
        notify({
          title: `${DISPLAY_NAME} · Saved`,
          body: [
            `${spec.mode === "command" ? `Saved via ${spec.program}` : `Saved to ${NOTES_FILENAME}`}${elsewhere ? " (saved locally)" : ""}`,
            ...(left > 0 ? [`${countOf(left, "attachment")} not included`] : []),
          ].join(" · "),
          level: "success",
          timeout: 4000,
        });
      }
      if (this.closed) return;
      // Typed on while it ran: that is a draft of its own, and the window stays with it.
      const untouched = sameDraft(this, { text: savedText, attachments: savedAttachments });
      if (saved.ok && untouched) {
        this.draftTimer?.cancel();
        await this.clearDraft(cx);
        // The box is blank because its text was saved: an undone draft does not take its place.
        const offer = this.undoOffer;
        this.undoOffer = null;
        if (offer) pushUndoRestore(offer);
      }
      if (saved.undo) openSaveUndoPill({ restore, ...saved.undo });
      this.saving = false;
      if (saved.ok && untouched) {
        this.closeModal();
        return;
      }
      if (!saved.ok) this.error = saved.error || "Could not save. Your draft is kept.";
      if (this.askAfterSave) {
        this.askAfterSave = false;
        this.updateRoutePreview(cx);
        this.askAboutPlaces(cx);
      }
      cx.notify();
    });
  }

  /**
   * Adds the text to the notes file. Pasted screenshots are copied beside it first, because the
   * ones the draft points at are removed after a week. What was copied goes again when the note
   * could not be added.
   * @param {string} text
   * @param {import("./config-core.js").Attachment[]} attachments
   * @param {any} cx Herdr's context
   * @returns {Promise<{ ok: boolean, error?: string, undo?: { block: string, copiedFiles: string[] } }>}
   */
  async saveToNotes(text, attachments, cx) {
    const sleep = /** @param {number} ms */ (ms) => cx.sleep(ms);
    const plainFile = /** @param {string} path */ (path) => plainFileState(path, sleep);
    const dir = { notesFilesDirPath: notesFilesDir() };
    const kept = await preservePastedAttachments(attachments, { pastedDirPath: pastedDir(), ...dir, plainFile });
    if (!kept.ok) return { ok: false, error: kept.error };
    const copiedFiles = kept.copiedFiles ?? [];
    const note = formatBuiltInNote(text, { attachments: kept.attachments });
    const added = note.ok ? await appendBuiltInNote(note.block, { plainFile, sleep }) : note;
    if (added.ok) return { ok: true, undo: { block: note.block, copiedFiles } };
    await removePreservedAttachments(copiedFiles, dir);
    return { ok: false, error: added.error };
  }

  /** Settings was opened: the box holds the command in use. */
  openSaveCard() {
    this.saveCommandProblem = null;
    const now = formatSaveCommand(this.config.saveCommand);
    if (this.saveCommandInput) {
      this.saveCommandInput.set_value(now);
      return;
    }
    this.saveCommandInput = InputState.new({ value: now, placeholder: SAVE_COMMAND_EXAMPLE });
    this.saveCommandInput.on(
      "submit",
      /** @type {(event: any, cx: any) => void} */ ((_e, cx) => this.applySaveCommand(cx)),
    );
  }

  /** @param {any} cx Herdr's context */
  applySaveCommand(cx) {
    const typed = parseSaveCommand(this.saveCommandInput?.value());
    const refusal = typed.ok && win()?.platform === "windows" ? windowsProgramProblem(typed.argv[0]) : null;
    this.saveCommandProblem = typed.ok ? refusal : typed.error;
    if (this.saveCommandProblem) cx.notify();
    else this.updateConfigPatch(saveCommandPatch(typed.argv), cx);
  }

  /** @param {any} cx Herdr's context */
  useNotesFile(cx) {
    this.saveCommandProblem = null;
    this.saveCommandInput?.set_value("");
    this.updateConfigPatch(saveCommandPatch([]), cx);
  }

  // ---- Optional Sidebar Trigger Background Worker ----

  runWorkerJob(req, cx) {
    // The job is now in memory; remove the persisted copy (raw prompt + local paths) from shared().
    clearRequest(setShared, shared, req.id);
    this.activeJobs += 1;
    setJobStatus(setShared, {
      active: true,
      count: this.activeJobs,
      text: this.activeJobs > 1 ? `Translating (${this.activeJobs})…` : "Translating…",
    });
    cx.notify();

    const launch = followLaunch(req);
    cx.spawn(async (cx) => {
      try {
        // Re-hydrate live harnesses, auth/model discovery cache, and user slots since
        // enqueueRequest intentionally trims bulky/reconstructible fields from shared.json.
        const machine = req.machine ?? null;
        const cacheKey = machine ?? "";
        const [cfg, liveKnown] = await Promise.all([
          loadConfig().catch(() => ({ ...DEFAULT_CONFIG, slots: { ...DEFAULT_CONFIG.slots } })),
          knownAgents({ on: machine }).catch(() => null),
        ]);
        const cacheMap = shared(AGENTS_CACHE_KEY);
        const cachedKnown = cacheMap && typeof cacheMap === "object" ? cacheMap[cacheKey] : null;
        const availableHarnesses = resolveAvailableHarnesses(liveKnown ?? cachedKnown);
        const cachedDisc = readCachedDiscovery(machine);
        const providerStatus = anySystemOneConfigured(cfg)
          ? await detectDecisionProviders({
              checkOllama: cfg.ollamaEnabled === true,
              consentedOllamaOrigin: cfg.ollamaEnabled ? cfg.ollamaOrigin : null,
              configuredOllamaModel: cfg.ollamaModel,
              sleep: (ms) => cx.sleep(ms),
            }).catch(() => null)
          : null;
        const workerModel = modelById(req.overrideModel, cfg.extraModels, cachedDisc.discoveredModels);
        const quotaStates =
          !machine && cfg.quotaEnabled
            ? readEvaluatedQuotas(
                availableHarnesses.map((h) => h.id),
                {
                  machine,
                  reservePct: cfg.quotaReservePct,
                  modelByHarness: workerModel ? { [workerModel.harness]: workerModel.id } : undefined,
                },
              )
            : new Map();
        const workerQuota =
          !machine && (req.quotaVerdict || req.quotaSwitchHarness || req.quotaStayHarness || quotaStates.size > 0)
            ? {
                states: Object.fromEntries(quotaStates),
                autoSwitch: quotaAutoSwitchEffective(/** @type {import("./config-core.js").Config} */ (cfg)),
                paceEffort: cfg.quotaPaceEffort !== false,
                switchHarness: req.quotaSwitchHarness ?? null,
                stayHarness: req.quotaStayHarness ?? null,
                frozenVerdict: req.quotaVerdict ?? null,
              }
            : null;
        const hydratedJob = {
          ...req,
          availableHarnesses,
          authMap: cachedDisc.authMap,
          discoveredModels: cachedDisc.discoveredModels,
          extraModels: cfg.extraModels,
          slots: cfg.slots,
          // P0-1: unconditionally overwrite provider & quota fields from on-disk config, never trusting shared.json.
          decisionConfig: providerStatus ? cfg : null,
          providerStatus: providerStatus ?? null,
          quota: workerQuota,
          // Nor for which agent was on screen: that decides whether pictures go.
          shownAgent: null,
        };

        const res = await executeDispatch(
          withPicturesBySettings(hydratedJob, /** @type {import("./config-core.js").Config} */ (cfg)),
          (stage) => {
            setJobStatus(setShared, {
              active: true,
              count: this.activeJobs,
              text: this.activeJobs > 1 ? `Translating (${this.activeJobs})…` : stage,
            });
            cx.notify();
          },
          { sleep: (ms) => cx.sleep(ms), ...launch.hooks },
        );
        launch.learn(res, cx);
        await this.clearMatchingDraftAfterLaunch(req, cx);
      } catch (err) {
        const msg = sanitizeForNetwork(err?.message ?? err ?? `${DISPLAY_NAME} failed.`);
        if (!readDraftRecord(shared(DRAFT_SHARED_KEY), Date.now())) {
          const kept = { text: req.rawPrompt, attachments: req.attachments.map(asAttachment) };
          setShared(DRAFT_SHARED_KEY, draftRecord(kept, Date.now()));
        }
        notify({
          title: `${DISPLAY_NAME} failed`,
          body: `${msg} Your draft was kept.`,
          level: "error",
          timeout: 8000,
        });
      } finally {
        launch.finished();
        this.activeJobs = Math.max(0, this.activeJobs - 1);
        setJobStatus(
          setShared,
          this.activeJobs === 0
            ? null
            : { active: true, count: this.activeJobs, text: `Translating (${this.activeJobs})…` },
        );
        cx.notify();
      }
    });
  }

  onKeyDown(e, cx) {
    if (e.key === "escape") {
      // Closing the window now would cut the save short.
      if (this.saving) {
        cx.stop_propagation();
        return;
      }
      if (this.modelMenuOpen || this.targetMenuOpen) {
        this.modelMenuOpen = false;
        this.targetMenuOpen = false;
        if (!this.noAgentsInstalled) this.editor.focus();
        cx.stop_propagation();
        cx.notify();
        return;
      }
      if (this.viewMode !== "compose") {
        this.closeDrawer(cx);
        cx.stop_propagation();
        return;
      }
      if (this.movePreview) {
        this.movePreview.choose("cancel", cx);
        cx.stop_propagation();
        return;
      }
      if (this.placeCheck) {
        this.stopPlaceCheck();
        cx.stop_propagation();
        cx.notify();
        return;
      }
      if (!this.submitting) {
        this.closeModal();
        cx.stop_propagation();
      }
      return;
    }
    const mac = win()?.platform === "macos";
    const { platform, control, alt, shift } = e.modifiers ?? {};
    if (e.key === ";" && !alt && (mac ? platform && !control : control && !platform)) {
      cx.stop_propagation();
      this.toggleCustomize(cx);
      return;
    }
    const commandHeld = mac ? platform && !control : control && !platform;
    if (this.viewMode === "compose" && String(e.key).toLowerCase() === "s" && shift && !alt && commandHeld) {
      cx.stop_propagation();
      this.saveDraftThought(cx);
      return;
    }
    if (e.key === "enter" && this.viewMode === "compose" && !e.modifiers?.shift && !this.noAgentsInstalled) {
      if (!this.modelMenuOpen && !this.targetMenuOpen) {
        cx.stop_propagation();
        this.submit(cx);
      }
    }
  }

  // ---- Sidebar Trigger Button ----

  renderTrigger(cx) {
    const t = theme();
    const sidebar = findNode(layout(), "sidebar");
    const fallbackWidth = sidebar?.size?.px ?? 240;
    const width = typeof this.triggerWidth === "number" ? this.triggerWidth : fallbackWidth;
    const narrow = !(typeof width === "number" && width >= 160);
    const mac = win()?.platform === "macos";

    if (!this.isCheck) {
      const req = readRequest(shared);
      if (req && req.id !== this.lastRequestId) {
        this.lastRequestId = req.id;
        later(cx, (cx) => this.runWorkerJob(req, cx));
      }
    }

    const status = readJobStatus(shared);
    const busy = Boolean(status?.active);
    const hasDraft = !busy && Boolean(readDraftRecord(shared(DRAFT_SHARED_KEY), Date.now()));
    const hint = triggerShortcut(mac);
    const open = () => run("mod.open", { name: MOD_SLUG });
    const glyph = busy
      ? svg(modIcon("ring")).size(16).flex_none().text_color(t.accent).spin(900)
      : svg(modIcon("spark")).size(16).flex_none().text_color(t.accent);
    const bgIdle = tintHex(t.accent, "2e", t.raised);
    const bgHover = tintHex(t.accent, "47", t.selected);
    const borderIdle = busy ? t.accent : tintHex(t.accent, "55", t.border);
    /** @type {string[]} */
    const tipParts = [DISPLAY_NAME];
    if (busy) tipParts.push(status.text);
    else if (hasDraft) tipParts.push("Draft saved");
    if (hint) tipParts.push(hint);
    const tip = tipParts.join(" · ");

    /** @param {any} size @param {any} cx */
    const trackWidth = (size, cx) => {
      if (typeof size?.width === "number" && size.width !== this.triggerWidth) {
        this.triggerWidth = size.width;
        cx.notify();
      }
    };

    if (narrow) {
      return h_flex()
        .id("zs-trigger-wrap")
        .size_full()
        .bg(t.chrome)
        .items_center()
        .justify_center()
        .on_size_change(trackWidth)
        .child(
          h_flex()
            .id("zs-trigger")
            .size(36)
            .flex_none()
            .items_center()
            .justify_center()
            .rounded(8)
            .border_1()
            .border_color(borderIdle)
            .bg(bgIdle)
            .hover((s) => s.bg(bgHover).border_color(t.accent))
            .cursor_pointer()
            .tooltip(tip)
            .on_mouse_down("left", stop)
            .on_click(open)
            .child(glyph),
        );
    }

    return h_flex()
      .id("zs-trigger-wrap")
      .size_full()
      .bg(t.chrome)
      .px(8)
      .py(4)
      .items_center()
      .on_size_change(trackWidth)
      .child(
        h_flex()
          .id("zs-trigger")
          .h(40)
          .w_full()
          .min_w(0)
          .px(8)
          .gap(8)
          .items_center()
          .rounded(8)
          .border_1()
          .border_color(borderIdle)
          .bg(bgIdle)
          .text_color(t.foreground)
          .hover((s) => s.bg(bgHover).border_color(t.accent))
          .cursor_pointer()
          .tooltip(tip)
          .on_mouse_down("left", stop)
          .on_click(open)
          .child(h_flex().size(18).flex_none().items_center().justify_center().child(glyph))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(13)
              .font_semibold()
              .child(busy ? status.text : DISPLAY_NAME),
          )
          .when(
            hasDraft && !busy,
            /** @param {any} el */ (el) =>
              el.child(
                h_flex()
                  .id("zs-trigger-draft")
                  .h(20)
                  .px(7)
                  .flex_none()
                  .items_center()
                  .rounded_full()
                  .bg(bgHover)
                  .text_size(11.5)
                  .font_medium()
                  .text_color(t.foreground)
                  .child("Draft"),
              ),
          )
          .when(
            Boolean(hint) && width >= 185 && !busy && !hasDraft,
            /** @param {any} el */ (el) =>
              el.child(
                div()
                  .id("zs-trigger-key")
                  .flex_none()
                  .px(5)
                  .py(1)
                  .rounded(4)
                  .border_1()
                  .border_color(t.border)
                  .bg(t.raised)
                  .text_size(11.5)
                  .text_color(t.muted)
                  .child(hint),
              ),
          ),
      );
  }

  // ---- Popovers ----

  renderTargetPopover(t) {
    const openSpaces = spaces();
    const remotes = (machines?.() ?? []).filter((m) => m?.name);
    const rows = [];

    const section = (label) =>
      div()
        .h(22)
        .flex()
        .flex_none()
        .items_end()
        .px(10)
        .pb(2)
        .text_size(10.5)
        .font_semibold()
        .text_color(t.dim)
        .child(label);

    const row = (id, iconName, title, sub, selected, disabled, onClick, badge = null) =>
      h_flex()
        .id(id)
        .h(38)
        .flex_none()
        .px(10)
        .gap(8)
        .items_center()
        .rounded(6)
        .when(selected, (el) => el.bg(t.selected))
        .when(disabled, (el) => el.opacity(0.45))
        .when(!disabled, (el) =>
          el
            .cursor_pointer()
            .hover((s) => s.bg(selected ? t.selected : t.hover))
            .on_mouse_down("left", stop)
            .on_click(onClick),
        )
        .child(
          svg(modIcon(iconName))
            .size(13)
            .flex_none()
            .text_color(selected ? t.accent : t.muted),
        )
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(1)
            .child(div().truncate().text_size(12).font_medium().text_color(t.foreground).child(title))
            .when(Boolean(sub), (el) => el.child(div().truncate().text_size(10.5).text_color(t.dim).child(sub))),
        )
        .when(Boolean(badge), (el) =>
          el.child(
            div().flex_none().px(5).py(1).rounded(4).bg(t.chrome).text_size(10).text_color(t.muted).child(badge),
          ),
        )
        .when(selected, (el) => el.child(svg(modIcon("check")).size(12).flex_none().text_color(t.accent)));

    if (openSpaces.length > 0) {
      rows.push(section("OPEN SPACES"));
      for (const s of openSpaces) {
        const selected = !this.target.createNewSpace && this.target.spaceId === s.id;
        rows.push(
          row(
            `zs-space-${s.id}`,
            s.machine ? "server" : "folder",
            s.name,
            tilde(s.folder),
            selected,
            false,
            (_e, cx) =>
              this.selectTarget(
                {
                  spaceId: s.id,
                  spaceName: s.name,
                  machine: s.machine ?? null,
                  folder: s.folder || home(),
                  createNewSpace: false,
                },
                cx,
              ),
            s.machine ? `@${s.machine}` : s.active ? "Active" : null,
          ),
        );
      }
    }

    if (remotes.length > 0) {
      rows.push(section("REMOTE MACHINES"));
      for (const m of remotes) {
        const offline = m.layout !== "ready";
        const selected = this.target.createNewSpace && this.target.machine === m.name;
        rows.push(
          row(
            `zs-remote-${m.name}`,
            "server",
            `New space on @${m.name}`,
            offline ? (m.layout === "loading" ? "Connecting…" : "Offline") : "Remote Herdr machine",
            selected,
            offline,
            (_e, cx) =>
              this.selectTarget(
                {
                  spaceId: null,
                  spaceName: `@${m.name}`,
                  machine: m.name,
                  folder: "",
                  createNewSpace: true,
                },
                cx,
              ),
            offline ? m.layout : "Ready",
          ),
        );
      }
    }

    rows.push(section("NEW SPACE"));
    rows.push(
      row(
        "zs-pick-folder",
        "folder",
        "Pick local folder…",
        "Create a new Herdr space in any directory",
        false,
        false,
        (_e, cx) => this.pickNewSpaceFolder(cx),
      ),
    );

    const h = Math.min(310, Math.max(100, rows.length * 36 + 16));
    return v_flex()
      .id("zs-target-popover")
      .w(330)
      .h(h)
      .mt(4)
      .rounded(8)
      .border_1()
      .border_color(t.input)
      .bg(t.popover)
      .shadow_lg()
      .p(6)
      .gap(2)
      .overflow_y_scrollbar()
      .on_mouse_down("left", stop)
      .children(rows);
  }

  renderModelPopover(t) {
    const installed = this.availableHarnesses;
    const shownHarnesses = this.harness === "auto" ? installed : installed.filter((h) => h.id === this.harness);

    const section = (label) =>
      div()
        .h(22)
        .flex()
        .flex_none()
        .items_end()
        .px(10)
        .pb(2)
        .text_size(10.5)
        .font_semibold()
        .text_color(t.dim)
        .child(label);

    const item = (id, markEl, name, sub, badge, selected, onClick) =>
      h_flex()
        .id(`zs-mopt-${id}`)
        .h(40)
        .flex_none()
        .px(10)
        .gap(10)
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .when(selected, (el) => el.bg(t.selected))
        .hover((s) => s.bg(selected ? t.selected : t.hover))
        .on_mouse_down("left", stop)
        .on_click(onClick)
        .child(markEl)
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(1)
            .child(div().truncate().text_size(12.5).font_medium().text_color(t.foreground).child(name))
            .child(div().truncate().text_size(11).text_color(t.dim).child(sub)),
        )
        .child(div().flex_none().px(6).py(2).rounded(4).bg(t.chrome).text_size(10.5).text_color(t.muted).child(badge))
        .child(
          div()
            .w(14)
            .flex_none()
            .flex()
            .items_center()
            .justify_center()
            .when(selected, (el) => el.child(svg(modIcon("check")).size(12).text_color(t.accent))),
        );

    const rows = [
      item(
        "auto",
        harnessMark(this.harness, 14, t, installed),
        this.harness === "auto" ? "Automatic (Recommended)" : `Auto (${harnessById(this.harness, installed).label})`,
        cloudRoutingOn(this.config, this.jevKeyStatus)
          ? "Picks the model, effort and mode for you, using Jev"
          : "Picks the model, effort and mode for you, on this computer",
        "Auto",
        this.model === "auto",
        (_e, cx) => this.selectModel("auto", cx),
      ),
    ];

    for (const h of shownHarnesses) {
      const hModels = modelsForHarness(h.id, installed, this.config.extraModels, this.discoveredModels);
      const authStatus = this.authMap?.[h.id]?.status;
      const suffix = authStatus === "signed_out" ? " · SIGNED OUT" : "";
      rows.push(section(`${h.label.toUpperCase()}${suffix}`));
      for (const m of hModels) {
        rows.push(
          item(
            `${h.id}-${m.id}`,
            harnessMark(h.id, 14, t, installed),
            m.label,
            m.desc,
            effortRangeText(m),
            this.model === m.id,
            (_e, cx) => this.selectModel(m.id, cx),
          ),
        );
      }
    }

    const popoverH = Math.min(330, Math.max(96, rows.length * 38 + 16));
    return v_flex()
      .id("zs-model-popover")
      .w(410)
      .h(popoverH)
      .mt(4)
      .rounded(8)
      .border_1()
      .border_color(t.input)
      .bg(t.popover)
      .shadow_lg()
      .p(6)
      .gap(2)
      .overflow_y_scrollbar()
      .on_mouse_down("left", stop)
      .children(rows);
  }

  // ---- Zero-CLI Onboarding View (ONLY when 0 CLIs are installed) ----

  renderZeroAgentsView(t) {
    return v_flex()
      .id("zs-no-agents")
      .flex_1()
      .min_h(0)
      .w_full()
      .p(24)
      .gap(14)
      .justify_center()
      .child(
        v_flex()
          .gap(4)
          .child(
            div().text_size(16).font_semibold().text_color(t.foreground).child("Connect at least one coding agent"),
          )
          .child(
            div()
              .text_size(12.5)
              .text_color(t.muted)
              .child(`${DISPLAY_NAME} needs one coding agent. Install one, sign in, and click Re-check.`),
          ),
      )
      .child(
        v_flex()
          .gap(8)
          .children(
            FRONTIER_HARNESSES.map((id) => {
              const meta = harnessById(id);
              const spec = FRONTIER_LOGIN_COMMANDS[id];
              const copied = this.copiedInstallId === id;
              return h_flex()
                .id(`zs-inst-${id}`)
                .p(12)
                .gap(10)
                .items_center()
                .rounded(8)
                .border_1()
                .border_color(t.border)
                .bg(t.surface)
                .child(harnessMark(id, 18, t, null))
                .child(
                  v_flex()
                    .flex_1()
                    .min_w(0)
                    .gap(2)
                    .child(div().text_size(13).font_semibold().text_color(t.foreground).child(meta.label))
                    .child(div().truncate().text_size(11.5).text_color(t.dim).child(spec.installHint)),
                )
                .child(
                  h_flex()
                    .id(`zs-inst-copy-${id}`)
                    .h(26)
                    .px(10)
                    .gap(5)
                    .items_center()
                    .rounded(6)
                    .border_1()
                    .border_color(t.input)
                    .bg(t.raised)
                    .text_size(11.5)
                    .text_color(t.foreground)
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover))
                    .on_mouse_down("left", stop)
                    .on_click((_e, cx) => {
                      try {
                        cx.write_to_clipboard(spec.installHint);
                        this.copiedInstallId = id;
                        cx.notify();
                        cx.timer.after(1800, (cx) => {
                          this.copiedInstallId = null;
                          cx.notify();
                        });
                      } catch {}
                    })
                    .child(svg(modIcon("copy")).size(11).flex_none())
                    .child(copied ? "Copied" : "Copy"),
                );
            }),
          ),
      )
      .child(
        h_flex()
          .gap(8)
          .child(
            h_flex()
              .id("zs-recheck-empty")
              .h(32)
              .px(14)
              .items_center()
              .rounded(6)
              .bg(t.solid)
              .text_size(12)
              .font_semibold()
              .text_color(t.solid_foreground)
              .cursor_pointer()
              .hover((s) => s.opacity(0.88))
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => this.refreshInstalledAgents(cx, { forceProbes: true }))
              .child("Re-check Installed Agents"),
          ),
      );
  }

  // ---- Settings & History Drawer (Same 760x540 Frame -> 0px Shift) ----

  renderDrawerBody(t) {
    const tabBtn = (id, label, iconName) => {
      const on = this.viewMode === id;
      return h_flex()
        .id(`zs-drawer-tab-${id}`)
        .h(28)
        .px(10)
        .gap(6)
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .when(on, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
        .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .text_size(12)
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => this.openDrawer(id, cx))
        .child(svg(modIcon(iconName)).size(13).flex_none())
        .child(label);
    };

    const subHeader = h_flex()
      .id("zs-drawer-tabs")
      .h(42)
      .flex_none()
      .px(18)
      .gap(8)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .bg(t.surface)
      .child(tabBtn("settings", "Settings", "gear"))
      .child(tabBtn("history", `Routing History (${this.historyData.total})`, "history"))
      .child(div().flex_1())
      .child(
        h_flex()
          .id("zs-drawer-back")
          .h(26)
          .px(10)
          .items_center()
          .rounded(6)
          .border_1()
          .border_color(t.input)
          .bg(t.raised)
          .text_size(12)
          .font_medium()
          .text_color(t.foreground)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => this.closeDrawer(cx))
          .child("← Back to compose"),
      );

    const content = this.viewMode === "settings" ? this.renderSettingsTab(t) : this.renderHistoryTab(t);

    return v_flex().id("zs-drawer-body").flex_1().min_h(0).w_full().child(subHeader).child(content);
  }

  renderSettingsTab(t) {
    const jevOn = cloudRoutingOn(this.config, this.jevKeyStatus);
    const permissionSwitch = permissionSwitchText(this.config.yolo, this.availableHarnesses);
    const setupSnippet = 'export TYPESAFE_API_KEY="ts_your_key_here"';
    const resolvedSlots = resolveAllCapabilitySlots({
      availableHarnesses: this.availableHarnesses,
      authMap: this.authMap,
      authBypass: this.config.authBypass,
      slots: this.config.slots,
      extraModels: this.config.extraModels,
      discoveredModels: this.discoveredModels,
    });

    const card = (id, title, children, rightEl = null) =>
      v_flex()
        .id(id)
        .p(14)
        .gap(10)
        .rounded(8)
        .border_1()
        .border_color(t.border)
        .bg(t.surface)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(title))
            .when(rightEl !== null, (el) => el.child(rightEl)),
        )
        .children(children);

    const togglePill = (id, on, label, onClick) =>
      h_flex()
        .id(id)
        .h(26)
        .px(10)
        .gap(6)
        .flex_none()
        .items_center()
        .rounded(6)
        .border_1()
        .border_color(on ? t.accent : t.input)
        .bg(on ? t.selected : t.raised)
        .text_size(12)
        .font_medium()
        .text_color(on ? t.foreground : t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", stop)
        .on_click(onClick)
        .child(
          div()
            .size(7)
            .rounded_full()
            .bg(on ? t.done : t.dim),
        )
        .child(label);

    const recheckBtn = h_flex()
      .id("zs-recheck-auth")
      .h(24)
      .px(9)
      .items_center()
      .rounded(5)
      .border_1()
      .border_color(t.input)
      .bg(t.raised)
      .text_size(11)
      .font_medium()
      .text_color(t.foreground)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => this.runAuthAndModelProbes(cx, { force: true }))
      .child(this.discoveryChecking ? "Checking…" : "Re-check");

    return v_flex()
      .id("zs-settings-scroll")
      .track_scroll(this.settingsScroll)
      .flex_1()
      .min_h(0)
      .w_full()
      .overflow_y_scrollbar()
      .p(18)
      .gap(12)
      .child(
        card(
          "zs-card-agents",
          `Agents and sign-in (${this.target.machine ? `@${this.target.machine}` : "This computer"})`,
          [
            v_flex()
              .gap(6)
              .children(
                this.availableHarnesses.map((h) => {
                  const auth = this.authMap?.[h.id];
                  const st = auth?.status || "unknown";
                  const qSt = !this.target.machine ? this.quotaStates?.get(h.id) : null;
                  const dotColor =
                    st === "signed_out"
                      ? t.working
                      : qSt?.status === "exhausted"
                        ? t.blocked
                        : qSt?.status === "reserved" || qSt?.status === "low"
                          ? t.working
                          : st === "ready"
                            ? t.done
                            : t.dim;
                  const quotaSuffix = st === "ready" && qSt?.badge ? ` · ${qSt.badge}` : "";
                  const statusLabel =
                    st === "ready"
                      ? `Ready${auth?.detail ? ` · ${auth.detail}` : ""}${quotaSuffix}`
                      : st === "signed_out"
                        ? "Signed out · skipped in Auto"
                        : h.generic
                          ? "Installed (found by Herdr)"
                          : "Installed";
                  const canSignIn = Boolean(FRONTIER_LOGIN_COMMANDS[h.id]);

                  return h_flex()
                    .id(`zs-agent-row-${h.id}`)
                    .h(34)
                    .px(10)
                    .gap(8)
                    .items_center()
                    .rounded(6)
                    .border_1()
                    .border_color(st === "signed_out" ? t.working : t.border)
                    .bg(t.background)
                    .child(div().size(7).rounded_full().flex_none().bg(dotColor))
                    .child(harnessMark(h.id, 14, t, this.availableHarnesses))
                    .child(div().text_size(12).font_medium().text_color(t.foreground).child(h.label))
                    .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(statusLabel))
                    .when(Boolean(qSt?.coolingDown), (/** @type {any} */ el) =>
                      el.child(
                        h_flex()
                          .id(`zs-clear-cooldown-${h.id}`)
                          .h(22)
                          .px(8)
                          .items_center()
                          .rounded(5)
                          .border_1()
                          .border_color(t.input)
                          .bg(t.raised)
                          .text_size(10.5)
                          .text_color(t.foreground)
                          .cursor_pointer()
                          .hover((/** @type {any} */ s) => s.bg(t.hover))
                          .on_mouse_down("left", stop)
                          .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => this.clearCooldown(h.id, cx))
                          .child("Clear"),
                      ),
                    )
                    .when(st === "signed_out" && canSignIn, (el) =>
                      el.child(
                        h_flex()
                          .id(`zs-signin-${h.id}`)
                          .h(24)
                          .px(9)
                          .items_center()
                          .rounded(5)
                          .bg(t.solid)
                          .text_size(11)
                          .font_semibold()
                          .text_color(t.solid_foreground)
                          .cursor_pointer()
                          .hover((s) => s.opacity(0.88))
                          .on_mouse_down("left", stop)
                          .on_click(() => this.launchFrontierSignIn(h.id))
                          .child("Sign in"),
                      ),
                    );
                }),
              ),
          ],
          recheckBtn,
        ),
      )
      .when(this.config.authBypass, (el) =>
        el.child(
          h_flex()
            .id("zs-auth-bypass-note")
            .px(12)
            .py(8)
            .gap(10)
            .items_center()
            .justify_between()
            .rounded(8)
            .border_1()
            .border_color(t.border)
            .bg(t.surface)
            .child(
              div()
                .flex_1()
                .min_w(0)
                .text_size(11.5)
                .text_color(t.muted)
                .child("Sign-in checks are off (Test & Continue): signed-out agents are not skipped."),
            )
            .child(
              h_flex()
                .id("zs-auth-bypass-reset")
                .h(24)
                .px(9)
                .flex_none()
                .items_center()
                .rounded(5)
                .border_1()
                .border_color(t.input)
                .bg(t.raised)
                .text_size(11)
                .text_color(t.foreground)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => this.updateConfigPatch({ authBypass: false }, cx))
                .child("Re-enable checks"),
            ),
        ),
      )
      .child(
        card("zs-card-slots", "Models for each kind of work", [
          h_flex()
            .gap(10)
            .items_center()
            .justify_between()
            .child(
              v_flex()
                .gap(1)
                .child(div().text_size(12).font_medium().text_color(t.foreground).child("Rewrite effort"))
                .child(
                  div()
                    .text_size(11)
                    .text_color(t.dim)
                    .child("How hard the rewrite thinks. Medium unless you change it."),
                ),
            )
            .child(
              h_flex()
                .p(2)
                .gap(2)
                .rounded(7)
                .bg(t.background)
                .border_1()
                .border_color(t.border)
                .children(
                  TRANSLATOR_EFFORT_LEVELS.map((lvl) => {
                    const active = this.config.translatorEffort === lvl.id;
                    return h_flex()
                      .id(`zs-teff-${lvl.id}`)
                      .h(24)
                      .px(8)
                      .items_center()
                      .rounded(5)
                      .text_size(11.5)
                      .cursor_pointer()
                      .when(active, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
                      .when(!active, (el) =>
                        el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)),
                      )
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => this.updateConfigPatch({ translatorEffort: lvl.id }, cx))
                      .child(lvl.short);
                  }),
                ),
            ),
          v_flex()
            .gap(6)
            .children(
              resolvedSlots.map((slot) => {
                const isOpen = this.expandedSlot === slot.id;
                const isRewriteChoice = slot.id === "translator";
                const offered = isOpen
                  ? slotChoices(slot.id, {
                      availableHarnesses: this.availableHarnesses,
                      extraModels: this.config.extraModels,
                      discoveredModels: this.discoveredModels,
                    })
                  : [];
                const choices = isRewriteChoice ? rewriteChoices(offered, this.availableHarnesses) : offered;

                return v_flex()
                  .id(`zs-slot-${slot.id}`)
                  .rounded(6)
                  .border_1()
                  .border_color(isOpen ? t.accent : t.border)
                  .bg(t.background)
                  .child(
                    h_flex()
                      .id(`zs-slot-open-${slot.id}`)
                      .h(34)
                      .px(10)
                      .gap(8)
                      .items_center()
                      .cursor_pointer()
                      .hover((s) => s.bg(t.hover))
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => {
                        this.expandedSlot = isOpen ? null : slot.id;
                        cx.notify();
                      })
                      .child(
                        div()
                          .w(140)
                          .flex_none()
                          .text_size(12)
                          .font_medium()
                          .text_color(t.foreground)
                          .child(isRewriteChoice ? REWRITE_CHOICE_LABEL : slot.label),
                      )
                      // "Same as the agent" names no agent, so it gets no agent's mark.
                      .when(!isRewriteChoice || slot.pinned, (el) =>
                        el.child(harnessMark(slot.harness, 13, t, this.availableHarnesses)),
                      )
                      .child(
                        div()
                          .flex_1()
                          .min_w(0)
                          .truncate()
                          .text_size(11.5)
                          .text_color(t.muted)
                          .child(
                            isRewriteChoice
                              ? rewriteChoiceText(slot, this.availableHarnesses)
                              : slot.pinned
                                ? `${slot.model?.label ?? slot.pinValue} (pinned)`
                                : `Auto → ${slot.model?.label ?? "Best fit"}`,
                          ),
                      )
                      .child(svg(modIcon("chevron-down")).size(11).flex_none().text_color(t.dim)),
                  )
                  .when(isOpen, (el) =>
                    el.child(
                      h_flex()
                        .flex_wrap()
                        .gap(5)
                        .px(10)
                        .pb(10)
                        .pt(4)
                        .border_t(1)
                        .border_color(t.border)
                        .children(
                          choices.map((ch) => {
                            const selected = (this.config.slots?.[slot.id] || "auto") === ch.value;
                            return h_flex()
                              .id(`zs-slot-pick-${slot.id}-${ch.value}`)
                              .h(24)
                              .px(8)
                              .gap(5)
                              .items_center()
                              .rounded(5)
                              .border_1()
                              .border_color(selected ? t.accent : t.border)
                              .bg(selected ? t.selected : t.raised)
                              .text_size(11)
                              .text_color(selected ? t.foreground : t.muted)
                              .cursor_pointer()
                              .hover((s) => s.bg(t.hover).text_color(t.foreground))
                              .on_mouse_down("left", stop)
                              .on_click((_e, cx) => {
                                this.expandedSlot = null;
                                this.updateConfigPatch({ slots: { [slot.id]: ch.value } }, cx);
                              })
                              .child(ch.label);
                          }),
                        ),
                    ),
                  );
              }),
            ),
          div()
            .text_size(11)
            .text_color(t.dim)
            .child(`Add your own models in ~/.config/herdr-app/${CONFIG_FILENAME} ("extraModels" / "slots").`),
        ]),
      )
      .child(
        card("zs-card-engine", "Routing (on this computer, or with Jev)", [
          h_flex()
            .gap(10)
            .items_center()
            .child(
              div()
                .size(8)
                .rounded_full()
                .flex_none()
                .bg(jevOn ? t.done : t.accent),
            )
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(2)
                .child(
                  div()
                    .text_size(12.5)
                    .font_medium()
                    .text_color(t.foreground)
                    .child(
                      jevOn ? `Jev is on (${this.jevKeyStatus.source})` : "Routing on this computer. No key needed.",
                    ),
                )
                .child(
                  div()
                    .text_size(11.5)
                    .text_color(t.muted)
                    .child(
                      jevOn
                        ? "Jev routes your text, and checks rewrites when a task is large or unclear."
                        : this.jevKeyStatus.available
                          ? "A TypeSafe key was found. Routing stays local until you turn Jev on."
                          : this.jevLapsed
                            ? "Jev was switched off: no TypeSafe key was found. Add TYPESAFE_API_KEY, then turn it on here again."
                            : "Add TYPESAFE_API_KEY to be able to turn Jev on.",
                    ),
                ),
            )
            .when(this.jevKeyStatus.available, (el) =>
              el.child(
                togglePill("zs-toggle-jev", jevOn, jevOn ? "Jev On" : "Jev Paused", (_e, cx) =>
                  this.updateConfigPatch(cloudRoutingPatch(!jevOn), cx),
                ),
              ),
            ),
          div().id("zs-jev-notice").text_size(11.5).text_color(t.muted).child(CLOUD_ROUTING_NOTICE),
          h_flex()
            .gap(8)
            .items_center()
            .p(8)
            .rounded(6)
            .bg(t.background)
            .border_1()
            .border_color(t.border)
            .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(setupSnippet))
            .child(
              h_flex()
                .id("zs-copy-snippet")
                .h(24)
                .px(8)
                .gap(5)
                .flex_none()
                .items_center()
                .rounded(5)
                .border_1()
                .border_color(t.input)
                .bg(t.raised)
                .text_size(11)
                .text_color(t.foreground)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => {
                  try {
                    cx.write_to_clipboard(setupSnippet);
                    this.copiedSnippet = true;
                    cx.notify();
                    cx.timer.after(1800, (cx) => {
                      this.copiedSnippet = false;
                      cx.notify();
                    });
                  } catch {}
                })
                .child(svg(modIcon("copy")).size(11).flex_none())
                .child(this.copiedSnippet ? "Copied" : "Copy"),
            )
            .child(
              h_flex()
                .id("zs-test-jev")
                .h(24)
                .px(9)
                .gap(5)
                .flex_none()
                .items_center()
                .rounded(5)
                .border_1()
                .border_color(t.input)
                .bg(t.raised)
                .text_size(11)
                .font_medium()
                .text_color(t.foreground)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => this.runJevTest(cx))
                .child(this.jevTesting ? "Testing…" : "Test Jev"),
            ),
          ...(this.jevTestResult
            ? [
                div()
                  .text_size(11.5)
                  .text_color(this.jevTestResult.ok ? t.done : t.blocked)
                  .child(
                    this.jevTestResult.ok
                      ? `Connected to ${this.jevTestResult.model} in ${this.jevTestResult.latencyMs}ms (${this.jevTestResult.source}).`
                      : this.jevTestResult.error,
                  ),
              ]
            : []),
          ...this.renderExtraDecisionProviders(t, togglePill),
        ]),
      )
      .child(card("zs-card-learning", LEARN_CARD.title, this.learningRows(t, togglePill)))
      .child(
        card("zs-card-defaults", "Launch Defaults & Safety", [
          h_flex()
            .gap(10)
            .items_center()
            .justify_between()
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(1)
                .child(div().text_size(12).font_medium().text_color(t.foreground).child("Default mode"))
                .child(div().text_size(11).text_color(t.dim).child(settingsModeNote(this.config.defaultLaunchMode))),
            )
            .child(
              h_flex()
                .p(2)
                .gap(2)
                .rounded(7)
                .bg(t.background)
                .border_1()
                .border_color(t.border)
                .children(
                  LAUNCH_MODES.map((m) => {
                    const active = this.config.defaultLaunchMode === m.id;
                    const needsKey = m.id === "jev_qa" && !cloudRoutingOn(this.config, this.jevKeyStatus);
                    return h_flex()
                      .id(`zs-def-mode-${m.id}`)
                      .h(24)
                      .px(8)
                      .items_center()
                      .rounded(5)
                      .text_size(11.5)
                      .cursor_pointer()
                      .when(active, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
                      .when(!active, (el) =>
                        el.text_color(needsKey ? t.dim : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)),
                      )
                      .tooltip(
                        needsKey ? "Needs a TypeSafe key and Jev turned on. Until then it runs as Translate" : m.desc,
                      )
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => this.updateConfigPatch({ defaultLaunchMode: m.id }, cx))
                      .child(/** @type {Record<string, string>} */ (SETTINGS_MODE_LABELS)[m.id] ?? m.short);
                  }),
                ),
            ),
          h_flex()
            .gap(10)
            .items_center()
            .justify_between()
            .child(
              v_flex()
                .gap(1)
                .child(div().text_size(12).font_medium().text_color(t.foreground).child("Tab Focus on Launch"))
                .child(
                  div()
                    .text_size(11)
                    .text_color(t.dim)
                    .child("Go to the new tab when it opens, or leave it in the background."),
                ),
            )
            .child(
              togglePill(
                "zs-toggle-focus",
                this.config.focusOnLaunch,
                this.config.focusOnLaunch ? "Focus Tab" : "Background",
                (_e, cx) => this.updateConfigPatch({ focusOnLaunch: !this.config.focusOnLaunch }, cx),
              ),
            ),
          h_flex()
            .gap(10)
            .items_center()
            .justify_between()
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(1)
                .child(
                  div()
                    .text_size(12)
                    .font_medium()
                    .text_color(t.foreground)
                    .child("Skip Permission Prompts (Opt-in YOLO)"),
                )
                .child(div().text_size(11).text_color(t.dim).child(permissionSwitch.note)),
            )
            .child(
              togglePill("zs-toggle-yolo", this.config.yolo, permissionSwitch.label, (_e, cx) =>
                this.updateConfigPatch({ yolo: !this.config.yolo }, cx),
              ),
            ),
          this.rewriteImagesRow(t),
        ]),
      )
      .child(card("zs-card-save", "Save without launching", this.saveCardRows(t)))
      .child(card("zs-card-quota", "Quota & Rate Limits", this.renderQuotaCardRows(t, togglePill)));
  }

  /**
   * Which rewrite may see attached pictures, with what that means for them.
   * @param {any} t the theme
   */
  rewriteImagesRow(t) {
    const windows = win()?.platform === "windows";
    return v_flex()
      .id("zs-rewrite-images-mode")
      .gap(6)
      .child(div().text_size(12).font_medium().text_color(t.foreground).child("Send attached pictures to the rewrite"))
      .child(
        smallText(
          t,
          windows ? `On Windows no picture goes to the rewrite yet. ${IMAGES_DISCLOSURE}` : IMAGES_DISCLOSURE,
        ),
      )
      .child(
        h_flex()
          .p(2)
          .gap(2)
          .rounded(7)
          .bg(t.background)
          .border_1()
          .border_color(t.border)
          .children(
            IMAGES_MODES.map(({ id, label }) => {
              const active = this.config.rewriteImages === id;
              return h_flex()
                .id(`zs-rewrite-images-${id}`)
                .h(24)
                .px(8)
                .tab_index(0)
                .items_center()
                .rounded(5)
                .text_size(11.5)
                .cursor_pointer()
                .text_color(active ? t.foreground : t.muted)
                .when(active, /** @param {any} el */ (el) => el.bg(t.selected).font_semibold())
                .hover(/** @param {any} s */ (s) => s.bg(t.hover).text_color(t.foreground))
                .on_mouse_down("left", stop)
                .on_click(/** @type {(event: any, cx: any) => void} */ ((_e, cx) => this.setRewriteImages(id, cx)))
                .child(label);
            }),
          ),
      );
  }

  /**
   * The rows of the "Save without launching" card: where a saved draft goes now, and how to change it.
   * @param {any} t the theme
   * @returns {any[]}
   */
  saveCardRows(t) {
    const { saveCommand, saveCommandInvalid } = this.config;
    const blocked = this.learningBlockedByDamage || saveCommandInvalid;
    const now = !this.settingsRead
      ? "Reading your settings file..."
      : this.learningBlockedByDamage
        ? `Your settings file could not be read, so nothing is saved. Repair or remove ${CONFIG_FILENAME}, then open ${DISPLAY_NAME} again.`
        : saveCommandInvalid
          ? "The save command in your settings file cannot be used, so nothing is saved. Apply a new one, or use notes.md."
          : saveCommand.length > 0
            ? `Saves with: ${formatSaveCommand(saveCommand)}`
            : `Built-in notes file (${DATA_SUBDIR}/${NOTES_FILENAME})`;
    return [
      smallText(t, now, blocked ? t.blocked : t.foreground).id("zs-save-destination"),
      smallText(
        t,
        "The bookmark button keeps your draft without starting an agent or sending it anywhere. To use a program of your own, enter it with its arguments. {text} stands for the draft.",
      ),
      ...(this.saveCommandInput
        ? [
            h_flex()
              .gap(8)
              .items_center()
              .child(
                div()
                  .id("zs-save-command-input")
                  .flex_1()
                  .min_w(0)
                  .h(28)
                  .px(8)
                  .rounded(6)
                  .border_1()
                  .border_color(t.input)
                  .bg(t.background)
                  .child(Input.new(this.saveCommandInput).w_full().h_full().text_size(12).text_color(t.foreground)),
              )
              .child(smallButton(t, "zs-save-command-apply", "Apply", (cx) => this.applySaveCommand(cx)))
              .child(smallButton(t, "zs-save-command-clear", `Use ${NOTES_FILENAME}`, (cx) => this.useNotesFile(cx))),
          ]
        : []),
      ...(this.saveCommandProblem
        ? [smallText(t, this.saveCommandProblem, t.blocked).id("zs-save-command-problem")]
        : []),
    ];
  }

  /**
   * Cloudflare Workers AI Clef, Ollama Local Clef, and priority order inside the Routing card.
   * @param {any} t the theme
   * @param {(id: string, on: boolean, label: string, onClick: (event: any, cx: any) => void) => any} togglePill
   */
  renderExtraDecisionProviders(t, togglePill) {
    const cfStatus = this.providerStatus?.cloudflare;
    const cfOn =
      this.config.cloudflareEnabled === true && this.config.cloudflareConsent === true && cfStatus?.available;
    const olStatus = this.providerStatus?.ollama;
    const olOn =
      this.config.ollamaEnabled === true &&
      Boolean(this.config.ollamaOrigin) &&
      olStatus?.available === true &&
      olStatus?.origin === this.config.ollamaOrigin;
    const olOrigin = olStatus?.origin || this.config.ollamaOrigin || DEFAULT_OLLAMA_ORIGIN;
    const olSnippet = recommendedOllamaPullCommand({
      platform: win()?.platform ?? "",
      configuredModel: this.config.ollamaModel,
    });
    const cfTest = this.providerTestResults?.cloudflare ?? null;
    const olTest = this.providerTestResults?.ollama ?? null;
    const order = normalizeDecisionOrder(this.config.decisionOrder);
    const activeChain = this.activeDecisionChain();
    const cfClefModel = CLOUDFLARE_MODELS[0];
    const cfFlashModel = CLOUDFLARE_MODELS[1];

    const ollamaModelChoices = [
      { id: "auto", label: "Auto", key: "auto" },
      { id: OLLAMA_KNOWN_MODELS[0], label: "9B mxfp8", key: "mxfp8" },
      { id: OLLAMA_KNOWN_MODELS[1], label: "9B q8", key: "q8" },
      { id: OLLAMA_KNOWN_MODELS[2], label: "9B", key: "9b" },
    ];

    return [
      div().h(1).w_full().bg(t.border),
      // ---- Ollama Local Clef (free on-device) ----
      h_flex()
        .gap(10)
        .items_center()
        .child(
          div()
            .size(8)
            .rounded_full()
            .flex_none()
            .bg(olOn ? t.done : t.dim),
        )
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(2)
            .child(
              div()
                .text_size(12.5)
                .font_medium()
                .text_color(t.foreground)
                .child(
                  olOn
                    ? `${olStatus?.loopback === false ? "Remote" : "Local"} Clef via Ollama is on (${olStatus?.model ?? this.config.ollamaModel})`
                    : olStatus?.loopback === false
                      ? "Remote Clef via Ollama (optional)"
                      : "Free local Clef via Ollama (optional)",
                ),
            )
            .child(
              div()
                .text_size(11.5)
                .text_color(t.muted)
                .child(
                  olOn
                    ? `Pinned to ${this.config.ollamaOrigin}. No API key needed.`
                    : this.ollamaLapsed
                      ? "Ollama Clef was switched off because your Ollama address changed. Turn it on again to confirm."
                      : olStatus?.checked && olStatus?.available
                        ? `Found ${olStatus.model} on ${olOrigin}. Stays off until you turn it on.`
                        : "Run Clef Flash on-device via Ollama 0.40.1+ for free calibrated routing.",
                ),
            ),
        )
        .child(
          togglePill(
            "zs-toggle-ollama",
            olOn,
            this.providerTesting === "ollama"
              ? "Checking…"
              : olOn
                ? olStatus?.loopback === false
                  ? "Remote Clef On"
                  : "Local Clef On"
                : olStatus?.loopback === false
                  ? "Use Remote Clef"
                  : "Use Local Clef",
            (_e, cx) => this.toggleOllamaRouting(cx),
          ),
        ),
      div()
        .id("zs-ollama-notice")
        .text_size(11.5)
        .text_color(t.muted)
        .child(ollamaRoutingNotice(olOrigin, olStatus?.loopback !== false)),
      div().id("zs-ollama-requirements").text_size(11).text_color(t.dim).child(OLLAMA_REQUIREMENTS_NOTE),
      h_flex()
        .gap(6)
        .items_center()
        .flex_wrap()
        .child(div().text_size(11).text_color(t.dim).child("Model:"))
        .children(
          ollamaModelChoices.map((m) => {
            const active = (this.config.ollamaModel || "auto") === m.id;
            return h_flex()
              .id(`zs-ollama-model-${m.key}`)
              .h(22)
              .px(8)
              .items_center()
              .rounded(5)
              .border_1()
              .border_color(active ? t.accent : t.border)
              .bg(active ? t.selected : t.raised)
              .text_size(11)
              .text_color(active ? t.foreground : t.muted)
              .cursor_pointer()
              .hover((/** @type {any} */ s) => s.bg(t.hover).text_color(t.foreground))
              .on_mouse_down("left", stop)
              .on_click((/** @type {any} */ _e, /** @type {any} */ cx) =>
                this.updateConfigPatch({ ollamaModel: m.id }, cx),
              )
              .child(m.label);
          }),
        ),
      h_flex()
        .gap(8)
        .items_center()
        .p(8)
        .rounded(6)
        .bg(t.background)
        .border_1()
        .border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(olSnippet))
        .child(
          h_flex()
            .id("zs-copy-ollama")
            .h(24)
            .px(8)
            .gap(5)
            .flex_none()
            .items_center()
            .rounded(5)
            .border_1()
            .border_color(t.input)
            .bg(t.raised)
            .text_size(11)
            .text_color(t.foreground)
            .cursor_pointer()
            .hover((/** @type {any} */ s) => s.bg(t.hover))
            .on_mouse_down("left", stop)
            .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => {
              try {
                cx.write_to_clipboard(olSnippet);
                this.copiedOllamaSnippet = true;
                cx.notify();
                cx.timer.after(1800, (/** @type {any} */ cx) => {
                  this.copiedOllamaSnippet = false;
                  cx.notify();
                });
              } catch {}
            })
            .child(svg(modIcon("copy")).size(11).flex_none())
            .child(this.copiedOllamaSnippet ? "Copied" : "Copy"),
        )
        .child(
          h_flex()
            .id("zs-test-ollama")
            .h(24)
            .px(9)
            .flex_none()
            .items_center()
            .rounded(5)
            .border_1()
            .border_color(t.input)
            .bg(t.raised)
            .text_size(11)
            .font_medium()
            .text_color(t.foreground)
            .cursor_pointer()
            .hover((/** @type {any} */ s) => s.bg(t.hover))
            .on_mouse_down("left", stop)
            .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => this.runProviderTest("ollama", cx))
            .child(this.providerTesting === "ollama" ? "Testing…" : "Test Ollama"),
        ),
      ...(olTest
        ? [
            div()
              .id("zs-ollama-test-result")
              .text_size(11.5)
              .text_color(olTest.ok ? t.done : t.blocked)
              .child(olTest.ok ? `Connected to ${olTest.model} in ${olTest.latencyMs}ms.` : olTest.error),
          ]
        : []),
      div().h(1).w_full().bg(t.border),
      // ---- Cloudflare Workers AI Clef (cloud opt-in) ----
      h_flex()
        .gap(10)
        .items_center()
        .child(
          div()
            .size(8)
            .rounded_full()
            .flex_none()
            .bg(cfOn ? t.done : t.dim),
        )
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(2)
            .child(
              div()
                .text_size(12.5)
                .font_medium()
                .text_color(t.foreground)
                .child(cfOn ? `Cloudflare Clef is on (${cfStatus?.source})` : "Cloudflare Workers AI Clef (optional)"),
            )
            .child(
              div()
                .text_size(11.5)
                .text_color(t.muted)
                .child(
                  cfOn
                    ? `Using ${this.config.cloudflareModel === cfFlashModel ? "Clef Flash" : "Clef"}.`
                    : cfStatus?.available
                      ? "Cloudflare credentials were found. Routing stays local until you turn Clef on."
                      : this.cloudflareLapsed
                        ? "Cloudflare Clef was switched off: credentials were not found. Add CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, then turn it on again."
                        : "Add CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID to use Cloudflare Clef.",
                ),
            ),
        )
        .when(Boolean(cfStatus?.available), (/** @type {any} */ el) =>
          el.child(
            togglePill("zs-toggle-cloudflare", Boolean(cfOn), cfOn ? "Clef On" : "Clef Paused", (_e, cx) =>
              this.updateConfigPatch(cloudflareRoutingPatch(!cfOn), cx),
            ),
          ),
        ),
      div().id("zs-cloudflare-notice").text_size(11.5).text_color(t.muted).child(CLOUDFLARE_ROUTING_NOTICE),
      h_flex()
        .gap(6)
        .items_center()
        .child(div().text_size(11).text_color(t.dim).child("Model:"))
        .child(
          h_flex()
            .id("zs-cf-model-clef")
            .h(22)
            .px(8)
            .items_center()
            .rounded(5)
            .border_1()
            .border_color(this.config.cloudflareModel === cfClefModel ? t.accent : t.border)
            .bg(this.config.cloudflareModel === cfClefModel ? t.selected : t.raised)
            .text_size(11)
            .text_color(this.config.cloudflareModel === cfClefModel ? t.foreground : t.muted)
            .cursor_pointer()
            .on_mouse_down("left", stop)
            .on_click((/** @type {any} */ _e, /** @type {any} */ cx) =>
              this.updateConfigPatch({ cloudflareModel: cfClefModel }, cx),
            )
            .child("Clef (best quality)"),
        )
        .child(
          h_flex()
            .id("zs-cf-model-clef-flash")
            .h(22)
            .px(8)
            .items_center()
            .rounded(5)
            .border_1()
            .border_color(this.config.cloudflareModel === cfFlashModel ? t.accent : t.border)
            .bg(this.config.cloudflareModel === cfFlashModel ? t.selected : t.raised)
            .text_size(11)
            .text_color(this.config.cloudflareModel === cfFlashModel ? t.foreground : t.muted)
            .cursor_pointer()
            .on_mouse_down("left", stop)
            .on_click((/** @type {any} */ _e, /** @type {any} */ cx) =>
              this.updateConfigPatch({ cloudflareModel: cfFlashModel }, cx),
            )
            .child("Clef Flash (fastest)"),
        )
        .child(div().flex_1())
        .child(
          h_flex()
            .id("zs-test-cloudflare")
            .h(24)
            .px(9)
            .flex_none()
            .items_center()
            .rounded(5)
            .border_1()
            .border_color(t.input)
            .bg(t.raised)
            .text_size(11)
            .font_medium()
            .text_color(t.foreground)
            .cursor_pointer()
            .hover((/** @type {any} */ s) => s.bg(t.hover))
            .on_mouse_down("left", stop)
            .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => this.runProviderTest("cloudflare", cx))
            .child(this.providerTesting === "cloudflare" ? "Testing…" : "Test Cloudflare"),
        ),
      ...(cfTest
        ? [
            div()
              .id("zs-cloudflare-test-result")
              .text_size(11.5)
              .text_color(cfTest.ok ? t.done : t.blocked)
              .child(
                cfTest.ok ? `Connected to ${cfTest.model} in ${cfTest.latencyMs}ms (${cfTest.source}).` : cfTest.error,
              ),
          ]
        : []),
      div().h(1).w_full().bg(t.border),
      // ---- Provider priority order ----
      v_flex()
        .gap(5)
        .child(div().text_size(11.5).font_medium().text_color(t.foreground).child("Router priority order"))
        .child(
          div()
            .text_size(11)
            .text_color(t.dim)
            .child(
              "Enabled routers run in this order, falling back to the built-in local router if none answer in time.",
            ),
        )
        .children(
          order.map((id, idx) => {
            const meta = DECISION_PROVIDERS[id];
            const isActive = activeChain.some((target) => target.provider === id);
            return h_flex()
              .id(`zs-prov-row-${id}`)
              .h(28)
              .px(8)
              .gap(8)
              .items_center()
              .rounded(5)
              .bg(t.background)
              .border_1()
              .border_color(t.border)
              .child(
                div()
                  .size(6)
                  .rounded_full()
                  .bg(isActive ? t.done : t.dim),
              )
              .child(
                div()
                  .text_size(11.5)
                  .text_color(isActive ? t.foreground : t.muted)
                  .child(`${idx + 1}. ${meta.label}`),
              )
              .child(div().flex_1())
              .when(idx > 0, (/** @type {any} */ el) =>
                el.child(
                  h_flex()
                    .id(`zs-prov-up-${id}`)
                    .h(20)
                    .px(6)
                    .items_center()
                    .rounded(4)
                    .border_1()
                    .border_color(t.input)
                    .bg(t.raised)
                    .text_size(10.5)
                    .text_color(t.foreground)
                    .cursor_pointer()
                    .on_mouse_down("left", stop)
                    .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => this.moveDecisionProvider(id, -1, cx))
                    .child("Up"),
                ),
              )
              .when(idx < order.length - 1, (/** @type {any} */ el) =>
                el.child(
                  h_flex()
                    .id(`zs-prov-down-${id}`)
                    .h(20)
                    .px(6)
                    .items_center()
                    .rounded(4)
                    .border_1()
                    .border_color(t.input)
                    .bg(t.raised)
                    .text_size(10.5)
                    .text_color(t.foreground)
                    .cursor_pointer()
                    .on_mouse_down("left", stop)
                    .on_click((/** @type {any} */ _e, /** @type {any} */ cx) => this.moveDecisionProvider(id, 1, cx))
                    .child("Down"),
                ),
              );
          }),
        ),
    ];
  }

  /**
   * Rows for the Quota & Rate Limits card in Settings.
   * @param {any} t the theme
   * @param {(id: string, on: boolean, label: string, onClick: (event: any, cx: any) => void) => any} togglePill
   */
  renderQuotaCardRows(t, togglePill) {
    if (win()?.platform === "windows") {
      return [smallText(t, "Live usage checks are available on macOS and Linux.", t.muted)];
    }
    const reserveChoices = [0, 15, 25, 35];
    return [
      h_flex()
        .gap(10)
        .items_center()
        .justify_between()
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(1)
            .child(div().text_size(12).font_medium().text_color(t.foreground).child("Live usage checks"))
            .child(
              div()
                .text_size(11)
                .text_color(t.dim)
                .child(
                  "Reads subscription usage for signed-in Claude, Antigravity, and Codex sessions. Stored in memory only.",
                ),
            ),
        )
        .child(
          togglePill(
            "zs-toggle-quota-enabled",
            this.config.quotaEnabled,
            this.config.quotaEnabled ? "On" : "Off",
            (_e, cx) => this.updateConfigPatch({ quotaEnabled: !this.config.quotaEnabled }, cx),
          ),
        ),
      h_flex()
        .gap(10)
        .items_center()
        .justify_between()
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(1)
            .child(div().text_size(12).font_medium().text_color(t.foreground).child("Interactive reserve"))
            .child(
              div()
                .text_size(11)
                .text_color(t.dim)
                .child("Keep this share of quota free for your own chats; tapers down near reset."),
            ),
        )
        .child(
          h_flex()
            .p(2)
            .gap(2)
            .rounded(7)
            .bg(t.background)
            .border_1()
            .border_color(t.border)
            .children(
              reserveChoices.map((pct) => {
                const active = this.config.quotaReservePct === pct;
                return h_flex()
                  .id(`zs-quota-reserve-${pct}`)
                  .h(24)
                  .px(8)
                  .items_center()
                  .rounded(5)
                  .text_size(11.5)
                  .cursor_pointer()
                  .when(active, (/** @type {any} */ el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
                  .when(!active, (/** @type {any} */ el) =>
                    el.text_color(t.muted).hover((/** @type {any} */ s) => s.bg(t.hover).text_color(t.foreground)),
                  )
                  .on_mouse_down("left", stop)
                  .on_click((/** @type {any} */ _e, /** @type {any} */ cx) =>
                    this.updateConfigPatch({ quotaReservePct: pct }, cx),
                  )
                  .child(`${pct}%`);
              }),
            ),
        ),
      h_flex()
        .gap(10)
        .items_center()
        .justify_between()
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(1)
            .child(div().text_size(12).font_medium().text_color(t.foreground).child("Auto-switch near limits"))
            .child(
              div().id("zs-quota-autoswitch-notice").text_size(11).text_color(t.dim).child(QUOTA_AUTOSWITCH_NOTICE),
            ),
        )
        .child(
          togglePill(
            "zs-toggle-quota-autoswitch",
            this.config.quotaAutoSwitch,
            this.config.quotaAutoSwitch ? "On" : "Off",
            (_e, cx) =>
              this.updateConfigPatch(
                {
                  quotaAutoSwitch: !this.config.quotaAutoSwitch,
                  quotaRules: QUOTA_RULES_VERSION,
                  quotaNoticeShown: true,
                },
                cx,
              ),
          ),
        ),
      h_flex()
        .gap(10)
        .items_center()
        .justify_between()
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(1)
            .child(div().text_size(12).font_medium().text_color(t.foreground).child("Pace effort when headroom is low"))
            .child(
              div()
                .text_size(11)
                .text_color(t.dim)
                .child(
                  "Steps built-in thinking effort down one notch when an agent runs low. Never overrides your pick.",
                ),
            ),
        )
        .child(
          togglePill(
            "zs-toggle-quota-pace",
            this.config.quotaPaceEffort,
            this.config.quotaPaceEffort ? "On" : "Off",
            (_e, cx) => this.updateConfigPatch({ quotaPaceEffort: !this.config.quotaPaceEffort }, cx),
          ),
        ),
    ];
  }

  /**
   * The rows of the Learning card.
   * @param {any} t the theme
   * @param {(id: string, on: boolean, label: string, onClick: (event: any, cx: any) => void) => any} togglePill
   * @returns {any[]}
   */
  learningRows(t, togglePill) {
    const { store } = this.learned;
    const { card } = this;
    const { why } = this.learning;
    if (why === "damaged") return [smallText(t, LEARN_DAMAGED_NOTE, t.foreground).id("zs-learn-damaged")];
    // A switch the person has on is never called off, also while nothing learned can be used.
    const anyOn = this.config.learnPlaces || this.config.learnHabits;
    const rows = learnCardNotes({ why, read: this.learned })
      .filter((note) => !anyOn || note !== LEARN_CARD.off)
      .map((note) => smallText(t, note, t.foreground));
    if (why === "windows") return rows;
    rows.unshift(smallText(t, LEARN_CARD.privacy, t.muted).id("zs-learn-privacy"));
    const today = dayStamp(Date.now()) ?? "";

    /**
     * @param {"places" | "habits"} which
     * @param {string} label
     * @param {string} text
     */
    const switchRow = (which, label, text) => {
      const on = this.switchedOn(which);
      const words = v_flex()
        .flex_1()
        .min_w(0)
        .gap(1)
        .child(div().text_size(12).font_medium().text_color(t.foreground).child(label))
        .child(smallText(t, text));
      if (which === "habits" && !on) words.child(smallText(t, LEARN_CARD.habitsOff, t.muted));
      return h_flex()
        .gap(10)
        .items_center()
        .justify_between()
        .child(words)
        .child(
          togglePill(`zs-learn-${which}`, on, on ? "On" : "Off", (_e, cx) => this.toggleLearning(which, cx)).tab_index(
            0,
          ),
        );
    };
    /**
     * @param {string} id
     * @param {string} text
     * @param {any[]} buttons
     */
    const question = (id, text, buttons) =>
      v_flex()
        .id(id)
        .w_full()
        .p(8)
        .gap(6)
        .rounded(6)
        .bg(t.background)
        .border_1()
        .border_color(t.accent)
        .child(smallText(t, text, t.foreground))
        .child(h_flex().gap(8).children(buttons));
    rows.push(switchRow("places", "Places", LEARN_CARD.places));
    if (this.config.learnPlaces) {
      rows.push(
        h_flex().child(smallButton(t, "zs-learn-add-folder", LEARN_CARD.addFolder, (cx) => this.addFolder(cx))),
      );
    }
    rows.push(switchRow("habits", "Habits", LEARN_CARD.habits));
    if (this.config.learnHabits) rows.push(...this.defaultAgentRow(t));

    if (card.message)
      rows.push(smallText(t, card.message, card.failed ? t.blocked : t.foreground).id("zs-learn-message"));

    const habits = habitRows(store, today, {
      agent: (id) => cleanLabel(harnessById(id, this.availableHarnesses).short, 40),
      model: (id) => cleanLabel(modelById(id, this.config.extraModels, this.discoveredModels)?.short ?? id, 60),
    });
    if (store.places.length > 0) rows.push(...this.placeList(t));
    if (habits.length > 0) rows.push(...this.habitList(t, habits));
    if (store.blocked.length > 0) rows.push(...this.neverList(t));

    // There is something to remove when the file was found, whatever is in it, or when it was not
    // looked at although the settings speak of one.
    const found = this.learnedSeen && this.learned.reason !== "absent";
    const unseen = this.config.learnStamp && !this.learnedSeen && (this.learnedLoaded || !yesMayCount(this.config));
    if (card.ask?.kind === "forget") {
      rows.push(
        question("zs-learn-ask-forget", forgetQuestion(store, today, this.config.learnStart), [
          smallButton(t, "zs-learn-forget-yes", LEARN_CARD.forget, (cx) => this.forgetEverything(cx)),
          smallButton(t, "zs-learn-forget-no", "Cancel", (cx) => {
            this.card.ask = null;
            cx.notify();
          }),
        ]),
      );
    } else if (found || unseen || anyOn) {
      rows.push(
        h_flex().child(
          smallButton(t, "zs-learn-forget", LEARN_CARD.forget, (cx) => {
            this.card.ask = { kind: "forget" };
            cx.notify();
          }),
        ),
      );
    }
    return rows;
  }

  /**
   * The agent Auto starts from until habits form. ZeroShot's own choice stands unless the person
   * picks one, so there is nothing to answer here.
   * @param {any} t the theme
   * @returns {any[]}
   */
  defaultAgentRow(t) {
    const pool = filterRoutableHarnesses(this.availableHarnesses, this.authMap, { authBypass: this.config.authBypass });
    const chosen = this.config.learnStart ?? LEARN_START_BUILTIN;
    const choices = startChoices(pool.hasUsableRoutable ? pool.routable.map((h) => h.id) : [], chosen);
    if (choices.length === 0) return [];
    /**
     * @param {string} id
     * @param {string} label
     */
    const pill = (id, label) => {
      const button = smallButton(t, `zs-learn-start-${id}`, label, (cx) => {
        this.saveLearnSettings({ learnStart: id }, cx);
      });
      return id === chosen ? button.border_color(t.accent).bg(t.selected) : button.text_color(t.muted);
    };
    return [
      smallText(t, LEARN_CARD.defaultAgent, t.foreground),
      h_flex()
        .flex_wrap()
        .gap(6)
        .children([
          pill(LEARN_START_BUILTIN, LEARN_CARD.defaultAgentBuiltin),
          ...choices.map(({ id, usable }) => {
            const name = cleanLabel(harnessById(id, this.availableHarnesses).label, 40);
            return pill(id, usable ? name : `${name} (not available)`);
          }),
        ]),
    ];
  }

  /**
   * The button that folds a list, or that draws more of it.
   * @param {any} t the theme
   * @param {string} id
   * @param {{ all: string, name: string }} says what is in it, with the number, and what it is called
   * @param {number} total
   * @param {number} shown
   * @param {(rows: number, cx: any) => void} set
   */
  foldButtons(t, id, says, total, shown, set) {
    const label = shown > 0 ? `Hide ${says.name}` : `Show ${says.all}`;
    const buttons = [smallButton(t, id, label, (cx) => set(shown > 0 ? 0 : LEARN_ROWS, cx))];
    if (shown > 0 && shown < total) {
      const more = Math.min(LEARN_ROWS, total - shown);
      buttons.push(smallButton(t, `${id}-more`, `Show ${more} more`, (cx) => set(shown + LEARN_ROWS, cx)));
    }
    return h_flex().gap(8).children(buttons);
  }

  /**
   * @param {any} t the theme
   * @returns {any[]}
   */
  placeList(t) {
    const { store } = this.learned;
    const { card } = this;
    const today = dayStamp(Date.now()) ?? "";
    const known = { places: store.places, home: this.realHome, today, missing: card.missing };
    const lines = store.places.slice(0, card.places).flatMap((place, at) => {
      const row = placeRow(place, known);
      const open = card.openPlace === place.path;
      const line = listRow(t, `zs-learn-place-${at}`, (cx) => this.openPlaceRow(place.path, cx))
        .child(div().min_w(0).truncate().text_size(12).text_color(t.foreground).child(row.title))
        .children(row.marks.map((mark) => div().flex_none().text_size(10.5).text_color(t.working).child(mark)))
        .child(div().flex_1())
        .child(svg(modIcon("chevron-down")).size(11).flex_none().text_color(t.dim));
      return open ? [line, this.placeDetails(t, place, at, row.canTick)] : [line];
    });
    const says = { all: countOf(store.places.length, "place"), name: "places" };
    const fold = this.foldButtons(t, "zs-learn-places-fold", says, store.places.length, card.places, (rows, cx) =>
      this.unfoldPlaces(rows, cx),
    );
    return lines.length > 0 ? [fold, v_flex().gap(2).children(lines)] : [fold];
  }

  /**
   * An opened place: its full path, its nicknames, and what can be done with it.
   * @param {any} t the theme
   * @param {LearnedPlace} place
   * @param {number} at its row
   * @param {boolean} canTick
   */
  placeDetails(t, place, at, canTick) {
    const today = dayStamp(Date.now()) ?? "";
    const buttons = [
      smallButton(t, "zs-learn-place-remove", "Remove", (cx) =>
        this.changeRow((had) => removePlace(had, place.path), cx),
      ),
      smallButton(t, "zs-learn-place-never", "Never use", (cx) =>
        this.inCard(cx, async (cx) => {
          let full = false;
          await this.changeInCard((store) => {
            const done = neverUsePlace(store, place.path);
            full = done.why === "full";
            return done.store;
          }, cx);
          if (full) this.tellCard(`It keeps at most ${LEARN_LIMITS.maxBlocked} folders you said never to use.`, cx);
        }),
      ),
    ];
    if (canTick) {
      buttons.unshift(
        smallButton(t, "zs-learn-place-tick", "Tick it, Auto may use it", (cx) =>
          this.changeRow((had) => learnPlaceFromTick(had, place.path, today), cx),
        ),
      );
    }
    const names = place.nicknames.map((nickname, n) =>
      smallButton(t, `zs-learn-nickname-${n}`, `${cleanLabel(nickname)} \u00d7`, (cx) =>
        this.changeRow((had) => removeNickname(had, place.path, nickname), cx),
      ).tooltip("Remove this nickname"),
    );
    const details = v_flex()
      .id(`zs-learn-place-open-${at}`)
      .w_full()
      .px(10)
      .pb(8)
      .gap(6)
      .child(smallText(t, cleanLabel(tilde(place.path))));
    if (names.length > 0) details.child(h_flex().flex_wrap().gap(6).children(names));
    if (this.nicknameInput) {
      details.child(
        h_flex()
          .gap(8)
          .items_center()
          .child(
            div()
              .id("zs-learn-nickname-box")
              .w(220)
              .h(28)
              .px(8)
              .rounded(6)
              .border_1()
              .border_color(t.input)
              .bg(t.background)
              .child(Input.new(this.nicknameInput).w_full().h_full().text_size(12).text_color(t.foreground)),
          )
          .child(smallButton(t, "zs-learn-nickname-add", "Add nickname", (cx) => this.saveNickname(place.path, cx))),
      );
    }
    if (this.card.nicknameProblem) details.child(smallText(t, this.card.nicknameProblem, t.blocked));
    return details.child(h_flex().flex_wrap().gap(8).children(buttons));
  }

  /**
   * @param {any} t the theme
   * @param {{ kind: string, active: boolean, text: string }[]} habits
   * @returns {any[]}
   */
  habitList(t, habits) {
    const { card } = this;
    const lines = habits.slice(0, card.habits).map((habit, at) =>
      h_flex()
        .id(`zs-learn-habit-${at}`)
        .w_full()
        .gap(8)
        .px(10)
        .py(3)
        .items_center()
        .child(
          div()
            .flex_1()
            .min_w(0)
            .text_size(12)
            .text_color(habit.active ? t.foreground : t.muted)
            .child(habit.text),
        )
        .child(
          smallButton(t, `zs-learn-habit-remove-${at}`, "Remove", (cx) =>
            this.changeRow((had) => removeHabit(had, habit.kind), cx),
          ),
        ),
    );
    const says = { all: habitCountText(habits), name: "habits" };
    const fold = this.foldButtons(t, "zs-learn-habits-fold", says, habits.length, card.habits, (rows, cx) => {
      this.card.habits = rows;
      cx.notify();
    });
    return lines.length > 0 ? [fold, v_flex().gap(2).children(lines)] : [fold];
  }

  /**
   * The folders never to use, each with the way back.
   * @param {any} t the theme
   * @returns {any[]}
   */
  neverList(t) {
    const { blocked } = this.learned.store;
    const { card } = this;
    const lines = neverRows(blocked.slice(0, card.nevers), this.realHome).map(({ path, title, parent }, at) =>
      h_flex()
        .id(`zs-learn-never-${at}`)
        .w_full()
        .gap(8)
        .px(10)
        .py(3)
        .items_center()
        .child(div().min_w(0).truncate().text_size(12).text_color(t.foreground).child(title))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(parent))
        .child(
          smallButton(t, `zs-learn-never-allow-${at}`, LEARN_CARD.allow, (cx) =>
            this.changeRow((had) => allowPlaceAgain(had, path), cx),
          ),
        ),
    );
    const says = {
      all: `${blocked.length} ${blocked.length === 1 ? LEARN_CARD.never : LEARN_CARD.nevers}`,
      name: LEARN_CARD.nevers,
    };
    const fold = this.foldButtons(t, "zs-learn-nevers-fold", says, blocked.length, card.nevers, (rows, cx) => {
      this.card.nevers = rows;
      cx.notify();
    });
    return lines.length > 0 ? [fold, v_flex().gap(2).children(lines)] : [fold];
  }

  /**
   * The one time the dialog says that learning is on. There is nothing to answer, it takes no
   * keyboard, and it goes with the first letter typed.
   * @param {any} t the theme
   */
  renderLearnNotice(t) {
    this.noticeDrawn = true;
    const settingsLink = textLink(t, "zs-learn-notice-settings", "Settings", (cx) => {
      this.saveLearnSettings({ learnNoticeShown: true }, cx);
      this.openLearningCard(cx);
    });
    return lineAboveEditor(t, "zs-learn-notice", LEARN_PASSIVE_NOTICE, settingsLink);
  }

  /**
   * Says once, to someone who comes from 1.4.0, that the auto-switch is on now. It switches nothing
   * before this line was drawn.
   * @param {any} t the theme
   */
  renderQuotaNotice(t) {
    this.quotaNoticeDrawn = true;
    const offLink = textLink(t, "zs-quota-notice-off", "Turn off", (cx) => {
      const patch = { quotaAutoSwitch: false, quotaRules: QUOTA_RULES_VERSION, quotaNoticeShown: true };
      this.quotaNoticePatch = patch;
      this.updateConfigPatch(patch, cx);
    });
    return lineAboveEditor(t, "zs-quota-notice", QUOTA_MIGRATION_NOTICE, offLink);
  }

  /**
   * Says once that attached pictures go to the rewrite. None goes before this line was on screen and
   * the person launched or closed the window.
   * @param {any} t the theme
   */
  renderImagesNotice(t) {
    this.imagesNoticeDrawn = true;
    const offLink = textLink(t, "zs-images-notice-off", "Turn off", (cx) => this.setRewriteImages("never", cx));
    return lineAboveEditor(t, "zs-images-notice", IMAGES_NOTICE, offLink).tooltip(IMAGES_NOTICE);
  }

  /**
   * Says that an undone launch is closed while another draft is in the box, and offers its text.
   * @param {any} t the theme
   */
  renderUndoOffer(t) {
    const restoreLink = textLink(t, "zs-undo-restore", "Restore previous draft", (cx) => this.swapUndoOffer(cx));
    const dismissLink = textLink(t, "zs-undo-dismiss", "Dismiss", (cx) => this.dismissUndoOffer(cx)).text_color(t.dim);
    const label = this.undoOffer?.sessionKept ? "Session still open ·" : "Session closed ·";
    return lineAboveEditor(t, "zs-undo-restore-banner", label, restoreLink).child(dismissLink);
  }

  // ---- The Customize tray ----

  /**
   * Go to the new tab at launch, or leave it in the background: for this launch alone.
   * @param {any} t the theme
   */
  renderFocusToggle(t) {
    const focus = this.focusOnLaunch;
    return h_flex()
      .id("zs-focus-toggle")
      .w(96)
      .h(32)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(7)
      .border_1()
      .border_color(focus ? t.border : t.accent)
      .bg(focus ? t.background : t.selected)
      .text_size(11.5)
      .text_color(focus ? t.muted : t.foreground)
      .cursor_pointer()
      .hover(/** @param {any} s */ (s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(
        focus
          ? "Switches focus to the new tab on launch (click for background)"
          : "Launches quietly in the background without moving focus",
      )
      .on_mouse_down("left", stop)
      .on_click(
        /** @type {(event: any, cx: any) => void} */ (
          (_e, cx) => {
            this.focusOnLaunch = !this.focusOnLaunch;
            cx.notify();
          }
        ),
      )
      .child(focus ? "Focus" : "Background");
  }

  /**
   * Two rows at a fixed height: the agent and its model, then effort, mode and focus.
   * @param {any} t the theme
   */
  renderTray(t) {
    const installed = this.availableHarnesses;
    const selectedModel = modelById(this.model, this.config.extraModels, this.discoveredModels);
    const supportedEfforts = supportedEffortsForSelection(
      this.harness,
      this.model,
      this.config.extraModels,
      this.discoveredModels,
    );
    const visibleHarnesses = [
      { id: "auto", short: "Auto", desc: "Auto-route across your signed-in coding agents." },
      ...installed,
    ];

    const harnessGroup = h_flex()
      .id("zs-harness-group")
      .h(32)
      .flex_none()
      .max_w(450)
      .overflow_x_scroll()
      .p(2)
      .gap(2)
      .rounded(7)
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .children(
        visibleHarnesses.map((h) => {
          const active = this.harness === h.id;
          const authSt = h.id !== "auto" ? this.authMap?.[h.id]?.status : null;
          const isSignedOut = authSt === "signed_out" && !this.config.authBypass;
          const qSt = h.id !== "auto" && !this.target.machine ? this.quotaStates?.get(h.id) : null;
          const qDotColor = isSignedOut
            ? t.working
            : qSt?.status === "exhausted"
              ? t.blocked
              : qSt?.status === "reserved" || qSt?.status === "low"
                ? t.working
                : t.done;
          const tip = isSignedOut
            ? `${h.label} is signed out, skipped in Auto mode (sign in via Settings)`
            : qSt?.badge
              ? `${h.desc || h.label} · ${qSt.badge}`
              : h.desc || h.label;

          return h_flex()
            .id(`zs-h-${h.id}`)
            .flex_none()
            .min_w(0)
            .h_full()
            .gap(5)
            .px(8)
            .items_center()
            .justify_center()
            .rounded(5)
            .bg(active ? t.raised : t.background)
            .when(active, (el) => el.border_1().border_color(t.input).font_semibold())
            .text_size(11.5)
            .text_color(active ? t.foreground : isSignedOut ? t.dim : t.muted)
            .cursor_pointer()
            .hover((s) => s.text_color(t.foreground).when(!active, (x) => x.bg(t.hover)))
            .tooltip(tip)
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => this.selectHarness(h.id, cx))
            .when(h.id !== "auto", (el) => el.child(harnessMark(h.id, 12, t, installed, isSignedOut)))
            .child(div().truncate().child(h.short))
            .when(authSt === "ready" || isSignedOut, (el) =>
              el.child(div().size(5).rounded_full().flex_none().bg(qDotColor)),
            );
        }),
      );

    const modelLabel = selectedModel
      ? selectedModel.label
      : this.harness === "auto"
        ? "Auto · Best fit"
        : `Auto · ${harnessById(this.harness, installed).short}`;

    const modelTrigger = h_flex()
      .id("zs-model-trigger")
      .w_full()
      .min_w(0)
      .h(32)
      .px(10)
      .gap(8)
      .items_center()
      .rounded(7)
      .border_1()
      .border_color(this.modelMenuOpen ? t.accent : t.input)
      .bg(t.background)
      .hover((s) => s.bg(t.hover))
      .cursor_pointer()
      .tooltip("Pick a model, or leave it on Auto")
      .child(
        harnessMark(
          selectedModel ? selectedModel.harness : this.harness,
          13,
          t,
          installed,
          !selectedModel && this.harness === "auto",
        ),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12)
          .font_medium()
          .text_color(selectedModel ? t.foreground : t.muted)
          .child(modelLabel),
      )
      .child(svg(modIcon("chevron-down")).size(12).flex_none().text_color(t.dim));

    const effortBar = h_flex()
      .id("zs-effort-group")
      .flex_1()
      .min_w(0)
      .h(32)
      .p(2)
      .gap(2)
      .rounded(7)
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .children(
        EFFORT_LEVELS.map((lvl) => {
          const enabled = lvl.id === "auto" || supportedEfforts.includes(lvl.id);
          const active = this.effort === lvl.id;
          return h_flex()
            .id(`zs-eff-${lvl.id}`)
            .flex_1()
            .min_w(0)
            .h_full()
            .items_center()
            .justify_center()
            .rounded(5)
            .text_size(11.5)
            .when(active, (el) =>
              el.bg(t.raised).border_1().border_color(t.input).font_semibold().text_color(t.foreground),
            )
            .when(!active && enabled, (el) =>
              el
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground)),
            )
            .when(!enabled, (el) => el.text_color(t.dim).opacity(0.38))
            .tooltip(enabled ? lvl.desc : `${lvl.label} is not supported by the chosen model`)
            .when(enabled, (el) => el.on_mouse_down("left", stop).on_click((_e, cx) => this.selectEffort(lvl.id, cx)))
            .child(lvl.short);
        }),
      );

    const pipelineGroup = h_flex()
      .id("zs-pipeline-group")
      .w(150)
      .h(32)
      .flex_none()
      .p(2)
      .gap(2)
      .rounded(7)
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .children(
        LAUNCH_MODES.filter((m) => COMPOSE_MODE_IDS.includes(m.id)).map((m) => {
          // Always QA is a kind of Translate, set in Settings.
          const active = this.launchMode === m.id || (m.id === "translate" && this.launchMode === "jev_qa");
          return h_flex()
            .id(`zs-pipe-${m.id}`)
            .flex_1()
            .min_w(0)
            .h_full()
            .items_center()
            .justify_center()
            .rounded(5)
            .text_size(11.5)
            .cursor_pointer()
            .when(active, (el) =>
              el.bg(t.raised).border_1().border_color(t.input).font_semibold().text_color(t.foreground),
            )
            .when(!active, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
            .tooltip(m.desc)
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => this.selectLaunchMode(m.id, cx))
            .child(m.short);
        }),
      );

    return v_flex()
      .id("zs-controls")
      .h(TRAY_HEIGHT)
      .flex_none()
      .px(18)
      .py(10)
      .gap(8)
      .border_t(1)
      .border_color(t.border)
      .bg(t.surface)
      .child(
        h_flex()
          .h(32)
          .gap(10)
          .items_center()
          .child(div().w(50).flex_none().text_size(11.5).font_medium().text_color(t.muted).child("Agent"))
          .child(harnessGroup)
          .child(
            div()
              .flex_1()
              .min_w(0)
              .child(
                Popover.new("zs-model-menu")
                  .anchor("top_right")
                  .open(this.modelMenuOpen)
                  .on_open_change((open, cx) => {
                    this.modelMenuOpen = Boolean(open);
                    if (!this.modelMenuOpen) this.editor.focus();
                    cx.notify();
                  })
                  .trigger(modelTrigger)
                  .content(this.renderModelPopover(t)),
              ),
          ),
      )
      .child(
        h_flex()
          .h(32)
          .gap(10)
          .items_center()
          .child(div().w(50).flex_none().text_size(11.5).font_medium().text_color(t.muted).child("Effort"))
          .child(effortBar)
          .child(pipelineGroup)
          .child(this.renderFocusToggle(t)),
      );
  }

  /**
   * The button in the header that opens the tray, with how many settings are not on Auto.
   * @param {any} t the theme
   * @param {number} count
   * @param {string} shortcut
   */
  renderCustomizeToggle(t, count, shortcut) {
    const open = this.customizeOpen;
    return h_flex()
      .id("zs-customize-toggle")
      .h(26)
      .px(9)
      .gap(5)
      .flex_none()
      .items_center()
      .rounded(6)
      .border_1()
      .border_color(open || count > 0 ? t.accent : t.border)
      .bg(open ? t.selected : t.chrome)
      .text_size(11.5)
      .text_color(open || count > 0 ? t.foreground : t.muted)
      .cursor_pointer()
      .hover(/** @param {any} s */ (s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(`Agent, model, effort and mode for this launch (${shortcut})`)
      .on_mouse_down("left", stop)
      .on_click(/** @type {(event: any, cx: any) => void} */ ((_e, cx) => this.toggleCustomize(cx)))
      .child(count > 0 ? `Customize · ${count}` : "Customize");
  }

  /** What the footer says while no draft gives it a route: the settings that are locked, if any. */
  idleRouteText() {
    const effort = EFFORT_LEVELS.find((level) => level.id === this.effort);
    const model = modelById(this.model, this.config.extraModels, this.discoveredModels);
    const locked = [
      this.harness === "auto" ? "" : harnessById(this.harness, this.availableHarnesses).short,
      model?.short ?? model?.label ?? "",
      this.effort === "auto" ? "" : (effort?.short ?? this.effort),
    ].filter(Boolean);
    if (locked.length > 0) return `Locked: ${locked.join(" · ")}`;
    const primary = this.activeDecisionChain()[0]?.provider;
    if (primary === "typesafe") return "⚡ Jev is on · Type to see the route";
    if (primary === "cloudflare") return "⚡ Clef (CF) is on · Type to see the route";
    if (primary === "ollama") return "⚡ Clef (Local) is on · Type to see the route";
    return "Routing on this computer · Type to see the route";
  }

  /**
   * The chip about usage in the footer's second line: back to the agent Auto switched away from, or
   * over to one with room.
   * @param {any} t the theme
   * @returns {((alone: boolean) => any) | null} draws it; null when there is nothing to choose
   */
  quotaChip(t) {
    const stay = this.routePlan?.quotaStaySuggestion ?? null;
    if (stay) {
      const agent = harnessById(stay.harness, this.availableHarnesses);
      /** @param {string} name */
      const line = (name) => `${name} ${stay.reason}, switched · Use ${name} anyway`;
      return (alone) =>
        footerNote(
          t,
          "zs-quota-stay",
          alone ? line(agent.label) : shortenMiddle(line(agent.short), PAIRED_QUOTA_CHIP_WIDTH),
          `${line(agent.label)}\nFor this launch only. Does not change your habits.`,
          (cx) => {
            this.quotaStayHarness = stay.harness;
            this.quotaSwitchHarness = null;
            this.recomputePlan();
            cx.notify();
          },
          alone,
        );
    }
    const suggestion = this.routePlan?.quotaSwitchSuggestion ?? null;
    if (!suggestion) return null;
    const altName = harnessById(suggestion.harness, this.availableHarnesses).label;
    const warning = this.routePlan.quotaWarning ? `${this.routePlan.quotaWarning} · ` : "";
    return (alone) =>
      footerNote(
        t,
        "zs-quota-switch",
        alone ? `${warning}Switch to ${altName}` : shortenMiddle(`Switch to ${altName}`, PAIRED_QUOTA_CHIP_WIDTH),
        `${alone ? "" : warning}Switch to ${altName} for this launch only. Does not change your habits or rewrite provider unless Auto rewrite follows the chosen agent.`,
        (cx) => {
          this.quotaSwitchHarness = suggestion.harness;
          this.quotaStayHarness = null;
          this.recomputePlan();
          cx.notify();
        },
        alone,
      );
  }

  /**
   * The footer's second line, the most useful first: what can be clicked about usage and about the
   * place the draft may mean, side by side when there are both; then a warning about usage, the
   * place the rewrite will check, or the habit in use.
   * @param {any} t the theme
   * @param {boolean} rewriteJudges
   * @returns {any} null when there is nothing to say
   */
  renderPlaceHint(t, rewriteJudges) {
    if (this.submitting || this.saving || this.error) return null;
    // While Jev is being asked nothing is said: its answer would take the words back again.
    /** @type {any[]} */
    const [candidate = null] = this.placeJevPending ? [] : this.openCandidates();
    const hint = footerPlaceHint({
      mode: this.launchMode,
      rawNoJudgeCandidate: rewriteJudges ? null : candidate,
      rewriteJudgeCandidate: rewriteJudges ? candidate : null,
      habitLine: learnFooterLine(this.routePlan, this.kindCache?.kind),
    });
    /** @param {boolean} alone */
    const placeChip = (alone) =>
      footerNote(
        t,
        "zs-place-chip",
        // A long name was cut once already; cut again it would show two marks side by side.
        alone ? hint.text : shortenMiddle(hint.text, PAIRED_PLACE_CHIP_WIDTH).replace(/…+/g, "…"),
        alone ? "Click to open the work in that folder" : `${hint.text}\nClick to open the work in that folder`,
        (cx) => this.takePlace(hint.place, cx),
        alone,
      );
    const quotaChip = this.quotaChip(t);
    if (quotaChip && hint?.kind === "chip") {
      return h_flex()
        .id("zs-footer-chips")
        .w_full()
        .min_w(0)
        .gap(12)
        .items_center()
        .child(quotaChip(false))
        .child(placeChip(false));
    }
    if (quotaChip) return quotaChip(true);
    if (hint?.kind === "chip") return placeChip(true);
    const urgentQuota =
      this.routePlan?.quotaWarning &&
      (this.routePlan.quotaStatus === "reserved" || this.routePlan.quotaStatus === "exhausted");
    if (urgentQuota) {
      return div()
        .id("zs-quota-warning")
        .w_full()
        .min_w(0)
        .truncate()
        .text_size(11)
        .text_color(t.working)
        .child(this.routePlan.quotaWarning);
    }
    if (hint?.kind === "rewrite-hint") {
      return div()
        .id("zs-place-rewrite-hint")
        .w_full()
        .min_w(0)
        .truncate()
        .text_size(11)
        .text_color(t.dim)
        .child(hint.text);
    }
    if (hint) {
      return footerNote(t, "zs-learn-note", hint.text, learnFooterTip(this.planWithoutHabit), (cx) =>
        this.openLearningCard(cx),
      );
    }
    if (this.routePlan?.quotaWarning) {
      return div()
        .id("zs-quota-warning")
        .w_full()
        .min_w(0)
        .truncate()
        .text_size(11)
        .text_color(t.working)
        .child(this.routePlan.quotaWarning);
    }
    if (this.routePlan?.quotaNote) {
      return div()
        .id("zs-quota-note")
        .w_full()
        .min_w(0)
        .truncate()
        .text_size(11)
        .text_color(t.dim)
        .child(this.routePlan.quotaNote);
    }
    return null;
  }

  /**
   * The footer's buttons while it shows where the work is about to open.
   * @param {any} t the theme
   */
  renderMoveChoice(t) {
    const move = this.movePreview;
    return h_flex()
      .flex_none()
      .gap(8)
      .child(
        smallButton(t, "zs-move-stay", `Stay in ${shortenMiddle(move.fromName, 110)}`, (cx) => move.choose("stay", cx)),
      )
      .child(smallButton(t, "zs-move-cancel", "Cancel", (cx) => move.choose("cancel", cx)));
  }

  /**
   * Keeps the draft without launching it.
   * @param {any} t the theme
   */
  renderSaveButton(t) {
    const canSave = hasLaunchableDraft(this.text, this.attachments) && !this.saving;
    const shortcut = win()?.platform === "macos" ? "Cmd+Shift+S" : "Ctrl+Shift+S";
    return h_flex()
      .id("zs-save")
      .size(32)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(6)
      .border_1()
      .border_color(t.border)
      .bg(t.raised)
      .text_color(t.muted)
      .tooltip(
        !this.settingsRead
          ? "Reading settings..."
          : this.learningBlockedByDamage
            ? SETTINGS_DAMAGED_SAVE_ERROR
            : this.config.saveCommandInvalid
              ? SAVE_COMMAND_INVALID
              : `Save to ${saveDestination(this.config)} without launching (${shortcut})`,
      )
      .when(!canSave, /** @param {any} el */ (el) => el.opacity(0.45))
      .when(
        canSave,
        /** @param {any} el */ (el) =>
          el
            .cursor_pointer()
            .hover(/** @param {any} s */ (s) => s.bg(t.hover).text_color(t.foreground))
            .on_mouse_down("left", stop)
            .on_click(/** @type {(event: any, cx: any) => void} */ ((_e, cx) => this.saveDraftThought(cx))),
      )
      .child(svg(modIcon("bookmark")).size(13).flex_none());
  }

  renderHistoryTab(t) {
    const s = this.historyData.summary;
    const jevPct = s.total > 0 ? `${Math.round((s.jevCount / s.total) * 100)}%` : "0%";
    const statBox = (label, val) =>
      v_flex()
        .flex_1()
        .p(10)
        .gap(2)
        .rounded(7)
        .border_1()
        .border_color(t.border)
        .bg(t.surface)
        .child(div().text_size(10.5).text_color(t.dim).child(label))
        .child(div().text_size(15).font_semibold().text_color(t.foreground).child(val));

    return v_flex()
      .id("zs-history-wrap")
      .flex_1()
      .min_h(0)
      .w_full()
      .p(18)
      .gap(12)
      .child(
        h_flex()
          .flex_none()
          .gap(10)
          .child(statBox("Launches", String(s.total)))
          .child(statBox("Routed by Jev", jevPct))
          .child(statBox("Median Jev time", s.medianJevMs ? `${s.medianJevMs}ms` : "—"))
          .child(statBox("Team Lead", String(s.byMode?.team_lead ?? 0))),
      )
      .child(
        v_flex()
          .id("zs-history-list")
          .flex_1()
          .min_h(0)
          .w_full()
          .overflow_y_scrollbar()
          .gap(4)
          .children(
            this.historyLoading
              ? [div().p(12).text_size(12).text_color(t.muted).child("Loading routing history…")]
              : this.historyData.entries.length === 0
                ? [
                    div()
                      .p(16)
                      .rounded(8)
                      .border_1()
                      .border_color(t.border)
                      .bg(t.surface)
                      .text_size(12)
                      .text_color(t.muted)
                      .child("Nothing logged yet. Fire your first shot."),
                  ]
                : this.historyData.entries.map((rec, idx) => {
                    const hasOv = Boolean(rec.overrides?.harness || rec.overrides?.model || rec.overrides?.effort);
                    return h_flex()
                      .id(`zs-hrow-${idx}`)
                      .h(34)
                      .flex_none()
                      .px(10)
                      .gap(8)
                      .items_center()
                      .rounded(6)
                      .border_1()
                      .border_color(t.border)
                      .bg(t.surface)
                      .text_size(11.5)
                      .child(div().w(84).flex_none().text_color(t.dim).child(formatShortTime(rec.timestamp)))
                      .child(
                        div()
                          .w(64)
                          .flex_none()
                          .px(5)
                          .py(1)
                          .rounded(4)
                          .bg(t.chrome)
                          .text_size(10.5)
                          .text_color(rec.tier && rec.tier !== "local" ? t.accent : t.muted)
                          .child(
                            rec.tier === "jev"
                              ? "⚡ Jev"
                              : rec.tier === "clef"
                                ? "⚡ Clef"
                                : rec.tier === "ollama"
                                  ? "⚡ Local"
                                  : "Local",
                          ),
                      )
                      .child(
                        div()
                          .w(84)
                          .flex_none()
                          .truncate()
                          .text_color(t.foreground)
                          .font_medium()
                          .child(rec.mode || "single"),
                      )
                      .child(
                        div()
                          .flex_1()
                          .min_w(0)
                          .truncate()
                          .text_color(t.foreground)
                          .child(`${rec.harness || "auto"} · ${rec.model || "default"}`),
                      )
                      .child(
                        div()
                          .w(48)
                          .flex_none()
                          .text_color(t.muted)
                          .child(rec.effort || "auto"),
                      )
                      .child(
                        div()
                          .w(50)
                          .flex_none()
                          .text_color(t.dim)
                          .child(rec.latency_ms != null ? `${rec.latency_ms}ms` : "—"),
                      )
                      .when(hasOv, (el) =>
                        el.child(
                          div()
                            .flex_none()
                            .px(5)
                            .py(1)
                            .rounded(4)
                            .bg(t.selected)
                            .text_size(10)
                            .text_color(t.foreground)
                            .child("manual"),
                        ),
                      );
                  }),
          ),
      )
      .child(
        div()
          .flex_none()
          .text_size(11)
          .text_color(t.dim)
          .child(
            "History keeps when, which router and how long it took, its scores, and the agent, model, effort and mode chosen. Never what you typed, a folder or a file name.",
          ),
      );
  }

  // ---- Main Modal Render (Strict 760x540 Zero-Shift Geometry) ----

  renderModal() {
    const t = theme();
    const installed = this.availableHarnesses;
    const authPool = filterRoutableHarnesses(installed, this.authMap, { authBypass: this.config.authBypass });
    const hasManualRouteLock = this.harness !== "auto" || this.model !== "auto" || this.effort !== "auto";
    const overrides = this.overrideCount();
    const trayShortcut = win()?.platform === "macos" ? "Cmd+;" : "Ctrl+;";
    const canLaunch =
      hasLaunchableDraft(this.text, this.attachments) && !this.submitting && !this.saving && !this.noAgentsInstalled;

    const auto = this.targetOrigin === "auto" ? this.target.auto : null;
    const autoText = auto ? autoTargetText(auto) : null;
    if (this.viewMode === "compose") this.shownTarget = this.target;
    // While the footer says something else, the route in it is not on screen.
    if (this.viewMode === "compose" && !this.submitting && !this.error) {
      this.shownPlan = this.routePlan;
      this.shownPlanFor = this.routeQuestion();
    }

    const targetName = this.target.machine
      ? `@${this.target.machine}${this.target.spaceName && this.target.spaceName !== `@${this.target.machine}` ? ` · ${this.target.spaceName}` : ""}`
      : this.target.createNewSpace
        ? `New: ${this.target.spaceName}`
        : this.target.spaceName;
    const targetLabel = autoText
      ? autoText.name
      : this.target.machine || this.target.createNewSpace
        ? targetName
        : `${targetName} · ${tilde(this.target.folder)}`;

    // Band 1: Fixed 52px Header
    const targetTrigger = h_flex()
      .id("zs-target-trigger")
      .h(26)
      .max_w(295)
      .px(8)
      .gap(6)
      .items_center()
      .rounded(6)
      .bg(t.chrome)
      .border_1()
      .border_color(this.targetMenuOpen ? t.accent : t.border)
      .hover((s) => s.bg(t.hover).border_color(t.input))
      .cursor_pointer()
      .tooltip("Pick target Herdr space, paired remote machine, or new folder")
      .child(
        svg(modIcon(this.target.machine ? "server" : "folder"))
          .size(12)
          .flex_none()
          .text_color(t.muted),
      )
      .child(div().min_w(0).truncate().text_size(11.5).text_color(t.foreground).child(targetLabel))
      .children(
        (autoText?.marks ?? []).map((mark, at) =>
          div()
            .id(`zs-target-mark-${at}`)
            .flex_none()
            .px(4)
            .rounded(4)
            .bg(t.selected)
            .text_size(10)
            .text_color(t.accent)
            .child(mark),
        ),
      )
      .child(svg(modIcon("chevron-down")).size(11).flex_none().text_color(t.dim));

    const header = h_flex()
      .id("zs-header")
      .h(52)
      .flex_none()
      .px(18)
      .gap(10)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(svg(modIcon("spark")).size(16).flex_none().text_color(t.accent))
      .child(div().flex_none().text_size(14.5).font_semibold().text_color(t.foreground).child(DISPLAY_NAME))
      .child(
        Popover.new("zs-target-menu")
          .anchor("top_left")
          .open(this.targetMenuOpen)
          .on_open_change((open, cx) => {
            this.targetMenuOpen = Boolean(open);
            if (!this.targetMenuOpen && this.viewMode === "compose" && !this.noAgentsInstalled) this.editor.focus();
            cx.notify();
          })
          .trigger(targetTrigger)
          .content(this.renderTargetPopover(t)),
      )
      .child(div().flex_1())
      .children(
        this.viewMode === "compose" && !this.noAgentsInstalled
          ? [this.renderCustomizeToggle(t, overrides, trayShortcut)]
          : [],
      )
      .child(
        h_flex()
          .id("zs-gear-btn")
          .size(26)
          .flex_none()
          .items_center()
          .justify_center()
          .rounded(6)
          .when(this.viewMode !== "compose", (el) => el.bg(t.selected).text_color(t.accent))
          .when(this.viewMode === "compose", (el) =>
            el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)),
          )
          .cursor_pointer()
          .tooltip("Agents, models, Jev and History")
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => {
            if (this.viewMode !== "compose") this.closeDrawer(cx);
            else this.openDrawer("settings", cx);
          })
          .child(svg(modIcon("gear")).size(14)),
      )
      .child(
        h_flex()
          .id("zs-close")
          .size(26)
          .flex_none()
          .items_center()
          .justify_center()
          .rounded(6)
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer()
          .on_mouse_down("left", stop)
          .on_click(() => {
            if (!this.submitting && !this.saving) this.closeModal();
          })
          .child(svg(modIcon("close")).size(14)),
      );

    // Settings/History drawer inside the exact 760x540 frame.
    if (this.viewMode !== "compose") {
      return v_flex()
        .id("zs-root")
        .size_full()
        .min_h(0)
        .bg(t.popover)
        .text_color(t.foreground)
        .track_focus(this.handle)
        .on_key_down((e, cx) => this.onKeyDown(e, cx))
        .child(header)
        .child(this.renderDrawerBody(t));
    }

    // Zero-CLI onboarding view (ONLY when 0 CLIs are installed).
    if (this.noAgentsInstalled) {
      return v_flex()
        .id("zs-root")
        .size_full()
        .min_h(0)
        .bg(t.popover)
        .text_color(t.foreground)
        .track_focus(this.handle)
        .on_key_down((e, cx) => this.onKeyDown(e, cx))
        .child(header)
        .child(this.renderZeroAgentsView(t));
    }

    // Non-blocking Sign-In banner (ONLY when ALL installed agents report signed_out and user hasn't bypassed).
    const authBanner = authPool.allConfirmedSignedOut
      ? h_flex()
          .id("zs-auth-banner")
          .h(40)
          .flex_none()
          .px(16)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(t.working)
          .bg(t.surface)
          .child(div().size(7).rounded_full().flex_none().bg(t.working))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(11.5)
              .text_color(t.foreground)
              .child("Sign in to at least one agent to route automatically:"),
          )
          .children(
            authPool.signedOutFrontiers.slice(0, 3).map((h) =>
              h_flex()
                .id(`zs-banner-login-${h.id}`)
                .h(24)
                .px(8)
                .flex_none()
                .items_center()
                .rounded(5)
                .bg(t.solid)
                .text_size(11)
                .font_semibold()
                .text_color(t.solid_foreground)
                .cursor_pointer()
                .hover((s) => s.opacity(0.88))
                .on_mouse_down("left", stop)
                .on_click(() => this.launchFrontierSignIn(h.id))
                .child(FRONTIER_LOGIN_COMMANDS[h.id]?.shortLabel ?? `Sign in ${h.short}`),
            ),
          )
          .child(
            h_flex()
              .id("zs-banner-bypass")
              .h(24)
              .px(8)
              .flex_none()
              .items_center()
              .rounded(5)
              .border_1()
              .border_color(t.input)
              .bg(t.raised)
              .text_size(11)
              .text_color(t.muted)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip("Turn sign-in checks off: for an API key, Bedrock or Vertex")
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => this.updateConfigPatch({ authBypass: true }, cx))
              .child("Test & Continue"),
          )
      : null;

    // The line above the text box stands in the box's own top margin, so nothing moves when it goes.
    const lineAbove = this.undoOffer
      ? this.renderUndoOffer(t)
      : this.quotaNoticeIsDue()
        ? this.renderQuotaNotice(t)
        : this.imagesNoticeIsDue()
          ? this.renderImagesNotice(t)
          : this.noticeIsDue()
            ? this.renderLearnNotice(t)
            : null;

    // Band 2: Flexible Editor Pane
    const editorPane = v_flex()
      .id("zs-editor-area")
      .flex_1()
      .min_h(0)
      .w_full()
      .overflow_hidden()
      .px(16)
      .pb(16)
      .pt(lineAbove ? 0 : 16)
      .child(
        v_flex()
          .id("zs-editor-shell")
          .size_full()
          .min_h(0)
          .overflow_hidden()
          .rounded(8)
          .border_1()
          .border_color(this.editorFocused ? t.accent : t.input)
          .bg(t.background)
          .p(14)
          .on_size_change((size, cx) => {
            const zoom = Number(settings().zoom) || 1;
            const inner = Math.max(80, Math.floor(size.height / zoom) - 28);
            if (Math.abs(inner - this.editorHeight) >= 2) {
              this.editorHeight = inner;
              cx.notify();
            }
          })
          .child(
            Textarea.new(this.editor)
              .w_full()
              .h(this.editorHeight)
              .text_size(14)
              .line_height("21px")
              .text_color(t.foreground),
          ),
      );

    // Optional Attachment Strip
    const attachmentStrip =
      this.attachments.length > 0
        ? h_flex()
            .id("zs-attachments")
            .flex_none()
            .flex_wrap()
            .gap(6)
            .px(16)
            .pb(10)
            .children(
              this.attachments.map((att, idx) =>
                h_flex()
                  .id(`zs-att-${idx}`)
                  .h(24)
                  .px(6)
                  .gap(5)
                  .items_center()
                  .rounded(5)
                  .border_1()
                  .border_color(t.border)
                  .bg(t.raised)
                  .when(att.isImage, (el) =>
                    el.child(div().size(16).flex_none().rounded(3).overflow_hidden().child(image(att.path).size(16))),
                  )
                  .child(
                    div()
                      .max_w(170)
                      .truncate()
                      .text_size(11)
                      .text_color(t.foreground)
                      .tooltip(att.path)
                      .child(att.name),
                  )
                  .child(
                    h_flex()
                      .id(`zs-att-rm-${idx}`)
                      .size(16)
                      .items_center()
                      .justify_center()
                      .rounded(3)
                      .cursor_pointer()
                      .text_size(11)
                      .text_color(t.dim)
                      .hover((s) => s.bg(t.hover).text_color(t.foreground))
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => this.removeAttachment(att.path, cx))
                      .child("×"),
                  ),
              ),
            )
        : null;

    // Band 4: Fixed 56px Footer (Honest `Est.` preview label!)
    const named = this.openCandidates();
    const picturesGo = this.picturesNow().length > 0;
    const rewriteJudges = named.length > 0 && !picturesGo && this.rewriteCanJudge(this.launchMode);
    const gateInfo = this.hasSomethingToRoute()
      ? shouldTranslatePrompt(this.text.trim(), {
          launchMode: this.launchMode,
          cachedJev: this.matchingCachedJev(),
          hasImages: this.hasImages(),
          attachmentCount: this.attachments.length,
          placeCandidates: named,
          canJudgePlaceWithRewrite: rewriteJudges,
          imagesForRewrite: picturesGo,
        })
      : null;
    // A rewrite that only says which folder is meant leaves the text as it was typed.
    const limited = gateInfo?.translate ? this.translatorLimitedNow() : null;
    const rewrites = Boolean(gateInfo?.translate) && !gateInfo.destinationOnly && !limited;

    let routeLabel = "";
    if (this.routePlan) {
      if (hasManualRouteLock) {
        routeLabel = `${this.routePlan.summaryLine} (locked)`;
      } else if (this.launchMode !== "raw" && rewrites) {
        routeLabel = `Est. · ${this.routePlan.summaryLine}`;
      } else if (this.launchMode !== "raw" && gateInfo) {
        routeLabel = `${this.routePlan.summaryLine} · as typed`;
      } else {
        routeLabel = this.routePlan.summaryLine;
      }
    }
    // Everything the folded tray holds that is not on its usual setting is said here.
    const setApart = [
      this.targetOrigin === "hand" ? shortenMiddle(targetName || this.target.folder || "", 200) : "",
      this.launchMode === "raw" && this.config.defaultLaunchMode !== "raw" ? "Raw" : "",
      this.focusOnLaunch ? "" : "Background",
    ].filter(Boolean);

    const move = this.movePreview;
    const statusText = this.error
      ? this.error
      : move
        ? `Opening in ${shortenMiddle(move.name, 200)}…`
        : this.submitting
          ? this.stageText
          : this.saving
            ? "Saving…"
            : [routeLabel || this.idleRouteText(), ...setApart].join(" · ");

    const gateNote =
      this.routePlan && this.launchMode !== "raw" && gateInfo
        ? rewrites
          ? "\nAn estimate: Auto choices are picked again after the rewrite."
          : limited
            ? `\n${limited.reason}, so there is no rewrite. It launches as typed.`
            : gateInfo.translate
              ? "\nIt launches as typed. The rewrite step only checks which folder you mean."
              : "\nNo rewrite needed: it launches as typed."
        : "";

    const placeHint = this.renderPlaceHint(t, rewriteJudges);

    const quotaTip = this.routePlan?.quotaWarning
      ? `\n${this.routePlan.quotaWarning}`
      : this.routePlan?.quotaNote
        ? `\n${this.routePlan.quotaNote}`
        : "";
    const statusTooltip =
      this.error && this.placeFailure?.short === this.error
        ? this.placeFailure.full
        : this.routePlan
          ? `${this.routePlan.rationale}\n${formatRouteDiagnostics(this.routePlan)}${gateNote}${quotaTip}`
          : "Routing runs on this computer unless a System One router is on.";

    const statusLine = h_flex()
      .id("zs-status")
      .flex_1()
      .min_w(0)
      .gap(6)
      .items_center()
      .cursor_pointer()
      .tooltip(this.error ? statusTooltip : `${statusTooltip}\nClick to customize this launch (${trayShortcut}).`)
      .on_mouse_down("left", stop)
      .on_click(
        /** @type {(event: any, cx: any) => void} */ (
          (_e, cx) => {
            if (!this.submitting) this.toggleCustomize(cx);
          }
        ),
      )
      .when(this.jevLoading || this.submitting || this.saving, (el) =>
        el.child(svg(modIcon("ring")).size(12).flex_none().text_color(t.accent).spin(900)),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12)
          .text_color(
            this.error
              ? t.blocked
              : this.routePlan?.degradedFromJev
                ? t.working
                : this.routePlan
                  ? t.foreground
                  : t.muted,
          )
          .child(statusText),
      );

    const launchLabel = launchButtonText(auto);
    const footerActions = move
      ? this.renderMoveChoice(t)
      : this.placeCheck
        ? smallButton(t, "zs-check-cancel", "Cancel", (cx) => {
            this.stopPlaceCheck();
            cx.notify();
          })
        : this.submitting
          ? h_flex()
              .flex_none()
              .gap(8)
              .items_center()
              .child(
                h_flex()
                  .id("zs-launch-raw-now")
                  .h(32)
                  .px(12)
                  .items_center()
                  .rounded(6)
                  .border_1()
                  .border_color(t.input)
                  .bg(t.raised)
                  .text_size(12)
                  .font_medium()
                  .text_color(t.foreground)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .tooltip("Skip the rewrite and launch your text as typed")
                  .on_mouse_down("left", stop)
                  .on_click((_e, cx) => this.submit(cx, { forceRaw: true }))
                  .child("Launch Raw Now"),
              )
          : h_flex()
              .flex_none()
              .gap(8)
              .items_center()
              .child(
                h_flex()
                  .id("zs-attach")
                  .h(32)
                  .px(9)
                  .gap(5)
                  .items_center()
                  .rounded(6)
                  .border_1()
                  .border_color(t.border)
                  .bg(t.raised)
                  .text_size(12)
                  .text_color(t.muted)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .tooltip("Attach files or screenshots (you can also drag-drop or press Cmd+V / Ctrl+V)")
                  .on_mouse_down("left", stop)
                  .on_click((_e, cx) => this.openFilePicker(cx))
                  .child(svg(modIcon("clip")).size(13).flex_none())
                  .when(this.attachments.length > 0, (el) =>
                    el.child(
                      div().text_size(11).font_semibold().text_color(t.accent).child(String(this.attachments.length)),
                    ),
                  ),
              )
              .child(this.renderSaveButton(t))
              .when(overrides > 0, (el) =>
                el.child(
                  h_flex()
                    .id("zs-reset")
                    .h(32)
                    .px(10)
                    .items_center()
                    .rounded(6)
                    .border_1()
                    .border_color(t.border)
                    .bg(t.raised)
                    .text_size(12)
                    .text_color(t.muted)
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover).text_color(t.foreground))
                    .tooltip("Reset target, agent, model, effort, mode and focus to Auto")
                    .on_mouse_down("left", stop)
                    .on_click((_e, cx) => this.resetOverrides(cx))
                    .child("Reset"),
                ),
              )
              .child(
                h_flex()
                  .id("zs-launch")
                  .when(launchLabel === null, /** @param {any} el */ (el) => el.w(112))
                  .when(
                    launchLabel !== null,
                    /** @param {any} el */ (el) => el.max_w(LEARN_LIMITS.launchButtonWidth).px(10),
                  )
                  .h(32)
                  .gap(6)
                  .items_center()
                  .justify_center()
                  .rounded(6)
                  .border_1()
                  .border_color(t.solid)
                  .bg(t.solid)
                  .text_size(12)
                  .font_semibold()
                  .text_color(t.solid_foreground)
                  .when(!canLaunch, (el) => el.opacity(0.45))
                  .when(canLaunch, (el) =>
                    el
                      .cursor_pointer()
                      .hover((s) => s.opacity(0.88))
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => this.submit(cx)),
                  )
                  .tooltip("Press Enter to launch · Shift+Enter for a new line")
                  .child(launchLabel ?? "Launch  ↵"),
              );

    const footer = h_flex()
      .id("zs-footer")
      .h(56)
      .flex_none()
      .px(18)
      .gap(10)
      .items_center()
      .border_t(1)
      .border_color(t.border)
      .bg(t.popover)
      .child(
        placeHint === null
          ? statusLine
          : v_flex().id("zs-status-lines").flex_1().min_w(0).child(statusLine).child(placeHint),
      )
      .child(footerActions);

    const longText = longTextNotice(this.text);

    return v_flex()
      .id("zs-root")
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_color(t.foreground)
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.onKeyDown(e, cx))
      .on_drop((e, cx) => {
        if (e?.paths?.length) this.addAttachments(e.paths, cx);
      })
      .child(header)
      .when(authBanner !== null, (el) => el.child(authBanner))
      .children(lineAbove ? [lineAbove] : [])
      .child(editorPane)
      .when(attachmentStrip !== null, (el) => el.child(attachmentStrip))
      .children(this.customizeOpen ? [this.renderTray(t)] : [])
      .when(longText !== null, (el) =>
        el.child(
          div().id("zs-long-text-note").flex_none().px(18).pb(6).text_size(11.5).text_color(t.working).child(longText),
        ),
      )
      .child(footer);
  }

  render(cx) {
    if (this.role === "runner") return this.renderRunner();
    if (this.role === "undo") return this.renderUndo();
    if (this.role === "trigger") return this.renderTrigger(cx);
    return this.renderModal();
  }
}
