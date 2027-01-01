// ZeroShot v2 Flipped Pipeline:
//   - "translate" (default): A first check sends clear short prompts and stack traces as typed; messy
//                            brain dumps run Flagship Translator (medium effort default) FIRST,
//                            then Final Jev/Local Route over BOTH scrubbed raw + scrubbed brief -> Launch.
//   - "raw"                : No rewrite: routes and launches the prompt as typed.
//   - "jev_qa"             : Needs Jev: Translate -> 13-question Jev QA Interrogation -> Targeted Revision
//                            (skips Revision when clean) -> Final Jev Route over raw + brief -> Launch.
//
// Legacy aliases ("direct" -> "raw", "polish" -> "translate", "jev_deep" -> "jev_qa") are accepted seamlessly.
// Pure ES module (zero "herdr" or UI imports): all I/O is injected via `deps`.

import {
  clampEffortForModel,
  cutToBytes,
  harnessById,
  modelById,
  normalizeLaunchMode,
  PROMPT_BYTE_LIMIT,
  resolveAvailableHarnesses,
  utf8Bytes,
} from "./catalog.js";
import {
  filterRoutableHarnesses,
  resolveAllCapabilitySlots,
  resolveSlotModelForHarness,
  resolveTranslatorSpec,
} from "./discovery-core.js";
import {
  decideRouteFromJev,
  extractSignalsFromJevAnswers,
  freezeLearned,
  normalizeLearned,
  TRANSLATION_GATE_THRESHOLD,
} from "./jev-core.js";
import { checkTranslatorQuotaLimit, freezeQuotaVerdict } from "./quota-core.js";
import {
  AUTO_QA_TIMEOUT_MS,
  assembleFinalPrompt,
  buildInterrogationPayload,
  buildRevisionUserPayload,
  buildTranslatorUserPayload,
  compileInterrogationFindings,
  deriveFallbackTitle,
  deriveLaunchTitle,
  placeSurfacesToSend,
  REVISION_SYSTEM_PROMPT,
  REWRITE_SCHEMA,
  REWRITE_SCHEMA_WITH_PLACE,
  rewriteImagePaths,
  SCRUB_MAX_CHARS,
  sanitizeForNetwork,
  scrubString,
  shouldAutoRunJevQa,
  surfaceKey,
  TRANSLATOR_IMAGE_RULE,
  TRANSLATOR_PLACE_RULE,
  TRANSLATOR_SYSTEM_PROMPT,
  TRIVIAL_SCOPE_THRESHOLD,
  uniqueTabTitle,
  validateInterrogationAnswers,
} from "./rewrite-core.js";
import { detectNeedsTranslationLocally, extractLocalSignals, readTypedSettings, routeLocally } from "./router-local.js";
import { hasLaunchableText } from "./save-core.js";

// The one sentence the launched prompt carries when the rewrite step failed. Whatever the
// translator program printed stays out of the prompt: a program's error output is not the mod's
// words, and the agent would read it as an instruction. The reason goes to the toast instead.
export const NOT_REWRITTEN_NOTICE = "This prompt was not rewritten: it is the text as typed.";
const TOAST_REASON_MAX = 200;

// One time budget for the whole rewrite step: the draft, the review and the revision share it, so
// programs that hang cannot each take a full limit in turn.
export const REWRITE_BUDGET_MS = 75000;
// With less than this left no further program is started: it could not finish in time.
export const REWRITE_MIN_STEP_MS = 10000;
const OUT_OF_TIME = "No time left in the rewrite budget";
const TOO_LONG_TO_REVISE = "The text and its draft are too long to revise";
// Said when the scrubber sends none of the typed text: a text longer than it reads that opens with
// one unbroken run has no place where a cut is known to fall outside a secret.
const NOTHING_TO_SEND = "none of this text can be sent safely for a rewrite";
const NO_QA_WITH_IMAGES = "Skipped QA (image rewrite)";
const PICTURES_NOT_READ = "the pictures could not be read";
const REQUEST_FIRST = "Put your request first, ahead of any long stretch without a space";

const cutToLength = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * A failure reason fit for a toast: secrets scrubbed, one line, at most 200 characters. `whatToDo`
 * is the mod's own sentence on what the person can do next. It follows the reason and is kept
 * whole, so the cut falls on the reason.
 */
export function toastReason(text, whatToDo = "") {
  const oneLine = scrubString(String(text ?? "").slice(0, 4000))
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the pattern is there to find control characters
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!whatToDo) return cutToLength(oneLine, TOAST_REASON_MAX);
  if (!oneLine) return whatToDo;
  const sentence = /[.…!?]$/.test(oneLine) ? oneLine : `${oneLine}.`;
  return `${cutToLength(sentence, TOAST_REASON_MAX - whatToDo.length - 1)} ${whatToDo}`;
}

function normalizeStructured(structured, rawPrompt) {
  if (!structured || typeof structured !== "object") return null;
  // Whatever a translator returns, the brief taken from it is 64 KB at most, tracks included: it
  // goes on to the router, the review and the launched prompt.
  const rewritten =
    typeof structured.rewritten_prompt === "string"
      ? cutToBytes(structured.rewritten_prompt.trim(), PROMPT_BYTE_LIMIT)
      : "";
  if (!rewritten) return null;
  const title =
    String(structured.title || deriveFallbackTitle(rawPrompt))
      .replace(/[\r\n]+/g, " ")
      .trim()
      .slice(0, 48) || deriveFallbackTitle(rawPrompt);
  const workstreams = [];
  let room = PROMPT_BYTE_LIMIT - utf8Bytes(rewritten);
  for (const entry of Array.isArray(structured.workstreams) ? structured.workstreams : []) {
    const track = String(entry || "").trim();
    if (!track) continue;
    room -= utf8Bytes(track);
    if (room < 0) break;
    workstreams.push(track);
  }
  const named = structured.destination_place;
  return {
    title,
    rewritten_prompt: rewritten,
    workstreams,
    destination_place: typeof named === "string" ? named : null,
  };
}

/** @typedef {import("./rewrite-core.js").PlaceCandidate} PlaceCandidate */

/** @type {PlaceCandidate["place"] | null} */
const NO_PLACE = null;

/**
 * Whether a candidate is a place the target is not in already.
 * @param {PlaceCandidate | null | undefined} candidate
 */
const isElsewhere = (candidate) => Boolean(candidate) && candidate.isCurrent !== true;

/**
 * The place the rewrite step chose, held to the places the draft names. What a model answers is
 * never a folder: it counts only as the exact name of one candidate.
 * @param {unknown} rawDestination
 * @param {PlaceCandidate[] | null | undefined} placeCandidates
 * @returns {any} the candidate's place; null when the answer is no candidate, is where the target
 *   is already, or is a name that two places share
 */
export function validateJudgedPlace(rawDestination, placeCandidates) {
  const key = surfaceKey(rawDestination);
  if (!key || !Array.isArray(placeCandidates)) return null;
  const named = placeCandidates.filter((candidate) => surfaceKey(candidate?.surface) === key);
  const place = named[0]?.place ?? null;
  const single = named.every((candidate) => isElsewhere(candidate) && candidate.place?.path === place?.path);
  return single ? place : null;
}

/**
 * Shared pre-gate helper used by BOTH the compose UI (honest `Est.` footer & runner handoff)
 * and `runLaunchPipeline` so both always agree on whether translation will run.
 *
 * A clear short prompt needs no rewrite. When it names a place and the rewrite step is the only one
 * who can say whether the work belongs there, the step runs all the same, for that answer alone:
 * `destinationOnly` is then true and the text launches as typed.
 * @param {unknown} rawPrompt
 * @param {{ launchMode?: string, cachedJev?: any, hasImages?: boolean, attachmentCount?: number,
 *   placeCandidates?: PlaceCandidate[] | null, canJudgePlaceWithRewrite?: boolean,
 *   imagesForRewrite?: boolean }} [opts] `imagesForRewrite` is true when the attached pictures go to
 *   the rewrite: a short text then needs one all the same, and so does none at all
 * @returns {{ translate: boolean, reason: string, p: number, destinationOnly?: boolean }}
 */
export function shouldTranslatePrompt(rawPrompt, opts = {}) {
  const gate = rewriteGate(rawPrompt, opts);
  if (gate.translate) return { ...gate, destinationOnly: false };
  const { canJudgePlaceWithRewrite = false, placeCandidates = null } = opts;
  const judges =
    canJudgePlaceWithRewrite === true && Array.isArray(placeCandidates) && placeCandidates.some(isElsewhere);
  if (!judges || gate.reason === "raw_mode" || gate.reason === "empty") return gate;
  return { translate: true, reason: "place_candidate_judge", destinationOnly: true, p: 0.7 };
}

/** Whether the text itself wants a rewrite. */
function rewriteGate(
  rawPrompt,
  { launchMode = "translate", cachedJev = null, hasImages = false, attachmentCount = 0, imagesForRewrite = false } = {},
) {
  const mode = normalizeLaunchMode(launchMode);
  if (mode === "raw") return { translate: false, reason: "raw_mode", p: 0 };
  // Ahead of every look at the text: "fix this" says nothing without the picture beside it.
  if (imagesForRewrite === true) return { translate: true, reason: "images_for_rewrite", p: 1 };

  const text = String(rawPrompt ?? "").trim();
  if (!text) return { translate: false, reason: "empty", p: 0 };

  const localSignals = extractLocalSignals(text, { hasImages, attachmentCount });
  const localGate = detectNeedsTranslationLocally(text, localSignals);

  // If Jev already scored `needs_prompt_translation`, trust its calibrated probability!
  if (cachedJev?.answers && Object.hasOwn(cachedJev.answers, "needs_prompt_translation")) {
    const p = Number(cachedJev.answers.needs_prompt_translation?.noul ?? 0);
    if (Number.isFinite(p)) {
      return {
        translate: p >= TRANSLATION_GATE_THRESHOLD,
        reason: p >= TRANSLATION_GATE_THRESHOLD ? "jev_translate" : "jev_crisp_bypass",
        p,
      };
    }
  }

  // If Jev answered without `needs_prompt_translation` (e.g. legacy mock), fall back to Jev scope + local gate.
  if (cachedJev?.answers) {
    const sig = extractSignalsFromJevAnswers(cachedJev.answers);
    if (sig.scope < TRIVIAL_SCOPE_THRESHOLD && sig.ambiguity < 0.45 && text.length < 180) {
      return { translate: false, reason: "jev_trivial_scope", p: 0.15 };
    }
    return { translate: true, reason: "jev_non_trivial", p: Math.max(0.6, localGate.p) };
  }

  return {
    translate: localGate.needsTranslation,
    reason: localGate.reason,
    p: localGate.p,
  };
}

function formatInteractiveCliPrefix(harnessId, model, effort, { availableHarnesses = null, yolo = false } = {}) {
  const meta = harnessById(harnessId, availableHarnesses);
  const baseRun = Array.isArray(meta?.run) && meta.run.length > 0 ? [...meta.run] : [meta?.binary || harnessId];
  const clamped = clampEffortForModel(model, effort);

  if (harnessId === "claude") {
    const args = [baseRun[0] || "claude", ...baseRun.slice(1)];
    if (yolo && !args.includes("--dangerously-skip-permissions")) args.push("--dangerously-skip-permissions");
    if (model && !model.isDefault) args.push("--model", model.id);
    if (clamped) args.push("--effort", clamped);
    return args.join(" ");
  }
  if (harnessId === "antigravity") {
    const args = [baseRun[0] || "agy", ...baseRun.slice(1)];
    if (yolo && !args.includes("--dangerously-skip-permissions")) args.push("--dangerously-skip-permissions");
    if (model && !model.isDefault) args.push("--model", model.id);
    if (clamped) args.push("--effort", clamped);
    return args.join(" ");
  }
  if (harnessId === "codex") {
    const args = [baseRun[0] || "codex", ...baseRun.slice(1)];
    if (!args.includes("--no-daemon")) args.push("--no-daemon");
    if (yolo && !args.includes("--dangerously-bypass-approvals-and-sandbox")) {
      args.push("--dangerously-bypass-approvals-and-sandbox");
    }
    if (model && !model.isDefault) args.push("--model", model.id);
    if (clamped) args.push("-c", `model_reasoning_effort="${clamped}"`);
    return args.join(" ");
  }
  if (harnessId === "pi") {
    const args = [baseRun[0] || "pi", ...baseRun.slice(1)];
    if (model && !model.isDefault) args.push("--model", model.id);
    if (clamped) args.push("--thinking", clamped === "max" ? "xhigh" : clamped);
    return args.join(" ");
  }
  if (harnessId === "opencode") {
    const args = [baseRun[0] || "opencode", ...baseRun.slice(1)];
    if (model && !model.isDefault) args.push("--model", model.id);
    return args.join(" ");
  }
  return baseRun.join(" ");
}

/**
 * Builds the pure Herdr `hc` orchestration + fleet + Jev stage context injected into
 * Team Lead and Orchestrator launch prompts using strictly installed, routable CLIs.
 */
export function buildOrchestrationContext(
  plan,
  job,
  { availableHarnesses, authMap, authBypass, slots, extraModels, discoveredModels, learned = null } = {},
) {
  const harnesses =
    Array.isArray(availableHarnesses) && availableHarnesses.length > 0
      ? availableHarnesses
      : resolveAvailableHarnesses(null);
  const pool = filterRoutableHarnesses(harnesses, authMap, { authBypass });
  const routable = pool.routable.length > 0 ? pool.routable : harnesses;
  const yolo = Boolean(job?.yolo);

  // The person chose the agent Auto starts from: the line-up then holds no preference of the
  // mod's own. Every helper is that agent, with its own model for each size of work, and the
  // review goes to the first other agent that is installed and signed in, in the order they are
  // listed, none passed over. With no other agent there is no review line.
  const mainAgent = normalizeLearned(learned)?.mainAgent ?? null;
  if (mainAgent && pool.hasUsableRoutable && pool.routable.some((h) => h.id === mainAgent)) {
    /**
     * @param {string} slotId
     * @param {string} effort
     */
    const helper = (slotId, effort) =>
      formatInteractiveCliPrefix(
        mainAgent,
        resolveSlotModelForHarness(slotId, mainAgent, { slots, extraModels, discoveredModels }),
        effort,
        { availableHarnesses: harnesses, yolo },
      );
    const other = pool.routable.find((h) => h.id !== mainAgent);
    return {
      fleet: {
        deep: helper("deep", "high"),
        balanced: helper("balanced", "medium"),
        fast: helper("fast", "low"),
        ui: null,
        extras: [],
      },
      crossModelReviewer: other
        ? formatInteractiveCliPrefix(
            other.id,
            resolveSlotModelForHarness("deep", other.id, { slots, extraModels, discoveredModels }),
            "high",
            { availableHarnesses: harnesses, yolo },
          )
        : null,
      // P1-7: jevActive is strictly TypeSafe Jev (never true for Ollama-only or Cloudflare-only launches).
      jevActive: Boolean(job?.jevEnabled === true && (job?.jevAvailable === true || plan?.tier === "jev")),
      machine: job?.machine || null,
    };
  }

  const resolvedSlots = resolveAllCapabilitySlots({
    availableHarnesses: harnesses,
    authMap,
    authBypass,
    slots,
    extraModels,
    discoveredModels,
  });
  const bySlot = Object.fromEntries(resolvedSlots.map((s) => [s.id, s]));

  const slotCmd = (slotId, eff) => {
    const s = bySlot[slotId];
    if (!s?.harness) return null;
    return formatInteractiveCliPrefix(s.harness, s.model, eff, { availableHarnesses: harnesses, yolo });
  };

  let uiCmd = null;
  if (routable.some((h) => h.id === "antigravity")) {
    const agyModel = resolveSlotModelForHarness("deep", "antigravity", { slots, extraModels, discoveredModels });
    uiCmd = formatInteractiveCliPrefix("antigravity", agyModel, "high", { availableHarnesses: harnesses, yolo });
  }

  // Surface any additional ready harnesses (e.g. Codex, Pi, OpenCode) not already represented in slots
  // so the Team Lead sees its full installed multi-model fleet.
  const coveredHarnesses = new Set(
    [bySlot.deep?.harness, bySlot.balanced?.harness, bySlot.fast?.harness, uiCmd ? "antigravity" : null].filter(
      Boolean,
    ),
  );
  const extras = [];
  for (const h of routable) {
    if (coveredHarnesses.has(h.id)) continue;
    coveredHarnesses.add(h.id);
    const m = resolveSlotModelForHarness("balanced", h.id, { slots, extraModels, discoveredModels });
    const cmd = formatInteractiveCliPrefix(h.id, m, "medium", { availableHarnesses: harnesses, yolo });
    if (cmd) extras.push({ label: h.short || h.label || h.id, cmd });
  }

  let crossModelReviewer = null;
  const alt =
    routable.find((h) => h.id !== plan?.harness && h.id !== "opencode") || routable.find((h) => h.id !== plan?.harness);
  if (alt) {
    const altModel = resolveSlotModelForHarness("deep", alt.id, { slots, extraModels, discoveredModels });
    crossModelReviewer = formatInteractiveCliPrefix(alt.id, altModel, "high", { availableHarnesses: harnesses, yolo });
  }

  return {
    fleet: {
      deep: slotCmd("deep", "high"),
      balanced: slotCmd("balanced", "medium"),
      fast: slotCmd("fast", "low"),
      ui: uiCmd,
      extras,
    },
    crossModelReviewer,
    jevActive: Boolean(job?.jevEnabled === true && (job?.jevAvailable === true || plan?.tier === "jev")),
    machine: job?.machine || null,
  };
}

/** @param {import("./jev-core.js").RouteOverrides} overrides */
function allOverridesLocked(overrides) {
  return Boolean(
    overrides?.overrideHarness &&
      overrides.overrideHarness !== "auto" &&
      overrides?.overrideModel &&
      overrides.overrideModel !== "auto" &&
      overrides?.overrideEffort &&
      overrides.overrideEffort !== "auto",
  );
}

/**
 * Never throws on routing, translation, or Jev interrogation errors:
 * always yields a valid, safe launch plan + finalPrompt (falling back to the local router / the text as typed).
 *
 * `job.imagesForRewrite` sends the attached pictures to the rewrite. What is read from them can
 * change the wording of the prompt and nothing else (D112): the route is made from the typed text,
 * the folder is not asked about, and no text that came from a picture goes to Jev or Clef.
 * `deps.callTranslator` is then given `imagesForRewrite` and `imagePaths`, and answers
 * `usedImages: true` when the pictures did go along. Going on without them it uses
 * TRANSLATOR_SYSTEM_PROMPT as it is. A draft that is only pictures is not rewritten without them.
 * `job.deadlineAt`, on the clock of `deps.now`, ends the rewrite before its own time is up, for
 * launches that share one budget.
 */
export async function runLaunchPipeline(job, deps = {}) {
  const nowFn = typeof deps.now === "function" ? deps.now : () => Date.now();
  const onStage = typeof deps.onStage === "function" ? deps.onStage : () => {};
  const isCancelled = typeof deps.isCancelled === "function" ? deps.isCancelled : () => false;
  const callTranslator = deps.callTranslator || deps.callRewriter || null;
  const tStart = nowFn();

  const rawPrompt = String(job?.rawPrompt ?? "").trim();
  const attachments = Array.isArray(job?.attachments) ? job.attachments : [];
  const hasImages = Boolean(job?.hasImages);
  // Nothing was typed that an agent could act on: the pictures are the draft (D113).
  const imageOnly = hasImages && attachments.length > 0 && !hasLaunchableText(rawPrompt);
  const imagePaths = job?.imagesForRewrite === true && !job?.machine ? rewriteImagePaths(attachments) : [];
  const imagesForRewrite = imagePaths.length > 0;
  const deadlineAt = Number.isFinite(job?.deadlineAt) ? job.deadlineAt : Infinity;
  const availableHarnesses = job?.availableHarnesses ?? null;
  const authMap = job?.authMap ?? {};
  const authBypass = Boolean(job?.authBypass);
  const extraModels = job?.extraModels ?? [];
  const discoveredModels = job?.discoveredModels ?? [];
  const slots = job?.slots ?? {};
  const translatorEffort = job?.translatorEffort || "medium";
  const overrides = {
    overrideHarness: job?.overrideHarness ?? "auto",
    overrideModel: job?.overrideModel ?? "auto",
    overrideEffort: job?.overrideEffort ?? "auto",
  };
  const requestedLaunchMode = normalizeLaunchMode(job?.launchMode ?? "translate");

  // What goes out is worked out from this (W1): the hand picks and the machine's own state.
  // Nothing learned is in it, so the mode guess sent with the rewrite and with the review, who
  // rewrites, and the rewrite's model, effort and command line are the same whatever was learned.
  /** @type {import("./jev-core.js").RouteOptions} */
  const sentOpts = {
    overrides,
    availableHarnesses,
    authMap,
    authBypass,
    extraModels,
    discoveredModels,
    slots,
  };
  // What launches is routed with what was learned and (on this computer) the frozen quota verdict.
  // The typed setting words are read here, on this machine, so that they outrank a habit when the
  // route comes from Jev's answers as well (W3). Neither learned nor quota ever enters `sentOpts`.
  const learnedAtEnter = normalizeLearned(job?.learned);
  const quotaAtEnter = !job?.machine && job?.quota && typeof job.quota === "object" ? job.quota : null;
  const withLearned = learnedAtEnter
    ? { ...sentOpts, learned: learnedAtEnter, typed: readTypedSettings(rawPrompt) }
    : sentOpts;
  /** @type {import("./jev-core.js").RouteOptions} */
  const routeOpts = quotaAtEnter
    ? { ...withLearned, quota: quotaAtEnter, typed: readTypedSettings(rawPrompt) }
    : withLearned;

  const stages = [];
  const notices = [];
  let jevResult = job?.cachedJev?.answers && !imageOnly ? job.cachedJev : null;
  let prePlan = null;
  // The same first route with nothing learned: the only plan a payload is built from.
  let sentPrePlan = null;
  let sawImages = false;
  let jevOffline = false;
  let jevOfflineReason = null;

  // Who rewrites, whichever agent the task itself goes to.
  const translatorSpec = resolveTranslatorSpec({
    availableHarnesses,
    authMap,
    authBypass,
    slots,
    extraModels,
    discoveredModels,
    translatorEffort,
    // A picked model names its agent, as it does for the router.
    pickedHarness:
      modelById(overrides.overrideModel, extraModels, discoveredModels)?.harness ?? overrides.overrideHarness,
  });

  // From Enter on, nothing moves what a habit or quota chose (W2, D98). The dialog freezes those
  // picks in the job; a job arriving unfrozen is frozen here before any step runs.
  if ((routeOpts.learned && !routeOpts.learned.frozen) || (routeOpts.quota && !routeOpts.quota.frozenVerdict?.frozen)) {
    const shown = jevResult
      ? decideRouteFromJev(jevResult, routeOpts)
      : routeLocally(rawPrompt, { hasImages, attachmentCount: attachments.length, ...routeOpts });
    if (routeOpts.learned && !routeOpts.learned.frozen) {
      routeOpts.learned = freezeLearned(shown, routeOpts.learned);
    }
    if (routeOpts.quota && !routeOpts.quota.frozenVerdict?.frozen) {
      const limited = checkTranslatorQuotaLimit({ translatorSpec, slots, quotaStates: routeOpts.quota.states });
      routeOpts.quota = { ...routeOpts.quota, frozenVerdict: freezeQuotaVerdict(shown, limited) };
    }
  }
  // It holds for the agent it was found for, and only while nobody is named for the rewrite.
  const limitAtEnter = routeOpts.quota?.frozenVerdict?.translatorLimited ?? null;
  const translatorLimited =
    !translatorSpec.pinned && limitAtEnter?.harness === translatorSpec.candidates[0] ? limitAtEnter : null;

  // How the last route was made, as a function of the options: the same answers or the same text
  // routed again with nothing learned give the plan whose mode may be sent.
  /** @type {(opts: import("./jev-core.js").RouteOptions) => ReturnType<typeof routeLocally>} */
  let routeAgain = (opts) => routeLocally(rawPrompt, opts);

  // ---- Helper: Route via System One (Jev / Clef / Ollama) or the local router ----
  async function runRouting(rewrittenBrief, stageName, label) {
    if (rewrittenBrief === "" && jevResult) {
      const cached = jevResult;
      routeAgain = (opts) => decideRouteFromJev(cached, opts);
      const p = routeAgain(routeOpts);
      stages.push({ stage: stageName, tier: p.tier, status: "cached", latency_ms: 0 });
      return p;
    }

    // There is nothing to ask about a draft with no words in it.
    if (!imageOnly && typeof deps.queryRoutingJev === "function" && job?.jevAvailable !== false && !jevOffline) {
      onStage(label);
      const t0 = nowFn();
      try {
        const resp = await deps.queryRoutingJev(rawPrompt, {
          rewrittenBrief,
          folder: job?.folder,
          hasImages,
          attachmentCount: attachments.length,
        });
        if (resp?.answers) {
          jevResult = resp;
          routeAgain = (opts) => decideRouteFromJev(resp, { ...opts, postTranslation: Boolean(rewrittenBrief) });
          const p = routeAgain(routeOpts);
          stages.push({
            stage: stageName,
            tier: p.tier,
            status: "ok",
            latency_ms: Number.isFinite(resp.latencyMs) ? resp.latencyMs : nowFn() - t0,
          });
          return p;
        }
      } catch (err) {
        jevOffline = true;
        jevOfflineReason = scrubString(err?.message ?? err ?? "Jev unavailable");
        stages.push({
          stage: stageName,
          tier: "jev",
          status: "fallback",
          latency_ms: nowFn() - t0,
          reason: jevOfflineReason,
        });
      }
    }

    const t0 = nowFn();
    const [offline, offlineReason] = [jevOffline, jevOfflineReason];
    const offlineLabel = offline && job?.systemOneOnlyNonJev === true ? "System One offline" : null;
    routeAgain = (opts) =>
      routeLocally(rawPrompt, {
        rewrittenBrief,
        hasImages,
        attachmentCount: attachments.length,
        ...opts,
        degradedFromJev: offline,
        degradedReason: offlineReason,
        degradedLabel: offlineLabel,
        postTranslation: Boolean(rewrittenBrief),
      });
    const p = routeAgain(routeOpts);
    stages.push({ stage: stageName, tier: "local", status: "ok", latency_ms: nowFn() - t0 });
    return p;
  }

  // ---- Path A: Raw mode (no rewrite) ----
  if (requestedLaunchMode === "raw") {
    const plan = await runRouting("", "routing", "Routing with Jev…");
    const cleanTitle = deriveLaunchTitle(rawPrompt, attachments);
    const tabTitle = uniqueTabTitle(cleanTitle, plan.mode, job?.existingTabNames);
    const orchestration = buildOrchestrationContext(plan, job, routeOpts);
    const finalPrompt = assembleFinalPrompt(plan, null, rawPrompt, {
      usedRewrite: false,
      attachments,
      orchestration,
    });
    return {
      plan,
      jevResult,
      launchMode: requestedLaunchMode,
      usedRewrite: false,
      translationBypassed: false,
      judgedPlace: NO_PLACE,
      autoQaRan: false,
      findings: null,
      cleanTitle,
      tabTitle,
      finalPrompt,
      stages,
      totalLatencyMs: Math.max(0, nowFn() - tStart),
    };
  }

  // ---- Stage 0: Fast Translation Pre-Gate ----
  // Use cached Jev if present; otherwise evaluate with local pre-gate (or quick Jev if available and no cache)
  // so clear prompts, stack traces and tiny fixes are never sent to the rewrite.
  if (!jevResult && !imageOnly && typeof deps.queryRoutingJev === "function" && job?.jevAvailable !== false) {
    prePlan = await runRouting("", "pre_gate_routing", "Checking prompt clarity…");
    sentPrePlan = routeOpts === sentOpts ? prePlan : routeAgain(sentOpts);
  }

  // The rewrite step is asked about the place only when nothing has settled it: the person did not
  // pick a target, Auto did not move it before Enter, the target is on this computer, where the
  // places are, and a name is left in the text that is sent.
  const canJudgePlace =
    typeof callTranslator === "function" &&
    !imagesForRewrite &&
    job?.targetOrigin !== "hand" &&
    job?.targetOrigin !== "auto" &&
    !job?.machine &&
    Array.isArray(job?.placeCandidates) &&
    placeSurfacesToSend(rawPrompt, job.placeCandidates.filter(isElsewhere)).length > 0;
  const placeCandidates = canJudgePlace ? job.placeCandidates : null;

  const gate = shouldTranslatePrompt(rawPrompt, {
    launchMode: requestedLaunchMode,
    cachedJev: jevResult,
    hasImages,
    attachmentCount: attachments.length,
    placeCandidates,
    canJudgePlaceWithRewrite: canJudgePlace,
    imagesForRewrite,
  });

  if (!gate.translate || typeof callTranslator !== "function") {
    const bypassReason = typeof callTranslator !== "function" ? "no_translator" : gate.reason;
    stages.push({
      stage: "translation_gate",
      status: "bypassed_crisp",
      reason: bypassReason,
      p: Number(gate.p?.toFixed?.(2) ?? 0),
      latency_ms: 0,
    });
    const plan = prePlan || (await runRouting("", "routing", "Routing…"));
    const cleanTitle = deriveLaunchTitle(rawPrompt, attachments);
    const tabTitle = uniqueTabTitle(cleanTitle, plan.mode, job?.existingTabNames);
    const orchestration = buildOrchestrationContext(plan, job, routeOpts);
    const finalPrompt = assembleFinalPrompt(plan, null, rawPrompt, {
      usedRewrite: false,
      attachments,
      orchestration,
    });
    return {
      plan,
      jevResult,
      launchMode: requestedLaunchMode,
      usedRewrite: false,
      translationBypassed: true,
      bypassReason,
      judgedPlace: NO_PLACE,
      autoQaRan: false,
      findings: null,
      cleanTitle,
      tabTitle,
      finalPrompt,
      stages,
      totalLatencyMs: Math.max(0, nowFn() - tStart),
    };
  }

  stages.push({
    stage: "translation_gate",
    status: "translate",
    reason: gate.reason,
    p: Number(gate.p?.toFixed?.(2) ?? 1),
    latency_ms: 0,
  });

  // ---- Stage 1: Flagship Prompt Translator (Runs BEFORE Final Route!) ----
  let activeRewrite = null;
  let usedRewrite = false;
  let rewriteFailure = null;
  let findings = null;
  // Taken from the draft step alone: a revision answers the review, not the question of where.
  let judgedPlace = NO_PLACE;
  let autoQaRan = false;

  // With nothing of the typed text left to send, the translator would be asked to rewrite an empty
  // request and its answer would stand in for what the person wrote. It is not asked.
  if (!imageOnly && sanitizeForNetwork(rawPrompt) === "") {
    rewriteFailure = toastReason(NOTHING_TO_SEND, REQUEST_FIRST);
    stages.push({ stage: "translate", status: "fallback", latency_ms: 0, reason: rewriteFailure });
    notices.push(NOT_REWRITTEN_NOTICE);
  } else if (translatorLimited) {
    // No other company's agent stands in for it (D36), and the last of its quota is not spent here.
    rewriteFailure = toastReason(translatorLimited.reason);
    stages.push({ stage: "translate", status: "fallback", latency_ms: 0, reason: rewriteFailure });
    notices.push(NOT_REWRITTEN_NOTICE);
  } else if (deadlineAt - nowFn() < REWRITE_MIN_STEP_MS) {
    rewriteFailure = toastReason(OUT_OF_TIME);
    stages.push({ stage: "translate", status: "fallback", latency_ms: 0, reason: rewriteFailure });
    notices.push(NOT_REWRITTEN_NOTICE);
  } else if (!isCancelled()) {
    const modelLabel = translatorSpec?.model?.short || "default model";
    const effLabel =
      (translatorSpec?.effort || translatorEffort).slice(0, 1).toUpperCase() +
      (translatorSpec?.effort || translatorEffort).slice(1);
    onStage(gate.destinationOnly ? "Checking the folder…" : `Translating brief (${modelLabel} · ${effLabel})…`);

    const tDraft = nowFn();
    const timeLeft = () => Math.min(tDraft + REWRITE_BUDGET_MS, deadlineAt) - nowFn();
    try {
      const harnessesForTranslator =
        Array.isArray(availableHarnesses) && availableHarnesses.length > 0
          ? availableHarnesses
          : resolveAvailableHarnesses(null);
      const routableForTranslator = filterRoutableHarnesses(harnessesForTranslator, authMap, { authBypass });
      const fleetHarnesses = (
        routableForTranslator.routable.length > 0 ? routableForTranslator.routable : harnessesForTranslator
      ).map((h) => h.id);
      // P1-7: only advertise TypeSafe Jev to the translator when TypeSafe Jev itself is active.
      const jevActiveForTranslator = Boolean(
        job?.jevEnabled === true &&
          !jevOffline &&
          (job?.jevAvailable === true ||
            Boolean(jevResult && (!jevResult.provider || jevResult.provider === "typesafe"))),
      );

      // The typed text comes last in what the translator is handed, so a cut drops its tail.
      const userPayload = cutToBytes(
        buildTranslatorUserPayload(rawPrompt, {
          attachments,
          prePlan: sentPrePlan,
          jevActive: jevActiveForTranslator,
          fleetHarnesses,
          placeCandidates,
        }),
        PROMPT_BYTE_LIMIT,
      );
      const draftRes = await callTranslator({
        stage: "draft",
        systemPrompt: canJudgePlace
          ? `${TRANSLATOR_SYSTEM_PROMPT}\n${TRANSLATOR_PLACE_RULE}`
          : TRANSLATOR_SYSTEM_PROMPT,
        schema: canJudgePlace ? REWRITE_SCHEMA_WITH_PLACE : REWRITE_SCHEMA,
        userPayload,
        availableHarnesses,
        translatorSpec,
        timeoutMs: timeLeft(),
        // Only with pictures: without them the request is the one it always was.
        ...(imagesForRewrite
          ? { systemPrompt: `${TRANSLATOR_SYSTEM_PROMPT}\n${TRANSLATOR_IMAGE_RULE}`, imagesForRewrite, imagePaths }
          : {}),
      });
      if (isCancelled()) return { cancelled: true, stages, totalLatencyMs: Math.max(0, nowFn() - tStart) };

      sawImages = imagesForRewrite && draftRes?.usedImages === true;
      const normDraft = draftRes?.ok ? normalizeStructured(draftRes.structured, rawPrompt) : null;
      judgedPlace = validateJudgedPlace(normDraft?.destination_place, placeCandidates);
      if (gate.destinationOnly) {
        stages.push({
          stage: "place_judge",
          status: normDraft ? "ok" : "skipped",
          moved: Boolean(judgedPlace),
          latency_ms: nowFn() - tDraft,
        });
      } else if (normDraft && imageOnly && !sawImages) {
        // Written without the pictures, a brief for a draft of pictures is made up.
        rewriteFailure = toastReason(PICTURES_NOT_READ);
        stages.push({ stage: "translate", status: "fallback", latency_ms: nowFn() - tDraft, reason: rewriteFailure });
      } else if (!normDraft) {
        rewriteFailure = toastReason(draftRes?.error || "no usable rewrite came back", draftRes?.whatToDo);
        stages.push({ stage: "translate", status: "fallback", latency_ms: nowFn() - tDraft, reason: rewriteFailure });
        notices.push(NOT_REWRITTEN_NOTICE);
      } else {
        activeRewrite = normDraft;
        usedRewrite = true;
        if (imageOnly && !String(draftRes.structured?.title ?? "").trim()) {
          normDraft.title = deriveLaunchTitle(rawPrompt, attachments);
        }
        stages.push({
          stage: "translate",
          status: "ok",
          provider: draftRes.provider ?? translatorSpec?.harness ?? "cli",
          model: draftRes.model ?? translatorSpec?.model?.id ?? null,
          effort: translatorSpec?.effort ?? translatorEffort,
          latency_ms: nowFn() - tDraft,
        });

        // ---- Optional Stage 1b: Jev Adversarial QA (13 Questions + Targeted Revision) ----
        // Always in "jev_qa" mode; in "translate" mode for work that reads as large or unclear, by
        // Jev's own answers where there are any and this machine's reading of the text otherwise.
        const autoQa =
          requestedLaunchMode === "translate" &&
          shouldAutoRunJevQa(
            jevResult?.answers
              ? extractSignalsFromJevAnswers(jevResult.answers)
              : extractLocalSignals(rawPrompt, { hasImages, attachmentCount: attachments.length }),
          );
        const reviewWanted =
          (requestedLaunchMode === "jev_qa" || autoQa) &&
          typeof deps.queryInterrogationJev === "function" &&
          !jevOffline &&
          job?.jevAvailable !== false &&
          !isCancelled();
        if (reviewWanted && imagesForRewrite) {
          // The draft may hold words from a picture, and those go to no other company.
          stages.push({ stage: "jev_interrogation", status: "skipped", latency_ms: 0, reason: NO_QA_WITH_IMAGES });
        } else if (reviewWanted && timeLeft() < REWRITE_MIN_STEP_MS) {
          stages.push({ stage: "jev_interrogation", status: "skipped", latency_ms: 0, reason: OUT_OF_TIME });
        } else if (reviewWanted) {
          onStage("Jev QA check…");
          const tJev = nowFn();
          try {
            const req = buildInterrogationPayload(rawPrompt, normDraft, sentPrePlan || { mode: "single" });
            const jevResp = await deps.queryInterrogationJev(req.payload, {
              folder: job?.folder,
              useLongContext: req.useLongContext,
              timeoutMs: Math.min(AUTO_QA_TIMEOUT_MS, timeLeft()),
            });
            const check = validateInterrogationAnswers(jevResp?.answers);
            if (check.ok) {
              autoQaRan = autoQa;
              findings = compileInterrogationFindings(jevResp);
              stages.push({
                stage: "jev_interrogation",
                status: "ok",
                latency_ms: Number.isFinite(jevResp.latencyMs) ? jevResp.latencyMs : nowFn() - tJev,
                quality_index: findings.qualityIndex,
                critical_count: findings.critical.length,
                warning_count: findings.warnings.length,
              });

              // The draft comes last in what a revision is handed: cut, it would be half a draft.
              // The scrubber on the way out reads a bounded stretch of each part, and a revision of
              // the start of a longer draft would take the place of all of it.
              const revPayload = findings.needsRevision
                ? buildRevisionUserPayload(rawPrompt, normDraft, findings, sentPrePlan || { mode: "single" })
                : "";
              const draftReadInPart = [normDraft.rewritten_prompt, ...normDraft.workstreams].some(
                (part) => part.length > SCRUB_MAX_CHARS,
              );
              if (findings.needsRevision && timeLeft() < REWRITE_MIN_STEP_MS) {
                stages.push({ stage: "revision", status: "skipped", latency_ms: 0, reason: OUT_OF_TIME });
              } else if (findings.needsRevision && (draftReadInPart || utf8Bytes(revPayload) > PROMPT_BYTE_LIMIT)) {
                stages.push({ stage: "revision", status: "skipped", latency_ms: 0, reason: TOO_LONG_TO_REVISE });
              } else if (findings.needsRevision && !isCancelled()) {
                onStage("Revising brief from Jev QA…");
                const tRev = nowFn();
                const revRes = await callTranslator({
                  stage: "revision",
                  systemPrompt: REVISION_SYSTEM_PROMPT,
                  userPayload: revPayload,
                  availableHarnesses,
                  translatorSpec,
                  timeoutMs: timeLeft(),
                });
                const normRev = revRes?.ok ? normalizeStructured(revRes.structured, rawPrompt) : null;
                if (normRev) {
                  activeRewrite = normRev;
                  stages.push({
                    stage: "revision",
                    status: "ok",
                    provider: revRes.provider ?? translatorSpec?.harness ?? "cli",
                    latency_ms: nowFn() - tRev,
                  });
                } else {
                  stages.push({
                    stage: "revision",
                    status: "skipped",
                    latency_ms: nowFn() - tRev,
                    reason: scrubString(revRes?.error || "Revision returned empty"),
                  });
                }
              } else {
                stages.push({ stage: "revision", status: "passed_clean", latency_ms: 0 });
              }
            } else {
              stages.push({
                stage: "jev_interrogation",
                status: "skipped",
                latency_ms: nowFn() - tJev,
                reason: `Incomplete interrogation (${check.validCount} valid answers)`,
              });
            }
          } catch (err) {
            stages.push({
              stage: "jev_interrogation",
              status: "skipped",
              latency_ms: nowFn() - tJev,
              reason: scrubString(err?.message ?? err ?? "Jev interrogation unavailable"),
            });
          }
        }
      }
    } catch (err) {
      rewriteFailure = toastReason(err?.message ?? err ?? "the rewrite stopped with an error");
      stages.push({ stage: "translate", status: "fallback", latency_ms: nowFn() - tDraft, reason: rewriteFailure });
      if (!usedRewrite) notices.push(NOT_REWRITTEN_NOTICE);
    }
  }

  // Asked only where the work belongs, a step that failed is no failed rewrite: none was wanted. The
  // text launches as typed, where the target is, and the agent and the person are told nothing.
  if (gate.destinationOnly) {
    rewriteFailure = null;
    notices.length = 0;
  }
  // The notice speaks of the text as typed. The toast still says what went wrong.
  if (imageOnly) notices.length = 0;

  if (isCancelled()) {
    return { cancelled: true, stages, totalLatencyMs: Math.max(0, nowFn() - tStart) };
  }

  // ---- Stage 2: Final Post-Translation Route (Reading BOTH Scrubbed Raw + Scrubbed Brief!) ----
  // A brief made from pictures is read by nobody but the agent it goes to.
  const routedBrief = usedRewrite && !imagesForRewrite ? activeRewrite.rewritten_prompt : "";
  let finalPlan;
  if (usedRewrite && imagesForRewrite && !allOverridesLocked(overrides)) {
    finalPlan = prePlan ?? (await runRouting("", "final_routing", "Routing…"));
    if (prePlan) stages.push({ stage: "final_routing", tier: prePlan.tier, status: "raw_kept", latency_ms: 0 });
  } else if (usedRewrite && !allOverridesLocked(overrides)) {
    finalPlan = await runRouting(activeRewrite.rewritten_prompt, "final_routing", "Routing translated brief…");
  } else if (allOverridesLocked(overrides)) {
    finalPlan = prePlan
      ? prePlan
      : jevResult
        ? decideRouteFromJev(jevResult, { ...routeOpts, postTranslation: routedBrief !== "" })
        : routeLocally(rawPrompt, {
            rewrittenBrief: routedBrief,
            hasImages,
            attachmentCount: attachments.length,
            ...routeOpts,
            degradedFromJev: jevOffline,
            degradedReason: jevOfflineReason,
            postTranslation: routedBrief !== "",
          });
    stages.push({ stage: "final_routing", tier: finalPlan.tier, status: "manual_locked", latency_ms: 0 });
  } else if (prePlan) {
    finalPlan = prePlan;
    stages.push({ stage: "final_routing", tier: prePlan.tier, status: "raw_kept", latency_ms: 0 });
  } else {
    finalPlan = await runRouting(routedBrief, "final_routing", "Routing…");
  }

  // ---- Stage 3: Final Deterministic Assembly ----
  const cleanTitle = usedRewrite ? activeRewrite.title : deriveLaunchTitle(rawPrompt, attachments);
  const tabTitle = uniqueTabTitle(cleanTitle, finalPlan.mode, job?.existingTabNames);
  const orchestration = buildOrchestrationContext(finalPlan, job, routeOpts);
  const finalPrompt = assembleFinalPrompt(finalPlan, activeRewrite, rawPrompt, {
    usedRewrite,
    notice: notices.join(" "),
    attachments,
    orchestration,
  });

  return {
    plan: finalPlan,
    jevResult,
    launchMode: requestedLaunchMode,
    usedRewrite,
    usedImagesForRewrite: usedRewrite && sawImages,
    rewriteFailure: usedRewrite ? null : rewriteFailure,
    translationBypassed: gate.destinationOnly === true,
    bypassReason: gate.destinationOnly ? gate.reason : undefined,
    judgedPlace,
    destinationJudged: Boolean(judgedPlace),
    autoQaRan,
    findings,
    cleanTitle,
    tabTitle,
    finalPrompt,
    stages,
    totalLatencyMs: Math.max(0, nowFn() - tStart),
  };
}
