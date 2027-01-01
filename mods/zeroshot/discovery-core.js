// Pure ES auth-readiness parsers, live CLI model parsers, routable-pool filtering,
// and 4-capability-slot resolution (Translator, Deep/Team Lead, Balanced, Fast).
// Zero "herdr" or UI imports so unit tests and runtime share one source of truth.

import {
  allModels,
  defaultModelForHarness,
  EFFORT_ORDER,
  harnessById,
  modelById,
  modelsForHarness,
  normalizeHarnessId,
  REWRITE_AGENT_IDS,
  REWRITE_AGENT_LABELS,
  resolveAvailableHarnesses,
} from "./catalog.js";
import { REWRITE_CHOICE_LABEL } from "./settings-core.js";

export const FRONTIER_HARNESSES = Object.freeze(["claude", "antigravity", "codex"]);

export const FRONTIER_LOGIN_COMMANDS = Object.freeze({
  claude: Object.freeze({
    argv: Object.freeze(["claude", "auth", "login"]),
    label: "Sign in to Claude Code",
    shortLabel: "Sign in Claude",
    installHint: "npm i -g @anthropic-ai/claude-code",
  }),
  antigravity: Object.freeze({
    argv: Object.freeze(["agy", "login"]),
    label: "Sign in to Gemini (Antigravity)",
    shortLabel: "Sign in Gemini",
    installHint: "Install Antigravity CLI (`agy`)",
  }),
  codex: Object.freeze({
    argv: Object.freeze(["codex", "login"]),
    label: "Sign in to Codex",
    shortLabel: "Sign in Codex",
    installHint: "npm i -g @openai/codex",
  }),
});

export const CAPABILITY_SLOTS = Object.freeze([
  {
    id: "translator",
    label: "Translator / Architect",
    short: "Translator",
    desc: "Flagship thinker that turns messy brain dumps into crisp engineering briefs before routing.",
  },
  {
    id: "deep",
    label: "Deep / Team Lead",
    short: "Deep",
    desc: "Flagship model used for Team Lead coordination, architecture, and hard debugging.",
  },
  {
    id: "balanced",
    label: "Balanced",
    short: "Balanced",
    desc: "Everyday engineering model for standard features, bug fixes, and focused refactors.",
  },
  {
    id: "fast",
    label: "Fast",
    short: "Fast",
    desc: "Model for quick edits, typos and simple lookups.",
  },
]);

/**
 * The model the person fixed for each capability slot, by the slot's id. A value is "auto",
 * "<model id>" or "<agent id>:<model id>"; a slot that is missing counts as "auto".
 * @typedef {Record<string, string>} SlotPins
 */

export const DEFAULT_SLOTS = Object.freeze({
  translator: "auto",
  deep: "auto",
  balanced: "auto",
  fast: "auto",
});

const EFFORT_SUFFIX_RE = /-(none|low|medium|high|xhigh|max)$/i;
const DISPLAY_EFFORT_SUFFIX_RE = /\s*\((?:none|low|medium|high|xhigh|max|extra\s+high)\)\s*$/i;

/**
 * @param {string} v a CLI's output or a saved setting, which may be missing
 * @returns {string} the text without the space around it; "" when there is none
 */
function cleanStr(v) {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * A CLI lists its models by name only, so the tier is read from words in the name.
 * @param {string} id
 * @param {string} [label]
 * @returns {import("./catalog.js").ModelTier}
 */
function inferTierFromId(id, label = "") {
  const hay = `${id} ${label}`.toLowerCase();
  if (hay.includes("orchestrator")) return "orchestrator";
  if (/\b(neon|opus|gpt-5\.4|gpt-5-pro|pro-max|ultra)\b/.test(hay)) return "flagship";
  if (/\b(carbon|sonnet|pro)\b/.test(hay)) return "frontier";
  if (/\b(hydrogen|haiku|flash-lite|mini|nano|fast)\b/.test(hay)) return "fast";
  if (/\b(helium|flash)\b/.test(hay)) return "balanced";
  return "balanced";
}

/**
 * @param {string[]} efforts the efforts the model takes, lowest first
 * @param {import("./catalog.js").ModelTier} tier
 * @returns {string | null} null when the model's effort cannot be set
 */
function inferDefaultEffort(efforts, tier) {
  if (!Array.isArray(efforts) || efforts.length === 0) return null;
  if (tier === "fast") return efforts.includes("low") ? "low" : efforts[0];
  if (tier === "flagship") return efforts.includes("high") ? "high" : efforts[efforts.length - 1];
  return efforts.includes("medium") ? "medium" : efforts[0];
}

/**
 * @param {Set<string>} set
 * @returns {string[]} the same efforts, lowest first
 */
function sortEfforts(set) {
  return EFFORT_ORDER.filter((e) => set.has(e));
}

/**
 * @param {string} label the model's name as the CLI shows it
 * @param {string} id used when there is no name
 * @returns {string} a name of 18 characters at most
 */
function shortLabelFromDisplay(label, id) {
  const s = cleanStr(label || id);
  if (s.length <= 18) return s;
  return s
    .replace(/^Orchestrator\b/i, "Orch")
    .slice(0, 18)
    .trim();
}

// ---- Auth Status Parsers (Never read or persist emails, org IDs, or tokens) ----

/**
 * What one probe found out about an agent's sign-in. "unknown" means the probe could not tell,
 * which is not the same as signed out.
 * @typedef {object} AuthStatus
 * @property {"ready" | "signed_out" | "unknown"} status
 * @property {string} detail a few words for the person; never an account name
 * @property {boolean} [metered] true when the CLI reports API-key or usage-based Enterprise auth
 */

/**
 * The latest AuthStatus of each agent that was probed, by the agent's id.
 * @typedef {Record<string, AuthStatus>} AuthMap
 */

/**
 * @param {number} code the exit code of `claude auth status`
 * @param {string} [stdout]
 * @param {string} [stderr]
 * @returns {AuthStatus}
 */
export function parseClaudeAuthStatus(code, stdout = "", stderr = "") {
  const raw = cleanStr(stdout);
  if (raw) {
    try {
      const start = raw.indexOf("{");
      const end = raw.lastIndexOf("}");
      if (start >= 0 && end > start) {
        const parsed = JSON.parse(raw.slice(start, end + 1));
        if (parsed && typeof parsed === "object" && typeof parsed.loggedIn === "boolean") {
          if (parsed.loggedIn) {
            const metered = parsed.authMethod === "api_key" || parsed.subscriptionType === "enterprise";
            return metered
              ? { status: "ready", detail: "signed in", metered: true }
              : { status: "ready", detail: "signed in" };
          }
          return { status: "signed_out", detail: "not signed in" };
        }
      }
    } catch {}
  }

  const combined = `${stdout}\n${stderr}`.toLowerCase();
  if (/\b(not logged in|logged out|unauthenticated|run claude auth login|please log in)\b/.test(combined)) {
    return { status: "signed_out", detail: "not signed in" };
  }
  if (code === 0 && /\b(logged in|authenticated)\b/.test(combined)) {
    return { status: "ready", detail: "signed in" };
  }
  return { status: "unknown", detail: "unverified" };
}

/**
 * @param {number} code the exit code of `codex login status`
 * @param {string} [stdout]
 * @param {string} [stderr]
 * @returns {AuthStatus}
 */
export function parseCodexAuthStatus(code, stdout = "", stderr = "") {
  const combined = `${stdout}\n${stderr}`.toLowerCase();
  if (/\b(not logged in|logged out|unauthenticated|no credentials|login required|run codex login)\b/.test(combined)) {
    return { status: "signed_out", detail: "not signed in" };
  }
  if (code === 0 && /\b(logged in|authenticated|api key|chatgpt|oauth)\b/.test(combined)) {
    return { status: "ready", detail: "signed in" };
  }
  if (code === 0 && cleanStr(stdout).length > 0) {
    return { status: "ready", detail: "signed in" };
  }
  return { status: "unknown", detail: "unverified" };
}

/**
 * Parses `agy models` stdout into deduplicated base model entries with real supported effort tiers,
 * plus live Antigravity auth readiness in the same probe.
 */
// CLI output is untrusted: only model-id-shaped tokens become models, so a banner line such as an
// account email, a config path, or an org name can never be cached in shared() or shown in the UI.
const SAFE_MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const SAFE_PI_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:+@-]{0,79}$/;
const EMAIL_LIKE_RE = /@[^@\s]*\.[a-z]{2,}/i;

/**
 * @param {string} id one word of a CLI's output
 * @returns {boolean}
 */
export function isSafeModelId(id) {
  return typeof id === "string" && SAFE_MODEL_ID_RE.test(id) && !id.includes("..");
}

/**
 * @param {string} name one word of a CLI's output
 * @returns {boolean}
 */
export function isSafePiModelName(name) {
  // Allows vendor pins like `model@2025-05-14` but never anything email- or path-shaped.
  return typeof name === "string" && SAFE_PI_MODEL_RE.test(name) && !EMAIL_LIKE_RE.test(name) && !name.includes("..");
}

/**
 * @param {string} s
 * @returns {boolean}
 */
function isSafeLabel(s) {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the pattern is there to find control characters
  return s.length <= 64 && !/[@\\/]/.test(s) && !/[\u0000-\u001f]/.test(s);
}

/**
 * @param {string} label the model's name as the CLI shows it
 * @param {string} fallbackId
 * @returns {string} the name when it is safe to show, the id otherwise
 */
export function safeModelLabel(label, fallbackId) {
  const s = String(label ?? "").trim();
  return s && isSafeLabel(s) ? s : fallbackId;
}

/**
 * What `agy models` told in one run: whether Antigravity is signed in, and the models the account has.
 * @typedef {AuthStatus & { models: import("./catalog.js").Model[] }} AgyModelsReport
 */

/**
 * @param {number} code the exit code of `agy models`
 * @param {string} [stdout]
 * @param {string} [stderr]
 * @returns {AgyModelsReport}
 */
export function parseAgyModelsOutput(code, stdout = "", stderr = "") {
  const combined = `${stdout}\n${stderr}`.toLowerCase();
  const lines = String(stdout ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^fetching\b/i.test(l) && !/^available models/i.test(l));

  const grouped = new Map();

  for (const line of lines) {
    let rawId = "";
    let rawLabel = "";
    if (line.includes("\t")) {
      const parts = line
        .split(/\t+/)
        .map((p) => p.trim())
        .filter(Boolean);
      rawId = parts[0] || "";
      rawLabel = parts[1] || parts[0] || "";
    } else {
      const m = line.match(/^([a-z0-9][a-z0-9._-]{2,})\s{2,}(.+)$/i);
      if (m) {
        rawId = m[1].trim();
        rawLabel = m[2].trim();
      } else if (/^[a-z0-9][a-z0-9._-]{2,}$/i.test(line)) {
        rawId = line;
        rawLabel = line;
      } else {
        continue;
      }
    }

    const normRawId = rawId.toLowerCase();
    if (!isSafeModelId(normRawId)) continue;
    // A real model row has a clean display label; a row whose label looks like an email/path is a banner.
    if (rawLabel && !isSafeLabel(String(rawLabel).trim())) continue;

    // Skip non-Antigravity third-party proxy models from polluting Gemini/Antigravity's auto-pool
    // ONLY? No — users on Antigravity paid plans may deliberately want third-party models available
    // in the Antigravity dropdown! Mark them cleanly (`thirdParty: true`) so they appear in the
    // Antigravity model picker while Gemini Auto-routing prioritizes native Gemini/Orchestrator models.
    const effortMatch = normRawId.match(EFFORT_SUFFIX_RE);
    const effort = effortMatch ? effortMatch[1].toLowerCase() : null;
    const baseId = effort ? normRawId.replace(EFFORT_SUFFIX_RE, "") : normRawId;
    const baseLabel = safeModelLabel(cleanStr(rawLabel.replace(DISPLAY_EFFORT_SUFFIX_RE, "")), baseId);

    if (!grouped.has(baseId)) {
      grouped.set(baseId, {
        id: baseId,
        label: baseLabel,
        effortSet: new Set(),
      });
    }
    const entry = grouped.get(baseId);
    if (effort && EFFORT_ORDER.includes(effort)) {
      entry.effortSet.add(effort);
    }
  }

  const models = [];
  for (const entry of grouped.values()) {
    const tier = inferTierFromId(entry.id, entry.label);
    const efforts = tier === "orchestrator" ? [] : sortEfforts(entry.effortSet);
    const thirdParty = !/^gemini\b/i.test(entry.id);
    models.push({
      id: entry.id,
      canonical: entry.id,
      harness: "antigravity",
      label: entry.label,
      short: shortLabelFromDisplay(entry.label, entry.id),
      tier,
      efforts,
      defaultEffort: inferDefaultEffort(efforts, tier),
      discovered: true,
      thirdParty,
      desc: thirdParty
        ? `${entry.label} via Antigravity CLI (live discovered).`
        : `${entry.label} (live discovered from agy models).`,
    });
  }

  if (code === 0 && models.length > 0) {
    return { status: "ready", detail: `${models.length} live models`, models };
  }
  if (
    /\b(not logged in|logged out|unauthenticated|agy login|please sign in|sign in|no credentials|unauthorized)\b/.test(
      combined,
    )
  ) {
    return { status: "signed_out", detail: "not signed in", models: [] };
  }
  return { status: "unknown", detail: "unverified", models };
}

/**
 * Parses `pi --list-models` tabular output into clean Pi model entries (capped to 16 entries).
 * @param {number} code the exit code of `pi --list-models`
 * @param {string} [stdout]
 * @returns {import("./catalog.js").Model[]}
 */
export function parsePiModelsOutput(code, stdout = "") {
  if (code !== 0 || !stdout) return [];
  const lines = String(stdout)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const models = [];
  const seen = new Set();

  for (const line of lines) {
    if (/^provider\s+model\b/i.test(line) || /^[-=]+/.test(line)) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const provider = parts[0].toLowerCase();
    const modelName = parts[1];
    if (!isSafeModelId(provider) || !isSafePiModelName(modelName)) continue;
    const id = `${provider}/${modelName}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const thinkingCol = (parts[4] || "").toLowerCase();
    const imagesCol = (parts[5] || "").toLowerCase();
    const supportsThinking = thinkingCol === "yes" || thinkingCol === "true";
    const tier = inferTierFromId(modelName, id);
    const efforts = supportsThinking ? ["low", "medium", "high", "xhigh"] : [];

    models.push({
      id,
      canonical: id,
      harness: "pi",
      label: `${provider}: ${modelName}`,
      short: modelName.slice(0, 18),
      tier,
      efforts,
      defaultEffort: inferDefaultEffort(efforts, tier),
      discovered: true,
      supportsImages: imagesCol === "yes" || imagesCol === "true",
      desc: `${provider}/${modelName} via Pi CLI (live discovered).`,
    });
    if (models.length >= 16) break;
  }

  return models;
}

// ---- Auth-Aware Routable Harness Pool ----

/**
 * The installed agents sorted by what is known of their sign-in.
 * @typedef {object} RoutablePool
 * @property {import("./catalog.js").Harness[]} routable the agents Auto may pick. Every installed
 *   agent when all of them are signed out, so that something still launches.
 * @property {boolean} hasUsableRoutable false when `routable` is that fallback
 * @property {import("./catalog.js").Harness[]} signedOut
 * @property {import("./catalog.js").Harness[]} ready
 * @property {import("./catalog.js").Harness[]} installedFrontiers the agents of FRONTIER_HARNESSES
 *   that are installed
 * @property {import("./catalog.js").Harness[]} readyFrontiers
 * @property {import("./catalog.js").Harness[]} signedOutFrontiers
 * @property {boolean} allConfirmedSignedOut
 */

/**
 * Filters `availableHarnesses` for Auto-routing:
 *   - Excludes harnesses confirmed `"signed_out"` (unless `authBypass` is true).
 *   - Keeps harnesses that are `"ready"` OR `"unknown"` (never falsely locks out API-key,
 *     Bedrock, Vertex, Pi, OpenCode, or slow-probe setups).
 * @param {import("./catalog.js").Harness[]} availableHarnesses
 * @param {AuthMap} [authMap]
 * @param {{ authBypass?: boolean }} [options]
 * @returns {RoutablePool}
 */
export function filterRoutableHarnesses(availableHarnesses, authMap = {}, { authBypass = false } = {}) {
  const installed = Array.isArray(availableHarnesses) ? availableHarnesses : [];
  const map = authMap && typeof authMap === "object" ? authMap : {};

  const signedOut = [];
  const ready = [];
  const routable = [];

  for (const h of installed) {
    const entry = map[h.id];
    const st = entry?.status || "unknown";
    if (st === "ready") ready.push(h);
    if (st === "signed_out" && !authBypass) {
      signedOut.push(h);
    } else {
      routable.push(h);
    }
  }

  const installedFrontiers = installed.filter((h) => FRONTIER_HARNESSES.includes(h.id));
  const readyFrontiers = ready.filter((h) => FRONTIER_HARNESSES.includes(h.id));
  const signedOutFrontiers = signedOut.filter((h) => FRONTIER_HARNESSES.includes(h.id));

  const allConfirmedSignedOut =
    !authBypass && installed.length > 0 && routable.length === 0 && signedOut.length === installed.length;

  return {
    routable: routable.length > 0 ? routable : installed,
    hasUsableRoutable: routable.length > 0,
    signedOut,
    ready,
    installedFrontiers,
    readyFrontiers,
    signedOutFrontiers,
    allConfirmedSignedOut,
  };
}

// ---- 4 Capability Slots Resolution ----

/**
 * For each slot, the tiers to look through, best fit first.
 * @type {Record<string, import("./catalog.js").ModelTier[]>}
 */
const TIER_RANK_BY_SLOT = {
  translator: ["flagship", "frontier", "balanced", "fast"],
  deep: ["flagship", "frontier", "balanced", "fast"],
  balanced: ["balanced", "frontier", "flagship", "fast"],
  fast: ["fast", "balanced", "frontier", "flagship"],
};

/**
 * What the slot functions need to know about this machine and the person's settings. Each
 * function reads only the fields its parameter list names, and every field may be left out.
 * @typedef {object} SlotContext
 * @property {import("./catalog.js").Harness[] | null} [availableHarnesses] the installed agents
 * @property {AuthMap} [authMap]
 * @property {boolean} [authBypass] true to keep the agents that look signed out
 * @property {SlotPins} [slots]
 * @property {import("./catalog.js").ModelEntry[]} [extraModels] models from the person's config file
 * @property {import("./catalog.js").ModelEntry[]} [discoveredModels] models the CLIs reported
 */

/**
 * A slot's saved value that names a model, read into its parts.
 * @typedef {object} SlotPin
 * @property {string} harness id of the agent that runs the model
 * @property {import("./catalog.js").Model} model
 * @property {true} pinned
 */

/**
 * Parses a slot pin value from `config.slots[slotKey]`.
 * Accepts `"auto"`, `"<modelId>"`, or `"<harness>:<modelId>"`.
 * @param {string} pinValue
 * @param {import("./catalog.js").ModelEntry[]} [extraModels]
 * @param {import("./catalog.js").ModelEntry[]} [discoveredModels]
 * @returns {SlotPin | null} null for "auto", and for an id no model answers to that has no agent
 *   in front of it
 */
export function parseSlotPin(pinValue, extraModels = [], discoveredModels = []) {
  const raw = cleanStr(pinValue);
  if (!raw || raw.toLowerCase() === "auto") return null;

  let explicitHarness = null;
  let modelToken = raw;
  const colonIdx = raw.indexOf(":");
  if (colonIdx > 0 && !raw.slice(0, colonIdx).includes("/")) {
    const prefix = normalizeHarnessId(raw.slice(0, colonIdx));
    if (prefix && prefix !== "auto") {
      explicitHarness = prefix;
      modelToken = raw.slice(colonIdx + 1).trim();
    }
  }

  const known = modelById(modelToken, extraModels, discoveredModels);
  if (known) {
    return {
      harness: explicitHarness || known.harness,
      model: known,
      pinned: true,
    };
  }

  // Day-0 custom model ID string (not yet in built-in catalog): honor it directly!
  if (explicitHarness && modelToken) {
    return {
      harness: explicitHarness,
      model: {
        id: modelToken,
        canonical: modelToken,
        harness: explicitHarness,
        label: modelToken,
        short: modelToken.slice(0, 18),
        tier: "flagship",
        efforts: ["low", "medium", "high", "xhigh"],
        defaultEffort: "medium",
        custom: true,
        desc: "Custom pinned model ID from local config.",
      },
      pinned: true,
    };
  }

  return null;
}

/**
 * Pick the best model for a specific harness and capability slot (`deep` | `balanced` | `fast` | `translator`),
 * respecting live discovered models (never picking an unavailable Antigravity plan tier) and user slot pins.
 * @param {string} slotKey a slot's id; a name that is no slot is ranked like `balanced`
 * @param {string} harnessId
 * @param {SlotContext} [context]
 * @returns {import("./catalog.js").Model}
 */
export function resolveSlotModelForHarness(
  slotKey,
  harnessId,
  { slots = {}, extraModels = [], discoveredModels = [] } = {},
) {
  const normHarness = normalizeHarnessId(harnessId);
  const pin = parseSlotPin(slots?.[slotKey], extraModels, discoveredModels);
  if (pin && pin.harness === normHarness) {
    return pin.model;
  }

  const pool = modelsForHarness(normHarness, null, extraModels, discoveredModels).filter(
    (m) => m.tier !== "orchestrator" && !m.thirdParty,
  );
  const candidates =
    pool.length > 0
      ? pool
      : modelsForHarness(normHarness, null, extraModels, discoveredModels).filter((m) => m.tier !== "orchestrator");

  if (candidates.length === 0) {
    return defaultModelForHarness(normHarness, extraModels, discoveredModels);
  }

  const order = TIER_RANK_BY_SLOT[slotKey] || TIER_RANK_BY_SLOT.balanced;
  for (const targetTier of order) {
    const match = candidates.find((m) => m.tier === targetTier);
    if (match) return match;
  }
  return candidates[0];
}

/**
 * The answer of resolveTranslatorSpec(): who does the rewrite step, or why nobody does.
 * @typedef {object} TranslatorSpec
 * @property {string | null} harness id of the agent whose CLI rewrites, or of the agent that was
 *   asked for and cannot; null when none is ready
 * @property {import("./catalog.js").Model | null} model the model that rewrites; null when nobody
 *   does and Settings names none
 * @property {string} effort
 * @property {boolean} pinned true when Settings names who rewrites
 * @property {string[]} candidates the agent ids to start, one at most; empty when nobody rewrites
 * @property {string} [reason] given with empty `candidates`: why, and what the person can do
 * @property {string} [ifItFails] where the person can name another CLI, when another is ready
 */

/**
 * Who does the rewrite step for this launch, or why nobody does.
 *   1. Settings names a CLI for the rewrite (`slots.translator`): that CLI, whatever agent is
 *      picked. The person chose it, so no other CLI stands in for it.
 *   2. Otherwise the picked agent's own CLI, when it may rewrite. Another company's model never
 *      stands in for the one the person picked.
 *   3. Agent on Auto: the first CLI on the list that is ready, and only that one. The typed text
 *      goes to one company per launch, so no other is tried when it fails; `ifItFails` then tells
 *      the person where to name the other, when another is ready.
 * Only `REWRITE_AGENT_IDS` decides who may rewrite, never a flag carried by the request (a request
 * can come from an older copy of this mod). With no rewrite possible, `candidates` is empty and
 * `reason` tells the person why and what to do.
 * @param {SlotContext & { translatorEffort?: string, pickedHarness?: string }} [context]
 *   `availableHarnesses` is null until Herdr has said what is installed; `pickedHarness` is the
 *   agent picked for the task, or "auto".
 * @returns {TranslatorSpec}
 */
export function resolveTranslatorSpec({
  availableHarnesses = null,
  authMap = {},
  authBypass = false,
  slots = {},
  extraModels = [],
  discoveredModels = [],
  translatorEffort = "medium",
  pickedHarness = "auto",
} = {}) {
  const installed =
    Array.isArray(availableHarnesses) && availableHarnesses.length > 0
      ? availableHarnesses
      : availableHarnesses === null
        ? resolveAvailableHarnesses(null)
        : [];
  // `routable` falls back to every installed agent when all are signed out, so that something
  // still launches. A signed-out CLI cannot rewrite, so that fallback is not taken here.
  const { routable, hasUsableRoutable } = filterRoutableHarnesses(installed, authMap, { authBypass });
  const ready = hasUsableRoutable ? REWRITE_AGENT_IDS.filter((id) => routable.some((h) => h.id === id)) : [];
  const effort = EFFORT_ORDER.includes(translatorEffort) ? translatorEffort : "medium";
  /** @param {string} id */
  const label = (id) => harnessById(id, installed).label;
  /** @param {string} id */
  const todo = (id) =>
    installed.some((h) => h.id === id) ? "is not signed in: sign in to it" : "is not installed: install it";
  /** @param {string} id */
  const slotModel = (id) => resolveSlotModelForHarness("translator", id, { slots, extraModels, discoveredModels });
  /**
   * @param {string | null} harness
   * @param {import("./catalog.js").Model | null} model
   * @param {boolean} pinned
   * @param {string} reason
   * @returns {TranslatorSpec}
   */
  const nobody = (harness, model, pinned, reason) => ({ harness, model, effort, pinned, candidates: [], reason });

  const pin = parseSlotPin(slots?.translator, extraModels, discoveredModels);
  if (pin) {
    if (!REWRITE_AGENT_IDS.includes(pin.harness)) {
      return nobody(
        pin.harness,
        pin.model,
        true,
        `${label(pin.harness)} is not used for the rewrite step: in Settings, choose ${REWRITE_AGENT_LABELS} for the rewrite`,
      );
    }
    if (!ready.includes(pin.harness)) {
      return nobody(
        pin.harness,
        pin.model,
        true,
        `${label(pin.harness)} is chosen for the rewrite but ${todo(pin.harness)}, or choose another in Settings`,
      );
    }
    return { harness: pin.harness, model: pin.model, effort, pinned: true, candidates: [pin.harness] };
  }

  const picked = normalizeHarnessId(pickedHarness);
  if (picked !== "auto") {
    if (!REWRITE_AGENT_IDS.includes(picked)) {
      return nobody(
        picked,
        null,
        false,
        `${label(picked)} cannot do the rewrite: in Settings, choose ${REWRITE_AGENT_LABELS} for the rewrite`,
      );
    }
    if (!ready.includes(picked)) {
      return nobody(picked, null, false, `${label(picked)} ${todo(picked)} to get a rewrite`);
    }
    return { harness: picked, model: slotModel(picked), effort, pinned: false, candidates: [picked] };
  }

  if (ready.length === 0) return nobody(null, null, false, `The rewrite needs ${REWRITE_AGENT_LABELS}, signed in`);
  const [first, ...others] = ready;
  const plan = { harness: first, model: slotModel(first), effort, pinned: false, candidates: [first] };
  if (others.length === 0) return plan;
  const names = others.map(label).join(" or ");
  return { ...plan, ifItFails: `To use ${names} instead, choose it under "${REWRITE_CHOICE_LABEL}" in Settings` };
}

/**
 * One row of CAPABILITY_SLOTS with the model that fills it now.
 * @typedef {object} ResolvedSlot
 * @property {string} id
 * @property {string} label
 * @property {string} short
 * @property {string} desc
 * @property {boolean} pinned true when the person fixed the model in Settings
 * @property {string} pinValue the saved value; "auto" when not pinned
 * @property {string} harness id of the agent that runs the model
 * @property {import("./catalog.js").Model} model
 */

/**
 * Resolve all 4 capability slots for Settings display.
 * @param {SlotContext} [context]
 * @returns {ResolvedSlot[]}
 */
export function resolveAllCapabilitySlots({
  availableHarnesses = [],
  authMap = {},
  authBypass = false,
  slots = {},
  extraModels = [],
  discoveredModels = [],
} = {}) {
  const { routable } = filterRoutableHarnesses(availableHarnesses, authMap, { authBypass });
  const primaryHarness = routable[0]?.id || "claude";

  return CAPABILITY_SLOTS.map((slot) => {
    const pin = parseSlotPin(slots?.[slot.id], extraModels, discoveredModels);
    if (pin) {
      return {
        ...slot,
        pinned: true,
        pinValue: String(slots[slot.id]),
        harness: pin.harness,
        model: pin.model,
      };
    }

    if (slot.id === "translator") {
      const spec = resolveTranslatorSpec({
        availableHarnesses,
        authMap,
        authBypass,
        slots,
        extraModels,
        discoveredModels,
      });
      return {
        ...slot,
        pinned: false,
        pinValue: "auto",
        harness: spec?.harness || primaryHarness,
        model:
          spec?.model ||
          resolveSlotModelForHarness("translator", primaryHarness, { slots, extraModels, discoveredModels }),
      };
    }

    const model = resolveSlotModelForHarness(slot.id, primaryHarness, {
      slots,
      extraModels,
      discoveredModels,
    });
    return {
      ...slot,
      pinned: false,
      pinValue: "auto",
      harness: primaryHarness,
      model,
    };
  });
}

/**
 * One option in a slot's list in Settings.
 * @typedef {object} SlotChoice
 * @property {string} value what is saved when it is chosen: "auto" or "<agent id>:<model id>"
 * @property {string} label
 * @property {string} [harness] id of the model's agent; the "auto" option has none
 * @property {import("./catalog.js").Model} [model] the "auto" option has none
 */

/**
 * Build selectable options for a capability slot in Settings (Auto + installed models).
 * @param {string} slotKey a slot's id
 * @param {SlotContext} [context]
 * @returns {SlotChoice[]}
 */
export function slotChoices(slotKey, { availableHarnesses = [], extraModels = [], discoveredModels = [] } = {}) {
  // Before any agent is known to be installed, every model is offered rather than an empty list.
  // The Translator slot is narrower whatever is installed: only the CLIs that may rewrite.
  const installed = new Set((Array.isArray(availableHarnesses) ? availableHarnesses : []).map((h) => h.id));
  /** @param {string} id */
  const mayFillSlot = (id) => slotKey !== "translator" || REWRITE_AGENT_IDS.includes(id);
  const models = allModels(extraModels, discoveredModels).filter(
    (m) => m.tier !== "orchestrator" && mayFillSlot(m.harness) && (installed.size === 0 || installed.has(m.harness)),
  );
  return [
    { value: "auto", label: "Auto (Best fit)" },
    ...models.map((m) => ({
      value: `${m.harness}:${m.id}`,
      label: `${m.label}`,
      harness: m.harness,
      model: m,
    })),
  ];
}
