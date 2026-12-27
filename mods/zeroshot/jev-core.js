// TypeSafe System One (Jev) specification AND Unified Installed-Harness-Aware Truth Table.
// Pure ES module (zero "herdr" or UI imports): shared by the local router, Jev, and tests.
//
// Design: probabilistic signals (Jev or the local router) go in; every routing decision is deterministic code.

import {
  clampEffortForModel,
  EFFORT_ORDER,
  formatEffortBadge,
  harnessById,
  modelById,
  modelsForHarness,
  normalizeHarnessId,
  resolveAvailableHarnesses,
} from "./catalog.js";
import { filterRoutableHarnesses, resolveSlotModelForHarness } from "./discovery-core.js";
import { sanitizeForNetwork } from "./rewrite-core.js";

/**
 * An agent and a model, as the catalog hands them out.
 * @typedef {import("./catalog.js").Harness} Harness
 * @typedef {import("./catalog.js").Model} Model
 */

/**
 * One answer in a Jev reply. Which fields it carries depends on the kind of question: a
 * likelihood (`noul`), one of the offered options (`choice`), or a level (`score`).
 * @typedef {object} JevAnswer
 * @property {number} [noul]
 * @property {string} [choice]
 * @property {number} [score]
 * @property {number | null} [confidence]
 * @property {Record<string, number> | null} [probabilities]
 */

/**
 * A question as it is sent to Jev: its options are named (`choice`) or listed by level (`score`).
 * @typedef {object} JevQuestion
 * @property {string} type "noul", "choice" or "score"
 * @property {string} instructions
 * @property {Record<string, string> | string[]} [criteria]
 */

/** @typedef {Record<string, JevAnswer>} JevAnswers */

/**
 * What a router read out of a prompt. Jev's answers and the local router both end in this shape,
 * so one table decides the route for both. Likelihoods run 0 to 1, scope and depth 0 to 3.
 * @typedef {object} RouteSignals
 * @property {number} namesAgent
 * @property {string | null} requestedAgent
 * @property {number} requestedAgentProb
 * @property {string | null} requestedModel
 * @property {number} namesEffort
 * @property {string | null} requestedEffort
 * @property {number} requestedEffortProb
 * @property {string | null} [explicitMode] only the local router reads a mode out of the text
 * @property {number} isTechnical
 * @property {string} archetype
 * @property {number} archetypeProb
 * @property {number} uiFrontend
 * @property {number} backendSystems
 * @property {number} testing
 * @property {number} research
 * @property {number} multimodal
 * @property {number} debugging
 * @property {number} parallel
 * @property {number} ambiguity
 * @property {number} planExecuteLoop
 * @property {number | null} needsTranslation null when Jev was not asked
 * @property {string} [translationGateReason]
 * @property {number} scope
 * @property {number} scopePeak
 * @property {boolean} scopeBimodal
 * @property {number} depth
 * @property {number} depthPeak
 * @property {boolean} depthBimodal
 */

/**
 * What the person locked by hand in the dialog; "auto" or nothing leaves the choice to the router.
 * @typedef {{ overrideHarness?: string, overrideModel?: string, overrideEffort?: string }} RouteOverrides
 */

/**
 * Where a route's signals came from and how long reading them took.
 * @typedef {{ model: string, latencyMs: number, inputTokens: number | null, questionCount: number }} JevMeta
 */

/**
 * What the routing table is told besides the signals.
 * @typedef {object} RouteOptions
 * @property {string} [tier] "jev" or "local"
 * @property {RouteOverrides} [overrides]
 * @property {Harness[] | null} [availableHarnesses] the agents installed; the built-in list when left out
 * @property {import("./discovery-core.js").AuthMap} [authMap] sign-in state by agent id
 * @property {boolean} [authBypass]
 * @property {Model[]} [extraModels]
 * @property {Model[]} [discoveredModels]
 * @property {Record<string, string>} [slots] the model pinned for each kind of work, or "auto"
 * @property {number} [latencyMs]
 * @property {JevMeta | null} [jevMeta]
 * @property {boolean} [degradedFromJev]
 * @property {string | null} [degradedReason]
 * @property {boolean} [postTranslation]
 */

export const JEV_API_URL = "https://api.typesafe.ai/v1/systemone";
export const JEV_MODEL = "jev-1.16.0";
export const JEV_KEY_NAMES = ["TYPESAFE_API_KEY", "JEV_TYPESAFE_API_KEY"];

/**
 * Pure `.env` & shell-profile line parser for TypeSafe API keys.
 * Supports `KEY=val`, `export KEY="val"`, single/double quotes, inline `# comments`,
 * CRLF endings, and fish `set -gx KEY "val"` / `set -x KEY val`.
 * @param {unknown} content the file's text; anything else finds no key
 * @param {string[]} [keyNames]
 */
export function parseEnvForKeys(content, keyNames = JEV_KEY_NAMES) {
  if (!content || typeof content !== "string") return null;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    // Fish shell export syntax: `set -gx TYPESAFE_API_KEY "ts_..."` or `set -x TYPESAFE_API_KEY ts_...`
    const fishMatch = line.match(/^set\s+(?:-[a-zA-Z]+\s+)*([A-Z0-9_]+)\s+(.+)$/);
    if (fishMatch && keyNames.includes(fishMatch[1])) {
      let val = fishMatch[2].trim();
      if (val.startsWith('"') && val.includes('"', 1)) {
        val = val.slice(1, val.indexOf('"', 1));
      } else if (val.startsWith("'") && val.includes("'", 1)) {
        val = val.slice(1, val.indexOf("'", 1));
      } else {
        val = val.replace(/\s+#.*$/, "").trim();
      }
      if (val && !val.startsWith("$")) return { keyName: fishMatch[1], value: val };
      continue;
    }

    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const k = line
      .slice(0, eq)
      .trim()
      .replace(/^export\s+/, "");
    if (!keyNames.includes(k)) continue;
    let val = line.slice(eq + 1).trim();
    if (val.startsWith('"')) {
      const end = val.indexOf('"', 1);
      val = end > 0 ? val.slice(1, end) : val.slice(1);
    } else if (val.startsWith("'")) {
      const end = val.indexOf("'", 1);
      val = end > 0 ? val.slice(1, end) : val.slice(1);
    } else {
      val = val.replace(/\s+#.*$/, "").trim();
    }
    if (val && !val.startsWith("$")) return { keyName: k, value: val };
  }
  return null;
}

export const NOUL_YES = 0.7;
export const NOUL_NO = 0.3;
export const AFFINITY_MARGIN = 0.12;
export const TRANSLATION_GATE_THRESHOLD = 0.55;

// ---- 18 Atomic Parallel Questions for TypeSafe System One (jev-1.16.0) ----

export const JEV_QUESTIONS = {
  // 1-2. Explicit agent request detection (paired Noul + Choice).
  names_agent: {
    type: "noul",
    instructions:
      "Does `entry.prompt` explicitly instruct which coding agent CLI (Claude, Gemini/Antigravity, Codex, Pi, or OpenCode) should execute this task?",
    criteria: {
      true: "The user explicitly asks to run the task with a specific agent or model family (for example: 'use codex', 'have gemini neon build this', 'run this in claude opus', 'ask pi to check this').",
      false:
        "No agent is requested to execute the task, OR an agent name appears only as the subject being configured, fixed, or discussed (for example: 'fix claude hooks', 'debug codex login', 'wire gemini into the router').",
    },
  },

  requested_agent: {
    type: "choice",
    instructions: "Which coding agent does `entry.prompt` explicitly ask to execute this task?",
    criteria: {
      claude: "Asks to run with Claude, Claude Code, Opus, Sonnet, or Haiku.",
      antigravity: "Asks to run with Gemini, Antigravity, agy, Neon, Carbon, Helium, Hydrogen, or Orchestrator.",
      codex: "Asks to run with Codex or OpenAI GPT coding models.",
      pi: "Asks to run with Pi.",
      opencode: "Asks to run with OpenCode.",
    },
  },

  // 3-4. Explicit reasoning effort detection (paired Noul + Choice).
  names_effort: {
    type: "noul",
    instructions:
      "Does `entry.prompt` explicitly specify a reasoning effort level (low, medium, high, extra high/xhigh, or max) for executing this task?",
    criteria: {
      true: "The user names an explicit effort tier (for example: 'low effort', 'on high', 'xhigh effort', 'use max effort').",
      false: "No explicit effort tier is named (general thoroughness words without naming a tier are false).",
    },
  },

  requested_effort: {
    type: "choice",
    instructions: "Which reasoning effort level does `entry.prompt` explicitly request?",
    criteria: {
      low: "Explicitly requests low effort.",
      medium: "Explicitly requests medium effort.",
      high: "Explicitly requests high effort (not extra high).",
      xhigh: "Explicitly requests extra high or xhigh effort.",
      max: "Explicitly requests max or maximum effort.",
    },
  },

  // 5-6. Technical nature + archetype (paired Noul + Choice).
  is_technical_task: {
    type: "noul",
    instructions:
      "Does `entry.prompt` (clarified by `entry.rewritten_brief` if present) describe a software engineering, coding, debugging, design, or technical systems task?",
    criteria: {
      true: "The user asks to build, fix, refactor, test, configure, design, or technically investigate software, UI, APIs, scripts, or developer workflows.",
      false:
        "The input is purely non-technical writing, editorial prose, casual conversation, or unrelated to software engineering.",
    },
  },

  task_archetype: {
    type: "choice",
    instructions:
      "Which work archetype best matches the core goal of `entry.prompt` (using `entry.rewritten_brief`, if present, only to clarify intent without inflating scope)?",
    criteria: {
      quick_fix_or_lookup:
        "A tiny localized tweak, typo fix, one-line change, quick explanation, or straightforward lookup.",
      targeted_code_change:
        "A concrete bug fix, small feature, script, or focused refactor within a single area or module.",
      ui_ux_or_frontend_build:
        "Designing, styling, laying out, or building visual user interfaces, frontend components, or interactive UX.",
      deep_debugging_or_systems:
        "Diagnosing a subtle bug, race condition, performance bottleneck, security issue, or intricate backend/systems problem.",
      architecture_or_fullstack_build:
        "Designing and building a multi-component system, full-stack feature, or major cross-cutting migration.",
    },
  },

  // 7-12. Independent domain Nouls (multiple can be true simultaneously).
  involves_ui_frontend: {
    type: "noul",
    instructions:
      "Does `entry.prompt` (clarified by `entry.rewritten_brief` if present) involve designing, styling, or building visual user interfaces, frontend views, or interactive UI/UX?",
    criteria: {
      true: "Involves UI layouts, visual components, styling, animations, desktop/web frontend code, or interactive polish.",
      false: "Limited to backend services, CLI utilities, databases, scripts, or non-visual logic.",
    },
  },

  involves_backend_systems: {
    type: "noul",
    instructions:
      "Does `entry.prompt` (clarified by `entry.rewritten_brief` if present) involve backend services, APIs, databases, networking, concurrency, compilers, or systems infrastructure?",
    criteria: {
      true: "Builds, modifies, or debugs server logic, API endpoints, database schemas, queues, protocols, concurrency, or infrastructure.",
      false:
        "Limited to visual styling, static copy, or standalone frontend presentation with no backend or systems work.",
    },
  },

  involves_testing_verification: {
    type: "noul",
    instructions:
      "Does `entry.prompt` (clarified by `entry.rewritten_brief` if present) ask to write automated tests, run verification suites, benchmark, or audit behavior across multiple scenarios?",
    criteria: {
      true: "Requests unit/integration/E2E tests, test harnesses, benchmarks, or systematic verification checks.",
      false: "Does not ask for test authoring, verification suites, or multi-case auditing.",
    },
  },

  involves_research_exploration: {
    type: "noul",
    instructions:
      "Does `entry.prompt` (clarified by `entry.rewritten_brief` if present) require open-ended codebase exploration, reading external documentation, or comparing technical approaches before implementing?",
    criteria: {
      true: "Asks to investigate unfamiliar systems, research APIs/docs, evaluate trade-offs, or audit a broad codebase before deciding.",
      false: "The target change is already concrete and self-contained without needing broad upfront research.",
    },
  },

  involves_multimodal_media: {
    type: "noul",
    instructions:
      "Does `entry.prompt` (clarified by `entry.rewritten_brief` if present) involve images, screenshots, audio, voice, speech, video, or visual media processing?",
    criteria: {
      true: "Directly handles visual assets, screenshots, UI design images, audio/voice pipelines, video, or multimodal content (or `entry.has_images` is true).",
      false: "Purely text and source code with no visual, audio, or media processing.",
    },
  },

  involves_debugging_failure: {
    type: "noul",
    instructions:
      "Is `entry.prompt` (clarified by `entry.rewritten_brief` if present) primarily about diagnosing and fixing an existing bug, crash, error, or broken behavior?",
    criteria: {
      true: "Something is currently failing, crashing, flaking, or behaving wrongly and must be root-caused and fixed.",
      false:
        "Requests new functionality, a greenfield build, documentation, or planned refactoring rather than fixing a failure.",
    },
  },

  // 13-16. Orchestration, planning & prompt-translation pre-gate Nouls.
  has_parallel_workstreams: {
    type: "noul",
    instructions:
      "Does the true work in `entry.prompt` contain two or more distinct subsystems or deliverables that separate workers can build or investigate in parallel? Anchor strictly to `entry.prompt` — do not escalate merely because `entry.rewritten_brief` uses structured bullets.",
    criteria: {
      true: "Splits cleanly into independent tracks (for example frontend plus backend, migrations plus API plus E2E tests, or multiple separate modules) that benefit from parallel sub-agents.",
      false:
        "A single cohesive sequential thread where splitting across parallel workers would cause overlap or unnecessary coordination.",
    },
  },

  has_high_ambiguity: {
    type: "noul",
    instructions:
      "Are key architectural decisions, interfaces, or design trade-offs left open in `entry.prompt` so careful upfront planning is required?",
    criteria: {
      true: "States a broad goal or rough idea whose architecture, contracts, or edge-case behavior must be designed before editing.",
      false: "Specifies a concrete, well-bounded change with minimal architectural ambiguity.",
    },
  },

  benefits_from_plan_execute_loop: {
    type: "noul",
    instructions:
      "Is `entry.prompt` a cohesive multi-step task where an upfront planner guiding a step-by-step executor works better than either a one-shot edit or a parallel multi-agent team?",
    criteria: {
      true: "Has sequential dependencies across several files or steps (staged migration, structured refactor, single-track feature) favoring iterative plan-execute-verify handoffs.",
      false:
        "Either a simple quick edit needing no planning loop, or a wide multi-subsystem initiative better delegated across parallel sub-agents.",
    },
  },

  needs_prompt_translation: {
    type: "noul",
    instructions:
      "Would a frontier translator model meaningfully improve execution quality by restructuring `entry.prompt` into a clear engineering brief before routing and launching?",
    criteria: {
      true: "The input is a rough brain dump, dictated speech, vague goal, tangled multi-part request, or ambiguous ask where distilling objective, constraints, and verification prevents wasted agent turns.",
      false:
        "The input is already crisp, concrete, and ready to execute as-is — such as a tiny localized tweak, simple lookup, well-structured spec with explicit steps/paths, or a pasted stack trace/error log.",
    },
  },

  // 17-18. Calibrated Score spectra (standalone descriptions at levels 0..3).
  scope_size: {
    type: "score",
    instructions:
      "How large is the true codebase surface area and deliverable scope requested in `entry.prompt`? Use `entry.rewritten_brief` (if present) only to understand unclear phrasing — never inflate scope just because the brief is longer or more formal.",
    criteria: [
      "Tiny localized edit: a typo, single-line tweak, quick question, or trivial formatting change.",
      "Focused single-area task: a concrete bug fix, small script, or modest feature within one module or a few closely related files.",
      "Substantial multi-file effort: spans several components, layers, or interfaces within a project and requires coordinated edits.",
      "Major end-to-end system or cross-cutting initiative: spans multiple subsystems, external integrations, schemas, UI, and comprehensive tests.",
    ],
  },

  reasoning_depth: {
    type: "score",
    instructions:
      "How much deep analytical reasoning, tricky invariant analysis, or subtle technical problem-solving does the true task in `entry.prompt` demand?",
    criteria: [
      "Mechanical and straightforward: obvious steps with minimal risk of subtle edge cases.",
      "Moderate engineering judgment: standard implementation trade-offs and routine edge cases.",
      "Deep technical reasoning: subtle bugs, non-obvious architecture, tricky integration boundaries, or careful state design.",
      "Extreme reasoning depth: hard distributed systems, concurrency/CRDTs, cryptography/security, compilers, or high-stakes novel algorithms.",
    ],
  },
};

export const JEV_SIGNAL_KEYS = Object.keys(JEV_QUESTIONS);

/**
 * @param {unknown} rawPrompt
 * @param {{ rewrittenBrief?: string, hasImages?: boolean, attachmentCount?: number }} [options]
 */
export function buildJevRequestPayload(
  rawPrompt,
  { rewrittenBrief = "", hasImages = false, attachmentCount = 0 } = {},
) {
  /** @type {{ prompt: string, rewritten_brief?: string, has_images?: boolean, attachment_count?: number }} */
  const entry = {
    prompt: sanitizeForNetwork(String(rawPrompt ?? "").trim()),
  };
  const cleanBrief = sanitizeForNetwork(String(rewrittenBrief ?? "").trim());
  if (cleanBrief) entry.rewritten_brief = cleanBrief;
  if (hasImages) entry.has_images = true;
  if (attachmentCount > 0) entry.attachment_count = attachmentCount;
  return {
    model: JEV_MODEL,
    state: { entry },
    questions: JEV_QUESTIONS,
  };
}

// ---- Reply check ----
//
// A reply is believed only after it is checked against the questions that were asked. Without
// this an empty reply read as eighteen zeros (smallest model, labelled cloud-routed) and a reply
// of impossible numbers bought a team lead at top effort (finding RT-22).

/** @param {unknown} value */
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
// NaN fails both comparisons, so it is out of range like any other number that is not in 0..1.
/** @param {unknown} n */
const inUnitRange = (n) => typeof n === "number" && n >= 0 && n <= 1;

/**
 * @param {JevAnswer} answer
 * @param {JevQuestion} question
 */
function isValidAnswer(answer, question) {
  if (!isPlainObject(answer)) return false;
  if (question.type === "noul") return inUnitRange(answer.noul);

  const options =
    question.type === "choice"
      ? Object.keys(question.criteria)
      : /** @type {string[]} */ (question.criteria).map((_, level) => String(level));
  if (answer.confidence !== undefined && answer.confidence !== null && !inUnitRange(answer.confidence)) return false;
  if (answer.probabilities !== undefined && answer.probabilities !== null) {
    if (!isPlainObject(answer.probabilities)) return false;
    for (const [option, p] of Object.entries(answer.probabilities)) {
      if (!options.includes(option) || !inUnitRange(p)) return false;
    }
  }
  if (question.type === "choice") return typeof answer.choice === "string" && options.includes(answer.choice);
  if (question.type === "score")
    return typeof answer.score === "number" && answer.score >= 0 && answer.score <= options.length - 1;
  return false;
}

/**
 * Two thirds of what was asked, which for the 13 QA questions is the 9 that step already requires.
 * @param {number} askedCount
 */
export function minimumJevAnswers(askedCount) {
  return Math.ceil((askedCount * 2) / 3);
}

/**
 * Returns the answers to the questions that were asked, and nothing else from the reply. Throws
 * when the reply is not a plain object, when any answer to an asked question has the wrong type,
 * is out of range or names an option that was not offered, or when too few questions were
 * answered. Callers treat a throw like an unreachable service: local route, warning shown.
 * @param {JevAnswers} answers
 * @param {Record<string, JevQuestion>} questions
 * @returns {JevAnswers}
 */
export function checkJevAnswers(answers, questions) {
  if (!isPlainObject(answers)) throw new Error("TypeSafe API returned a reply without answers.");
  const asked = Object.keys(isPlainObject(questions) ? questions : {});
  const kept = [];
  for (const key of asked) {
    if (!Object.hasOwn(answers, key)) continue;
    if (!isValidAnswer(answers[key], questions[key])) {
      throw new Error(`TypeSafe API returned an answer that is out of range or malformed (${key}).`);
    }
    kept.push([key, answers[key]]);
  }
  if (kept.length < minimumJevAnswers(asked.length)) {
    throw new Error(`TypeSafe API answered ${kept.length} of ${asked.length} questions.`);
  }
  return Object.fromEntries(kept);
}

// ---- Signal Extraction Helpers ----

/**
 * @param {JevAnswers} answers
 * @param {string} key
 */
function noulVal(answers, key, fallback = 0) {
  const raw = answers?.[key]?.noul;
  return raw !== undefined && raw !== null && Number.isFinite(Number(raw)) ? Number(raw) : fallback;
}

/**
 * @param {JevAnswers} answers
 * @param {string} key
 */
function scoreVal(answers, key) {
  return Number(answers?.[key]?.score ?? 0);
}

/**
 * @param {JevAnswers} answers
 * @param {string} key
 */
function scoreTopLevel(answers, key) {
  const probs = answers?.[key]?.probabilities;
  if (!probs || typeof probs !== "object") return Math.round(scoreVal(answers, key));
  let bestLevel = 0;
  let bestP = -1;
  for (const [k, v] of Object.entries(probs)) {
    const p = Number(v);
    if (p > bestP) {
      bestP = p;
      bestLevel = Number(k);
    }
  }
  return bestLevel;
}

/**
 * @param {JevAnswers} answers
 * @param {string} key
 */
function scoreBimodal(answers, key) {
  const probs = answers?.[key]?.probabilities;
  if (!probs || typeof probs !== "object") return false;
  const p0 = Number(probs["0"] ?? 0);
  const p1 = Number(probs["1"] ?? 0);
  const p2 = Number(probs["2"] ?? 0);
  const p3 = Number(probs["3"] ?? 0);
  return p0 + p1 >= 0.3 && p2 + p3 >= 0.3 && Math.max(p0, p3) >= 0.25;
}

/** @param {number} p */
function band(p) {
  if (p > NOUL_YES) return "yes";
  if (p < NOUL_NO) return "no";
  return "uncertain";
}

/**
 * @param {string} effort
 * @param {Model} model
 */
function bumpEffortUp(effort, model) {
  if (!model || !Array.isArray(model.efforts) || !model.efforts.length) return null;
  const idx = model.efforts.indexOf(effort);
  if (idx < 0 || idx >= model.efforts.length - 1) return effort;
  return model.efforts[idx + 1];
}

/**
 * @param {JevAnswers} ans
 * @returns {RouteSignals}
 */
export function extractSignalsFromJevAnswers(ans) {
  const reqAgentChoice = ans?.requested_agent?.choice ?? null;
  const reqAgentProb = Number(ans?.requested_agent?.probabilities?.[reqAgentChoice] ?? 0);
  const reqEffortChoice = ans?.requested_effort?.choice ?? null;
  const reqEffortProb = Number(ans?.requested_effort?.probabilities?.[reqEffortChoice] ?? 0);
  const hasTranslationKey = ans && Object.hasOwn(ans, "needs_prompt_translation");

  return {
    namesAgent: noulVal(ans, "names_agent"),
    requestedAgent: reqAgentChoice ? normalizeHarnessId(reqAgentChoice) : null,
    requestedAgentProb: reqAgentProb,
    requestedModel: null,
    namesEffort: noulVal(ans, "names_effort"),
    requestedEffort: EFFORT_ORDER.includes(reqEffortChoice) ? reqEffortChoice : null,
    requestedEffortProb: reqEffortProb,
    isTechnical: noulVal(ans, "is_technical_task"),
    archetype: ans?.task_archetype?.choice ?? "targeted_code_change",
    archetypeProb: Number(ans?.task_archetype?.probabilities?.[ans?.task_archetype?.choice] ?? 0),
    uiFrontend: noulVal(ans, "involves_ui_frontend"),
    backendSystems: noulVal(ans, "involves_backend_systems"),
    testing: noulVal(ans, "involves_testing_verification"),
    research: noulVal(ans, "involves_research_exploration"),
    multimodal: noulVal(ans, "involves_multimodal_media"),
    debugging: noulVal(ans, "involves_debugging_failure"),
    parallel: noulVal(ans, "has_parallel_workstreams"),
    ambiguity: noulVal(ans, "has_high_ambiguity"),
    planExecuteLoop: noulVal(ans, "benefits_from_plan_execute_loop"),
    needsTranslation: hasTranslationKey ? noulVal(ans, "needs_prompt_translation") : null,
    scope: scoreVal(ans, "scope_size"),
    scopePeak: scoreTopLevel(ans, "scope_size"),
    scopeBimodal: scoreBimodal(ans, "scope_size"),
    depth: scoreVal(ans, "reasoning_depth"),
    depthPeak: scoreTopLevel(ans, "reasoning_depth"),
    depthBimodal: scoreBimodal(ans, "reasoning_depth"),
  };
}

/**
 * @param {string} harnessId
 * @param {string} effectiveMode
 * @param {RouteSignals} signals
 * @param {Pick<RouteOptions, "extraModels" | "discoveredModels" | "slots">} [options]
 */
function pickModelForHarness(
  harnessId,
  effectiveMode,
  signals,
  { extraModels = [], discoveredModels = [], slots = {} } = {},
) {
  if (harnessId === "antigravity" && effectiveMode === "orchestrator") {
    const agyList = modelsForHarness("antigravity", null, extraModels, discoveredModels);
    const orchModels = agyList.filter((m) => m.tier === "orchestrator");
    if (orchModels.length > 0) {
      const preferNeon = signals.depth >= 1.8 || signals.scope >= 2.0;
      const neonOrch = orchModels.find((m) => m.id.includes("neon"));
      const carbonOrch = orchModels.find((m) => !m.id.includes("neon"));
      return preferNeon ? neonOrch || orchModels[0] : carbonOrch || orchModels[0];
    }
  }

  let slotKey = "balanced";
  if (
    effectiveMode === "team_lead" ||
    signals.depth >= 1.85 ||
    signals.scope >= 2.0 ||
    (harnessId === "claude" && (signals.depth >= 1.75 || signals.scope >= 1.95)) ||
    (harnessId === "antigravity" && signals.scope >= 1.85 && signals.ambiguity > 0.8)
  ) {
    slotKey = "deep";
  } else if (signals.scope < 0.7 && signals.depth < 0.75 && signals.ambiguity < NOUL_NO) {
    slotKey = "fast";
  } else if (harnessId === "antigravity" && signals.scope >= 1.45 && signals.depth >= 1.35) {
    // Prefer frontier (e.g. Carbon) over helium when available and not overridden by balanced pin.
    const agyNative = modelsForHarness("antigravity", null, extraModels, discoveredModels).filter(
      (m) => m.tier !== "orchestrator" && !m.thirdParty,
    );
    const hasBalancedPin = slots?.balanced && slots.balanced !== "auto";
    if (!hasBalancedPin) {
      const frontier = agyNative.find((m) => m.tier === "frontier");
      if (frontier) return frontier;
    }
  }

  return resolveSlotModelForHarness(slotKey, harnessId, {
    slots,
    extraModels,
    discoveredModels,
  });
}

/**
 * Unified deterministic routing truth table shared by the local router and Jev.
 * - Always constrains Auto-routing to installed AND non-signed-out harnesses (`filterRoutableHarnesses`).
 * - Honors live discovered models (`agy models`, `pi --list-models`) and user capability slot pins.
 * - Never overrides explicit manual harness/model/effort locks.
 * @param {RouteSignals} signals
 * @param {RouteOptions} [options]
 */
export function decideRouteFromSignals(
  signals,
  {
    tier = "jev",
    overrides = {},
    availableHarnesses = null,
    authMap = {},
    authBypass = false,
    extraModels = [],
    discoveredModels = [],
    slots = {},
    latencyMs = 0,
    jevMeta = null,
    degradedFromJev = false,
    degradedReason = null,
    postTranslation = false,
  } = {},
) {
  const installed =
    Array.isArray(availableHarnesses) && availableHarnesses.length > 0
      ? availableHarnesses
      : resolveAvailableHarnesses(null);

  const authPool = filterRoutableHarnesses(installed, authMap, { authBypass });
  const routable = authPool.routable;
  const routableIds = routable.map((h) => h.id);
  const installedIds = installed.map((h) => h.id);
  /** @param {string} id */
  const hasRoutable = (id) => routableIds.includes(id);

  // Uncertain middle-band / bimodal flags (meaningful especially for Jev's calibrated probabilities).
  const uncertainSignals = [];
  if (band(signals.parallel) === "uncertain") uncertainSignals.push("parallel_workstreams");
  if (band(signals.ambiguity) === "uncertain") uncertainSignals.push("ambiguity");
  if (band(signals.planExecuteLoop) === "uncertain") uncertainSignals.push("plan_execute_loop");
  if (signals.scopeBimodal) uncertainSignals.push("scope_bimodal");
  if (signals.depthBimodal) uncertainSignals.push("depth_bimodal");

  // 1. Active specialist workstreams from independent domain signals.
  const specialistRoles = [];
  if (signals.research > NOUL_YES) specialistRoles.push("Research & Architecture Analyst");
  if (signals.backendSystems > NOUL_YES) specialistRoles.push("Backend & Systems Engineer");
  if (signals.uiFrontend > NOUL_YES) specialistRoles.push("UI / Frontend Engineer");
  if (signals.multimodal > NOUL_YES) specialistRoles.push("Multimodal & Media Engineer");
  if (signals.testing > NOUL_YES) specialistRoles.push("Testing & QA Verification Engineer");
  if (signals.debugging > NOUL_YES && !specialistRoles.length) {
    specialistRoles.push("Diagnostics & Fix Specialist");
  }

  const activeDomainCount =
    (signals.uiFrontend > NOUL_YES ? 1 : signals.uiFrontend >= NOUL_NO ? 0.5 : 0) +
    (signals.backendSystems > NOUL_YES ? 1 : signals.backendSystems >= NOUL_NO ? 0.5 : 0) +
    (signals.testing > NOUL_YES ? 1 : signals.testing >= NOUL_NO ? 0.5 : 0) +
    (signals.research > NOUL_YES ? 1 : signals.research >= NOUL_NO ? 0.5 : 0) +
    (signals.multimodal > NOUL_YES ? 1 : signals.multimodal >= NOUL_NO ? 0.5 : 0);

  // 2. Execution Mode Truth Table: "single" | "orchestrator" | "team_lead"
  const manualModel =
    overrides.overrideModel && overrides.overrideModel !== "auto"
      ? modelById(overrides.overrideModel, extraModels, discoveredModels)
      : null;
  const manualHarness = manualModel
    ? manualModel.harness
    : overrides.overrideHarness && overrides.overrideHarness !== "auto"
      ? normalizeHarnessId(overrides.overrideHarness)
      : null;

  let executionMode = "single";
  let modeReason = "";

  if (signals.explicitMode === "team_lead") {
    executionMode = "team_lead";
    modeReason = "you asked for a team";
  } else if (signals.explicitMode === "orchestrator") {
    executionMode = "orchestrator";
    modeReason = "you asked for plan-then-build";
  } else if (signals.isTechnical < NOUL_NO && signals.scope < 1.3) {
    executionMode = "single";
    modeReason = `not a coding task, or a light one (technical ${signals.isTechnical.toFixed(2)})`;
  } else if (
    (signals.parallel > NOUL_YES && activeDomainCount >= 2.0 && signals.scope >= 1.7) ||
    (signals.parallel >= 0.85 && signals.scope >= 1.8) ||
    signals.scope >= 2.5 ||
    (signals.archetype === "architecture_or_fullstack_build" &&
      signals.parallel >= NOUL_NO &&
      activeDomainCount >= 2.0 &&
      signals.scope >= 1.8)
  ) {
    executionMode = "team_lead";
    modeReason = `several parts that can run side by side (parallel ${signals.parallel.toFixed(2)}, areas ${activeDomainCount.toFixed(1)}, scope ${signals.scope.toFixed(2)}/3)`;
  } else if (
    signals.planExecuteLoop > NOUL_YES &&
    signals.debugging < NOUL_YES &&
    signals.scope >= 1.35 &&
    (signals.ambiguity >= 0.45 || signals.scope >= 1.75 || signals.depth >= 1.35)
  ) {
    executionMode = "orchestrator";
    modeReason = `one build in several steps, planned first (plan-then-build ${signals.planExecuteLoop.toFixed(2)}, scope ${signals.scope.toFixed(2)}/3)`;
  } else {
    executionMode = "single";
    modeReason = `one focused task (scope ${signals.scope.toFixed(2)}/3, parallel ${signals.parallel.toFixed(2)})`;
  }

  if (manualModel && manualModel.tier === "orchestrator" && executionMode === "single") {
    executionMode = "orchestrator";
    modeReason = `you picked ${manualModel.label} (it plans, then builds)`;
  }

  // 3. Sub-Agent Team Sizing (for Team Lead).
  let subAgentCount = 0;
  /** @type {string[]} */
  let teamRoles = [];
  if (executionMode === "team_lead") {
    const rawCount =
      Math.round(activeDomainCount) +
      (signals.scope >= 2.65 ? 1 : 0) +
      (signals.depth >= 2.4 && signals.ambiguity > NOUL_YES ? 1 : 0);
    subAgentCount = Math.max(2, Math.min(5, rawCount || 2));
    teamRoles = [...specialistRoles];
    const fallbackRoles = [
      "Core Implementation Engineer",
      "Integration & Contract Specialist",
      "Testing & Verification Engineer",
      "Architecture & Review Specialist",
      "Documentation & Polish Specialist",
    ];
    for (const role of fallbackRoles) {
      if (teamRoles.length >= subAgentCount) break;
      if (!teamRoles.includes(role)) teamRoles.push(role);
    }
    teamRoles = teamRoles.slice(0, subAgentCount);
  }

  // 4. Auth-Aware, Installed-Harness-Aware Selection Truth Table.
  /** @type {Record<string, number>} how well the work fits each agent, by agent id */
  const affinities = {
    antigravity:
      signals.uiFrontend * 1.35 +
      signals.multimodal * 1.45 +
      signals.research * 0.75 +
      signals.planExecuteLoop * 0.65 +
      (signals.archetype === "ui_ux_or_frontend_build" ? 0.9 * signals.archetypeProb : 0) +
      (executionMode === "orchestrator" ? 1.4 : 0),
    claude:
      signals.backendSystems * 1.15 +
      signals.debugging * 1.35 +
      signals.testing * 0.45 +
      (signals.isTechnical < NOUL_NO ? 0.9 : 0) +
      (signals.archetype === "deep_debugging_or_systems" ? 0.95 * signals.archetypeProb : 0) +
      (signals.archetype === "targeted_code_change" ? 0.45 * signals.archetypeProb : 0),
    codex:
      signals.backendSystems * 1.05 +
      signals.testing * 1.15 +
      (signals.archetype === "targeted_code_change" ? 0.55 * signals.archetypeProb : 0) +
      (signals.ambiguity < NOUL_NO && signals.scope >= 1.2 ? 0.45 : 0),
    pi: signals.research * 0.6 + signals.backendSystems * 0.55 + signals.testing * 0.4,
    opencode: signals.backendSystems * 0.5 + signals.uiFrontend * 0.5,
  };

  // Explicit prompt-level agent mention (e.g. "use codex on high") when installed & routable.
  const promptExplicitAgent =
    signals.namesAgent >= 0.7 &&
    signals.requestedAgent &&
    signals.requestedAgentProb >= 0.5 &&
    hasRoutable(signals.requestedAgent)
      ? signals.requestedAgent
      : null;

  let chosenHarness;
  let harnessReason;

  if (manualHarness) {
    chosenHarness = manualHarness;
    harnessReason = `you picked ${harnessById(manualHarness, installed).label}`;
  } else if (promptExplicitAgent) {
    chosenHarness = promptExplicitAgent;
    harnessReason = `you named ${harnessById(promptExplicitAgent, installed).label} in your text`;
  } else if (routableIds.length === 1) {
    chosenHarness = routableIds[0];
    const skippedNote =
      authPool.signedOut.length > 0
        ? ` (skipped ${authPool.signedOut.map((s) => s.short).join(", ")}: signed out)`
        : "";
    harnessReason = `the only agent ready (${harnessById(chosenHarness, installed).label})${skippedNote}`;
  } else if (executionMode === "orchestrator" && hasRoutable("antigravity")) {
    const agyHasOrch = modelsForHarness("antigravity", null, extraModels, discoveredModels).some(
      (m) => m.tier === "orchestrator",
    );
    if (agyHasOrch) {
      chosenHarness = "antigravity";
      harnessReason = "Antigravity's Orchestrator plans, then builds";
    } else {
      let bestId = routableIds[0];
      let bestScore = -Infinity;
      for (const id of routableIds) {
        let score = Number(affinities[id] ?? 0.25);
        if (id === "claude") score += AFFINITY_MARGIN;
        if (score > bestScore) {
          bestScore = score;
          bestId = id;
        }
      }
      chosenHarness = bestId;
      harnessReason = `closest match among the agents ready (${harnessById(bestId, installed).short} ${bestScore.toFixed(2)})`;
    }
  } else {
    // Score ONLY installed + non-signed-out harnesses; Claude keeps a tie-break margin over Gemini.
    let bestId = routableIds[0] || installedIds[0];
    let bestScore = -Infinity;
    for (const id of routableIds) {
      let score = Number(affinities[id] ?? 0.25);
      if (id === "claude") score += AFFINITY_MARGIN;
      if (score > bestScore) {
        bestScore = score;
        bestId = id;
      }
    }
    chosenHarness = bestId;
    const skippedNote =
      authPool.signedOut.length > 0 ? `, skipped signed-out ${authPool.signedOut.map((s) => s.short).join("/")}` : "";
    harnessReason = `closest match among the agents ready (${harnessById(bestId, installed).short} ${bestScore.toFixed(2)}${skippedNote})`;
  }

  // If Orchestrator mode landed on a harness without a native Orchestrator model, keep sequential
  // planner->executor framing (or elevate to team_lead on very large scope).
  const effectiveLaunchMode =
    executionMode === "orchestrator" && chosenHarness !== "antigravity"
      ? signals.scope >= 2.25
        ? "team_lead"
        : "orchestrator"
      : executionMode;

  if (effectiveLaunchMode === "team_lead" && subAgentCount === 0) {
    subAgentCount = 2;
    teamRoles = ["Architecture & Implementation Lead Worker", "Verification & Integration Worker"];
  }

  // 5. Model & Effort Selection (strictly respecting model capabilities, live models, and slot pins).
  let chosenModel = manualModel;
  if (!chosenModel && signals.requestedModel) {
    const mentioned = modelById(signals.requestedModel, extraModels, discoveredModels);
    if (mentioned && mentioned.harness === chosenHarness) {
      chosenModel = mentioned;
    }
  }
  if (!chosenModel) {
    chosenModel = pickModelForHarness(chosenHarness, effectiveLaunchMode, signals, {
      extraModels,
      discoveredModels,
      slots,
    });
  }

  const manualEffort =
    overrides.overrideEffort && overrides.overrideEffort !== "auto" ? overrides.overrideEffort : null;
  const promptExplicitEffort =
    !manualEffort && signals.namesEffort >= 0.7 && signals.requestedEffort && signals.requestedEffortProb >= 0.5
      ? signals.requestedEffort
      : null;

  let chosenEffort = null;
  if (!chosenModel.efforts || chosenModel.efforts.length === 0) {
    chosenEffort = null;
  } else if (manualEffort) {
    chosenEffort = clampEffortForModel(chosenModel, manualEffort);
  } else if (promptExplicitEffort) {
    chosenEffort = clampEffortForModel(chosenModel, promptExplicitEffort);
  } else {
    const composite =
      signals.depth * 0.55 +
      signals.scope * 0.3 +
      signals.ambiguity * 0.45 +
      (effectiveLaunchMode === "team_lead" ? 0.45 : 0);

    let targetEffort;
    if (composite >= 2.85 || (signals.depth >= 2.75 && signals.scope >= 2.4)) {
      targetEffort = "max";
    } else if (
      composite >= 2.2 ||
      signals.depth >= 2.25 ||
      (effectiveLaunchMode === "team_lead" && signals.scope >= 2.2)
    ) {
      targetEffort = "xhigh";
    } else if (composite >= 1.35 || signals.depth >= 1.4 || signals.ambiguity > NOUL_YES) {
      targetEffort = "high";
    } else if (composite >= 0.7 || signals.scope >= 0.85) {
      targetEffort = "medium";
    } else {
      targetEffort = "low";
    }

    chosenEffort = clampEffortForModel(chosenModel, targetEffort);

    if (
      (signals.scopeBimodal || signals.depthBimodal || uncertainSignals.includes("ambiguity")) &&
      (chosenEffort === "low" || chosenEffort === "medium")
    ) {
      chosenEffort = bumpEffortUp(chosenEffort, chosenModel);
    }
  }

  const modeLabel =
    effectiveLaunchMode === "team_lead"
      ? `Team Lead (${subAgentCount})`
      : effectiveLaunchMode === "orchestrator"
        ? "Orchestrator"
        : "Single";

  const effortLabel = chosenEffort ? formatEffortBadge(chosenEffort) : "Auto";
  const engineTag =
    tier === "jev"
      ? `⚡ Jev${latencyMs ? ` ${Math.round(latencyMs)}ms` : ""}`
      : degradedFromJev
        ? "Local (Jev offline)"
        : "Local";

  const summaryLine = `${engineTag} · ${modeLabel} · ${chosenModel.short} · ${effortLabel}`;
  const rationale = `${modeReason}; ${harnessReason} -> ${chosenModel.label} (${effortLabel})`;

  return {
    tier,
    postTranslation: Boolean(postTranslation),
    degradedFromJev: Boolean(degradedFromJev),
    degradedReason: degradedReason || null,
    mode: effectiveLaunchMode,
    subAgentCount,
    teamRoles,
    harness: chosenModel.harness,
    model: chosenModel,
    effort: chosenEffort,
    summaryLine,
    rationale,
    signals,
    affinities,
    uncertainSignals,
    skippedSignedOut: authPool.signedOut.map((h) => h.id),
    jevMeta: jevMeta ?? {
      model: tier === "jev" ? JEV_MODEL : "local-heuristic",
      latencyMs: Math.round(latencyMs || 0),
      inputTokens: null,
      questionCount: tier === "jev" ? JEV_SIGNAL_KEYS.length : 0,
    },
  };
}

/**
 * @param {{ answers?: JevAnswers, latencyMs?: number, model?: string, usage?: { input_tokens?: number } } | null} jevResult
 * @param {RouteOptions & RouteOverrides} [options]
 */
export function decideRouteFromJev(jevResult, options = {}) {
  // Support both `(jevResult, { overrides, availableHarnesses, extraModels, discoveredModels, slots, authMap })`
  // and shorthand `(jevResult, { overrideHarness, overrideModel, overrideEffort })`.
  const isFlatOverrides =
    options &&
    ("overrideHarness" in options || "overrideModel" in options || "overrideEffort" in options) &&
    !("overrides" in options);
  const overrides = isFlatOverrides ? options : (options.overrides ?? {});
  const signals = extractSignalsFromJevAnswers(jevResult?.answers ?? {});
  return decideRouteFromSignals(signals, {
    tier: "jev",
    overrides,
    availableHarnesses: options.availableHarnesses,
    authMap: options.authMap,
    authBypass: options.authBypass,
    extraModels: options.extraModels,
    discoveredModels: options.discoveredModels,
    slots: options.slots,
    postTranslation: Boolean(options.postTranslation),
    latencyMs: jevResult?.latencyMs ?? 0,
    jevMeta: {
      model: jevResult?.model ?? JEV_MODEL,
      latencyMs: jevResult?.latencyMs ?? 0,
      inputTokens: jevResult?.usage?.input_tokens ?? null,
      questionCount: Object.keys(jevResult?.answers ?? {}).length,
    },
  });
}

/** @param {ReturnType<typeof decideRouteFromSignals> | null} plan */
export function formatRouteDiagnostics(plan) {
  if (!plan) return "";
  /** @type {Partial<RouteSignals>} */
  const s = plan.signals ?? {};
  const parts = [
    `router=${plan.tier}`,
    `mode=${plan.mode}`,
    `scope=${Number(s.scope ?? 0).toFixed(1)}/3`,
    `depth=${Number(s.depth ?? 0).toFixed(1)}/3`,
  ];
  if (s.parallel > NOUL_NO) parts.push(`parallel=${Math.round(s.parallel * 100)}%`);
  if (s.ambiguity > NOUL_NO) parts.push(`ambiguity=${Math.round(s.ambiguity * 100)}%`);
  if (typeof s.needsTranslation === "number") {
    parts.push(`translate=${Math.round(s.needsTranslation * 100)}%`);
  }
  if (plan.skippedSignedOut?.length) parts.push(`skipped=${plan.skippedSignedOut.join(",")}`);
  if (plan.uncertainSignals?.length) parts.push(`uncertain=${plan.uncertainSignals.join(",")}`);
  if (plan.jevMeta?.latencyMs) parts.push(`${plan.jevMeta.latencyMs}ms`);
  return parts.join(" · ");
}
