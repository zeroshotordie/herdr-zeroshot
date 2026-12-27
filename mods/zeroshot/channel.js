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
 */
export function enqueueRequest(setShared, payload, now = Date.now()) {
  const id = `${now}-${Math.random().toString(36).slice(2, 8)}`;
  const p = payload && typeof payload === "object" ? payload : {};
  setShared(REQUEST_KEY, {
    id,
    at: now,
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
  });
  return id;
}

export function readRequest(shared) {
  const req = shared(REQUEST_KEY);
  return req && typeof req === "object" && typeof req.id === "string" ? req : null;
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
