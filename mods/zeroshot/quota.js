// Herdr adapter for live local CLI quota probes and module-memory rate-limit cooldowns.
//
// Security & D33 guarantees:
//   - Strictly guarded by checking() so `herdr-app check` executes zero subprocesses.
//   - Runs ONLY for local installed agents confirmed signed in ("ready") when quotaEnabled is true.
//   - Claude Code runs with the proven D33 rewrite flags (`--tools "" --safe-mode --setting-sources user`)
//     inside a fresh private D32 folder (`~/.zeroshot-rewrite/`), creating zero files and zero
//     `~/.claude/projects/` folders (verified on Claude Code 2.1.358).
//   - Antigravity runs `agy -p /usage --output-format json` inside a fresh D32 folder (verified 0 turns,
//     0 saved conversations, 0 files written on agy 1.6.1).
//   - Codex reads only a bounded 64 KB tail of the newest session rollout under `${CODEX_HOME:-~/.codex}/sessions`,
//     accepting strictly `token_count` events and numeric rate-limit fields.
//   - Any probe returning a non-zero turn, parse error, or timeout disables automatic probing for that
//     agent until the user presses Re-check (no silent retries, no timers).
//   - State stays strictly in module memory (never shared.json), so other mods cannot forge exhausted states.

import { checking, exec, home, window as win } from "herdr";
import { acceptRewriteFolder, rewriteFolderCommand, rewriteFolderRemoval } from "./catalog.js";
import {
  evaluateQuotaMap,
  parseAgyUsageOutput,
  parseClaudeUsageOutput,
  parseCodexSessionLine,
  QUOTA_LIMITS,
  summarizeUsageReading,
} from "./quota-core.js";
import { isFresh } from "./time-core.js";

export {
  classifyTranslatorRateLimit,
  evaluateAgentQuota,
  evaluateQuotaMap,
  formatQuotaWarning,
  formatResetCountdown,
  freezeQuotaVerdict,
  NO_WINDOWS_AFTER_ANSWER,
  paceEffortForQuota,
  parseAgyUsageOutput,
  parseClaudeReset,
  parseClaudeUsageOutput,
  parseCodexRateLimits,
  parseCodexSessionLine,
  QUOTA_LIMITS,
  USAGE_FAILURE_CODES,
} from "./quota-core.js";

/**
 * @typedef {import("./quota-core.js").UsageReading} UsageReading
 * @typedef {import("./quota-core.js").RateLimitCooldown} RateLimitCooldown
 * @typedef {import("./quota-core.js").AgentQuotaState} AgentQuotaState
 */

/**
 * @typedef {object} MachineQuotaMemory
 * @property {Map<string, UsageReading>} readings
 * @property {Map<string, RateLimitCooldown>} cooldowns
 * @property {Set<string>} disabledProbes
 * @property {number} checkedAt
 */

/** @type {Map<string, MachineQuotaMemory>} */
const memoryByMachine = new Map();
/** @type {Map<string, Promise<MachineQuotaMemory>>} */
const inFlight = new Map();

const FOLDER_TIMEOUT_MS = 5000;
const VERSION_TIMEOUT_MS = 3000;
const MIN_CLAUDE_USAGE_VERSION = "2.1.169";
const TESTED_AGY_USAGE_VERSIONS = new Set(["1.6.1"]);
/** @type {Map<string, boolean>} */
const versionGateCache = new Map();

/**
 * Parse a leading `major.minor.patch` triple and check `>= min`.
 * @param {string} raw
 * @param {string} min
 * @returns {boolean}
 */
function semverAtLeast(raw, min) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(raw ?? ""));
  if (!m) return false;
  const got = [Number(m[1]), Number(m[2]), Number(m[3])];
  const req = min.split(".").map((n) => Number(n));
  for (let i = 0; i < 3; i++) {
    if (got[i] !== req[i]) return got[i] > req[i];
  }
  return true;
}

/**
 * Verify CLI version before running an unattended `/usage` probe (D33, D96, P1-7).
 * Cached per session in module memory; cleared on `resetQuotaMemory()`.
 * @param {"claude" | "antigravity"} harness
 * @param {((ms: number) => Promise<unknown>) | null} sleep
 * @returns {Promise<boolean>}
 */
async function cliVersionAllowedForUsage(harness, sleep) {
  if (versionGateCache.has(harness)) return versionGateCache.get(harness) === true;
  const bin = harness === "claude" ? "claude" : "agy";
  const res = await safeProbeExec(bin, ["--version"], { timeout: VERSION_TIMEOUT_MS, sleep });
  let allowed = false;
  if (res.code === 0 && !res.timedOut) {
    const text = String(res.stdout || res.stderr || "").trim();
    if (harness === "claude") {
      allowed = semverAtLeast(text, MIN_CLAUDE_USAGE_VERSION);
    } else {
      const m = /(\d+\.\d+\.\d+)/.exec(text);
      allowed = Boolean(m && TESTED_AGY_USAGE_VERSIONS.has(m[1]));
    }
  }
  versionGateCache.set(harness, allowed);
  return allowed;
}

/**
 * Fixed POSIX shell command to inspect the latest `token_count` `rate_limits` line from
 * the newest Codex rollout file. Reads at most 64 KB from the tail; zero user text interpolated.
 */
const CODEX_SESSION_TAIL_CMD = [
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the braces are the shell's, for sh to expand
  'base="${CODEX_HOME:-$HOME/.codex}/sessions"',
  '[ -d "$base" ] || exit 0',
  'cur="$base"',
  "for _ in 1 2 3; do",
  '  next=$(ls -1 "$cur" 2>/dev/null | grep -E "^[0-9]+$" | sort | tail -n 1)',
  '  [ -n "$next" ] || exit 0',
  '  cur="$cur/$next"',
  "done",
  'f=$(ls -1t "$cur"/*.jsonl 2>/dev/null | head -n 1)',
  '[ -f "$f" ] && [ ! -L "$f" ] || exit 0',
  `tail -c ${QUOTA_LIMITS.codexLogTailBytes} "$f" 2>/dev/null | grep '"type":"event_msg"' | grep '"type":"token_count"' | grep '"rate_limits"' | tail -n 1`,
].join("\n");

/** @param {string | null | undefined} machine */
function machineKey(machine) {
  return machine ? String(machine) : "__local__";
}

/**
 * @param {string | null | undefined} machine
 * @returns {MachineQuotaMemory}
 */
function ensureMemory(machine = null) {
  const key = machineKey(machine);
  let entry = memoryByMachine.get(key);
  if (!entry) {
    entry = { readings: new Map(), cooldowns: new Map(), disabledProbes: new Set(), checkedAt: 0 };
    memoryByMachine.set(key, entry);
  }
  return entry;
}

/**
 * Reset module-memory state (for unit tests only).
 */
export function resetQuotaMemory() {
  memoryByMachine.clear();
  inFlight.clear();
  versionGateCache.clear();
}

/**
 * @template T
 * @param {Promise<T>} work
 * @param {number} ms
 * @param {((ms: number) => Promise<unknown>) | null} sleep
 * @returns {Promise<T>}
 */
function withWaitLimit(work, ms, sleep) {
  if (typeof sleep !== "function") return work;
  let settled = false;
  return new Promise((resolve, reject) => {
    work.then(
      (v) => {
        if (!settled) {
          settled = true;
          resolve(v);
        }
      },
      (e) => {
        if (!settled) {
          settled = true;
          reject(e);
        }
      },
    );
    Promise.resolve(sleep(Math.max(1000, ms))).then(() => {
      if (!settled) {
        settled = true;
        reject(new Error("probe timed out"));
      }
    });
  });
}

/**
 * Create a fresh D32 private empty folder under `~/.zeroshot-rewrite/` for a local usage probe.
 * @param {((ms: number) => Promise<unknown>) | null} sleep
 * @returns {Promise<string | null>}
 */
async function makePrivateProbeFolder(sleep) {
  const localHome = home();
  if (!localHome) return null;
  try {
    const { bin, args } = rewriteFolderCommand({ windows: false });
    const res = await withWaitLimit(exec(bin, args, { timeout: FOLDER_TIMEOUT_MS }), FOLDER_TIMEOUT_MS, sleep);
    return res?.code === 0 ? acceptRewriteFolder(res.stdout, { windows: false, localHome }) : null;
  } catch {
    return null;
  }
}

/**
 * Remove the empty D32 private folder (rmdir only).
 * @param {string} folder
 */
async function removePrivateProbeFolder(folder) {
  try {
    const removal = rewriteFolderRemoval(folder, { windows: false });
    if (removal) await exec(removal.bin, removal.args, { timeout: FOLDER_TIMEOUT_MS });
  } catch {}
}

/**
 * @param {string} bin
 * @param {string[]} args
 * @param {{ cwd?: string, timeout: number, sleep: ((ms: number) => Promise<unknown>) | null }} opts
 * @returns {Promise<{ code: number, stdout: string, stderr: string, timedOut: boolean }>}
 */
async function safeProbeExec(bin, args, { cwd, timeout, sleep }) {
  try {
    const res = await withWaitLimit(exec(bin, args, { ...(cwd ? { cwd } : {}), timeout }), timeout, sleep);
    return {
      code: Number(res?.code ?? -1),
      stdout: String(res?.stdout ?? ""),
      stderr: String(res?.stderr ?? ""),
      timedOut: false,
    };
  } catch (err) {
    const msg = String(/** @type {Error} */ (err)?.message ?? err ?? "");
    return { code: -1, stdout: "", stderr: msg, timedOut: /timed out|took longer than/i.test(msg) };
  }
}

/**
 * Probe Claude Code `/usage` with proven D33 flags inside a fresh D32 private empty folder.
 * @param {{ sleep: ((ms: number) => Promise<unknown>) | null, isMeteredAuth: boolean }} opts
 * @returns {Promise<UsageReading | null>}
 */
async function probeClaudeQuota({ sleep, isMeteredAuth }) {
  if (!(await cliVersionAllowedForUsage("claude", sleep))) return null;
  const folder = await makePrivateProbeFolder(sleep);
  if (!folder) {
    return summarizeUsageReading({
      harness: "claude",
      source: "claude /usage",
      failureCode: "private_folder",
    });
  }
  try {
    const res = await safeProbeExec(
      "claude",
      [
        "--print",
        "--no-session-persistence",
        "--tools",
        "",
        "--safe-mode",
        "--setting-sources",
        "user",
        "--output-format",
        "json",
        "--",
        "/usage",
      ],
      { cwd: folder, timeout: QUOTA_LIMITS.claudeProbeTimeoutMs, sleep },
    );
    if (res.timedOut) {
      return summarizeUsageReading({ harness: "claude", source: "claude /usage", failureCode: "no_response" });
    }
    return parseClaudeUsageOutput(res.code, res.stdout, res.stderr, { useLocalDate: true, isMeteredAuth });
  } finally {
    await removePrivateProbeFolder(folder);
  }
}

/**
 * Probe Antigravity `/usage` inside a fresh D32 private empty folder (verified 0 turns / 0 saved convs on agy 1.6.1).
 * @param {{ sleep: ((ms: number) => Promise<unknown>) | null }} opts
 * @returns {Promise<UsageReading | null>}
 */
async function probeAgyQuota({ sleep }) {
  if (!(await cliVersionAllowedForUsage("antigravity", sleep))) return null;
  const folder = await makePrivateProbeFolder(sleep);
  if (!folder) {
    return summarizeUsageReading({
      harness: "antigravity",
      source: "agy /usage",
      failureCode: "private_folder",
    });
  }
  try {
    const res = await safeProbeExec("agy", ["-p", "/usage", "--output-format", "json"], {
      cwd: folder,
      timeout: QUOTA_LIMITS.agyProbeTimeoutMs,
      sleep,
    });
    if (res.timedOut) {
      return summarizeUsageReading({ harness: "antigravity", source: "agy /usage", failureCode: "no_response" });
    }
    return parseAgyUsageOutput(res.code, res.stdout, res.stderr);
  } finally {
    await removePrivateProbeFolder(folder);
  }
}

/**
 * Probe Codex's latest local session log `token_count` `rate_limits` line (bounded 64 KB tail).
 * @param {{ sleep: ((ms: number) => Promise<unknown>) | null }} opts
 * @returns {Promise<UsageReading | null>}
 */
async function probeCodexQuota({ sleep }) {
  const res = await safeProbeExec("sh", ["-c", CODEX_SESSION_TAIL_CMD], {
    timeout: QUOTA_LIMITS.codexLogTimeoutMs,
    sleep,
  });
  if (res.code !== 0 || !res.stdout.trim()) return null;
  return parseCodexSessionLine(res.stdout.trim());
}

/**
 * Store a live runtime rate-limit cooldown in module memory (local machine only; P1-1, P2-2).
 * @param {string} harnessId
 * @param {RateLimitCooldown} cooldown
 * @param {{ machine?: string | null }} [opts]
 */
export function recordRateLimitCooldown(harnessId, cooldown, { machine = null } = {}) {
  if (checking() || machine || typeof harnessId !== "string" || !harnessId || !cooldown) return;
  const mem = ensureMemory(null);
  mem.cooldowns.set(harnessId, cooldown);
}

/**
 * Clear an active runtime cooldown for one harness.
 * @param {string} harnessId
 * @param {{ machine?: string | null }} [opts]
 */
export function clearRateLimitCooldown(harnessId, { machine = null } = {}) {
  if (machine || typeof harnessId !== "string" || !harnessId) return;
  ensureMemory(null).cooldowns.delete(harnessId);
}

/**
 * Whether a local harness is currently inside a live runtime rate-limit cooldown.
 * @param {string} harnessId
 * @param {{ machine?: string | null, nowMs?: number }} [opts]
 * @returns {RateLimitCooldown | null}
 */
export function activeRateLimitCooldown(harnessId, { machine = null, nowMs = Date.now() } = {}) {
  if (machine || typeof harnessId !== "string" || !harnessId) return null;
  const mem = ensureMemory(null);
  const cd = mem.cooldowns.get(harnessId);
  if (!cd) return null;
  if (cd.untilMs <= nowMs || !isFresh(cd.startedMs, nowMs, QUOTA_LIMITS.maxCooldownMs)) {
    mem.cooldowns.delete(harnessId);
    return null;
  }
  return cd;
}

/**
 * Return evaluated quota states from module memory without running any subprocess.
 * @param {string[]} harnessIds
 * @param {{ machine?: string | null, reservePct?: number, nowMs?: number, modelByHarness?: Record<string, string | null> }} [opts]
 * @returns {Map<string, AgentQuotaState>}
 */
export function readEvaluatedQuotas(
  harnessIds,
  { machine = null, reservePct, nowMs = Date.now(), modelByHarness } = {},
) {
  if (machine) return new Map();
  const mem = ensureMemory(null);
  return evaluateQuotaMap(harnessIds, mem.readings, mem.cooldowns, { reservePct, nowMs, modelByHarness });
}

/**
 * Probe live usage for signed-in local agents on dialog open or explicit Re-check.
 * Never runs during `herdr-app check`, on Windows, on paired remote machines, or for signed-out agents.
 * @param {import("./catalog.js").Harness[]} availableHarnesses
 * @param {import("./discovery-core.js").AuthMap} authMap
 * @param {{ machine?: string | null, force?: boolean, enabled?: boolean, reservePct?: number,
 *   modelByHarness?: Record<string, string | null>, sleep?: ((ms: number) => Promise<unknown>) | null }} [opts]
 * @returns {Promise<{ states: Map<string, AgentQuotaState>, fromCache: boolean }>}
 */
export async function probeAgentQuotas(
  availableHarnesses,
  authMap = {},
  {
    machine = null,
    force = false,
    enabled = true,
    reservePct = QUOTA_LIMITS.defaultReservePct,
    modelByHarness,
    sleep = null,
  } = {},
) {
  const list = Array.isArray(availableHarnesses) ? availableHarnesses : [];
  const ids = list.map((h) => h.id);
  if (checking() || !enabled || machine || win()?.platform === "windows") {
    return { states: new Map(), fromCache: true };
  }

  const mem = ensureMemory(null);
  const nowMs = Date.now();
  if (force) {
    mem.disabledProbes.clear();
    versionGateCache.clear();
  } else if (mem.checkedAt > 0 && isFresh(mem.checkedAt, nowMs, QUOTA_LIMITS.usageTtlMs)) {
    return {
      states: evaluateQuotaMap(ids, mem.readings, mem.cooldowns, { reservePct, nowMs, modelByHarness }),
      fromCache: true,
    };
  }

  const inflightKey = force ? "force" : "normal";
  const running = inFlight.get(inflightKey);
  if (running) {
    await running;
    return {
      states: evaluateQuotaMap(ids, mem.readings, mem.cooldowns, { reservePct, nowMs: Date.now(), modelByHarness }),
      fromCache: false,
    };
  }

  const work = (async () => {
    const readyIds = new Set(
      list.filter((h) => h?.installed && !h.assumed && authMap?.[h.id]?.status === "ready").map((h) => h.id),
    );
    /** @type {Promise<void>[]} */
    const tasks = [];

    /**
     * Store a reading or auto-disable further unattended probes on error while keeping last good reading.
     * @param {string} id
     * @param {UsageReading | null} reading
     */
    const record = (id, reading) => {
      if (!reading) return;
      if (reading.failureCode) {
        mem.disabledProbes.add(id);
        const prev = mem.readings.get(id);
        if (prev && prev.headroom !== null && !prev.failureCode) {
          mem.readings.set(id, { ...prev, kept: true, failureCode: reading.failureCode });
          return;
        }
      }
      mem.readings.set(id, reading);
    };

    if (readyIds.has("claude") && !mem.disabledProbes.has("claude")) {
      const isMeteredAuth = Boolean(/** @type {any} */ (authMap?.claude)?.metered);
      tasks.push(probeClaudeQuota({ sleep, isMeteredAuth }).then((r) => record("claude", r)));
    }
    if (readyIds.has("antigravity") && !mem.disabledProbes.has("antigravity")) {
      tasks.push(probeAgyQuota({ sleep }).then((r) => record("antigravity", r)));
    }
    if (readyIds.has("codex") && !mem.disabledProbes.has("codex")) {
      tasks.push(probeCodexQuota({ sleep }).then((r) => record("codex", r)));
    }

    if (tasks.length > 0) await Promise.all(tasks);
    mem.checkedAt = Date.now();
    return mem;
  })().finally(() => {
    inFlight.delete(inflightKey);
  });

  inFlight.set(inflightKey, work);
  await work;
  return {
    states: evaluateQuotaMap(ids, mem.readings, mem.cooldowns, { reservePct, nowMs: Date.now(), modelByHarness }),
    fromCache: false,
  };
}
