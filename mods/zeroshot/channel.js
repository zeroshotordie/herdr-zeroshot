// Persistent shared() handoff channel for the pure-Herdr corner runner window
// and optional sidebar trigger copy.
// Pure ES module: all shared keys are derived from ./brand.js for 1-command rebranding.
//
// Privacy posture:
//   - Corner runner job payload travels strictly in-memory via openOverlay props; shared()
//     stores only an opaque { id, active, at } record under RUNNER_JOB_KEY.
//   - Optional sidebar trigger fallback (REQUEST_KEY) trims non-essential metadata, is cleared
//     immediately upon read via clearRequest()/consumeRequest(), and both keys are swept after
//     10 minutes (or immediately if a legacy build left rawPrompt/folder fields in RUNNER_JOB_KEY).

import { sharedKey } from "./brand.js";
import { isFresh } from "./time-core.js";

export const REQUEST_KEY = sharedKey("request.v1");
export const STATUS_KEY = sharedKey("job-status.v1");
export const HEARTBEAT_KEY = sharedKey("worker-heartbeat.v1");
export const RUNNER_JOB_KEY = sharedKey("runner-job.v2");
export const RUNNER_WIN_KEY = sharedKey("runner-win.v2");

const HEARTBEAT_TTL_MS = 15000;
export const STALE_CHANNEL_TTL_MS = 10 * 60 * 1000;

// What a launch carries about learning, on its way through shared(): plain values, each one
// checked for type and held to a size. A value that fails is left out, never cut into something
// else: half a path is another folder. The store itself never travels, only this launch's picks.
const KIND_MAX = 64;
const ID_MAX = 96;
const NOTE_MAX = 200;
const NAME_MAX = 80;
const PATH_MAX = 4096;
const TAB_NAMES_MAX = 200;
const MODEL_HABITS_MAX = 32;
const PICK_PARTS = ["harness", "model", "effort"];
const PICK_SOURCES = ["hand", "typed", "pin", "habit", "start", "quota", "builtin"];
const QUOTA_STATUSES = ["available", "low", "reserved", "exhausted", "unknown"];

/**
 * @param {unknown} value
 * @param {number} max
 * @returns {string | null} the text when it is one and fits, else null
 */
function shortText(value, max) {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : null;
}

/**
 * @param {unknown} value
 * @returns {Record<string, unknown> | null} the value when it is an object with named fields
 */
function asRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : null;
}

/**
 * @param {unknown} value an object with a text for some of the parts
 * @param {string[]} parts
 * @param {(text: string) => boolean} [allowed]
 * @returns {Record<string, unknown> | null}
 */
function pickParts(value, parts, allowed = () => true) {
  const given = asRecord(value);
  if (!given) return null;
  const kept = [];
  for (const part of parts) {
    const text = shortText(given[part], ID_MAX);
    if (text && allowed(text)) kept.push([part, text]);
  }
  return Object.fromEntries(kept);
}

/**
 * @param {unknown} value the `learned` value of a job
 * @returns {Record<string, unknown> | null} a plain copy with the keys routing reads, or null
 */
function learnedForQueue(value) {
  const given = asRecord(value);
  if (!given) return null;
  const habit = pickParts(given.habit, ["harness", "effort"]) ?? {};
  // The usual model of each agent. Its keys come from a file, so they go through a list of pairs.
  const models = [];
  for (const [agent, model] of Object.entries(asRecord(asRecord(given.habit)?.models) ?? {})) {
    if (models.length < MODEL_HABITS_MAX && shortText(agent, ID_MAX) && shortText(model, ID_MAX)) {
      models.push([agent, model]);
    }
  }
  if (models.length > 0) habit.models = Object.fromEntries(models);
  /** @type {Record<string, unknown>} */
  const learned = { mainAgent: shortText(given.mainAgent, ID_MAX), habit, frozen: given.frozen === true };
  const agent = shortText(given.agent, ID_MAX);
  if (agent) learned.agent = agent;
  if (PICK_SOURCES.includes(String(given.agentSource))) learned.agentSource = given.agentSource;
  return learned;
}

/**
 * The frozen quota verdict captured at Enter, allow-listed for the worker queue (P1-2, D72, D98).
 * Never carries provider switches or consent flags — the worker reads those from zeroshot.json (P1-3).
 * @param {unknown} value
 * @returns {Record<string, unknown> | null}
 */
function quotaVerdictForQueue(value) {
  const given = asRecord(value);
  if (given?.frozen !== true) return null;
  const harness = shortText(given.harness, ID_MAX);
  const status = shortText(given.status, 32);
  if (!harness || !status || !QUOTA_STATUSES.includes(status)) return null;
  /** @type {Record<string, unknown>} */
  const out = { frozen: true, harness, status };
  const harnessSource = shortText(given.harnessSource, ID_MAX);
  if (harnessSource && PICK_SOURCES.includes(harnessSource)) out.harnessSource = harnessSource;
  const switchedFrom = shortText(given.switchedFrom, ID_MAX);
  if (switchedFrom) out.switchedFrom = switchedFrom;
  const pacedEffort = shortText(given.pacedEffort, 32);
  if (pacedEffort) out.pacedEffort = pacedEffort;
  const fromEffort = shortText(given.fromEffort, 32);
  if (fromEffort) out.fromEffort = fromEffort;
  const warning = shortText(given.warning, NOTE_MAX);
  if (warning) out.warning = warning;
  const limited = asRecord(given.translatorLimited);
  const limitedAgent = shortText(limited?.harness, ID_MAX);
  const limitedReason = shortText(limited?.reason, NOTE_MAX);
  if (limitedAgent && limitedReason) out.translatorLimited = { harness: limitedAgent, reason: limitedReason };
  return out;
}

/**
 * The fields a launch carries for learning or a frozen quota verdict. A plain job with learning off
 * and no frozen quota carries none of them, keeping its queued copy identical to 1.1.0 (W7, D72, D98).
 * @param {Record<string, unknown>} p the job
 * @returns {Record<string, unknown>}
 */
function learningFields(p) {
  /** @type {Record<string, unknown>} */
  const fields = {};
  const kind = shortText(p.kind, KIND_MAX);
  if (kind) fields.kind = kind;
  const habitPicks = pickParts(p.habitPicks, PICK_PARTS);
  if (habitPicks) fields.habitPicks = habitPicks;
  const pickSources = pickParts(p.pickSources, PICK_PARTS, (source) => PICK_SOURCES.includes(source));
  if (pickSources) fields.pickSources = pickSources;
  if (typeof p.startedAt === "number" && Number.isFinite(p.startedAt)) fields.startedAt = p.startedAt;
  const targetOrigin = shortText(p.targetOrigin, KIND_MAX);
  if (targetOrigin) fields.targetOrigin = targetOrigin;
  const placeRealPath = shortText(p.placeRealPath, PATH_MAX);
  if (placeRealPath && !placeRealPath.includes("\0")) fields.placeRealPath = placeRealPath;
  if (Array.isArray(p.existingTabNames)) {
    fields.existingTabNames = p.existingTabNames.filter((name) => shortText(name, NAME_MAX)).slice(0, TAB_NAMES_MAX);
  }
  const newSpaceName = shortText(p.newSpaceName, NAME_MAX);
  if (newSpaceName) fields.newSpaceName = newSpaceName;
  const habitNote = shortText(p.habitNote, NOTE_MAX);
  if (habitNote) fields.habitNote = habitNote;
  const learned = learnedForQueue(p.learned);
  if (learned) fields.learned = learned;
  const quotaVerdict = quotaVerdictForQueue(p.quotaVerdict);
  if (quotaVerdict) fields.quotaVerdict = quotaVerdict;
  const quotaSwitchHarness = shortText(p.quotaSwitchHarness, ID_MAX);
  if (quotaSwitchHarness) fields.quotaSwitchHarness = quotaSwitchHarness;
  const quotaStayHarness = shortText(p.quotaStayHarness, ID_MAX);
  if (quotaStayHarness) fields.quotaStayHarness = quotaStayHarness;
  return fields;
}

export function touchWorker(setShared) {
  setShared(HEARTBEAT_KEY, Date.now());
}

export function workerAlive(shared) {
  const ts = shared(HEARTBEAT_KEY);
  return isFresh(ts, Date.now(), HEARTBEAT_TTL_MS);
}

/**
 * Fallback queue for optional sidebar trigger worker: trims bulky/reconstructible fields
 * (authMap, availableHarnesses, discoveredModels, cachedJev) to essentials only.
 * @param {any} p
 * @param {string} id
 * @param {number} at
 */
function sanitizeQueuedRequest(p, id, at) {
  return {
    id,
    at,
    rawPrompt: typeof p.rawPrompt === "string" ? p.rawPrompt : "",
    spaceId: p.spaceId ?? null,
    spaceName: typeof p.spaceName === "string" ? p.spaceName : "",
    machine: p.machine ?? null,
    folder: typeof p.folder === "string" ? p.folder : "",
    createNewSpace: Boolean(p.createNewSpace),
    overrideHarness: p.overrideHarness ?? "auto",
    overrideModel: p.overrideModel ?? "auto",
    overrideEffort: p.overrideEffort ?? "auto",
    launchMode: p.launchMode ?? "translate",
    translatorEffort: p.translatorEffort ?? "medium",
    focusOnLaunch: p.focusOnLaunch !== false,
    yolo: Boolean(p.yolo),
    jevEnabled: p.jevEnabled === true,
    jevAvailable: Boolean(p.jevAvailable),
    authBypass: Boolean(p.authBypass),
    attachments: Array.isArray(p.attachments) ? p.attachments.filter((x) => typeof x === "string").slice(0, 8) : [],
    hasImages: Boolean(p.hasImages),
    ...learningFields(p),
  };
}

export function enqueueRequest(setShared, payload, now = Date.now()) {
  const id = `${now}-${Math.random().toString(36).slice(2, 8)}`;
  const p = payload && typeof payload === "object" ? payload : {};
  setShared(REQUEST_KEY, sanitizeQueuedRequest(p, id, now));
  return id;
}

export function readRequest(shared) {
  const req = shared(REQUEST_KEY);
  if (!req || typeof req !== "object" || typeof req.id !== "string") return null;
  const at = typeof req.at === "number" && Number.isFinite(req.at) ? req.at : 0;
  return sanitizeQueuedRequest(req, req.id, at);
}

export function clearRequest(setShared, shared, expectedId = null) {
  if (expectedId && typeof shared === "function") {
    const cur = readRequest(shared);
    if (cur && cur.id !== expectedId) return;
  }
  setShared(REQUEST_KEY, null);
}

/**
 * Atomically reads the queued request into memory and immediately nulls REQUEST_KEY
 * so prompts and paths never linger in shared.json.
 */
export function consumeRequest(shared, setShared) {
  const req = readRequest(shared);
  if (req) {
    setShared(REQUEST_KEY, null);
  }
  return req;
}

export function setJobStatus(setShared, status) {
  setShared(STATUS_KEY, status ?? null);
}

export function readJobStatus(shared) {
  const s = shared(STATUS_KEY);
  return s && typeof s === "object" ? s : null;
}

// Corner runner tracking state stored in shared() contains ONLY an opaque job ID and timestamp —
// never raw prompts, folder paths, host/machine names, or attachments (those travel in-memory via openOverlay props).
export function stageRunnerJob(setShared, now = Date.now()) {
  const id = `${now}-${Math.random().toString(36).slice(2, 8)}`;
  setShared(RUNNER_JOB_KEY, { id, active: true, at: now });
  return id;
}

export function readRunnerJob(shared) {
  const job = shared(RUNNER_JOB_KEY);
  return job && typeof job === "object" && typeof job.id === "string" ? job : null;
}

export function clearRunnerJob(setShared, shared, expectedId = null) {
  if (expectedId && typeof shared === "function") {
    const cur = readRunnerJob(shared);
    if (cur && cur.id !== expectedId) return;
  }
  setShared(RUNNER_JOB_KEY, null);
}

/**
 * Stale-crash & legacy-build sweep run on modal, runner, and trigger mount:
 *   - Clears any REQUEST_KEY or RUNNER_JOB_KEY older than `maxAgeMs` (default 10 min) or missing a valid timestamp.
 *   - Immediately scrubs any legacy RUNNER_JOB_KEY left by older builds that persisted `rawPrompt`, `folder`, or `attachments`.
 */
export function sweepStaleChannelState(shared, setShared, now = Date.now(), maxAgeMs = STALE_CHANNEL_TTL_MS) {
  const cleared = [];

  const req = shared(REQUEST_KEY);
  if (req !== null && req !== undefined) {
    if (!isFresh(req?.at, now, maxAgeMs)) {
      setShared(REQUEST_KEY, null);
      cleared.push(REQUEST_KEY);
    }
  }

  const runJob = shared(RUNNER_JOB_KEY);
  if (runJob !== null && runJob !== undefined) {
    const hasLegacySensitiveFields =
      typeof runJob === "object" &&
      ("rawPrompt" in runJob || "folder" in runJob || "attachments" in runJob || "machine" in runJob);
    if (hasLegacySensitiveFields || !isFresh(runJob?.at, now, maxAgeMs)) {
      setShared(RUNNER_JOB_KEY, null);
      cleared.push(RUNNER_JOB_KEY);
    }
  }

  return cleared;
}
