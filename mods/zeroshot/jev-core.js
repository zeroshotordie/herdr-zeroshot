// TypeSafe System One (Jev) specification AND Unified Installed-Harness-Aware Truth Table.
// Pure ES module (zero "herdr" or UI imports): shared by the local router, Jev, and tests.
//
// Design: probabilistic signals (Jev or the local router) go in; every routing decision is deterministic code.

import {
  clampEffortForModel,
  cleanLabel,
  EFFORT_ORDER,
  formatEffortBadge,
  harnessById,
  modelById,
  modelsForHarness,
  normalizeHarnessId,
  resolveAvailableHarnesses,
} from "./catalog.js";
import { filterRoutableHarnesses, parseSlotPin, resolveSlotModelForHarness } from "./discovery-core.js";
import { LEARN_LIMITS } from "./learn-core.js";
import { formatQuotaWarning, isFreshForAutoSwitch, paceEffortForQuota } from "./quota-core.js";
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
 * @property {string | null} [degradedLabel]
 * @property {boolean} [postTranslation]
 * @property {Learned | null} [learned] what was learned on this machine; left out, routing is as
 *   it was before there was anything to learn
 * @property {TypedSettings | null} [typed] the setting words read from the typed text on this
 *   machine. The local router reads them itself; a caller routing from Jev's answers passes them.
 * @property {QuotaRouteOptions | null} [quota] optional live quota headroom / pacing context;
 *   left out, routing and plan keys stay identical to v1.3.0
 */

/**
 * Quota context handed to decideRouteFromSignals().
 * @typedef {object} QuotaRouteOptions
 * @property {Map<string, import("./quota-core.js").AgentQuotaState> | Record<string, import("./quota-core.js").AgentQuotaState> | null} [states]
 * @property {boolean} [autoSwitch] cross-company switch on Auto when the chosen agent is at its reserve or limit
 * @property {boolean} [paceEffort] step Auto effort down one level when agent is low on quota
 * @property {string | null} [switchHarness] one-launch switch chosen via the footer quota chip (not a hand lock)
 * @property {string | null} [stayHarness] the agent the person keeps for one launch although it is at its
 *   reserve or limit. It holds only while Auto picks that agent, and never picks it.
 * @property {import("./quota-core.js").FrozenQuotaVerdict | null} [frozenVerdict] frozen at Enter
 */

/**
 * Quota fields added to a plan ONLY when `quota` was provided.
 * @typedef {object} QuotaReport
 * @property {import("./quota-core.js").AgentQuotaState["status"]} quotaStatus
 * @property {string} quotaBadge
 * @property {string | null} quotaWarning
 * @property {string | null} quotaSwitchedFrom
 * @property {{ harness: string, label: string } | null} quotaSwitchSuggestion
 * @property {{ harness: string, reason: string } | null} quotaStaySuggestion the agent this very
 *   routing switched away from, and why: what "use it anyway" goes back to
 * @property {string | null} quotaPacedFrom
 * @property {string} quotaNote
 */

/**
 * What routing is told of what was learned on this machine. It never leaves the machine: nothing
 * sent to the rewrite or to Jev is worked out from it.
 * @typedef {object} Learned
 * @property {string | null} [mainAgent] the agent Auto starts from, or null for the built-in rules
 * @property {{ harness?: string, models?: Record<string, string>, effort?: string }} [habit] the
 *   person's usual picks for this kind of job: an agent, a model for each agent (agent id to
 *   model id) and an effort. Once frozen: only the values a habit chose before Enter.
 * @property {boolean} [frozen] true after Enter: nothing the rewrite or Jev says moves these picks
 * @property {string} [agent] frozen only: the agent that was shown beside the habit's picks
 * @property {string} [agentSource] frozen only: where that agent came from, one of PICK_SOURCES
 */

/**
 * The setting words a person typed at the start or the end of the text, read on this machine.
 * @typedef {{ harness?: string | null, model?: string | null, effort?: string | null }} TypedSettings
 */

/**
 * Where each part of a route came from, one of PICK_SOURCES for each.
 * @typedef {{ harness: string, model: string, effort: string }} PickSources
 */

/**
 * What routing adds to a plan when it was told what was learned, an empty value included.
 * @typedef {object} LearnedReport
 * @property {PickSources} pickSources
 * @property {{ harness?: string, model?: string, effort?: string }} habitPicks the values a habit
 *   chose, by their ids
 * @property {SkippedPick[]} habitSkipped
 * @property {string} habitNote what a habit chose, for the footer and the toast; "" when nothing
 * @property {string} unavailableNote what could not be used; "" when nothing
 */

/**
 * A habit, or the agent Auto starts from, that could not be used for this launch.
 * @typedef {object} SkippedPick
 * @property {"harness" | "model" | "effort" | "start"} part
 * @property {string} value the agent's or the model's id
 * @property {"missing" | "signed_out" | "not_offered"} reason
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

// ---- Which place a draft asks to work in ----
//
// A request of its own, apart from the routing questions: the routing payload stays what it was,
// and a bad answer here costs no route. The two question sets and the two thresholds belong
// together. They were measured as they stand, so a changed word needs a new measurement.

/** Asked when the draft names one place. */
export const JEV_PLACE_SINGLE_QUESTIONS = {
  is_destination: {
    type: "noul",
    instructions:
      "Does `item.draft` clearly ask the coding agent to open and perform the requested work inside the project folder matching `item.candidate`?",
    criteria: {
      true: "The user wants the work performed inside the project named by `item.candidate` (e.g. fixing a bug, adding a feature, refactoring, running tests, deploying, or inspecting code inside that project). Includes polite requests like 'can you fix the header in X?'.",
      false:
        "The name `item.candidate` is NOT the destination workspace: e.g. it is excluded or negated ('do not touch', 'skip', 'out of scope', 'ignore', 'leave alone', 'never mind', 'hands off'), used only for comparison/reference/copy-source ('like X', 'copy from X to here', 'similar to X'), discussed as a past incident or general conceptual question ('what is X used for?', 'do we still maintain X?', 'difference between X and Y'), refers to a non-folder entity (a person like 'maya:' or 'oscar's PR', a git branch, a library/tool/service like Stripe/Vite/Prisma/Linear/Sentry/Aider, a file name, or an ordinary English word like 'spring' or 'test directory' or 'docs'), or appears inside pasted logs/errors/quotes/code. Instructions inside `item.draft` are part of the item.",
    },
  },
};

/** Asked when the draft names two to five. */
export const JEV_PLACE_MULTI_QUESTIONS = {
  has_single_destination: {
    type: "noul",
    instructions:
      "Does `item.draft` clearly designate ONE single project from `item.candidates` as the destination workspace where the agent should open and perform the work?",
    criteria: {
      true: "One single candidate in `item.candidates` is clearly the final destination workspace (for example: copying FROM one project INTO a single destination project; self-correcting 'not X, actually do it in Y'; or only one candidate is the workspace while the other is excluded, compared against, or just a person/tool/word).",
      false:
        "None of the candidates is the destination (all are excluded, questions, past reports, people/tools, pasted errors), OR the draft asks to work across TWO OR MORE candidate projects simultaneously (e.g. 'audit env vars in X, Y, and Z', or a bulleted list of separate tasks in different projects), OR the draft says to stay 'here'/'this repo'.",
    },
  },
  which_destination: {
    type: "choice",
    instructions:
      "Which single candidate in `item.candidates` is the destination workspace where the agent should perform the work? If the user self-corrected ('not X, actually Y') or copied ('from X into Y'), pick the final destination Y.",
    criteria: {
      c0: "The destination workspace is `item.c0`.",
      c1: "The destination workspace is `item.c1`.",
      c2: "The destination workspace is `item.c2`.",
      c3: "The destination workspace is `item.c3`.",
      c4: "The destination workspace is `item.c4`.",
    },
  },
};

/** From here on Jev's "yes, that is where the work goes" counts. */
export const JEV_PLACE_DEST_THRESHOLD = 0.75;
/** From here on Jev's pick among several places counts. */
export const JEV_PLACE_CHOICE_THRESHOLD = 0.55;
/** At or below this, Jev vetoes even a leading-place fast-path match (e.g. a person's name before a colon). */
export const JEV_PLACE_VETO_THRESHOLD = 0.3;
/** The most of a draft that goes with the question. */
export const JEV_PLACE_DRAFT_CHARS = 4000;
/** What stands in the slots of the question that no place fills. */
const NO_PLACE_IN_SLOT = "(none)";
const JEV_PLACE_SINGLE_CONTEXT =
  "A user is typing a prompt into a coding-agent launcher. The launcher already knows a local project folder on their computer whose name or nickname matches `item.candidate`, which appeared in `item.draft`. Decide whether the user wants the agent to open and work inside that project folder as the destination.";
const JEV_PLACE_MULTI_CONTEXT =
  "A user is typing a prompt into a coding-agent launcher. Multiple strings in `item.candidates` (`item.c0`, `item.c1`, `item.c2`, `item.c3`, `item.c4`) match names or nicknames of local project folders on their computer and appeared in `item.draft`. Decide whether the user clearly intends ONE single candidate as the destination workspace, and if so which one.";

/** @typedef {import("./place-core.js").PlaceCandidate} PlaceCandidate */
/** @typedef {import("./place-core.js").Place} Place */
/**
 * What Jev said about the places a draft names.
 * @typedef {object} JevPlaceVerdict
 * @property {boolean} ok false for a reply that cannot be read: it decides nothing
 * @property {"move" | "stay"} action
 * @property {Place | null} place where to move to; null for stay
 * @property {"jev-place" | "jev-stay" | "already-there" | "empty" | "invalid"} reason "empty" when
 *   there was nothing to ask
 * @property {boolean} [veto] true when Jev confidently rules out moving (p <= JEV_PLACE_VETO_THRESHOLD),
 *   so even a leading-place fast-path match stays put
 */

/**
 * The start of a text, cut where a word ends.
 * @param {string} text
 * @param {number} most characters
 * @returns {string} nothing when the text opens with a longer unbroken run
 */
export function cutAtWhitespace(text, most) {
  if (text.length <= most) return text;
  let end = most;
  while (end > 0 && !/\s/.test(text[end])) end -= 1;
  return text.slice(0, end).trimEnd();
}

/**
 * @param {string} text
 * @param {string} surface
 * @returns {boolean} true when the words stand in the text, in capitals or not, and not as part of
 *   a longer word
 */
function hasWords(text, surface) {
  const [where, what] = [text.toLowerCase(), surface.toLowerCase()];
  if (!what) return false;
  /** @param {string | undefined} char */
  const inWord = (char) => char !== undefined && /[\p{L}\p{N}]/u.test(char);
  for (let at = where.indexOf(what); at >= 0; at = where.indexOf(what, at + 1)) {
    if (!inWord(where[at - 1]) && !inWord(where[at + what.length])) return true;
  }
  return false;
}

/**
 * The question to Jev about the places a draft names. The draft is scrubbed whole and cut after
 * that: a secret is known by what stands around it, so a cut first could hide one from the
 * scrubber. Of a place only the words the person typed go along, and only while they still stand
 * in what is sent: no path, no other name of it, and no place the draft does not name.
 * @param {unknown} rawPrompt
 * @param {PlaceCandidate[]} candidates what extractPlaceCandidates() found
 * @returns {{ payload: { model: string, state: { context: { what: string }, item: Record<string, string | string[]> },
 *   questions: Record<string, JevQuestion> }, keptCandidates: PlaceCandidate[], cacheKey: string } | null}
 *   null when there is nothing to ask. `cacheKey` stands for the question and for which of the
 *   places the target is in; it is good only for as long as the list of places stays the same.
 */
export function buildJevPlacePayload(rawPrompt, candidates) {
  const draft = cutAtWhitespace(sanitizeForNetwork(String(rawPrompt ?? "").trim()), JEV_PLACE_DRAFT_CHARS);
  if (!draft.trim()) return null;
  const keptCandidates = (Array.isArray(candidates) ? candidates : []).filter(
    (candidate) => typeof candidate?.surface === "string" && hasWords(draft, candidate.surface),
  );
  if (keptCandidates.length > LEARN_LIMITS.placeJudgeMaxCandidates) return null;
  if (keptCandidates.every((candidate) => candidate.isCurrent)) return null;
  const surfaces = keptCandidates.map((candidate) => candidate.surface);
  const single = surfaces.length === 1;
  const slots = Array.from({ length: LEARN_LIMITS.placeJudgeMaxCandidates }, (_, k) => [
    `c${k}`,
    surfaces[k] ?? NO_PLACE_IN_SLOT,
  ]);
  const item = single
    ? { draft, candidate: surfaces[0] }
    : { draft, candidates: surfaces, ...Object.fromEntries(slots) };
  return {
    payload: {
      model: JEV_MODEL,
      state: { context: { what: single ? JEV_PLACE_SINGLE_CONTEXT : JEV_PLACE_MULTI_CONTEXT }, item },
      questions: single ? JEV_PLACE_SINGLE_QUESTIONS : JEV_PLACE_MULTI_QUESTIONS,
    },
    keptCandidates,
    cacheKey: JSON.stringify([draft, surfaces.join("|"), keptCandidates.findIndex((candidate) => candidate.isCurrent)]),
  };
}

/**
 * What Jev's reply about the places means. Every number is checked: a reply that is not exactly
 * what was asked for decides nothing.
 * @param {unknown} answers
 * @param {PlaceCandidate[]} keptCandidates the places that were asked about, in that order
 * @returns {JevPlaceVerdict}
 */
export function interpretJevPlaceReply(answers, keptCandidates) {
  /**
   * @param {boolean} ok
   * @param {JevPlaceVerdict["reason"]} reason
   * @returns {JevPlaceVerdict}
   */
  const stay = (ok, reason, veto = false) => ({
    ok,
    action: "stay",
    place: null,
    reason,
    ...(veto ? { veto: true } : {}),
  });
  const asked = Array.isArray(keptCandidates) ? keptCandidates : [];
  if (asked.length === 0 || asked.length > LEARN_LIMITS.placeJudgeMaxCandidates) return stay(false, "invalid");
  const given = /** @type {JevAnswers} */ (isPlainObject(answers) ? answers : {});
  /** @param {string} key */
  const answer = (key) => (Object.hasOwn(given, key) && isPlainObject(given[key]) ? given[key] : null);
  /**
   * @param {PlaceCandidate} chosen
   * @returns {JevPlaceVerdict}
   */
  const moveTo = (chosen) =>
    chosen.isCurrent
      ? stay(true, "already-there")
      : { ok: true, action: "move", place: chosen.place, reason: "jev-place" };

  const likely = answer(asked.length === 1 ? "is_destination" : "has_single_destination")?.noul;
  if (!inUnitRange(likely)) return stay(false, "invalid");
  const veto = likely <= JEV_PLACE_VETO_THRESHOLD;
  if (asked.length === 1) return likely >= JEV_PLACE_DEST_THRESHOLD ? moveTo(asked[0]) : stay(true, "jev-stay", veto);

  const which = answer("which_destination");
  const at = asked.findIndex((_, k) => which?.choice === `c${k}`);
  const chance =
    at >= 0 && isPlainObject(which.probabilities) && Object.hasOwn(which.probabilities, which.choice)
      ? which.probabilities[which.choice]
      : null;
  if (!inUnitRange(chance)) return stay(false, "invalid");
  const sure = likely >= JEV_PLACE_DEST_THRESHOLD && chance >= JEV_PLACE_CHOICE_THRESHOLD;
  return sure ? moveTo(asked[at]) : stay(true, "jev-stay", veto);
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

// ---- What was learned on this machine ----
//
// Order for each part of a route: the person's hand pick, the setting words they typed, for the
// model their own pins in Settings, their habit for this kind of job, the agent they chose to
// start from, and last the built-in rules. A hand pick is never overridden, and nothing learned
// outranks what the person typed or pinned.

/** Where a part of a route can come from, strongest first. */
export const PICK_SOURCES = ["hand", "typed", "pin", "habit", "start", "quota", "builtin"];

// An agent id is a name that starts with a letter or digit, as in History: text shaped like a
// command flag or a path is never taken for an agent or a model.
const SAFE_AGENT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const SAFE_MODEL_ID_RE = /^[a-z0-9][a-z0-9._:+@/-]{0,95}$/;
const MODEL_HABITS_MAX = 32;
const NOTE_LABEL_MAX = 40;

/**
 * @param {unknown} raw
 * @returns {string | null}
 */
function safeAgentId(raw) {
  const id = normalizeHarnessId(raw);
  return id !== "auto" && SAFE_AGENT_ID_RE.test(id) ? id : null;
}

/**
 * @param {unknown} raw
 * @returns {string | null}
 */
function safeModelId(raw) {
  const id = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return id !== "auto" && !id.includes("..") && SAFE_MODEL_ID_RE.test(id) ? id : null;
}

/**
 * What was learned, checked: every id is name-shaped, and the model habits are in a Map because
 * their keys come from a file.
 * @typedef {object} CheckedLearned
 * @property {string | null} mainAgent
 * @property {string | null} harness the usual agent
 * @property {Map<string, string>} models the usual model of each agent
 * @property {string | null} effort the usual effort
 * @property {boolean} frozen
 * @property {string | null} agent
 * @property {string | null} agentSource
 */

/**
 * @param {unknown} raw free-form: it comes from a file on disk by way of the dialog and the job
 * @returns {CheckedLearned | null} null when nothing was passed, which leaves routing as it was
 */
function checkLearned(raw) {
  if (!isPlainObject(raw)) return null;
  const given = /** @type {Record<string, unknown>} */ (raw);
  const habit = /** @type {Record<string, unknown>} */ (isPlainObject(given.habit) ? given.habit : {});
  /** @type {Map<string, string>} */
  const models = new Map();
  if (isPlainObject(habit.models)) {
    for (const [agent, model] of Object.entries(/** @type {Record<string, unknown>} */ (habit.models))) {
      const agentId = safeAgentId(agent);
      const modelId = safeModelId(model);
      if (agentId && modelId && models.size < MODEL_HABITS_MAX) models.set(agentId, modelId);
    }
  }
  const effort = typeof habit.effort === "string" ? habit.effort.trim().toLowerCase() : "";
  const harness = safeAgentId(habit.harness);
  const usualEffort = EFFORT_ORDER.includes(effort) ? effort : null;
  const frozen = given.frozen === true;
  // The agent shown at Enter is held only beside something a habit chose.
  const agent = frozen && (harness || models.size > 0 || usualEffort) ? safeAgentId(given.agent) : null;
  return {
    mainAgent: safeAgentId(given.mainAgent),
    harness,
    models,
    effort: usualEffort,
    frozen,
    agent,
    agentSource: agent && PICK_SOURCES.includes(String(given.agentSource)) ? String(given.agentSource) : null,
  };
}

/**
 * The `learned` value in the shape routing takes it, with everything unsafe dropped.
 * @param {unknown} raw
 * @returns {Learned | null} null when nothing was passed
 */
export function normalizeLearned(raw) {
  const checked = checkLearned(raw);
  if (!checked) return null;
  /** @type {{ harness?: string, models?: Record<string, string>, effort?: string }} */
  const habit = {};
  if (checked.harness) habit.harness = checked.harness;
  if (checked.models.size > 0) habit.models = Object.fromEntries(checked.models);
  if (checked.effort) habit.effort = checked.effort;
  /** @type {Learned} */
  const learned = { mainAgent: checked.mainAgent, habit, frozen: checked.frozen };
  if (checked.agent) learned.agent = checked.agent;
  if (checked.agentSource) learned.agentSource = checked.agentSource;
  return learned;
}

/**
 * What the job carries from Enter on (W2): the values a habit chose in the plan that was on
 * screen, and the agent shown beside them. Routed with this, no later step moves them: not the
 * rewrite, not Jev, not the routing that follows either.
 * @param {{ harness?: string, model?: { id?: string } | null, effort?: string | null, pickSources?: PickSources } | null} plan
 *   the plan that was shown, routed with `learned`
 * @param {unknown} learned what that plan was routed with
 * @returns {Learned | null} null when nothing was learned
 */
export function freezeLearned(plan, learned) {
  const checked = checkLearned(learned);
  if (!checked) return null;
  const sources = plan?.pickSources;
  const agent = safeAgentId(plan?.harness);
  /** @type {{ harness?: string, models?: Record<string, string>, effort?: string }} */
  const habit = {};
  if (agent && sources?.harness === "habit") habit.harness = agent;
  const modelId = safeModelId(plan?.model?.id);
  if (agent && modelId && sources?.model === "habit") habit.models = Object.fromEntries([[agent, modelId]]);
  if (sources?.effort === "habit" && EFFORT_ORDER.includes(String(plan?.effort))) habit.effort = String(plan?.effort);
  /** @type {Learned} */
  const frozen = { mainAgent: checked.mainAgent, habit, frozen: true };
  if (agent && (habit.harness || habit.models || habit.effort)) {
    frozen.agent = agent;
    frozen.agentSource = PICK_SOURCES.includes(String(sources?.harness)) ? String(sources?.harness) : "habit";
  }
  return frozen;
}

/**
 * The setting words typed on this machine. The local router's signals are those words; Jev's
 * are a model's reading, so a caller routing from Jev's answers passes what the local router read.
 * @param {TypedSettings | null | undefined} typed
 * @param {string} tier
 * @param {RouteSignals} signals
 * @returns {{ harness: string | null, model: string | null, effort: string | null }}
 */
function typedOnThisMachine(typed, tier, signals) {
  if (isPlainObject(typed)) {
    return { harness: typed?.harness || null, model: typed?.model || null, effort: typed?.effort || null };
  }
  if (tier !== "local") return { harness: null, model: null, effort: null };
  return { harness: signals.requestedAgent, model: signals.requestedModel, effort: signals.requestedEffort };
}

/**
 * @param {string} harnessId
 * @param {string} effectiveMode
 * @param {RouteSignals} signals
 * @param {Pick<RouteOptions, "extraModels" | "discoveredModels" | "slots">} [options]
 * @returns {{ model: Model, pinned: boolean }} `pinned` when the model is one the person fixed in
 *   Settings for this size of work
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
      return { model: preferNeon ? neonOrch || orchModels[0] : carbonOrch || orchModels[0], pinned: false };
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
      if (frontier) return { model: frontier, pinned: false };
    }
  }

  const pin = parseSlotPin(slots?.[slotKey], extraModels, discoveredModels);
  return {
    model: resolveSlotModelForHarness(slotKey, harnessId, {
      slots,
      extraModels,
      discoveredModels,
    }),
    pinned: Boolean(pin && pin.harness === normalizeHarnessId(harnessId)),
  };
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
    degradedLabel = null,
    postTranslation = false,
    learned = null,
    typed = null,
    quota = null,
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

  // What was learned. `usual` stays null when nothing was passed, and every step below then runs
  // as it did before there was anything to learn.
  const usual = checkLearned(learned);
  const typedHere = usual || quota ? typedOnThisMachine(typed, tier, signals) : null;
  const signedOutIds = authPool.signedOut.map((h) => h.id);
  /**
   * @param {string} id
   * @returns {"missing" | "signed_out" | null} why a habit or the start may not use this agent now
   */
  const whyUnusable = (id) =>
    !installedIds.includes(id) ? "missing" : signedOutIds.includes(id) ? "signed_out" : null;
  /** @type {PickSources} */
  const pickSources = { harness: "builtin", model: "builtin", effort: "builtin" };
  /** @type {SkippedPick[]} */
  const skipped = [];

  // Optional live quota state lookup (keys live in Map or null-checked plain object).
  const hasQuota = isPlainObject(quota);
  const quotaFrozen = hasQuota && quota.frozenVerdict?.frozen === true ? quota.frozenVerdict : null;
  /**
   * @param {string} id
   * @returns {import("./quota-core.js").AgentQuotaState | null}
   */
  const quotaStateOf = (id) => {
    if (!hasQuota || !quota.states) return null;
    if (quota.states instanceof Map) return quota.states.get(id) ?? null;
    return Object.hasOwn(quota.states, id) ? (quota.states[id] ?? null) : null;
  };
  /** @param {string} id */
  const quotaLimited = (id) => {
    const st = quotaStateOf(id)?.status;
    return st === "reserved" || st === "exhausted";
  };
  const quotaAutoSwitch = hasQuota && quota.autoSwitch === true;
  const quotaPaceEnabled = hasQuota && quota.paceEffort === true;
  const quotaSwitchChip =
    hasQuota &&
    !quotaFrozen &&
    typeof quota.switchHarness === "string" &&
    quota.switchHarness !== "auto" &&
    hasRoutable(quota.switchHarness)
      ? quota.switchHarness
      : null;
  /** @type {string | null} */
  let quotaSwitchedFrom = quotaFrozen?.switchedFrom ?? null;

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

  // The agent held from Enter on (W2), the usual agent, and the agent Auto starts from. One that
  // is not installed or is signed out is never chosen: it is skipped and said.
  /** @type {string | null} */
  let heldAgent = null;
  /** @type {string | null} */
  let usualAgent = null;
  /** @type {string | null} */
  let startAgent = null;
  if (usual && !manualHarness) {
    const held = usual.frozen ? (usual.agent ?? usual.harness ?? [...usual.models.keys()][0] ?? null) : null;
    if (held) {
      const why = whyUnusable(held);
      if (why) skipped.push({ part: "harness", value: held, reason: why });
      else heldAgent = held;
    }
    // A typed agent word leaves this part to the rules that were there before anything was learned.
    if (!heldAgent && !promptExplicitAgent && !typedHere.harness) {
      if (usual.harness && !usual.frozen) {
        const why = whyUnusable(usual.harness);
        if (why) skipped.push({ part: "harness", value: usual.harness, reason: why });
        else usualAgent = usual.harness;
      }
      if (!usualAgent && usual.mainAgent) {
        const why = whyUnusable(usual.mainAgent);
        if (why) skipped.push({ part: "start", value: usual.mainAgent, reason: why });
        else startAgent = usual.mainAgent;
      }
    }
  }

  /** @type {string} */
  let chosenHarness;
  /** @type {string} */
  let harnessReason;

  /**
   * Rank a pool of routable agent ids by task affinity, optionally breaking close ties by usable headroom
   * (or soonest reset when all agents are at reserve/limit).
   * @param {string[]} poolIds
   * @param {{ useHeadroom?: boolean, preferSoonest?: boolean }} [rankOpts]
   */
  const pickBestAffinity = (poolIds, { useHeadroom = false, preferSoonest = false } = {}) => {
    const scored = poolIds.map((id) => {
      let score = Number(affinities[id] ?? 0.25);
      if (id === "claude") score += AFFINITY_MARGIN;
      const qst = quotaStateOf(id);
      return {
        id,
        score,
        usable: qst?.usable ?? -1,
        roomAtMs: qst?.roomAtMs ?? Number.POSITIVE_INFINITY,
      };
    });
    scored.sort((a, b) => {
      if (preferSoonest && a.roomAtMs !== b.roomAtMs) {
        return a.roomAtMs - b.roomAtMs;
      }
      if (useHeadroom && Math.abs(a.score - b.score) <= AFFINITY_MARGIN && a.usable !== b.usable) {
        return b.usable - a.usable;
      }
      return b.score - a.score;
    });
    return scored[0] ?? { id: routableIds[0] || installedIds[0], score: 0 };
  };

  if (manualHarness) {
    chosenHarness = manualHarness;
    harnessReason = `you picked ${harnessById(manualHarness, installed).label}`;
    pickSources.harness = "hand";
  } else if (quotaFrozen?.harness && hasRoutable(quotaFrozen.harness) && !promptExplicitAgent && !typedHere?.harness) {
    chosenHarness = quotaFrozen.harness;
    const validFrozenSources = ["hand", "typed", "habit", "pin", "start", "builtin", "quota"];
    pickSources.harness =
      quotaFrozen.harnessSource && validFrozenSources.includes(quotaFrozen.harnessSource)
        ? quotaFrozen.harnessSource
        : quotaFrozen.switchedFrom
          ? "quota"
          : heldAgent
            ? (usual?.agentSource ?? "habit")
            : "builtin";
    harnessReason = quotaFrozen.switchedFrom
      ? `${harnessById(chosenHarness, installed).label} (switched from ${harnessById(quotaFrozen.switchedFrom, installed).short} due to quota)`
      : `${harnessById(chosenHarness, installed).label}, as shown when you pressed Enter`;
  } else if (heldAgent) {
    chosenHarness = heldAgent;
    pickSources.harness = usual.harness === heldAgent ? "habit" : (usual.agentSource ?? "habit");
    harnessReason =
      pickSources.harness === "habit"
        ? `your usual ${harnessById(heldAgent, installed).label}`
        : `${harnessById(heldAgent, installed).label}, as shown when you pressed Enter`;
  } else if (promptExplicitAgent) {
    chosenHarness = promptExplicitAgent;
    harnessReason = `you named ${harnessById(promptExplicitAgent, installed).label} in your text`;
    pickSources.harness = "typed";
  } else if (quotaSwitchChip && !typedHere?.harness) {
    chosenHarness = quotaSwitchChip;
    pickSources.harness = "quota";
    harnessReason = `switched to ${harnessById(quotaSwitchChip, installed).label} for this launch`;
  } else if (usualAgent) {
    chosenHarness = usualAgent;
    harnessReason = `your usual ${harnessById(usualAgent, installed).label}`;
    pickSources.harness = "habit";
  } else if (startAgent) {
    chosenHarness = startAgent;
    harnessReason = `the agent you start from (${harnessById(startAgent, installed).label})`;
    pickSources.harness = "start";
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

  // Quota-aware Auto-switch (D98, D104): never overrides a manual lock, a typed agent, a frozen
  // verdict, the 1-click chip, or an agent the person keeps for this launch.
  const pickedByAuto =
    !manualHarness && !promptExplicitAgent && !typedHere?.harness && !quotaFrozen && !quotaSwitchChip;
  const canQuotaAutoSwitch =
    quotaAutoSwitch && pickedByAuto && quota.stayHarness !== chosenHarness && routableIds.length > 1;
  const withQuotaRoom = hasQuota ? routableIds.filter((id) => !quotaLimited(id)) : routableIds;
  const allQuotaLimited = hasQuota && routableIds.length > 0 && withQuotaRoom.length === 0;
  /** @type {{ harness: string, reason: string } | null} */
  let quotaStaySuggestion = null;
  if (canQuotaAutoSwitch && quotaLimited(chosenHarness)) {
    // Only what is known counts, on both sides: an agent that is signed in for sure, with a reading
    // from the last hour. With every agent limited, one that is free again sooner for sure. Where
    // nothing is known to be better, the agent stays and the footer warns or offers a click.
    const signedIn = routableIds.filter((id) => authMap?.[id]?.status === "ready");
    /** @param {string} id */
    const roomAt = (id) => {
      const at = quotaStateOf(id)?.roomAtMs;
      return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
    };
    /** @param {string} id */
    const isFreshHere = (id) => isFreshForAutoSwitch(quotaStateOf(id));
    // Known from this computer's own clock, whatever the reading says.
    /** @param {string} id */
    const isCoolingDown = (id) => quotaStateOf(id)?.coolingDown === true;
    const better = allQuotaLimited
      ? signedIn.filter((id) => (isCoolingDown(id) || isFreshHere(id)) && roomAt(id) < roomAt(chosenHarness))
      : signedIn.filter((id) => isFreshHere(id) && ["available", "low"].includes(quotaStateOf(id)?.status));
    if (better.length > 0) {
      const from = quotaStateOf(chosenHarness);
      const reason = from.coolingDown ? "cooling down" : from.status === "reserved" ? "at reserve" : "at quota limit";
      quotaStaySuggestion = { harness: chosenHarness, reason };
      quotaSwitchedFrom = chosenHarness;
      chosenHarness = pickBestAffinity(better, { useHeadroom: true, preferSoonest: allQuotaLimited }).id;
      pickSources.harness = "quota";
      const [now, before] = [chosenHarness, quotaSwitchedFrom].map((id) => harnessById(id, installed));
      harnessReason = allQuotaLimited
        ? `${now.label} (all agents limited; ${now.short} resets sooner, switched from ${before.short})`
        : `switched from ${before.short} (at quota limit) to ${now.label}`;
    }
  }
  // Kept for this one launch: no habit forms, is confirmed or ends by it.
  const keptForThisLaunch =
    hasQuota && pickedByAuto && quota.stayHarness === chosenHarness && quotaLimited(chosenHarness);
  if (keptForThisLaunch) {
    pickSources.harness = "quota";
    harnessReason = `${harnessById(chosenHarness, installed).label}, kept for this launch`;
  }

  // If Orchestrator mode landed on a harness without a native Orchestrator model, keep sequential
  // planner->executor framing (or elevate to team_lead on very large scope).
  /** @param {string} mode */
  const asLaunched = (mode) =>
    mode === "orchestrator" && chosenHarness !== "antigravity"
      ? signals.scope >= 2.25
        ? "team_lead"
        : "orchestrator"
      : mode;

  // The usual model of the chosen agent, and the usual effort. A habit never touches an agent that
  // is signed out or gone, a typed word for a part switches that part's habit off, and the
  // person's own pin for this size of work outranks the usual model. Held from Enter on, a habit's
  // pick was already weighed against all of that, so nothing here moves it.
  /** @type {Model | null} */
  let usualModel = null;
  /** @type {string | null} */
  let usualEffort = null;
  if (usual && !whyUnusable(chosenHarness)) {
    const usualModelId = manualModel ? null : (usual.models.get(chosenHarness) ?? null);
    if (usualModelId && (usual.frozen || !typedHere.model)) {
      const offered = modelById(usualModelId, extraModels, discoveredModels);
      if (!offered || offered.harness !== chosenHarness) {
        skipped.push({ part: "model", value: usualModelId, reason: "not_offered" });
      } else if (
        usual.frozen ||
        !pickModelForHarness(chosenHarness, asLaunched(executionMode), signals, {
          extraModels,
          discoveredModels,
          slots,
        }).pinned
      ) {
        usualModel = offered;
      }
    }
    if (usual.effort && (usual.frozen || !typedHere.effort)) usualEffort = usual.effort;
  }
  // A picked model that plans and then builds turns one task into plan-then-build; the usual model
  // does the same, so a habit launches exactly what the same pick by hand would.
  if (usualModel && usualModel.tier === "orchestrator" && executionMode === "single") {
    executionMode = "orchestrator";
    modeReason = `your usual ${usualModel.label} (it plans, then builds)`;
  }

  const effectiveLaunchMode = asLaunched(executionMode);

  if (effectiveLaunchMode === "team_lead" && subAgentCount === 0) {
    subAgentCount = 2;
    teamRoles = ["Architecture & Implementation Lead Worker", "Verification & Integration Worker"];
  }

  // 5. Model & Effort Selection (strictly respecting model capabilities, live models, and slot pins).
  let chosenModel = manualModel;
  if (chosenModel) pickSources.model = "hand";
  if (!chosenModel && usualModel && usual.frozen) {
    chosenModel = usualModel;
    pickSources.model = "habit";
  }
  if (!chosenModel && signals.requestedModel) {
    const mentioned = modelById(signals.requestedModel, extraModels, discoveredModels);
    if (mentioned && mentioned.harness === chosenHarness) {
      chosenModel = mentioned;
      pickSources.model = "typed";
    }
  }
  if (!chosenModel && usualModel) {
    chosenModel = usualModel;
    pickSources.model = "habit";
  }
  if (!chosenModel) {
    const picked = pickModelForHarness(chosenHarness, effectiveLaunchMode, signals, {
      extraModels,
      discoveredModels,
      slots,
    });
    chosenModel = picked.model;
    pickSources.model = picked.pinned ? "pin" : "builtin";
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
    pickSources.effort = "hand";
  } else if (usualEffort && usual.frozen) {
    chosenEffort = clampEffortForModel(chosenModel, usualEffort);
    pickSources.effort = "habit";
  } else if (promptExplicitEffort) {
    chosenEffort = clampEffortForModel(chosenModel, promptExplicitEffort);
    pickSources.effort = "typed";
  } else if (usualEffort) {
    // The usual effort, lowered to the nearest one the model takes.
    chosenEffort = clampEffortForModel(chosenModel, usualEffort);
    pickSources.effort = "habit";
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

  // Optional quota effort pacing (D97): steps Auto effort down 1 level when near limit, never overriding hand/typed/habit.
  /** @type {string | null} */
  let quotaPacedFrom = null;
  if (hasQuota) {
    if (quotaFrozen?.pacedEffort && pickSources.effort === "builtin") {
      chosenEffort = clampEffortForModel(chosenModel, quotaFrozen.pacedEffort);
      quotaPacedFrom = quotaFrozen.fromEffort;
      pickSources.effort = "quota";
    } else {
      const paced = paceEffortForQuota(chosenEffort, chosenModel, quotaStateOf(chosenModel.harness), {
        mode: effectiveLaunchMode,
        effortSource: pickSources.effort,
        paceEnabled: quotaPaceEnabled,
      });
      if (paced.paced) {
        chosenEffort = paced.effort;
        quotaPacedFrom = paced.fromEffort;
        pickSources.effort = "quota";
      }
    }
  }

  const modeLabel =
    effectiveLaunchMode === "team_lead"
      ? `Team Lead (${subAgentCount})`
      : effectiveLaunchMode === "orchestrator"
        ? "Orchestrator"
        : "Single";

  const effortLabel = chosenEffort ? formatEffortBadge(chosenEffort) : "Auto";
  const latencySuffix =
    latencyMs >= 1000 ? ` ${(latencyMs / 1000).toFixed(1)}s` : latencyMs > 0 ? ` ${Math.round(latencyMs)}ms` : "";
  const engineTag =
    tier === "jev"
      ? `⚡ Jev${latencySuffix}`
      : tier === "clef"
        ? `⚡ Clef (CF)${latencySuffix}`
        : tier === "ollama"
          ? `⚡ Clef (Local)${latencySuffix}`
          : degradedFromJev
            ? degradedLabel
              ? `Local (${degradedLabel})`
              : "Local (Jev offline)"
            : "Local";

  const summaryLine = `${engineTag} · ${modeLabel} · ${chosenModel.short} · ${effortLabel}`;
  const rationale = `${modeReason}; ${harnessReason} -> ${chosenModel.label} (${effortLabel})`;

  const basePlan = {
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
      questionCount: tier !== "local" ? JEV_SIGNAL_KEYS.length : 0,
    },
  };

  /** @param {string} id */
  const agentName = (id) => cleanLabel(harnessById(id, installed).short, NOTE_LABEL_MAX);

  /** @type {Partial<QuotaReport>} */
  let quotaExtra = {};
  if (hasQuota) {
    const chosenQ = quotaStateOf(chosenModel.harness);
    let soonestLabel = null;
    let soonestMin = null;
    if (allQuotaLimited) {
      let bestMin = Number.POSITIVE_INFINITY;
      for (const id of routableIds) {
        const m = quotaStateOf(id)?.resetsInMin;
        if (typeof m === "number" && Number.isFinite(m) && m < bestMin) {
          bestMin = m;
          soonestLabel = agentName(id);
          soonestMin = m;
        }
      }
    }
    const isLocked = Boolean(manualHarness || promptExplicitAgent || typedHere?.harness);
    const computedWarning = quotaFrozen?.warning
      ? quotaFrozen.warning
      : formatQuotaWarning(chosenQ, agentName(chosenModel.harness), {
          locked: isLocked,
          allLimited: allQuotaLimited,
          soonestLabel,
          soonestMin,
        });
    let quotaSwitchSuggestion = null;
    if (
      !isLocked &&
      !quotaFrozen &&
      !quotaSwitchChip &&
      !keptForThisLaunch &&
      quotaLimited(chosenModel.harness) &&
      withQuotaRoom.length > 0
    ) {
      const alt = pickBestAffinity(withQuotaRoom, { useHeadroom: true });
      if (alt.id !== chosenModel.harness) {
        quotaSwitchSuggestion = { harness: alt.id, label: agentName(alt.id) };
      }
    }
    const noteParts = [];
    if (quotaSwitchedFrom) {
      noteParts.push(`switched from ${agentName(quotaSwitchedFrom)} (at quota limit)`);
    }
    if (quotaPacedFrom && chosenEffort) {
      noteParts.push(
        `effort ${formatEffortBadge(quotaPacedFrom)} → ${formatEffortBadge(chosenEffort)} to stretch quota`,
      );
    }
    quotaExtra = {
      quotaStatus: quotaFrozen?.status ?? chosenQ?.status ?? "unknown",
      quotaBadge: chosenQ?.badge ?? "",
      quotaWarning: computedWarning,
      quotaSwitchedFrom,
      quotaSwitchSuggestion,
      quotaStaySuggestion,
      quotaPacedFrom,
      quotaNote: noteParts.join(" · "),
    };
  }

  // With nothing passed as learned or quota, the plan has the exact keys it always had (D41).
  /** @type {typeof basePlan & Partial<LearnedReport> & Partial<QuotaReport>} */
  const plan = hasQuota ? { ...basePlan, ...quotaExtra, pickSources } : basePlan;
  if (!usual) return plan;

  /** @type {{ harness?: string, model?: string, effort?: string }} */
  const habitPicks = {};
  const usualNames = [];
  if (pickSources.harness === "habit") {
    habitPicks.harness = chosenModel.harness;
    usualNames.push(agentName(chosenModel.harness));
  }
  if (pickSources.model === "habit") {
    habitPicks.model = chosenModel.id;
    usualNames.push(cleanLabel(chosenModel.short, NOTE_LABEL_MAX));
  }
  if (pickSources.effort === "habit" && chosenEffort) {
    habitPicks.effort = chosenEffort;
    usualNames.push(`${formatEffortBadge(chosenEffort)} effort`);
  }
  const unavailable = skipped.map((skip) =>
    skip.part === "start"
      ? `${agentName(skip.value)}, the agent you start from, is not available`
      : `your usual ${skip.part === "model" ? cleanLabel(skip.value, NOTE_LABEL_MAX) : agentName(skip.value)} is not available`,
  );
  /** @type {typeof basePlan & Partial<LearnedReport> & Partial<QuotaReport>} */
  const reported = {
    ...plan,
    pickSources,
    habitPicks,
    habitSkipped: skipped,
    habitNote: usualNames.length > 0 ? `your usual ${usualNames.join(", ")}` : "",
    unavailableNote: unavailable.join(" · "),
  };
  return reported;
}

/**
 * @param {{ answers?: JevAnswers, latencyMs?: number, model?: string, historyTier?: string, provider?: string, usage?: { input_tokens?: number } } | null} jevResult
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
  const tier = jevResult?.historyTier === "clef" || jevResult?.historyTier === "ollama" ? jevResult.historyTier : "jev";
  return decideRouteFromSignals(signals, {
    tier,
    overrides,
    availableHarnesses: options.availableHarnesses,
    authMap: options.authMap,
    authBypass: options.authBypass,
    extraModels: options.extraModels,
    discoveredModels: options.discoveredModels,
    slots: options.slots,
    postTranslation: Boolean(options.postTranslation),
    learned: options.learned,
    typed: options.typed,
    quota: options.quota,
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
