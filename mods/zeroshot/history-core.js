// Privacy-first routing history core.
// Pure ES module (zero "herdr" or UI imports).
//
// Strict 9-key whitelist: NEVER stores prompt text, workspace/folder names, file paths,
// tab titles, rationale prose, or API keys/secrets.

import { EFFORT_ORDER, modelById, normalizeHarnessId } from "./catalog.js";
import { JEV_QUESTIONS, JEV_SIGNAL_KEYS } from "./jev-core.js";

/**
 * @typedef {import("./jev-core.js").JevAnswer} JevAnswer
 * @typedef {import("./jev-core.js").JevQuestion} JevQuestion
 * @typedef {import("./jev-core.js").Model} Model
 */
/**
 * One signal as a line keeps it: the kind of answer, its value and, for Jev's answers, how sure it was.
 * @typedef {object} StoredSignal
 * @property {string} type "noul", "choice" or "score"
 * @property {number} [noul]
 * @property {string} [choice]
 * @property {number} [score]
 * @property {number} [confidence]
 * @property {Record<string, number>} [probabilities]
 */
/**
 * What the person locked by hand, as a line keeps it.
 * @typedef {{ harness: string | null, model: string | null, effort: string | null }} StoredOverrides
 */
/**
 * One line of the history file: the nine allowed keys and nothing else.
 * @typedef {object} HistoryRecord
 * @property {string} timestamp
 * @property {string} tier
 * @property {number | null} latency_ms
 * @property {Record<string, StoredSignal>} signals
 * @property {string | null} mode
 * @property {string | null} harness
 * @property {string | null} model
 * @property {string | null} effort
 * @property {StoredOverrides} overrides
 */
/**
 * What a launch hands over to be remembered. Every field is checked again here before it is kept.
 * @typedef {object} HistoryInput
 * @property {string | number | Date} [timestamp] now, when left out
 * @property {string} [tier]
 * @property {number} [latencyMs]
 * @property {unknown} [answers] Jev's reply, when Jev read the text
 * @property {unknown} [localSignals] the local router's signals otherwise
 * @property {string} [mode]
 * @property {unknown} [harness]
 * @property {string | { id?: string } | null} [model]
 * @property {unknown} [effort]
 * @property {{ harness?: unknown, model?: unknown, effort?: unknown }} [overrides]
 * @property {Model[]} [extraModels]
 */

export const ALLOWED_HISTORY_KEYS = [
  "timestamp",
  "tier",
  "latency_ms",
  "signals",
  "mode",
  "harness",
  "model",
  "effort",
  "overrides",
];

export const VALID_TIERS = ["local", "jev", "clef", "ollama"];
export const VALID_MODES = ["single", "orchestrator", "team_lead"];

const SECRET_PATTERNS = [
  /authorization/i,
  /bearer\s/i,
  /(?:jev_)?typesafe_api_key/i,
  /api[_-]?key/i,
  /(?<![A-Za-z0-9])ts_[A-Za-z0-9_-]{4,}/,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{4,}/,
  /(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9_]{8,}/,
  /secret/i,
  /password/i,
  /[\r\n\u2028\u2029]/,
];

// Matches standard model IDs (e.g. "opus", "gemini-4-neon", "google/gemini-2.5-pro")
// while rejecting filesystem paths (leading slash, drive letters, "..", spaces).
const SAFE_MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]{0,30}(?:\/[a-z0-9][a-z0-9._-]{0,40})?$/;

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
function isObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * @param {unknown} v
 * @returns {v is number}
 */
function isNum(v) {
  return typeof v === "number" && Number.isFinite(v);
}

/** @param {unknown} v */
function lowerId(v) {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}

/** @param {string} v */
function isSafeModelToken(v) {
  return Boolean(v && v !== "auto" && !v.includes("..") && SAFE_MODEL_ID_RE.test(v));
}

// An agent id is a name. It starts with a letter or digit, so text shaped like a command flag is
// never written to the file as if it were an agent.
const SAFE_HARNESS_ID_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;

/** @param {unknown} raw */
function safeHarnessId(raw) {
  const id = normalizeHarnessId(raw);
  return id !== "auto" && SAFE_HARNESS_ID_RE.test(id) ? id : null;
}

/**
 * @param {unknown} source
 * @param {string[]} keys
 */
function pickProbs(source, keys) {
  /** @type {Record<string, number>} */
  const out = {};
  if (!isObject(source)) return out;
  for (const k of keys) {
    if (isNum(source[k])) out[k] = Number(source[k].toFixed(4));
  }
  return out;
}

/** @param {unknown} answers Jev's reply, by question key */
export function normalizeJevSignals(answers) {
  /** @type {Record<string, StoredSignal>} */
  const out = {};
  if (!isObject(answers)) return out;
  for (const key of JEV_SIGNAL_KEYS) {
    const q = /** @type {Record<string, JevQuestion>} */ (JEV_QUESTIONS)[key];
    // The shape an answer should have. Each field is checked below before it is kept.
    const a = /** @type {JevAnswer} */ (answers[key]);
    if (!isObject(a)) continue;
    if (q.type === "noul") {
      if (isNum(a.noul)) out[key] = { type: "noul", noul: Number(a.noul.toFixed(4)) };
    } else if (q.type === "choice") {
      const levels = Object.keys(q.criteria);
      if (!levels.includes(a.choice)) continue;
      /** @type {StoredSignal} */
      const entry = { type: "choice", choice: a.choice };
      if (isNum(a.confidence)) entry.confidence = Number(a.confidence.toFixed(4));
      entry.probabilities = pickProbs(a.probabilities, levels);
      out[key] = entry;
    } else if (q.type === "score") {
      const levels = /** @type {string[]} */ (q.criteria).map((_, i) => String(i));
      if (!isNum(a.score)) continue;
      /** @type {StoredSignal} */
      const entry = { type: "score", score: Number(a.score.toFixed(4)) };
      if (isNum(a.confidence)) entry.confidence = Number(a.confidence.toFixed(4));
      entry.probabilities = pickProbs(a.probabilities, levels);
      out[key] = entry;
    }
  }
  return out;
}

/** @param {unknown} signals what the local router read out of the text */
export function normalizeLocalSignalsSummary(signals) {
  if (!isObject(signals)) return {};
  /** @type {Record<string, StoredSignal>} */
  const out = {};
  if (isNum(signals.scope)) out.scope_size = { type: "score", score: Number(signals.scope.toFixed(2)) };
  if (isNum(signals.depth)) out.reasoning_depth = { type: "score", score: Number(signals.depth.toFixed(2)) };
  if (isNum(signals.parallel))
    out.has_parallel_workstreams = { type: "noul", noul: Number(signals.parallel.toFixed(2)) };
  if (isNum(signals.ambiguity)) out.has_high_ambiguity = { type: "noul", noul: Number(signals.ambiguity.toFixed(2)) };
  if (isNum(signals.needsTranslation)) {
    out.needs_prompt_translation = { type: "noul", noul: Number(signals.needsTranslation.toFixed(2)) };
  }
  return out;
}

/**
 * @param {HistoryInput["overrides"] | null} [overrides]
 * @param {Model[]} [extraModels]
 * @returns {StoredOverrides}
 */
export function normalizeOverrides(overrides, extraModels = []) {
  const e = lowerId(overrides?.effort);
  const mRaw = lowerId(overrides?.model);
  const m = modelById(mRaw, extraModels)?.id ?? (isSafeModelToken(mRaw) ? mRaw : null);
  return {
    harness: safeHarnessId(overrides?.harness),
    model: m,
    effort: EFFORT_ORDER.includes(e) ? e : null,
  };
}

/** @param {unknown} text */
export function assertNoSecrets(text) {
  if (typeof text !== "string") throw new Error("History line must be a string.");
  const idx = SECRET_PATTERNS.findIndex((re) => re.test(text));
  if (idx >= 0) throw new Error(`History line rejected by privacy/format rule ${idx + 1}.`);
}

/** @param {string | number | Date | null} [value] */
function isoTimestamp(value) {
  const d = new Date(value ?? Date.now());
  return (Number.isNaN(d.getTime()) ? new Date() : d).toISOString();
}

/**
 * @param {HistoryInput} [input]
 * @returns {HistoryRecord}
 */
export function buildHistoryRecord({
  timestamp,
  tier = "local",
  latencyMs = 0,
  answers = null,
  localSignals = null,
  mode = "single",
  harness = null,
  model = null,
  effort = null,
  overrides = {},
  extraModels = [],
} = {}) {
  const normTier = VALID_TIERS.includes(tier) ? tier : "local";
  const modelRaw = lowerId(typeof model === "object" ? model?.id : model);
  const safeModel = modelById(modelRaw, extraModels)?.id ?? (isSafeModelToken(modelRaw) ? modelRaw : null);
  const effortId = lowerId(effort);
  const signals =
    normTier !== "local" && isObject(answers)
      ? normalizeJevSignals(answers)
      : normalizeLocalSignalsSummary(localSignals);

  return {
    timestamp: isoTimestamp(timestamp),
    tier: normTier,
    latency_ms: isNum(latencyMs) && latencyMs >= 0 ? Math.round(latencyMs) : null,
    signals,
    mode: VALID_MODES.includes(mode) ? mode : null,
    harness: safeHarnessId(harness),
    model: safeModel,
    effort: EFFORT_ORDER.includes(effortId) ? effortId : null,
    overrides: normalizeOverrides(overrides, extraModels),
  };
}

/** @param {unknown} record */
export function serializeHistoryRecord(record) {
  const keys = isObject(record) ? Object.keys(record) : [];
  if (keys.length !== ALLOWED_HISTORY_KEYS.length || !ALLOWED_HISTORY_KEYS.every((k) => keys.includes(k))) {
    throw new Error(`History record must have exactly keys: ${ALLOWED_HISTORY_KEYS.join(", ")}.`);
  }
  const line = JSON.stringify(record);
  assertNoSecrets(line);
  return line;
}

/**
 * @param {unknown} rawText the file's text; anything else reads as an empty file
 * @param {number} [limit]
 */
export function parseHistoryJsonl(rawText, limit = 50) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    return { entries: [], total: 0, malformed: 0 };
  }
  const lines = rawText.split(/\r?\n/);
  const parsed = [];
  let malformed = 0;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const obj = JSON.parse(line);
      if (!isObject(obj) || typeof obj.timestamp !== "string") {
        malformed += 1;
        continue;
      }
      parsed.push(obj);
    } catch {
      malformed += 1;
    }
  }
  const total = parsed.length;
  const newest = parsed.slice(-Math.max(1, limit)).reverse();
  return { entries: newest, total, malformed };
}

/** @param {unknown} entries lines read back from the file; what each one holds is checked here */
export function summarizeHistory(entries) {
  const list = Array.isArray(entries) ? entries : [];
  let jevCount = 0;
  let clefCount = 0;
  let ollamaCount = 0;
  let localCount = 0;
  /** @type {Record<string, number>} */
  const byMode = { single: 0, orchestrator: 0, team_lead: 0 };
  // Agent names come from the file. A Map, because in Herdr's engine assigning a key such as
  // "constructor" to {} throws.
  const byHarness = new Map();
  const jevLatencies = [];

  for (const r of list) {
    if (r.tier === "jev") {
      jevCount += 1;
      if (isNum(r.latency_ms) && r.latency_ms > 0) jevLatencies.push(r.latency_ms);
    } else if (r.tier === "clef") {
      clefCount += 1;
    } else if (r.tier === "ollama") {
      ollamaCount += 1;
    } else {
      localCount += 1;
    }
    if (Object.hasOwn(byMode, r.mode)) byMode[r.mode] += 1;
    if (r.harness) byHarness.set(String(r.harness), (byHarness.get(String(r.harness)) ?? 0) + 1);
  }

  jevLatencies.sort((a, b) => a - b);
  const medianJevMs = jevLatencies.length ? jevLatencies[Math.floor(jevLatencies.length / 2)] : null;

  return {
    total: list.length,
    jevCount,
    clefCount,
    ollamaCount,
    systemOneCount: jevCount + clefCount + ollamaCount,
    localCount,
    byMode,
    byHarness: Object.fromEntries(byHarness),
    medianJevMs,
  };
}
