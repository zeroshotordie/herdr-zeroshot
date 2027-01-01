// Universal agent harness, model, and effort catalog.
// Pure ES module (zero "herdr" or UI imports) so tests and runtime share one source of truth.
//
// Combines verified first-class CLI adapters (Claude Code, Antigravity/Gemini, Codex, Pi, OpenCode)
// with dynamic auto-discovery from Herdr's native `knownAgents()` API + live `agy models` / `pi --list-models`
// discovery so ANY installed coding agent on macOS, Linux, Windows, or remote Herdr machines works out of the box.

import { MOD_SLUG } from "./brand.js";

export const EFFORT_LEVELS = [
  { id: "auto", label: "Auto", short: "Auto", desc: "Let the router pick the effort." },
  { id: "low", label: "Low", short: "Low", desc: "The least thinking. For small edits and lookups." },
  { id: "medium", label: "Medium", short: "Med", desc: "Medium thinking. For everyday work." },
  { id: "high", label: "High", short: "High", desc: "More thinking. For architecture, debugging and refactors." },
  { id: "xhigh", label: "Extra High", short: "XHigh", desc: "More thinking again. For large work in several parts." },
  { id: "max", label: "Max", short: "Max", desc: "The most thinking. Only some models have it." },
];

export const EFFORT_ORDER = ["low", "medium", "high", "xhigh", "max"];

export const TRANSLATOR_EFFORT_LEVELS = [
  { id: "low", label: "Low", short: "Low" },
  { id: "medium", label: "Medium", short: "Med" },
  { id: "high", label: "High", short: "High" },
  { id: "xhigh", label: "Extra High", short: "XHigh" },
];

export const LAUNCH_MODES = [
  {
    id: "translate",
    label: "Translate",
    short: "Translate",
    desc: "Rewrites a rough prompt into a clear one before launch (short, clear prompts are sent as typed), then picks an agent, model and effort.",
  },
  {
    id: "raw",
    label: "Raw",
    short: "Raw",
    desc: "Launches your words exactly as typed and picks an agent, model and effort for them.",
  },
  {
    id: "jev_qa",
    label: "Jev QA",
    short: "Jev QA",
    desc: "Translate, then a Jev check of the draft, a revision of what it flags, and a Jev route.",
  },
];

/**
 * @param {unknown} raw free-form: a saved setting or a field of a request, of any type
 * @returns {"translate" | "raw" | "jev_qa"} the mode's id in LAUNCH_MODES. A mode's older name is
 *   still read, and anything else gives "translate".
 */
export function normalizeLaunchMode(raw) {
  const id = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (id === "translate" || id === "polish") return "translate";
  if (id === "raw" || id === "direct") return "raw";
  if (id === "jev_qa" || id === "jev_deep") return "jev_qa";
  return "translate";
}

// The CLIs that may do the rewrite step, in the order Auto tries them: the one list every other
// file reads. A CLI is on it only after a write test with the exact flags of
// buildTranslatorCommand() showed that it has no tools and leaves no copy of the text behind.
//   - Antigravity is off it: no flag stops `agy` from running the hooks and tool servers of a
//     repository its start folder sits inside, from writing files when the text asks it to, or
//     from saving the conversation (checked on 1.6.1 against its help and settings reference).
//   - Codex is off it until that test has been run with a signed-in Codex: by its own
//     documentation it reads instruction files from the top of a repository down to its start folder.
export const REWRITE_AGENT_IDS = ["claude", "pi"];

/**
 * One coding agent the mod can start: a built-in one, one that only Herdr knows, or the "auto"
 * choice that stands for "pick one for me".
 * @typedef {object} Harness
 * @property {string} id
 * @property {string} label the full name
 * @property {string} short the name where room is tight
 * @property {string | null} icon the path of its icon, as Herdr gives it; null when it has none
 * @property {boolean} tint true to draw the icon as one shape in the text colour, false to show it
 *   as a picture in its own colours
 * @property {string} desc one line about it
 * @property {string[]} [programKeys] built-in agents only: the names Herdr may know the program by
 * @property {string} [binary] the program to start; the "auto" choice has none
 * @property {string[]} [run] the launch line: the program, then its arguments. Herdr's own line
 *   when Herdr reported the agent.
 * @property {boolean} [installed]
 * @property {boolean} [generic] true for an agent with no adapter here: Herdr hands it the prompt
 * @property {boolean} [assumed] true in the stand-in list used until Herdr says what is installed
 * @property {boolean} [supportsPrintRewrite] true when its CLI may do the rewrite step
 */

// `icon` here is a path in Herdr's home folder, where Herdr writes its own program icons
// (icons/<program>.svg). They are not files of this mod: its own glyphs are in the mod's icons
// folder and are drawn through modIcon().
/** @type {Harness[]} */
export const BUILTIN_HARNESSES = [
  {
    id: "claude",
    programKeys: ["claude", "claude-code"],
    binary: "claude",
    label: "Claude Code",
    short: "Claude",
    icon: "icons/claude.svg",
    tint: false,
    desc: "Claude Code CLI (Opus, Sonnet, Haiku) with native effort control.",
  },
  {
    id: "antigravity",
    programKeys: ["antigravity", "agy", "gemini"],
    binary: "agy",
    label: "Gemini (Antigravity)",
    short: "Gemini",
    icon: "icons/antigravity.svg",
    tint: false,
    desc: "Antigravity CLI with live model discovery and Orchestrator support.",
  },
  {
    id: "codex",
    programKeys: ["codex", "openai-codex"],
    binary: "codex",
    label: "Codex",
    short: "Codex",
    icon: "icons/codex.svg",
    tint: false,
    desc: "OpenAI Codex CLI with configurable reasoning effort.",
  },
  {
    id: "pi",
    programKeys: ["pi"],
    binary: "pi",
    label: "Pi",
    short: "Pi",
    icon: "icons/pi.svg",
    tint: false,
    desc: "Pi coding agent CLI with provider/model selection and thinking levels.",
  },
  {
    id: "opencode",
    programKeys: ["opencode"],
    binary: "opencode",
    label: "OpenCode",
    short: "OpenCode",
    icon: "icons/opencode.svg",
    tint: false,
    desc: "OpenCode interactive coding agent CLI.",
  },
].map((harness) => ({ ...harness, supportsPrintRewrite: REWRITE_AGENT_IDS.includes(harness.id) }));

// The same list by name, for the sentences that tell a person who can do the rewrite.
export const REWRITE_AGENT_LABELS = REWRITE_AGENT_IDS.map(
  (id) => BUILTIN_HARNESSES.find((h) => h.id === id).label,
).join(" or ");

/**
 * How strong a model is, which decides the kind of work it is picked for. An "orchestrator" pairs
 * a model that plans with one that builds, and takes no effort setting.
 * @typedef {"fast" | "balanced" | "frontier" | "flagship" | "orchestrator"} ModelTier
 */

/**
 * One model an agent can be started with.
 * @typedef {object} Model
 * @property {string} id the name handed to the agent's CLI
 * @property {string} canonical a second id the model is found by; the same as `id` unless a config
 *   entry gives another
 * @property {string} harness id of the agent that runs it
 * @property {string} label the full name
 * @property {string} short the name where room is tight
 * @property {ModelTier} tier
 * @property {string[]} efforts the efforts it takes, by their names in EFFORT_ORDER; empty when
 *   its effort cannot be set
 * @property {string | null} defaultEffort the effort used when none is asked for; null when
 *   `efforts` is empty
 * @property {string} desc one line about what it is for
 * @property {boolean} [isDefault] true for the entry that stands for the model the CLI is set up
 *   with: no model name is handed over
 * @property {boolean} [discovered] true when a CLI on the machine reported it
 * @property {boolean} [thirdParty] true for another company's model offered through this agent
 * @property {boolean} [custom] true when it comes from the person's config file
 * @property {boolean} [supportsImages] true when it is known to read pictures: a model that says
 *   nothing about it is never sent one
 */

/**
 * A model as written in the person's config file or kept from a CLI's report. Any field may be
 * missing or wrong until normalizeCustomModel() has checked it.
 * @typedef {Partial<Model>} ModelEntry
 */

/** @type {Model[]} */
export const MODELS = [
  // ---- Claude Code (`claude`) ----
  {
    id: "opus",
    canonical: "opus",
    harness: "claude",
    label: "Claude Opus",
    short: "Opus",
    tier: "flagship",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    defaultEffort: "high",
    desc: "Claude model for the rewrite, architecture, deep debugging and Team Lead work.",
  },
  {
    id: "sonnet",
    canonical: "sonnet",
    harness: "claude",
    label: "Claude Sonnet",
    short: "Sonnet",
    tier: "balanced",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    defaultEffort: "medium",
    desc: "Balanced Claude model for everyday feature builds and refactors.",
  },
  {
    id: "haiku",
    canonical: "haiku",
    harness: "claude",
    label: "Claude Haiku",
    short: "Haiku",
    tier: "fast",
    efforts: ["low", "medium", "high"],
    defaultEffort: "low",
    desc: "Claude model for small edits and quick lookups.",
  },

  // ---- Antigravity / Gemini (`agy`) — built-in fallback merged cleanly with live `agy models` ----
  {
    id: "gemini-4-neon",
    canonical: "gemini-4-neon",
    harness: "antigravity",
    label: "Gemini Neon",
    short: "Gemini Neon",
    tier: "flagship",
    efforts: ["low", "medium", "high", "xhigh"],
    defaultEffort: "high",
    desc: "Gemini model for architecture, UI and image work, and Team Lead work.",
  },
  {
    id: "gemini-4-carbon",
    canonical: "gemini-4-carbon",
    harness: "antigravity",
    label: "Gemini Carbon",
    short: "Gemini Carbon",
    tier: "frontier",
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
    desc: "Gemini model for work in several steps.",
  },
  {
    id: "gemini-helium",
    canonical: "gemini-helium",
    harness: "antigravity",
    label: "Gemini Helium",
    short: "Gemini Helium",
    tier: "balanced",
    efforts: ["low", "medium", "high", "xhigh"],
    defaultEffort: "medium",
    desc: "Gemini model for focused changes and repeated edits.",
  },
  {
    id: "gemini-4-hydrogen",
    canonical: "gemini-4-hydrogen",
    harness: "antigravity",
    label: "Gemini Hydrogen",
    short: "Gemini Hydrogen",
    tier: "fast",
    efforts: ["low", "medium", "high", "xhigh"],
    defaultEffort: "low",
    desc: "Gemini model for small edits and quick lookups.",
  },
  {
    id: "gemini-pro-orchestrator-neon",
    canonical: "gemini-pro-orchestrator-neon",
    harness: "antigravity",
    label: "Orchestrator (Neon)",
    short: "Orch (Neon)",
    tier: "orchestrator",
    efforts: [],
    defaultEffort: null,
    desc: "Pairs a Gemini Neon planner with a second model that builds (fixed effort).",
  },
  {
    id: "gemini-pro-orchestrator",
    canonical: "gemini-pro-orchestrator",
    harness: "antigravity",
    label: "Orchestrator (Carbon)",
    short: "Orch (Carbon)",
    tier: "orchestrator",
    efforts: [],
    defaultEffort: null,
    desc: "Pairs Gemini Carbon planner with Hydrogen executor automatically (fixed effort).",
  },

  // ---- Codex (`codex`) ----
  {
    id: "codex-default",
    canonical: "codex-default",
    harness: "codex",
    label: "Codex (CLI Default)",
    short: "Codex",
    tier: "balanced",
    isDefault: true,
    efforts: ["low", "medium", "high", "xhigh"],
    defaultEffort: "medium",
    desc: "Uses your configured Codex CLI default model with routed reasoning effort.",
  },
  {
    id: "gpt-5.4",
    canonical: "gpt-5.4",
    harness: "codex",
    label: "Codex GPT-5.4",
    short: "GPT-5.4",
    tier: "flagship",
    efforts: ["low", "medium", "high", "xhigh"],
    defaultEffort: "high",
    desc: "OpenAI coding model for deep backend, systems and batch work.",
  },

  // ---- Pi (`pi`) ----
  {
    id: "pi-default",
    canonical: "pi-default",
    harness: "pi",
    label: "Pi (CLI Default)",
    short: "Pi",
    tier: "balanced",
    isDefault: true,
    efforts: ["low", "medium", "high", "xhigh"],
    defaultEffort: "medium",
    desc: "Uses your configured Pi provider and model with routed thinking depth.",
  },

  // ---- OpenCode (`opencode`) ----
  {
    id: "opencode-default",
    canonical: "opencode-default",
    harness: "opencode",
    label: "OpenCode (CLI Default)",
    short: "OpenCode",
    tier: "balanced",
    isDefault: true,
    efforts: [],
    defaultEffort: null,
    desc: "Uses your configured OpenCode provider and default model.",
  },
];

export const DEFAULT_HARNESS_PRIORITY = ["claude", "antigravity", "codex", "pi", "opencode"];

/**
 * @param {unknown} v free-form: a value of any type, from a file, a reply or a setting
 * @returns {string} the id in it, or "" when it is not text
 */
function cleanId(v) {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}

/**
 * @param {unknown} raw free-form: what a file, a reply or a setting names as the agent, of any type
 * @returns {string} the agent's id as the catalog spells it; "auto" when no agent is named
 */
export function normalizeHarnessId(raw) {
  const id = cleanId(raw);
  if (!id || id === "auto") return "auto";
  if (id === "gemini" || id === "agy") return "antigravity";
  if (id === "claude-code") return "claude";
  if (id === "openai-codex") return "codex";
  return id;
}

/**
 * One entry of Herdr's `knownAgents()` list, with only the fields read here. Herdr owns the list.
 * @typedef {object} KnownAgent
 * @property {string} [key] Herdr's id for the program
 * @property {string} [name] the name Herdr shows for it
 * @property {string[]} [run] the launch line: the program, then its arguments
 * @property {boolean} [installed]
 * @property {string | null} [icon]
 * @property {boolean} [tint]
 */

/**
 * @param {KnownAgent} knownEntry
 * @returns {Harness | null} the built-in agent this entry is, or null when it is none of them
 */
export function matchBuiltinHarness(knownEntry) {
  if (!knownEntry || typeof knownEntry !== "object") return null;
  const key = cleanId(knownEntry.key);
  const cmd = cleanId(Array.isArray(knownEntry.run) ? knownEntry.run[0] : "");
  const name = cleanId(knownEntry.name);
  for (const h of BUILTIN_HARNESSES) {
    if (h.id === key || h.programKeys.includes(key) || h.binary === cmd) return h;
    if (h.id === "antigravity" && (name.includes("antigravity") || cmd.endsWith("/agy"))) return h;
    if (h.id === "claude" && (name.includes("claude") || cmd.endsWith("/claude"))) return h;
    if (h.id === "codex" && (name.includes("codex") || cmd.endsWith("/codex"))) return h;
    if (h.id === "pi" && (key === "pi" || cmd === "pi" || cmd.endsWith("/pi"))) return h;
    if (h.id === "opencode" && (name.includes("opencode") || cmd.endsWith("/opencode"))) return h;
  }
  return null;
}

// Herdr's engine has no language tables: there localeCompare orders by character code ("Zed"
// before "aider"), while Node orders by the rules of a language. This order is the same in both.
/**
 * @param {string} a
 * @param {string} b
 * @returns {number} below zero when `a` comes first, above zero when `b` does
 */
function compareLabels(a, b) {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Resolve Herdr's `knownAgents()` array into a clean unified harness list.
 * - Preserves built-in deep adapters when installed (with Herdr's real `run` argv & icon).
 * - Adds any other installed Herdr-known agent (Cursor, Goose, Aider, Kiro, Grok, etc.)
 *   as a first-class selectable harness launched via Herdr's native `tab.new { argv, task }`.
 * - If `knownList` is explicitly an array with zero installed entries and `allowEmpty` is true,
 *   returns `[]` so the UI can show the zero-agent onboarding guide cleanly.
 * @param {KnownAgent[] | null} knownList null until Herdr has answered
 * @param {{ allowEmpty?: boolean }} [options]
 * @returns {Harness[]}
 */
export function resolveAvailableHarnesses(knownList, { allowEmpty = false } = {}) {
  const seen = new Set();
  const discovered = [];

  if (Array.isArray(knownList) && knownList.length > 0) {
    for (const entry of knownList) {
      if (!entry?.installed) continue;
      const builtin = matchBuiltinHarness(entry);
      if (builtin) {
        if (seen.has(builtin.id)) continue;
        seen.add(builtin.id);
        discovered.push({
          ...builtin,
          icon: entry.icon ?? builtin.icon,
          tint: typeof entry.tint === "boolean" ? entry.tint : builtin.tint,
          run: Array.isArray(entry.run) && entry.run.length ? [...entry.run] : [builtin.binary],
          installed: true,
          generic: false,
        });
      } else if (entry.key && Array.isArray(entry.run) && entry.run.length > 0) {
        const id = cleanId(entry.key);
        if (!id || id === "auto" || seen.has(id)) continue;
        seen.add(id);
        const label = String(entry.name || entry.key);
        const short = label.split(/\s+/)[0].slice(0, 12);
        discovered.push({
          id,
          binary: entry.run[0],
          label,
          short,
          icon: entry.icon ?? null,
          tint: Boolean(entry.tint),
          run: [...entry.run],
          installed: true,
          generic: true,
          supportsPrintRewrite: false,
          desc: `${label} CLI (auto-discovered via Herdr).`,
        });
      }
    }
  }

  // Keep predictable ordering: built-in deep adapters in priority order, then generic agents.
  discovered.sort((a, b) => {
    const ai = DEFAULT_HARNESS_PRIORITY.indexOf(a.id);
    const bi = DEFAULT_HARNESS_PRIORITY.indexOf(b.id);
    if (ai >= 0 && bi >= 0) return ai - bi;
    if (ai >= 0) return -1;
    if (bi >= 0) return 1;
    return compareLabels(a.label, b.label);
  });

  if (discovered.length === 0) {
    if (allowEmpty && Array.isArray(knownList)) {
      return [];
    }
    // Fallback before knownAgents() resolves or in unit tests with no knownList.
    return BUILTIN_HARNESSES.slice(0, 3).map((h) => ({
      ...h,
      run: [h.binary],
      installed: true,
      generic: false,
      assumed: true,
    }));
  }

  return discovered;
}

/**
 * @param {string} id an agent's id or one of its other names
 * @param {Harness[] | null} [availableHarnesses] the installed agents, looked through first
 * @returns {Harness} never null: "auto" has an entry of its own, and an agent nobody knows gets
 *   one made from its id
 */
export function harnessById(id, availableHarnesses = null) {
  const norm = normalizeHarnessId(id);
  if (norm === "auto") {
    return {
      id: "auto",
      label: "Auto",
      short: "Auto",
      icon: null,
      tint: true,
      desc: "Picks an installed agent, a model and an effort for you.",
    };
  }
  if (Array.isArray(availableHarnesses)) {
    const found = availableHarnesses.find((h) => h.id === norm);
    if (found) return found;
  }
  return (
    BUILTIN_HARNESSES.find((h) => h.id === norm) ?? {
      id: norm,
      binary: norm,
      label: norm.charAt(0).toUpperCase() + norm.slice(1),
      short: norm.charAt(0).toUpperCase() + norm.slice(1),
      icon: null,
      tint: true,
      run: [norm],
      generic: true,
      desc: `${norm} CLI.`,
    }
  );
}

/**
 * @param {ModelEntry} raw
 * @returns {Model | null} the entry with every field checked and filled in, or null when it names
 *   no model or no agent
 */
function normalizeCustomModel(raw) {
  if (!raw || typeof raw !== "object" || !raw.id || !raw.harness) return null;
  const id = cleanId(raw.id);
  const harness = normalizeHarnessId(raw.harness);
  if (!id || harness === "auto") return null;
  const efforts = Array.isArray(raw.efforts)
    ? raw.efforts.filter((e) => EFFORT_ORDER.includes(e))
    : ["low", "medium", "high"];
  return {
    id,
    canonical: cleanId(raw.canonical) || id,
    harness,
    label: String(raw.label || raw.id),
    short: String(raw.short || raw.label || raw.id).slice(0, 18),
    tier: ["fast", "balanced", "frontier", "flagship", "orchestrator"].includes(raw.tier) ? raw.tier : "balanced",
    efforts,
    defaultEffort:
      efforts.length === 0 ? null : EFFORT_ORDER.includes(raw.defaultEffort) ? raw.defaultEffort : efforts[0],
    discovered: Boolean(raw.discovered),
    thirdParty: Boolean(raw.thirdParty),
    custom: !raw.discovered,
    ...(raw.supportsImages === true ? { supportsImages: true } : {}),
    desc: String(raw.desc || "Custom model from your local config."),
  };
}

/**
 * Unified model catalog combining:
 *   - Built-in defaults (for harnesses without live discovery yet)
 *   - Live discovered models (`agy models`, `pi --list-models`): for `antigravity`, live discovered
 *     models REPLACE built-in Antigravity defaults so Free/Pro account availability is exact.
 *   - User local custom models (`config.extraModels` in `~/.config/herdr-app/zeroshot.json`), which
 *     always take precedence for day-0 support of newly released models.
 * @param {ModelEntry[]} [extraModels]
 * @param {ModelEntry[]} [discoveredModels]
 * @returns {Model[]}
 */
export function allModels(extraModels = [], discoveredModels = []) {
  const live = Array.isArray(discoveredModels) ? discoveredModels.map(normalizeCustomModel).filter(Boolean) : [];
  const custom = Array.isArray(extraModels) ? extraModels.map(normalizeCustomModel).filter(Boolean) : [];
  const hasLiveAgy = live.some((m) => m.harness === "antigravity");

  /** @type {Model[]} */
  const out = [];
  const seen = new Set();

  /** @param {Model} m */
  const pushUnique = (m) => {
    const key = `${m.harness}:${m.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(m);
  };

  // User custom models first (highest priority).
  for (const m of custom) pushUnique(m);

  // Built-in models (skipping static Antigravity defaults once live `agy models` has resolved).
  for (const m of MODELS) {
    if (hasLiveAgy && m.harness === "antigravity") continue;
    pushUnique(m);
  }

  // Live discovered models (`agy models`, `pi --list-models`).
  for (const m of live) pushUnique(m);

  return out;
}

/**
 * @param {unknown} id free-form: a model's id as typed, saved or named in a reply. A value that is
 *   not text matches nothing.
 * @param {ModelEntry[]} [extraModels]
 * @param {ModelEntry[]} [discoveredModels]
 * @returns {Model | null} null for "auto" and for an id no model answers to
 */
export function modelById(id, extraModels = [], discoveredModels = []) {
  const raw = cleanId(id);
  if (!raw || raw === "auto") return null;
  const catalog = allModels(extraModels, discoveredModels);
  const exact = catalog.find((m) => m.id === raw || m.canonical === raw);
  if (exact) return exact;
  // Normalize effort-suffixed IDs such as "gemini-4-neon-xhigh" or "claude-opus-high".
  const stripped = raw.replace(/-(none|low|medium|high|xhigh|max)$/, "");
  const byStripped = catalog.find((m) => m.id === stripped || m.canonical === stripped);
  if (byStripped) return byStripped;
  // Common Claude versioned aliases -> universal short aliases.
  if (/^claude-opus\b/.test(stripped)) return catalog.find((m) => m.id === "opus") ?? null;
  if (/^claude-sonnet\b/.test(stripped)) return catalog.find((m) => m.id === "sonnet") ?? null;
  if (/^claude-haiku\b/.test(stripped)) return catalog.find((m) => m.id === "haiku") ?? null;
  return null;
}

/**
 * @param {string} harnessId
 * @param {ModelEntry[]} [extraModels]
 * @param {ModelEntry[]} [discoveredModels]
 * @returns {Model} never null: an agent with no model in the catalog gets a stand-in for the
 *   model its CLI is set up with
 */
export function defaultModelForHarness(harnessId, extraModels = [], discoveredModels = []) {
  const norm = normalizeHarnessId(harnessId);
  const list = allModels(extraModels, discoveredModels).filter((m) => m.harness === norm);
  if (list.length > 0) {
    return (
      list.find((m) => m.isDefault) ??
      list.find((m) => m.tier === "balanced" && !m.thirdParty) ??
      list.find((m) => !m.thirdParty) ??
      list[0]
    );
  }
  return {
    id: `${norm}-default`,
    canonical: `${norm}-default`,
    harness: norm,
    label: `${harnessById(norm).label} (Default)`,
    short: harnessById(norm).short,
    tier: "balanced",
    isDefault: true,
    efforts: [],
    defaultEffort: null,
    desc: `Default model for ${norm}.`,
  };
}

/**
 * @param {string} harnessId an agent's id, or "auto" for the models of every installed agent
 * @param {Harness[] | null} [availableHarnesses] the installed agents; read only for "auto"
 * @param {ModelEntry[]} [extraModels]
 * @param {ModelEntry[]} [discoveredModels]
 * @returns {Model[]} never empty for a named agent
 */
export function modelsForHarness(harnessId, availableHarnesses = null, extraModels = [], discoveredModels = []) {
  const norm = normalizeHarnessId(harnessId);
  const catalog = allModels(extraModels, discoveredModels);
  if (norm === "auto") {
    if (!Array.isArray(availableHarnesses) || availableHarnesses.length === 0) return catalog;
    const allowed = new Set(availableHarnesses.map((h) => h.id));
    return catalog.filter((m) => allowed.has(m.harness));
  }
  const direct = catalog.filter((m) => m.harness === norm);
  if (direct.length > 0) return direct;
  return [defaultModelForHarness(norm, extraModels, discoveredModels)];
}

/**
 * @param {string} harnessId read only when `modelId` names no model
 * @param {string} modelId a model's id, or "auto"
 * @param {ModelEntry[]} [extraModels]
 * @param {ModelEntry[]} [discoveredModels]
 * @returns {string[]} the efforts that can be chosen, by their names in EFFORT_ORDER; empty when
 *   the effort cannot be set
 */
export function supportedEffortsForSelection(harnessId, modelId, extraModels = [], discoveredModels = []) {
  const model = modelById(modelId, extraModels, discoveredModels);
  if (model) return model.efforts;
  const norm = normalizeHarnessId(harnessId);
  if (norm === "claude") return ["low", "medium", "high", "xhigh", "max"];
  if (norm === "antigravity" || norm === "codex" || norm === "pi") return ["low", "medium", "high", "xhigh"];
  if (norm === "opencode") return [];
  if (norm === "auto") return ["low", "medium", "high", "xhigh", "max"];
  return [];
}

/**
 * @param {Model | null} model
 * @param {string} requestedEffort an effort's name, or "auto"
 * @returns {string | null} the effort to run with: the one asked for when the model takes it, the
 *   nearest it takes below that otherwise, and its default for "auto". Null when the model's
 *   effort cannot be set.
 */
export function clampEffortForModel(model, requestedEffort) {
  if (!model || !Array.isArray(model.efforts) || model.efforts.length === 0) return null;
  const req = cleanId(requestedEffort);
  if (!req || req === "auto") return model.defaultEffort ?? model.efforts[0];
  if (model.efforts.includes(req)) return req;
  const reqIdx = EFFORT_ORDER.indexOf(req);
  if (reqIdx < 0) return model.defaultEffort ?? model.efforts[0];
  for (let i = reqIdx; i >= 0; i--) {
    if (model.efforts.includes(EFFORT_ORDER[i])) return EFFORT_ORDER[i];
  }
  return model.efforts[0];
}

/**
 * @param {string} harnessId
 * @param {string} modelId a model's id, or "auto"
 * @param {string} currentEffort the effort chosen before the agent or model changed
 * @param {ModelEntry[]} [extraModels]
 * @param {ModelEntry[]} [discoveredModels]
 * @returns {string} the effort to show as chosen now: the same one, the nearest below it that the
 *   new choice takes, or "auto"
 */
export function reconcileEffortSelection(harnessId, modelId, currentEffort, extraModels = [], discoveredModels = []) {
  const req = cleanId(currentEffort);
  if (!req || req === "auto") return "auto";
  const supported = supportedEffortsForSelection(harnessId, modelId, extraModels, discoveredModels);
  if (!supported.length) return "auto";
  if (supported.includes(req)) return req;
  const idx = EFFORT_ORDER.indexOf(req);
  for (let i = idx; i >= 0; i--) {
    if (supported.includes(EFFORT_ORDER[i])) return EFFORT_ORDER[i];
  }
  return supported[0] ?? "auto";
}

/**
 * @param {string} effort an effort's name, or "auto"
 * @returns {string} its name as shown to a person
 */
export function formatEffortBadge(effort) {
  if (!effort || effort === "auto") return "Auto";
  const found = EFFORT_LEVELS.find((e) => e.id === effort);
  return found ? found.label : String(effort);
}

export const WINDOWS_ARGV_CHAR_LIMIT = 28000;

// A title or a space name is shown in a tab and a toast and handed to a CLI as an argument. It is
// made from typed text or from a model's answer, so it can carry terminal escape codes, marks that
// flip the reading direction, line breaks, or a start that a CLI would read as one of its options.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the pattern is there to find control characters
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F]/g;
const DIRECTION_MARKS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const LEADING_DASHES = /^[\s\-\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]+/;
const HALF_A_CHARACTER = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * @param {string} text
 * @param {number} [maxLength] the most characters to keep; no limit when left out
 * @returns {string} one line that is safe to show and to hand to a CLI; "" when nothing is left
 */
export function cleanLabel(text, maxLength = Infinity) {
  return (
    String(text ?? "")
      .replace(CONTROL_CHARACTERS, " ")
      .replace(DIRECTION_MARKS, "")
      .replace(HALF_A_CHARACTER, "")
      .replace(/\s+/g, " ")
      .replace(LEADING_DASHES, "")
      .slice(0, maxLength)
      // The cut can fall between the two halves of one character.
      .replace(/[\uD800-\uDBFF]$/, "")
      .trim()
  );
}

// One program argument of 64 KB starts on every system the mod runs on: Linux refuses a single
// argument over 128 KB, macOS about 1 MB for all of them together.
export const PROMPT_BYTE_LIMIT = 64 * 1024;
const PROMPT_CUT_NOTICE =
  "\n\n[Cut to 64 KB to fit a program argument. The rest was not sent: attach large context as a file instead.]";

// The engine has no TextEncoder, so UTF-8 bytes are counted by hand, one code point at a time.
/** @param {number} codePoint */
const utf8Width = (codePoint) => (codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4);

/**
 * The size of `text` in bytes of UTF-8.
 * @param {string} text
 * @returns {number}
 */
export function utf8Bytes(text) {
  const str = String(text ?? "");
  let bytes = 0;
  for (let i = 0; i < str.length; ) {
    const codePoint = str.codePointAt(i);
    bytes += utf8Width(codePoint);
    i += codePoint > 0xffff ? 2 : 1;
  }
  return bytes;
}

/**
 * The longest start of `text` that fits in `maxBytes` of UTF-8. It never ends inside a character.
 * @param {string} text
 * @param {number} maxBytes
 * @returns {string}
 */
export function cutToBytes(text, maxBytes) {
  const str = String(text ?? "");
  let bytes = 0;
  for (let i = 0; i < str.length; ) {
    const codePoint = str.codePointAt(i);
    bytes += utf8Width(codePoint);
    if (bytes > maxBytes) return str.slice(0, i);
    i += codePoint > 0xffff ? 2 : 1;
  }
  return str;
}

/**
 * What buildLaunchCommand() is asked to start. Only `prompt` has to be there.
 * @typedef {object} LaunchRequest
 * @property {string} [harness] the agent's id. A model that is given decides the agent; "auto" or
 *   nothing takes the first installed one.
 * @property {Model | string | null} [model] a model or its id; without one the agent's default
 *   model is used
 * @property {string} [effort] an effort's name, or "auto"
 * @property {string} [title] the session's name, for the CLIs that take one
 * @property {string} prompt
 * @property {boolean} [yolo] true to add the flag that skips permission prompts, for the CLIs
 *   that have one
 * @property {string | null} [platform] "windows" for a launch on this computer when it runs
 *   Windows; anything else sets no Windows limit
 * @property {Harness[] | null} [availableHarnesses] the installed agents
 * @property {ModelEntry[]} [extraModels]
 * @property {ModelEntry[]} [discoveredModels]
 */

/**
 * How to start one agent session, as buildLaunchCommand() returns it.
 * @typedef {object} LaunchCommand
 * @property {string[]} argv the program, then its arguments
 * @property {string | null} task the prompt, for an agent that gets it from Herdr as its first
 *   message; null when the prompt is in `argv`
 * @property {string} harness id of the agent that is started
 * @property {Model} model
 * @property {string | null} effort null when no effort is handed to the CLI
 * @property {boolean} usesTaskField true when the prompt is in `task`
 * @property {boolean} promptTruncated true when the prompt was cut to 64 KB
 * @property {boolean} windowsArgvTruncated true when it was cut to fit the Windows command line
 */

/**
 * Build the exact interactive launch spec for Herdr `tab.new` / `space.new`.
 *
 * Security posture:
 *   - Safe by default (`yolo === false`): respects the user's normal CLI permission settings.
 *   - Opt-in YOLO (`yolo === true`): only passed when the user explicitly turns it on in Settings.
 *   - Flag-injection guard: passes `--` before positional prompt args (Claude, Codex, Pi) or uses
 *     single-token `--flag=<value>` form (Antigravity, OpenCode) so leading `-` text is never parsed as flags.
 *   - Size: the prompt is cut to 64 KB on every system and machine, and has no NUL byte (no
 *     program can be started with one in an argument).
 *   - Windows argv safety: clamps oversized argv prompts below Windows' 32,767-char CreateProcess limit.
 *
 * Returns `{ argv, task, harness, model, effort, usesTaskField, promptTruncated, windowsArgvTruncated }`.
 * @param {LaunchRequest} request
 * @returns {LaunchCommand}
 */
export function buildLaunchCommand({
  harness,
  model,
  effort,
  title,
  prompt,
  yolo = false,
  platform = null,
  availableHarnesses = null,
  extraModels = [],
  discoveredModels = [],
}) {
  const resolvedHarnessId = normalizeHarnessId(
    (model && typeof model === "object" ? model.harness : null) ||
      modelById(model, extraModels, discoveredModels)?.harness ||
      (harness && harness !== "auto" ? harness : null) ||
      availableHarnesses?.[0]?.id ||
      "claude",
  );
  const resolvedModel =
    (model && typeof model === "object" && model.id ? model : modelById(model, extraModels, discoveredModels)) ??
    defaultModelForHarness(resolvedHarnessId, extraModels, discoveredModels);
  const finalHarness = resolvedModel.harness;
  const finalEffort = clampEffortForModel(resolvedModel, effort);
  const harnessMeta = harnessById(finalHarness, availableHarnesses);
  const baseRun =
    Array.isArray(harnessMeta.run) && harnessMeta.run.length > 0
      ? [...harnessMeta.run]
      : [harnessMeta.binary || finalHarness];
  let promptText = String(prompt ?? "").replace(/\0/g, "");
  const cleanTitle = cleanLabel(title, 48);

  const promptTruncated = cutToBytes(promptText, PROMPT_BYTE_LIMIT).length < promptText.length;
  if (promptTruncated) {
    promptText = `${cutToBytes(promptText, PROMPT_BYTE_LIMIT - PROMPT_CUT_NOTICE.length)}${PROMPT_CUT_NOTICE}`;
  }

  const isBuiltinArgvHarness =
    finalHarness === "claude" ||
    finalHarness === "antigravity" ||
    finalHarness === "codex" ||
    finalHarness === "pi" ||
    finalHarness === "opencode";

  let windowsArgvTruncated = false;
  if (platform === "windows" && isBuiltinArgvHarness && promptText.length > WINDOWS_ARGV_CHAR_LIMIT) {
    const notice =
      "\n\n[Cut to fit the Windows command line. The rest was not sent: attach large context as a file instead.]";
    const keep = Math.max(256, WINDOWS_ARGV_CHAR_LIMIT - notice.length);
    promptText = `${promptText.slice(0, keep)}${notice}`;
    windowsArgvTruncated = true;
  }

  if (finalHarness === "claude") {
    const argv = [baseRun[0] || "claude", ...baseRun.slice(1)];
    if (yolo && !argv.includes("--dangerously-skip-permissions")) {
      argv.push("--dangerously-skip-permissions");
    }
    if (!resolvedModel.isDefault) argv.push("--model", resolvedModel.id);
    if (finalEffort) argv.push("--effort", finalEffort);
    // One token: given as two, Claude Code takes whatever comes next as the name, an option too.
    if (cleanTitle) argv.push(`--name=${cleanTitle}`);
    argv.push("--", promptText);
    return {
      argv,
      task: null,
      harness: finalHarness,
      model: resolvedModel,
      effort: finalEffort,
      usesTaskField: false,
      promptTruncated,
      windowsArgvTruncated,
    };
  }

  if (finalHarness === "antigravity") {
    // Antigravity (`agy`) rejects suffixed model IDs paired with --effort and rejects --effort on Orchestrator models.
    const argv = [baseRun[0] || "agy", ...baseRun.slice(1)];
    if (yolo && !argv.includes("--dangerously-skip-permissions")) {
      argv.push("--dangerously-skip-permissions");
    }
    if (!resolvedModel.isDefault) argv.push("--model", resolvedModel.id);
    if (finalEffort) argv.push("--effort", finalEffort);
    argv.push(`--prompt-interactive=${promptText}`);
    return {
      argv,
      task: null,
      harness: finalHarness,
      model: resolvedModel,
      effort: finalEffort,
      usesTaskField: false,
      promptTruncated,
      windowsArgvTruncated,
    };
  }

  if (finalHarness === "codex") {
    const argv = [baseRun[0] || "codex", ...baseRun.slice(1)];
    // Herdr requires `--no-daemon` on Codex so separate tabs do not collide on a shared daemon.
    if (!argv.includes("--no-daemon")) argv.push("--no-daemon");
    if (yolo && !argv.includes("--dangerously-bypass-approvals-and-sandbox")) {
      argv.push("--dangerously-bypass-approvals-and-sandbox");
    }
    if (!resolvedModel.isDefault) argv.push("--model", resolvedModel.id);
    if (finalEffort) argv.push("-c", `model_reasoning_effort="${finalEffort}"`);
    argv.push("--", promptText);
    return {
      argv,
      task: null,
      harness: finalHarness,
      model: resolvedModel,
      effort: finalEffort,
      usesTaskField: false,
      promptTruncated,
      windowsArgvTruncated,
    };
  }

  if (finalHarness === "pi") {
    const argv = [baseRun[0] || "pi", ...baseRun.slice(1)];
    if (!resolvedModel.isDefault) argv.push("--model", resolvedModel.id);
    if (finalEffort) argv.push("--thinking", finalEffort === "max" ? "xhigh" : finalEffort);
    // Two tokens: Pi answers "Unknown option" to --name=<title>.
    if (cleanTitle) argv.push("--name", cleanTitle);
    argv.push("--", promptText);
    return {
      argv,
      task: null,
      harness: finalHarness,
      model: resolvedModel,
      effort: finalEffort,
      usesTaskField: false,
      promptTruncated,
      windowsArgvTruncated,
    };
  }

  if (finalHarness === "opencode") {
    const argv = [baseRun[0] || "opencode", ...baseRun.slice(1)];
    if (!resolvedModel.isDefault) argv.push("--model", resolvedModel.id);
    argv.push(`--prompt=${promptText}`);
    return {
      argv,
      task: null,
      harness: finalHarness,
      model: resolvedModel,
      effort: null,
      usesTaskField: false,
      promptTruncated,
      windowsArgvTruncated,
    };
  }

  // Generic fallback for any other Herdr-discovered agent (Cursor, Goose, Aider, Kiro, Grok, Amp, etc.):
  // let Herdr deliver `task` natively as the session's first message.
  return {
    argv: baseRun,
    task: promptText,
    harness: finalHarness,
    model: resolvedModel,
    effort: null,
    usesTaskField: true,
    promptTruncated,
    windowsArgvTruncated: false,
  };
}

// ---- The private folder the rewrite step runs in ----
//
// A CLI reads settings and instruction files from the folder it starts in and from the folders
// above it. The shared temp folder is one that any account on the machine can write above, and
// TMPDIR can point it anywhere. So each rewrite gets a new folder inside one base that belongs to
// the account alone: mode 700, straight under the account's home.

export const REWRITE_BASE_NAME = `.${MOD_SLUG}-rewrite`;
const REWRITE_FOLDER_NAME = /^rewrite\.[A-Za-z0-9]{12}$/;

// Exit codes of the folder step that have something to tell the person.
export const REWRITE_FOLDER_NO_HOME = 12;
export const REWRITE_FOLDER_BASE_NOT_PRIVATE = 13;

// Sets `h` to the account's home as the account database has it. $HOME is not asked: it is an
// environment variable too. The name goes through eval, so it is checked first; "~-" and "~+"
// would name folders taken from the environment.
export const ACCOUNT_HOME_STEP = [
  "u=$(id -un) || exit 11",
  "case $u in [A-Za-z0-9_]*) ;; *) exit 11 ;; esac",
  "case $u in *[!A-Za-z0-9._@-]*) exit 11 ;; esac",
  'eval "h=~$u"',
].join("\n");

// A rewrite that reads pictures works on copies of them, and keeps those and the message they go in
// under these names and no others (D112). Whatever else turns up in its folder is not the mod's to
// delete.
const REWRITE_IMAGE_COUNT = 4;
const REWRITE_IMAGE_ENDINGS = ["png", "jpg", "gif", "webp"];
const REWRITE_IMAGE_NAME = /^img-[0-3]\.(?:png|jpg|gif|webp)$/;
const REWRITE_IMAGE_TYPES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
]);
export const REWRITE_TEMP_FILES = Object.freeze([
  "in.jsonl",
  ...Array.from({ length: REWRITE_IMAGE_COUNT }, (_, k) =>
    ["raw", ...REWRITE_IMAGE_ENDINGS].map((ending) => `img-${k}.${ending}`),
  ).flat(),
]);
// Empties the one folder in $1 of those files. A link is left alone: what it points at is not ours.
const REMOVE_TEMP_FILES = `[ -d "$1" ] && [ ! -L "$1" ] && cd "$1" && rm -f ${REWRITE_TEMP_FILES.join(" ")}`;

// Given `h`, prints the path of one new empty folder and nothing else.
//   - the home must be the account's own and closed to other accounts, or what sits above the
//     base is not private either (find prints the home only when nobody else can write to it, so
//     a missing find refuses too);
//   - the base must be a real folder of this account, never a link, and its mode is set on every
//     run: mkdir leaves a folder that was already there as it was;
//   - folders a stopped run left behind go after a day. First the files of a rewrite with pictures
//     go, each by its fixed name; then rmdir takes an empty folder only. -type d never matches a
//     link, and the pattern is this step's own name shape;
//   - mktemp gets the full path, so neither -p (Linux only) nor TMPDIR has a say.
export const PRIVATE_FOLDER_STEP = [
  "umask 077",
  `case $h in /*[!/]*) ;; *) exit ${REWRITE_FOLDER_NO_HOME} ;; esac`,
  `[ -d "$h" ] && [ -O "$h" ] || exit ${REWRITE_FOLDER_NO_HOME}`,
  `[ -n "$(find "$h" -prune ! -perm -0020 ! -perm -0002 2>/dev/null)" ] || exit ${REWRITE_FOLDER_NO_HOME}`,
  `b=$h/${REWRITE_BASE_NAME}`,
  'mkdir "$b" 2>/dev/null',
  `[ -d "$b" ] && [ ! -L "$b" ] && [ -O "$b" ] || exit ${REWRITE_FOLDER_BASE_NOT_PRIVATE}`,
  `chmod 700 "$b" || exit ${REWRITE_FOLDER_BASE_NOT_PRIVATE}`,
  'find "$b"/rewrite.???????????? -prune -type d -mtime +0 ' +
    `-exec sh -c '${REMOVE_TEMP_FILES}' sh {} \\; -exec rmdir {} \\; 2>/dev/null`,
  'mktemp -d "$b/rewrite.XXXXXXXXXXXX"',
].join("\n");

// Windows has no mode 700. The local app-data folder is the account's own by its inherited
// permissions and, unlike the home, is never a network share. The folder is asked for by its
// known-folder id, not read from an environment variable.
const WINDOWS_BASE = [
  "$ErrorActionPreference = 'Stop'",
  `$b = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) '${REWRITE_BASE_NAME}'`,
];
const WINDOWS_PRIVATE_FOLDER = [
  ...WINDOWS_BASE,
  "[void](New-Item -ItemType Directory -Force -Path $b)",
  `if ((Get-Item -LiteralPath $b -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { exit ${REWRITE_FOLDER_BASE_NOT_PRIVATE} }`,
  "$d = Join-Path $b ('rewrite.' + [guid]::NewGuid().ToString('N').Substring(0, 12))",
  "[void](New-Item -ItemType Directory -Path $d)",
  "$d",
].join("; ");

/**
 * A text as PowerShell reads it back: one value, whatever is in it. A path has to stand in the
 * command text this way, because PowerShell takes every argument after `-Command` for more of the
 * command and leaves `$args` empty. PowerShell ends a single-quoted text at a curly quote too, so
 * those are doubled as well. A double quote or a line break would not survive the way there.
 * @param {unknown} text
 * @returns {string}
 */
export function psLiteral(text) {
  const inside = String(text ?? "")
    .replaceAll("\0", "")
    .replace(/['\u2018-\u201b]/g, "$&$&")
    .replace(/["\r\n]/g, (char) => `'+[char]${char.charCodeAt(0)}+'`);
  return `('${inside}')`;
}

/**
 * One program to run and the arguments to hand it.
 * @typedef {{ bin: string, args: string[] }} ProgramCall
 */

/**
 * The one fixed command that makes the folder. Nothing a person typed is part of it.
 * @param {{ windows?: boolean }} [options] `windows` is true when the machine it runs on is Windows
 * @returns {ProgramCall}
 */
export function rewriteFolderCommand({ windows = false } = {}) {
  return windows
    ? { bin: "powershell", args: ["-NoProfile", "-Command", WINDOWS_PRIVATE_FOLDER] }
    : { bin: "sh", args: ["-c", `${ACCOUNT_HOME_STEP}\n${PRIVATE_FOLDER_STEP}`] };
}

/**
 * The command that removes one folder made by the command above, or null when the folder is not
 * one of them. It removes an empty folder only, so a wrong path cannot cost the person a file.
 * After a rewrite that was given pictures, `withImages` removes the mod's own files in it first,
 * each by its fixed name; then too nothing else in the folder is touched, and it stays if there is
 * anything else.
 *
 * On Windows the path holds the account's name, which may have "&" or "%" in it, and cmd reads
 * those in an argument as its own. So no path is handed over there: the base is asked for again,
 * the way the maker asked, and the one part put into the command text is the folder's own name,
 * checked to be "rewrite." and 12 letters or digits.
 * @param {string} folder the folder's full path
 * @param {{ windows?: boolean, withImages?: boolean }} [options] `windows` is true when the machine
 *   it runs on is Windows, where no picture is ever sent
 * @returns {ProgramCall | null}
 */
export function rewriteFolderRemoval(folder, { windows = false, withImages = false } = {}) {
  if (!windows && withImages) {
    if (!acceptRewriteFolder(folder)) return null;
    return { bin: "sh", args: ["-c", `${REMOVE_TEMP_FILES}; rmdir "$1"`, "sh", folder] };
  }
  if (!windows) return { bin: "rmdir", args: [folder] };
  const name = String(folder).split(/[\\/]/).at(-1);
  if (!REWRITE_FOLDER_NAME.test(name)) return null;
  const script = [...WINDOWS_BASE, `[IO.Directory]::Delete((Join-Path $b '${name}'))`].join("; ");
  return { bin: "powershell", args: ["-NoProfile", "-Command", script] };
}

/**
 * What the folder step printed, or null unless it is exactly one folder of this run inside the
 * private base: one line, absolute, `<home>/<base>/rewrite.<12 letters or digits>`, no "." or ".."
 * part, the base not at the top of a disk. `localHome` is given for a run on this computer, whose
 * home the mod knows; another machine's home is only what that machine reports.
 * @param {string} printed
 * @param {{ windows?: boolean, localHome?: string | null }} [options]
 * @returns {string | null}
 */
export function acceptRewriteFolder(printed, { windows = false, localHome = null } = {}) {
  const folder = String(printed ?? "").replace(/\r?\n$/, "");
  if (!(windows ? /^[A-Za-z]:[\\/][^\r\n\0]*$/ : /^\/[^\r\n\0]*$/).test(folder)) return null;
  /** @param {string} path */
  const split = (path) =>
    String(path)
      .split(windows ? /[\\/]+/ : /\/+/)
      .filter(Boolean);
  const parts = split(folder);
  if (parts.some((part) => part === "." || part === "..")) return null;
  const home = parts.slice(windows ? 1 : 0, -2);
  if (home.length === 0 || parts.at(-2) !== REWRITE_BASE_NAME || !REWRITE_FOLDER_NAME.test(parts.at(-1))) return null;
  if (localHome !== null && home.join("/") !== split(localHome).join("/")) return null;
  return folder;
}

/**
 * What one rewrite hands to a CLI.
 * @typedef {object} TranslatorRequest
 * @property {string} [systemPrompt] the instructions for the rewrite
 * @property {string} [payload] the text to rewrite
 * @property {Model | null} [model] without one, the model the CLI is set up with does the rewrite
 * @property {string} [effort] an effort's name
 * @property {string} [schema] the JSON Schema the answer has to follow, as text. Only Claude Code
 *   is handed it.
 * @property {string[]} [imageFiles] the copies of the attached pictures in the rewrite's own folder,
 *   by name: "img-0.png". Only Claude Code and Pi are handed any.
 */

/** @param {unknown} name */
const isRewriteImage = (name) => typeof name === "string" && REWRITE_IMAGE_NAME.test(name);

// One program argument holds this much on every system, whatever the characters are: no character
// takes more than six bytes once it is written as JSON.
const JSON_PIECE_CHARS = 5000;

/**
 * The one line Claude Code reads from `in.jsonl` when a rewrite has pictures, in pieces, for a
 * shell that writes them one after another: a text as it is, and a picture's file in base64. Each
 * text is escaped already and at most 32 KB, and none ends inside a character or an escape.
 * @param {string} payloadText
 * @param {{ file: string }[]} imageMetaList the copies, by name, in the order they go
 * @returns {({ text: string } | { image: string })[] | null} null when there is no picture, too many,
 *   or one under a name that is not ours
 */
export function buildClaudeStreamJsonParts(payloadText, imageMetaList) {
  const files = (Array.isArray(imageMetaList) ? imageMetaList : []).map((one) => one?.file);
  if (files.length === 0 || files.length > REWRITE_IMAGE_COUNT || !files.every(isRewriteImage)) return null;
  /** @type {({ text: string } | { image: string })[]} */
  const parts = [];
  let before = '{"type":"user","message":{"role":"user","content":[';
  for (const file of files) {
    const type = JSON.stringify(REWRITE_IMAGE_TYPES.get(file.split(".")[1]));
    before += `{"type":"image","source":{"type":"base64","media_type":${type},"data":"`;
    parts.push({ text: before }, { image: file });
    before = '"}},';
  }
  parts.push({ text: `${before}{"type":"text","text":"` });
  const text = String(payloadText ?? "");
  for (let at = 0; at < text.length; ) {
    let end = Math.min(at + JSON_PIECE_CHARS, text.length);
    const [last, next] = [text.charCodeAt(end - 1), text.charCodeAt(end)];
    if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end -= 1;
    parts.push({ text: JSON.stringify(text.slice(at, end)).slice(1, -1) });
    at = end;
  }
  parts.push({ text: '"}]}}\n' });
  return parts;
}

/**
 * Build the non-interactive CLI invocation args for Flagship Prompt Translation.
 * Pure helper so tests directly verify every flag and `--` delimiter across the 3 print CLIs.
 * What the flags achieve is said per CLI, and only where a write test showed it:
 *   - Claude:      `--print --no-session-persistence --tools "" --safe-mode --setting-sources user ... -- <payload>`
 *                  Shown: it has no tools and leaves no copy of the text behind.
 *   - Codex:       `exec --sandbox read-only --ephemeral --skip-git-repo-check ... -- <combined>`
 *                  Not shown: the test has not been run with a signed-in Codex, so it is not started.
 *   - Pi:          `--no-tools --no-mcp --no-extensions --no-skills --no-context-files --no-session ... -p -- <combined>`
 *                  Shown: it has no tools and leaves no copy of the text behind.
 *
 * These flags are about what the model may do. They do not decide which folder the CLI starts in:
 * the caller starts it in a fresh empty folder, never in the person's project. Having a command
 * here does not put a CLI to use: only the ones in REWRITE_AGENT_IDS are ever started.
 *
 * With pictures every flag stays. Claude Code is given the text and the pictures as one line on its
 * standard input, which the caller points at `in.jsonl`, and answers in the same form. Pi is given
 * each picture as `@<file>`, by its name in the folder it starts in.
 * @param {string} providerId id of the agent whose CLI does the rewrite
 * @param {TranslatorRequest} [request]
 * @returns {ProgramCall | null} null for an agent that has no command here, or none that takes the
 *   pictures
 */
export function buildTranslatorCommand(providerId, { systemPrompt, payload, model, effort, schema, imageFiles } = {}) {
  const id = normalizeHarnessId(providerId);
  const sys = String(systemPrompt ?? "");
  const body = String(payload ?? "");
  const images = Array.isArray(imageFiles) ? imageFiles : [];
  if (images.length > 0) {
    if (id !== "claude" && id !== "pi") return null;
    if (images.length > REWRITE_IMAGE_COUNT || !images.every(isRewriteImage)) return null;
  }

  if (id === "claude") {
    // In print mode Claude Code shows no folder-trust prompt, so a folder's own settings could
    // start programs (hooks, tool servers, a key helper). `--setting-sources user` leaves project
    // and local settings unread; `--safe-mode` turns off hooks, tool servers, plugins and
    // instruction files while keeping the sign-in. `--bare` is not used: it drops the sign-in.
    const args = ["--print", "--no-session-persistence", "--tools", "", "--safe-mode", "--setting-sources", "user"];
    if (model && !model.isDefault) args.push("--model", model.id);
    const clamped = clampEffortForModel(model, effort) || effort || "medium";
    if (clamped) args.push("--effort", clamped);
    args.push("--system-prompt", sys);
    if (images.length > 0) args.push("--input-format", "stream-json", "--output-format", "stream-json", "--verbose");
    else args.push("--output-format", "json");
    if (schema) args.push("--json-schema", schema);
    if (images.length > 0) return { bin: "claude", args };
    args.push("--", body);
    return { bin: "claude", args };
  }

  const jsonKeys =
    typeof schema === "string" && schema.includes('"destination_place"')
      ? "title, rewritten_prompt, workstreams, destination_place"
      : "title, rewritten_prompt, workstreams";

  if (id === "codex") {
    const combined = `${sys}\n\nReturn ONLY a single JSON object with keys: ${jsonKeys}.\n\n${body}`;
    const args = ["exec", "--sandbox", "read-only", "--ephemeral", "--skip-git-repo-check"];
    if (model && !model.isDefault) args.push("--model", model.id);
    const clamped = clampEffortForModel(model, effort) || effort || "medium";
    if (clamped) args.push("-c", `model_reasoning_effort="${clamped}"`);
    args.push("--", combined);
    return { bin: "codex", args };
  }

  if (id === "pi") {
    const combined = `${sys}\n\nReturn ONLY a single JSON object with keys: ${jsonKeys}.\n\n${body}`;
    const args = ["--no-tools", "--no-mcp", "--no-extensions", "--no-skills", "--no-context-files", "--no-session"];
    if (model && !model.isDefault) args.push("--model", model.id);
    const clamped = clampEffortForModel(model, effort);
    if (clamped) args.push("--thinking", clamped === "max" ? "xhigh" : clamped);
    args.push("-p", ...images.map((name) => `@${name}`), "--", combined);
    return { bin: "pi", args };
  }

  return null;
}
