// The local router and the first check for whether a rewrite is needed. Needs no key.
// Pure ES module (zero "herdr" or network calls, $0 cost). Inside Herdr's engine it answers within
// 100 ms for any text: `npm run test:engine` times it there.
//
// Reads an agent/model/effort/mode instruction only from the very start or very end of what the
// person typed (never from the middle of pasted material, never from a rewritten brief), decides
// whether messy prompts actually need translation before launch, and delegates to the exact same
// auth-aware, installed-harness-aware truth table as Jev.

import { decideRouteFromSignals } from "./jev-core.js";

/**
 * @typedef {import("./jev-core.js").RouteSignals} RouteSignals
 * @typedef {import("./jev-core.js").RouteOptions} RouteOptions
 */

/**
 * What the dialog knows about the text besides its words.
 * @typedef {{ hasImages?: boolean, attachmentCount?: number }} TextContext
 */

/**
 * The first and the last few words the person typed: the only places a setting is read from.
 * @typedef {{ start: string, end: string }} TypedEdges
 */

/** @param {number} v */
function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

/** @param {number} v */
function clampScore3(v) {
  return Math.max(0, Math.min(3, v));
}

/**
 * @param {string} text
 * @param {RegExp[]} patterns
 */
function countMatches(text, patterns) {
  let count = 0;
  for (const re of patterns) {
    if (re.test(text)) count += 1;
  }
  return count;
}

// Herdr's engine reads a text through a pattern about eighty times slower than Node does and stops
// a script after about half a second, and the dialog routes again whenever the text changes. So the
// router reads a bounded amount whatever its caller sends: of a long text the start and the end,
// where a typed ask sits around pasted material. The middle of a long paste is not read.
const READ_AT_EACH_END = 4 * 1024;

/** @param {unknown} value */
function readableText(value) {
  const text = String(value ?? "").trim();
  if (text.length <= 2 * READ_AT_EACH_END) return text;
  // A space joins the two ends, so the cut cannot glue two half words into one.
  return `${text.slice(0, READ_AT_EACH_END)} ${text.slice(1 - READ_AT_EACH_END)}`;
}

// No rule in this file asks about more than six lines, so counting stops there.
const LINE_COUNT_CAP = 6;

/** @param {string} text */
function countLines(text) {
  let lines = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    lines += 1;
    if (lines === LINE_COUNT_CAP) break;
  }
  return lines;
}

// Herdr's mod engine ships no internationalisation API, so nothing built in says where a word ends.
// Words are found with Unicode script classes, which count the same in every engine and version.
const IDEOGRAPHIC = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\u30FC\\u3005";
const ABUGIDA = "\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}";
const TOKEN_RE = new RegExp(`([${IDEOGRAPHIC}]+)|([${ABUGIDA}]+)|[^\\s${IDEOGRAPHIC}${ABUGIDA}]+`, "gu");
const HAS_ABUGIDA_RE = new RegExp(`[${ABUGIDA}]`, "u");

// Scripts written without spaces between words: a Chinese or Japanese word averages two characters,
// a Thai, Lao, Khmer or Burmese one four (their vowel and tone marks are characters of their own).
const IDEOGRAPHS_PER_WORD = 2;
const ABUGIDA_CHARS_PER_WORD = 4;

// Every size threshold in this file sits far below the word cap and a fourth ask adds nothing, so
// counting stops there and a megabyte paste costs no more than a page.
const WORD_COUNT_CAP = 200;
const ASK_COUNT_CAP = 4;
const CLAUSE_SCAN_CAP = 2000;

// Ends of sentences and clauses in Latin, CJK, Indic and Arabic punctuation. An ASCII mark only
// counts before a space, so "v1.2", "auth.ts" and "1,000" stay whole. A run of marks is tried once,
// from its first mark: trying again from each mark inside it made "....x" cost its length squared.
const CLAUSE_BREAK_RE =
  /(?<![.!?])[.!?]+(?=\s|$)|[,;](?=\s)|[\n\u3002\uFF01\uFF1F\uFF61\u2026\u0964\u0965\u061F\u06D4\uFF0C\u3001\uFF1B\u060C\u061B]+/;

/**
 * Counts words the way the text's own script delimits them. A whitespace split saw one "word" in a
 * whole Japanese or Chinese paragraph and sized it as a quick task (RT-06). Text in a script that
 * puts spaces between words is counted exactly as that split counted it.
 * @param {string} text
 * @param {number} [cap]
 */
function countWords(text, cap = WORD_COUNT_CAP) {
  let words = 0;
  // The one pattern is walked by hand. matchAll builds it again on every call, which in Herdr's
  // engine costs more than counting a short text and is paid once per clause when asks are counted.
  TOKEN_RE.lastIndex = 0;
  for (let match = TOKEN_RE.exec(text); match !== null; match = TOKEN_RE.exec(text)) {
    if (match[1]) words += Math.ceil(match[1].length / IDEOGRAPHS_PER_WORD);
    else if (match[2]) words += Math.ceil(match[2].length / ABUGIDA_CHARS_PER_WORD);
    else words += 1;
    if (words >= cap) return cap;
  }
  return words;
}

/**
 * Counts separate asks: sentences, and the comma-separated parts of one, with at least two words.
 * Thai-like scripts put a space between phrases where others put a comma.
 * @param {string} text
 */
function countAsks(text) {
  let asks = 0;
  for (const clause of text.split(CLAUSE_BREAK_RE, CLAUSE_SCAN_CAP)) {
    const phrases = HAS_ABUGIDA_RE.test(clause) ? clause.split(/\s+/, CLAUSE_SCAN_CAP) : [clause];
    for (const phrase of phrases) {
      if (countWords(phrase, 2) !== 2) continue;
      asks += 1;
      if (asks === ASK_COUNT_CAP) return asks;
    }
  }
  return asks;
}

// Explicit execution directives. `asked` reads "use codex", "with claude opus", "have gemini neon
// build...", "run in pi"; `addressed` reads the agent named first, as in "codex: add a retry".
const AGENT_DIRECTIVE_PATTERNS = [
  {
    harness: "claude",
    asked:
      /\b(?:use|with|via|ask|have|run(?:\s+this)?\s+(?:in|on|with)|route(?:\s+to)?|send(?:\s+to)?|switch(?:\s+to)?)\s+(?:claude(?:\s+code)?|opus|sonnet|haiku)\b/i,
    addressed: /^(?:claude|opus|sonnet|haiku)\s*[:,-]\s+/i,
  },
  {
    harness: "antigravity",
    asked:
      /\b(?:use|with|via|ask|have|run(?:\s+this)?\s+(?:in|on|with)|route(?:\s+to)?|send(?:\s+to)?|switch(?:\s+to)?)\s+(?:gemini(?:\s+4)?(?:\s+(?:neon|carbon|helium|hydrogen))?|antigravity|agy|neon|orchestrator(?:\s+(?:neon|carbon))?)\b/i,
    addressed: /^(?:gemini|antigravity|agy|neon)\s*[:,-]\s+/i,
  },
  {
    harness: "codex",
    asked:
      /\b(?:use|with|via|ask|have|run(?:\s+this)?\s+(?:in|on|with)|route(?:\s+to)?|send(?:\s+to)?|switch(?:\s+to)?)\s+(?:openai\s+)?(?:codex|gpt-5(?:\.\d+)?)\b/i,
    addressed: /^codex\s*[:,-]\s+/i,
  },
  {
    harness: "pi",
    asked:
      /\b(?:use|with|via|ask|have|run(?:\s+this)?\s+(?:in|on|with)|route(?:\s+to)?|send(?:\s+to)?|switch(?:\s+to)?)\s+pi\b/i,
    addressed: /^pi\s*[:,-]\s+/i,
  },
  {
    harness: "opencode",
    asked:
      /\b(?:use|with|via|ask|have|run(?:\s+this)?\s+(?:in|on|with)|route(?:\s+to)?|send(?:\s+to)?|switch(?:\s+to)?)\s+opencode\b/i,
    addressed: /^opencode\s*[:,-]\s+/i,
  },
];

// Subject-guard: if the agent word is directly governed by fix/debug/wire/configure/update/check,
// the user is talking ABOUT that agent's config rather than choosing it as the runner.
const AGENT_SUBJECT_GUARD =
  /\b(?:fix|debug|repair|configure|config|setup|set up|wire|integrate|update|upgrade|install|remove|check why|troubleshoot)\s+(?:my\s+|our\s+|the\s+)?(?:claude(?:\s+code)?|gemini|antigravity|agy|codex|pi|opencode)\b/i;
const AGENT_RUNNER_VERB_RE =
  /\b(?:use|via|ask|have|run(?:\s+this)?\s+(?:in|on|with)|route(?:\s+to)?|switch(?:\s+to)?)\s+/i;

const MODEL_DIRECTIVE_PATTERNS = [
  {
    model: "opus",
    re: /\b(?:use|with|via|on|in|ask|have)\s+(?:claude\s+)?opus\b|\bopus\s+(?:on|at)\s+(?:low|med|medium|high|xhigh|max)\b/i,
  },
  { model: "sonnet", re: /\b(?:use|with|via|on|in|ask|have)\s+(?:claude\s+)?sonnet\b/i },
  { model: "haiku", re: /\b(?:use|with|via|on|in|ask|have)\s+(?:claude\s+)?haiku\b/i },
  { model: "gemini-4-neon", re: /\b(?:use|with|via|on|in|ask|have)\s+(?:gemini(?:\s+4)?\s+)?neon\b/i },
  { model: "gemini-4-carbon", re: /\b(?:use|with|via|on|in|ask|have)\s+(?:gemini(?:\s+4)?\s+)?carbon\b/i },
  { model: "gemini-helium", re: /\b(?:use|with|via|on|in|ask|have)\s+(?:gemini\s+)?helium\b/i },
  { model: "gemini-4-hydrogen", re: /\b(?:use|with|via|on|in|ask|have)\s+(?:gemini(?:\s+4)?\s+)?hydrogen\b/i },
  { model: "gemini-pro-orchestrator-neon", re: /\b(?:use|with|via|on|in)\s+orchestrator\s*\(?\s*neon\s*\)?/i },
  { model: "gpt-5.4", re: /\b(?:use|with|via|on|in|ask|have)\s+(?:codex\s+)?gpt-5\.4\b/i },
];

const EFFORT_DIRECTIVE_PATTERNS = [
  {
    effort: "max",
    re: /\b(?:max(?:imum)?\s+effort|on\s+max\b|at\s+max\b|effort\s*[:=]\s*max\b|deepest\s+thinking)\b/i,
  },
  { effort: "xhigh", re: /\b(?:extra[\s-]?high|xhigh)\b(?:\s+effort)?|\bon\s+(?:extra[\s-]?high|xhigh)\b/i },
  { effort: "high", re: /\b(?:high\s+effort|(?:on|at)\s+high\b|effort\s*[:=]\s*high\b)\b/i },
  { effort: "medium", re: /\b(?:med(?:ium)?\s+effort|(?:on|at)\s+med(?:ium)?\b|effort\s*[:=]\s*med(?:ium)?\b)\b/i },
  { effort: "low", re: /\b(?:low\s+effort|(?:on|at)\s+low\b|effort\s*[:=]\s*low\b)\b/i },
];

// What kind of work a text describes: words and short phrases, each read as whole words in any
// letter case. A list in two parts counts a hit in each part, which is stronger evidence than two
// hits in one.
const KEYWORDS = {
  ui: [
    "ui|ux|frontend|front-end|css|tailwind|layout|modal|dialog|popover|sidebar|button|animation|responsive|theme|dark mode|light mode|svg|icon|component|react|svelte|vue|next.js|nextjs|gpui|swiftui|figma|design system|visual polish|typography",
    "pixel|spacing|padding|alignment|hover state|layout shift|drawer|dashboard|card|chart|graph|canvas",
  ],
  backend: [
    "api|backend|back-end|server|endpoint|database|sql|postgres|sqlite|redis|schema|migration|auth|oauth|jwt|webhook|queue|worker|daemon|socket|http|grpc|rpc|protocol|concurrency|mutex|race condition|deadlock|memory leak|compiler|parser|infra|docker|kubernetes|terraform|ci/cd|pipeline",
    "rate limit|cache|caching|transaction|index|query|streaming|proxy|firewall|ssh|systemd|launchd",
  ],
  testing: [
    "test|tests|unit test|integration test|e2e|end-to-end|playwright|vitest|jest|pytest|benchmark|harness|coverage|regression|verify|verification|audit|eval|evals|fixture|mock|assert",
  ],
  research: [
    "research|investigate|explore|compare|trade-off|tradeoff|evaluate|landscape|competitive|survey|audit|understand how|explain how|map out|why does|read the docs|first principles",
  ],
  multimodal: [
    "screenshot|image|images|png|jpg|jpeg|webp|svg|video|audio|voice|speech|whisper|tts|stt|ffmpeg|render|camera|thumbnail|crop|vision|multimodal|diagram|mockup",
  ],
  debugging: [
    "bug|fix|broken|crash|crashing|error|failing|fails|failed|flaky|hang|hanging|freeze|frozen|stuck|regression|stack trace|exception|traceback|panic|segfault|undefined|null pointer|500|404|403|401|timeout|not working|doesn't work|won't start",
  ],
  prose: [
    "write an email|draft an email|blog post|newsletter|essay|cover letter|marketing copy|landing page copy|tweet|linkedin post|press release|memo to|apology email|thank you note|announcement",
  ],
  // What the work looks like, whoever wrote it down: read anywhere, in typed text and brief alike.
  parallel: ["in parallel|parallel workstreams"],
  ambiguity: [
    "first principles|design|architect|architecture|rethink|brainstorm|figure out|not sure|rough idea|explore options|trade-offs|tradeoffs|from scratch|greenfield|v2|overhaul|strategy|somehow|sort of|maybe we|make it better|clean this up",
  ],
  planExecute: [
    "migrate|migration|staged|refactor|upgrade|convert|port|rewrite|phased|plan and implement|plan then build|end-to-end",
  ],
  quick: [
    "typo|one-line|oneline|quick question|what is|what does|where is|rename|bump version|remove unused|format|lint|small tweak|minor tweak|fix spelling",
  ],
  deep: [
    "race condition|deadlock|distributed|crdt|consensus|cryptograph|security audit|zero-trust|zerotrust|adversarial|invariant|compiler|state machine|memory safety|lock-free|consistency|edge cases|subtle bug|root cause",
  ],
};

// Phrases whose words may stand any whitespace apart cannot be looked up, so these stay patterns.
const SPACED_PARALLEL_PATTERNS = [
  /\b(frontend\s+(?:and|\+|&)\s+backend|backend\s+(?:and|\+|&)\s+frontend|api\s+(?:and|\+|&)\s+ui|migrations?\s+(?:and|\+|&)\s+api)\b/i,
  /\b(across\s+(?:multiple|all|several)\s+(?:modules|services|repos|packages|subsystems))\b/i,
];
const STEP_BY_STEP_RE = /\bstep[\s-]by[\s-]step\b/i;

const TEAM_LEAD_MODE_RE = /\b(team lead|spawn sub-?agents?|parallel agents?)\b/i;
const ORCHESTRATOR_MODE_RE = /\b(orchestrator\s+mode|planner[\s+]executor|use\s+orchestrator)\b/i;
// Softer words for the same wish: they ask for several workers without naming the mode.
const TEAM_WORDS_RE = /\b(sub-?agents?|team lead|fan out|multiple agents|multi-agent|specialist workers)\b/i;

// Herdr's engine runs a pattern over a text about eighty times slower than Node does, and one
// pattern per list was seventeen walks over the text. The text is cut into words once instead,
// and each word is looked up here among the phrases that start with it.
const WORD_RE = /[a-z0-9_]+/g;
const WORD_CHAR_RE = /[a-z0-9_]/;
const PHRASES_BY_FIRST_WORD = new Map();
for (const [list, parts] of Object.entries(KEYWORDS)) {
  parts.forEach((part, partIndex) => {
    for (const phrase of part.split("|")) {
      const firstWord = phrase.match(WORD_RE)[0];
      if (!PHRASES_BY_FIRST_WORD.has(firstWord)) PHRASES_BY_FIRST_WORD.set(firstWord, []);
      PHRASES_BY_FIRST_WORD.get(firstWord).push({ phrase, part: `${list} ${partIndex}` });
    }
  });
}

/**
 * For each keyword list, how many of its parts have a word or phrase in the text.
 * @param {string} text
 */
function countKeywordHits(text) {
  const lower = text.toLowerCase();
  const partsHit = new Set();
  for (const { 0: word, index } of lower.matchAll(WORD_RE)) {
    const phrases = PHRASES_BY_FIRST_WORD.get(word);
    if (!phrases) continue;
    for (const { phrase, part } of phrases) {
      // A phrase counts only as whole words: its last word must end where the phrase does.
      if (lower.startsWith(phrase, index) && !WORD_CHAR_RE.test(lower.charAt(index + phrase.length)))
        partsHit.add(part);
    }
  }
  return Object.fromEntries(
    Object.entries(KEYWORDS).map(([list, parts]) => [
      list,
      parts.filter((_, k) => partsHit.has(`${list} ${k}`)).length,
    ]),
  );
}

// Signals that a prompt is already a pasted stack trace / error dump or structured spec
// (auto-skip translation so we never waste seconds paraphrasing an error trace).
//
// These run on whatever was pasted, so each is written to read a megabyte in the time a megabyte
// takes: none may look again at the same stretch of text from every line, list item or word in it.
//
// An indented frame is found at its "at" or "File" and the indent is checked backwards from there.
// Looking forwards from every line start reread a run of blank lines once per line. The place a
// frame names sits on the frame's own line, so an unclosed bracket is not chased to the end.
const STACK_TRACE_RE =
  /(?:\b(?:TypeError|ReferenceError|SyntaxError|RangeError|AssertionError|Traceback \(most recent call last\)|panic:|SIGSEGV|UnhandledPromiseRejection|ERR_[A-Z_]+)\b|at(?<=^\s+at)\s+\S+\s+\([^)\n\r\u2028\u2029]+:\d+:\d+\)|File(?<=^\s+File) "[^"]+", line \d+)/m;

const HEADING_OR_CHECKLIST_RE = /(?:^#{1,3}\s+\S|^[-*]\s+\[[ xX]\]\s+)/m;

// A numbered list: an item 1 that starts a line and an item 2 that starts a later one. [^\S\n] is
// whitespace that stays on the line.
const LIST_ITEM_ONE_RE = /\n[^\S\n]*1\.\s[\s\S]/;
const LIST_ITEM_TWO_RE = /\n[^\S\n]*2\.\s/;

/**
 * True for markdown headings, checklists and numbered lists.
 * @param {string} text
 */
function isStructuredSpec(text) {
  if (HEADING_OR_CHECKLIST_RE.test(text)) return true;
  // Item 2 is looked for once, after the first item 1. One pattern spanning both looked for it
  // again from every item 1 in the text.
  const itemOne = LIST_ITEM_ONE_RE.exec(text);
  return itemOne !== null && LIST_ITEM_TWO_RE.test(text.slice(itemOne.index + itemOne[0].length));
}

// A file name is read from its first character only: starting again at every hyphen inside it made
// a long hyphenated run cost its length squared.
const FILE_OR_SYMBOL_RE =
  /(?:`[^`]+`|(?<![\w-])-*\w[\w-]*\.(?:ts|tsx|js|mjs|jsx|py|rs|go|swift|json|md|sql|sh|css|html)\b)/;

/**
 * Deterministic local translation pre-gate: decides whether running the Flagship Translator
 * adds real value or should be bypassed.
 * @param {unknown} rawPrompt
 * @param {Pick<RouteSignals, "ambiguity" | "scope" | "parallel" | "planExecuteLoop">} signals
 */
export function detectNeedsTranslationLocally(rawPrompt, signals) {
  const text = readableText(rawPrompt);
  if (!text) return { needsTranslation: false, p: 0.05, reason: "empty" };

  const wordCount = countWords(text);
  const lineCount = countLines(text);

  // 1. Pasted stack trace / error log: skip translation unless buried in long messy prose.
  if (STACK_TRACE_RE.test(text) && signals.ambiguity < 0.55) {
    return { needsTranslation: false, p: 0.14, reason: "stack_trace" };
  }

  // 2. Already well-structured markdown spec with headings/checklists + concrete files/code.
  const structured = isStructuredSpec(text);
  if (structured && (FILE_OR_SYMBOL_RE.test(text) || text.includes("```"))) {
    return { needsTranslation: false, p: 0.2, reason: "already_structured" };
  }

  // 3. Tiny crisp localized fix or simple lookup.
  if (signals.scope < 0.75 && signals.ambiguity < 0.45 && wordCount <= 28) {
    return { needsTranslation: false, p: 0.16, reason: "crisp_short" };
  }

  // 4. Short concrete single-file command mentioning an exact file/symbol with low ambiguity.
  if (wordCount <= 18 && FILE_OR_SYMBOL_RE.test(text) && signals.ambiguity < 0.45 && signals.scope < 1.2) {
    return { needsTranslation: false, p: 0.28, reason: "concrete_single_action" };
  }

  // 5. Messy / unstructured brain dump, broad architectural ask, or multi-track request.
  const isUnstructuredWall = wordCount >= 26 && lineCount <= 2 && !structured;
  const isComplexOrVague =
    signals.ambiguity >= 0.52 || signals.scope >= 1.35 || signals.parallel >= 0.7 || signals.planExecuteLoop >= 0.7;

  if (isUnstructuredWall || isComplexOrVague) {
    const p = clamp01(
      0.62 +
        (isUnstructuredWall ? 0.16 : 0) +
        (signals.ambiguity >= 0.7 ? 0.14 : 0) +
        (signals.scope >= 1.7 ? 0.08 : 0),
    );
    return {
      needsTranslation: true,
      p,
      reason: isUnstructuredWall ? "unstructured_brain_dump" : "ambiguous_or_multi_part",
    };
  }

  // Medium-length plain request without explicit structure -> benefit from brief translation.
  if (wordCount >= 16) {
    return { needsTranslation: true, p: 0.64, reason: "medium_unstructured" };
  }

  return { needsTranslation: false, p: 0.35, reason: "concise_direct" };
}

// D13: a setting word steers only as a short instruction at the very start or very end of what the
// person typed. Anywhere else it is the subject of the request or part of pasted material.
const EDGE_WORDS = 6;
const EDGE_WORD_MAX_CHARS = 40;
const EDGE_REACH = EDGE_WORDS * (EDGE_WORD_MAX_CHARS + 1);

// D28: a rewritten brief is a model's words. It has no typed edges, so it can never name a setting.
const NO_TYPED_EDGES = Object.freeze({ start: "", end: "" });

/**
 * The first and the last few words of the text. A wall of unspaced text is not a word and ends an edge.
 * @param {string} text
 * @returns {TypedEdges}
 */
function typedEdges(text) {
  const head = text.slice(0, EDGE_REACH).split(/\s+/);
  const tail = text.slice(-EDGE_REACH).split(/\s+/);
  if (text.length > EDGE_REACH) {
    // The slices were cut mid-word at their inner ends.
    head.pop();
    tail.shift();
  }
  /** @param {string} word */
  const isWall = (word) => word.length > EDGE_WORD_MAX_CHARS;
  const firstWall = head.findIndex(isWall);
  const lastWall = tail.findLastIndex(isWall);
  return {
    start: head.slice(0, firstWall < 0 ? EDGE_WORDS : Math.min(firstWall, EDGE_WORDS)).join(" "),
    end: tail
      .slice(lastWall + 1)
      .slice(-EDGE_WORDS)
      .join(" "),
  };
}

/**
 * @param {unknown} rawPrompt
 * @param {TextContext} [options]
 */
export function extractLocalSignals(rawPrompt, options) {
  const text = readableText(rawPrompt);
  return readSignals(text, options, typedEdges(text));
}

/**
 * The agent, model and effort a person asked for in words, read from the edges of the text.
 * @param {TypedEdges} edges
 * @param {(re: RegExp) => boolean} atAnEdge
 */
function readTypedDirectives(edges, atAnEdge) {
  // 1. Explicit agent & model mentions (subject-guarded).
  let requestedAgent = null;
  let namesAgent = 0.05;
  const requestedModel = MODEL_DIRECTIVE_PATTERNS.find((entry) => atAnEdge(entry.re))?.model ?? null;

  // An agent word governed by fix/debug/configure is the subject of the request, not its runner.
  const isOnlySubject = atAnEdge(AGENT_SUBJECT_GUARD) && !atAnEdge(AGENT_RUNNER_VERB_RE);
  if (!isOnlySubject) {
    const named = AGENT_DIRECTIVE_PATTERNS.find((entry) => entry.addressed.test(edges.start) || atAnEdge(entry.asked));
    if (named) {
      requestedAgent = named.harness;
      namesAgent = 0.92;
    }
  }

  if (!requestedAgent && requestedModel) {
    if (["opus", "sonnet", "haiku"].includes(requestedModel)) requestedAgent = "claude";
    else if (requestedModel.startsWith("gemini-")) requestedAgent = "antigravity";
    else if (requestedModel.startsWith("gpt-")) requestedAgent = "codex";
    if (requestedAgent) namesAgent = 0.9;
  }

  // 2. Explicit effort mentions.
  const requestedEffort = EFFORT_DIRECTIVE_PATTERNS.find((entry) => atAnEdge(entry.re))?.effort ?? null;
  return { requestedAgent, namesAgent, requestedModel, requestedEffort };
}

/**
 * The setting words the person typed, and nothing else about the text: what a caller that routes
 * from Jev's answers hands to the routing table, so that a typed word outranks anything learned
 * with Jev on as it does with Jev off (W3). A short read of the two edges, whatever the length.
 * @param {unknown} rawPrompt
 * @returns {import("./jev-core.js").TypedSettings}
 */
export function readTypedSettings(rawPrompt) {
  const edges = typedEdges(readableText(rawPrompt));
  const typed = readTypedDirectives(edges, (re) => re.test(edges.start) || re.test(edges.end));
  return { harness: typed.requestedAgent, model: typed.requestedModel, effort: typed.requestedEffort };
}

/**
 * @param {string} text
 * @param {TextContext} context
 * @param {TypedEdges} edges
 * @returns {RouteSignals}
 */
function readSignals(text, { hasImages = false, attachmentCount = 0 } = {}, edges) {
  /** @param {RegExp} re */
  const atAnEdge = (re) => re.test(edges.start) || re.test(edges.end);
  const wordCount = countWords(text);
  const lineCount = countLines(text);
  const numberedBullets = (text.match(/(?:^|\n)[^\S\n]*(?:\d+[.)]|[-*])\s+/g) || []).length;

  // 1-2. Explicit agent, model and effort mentions.
  const { requestedAgent, namesAgent, requestedModel, requestedEffort } = readTypedDirectives(edges, atAnEdge);
  const namesEffort = requestedEffort ? 0.92 : 0.05;

  // 3. Explicit mode cues.
  let explicitMode = null;
  if (atAnEdge(TEAM_LEAD_MODE_RE)) {
    explicitMode = "team_lead";
  } else if (atAnEdge(ORCHESTRATOR_MODE_RE)) {
    explicitMode = "orchestrator";
  }

  // 4. Domain scores (0..1 calibrated approximations matching Jev Noul scale).
  const hits = countKeywordHits(text);
  const uiHits = hits.ui;
  const backendHits = hits.backend;
  const testHits = hits.testing;
  const researchHits = hits.research;
  const mediaHits = hits.multimodal;
  const debugHits = hits.debugging;
  const proseHits = hits.prose;
  const parallelHits = hits.parallel + countMatches(text, SPACED_PARALLEL_PATTERNS) + (atAnEdge(TEAM_WORDS_RE) ? 1 : 0);
  const ambiguityHits = hits.ambiguity;
  const planExecHits = hits.planExecute + (STEP_BY_STEP_RE.test(text) ? 1 : 0);
  const quickHits = hits.quick;
  const deepHits = hits.deep;

  const uiFrontend = clamp01(uiHits >= 2 ? 0.88 : uiHits === 1 ? 0.78 : 0.08);
  const backendSystems = clamp01(backendHits >= 2 ? 0.88 : backendHits === 1 ? 0.78 : 0.08);
  const testing = clamp01(testHits >= 1 ? 0.84 : 0.08);
  const research = clamp01(researchHits >= 1 ? 0.8 : 0.1);
  const multimodal = clamp01(hasImages ? 0.92 : mediaHits >= 1 ? 0.82 : 0.06);
  const debugging = clamp01(debugHits >= 1 ? 0.84 : 0.08);

  const techHits = uiHits + backendHits + testHits + debugHits + planExecHits + deepHits + (text.includes("`") ? 1 : 0);
  const isTechnical = clamp01(proseHits > 0 && techHits === 0 ? 0.15 : techHits > 0 || wordCount > 0 ? 0.9 : 0.5);

  const activeDomains =
    (uiFrontend > 0.7 ? 1 : 0) +
    (backendSystems > 0.7 ? 1 : 0) +
    (testing > 0.7 ? 1 : 0) +
    (research > 0.7 ? 1 : 0) +
    (multimodal > 0.7 ? 1 : 0);

  // 5. Scope (0..3) & Reasoning Depth (0..3).
  let scope = 1.0;
  if (quickHits > 0 && wordCount <= 22 && numberedBullets === 0 && activeDomains <= 1) {
    scope = 0.35;
  } else {
    // The keyword lists are English, so a request in another language shows its size only in its
    // shape: a short text that lists several asks is sized like a long one. Never larger, so the
    // commas in a pasted document cannot raise what its length already gave it.
    const length = Math.min(0.85, wordCount / 85);
    const namedAsks = Math.min(0.65, numberedBullets * 0.22) + Math.min(0.65, Math.max(0, activeDomains - 1) * 0.35);
    // Asks can only lift a text that its length has not already sized to the cap.
    const writtenAsks = length < 0.85 ? Math.min(0.65, Math.max(0, countAsks(text) - 1) * 0.22) : 0;
    scope =
      0.7 +
      Math.max(length + namedAsks, Math.min(0.85, length + writtenAsks)) +
      (parallelHits > 0 ? 0.45 : 0) +
      (planExecHits > 0 ? 0.35 : 0) +
      (attachmentCount >= 2 ? 0.2 : 0) -
      (quickHits > 0 ? 0.45 : 0);
  }
  scope = clampScore3(scope);

  let depth = 1.0;
  if (quickHits > 0 && deepHits === 0 && wordCount <= 22) {
    depth = 0.35;
  } else {
    depth =
      0.75 +
      (deepHits > 0 ? 1.05 : 0) +
      (ambiguityHits > 0 ? 0.55 : 0) +
      (debugging > 0.7 && backendSystems > 0.7 ? 0.55 : 0) +
      (research > 0.7 ? 0.3 : 0) +
      Math.min(0.5, wordCount / 140) +
      (lineCount >= 6 ? 0.2 : 0) -
      (quickHits > 0 ? 0.45 : 0);
  }
  depth = clampScore3(depth);

  const parallel = clamp01(
    parallelHits > 0
      ? 0.88
      : activeDomains >= 3 && scope >= 1.8
        ? 0.78
        : numberedBullets >= 3 && activeDomains >= 2 && scope >= 1.7
          ? 0.75
          : 0.15,
  );

  const ambiguity = clamp01(
    ambiguityHits > 0 ? 0.82 : quickHits > 0 ? 0.12 : wordCount < 14 && techHits > 0 && debugHits === 0 ? 0.52 : 0.22,
  );

  const planExecuteLoop = clamp01(
    planExecHits > 0 && parallel < 0.7 ? 0.84 : numberedBullets >= 2 && parallel < 0.7 && scope >= 1.4 ? 0.74 : 0.18,
  );

  // 6. Archetype classification.
  let archetype = "targeted_code_change";
  let archetypeProb = 0.72;
  if (scope < 0.7 && quickHits > 0) {
    archetype = "quick_fix_or_lookup";
    archetypeProb = 0.86;
  } else if (parallel > 0.7 || (activeDomains >= 2 && scope >= 2.0)) {
    archetype = "architecture_or_fullstack_build";
    archetypeProb = 0.82;
  } else if (debugging > 0.7 && (backendSystems > 0.7 || deepHits > 0)) {
    archetype = "deep_debugging_or_systems";
    archetypeProb = 0.82;
  } else if (uiFrontend > 0.7 && backendSystems < 0.7) {
    archetype = "ui_ux_or_frontend_build";
    archetypeProb = 0.84;
  }

  const baseSignals = {
    namesAgent,
    requestedAgent,
    requestedAgentProb: requestedAgent ? 0.92 : 0,
    requestedModel,
    namesEffort,
    requestedEffort,
    requestedEffortProb: requestedEffort ? 0.92 : 0,
    explicitMode,
    isTechnical,
    archetype,
    archetypeProb,
    uiFrontend,
    backendSystems,
    testing,
    research,
    multimodal,
    debugging,
    parallel,
    ambiguity,
    planExecuteLoop,
    scope,
    scopePeak: Math.round(scope),
    scopeBimodal: false,
    depth,
    depthPeak: Math.round(depth),
    depthBimodal: false,
  };

  const gate = detectNeedsTranslationLocally(text, baseSignals);
  return {
    ...baseSignals,
    needsTranslation: gate.p,
    translationGateReason: gate.reason,
  };
}

/**
 * Merges raw prompt signals with post-translation brief signals WITHOUT letting a structured
 * rewrite artificially inflate scope/depth/parallelism beyond the user's true original request.
 * @param {RouteSignals} rawSignals
 * @param {RouteSignals} briefSignals
 * @returns {RouteSignals}
 */
function mergeRawAndBriefSignals(rawSignals, briefSignals) {
  return {
    ...rawSignals,
    // Domain clarification from the translated brief (helps when a voice dump omitted tech terms).
    uiFrontend: Math.max(rawSignals.uiFrontend, briefSignals.uiFrontend * 0.92),
    backendSystems: Math.max(rawSignals.backendSystems, briefSignals.backendSystems * 0.92),
    testing: Math.max(rawSignals.testing, briefSignals.testing * 0.9),
    research: Math.max(rawSignals.research, briefSignals.research * 0.9),
    multimodal: Math.max(rawSignals.multimodal, briefSignals.multimodal * 0.95),
    debugging: Math.max(rawSignals.debugging, briefSignals.debugging * 0.92),
    // Anti-inflation guard: anchor scope, depth, and parallel strictly near rawSignals!
    scope: clampScore3(Math.min(rawSignals.scope + 0.45, Math.max(rawSignals.scope, briefSignals.scope))),
    depth: clampScore3(Math.min(rawSignals.depth + 0.45, Math.max(rawSignals.depth, briefSignals.depth))),
    parallel: clamp01(Math.min(rawSignals.parallel + 0.3, Math.max(rawSignals.parallel, briefSignals.parallel * 0.85))),
    planExecuteLoop: clamp01(
      Math.min(
        rawSignals.planExecuteLoop + 0.35,
        Math.max(rawSignals.planExecuteLoop, briefSignals.planExecuteLoop * 0.9),
      ),
    ),
  };
}

/**
 * Local entry point: routes any prompt with zero API keys or network calls.
 * @param {unknown} rawPrompt
 * @param {RouteOptions & TextContext & { rewrittenBrief?: string }} [options]
 */
export function routeLocally(
  rawPrompt,
  {
    rewrittenBrief = "",
    hasImages = false,
    attachmentCount = 0,
    overrides = {},
    availableHarnesses = null,
    authMap = {},
    authBypass = false,
    extraModels = [],
    discoveredModels = [],
    slots = {},
    degradedFromJev = false,
    degradedReason = null,
    degradedLabel = null,
    postTranslation = false,
    learned = null,
    quota = null,
  } = {},
) {
  const t0 = Date.now();
  const rawSignals = extractLocalSignals(rawPrompt, { hasImages, attachmentCount });
  const cleanBrief = readableText(rewrittenBrief);
  const signals = cleanBrief
    ? mergeRawAndBriefSignals(rawSignals, readSignals(cleanBrief, { hasImages, attachmentCount }, NO_TYPED_EDGES))
    : rawSignals;
  const latencyMs = Math.max(0, Date.now() - t0);
  return decideRouteFromSignals(signals, {
    tier: "local",
    overrides,
    availableHarnesses,
    authMap,
    authBypass,
    extraModels,
    discoveredModels,
    slots,
    latencyMs,
    degradedFromJev,
    degradedReason,
    degradedLabel,
    postTranslation: Boolean(postTranslation || cleanBrief),
    quota,
    learned,
  });
}
