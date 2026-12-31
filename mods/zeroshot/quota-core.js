// Pure quota-headroom arithmetic, CLI usage parsers, effort pacing, and rate-limit detection.
// Zero "herdr" or UI imports: runs identically in Node and Herdr's engine (no Intl, no Buffer,
// no setTimeout, no URL; external keys live in Maps or Object.create(null)).

import { cleanLabel, harnessById } from "./catalog.js";
import { isFresh } from "./time-core.js";

/**
 * Every threshold and time limit the quota rules use, in one place (D75, D96-D99).
 */
export const QUOTA_LIMITS = Object.freeze({
  defaultReservePct: 25,
  reserveMinPct: 0,
  reserveMaxPct: 50,
  reservePresets: Object.freeze([0, 15, 25, 35]),
  lowUsedPct: 85,
  lowUsableShare: 0.15,
  soonResetMin: 20,
  defaultCooldownMs: 15 * 60 * 1000,
  maxCooldownMs: 6 * 60 * 60 * 1000,
  codexStopSec: 300,
  usageTtlMs: 5 * 60 * 1000,
  maxReadingAgeSec: 24 * 60 * 60,
  autoSwitchMaxAgeSec: 60 * 60,
  claudeProbeTimeoutMs: 12000,
  agyProbeTimeoutMs: 5000,
  codexLogTimeoutMs: 3000,
  codexLogTailBytes: 65536,
});

/** Fixed failure codes that may cross the usage reader boundary (zero raw CLI prose). */
export const USAGE_FAILURE_CODES = Object.freeze({
  command_shadowed: "Claude's /usage ran a turn instead of the built-in command",
  invalid_response: "Could not read usage output",
  no_response: "Usage check did not answer in time",
  private_folder: "Could not make a private folder for the usage check",
  read_failed: "Usage check could not start",
});

/** Sentinel reason when a harness answered normally and showed no quota windows. */
export const NO_WINDOWS_AFTER_ANSWER = "no_windows_after_answer";

const NOISE = 1e-9;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const CLAUDE_GLOBAL_WINDOWS = new Map([
  ["session", { name: "five_hour", windowMin: 300 }],
  ["week (all models)", { name: "seven_day", windowMin: 10080 }],
]);
const CLAUDE_FAMILY_KEYS = ["opus", "sonnet", "haiku", "fable"];

/**
 * One quota window reported by a harness.
 * @typedef {object} QuotaWindow
 * @property {string} name "five_hour", "seven_day", "primary", "secondary", "weekly", "5h", "monthly_cap", "spend_limit" or "unknown"
 * @property {number} usedPct 0..100
 * @property {number | null} windowMin window length in minutes, or null when unknown
 * @property {number | null} resetsAt epoch seconds, or null when unknown
 * @property {string | null} [family] optional model family ("opus", "sonnet", "haiku", "fable", "other") for scoped limits
 */

/**
 * Normalized usage reading for one harness.
 * @typedef {object} UsageReading
 * @property {string} harness
 * @property {string} source
 * @property {"included" | "metered" | "unknown"} paymentClass
 * @property {QuotaWindow[]} windows
 * @property {QuotaWindow[]} scopedWindows
 * @property {number | null} headroom remaining share of tightest global window (0..1), or null when unknown
 * @property {number | null} takenAt epoch seconds when read, or null
 * @property {number | null} ageSec reading age in seconds, or null
 * @property {number | null} trustedUntil epoch seconds after which reading expires, or null
 * @property {string | null} reason fixed machine reason (e.g. NO_WINDOWS_AFTER_ANSWER)
 * @property {string | null} failureCode one of USAGE_FAILURE_CODES keys, or null
 * @property {string | null} note concise human-readable note (no secrets or account names)
 * @property {boolean} [kept] true when standing in after a failed refresh
 */

/**
 * Active runtime rate-limit cooldown in module memory.
 * @typedef {object} RateLimitCooldown
 * @property {number} startedMs
 * @property {number} untilMs
 * @property {string} reason fixed short reason
 */

/**
 * Evaluated window with tapering reserve arithmetic.
 * @typedef {object} EvaluatedWindow
 * @property {string} name
 * @property {number} usedPct
 * @property {number} left
 * @property {number} reserveNow
 * @property {number} usable
 * @property {number | null} resetsInMin
 * @property {number | null} resetsAtMs
 * @property {string | null} [family]
 */

/**
 * Evaluated quota state for one harness at `nowMs`.
 * @typedef {object} AgentQuotaState
 * @property {string} harness
 * @property {"available" | "low" | "reserved" | "exhausted" | "unknown"} status
 * @property {"included" | "metered" | "unknown"} paymentClass
 * @property {number | null} headroom 0..1 raw remaining share of tightest global window
 * @property {number | null} usable 0..1 remaining share after tapering reserve
 * @property {number | null} tightestUsedPct 0..100 used percentage of tightest window
 * @property {number | null} roomAtMs epoch ms when usable room returns (> 0), or null
 * @property {number | null} resetsInMin minutes until room returns (or tightest reset), or null
 * @property {number | null} ageSec reading age in seconds, or null
 * @property {boolean} coolingDown true when an active runtime cooldown applies
 * @property {boolean} [kept] true when the reading stands in for a check that failed since
 * @property {string | null} failureCode
 * @property {string | null} note
 * @property {EvaluatedWindow[]} windows
 * @property {EvaluatedWindow[]} scopedWindows
 * @property {string} badge short status label for UI rows and tooltips
 */

/**
 * Frozen quota verdict captured at Enter so post-translation routing cannot change what was drawn (D39, D98).
 * @typedef {object} FrozenQuotaVerdict
 * @property {true} frozen
 * @property {string | null} harness frozen chosen agent id
 * @property {string | null} [harnessSource] who chose the frozen agent ("quota", "habit", "start", "builtin", ...)
 * @property {"available" | "low" | "reserved" | "exhausted" | "unknown"} status
 * @property {string | null} switchedFrom agent skipped due to quota when auto-switch acted
 * @property {string | null} pacedEffort effort after pacing, or null when not paced
 * @property {string | null} fromEffort effort before pacing, or null
 * @property {string | null} warning plain-English quota warning shown to the user
 * @property {TranslatorLimited} [translatorLimited] set only when the rewrite is skipped for quota
 */

/**
 * The agent that would have done the rewrite, and why it is not asked to.
 * @typedef {object} TranslatorLimited
 * @property {string} harness
 * @property {string} reason one plain line, to show
 */

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
function isObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * @param {unknown} v
 * @returns {v is number}
 */
function isFin(v) {
  return typeof v === "number" && Number.isFinite(v);
}

/**
 * Whole-percent remaining share, never rounding a tiny positive share down to 0.
 * @param {number} share
 * @returns {number}
 */
export function leftShare(share) {
  if (!isFin(share) || share <= NOISE) return 0;
  return Math.max(0.01, Math.min(1, Math.round(share * 100) / 100));
}

/**
 * Clamp user-configured reserve percentage to QUOTA_LIMITS.reserveMinPct..reserveMaxPct.
 * @param {unknown} raw
 * @returns {number}
 */
export function normalizeReservePct(raw) {
  const n = typeof raw === "number" ? raw : Number.NaN;
  if (!Number.isFinite(n)) return QUOTA_LIMITS.defaultReservePct;
  const rounded = Math.round(n);
  return Math.max(QUOTA_LIMITS.reserveMinPct, Math.min(QUOTA_LIMITS.reserveMaxPct, rounded));
}

/**
 * Manual ISO-8601 timestamp parser using Date.UTC only (no reliance on engine-specific Date.parse).
 * Accepts `YYYY-MM-DDTHH:MM:SS(.fffffffff)?(Z|±HH:MM|±HHMM)`.
 * @param {unknown} text
 * @returns {number | null} epoch seconds, or null
 */
export function parseIsoTimestampSec(text) {
  if (typeof text !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$/i.exec(
    text.trim(),
  );
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) return null;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > maxDay) return null;
  const secClamped = Math.min(59, second);
  let offsetSec = 0;
  if (m[8].toUpperCase() !== "Z") {
    const sign = m[8][0] === "-" ? -1 : 1;
    const digits = m[8].slice(1).replace(":", "");
    const oh = Number(digits.slice(0, 2));
    const om = Number(digits.slice(2, 4));
    if (oh > 23 || om > 59) return null;
    offsetSec = sign * (oh * 3600 + om * 60);
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, secClamped) - offsetSec * 1000;
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/**
 * Relative reset duration such as `in 2h 15m`, `in 45 min`, `in 2h20m59s`.
 * @param {unknown} text
 * @returns {number | null} duration in seconds, or null
 */
export function parseRelativeDurationSec(text) {
  if (typeof text !== "string") return null;
  const m =
    /\bin\s+(?:(\d+)\s*d(?:ays?)?\s*)?(?:(\d+)\s*h(?:ours?|rs?)?\s*)?(?:(\d+)\s*m(?:in(?:utes?|s)?)?\s*)?(?:(\d+)\s*s(?:ec(?:onds?|s)?)?)?\b/i.exec(
      text,
    );
  if (!m || (!m[1] && !m[2] && !m[3] && !m[4])) return null;
  const days = Number(m[1] ?? 0);
  const hours = Number(m[2] ?? 0);
  const mins = Number(m[3] ?? 0);
  const secs = Number(m[4] ?? 0);
  const total = days * 86400 + hours * 3600 + mins * 60 + secs;
  return total > 0 && Number.isFinite(total) ? total : null;
}

/**
 * Parse a timezone suffix in parentheses: returns UTC offset in minutes when explicit (`UTC`, `GMT`,
 * `Z`, `UTC+2`, `GMT-05:00`), or `null` for an IANA zone name (handled only with `useLocalDate`).
 * @param {string} zone
 * @returns {number | null}
 */
function parseExplicitZoneOffsetMin(zone) {
  const z = zone.trim().toUpperCase();
  if (z === "UTC" || z === "GMT" || z === "Z") return 0;
  const m = /^(?:UTC|GMT)([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(z);
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  const h = Number(m[2]);
  const mi = Number(m[3] ?? 0);
  if (h > 14 || mi > 59) return null;
  return sign * (h * 60 + mi);
}

/**
 * Parse Claude `/usage` reset text without `Intl` (D30).
 * Supports:
 *   - ISO timestamps (`2027-01-01T23:00:00Z`)
 *   - Relative durations (`in 2h 15m`)
 *   - `Jan 1, 2027 at 4pm (America/New_York)` (explicit year, observed on Claude Code 2.1.358)
 *   - `Oct 5 at 3:59pm (UTC)` / `Oct 5 at 3:59pm (Europe/Berlin)` (year inferred nearest now)
 *   - `3:59pm (UTC)` / `4pm (America/New_York)` (same-day / next occurrence within 24h)
 *
 * Always adds +59s (end of the shown minute) so a full window never rolls over up to a minute early.
 * Named IANA zones resolve via local `Date(y, m, d, h, mi, 59)` ONLY when `useLocalDate` is true
 * (runtime on this computer, where Claude prints this machine's zone); in deterministic tests
 * without `useLocalDate`, unresolved IANA zones return `null` (holding full reserve safely).
 *
 * @param {unknown} text
 * @param {number} nowSec
 * @param {number} [maxSec]
 * @param {{ useLocalDate?: boolean }} [opts]
 * @returns {number | null} epoch seconds, or null
 */
export function parseClaudeReset(text, nowSec, maxSec = Number.POSITIVE_INFINITY, { useLocalDate = false } = {}) {
  const s = typeof text === "string" ? text.trim() : "";
  if (!s || !isFin(nowSec)) return null;

  const iso = parseIsoTimestampSec(s);
  if (iso !== null) return Math.abs(iso - nowSec) <= maxSec ? iso : null;

  const rel = parseRelativeDurationSec(s);
  if (rel !== null) return rel <= maxSec ? Math.floor(nowSec + rel) : null;

  const dated =
    /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,\s*(\d{4}))?\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*(?:\(([A-Za-z0-9_+\-/]+)\))?$/i.exec(
      s,
    );
  const timeOnly = !dated ? /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*(?:\(([A-Za-z0-9_+\-/]+)\))?$/i.exec(s) : null;
  if (!dated && !timeOnly) return null;

  const zoneRaw = dated ? (dated[7] ?? "") : (timeOnly?.[4] ?? "");
  const explicitOffset = zoneRaw ? parseExplicitZoneOffsetMin(zoneRaw) : null;
  if (explicitOffset === null && !useLocalDate) return null;

  /**
   * @param {number} year
   * @param {number} monthIdx
   * @param {number} day
   * @param {number} hour
   * @param {number} minute
   * @returns {number | null}
   */
  const toEpochEndOfMinute = (year, monthIdx, day, hour, minute) => {
    const maxDay = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    if (day < 1 || day > maxDay) return null;
    if (explicitOffset !== null) {
      const ms = Date.UTC(year, monthIdx, day, hour, minute, 59) - explicitOffset * 60000;
      return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
    }
    const local = new Date(year, monthIdx, day, hour, minute, 59);
    const ms = local.getTime();
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  };

  if (dated) {
    const mo = MONTHS.indexOf(dated[1].toLowerCase());
    const day = Number(dated[2]);
    const explicitYear = dated[3] ? Number(dated[3]) : null;
    const h12 = Number(dated[4]);
    const mi = Number(dated[5] ?? 0);
    if (mo < 0 || day < 1 || h12 < 1 || h12 > 12 || mi > 59) return null;
    const hour = (h12 % 12) + (dated[6].toLowerCase() === "pm" ? 12 : 0);

    if (explicitYear !== null) {
      const sec = toEpochEndOfMinute(explicitYear, mo, day, hour, mi);
      return sec !== null && Math.abs(sec - nowSec) <= maxSec ? sec : null;
    }
    const baseYear =
      explicitOffset !== null ? new Date(nowSec * 1000).getUTCFullYear() : new Date(nowSec * 1000).getFullYear();
    const candidates = [baseYear - 1, baseYear, baseYear + 1]
      .map((y) => toEpochEndOfMinute(y, mo, day, hour, mi))
      .filter((sec) => sec !== null);
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => Math.abs(a - nowSec) - Math.abs(b - nowSec));
    const best = candidates[0];
    return Math.abs(best - nowSec) <= maxSec ? best : null;
  }

  // Time-only reset (e.g. `4pm (UTC)`): choose today or tomorrow closest to [now - 60s, now + 24h].
  const h12 = Number(timeOnly?.[1] ?? 0);
  const mi = Number(timeOnly?.[2] ?? 0);
  if (h12 < 1 || h12 > 12 || mi > 59) return null;
  const hour = (h12 % 12) + ((timeOnly?.[3] ?? "").toLowerCase() === "pm" ? 12 : 0);
  const nowDate = new Date(nowSec * 1000 + (explicitOffset !== null ? explicitOffset * 60000 : 0));
  const y = explicitOffset !== null ? nowDate.getUTCFullYear() : nowDate.getFullYear();
  const m = explicitOffset !== null ? nowDate.getUTCMonth() : nowDate.getMonth();
  const d = explicitOffset !== null ? nowDate.getUTCDate() : nowDate.getDate();
  const today = toEpochEndOfMinute(y, m, d, hour, mi);
  if (today === null) return null;
  const sec = today >= nowSec - 60 ? today : today + 86400;
  return Math.abs(sec - nowSec) <= maxSec ? sec : null;
}

/**
 * Normalize a Claude model-scoped weekly label such as `Fable`, `Opus`, `Sonnet` into a fixed family enum.
 * @param {string} scopeName
 * @returns {string}
 */
export function claudeScopeFamily(scopeName) {
  const lower = String(scopeName ?? "")
    .trim()
    .toLowerCase();
  for (const family of CLAUDE_FAMILY_KEYS) {
    if (lower.includes(family)) return family;
  }
  return "other";
}

/**
 * Map a Claude model id (e.g. `opus`, `claude-sonnet-4-5`, `haiku`) to its weekly-limit family, or null.
 * @param {unknown} modelId
 * @returns {string | null}
 */
export function modelFamilyForClaude(modelId) {
  const lower = String(modelId ?? "")
    .trim()
    .toLowerCase();
  if (!lower) return null;
  for (const family of CLAUDE_FAMILY_KEYS) {
    if (lower.includes(family)) return family;
  }
  return null;
}

/**
 * Whether a window has reset since it was recorded. Caps roll over only when their reset lies
 * strictly after the reading timestamp (never rolling back a synthetic past cap).
 * @param {QuotaWindow} w
 * @param {number | null} tsSec
 * @param {number} nowSec
 * @returns {boolean}
 */
function windowRolledOver(w, tsSec, nowSec) {
  if (!isFin(w.resetsAt) || w.resetsAt <= 0 || w.resetsAt >= nowSec) return false;
  if ((w.name === "monthly_cap" || w.name === "spend_limit") && (!isFin(tsSec) || tsSec <= 0 || w.resetsAt <= tsSec)) {
    return false;
  }
  return true;
}

/**
 * Summarize a raw set of windows into a validated UsageReading.
 * Rejects negative ages (D26) and expired `trustedUntil` readings.
 * @param {object} input
 * @param {string} input.harness
 * @param {string} input.source
 * @param {number | null} [input.tsSec]
 * @param {number} [input.nowSec]
 * @param {QuotaWindow[]} [input.windows]
 * @param {QuotaWindow[]} [input.scopedWindows]
 * @param {"included" | "metered" | "unknown"} [input.paymentClass]
 * @param {string | null} [input.reason]
 * @param {string | null} [input.failureCode]
 * @param {string | null} [input.note]
 * @param {number | null} [input.trustedUntil]
 * @param {boolean} [input.kept]
 * @returns {UsageReading}
 */
export function summarizeUsageReading({
  harness,
  source,
  tsSec = null,
  nowSec = Date.now() / 1000,
  windows = [],
  scopedWindows = [],
  paymentClass,
  reason = null,
  failureCode = null,
  note = null,
  trustedUntil = null,
  kept = false,
}) {
  const safeFailure =
    typeof failureCode === "string" && Object.hasOwn(USAGE_FAILURE_CODES, failureCode)
      ? /** @type {keyof typeof USAGE_FAILURE_CODES} */ (failureCode)
      : null;
  const ageSec = isFin(tsSec) && tsSec > 0 ? Math.round(nowSec - tsSec) : null;
  const ageBad = ageSec !== null && (ageSec < 0 || ageSec >= QUOTA_LIMITS.maxReadingAgeSec);
  const expiredTrust = isFin(trustedUntil) && (nowSec >= trustedUntil || !isFin(tsSec) || nowSec < tsSec);

  if (ageBad || expiredTrust) {
    return {
      harness,
      source,
      paymentClass: "unknown",
      windows: [],
      scopedWindows: [],
      headroom: null,
      takenAt: isFin(tsSec) && tsSec > 0 ? tsSec : null,
      ageSec,
      trustedUntil: isFin(trustedUntil) ? trustedUntil : null,
      reason: null,
      failureCode: safeFailure,
      note: "Usage reading expired; remaining capacity is unknown",
      ...(kept ? { kept: true } : {}),
    };
  }

  /** @param {QuotaWindow[]} list */
  const cleanWindows = (list) =>
    (Array.isArray(list) ? list : [])
      .filter((w) => isObj(w) && isFin(w.usedPct) && w.usedPct >= 0)
      .map((w) => {
        const clamped = Math.min(100, Math.max(0, w.usedPct));
        const rolled = windowRolledOver(w, tsSec, nowSec);
        return {
          name: typeof w.name === "string" && w.name ? w.name : "unknown",
          usedPct: rolled ? 0 : clamped,
          windowMin: isFin(w.windowMin) && w.windowMin > 0 ? w.windowMin : null,
          resetsAt: isFin(w.resetsAt) && w.resetsAt > 0 ? w.resetsAt : null,
          ...(w.family ? { family: w.family } : {}),
        };
      });

  const live = cleanWindows(windows);
  const scoped = cleanWindows(scopedWindows);
  const cls = paymentClass ?? (live.length > 0 ? "included" : "unknown");
  const headroom = live.length > 0 ? Math.min(...live.map((w) => Math.max(0, 1 - w.usedPct / 100))) : null;

  return {
    harness,
    source,
    paymentClass: cls,
    windows: live,
    scopedWindows: scoped,
    headroom,
    takenAt: isFin(tsSec) && tsSec > 0 ? tsSec : null,
    ageSec,
    trustedUntil: isFin(trustedUntil) ? trustedUntil : null,
    reason,
    failureCode: safeFailure,
    note: note || (safeFailure ? USAGE_FAILURE_CODES[safeFailure] : null),
    ...(kept ? { kept: true } : {}),
  };
}

/**
 * Parse Claude Code's `claude --print ... --output-format json -- /usage` output.
 * Requires `num_turns === 0`, `total_cost_usd === 0` (when present), `is_error === false`, `subtype === "success"`.
 * @param {number} code
 * @param {string} [stdout]
 * @param {string} [stderr]
 * @param {{ nowSec?: number, useLocalDate?: boolean, isMeteredAuth?: boolean }} [opts]
 * @returns {UsageReading}
 */
export function parseClaudeUsageOutput(
  code,
  stdout = "",
  stderr = "",
  { nowSec = Date.now() / 1000, useLocalDate = false, isMeteredAuth = false } = {},
) {
  /** @param {keyof typeof USAGE_FAILURE_CODES} failureCode */
  const fail = (failureCode) =>
    summarizeUsageReading({ harness: "claude", source: "claude /usage", nowSec, failureCode });
  if (code !== 0) {
    const empty = !String(stdout ?? "").trim() && !String(stderr ?? "").trim();
    return fail(empty ? "no_response" : "invalid_response");
  }
  const raw = String(stdout ?? "").trim();
  if (!raw) return fail("no_response");

  /** @type {Record<string, unknown> | null} */
  let env = null;
  try {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(raw.slice(start, end + 1));
      if (isObj(parsed)) env = parsed;
    }
  } catch {}
  if (!env) return fail("invalid_response");

  if (env.num_turns !== 0 || (isFin(env.total_cost_usd) && env.total_cost_usd > 0)) {
    return fail("command_shadowed");
  }
  if (env.is_error === true || env.subtype !== "success" || typeof env.result !== "string" || !env.result.trim()) {
    return fail("invalid_response");
  }

  /** @type {QuotaWindow[]} */
  const windows = [];
  /** @type {QuotaWindow[]} */
  const scopedWindows = [];
  /** @type {string[]} */
  const unreadResets = [];
  let unparsed = 0;

  for (const rawLine of env.result.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = /^Current (session|week \(([^)]*)\))\s*:\s*(\d+(?:\.\d+)?)%\s*used((?:\s*·[^·]*)*)$/i.exec(line);
    if (!m) {
      if (/^current (?:session|week)\b/i.test(line)) unparsed += 1;
      continue;
    }
    const parts = m[4]
      .split("·")
      .slice(1)
      .map((part) => part.trim());
    if (parts.some((part) => !part || /^resets$/i.test(part))) {
      unparsed += 1;
      continue;
    }
    const usedPct = Math.min(100, Number(m[3]));
    const key = m[1].toLowerCase();
    const globalSpec = CLAUDE_GLOBAL_WINDOWS.get(key);
    const aboutReset = parts.filter((part) => /reset|renew/i.test(part));
    const resetText = aboutReset.length === 1 ? (/^resets\s+(.+)$/i.exec(aboutReset[0])?.[1] ?? null) : null;

    if (globalSpec) {
      const resetsAt = resetText
        ? parseClaudeReset(resetText, nowSec, globalSpec.windowMin * 60 + 86400, { useLocalDate })
        : null;
      if (aboutReset.length > 0 && resetsAt === null) unreadResets.push(globalSpec.name);
      windows.push({ name: globalSpec.name, usedPct, windowMin: globalSpec.windowMin, resetsAt });
    } else {
      const family = claudeScopeFamily(m[2] ?? "");
      const resetsAt = resetText ? parseClaudeReset(resetText, nowSec, 10080 * 60 + 86400, { useLocalDate }) : null;
      scopedWindows.push({ name: `seven_day_${family}`, usedPct, windowMin: 10080, resetsAt, family });
    }
  }

  if (windows.length === 0 && scopedWindows.length === 0 && unparsed > 0) {
    return fail("invalid_response");
  }
  if (windows.length === 0 && scopedWindows.length === 0) {
    return summarizeUsageReading({
      harness: "claude",
      source: "claude /usage",
      tsSec: nowSec,
      nowSec,
      paymentClass: isMeteredAuth ? "metered" : "unknown",
      reason: NO_WINDOWS_AFTER_ANSWER,
      note: isMeteredAuth ? "Metered Claude account (no fixed quota windows)" : "Claude reported no usage windows",
    });
  }

  const notes = [];
  if (scopedWindows.length > 0) {
    const highest = Math.round(Math.max(...scopedWindows.map((w) => w.usedPct)));
    notes.push(
      `plus ${scopedWindows.length} model-specific weekly limit${scopedWindows.length === 1 ? "" : "s"} (highest ${highest}% used)`,
    );
  }
  if (unreadResets.length > 0) {
    notes.push(`reset time unread for ${unreadResets.join(", ")}`);
  }

  return summarizeUsageReading({
    harness: "claude",
    source: "claude /usage",
    tsSec: nowSec,
    nowSec,
    windows,
    scopedWindows,
    paymentClass: "included",
    note: notes.length > 0 ? notes.join("; ") : null,
  });
}

/**
 * Parse Antigravity's `agy -p /usage --output-format json` output (verified on agy 1.6.1).
 * Requires `status === "SUCCESS"`, `num_turns === 0`, and `command.name === "usage"`.
 * @param {number} code
 * @param {string} [stdout]
 * @param {string} [stderr]
 * @param {{ nowSec?: number }} [opts]
 * @returns {UsageReading}
 */
export function parseAgyUsageOutput(code, stdout = "", stderr = "", { nowSec = Date.now() / 1000 } = {}) {
  /** @param {keyof typeof USAGE_FAILURE_CODES} failureCode */
  const fail = (failureCode) =>
    summarizeUsageReading({ harness: "antigravity", source: "agy /usage", nowSec, failureCode });
  if (code !== 0) {
    const empty = !String(stdout ?? "").trim() && !String(stderr ?? "").trim();
    return fail(empty ? "no_response" : "invalid_response");
  }
  const raw = String(stdout ?? "").trim();
  if (!raw) return fail("no_response");

  /** @type {Record<string, unknown> | null} */
  let env = null;
  try {
    const parsed = JSON.parse(raw);
    if (isObj(parsed)) env = parsed;
  } catch {}
  if (!env) return fail("invalid_response");

  if (env.num_turns !== 0) return fail("command_shadowed");
  const cmd = isObj(env.command) ? env.command : null;
  const data = cmd && isObj(cmd.data) ? cmd.data : null;
  const groups = data && Array.isArray(data.groups) ? data.groups : null;
  if (env.status !== "SUCCESS" || cmd?.name !== "usage" || !groups) return fail("invalid_response");

  const own = groups.find((g) => isObj(g) && typeof g.name === "string" && /gemini/i.test(g.name));
  if (!isObj(own) || !Array.isArray(own.buckets) || own.buckets.length === 0) return fail("invalid_response");

  const windowMins = new Map([
    ["weekly", 10080],
    ["5h", 300],
  ]);
  /** @type {QuotaWindow[]} */
  const windows = [];
  for (const b of own.buckets) {
    if (!isObj(b) || !isFin(b.remaining_fraction) || b.remaining_fraction < 0 || b.remaining_fraction > 1) {
      return fail("invalid_response");
    }
    const rawName = typeof b.window === "string" ? b.window.trim().toLowerCase() : "unknown";
    const name = windowMins.has(rawName) ? rawName : "unknown";
    const resetsAt = parseIsoTimestampSec(b.reset_time);
    windows.push({
      name,
      usedPct: Math.min(100, Math.max(0, (1 - b.remaining_fraction) * 100)),
      windowMin: windowMins.get(name) ?? null,
      resetsAt,
    });
  }

  return summarizeUsageReading({
    harness: "antigravity",
    source: "agy /usage",
    tsSec: nowSec,
    nowSec,
    windows,
    paymentClass: "included",
    note: "Gemini pool",
  });
}

/**
 * Duration in minutes for a monthly cap resetting on the 1st at 00:00 UTC (allows +1s jitter).
 * @param {number | null} resetsAt
 * @returns {number | null}
 */
export function monthMinutes(resetsAt) {
  if (!isFin(resetsAt) || resetsAt <= 0) return null;
  const d = new Date(resetsAt * 1000);
  if (d.getUTCDate() !== 1 || d.getUTCHours() !== 0 || d.getUTCMinutes() !== 0 || d.getUTCSeconds() > 1) return null;
  d.setUTCSeconds(0, 0);
  return Math.round((d.getTime() - Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)) / 60000);
}

/**
 * Parse a Codex `rate_limits` object (supports both camelCase app-server and snake_case session log).
 * Copies strictly numeric fields; never preserves prompt or message prose.
 * @param {unknown} input
 * @param {{ source?: string, tsSec?: number | null, nowSec?: number }} [opts]
 * @returns {UsageReading}
 */
export function parseCodexRateLimits(input, { source = "session log", tsSec = null, nowSec = Date.now() / 1000 } = {}) {
  if (!isObj(input)) {
    return summarizeUsageReading({ harness: "codex", source, tsSec, nowSec });
  }
  /**
   * @param {Record<string, unknown>} obj
   * @param {string} camel
   * @param {string} snake
   */
  const pick = (obj, camel, snake) => (Object.hasOwn(obj, camel) ? obj[camel] : obj[snake]);

  /** @type {QuotaWindow[]} */
  const windows = [];
  for (const key of ["primary", "secondary"]) {
    const rawW = input[key];
    if (!isObj(rawW)) continue;
    const used = pick(rawW, "usedPercent", "used_percent");
    const winMin = pick(rawW, "windowDurationMins", "window_minutes");
    const resets = pick(rawW, "resetsAt", "resets_at");
    if (!isFin(used)) continue;
    windows.push({
      name: key,
      usedPct: Math.min(100, Math.max(0, used)),
      windowMin: isFin(winMin) && winMin > 0 ? winMin : null,
      resetsAt: isFin(resets) && resets > 0 ? resets : null,
    });
  }

  const cap = pick(input, "individualLimit", "individual_limit");
  const stopped = pick(input, "spendControlReached", "spend_control_reached") === true;
  const credits = isObj(input.credits) ? input.credits : null;
  /** @type {string[]} */
  const notes = [];

  if (isObj(cap)) {
    const rem = pick(cap, "remainingPercent", "remaining_percent");
    const resets = pick(cap, "resetsAt", "resets_at");
    const resetsAt = isFin(resets) && resets > 0 ? resets : null;
    if (stopped || isFin(rem)) {
      windows.push({
        name: "monthly_cap",
        usedPct: stopped ? 100 : Math.min(100, Math.max(0, 100 - Number(rem))),
        windowMin: monthMinutes(resetsAt),
        resetsAt,
      });
    }
  }

  /** @type {number | null} */
  let trustedUntil = null;
  if (stopped && !isObj(cap)) {
    if (!isFin(tsSec) || nowSec - tsSec < 0 || nowSec - tsSec >= QUOTA_LIMITS.codexStopSec) {
      return summarizeUsageReading({
        harness: "codex",
        source,
        tsSec,
        nowSec,
        note: "Spend control stop expired; remaining capacity is unknown",
      });
    }
    windows.push({ name: "spend_limit", usedPct: 100, windowMin: null, resetsAt: null });
    trustedUntil = tsSec + QUOTA_LIMITS.codexStopSec;
  }

  if (stopped) notes.push("spend control reached");
  const hasCredits = Boolean(credits && (credits.unlimited === true || pick(credits, "hasCredits", "has_credits")));
  const metered = !isObj(cap) && windows.length === 0 && hasCredits;
  if (metered) notes.push("metered Codex account (no fixed quota window)");

  return summarizeUsageReading({
    harness: "codex",
    source,
    tsSec,
    nowSec,
    windows,
    paymentClass: isObj(cap) || stopped || metered ? "metered" : undefined,
    trustedUntil,
    note: notes.length > 0 ? notes.join("; ") : null,
  });
}

/**
 * Extract a Codex UsageReading from a single JSONL event line from `~/.codex/sessions`.
 * Strictly requires a token-count event shape so pasted user messages mentioning "rate_limits"
 * are never mistaken for real rate limit telemetry (P1-11).
 * @param {unknown} line
 * @param {number} [nowSec]
 * @returns {UsageReading | null}
 */
export function parseCodexSessionLine(line, nowSec = Date.now() / 1000) {
  if (typeof line !== "string" || !line.includes('"rate_limits"')) return null;
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObj(parsed)) return null;
  const payload = isObj(parsed.payload) ? parsed.payload : null;
  // Accept ONLY token_count events (Codex rollout format) — never user/assistant message events.
  if (parsed.type !== "event_msg" || payload?.type !== "token_count") return null;
  const info = isObj(payload.info) ? payload.info : null;
  const rl = isObj(payload.rate_limits) ? payload.rate_limits : isObj(info?.rate_limits) ? info.rate_limits : null;
  if (!rl) return null;
  const tsSec = parseIsoTimestampSec(parsed.timestamp);
  return parseCodexRateLimits(rl, { source: "session log", tsSec, nowSec });
}

/**
 * When a window at 0 usable room will have room again (epoch seconds), or null if unknown.
 * Special-cases `reserve === 0` so there is never division by zero (P1-10).
 * @param {QuotaWindow} w
 * @param {number} reserve 0..0.5
 * @param {number} nowSec
 * @returns {number | null}
 */
function windowRoomAgainSec(w, reserve, nowSec) {
  if (!isFin(w.resetsAt) || w.resetsAt <= nowSec - 60) return null;
  const left = 1 - w.usedPct / 100 - NOISE;
  if (left > 0 && reserve > 0 && isFin(w.windowMin) && w.windowMin > 0) {
    return Math.max(nowSec, w.resetsAt - (left / reserve) * w.windowMin * 60);
  }
  return w.resetsAt;
}

/**
 * Format minutes into a crisp human duration like `14m`, `2h 10m`, `3d`.
 * @param {number | null} mins
 * @returns {string}
 */
export function formatResetCountdown(mins) {
  if (!isFin(mins) || mins <= 0) return "soon";
  const rounded = Math.max(1, Math.ceil(mins));
  if (rounded < 60) return `${rounded}m`;
  const hours = Math.floor(rounded / 60);
  const rem = rounded % 60;
  if (hours < 48) return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

/**
 * Evaluate one agent's live quota state using tapering interactive reserve (routr math) + cooldowns.
 * @param {string} harness
 * @param {UsageReading | null | undefined} reading
 * @param {RateLimitCooldown | null | undefined} cooldown
 * @param {{ reservePct?: number, nowMs?: number, modelId?: string | null }} [opts]
 * @returns {AgentQuotaState}
 */
export function evaluateAgentQuota(
  harness,
  reading,
  cooldown = null,
  { reservePct = QUOTA_LIMITS.defaultReservePct, nowMs = Date.now(), modelId = null } = {},
) {
  const nowSec = nowMs / 1000;
  const reserve = normalizeReservePct(reservePct) / 100;

  // Single source of truth for cooldowns (P1-5): ends only on expiry or explicit Clear,
  // never silently cleared by a usage probe or Codex session log line.
  const activeCooldown =
    isObj(cooldown) &&
    isFin(cooldown.startedMs) &&
    isFin(cooldown.untilMs) &&
    cooldown.untilMs > nowMs &&
    isFresh(cooldown.startedMs, nowMs, QUOTA_LIMITS.maxCooldownMs)
      ? cooldown
      : null;

  // Re-summarize against current `nowSec` so lapsed windows roll over and stale readings expire.
  const current = reading
    ? summarizeUsageReading({
        harness,
        source: reading.source,
        tsSec: reading.takenAt,
        nowSec,
        windows: reading.windows,
        scopedWindows: reading.scopedWindows,
        paymentClass: reading.paymentClass,
        reason: reading.reason,
        failureCode: reading.failureCode,
        note: reading.note,
        trustedUntil: reading.trustedUntil,
        kept: reading.kept,
      })
    : null;

  /** @param {QuotaWindow} w */
  const evalWindow = (w) => {
    const ahead =
      isFin(w.resetsAt) && w.resetsAt > nowSec && isFin(w.windowMin) && w.windowMin > 0
        ? Math.min(1, Math.max(0, (w.resetsAt - nowSec) / (w.windowMin * 60)))
        : 1;
    const left = Math.max(0, 1 - w.usedPct / 100);
    const reserveNow = Math.round(reserve * ahead * 100) / 100;
    const usable = leftShare(left - reserve * ahead);
    const resetsInMin = isFin(w.resetsAt) && w.resetsAt > nowSec ? (w.resetsAt - nowSec) / 60 : null;
    return {
      name: w.name,
      usedPct: Math.round(w.usedPct),
      left: leftShare(left),
      reserveNow,
      usable,
      resetsInMin,
      resetsAtMs: isFin(w.resetsAt) ? Math.ceil(w.resetsAt * 1000) : null,
      ...(w.family ? { family: w.family } : {}),
    };
  };

  const evalWindows = (current?.windows ?? []).map(evalWindow);
  const evalScoped = (current?.scopedWindows ?? []).map(evalWindow);

  // Include a Claude model-specific weekly limit when it matches the chosen model family (P1-10).
  const targetFamily = harness === "claude" ? modelFamilyForClaude(modelId) : null;
  const matchingScoped = targetFamily ? evalScoped.filter((w) => w.family === targetFamily) : [];
  const binding = [...evalWindows, ...matchingScoped];

  if (activeCooldown) {
    const resetsInMin = (activeCooldown.untilMs - nowMs) / 60000;
    return {
      harness,
      status: "exhausted",
      paymentClass: current?.paymentClass ?? "unknown",
      headroom: 0,
      usable: 0,
      tightestUsedPct: 100,
      roomAtMs: activeCooldown.untilMs,
      resetsInMin,
      ageSec: current?.ageSec ?? null,
      kept: current?.kept === true,
      coolingDown: true,
      failureCode: current?.failureCode ?? null,
      note: activeCooldown.reason,
      windows: evalWindows,
      scopedWindows: evalScoped,
      badge: `Rate-limited · resets in ${formatResetCountdown(resetsInMin)}`,
    };
  }

  if (binding.length === 0) {
    const isMetered = current?.paymentClass === "metered";
    return {
      harness,
      status: "unknown",
      paymentClass: current?.paymentClass ?? "unknown",
      headroom: null,
      usable: null,
      tightestUsedPct: null,
      roomAtMs: null,
      resetsInMin: null,
      ageSec: current?.ageSec ?? null,
      kept: current?.kept === true,
      coolingDown: false,
      failureCode: current?.failureCode ?? null,
      note: current?.note ?? null,
      windows: evalWindows,
      scopedWindows: evalScoped,
      badge: isMetered ? "Metered" : "",
    };
  }

  const rawHeadroom = Math.min(...binding.map((w) => w.left));
  const usable = Math.min(...binding.map((w) => w.usable));
  const tightestUsedPct = Math.max(...binding.map((w) => w.usedPct));
  const rawBinding = [
    ...(current?.windows ?? []),
    ...(targetFamily ? (current?.scopedWindows ?? []).filter((w) => w.family === targetFamily) : []),
  ];

  // When usable === 0, room returns only when EVERY zero-usable window has room again.
  const shutTimes = rawBinding
    .filter((_, idx) => binding[idx]?.usable === 0)
    .map((w) => windowRoomAgainSec(w, reserve, nowSec));
  const roomAtSec = shutTimes.length > 0 && shutTimes.every((t) => t !== null) ? Math.max(...shutTimes) : null;
  const roomAtMs = roomAtSec !== null ? Math.ceil(roomAtSec * 1000) : null;

  // Tightest reset time even when low (not yet shut) for UI hints.
  const tightestWindow = binding.reduce((worst, w) => (w.usedPct > worst.usedPct ? w : worst), binding[0]);
  const resetsInMin = roomAtMs !== null ? Math.max(0, (roomAtMs - nowMs) / 60000) : tightestWindow.resetsInMin;

  /** @type {AgentQuotaState["status"]} */
  let status = "available";
  if (rawHeadroom <= 0) status = "exhausted";
  else if (usable <= 0) status = "reserved";
  else if (tightestUsedPct >= QUOTA_LIMITS.lowUsedPct || usable < QUOTA_LIMITS.lowUsableShare) status = "low";

  // When no specific model family is known yet, a capped/reserved model-specific weekly limit still
  // surfaces at least `low` so the user is warned before picking a model in that family (P1-6).
  const worstScoped =
    !targetFamily && evalScoped.length > 0
      ? evalScoped.reduce((worst, w) => (w.usedPct > worst.usedPct ? w : worst), evalScoped[0])
      : null;
  if (status === "available" && worstScoped && (worstScoped.usedPct >= 100 || worstScoped.usable <= 0)) {
    status = "low";
  }

  const ageLabel =
    current?.source === "session log" && isFin(current?.ageSec) && current.ageSec >= 60
      ? ` (${Math.round(current.ageSec / 60)}m ago)`
      : "";
  const resetSuffix = resetsInMin !== null ? ` · resets in ${formatResetCountdown(resetsInMin)}` : "";
  const scopedSuffix =
    worstScoped && (worstScoped.usedPct >= 100 || worstScoped.usable <= 0)
      ? ` · ${worstScoped.family ?? "model"} ${worstScoped.usedPct}%`
      : "";
  let badge = "";
  if (status === "exhausted") badge = `At limit${resetSuffix}`;
  else if (status === "reserved") badge = `At reserve (${tightestUsedPct}% used${resetSuffix})`;
  else if (status === "low") badge = `Low quota (${tightestUsedPct}% used${scopedSuffix}${resetSuffix})`;
  else {
    const shortParts = evalWindows
      .slice(0, 2)
      .map((w) => `${shortWindowName(w.name)} ${w.usedPct}%`)
      .join(" · ");
    badge = shortParts ? `${shortParts}${ageLabel}` : "";
  }

  return {
    harness,
    status,
    paymentClass: current?.paymentClass ?? "included",
    headroom: rawHeadroom,
    usable,
    tightestUsedPct,
    roomAtMs,
    resetsInMin,
    ageSec: current?.ageSec ?? null,
    kept: current?.kept === true,
    coolingDown: false,
    failureCode: current?.failureCode ?? null,
    note: current?.note ?? null,
    windows: evalWindows,
    scopedWindows: evalScoped,
    badge,
  };
}

/**
 * Whether a reading may move a launch to this agent with nobody asked (D104): the last check worked
 * and is an hour old at most. An older one, up to a day, is still good enough to offer a click.
 * @param {AgentQuotaState | null | undefined} state
 * @returns {boolean}
 */
export function isFreshForAutoSwitch(state) {
  if (!state || state.failureCode || state.kept === true) return false;
  return isFin(state.ageSec) && state.ageSec >= 0 && state.ageSec <= QUOTA_LIMITS.autoSwitchMaxAgeSec;
}

/** @param {string} name */
function shortWindowName(name) {
  if (name === "five_hour" || name === "primary" || name === "5h") return "5h";
  if (name === "seven_day" || name === "secondary" || name === "weekly") return "7d";
  if (name === "monthly_cap") return "cap";
  return name;
}

/**
 * Evaluate quota states for every installed harness. Keys are stored in a null-prototype map or plain Map.
 * @param {string[]} harnessIds
 * @param {Map<string, UsageReading> | Record<string, UsageReading> | null} readings
 * @param {Map<string, RateLimitCooldown> | Record<string, RateLimitCooldown> | null} cooldowns
 * @param {{ reservePct?: number, nowMs?: number, modelByHarness?: Record<string, string | null> }} [opts]
 * @returns {Map<string, AgentQuotaState>}
 */
export function evaluateQuotaMap(harnessIds, readings, cooldowns, opts = {}) {
  /** @type {Map<string, AgentQuotaState>} */
  const out = new Map();
  /** @param {Map<string, any> | Record<string, any> | null} source @param {string} id */
  const get = (source, id) => {
    if (!source) return null;
    if (source instanceof Map) return source.get(id) ?? null;
    return Object.hasOwn(source, id) ? source[id] : null;
  };
  for (const id of Array.isArray(harnessIds) ? harnessIds : []) {
    if (typeof id !== "string" || !id) continue;
    const modelId = opts.modelByHarness && Object.hasOwn(opts.modelByHarness, id) ? opts.modelByHarness[id] : null;
    out.set(id, evaluateAgentQuota(id, get(readings, id), get(cooldowns, id), { ...opts, modelId }));
  }
  return out;
}

/**
 * Classify a rewrite CLI failure for rate limiting strictly from structured JSON envelope fields
 * or anchored top-level CLI error lines — NEVER from arbitrary user-prompt echoes (P1-1).
 * `overloaded_error` / HTTP 529 is provider load, not account quota: returns `isRateLimit: false`.
 * Text-derived cooldowns ALWAYS use the fixed short default (`QUOTA_LIMITS.defaultCooldownMs`).
 *
 * @param {string} providerId
 * @param {{ code?: number, stdout?: string, stderr?: string, env?: Record<string, unknown> | null }} info
 * @param {number} [nowMs]
 * @returns {{ isRateLimit: boolean, overloaded: boolean, cooldown: RateLimitCooldown | null, message: string | null }}
 */
export function classifyTranslatorRateLimit(
  providerId,
  { code = 1, stderr = "", env = null } = {},
  nowMs = Date.now(),
) {
  /** @type {{ isRateLimit: boolean, overloaded: boolean, cooldown: RateLimitCooldown | null, message: string | null }} */
  const none = { isRateLimit: false, overloaded: false, cooldown: null, message: null };
  if (code === 0 && env?.is_error !== true) return none;

  // Check structured Claude envelope error fields first (including top-level api_error_status on 2.1.358).
  const apiStatus = isFin(env?.api_error_status) ? env.api_error_status : null;
  const envType = isObj(env?.error) && typeof env.error.type === "string" ? env.error.type.toLowerCase() : "";
  const envStatus = isObj(env?.error) && isFin(env.error.status) ? env.error.status : null;
  const envSubtype = typeof env?.subtype === "string" ? env.subtype.toLowerCase() : "";

  if (apiStatus === 529 || envType === "overloaded_error" || envStatus === 529) {
    return { isRateLimit: false, overloaded: true, cooldown: null, message: "provider temporarily overloaded" };
  }
  if (apiStatus === 429 || envType === "rate_limit_error" || envStatus === 429 || envSubtype === "rate_limit") {
    const cooldown = {
      startedMs: nowMs,
      untilMs: nowMs + QUOTA_LIMITS.defaultCooldownMs,
      reason: "Hit rate limit during rewrite",
    };
    return { isRateLimit: true, overloaded: false, cooldown, message: `${cleanLabel(providerId)} hit a rate limit` };
  }

  // Only inspect the first 3 non-empty lines of stderr (or Claude envelope `result` strictly when `is_error === true`),
  // never raw stdout (which holds the rewrite / user text), anchored at line start (P1-1, P1-3, P1-4).
  const lines = String(stderr || (env?.is_error === true ? env?.result : "") || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 3);

  const OVERLOAD_LINE_RE = /^(?:error:\s*)?(?:api error:\s*)?(?:529\b|overloaded_error\b|service overloaded\b)/i;
  const RATE_LIMIT_LINE_RE =
    /^(?:error:\s*)?(?:api error:\s*)?(?:429\b|rate_limit_error\b|rate limit(?:ed| exceeded)?\b|too many requests\b|you['’]ve hit your (?:(?:session|5-?hour|weekly|daily|monthly|usage|rate|spend|quota|opus|sonnet|haiku)\s+){0,3}limit\b|(?:session|5-?hour|weekly|daily|monthly|usage|rate|spend|quota|opus|sonnet|haiku)\s+limit reached\b|quota exceeded\b)/i;

  for (const line of lines) {
    if (OVERLOAD_LINE_RE.test(line)) {
      return { isRateLimit: false, overloaded: true, cooldown: null, message: "provider temporarily overloaded" };
    }
    if (RATE_LIMIT_LINE_RE.test(line)) {
      const cooldown = {
        startedMs: nowMs,
        untilMs: nowMs + QUOTA_LIMITS.defaultCooldownMs,
        reason: "Hit rate limit during rewrite",
      };
      return { isRateLimit: true, overloaded: false, cooldown, message: `${cleanLabel(providerId)} hit a rate limit` };
    }
  }

  return none;
}

/**
 * Step Auto effort down one level when an agent is near its limit (`status === "low"`),
 * respecting mode/tier floors and never touching hand, typed, or habit effort (P1-4, D97).
 *
 * @param {string | null} effort
 * @param {{ efforts?: string[], tier?: string } | null} model
 * @param {AgentQuotaState | null | undefined} agentQuota
 * @param {{ mode?: string, effortSource?: string, paceEnabled?: boolean }} [opts]
 * @returns {{ effort: string | null, paced: boolean, fromEffort: string | null }}
 */
export function paceEffortForQuota(
  effort,
  model,
  agentQuota,
  { mode = "single", effortSource = "builtin", paceEnabled = true } = {},
) {
  /** @type {{ effort: string | null, paced: boolean, fromEffort: string | null }} */
  const unchanged = { effort, paced: false, fromEffort: null };
  if (!paceEnabled || effortSource !== "builtin" || !effort || !agentQuota || agentQuota.status !== "low") {
    return unchanged;
  }
  const supported = Array.isArray(model?.efforts) ? model.efforts : [];
  const idx = supported.indexOf(effort);
  if (idx <= 0) return unchanged;
  const floor = mode === "team_lead" || mode === "orchestrator" || model?.tier === "flagship" ? "medium" : "low";
  const floorIdx = supported.indexOf(floor);
  const minIdx = Math.max(0, floorIdx);
  if (idx - 1 < minIdx) return unchanged;
  return { effort: supported[idx - 1], paced: true, fromEffort: effort };
}

/**
 * Plain-English quota warning for the Compose footer / tooltip.
 * @param {AgentQuotaState | null | undefined} state
 * @param {string} agentLabel
 * @param {{ locked?: boolean, allLimited?: boolean, soonestLabel?: string | null, soonestMin?: number | null }} [ctx]
 * @returns {string | null}
 */
export function formatQuotaWarning(
  state,
  agentLabel,
  { locked = false, allLimited = false, soonestLabel = null, soonestMin = null } = {},
) {
  if (!state || state.status === "available" || state.status === "unknown") return null;
  const name = cleanLabel(agentLabel, 24) || state.harness;
  const resetPart = state.resetsInMin !== null ? ` (resets in ${formatResetCountdown(state.resetsInMin)})` : "";
  if (allLimited) {
    const soon =
      soonestLabel && soonestMin !== null ? ` · ${soonestLabel} resets in ${formatResetCountdown(soonestMin)}` : "";
    return `All signed-in agents are at or near their limit${soon}`;
  }
  const lockSuffix = locked ? " · locked by you" : "";
  if (state.coolingDown) return `${name} is cooling down after a rate limit${resetPart}${lockSuffix}`;
  if (state.status === "exhausted") return `${name} is at its quota limit${resetPart}${lockSuffix}`;
  if (state.status === "reserved") {
    return `${name} is at your reserve (${state.tightestUsedPct ?? 100}% used${resetPart})${lockSuffix}`;
  }
  if (state.status === "low") {
    return `${name} is low on quota (${state.tightestUsedPct ?? QUOTA_LIMITS.lowUsedPct}% used${resetPart})${lockSuffix}`;
  }
  return null;
}

/**
 * Whether the agent that would do the rewrite is at its reserve or limit, when nobody named it in
 * Settings. The rewrite is then left out and never goes to another company's agent (D36, D99). One
 * named in Settings is asked all the same.
 * @param {object} input
 * @param {import("./discovery-core.js").TranslatorSpec | null} input.translatorSpec who rewrites, as
 *   resolveTranslatorSpec() says: the agent the task goes to is not asked about here
 * @param {import("./discovery-core.js").SlotPins | null} [input.slots]
 * @param {Map<string, AgentQuotaState> | Record<string, AgentQuotaState> | null} [input.quotaStates]
 * @returns {TranslatorLimited | null}
 */
export function checkTranslatorQuotaLimit({ translatorSpec, slots = null, quotaStates = null }) {
  if (slots?.translator && slots.translator !== "auto") return null;
  const harness = translatorSpec?.candidates?.[0];
  if (!harness || !quotaStates) return null;
  const state =
    quotaStates instanceof Map
      ? quotaStates.get(harness)
      : Object.hasOwn(quotaStates, harness)
        ? quotaStates[harness]
        : null;
  if (state?.status !== "reserved" && state?.status !== "exhausted") return null;
  const limit = state.status === "reserved" ? "your quota reserve" : "its quota limit";
  return { harness, reason: `${cleanLabel(harnessById(harness).label, 48)} is at ${limit}` };
}

/**
 * Freeze the dialog's quota decision at Enter into a small plain-data record for the launch pipeline (P1-2, D98).
 * @param {{ harness?: string, effort?: string | null, pickSources?: { harness?: string } | null, quotaStatus?: AgentQuotaState["status"],
 *   quotaSwitchedFrom?: string | null, quotaPacedFrom?: string | null, quotaWarning?: string | null } | null} plan
 * @param {TranslatorLimited | null} [translatorLimited] what checkTranslatorQuotaLimit() said
 * @returns {FrozenQuotaVerdict | null}
 */
export function freezeQuotaVerdict(plan, translatorLimited = null) {
  if (!plan || typeof plan.harness !== "string" || !plan.harness) return null;
  const validStatuses = ["available", "low", "reserved", "exhausted", "unknown"];
  const status = validStatuses.includes(String(plan.quotaStatus))
    ? /** @type {AgentQuotaState["status"]} */ (plan.quotaStatus)
    : "unknown";
  return {
    frozen: true,
    harness: plan.harness,
    harnessSource: typeof plan.pickSources?.harness === "string" ? plan.pickSources.harness : null,
    status,
    switchedFrom: typeof plan.quotaSwitchedFrom === "string" ? plan.quotaSwitchedFrom : null,
    pacedEffort: plan.quotaPacedFrom && typeof plan.effort === "string" ? plan.effort : null,
    fromEffort: typeof plan.quotaPacedFrom === "string" ? plan.quotaPacedFrom : null,
    warning: typeof plan.quotaWarning === "string" ? plan.quotaWarning : null,
    ...(translatorLimited ? { translatorLimited } : {}),
  };
}
