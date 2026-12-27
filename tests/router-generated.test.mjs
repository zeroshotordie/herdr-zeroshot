// Generated-input tests for the offline router. The dialog runs it again whenever the text changes,
// on whatever a person types or pastes, so for any text at all it must: never throw, only ever pick
// from the known agents, models, efforts and modes, give the same answer for the same text, and
// take time that grows no faster than the text does.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const catalog = await importMod("catalog.js");
const local = await importMod("router-local.js");

const install = (...keys) =>
  catalog.resolveAvailableHarnesses(keys.map((key) => ({ key, name: key, run: [key], installed: true })));
const INSTALLS = [
  install("claude", "antigravity", "codex", "pi"),
  install("claude"),
  install("antigravity"),
  install("codex"),
  install("pi"),
  install("opencode"),
  null,
];

const MODES = ["single", "orchestrator", "team_lead"];
const GATE_REASONS = [
  "empty",
  "stack_trace",
  "already_structured",
  "crisp_short",
  "concrete_single_action",
  "unstructured_brain_dump",
  "ambiguous_or_multi_part",
  "medium_unstructured",
  "concise_direct",
];
const ARCHETYPES = [
  "targeted_code_change",
  "quick_fix_or_lookup",
  "architecture_or_fullstack_build",
  "deep_debugging_or_systems",
  "ui_ux_or_frontend_build",
];
const UNIT_SIGNALS = [
  "namesAgent",
  "namesEffort",
  "isTechnical",
  "uiFrontend",
  "backendSystems",
  "testing",
  "research",
  "multimodal",
  "debugging",
  "parallel",
  "ambiguity",
  "planExecuteLoop",
  "needsTranslation",
];

// A small seeded generator, so a failing case can be reproduced from the number in its message.
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

// Pieces chosen to reach every branch of the router: its own keywords and setting words, list and
// stack-trace shapes, and the characters that break naive text handling.
const PIECES = [
  ..."abcxyzAZ019 \t\n\r.,;:!?()[]{}<>#*-_=+/\\|'\"`~@$%^&",
  " ",
  "  ",
  "\n",
  "\n\n",
  "\r\n",
  "\t",
  "\u00a0",
  "\u2028",
  "\u2029",
  "\u3000",
  "\u200b",
  "\ufeff",
  "\u200d",
  "\u0000",
  "\u0007",
  "\u001b[31m",
  "\u007f",
  "\u202e",
  "\u202c",
  "\u200f",
  "\u061c",
  "\ud800",
  "\udfff",
  "\ud83d",
  "\ude00",
  "e\u0301",
  "a\u0300\u0301\u0302\u0303",
  "\u0e01\u0e34\u0e48",
  "\u0301\u0301\u0301",
  "🙂",
  "🚀🔥",
  "👨‍👩‍👧‍👦",
  "🇯🇵",
  "✨",
  "決済",
  "サービス",
  "を移行し",
  "、",
  "。",
  "数据库",
  "，",
  "迁移",
  "결제",
  "서비스를",
  "แยก",
  "บริการ",
  "ฐานข้อมูล",
  "أعد",
  "تصميم",
  "،",
  "עברית",
  "शब्द",
  "।",
  "слово",
  "fix",
  "typo",
  "rename",
  "what is",
  "bug",
  "crash",
  "error",
  "test",
  "tests",
  "api",
  "database",
  "frontend",
  "backend",
  "css",
  "screenshot",
  "architecture",
  "refactor",
  "migrate",
  "design",
  "race condition",
  "in parallel",
  "team lead",
  "sub-agents",
  "multi-agent",
  "orchestrator mode",
  "planner executor",
  "use orchestrator",
  "use",
  "with",
  "ask",
  "have",
  "codex",
  "claude",
  "opus",
  "sonnet",
  "haiku",
  "gemini",
  "neon",
  "pi",
  "opencode",
  "gpt-5.4",
  "max effort",
  "xhigh",
  "on high",
  "at low",
  "effort: max",
  "effort=medium",
  "deepest thinking",
  "use codex",
  "with claude opus",
  "have gemini neon",
  "codex:",
  "opus,",
  "1. ",
  "2. ",
  "1) ",
  "- ",
  "* ",
  "- [ ] ",
  "- [x] ",
  "# ",
  "## ",
  "### ",
  "```",
  "`x`",
  "auth.ts",
  "README.md",
  "TypeError",
  "Traceback (most recent call last)",
  "panic:",
  "ERR_FOO_BAR",
  "    at f (a.js:1:2)\n",
  '  File "a.py", line 3\n',
  "write an email",
  "blog post",
  "--dangerously-skip-permissions",
  "--effort",
  "$(id)",
  "';--",
  "../../",
  '{"mode":"team_lead"}',
];

function randomText(random, maxPieces) {
  const count = Math.floor(random() * random() * maxPieces);
  let text = "";
  for (let i = 0; i < count; i += 1) {
    const piece = PIECES[Math.floor(random() * PIECES.length)];
    text += random() < 0.08 ? piece.repeat(1 + Math.floor(random() * 40)) : piece;
    if (random() < 0.3) text += " ";
  }
  return text;
}

const FIXED_INPUTS = [
  "",
  " ",
  "\n",
  "\t",
  "\r\n",
  "\u00a0",
  "\u2028",
  "\u2029",
  "\u3000",
  "\u200b",
  "\ufeff",
  " \t\n\r\u00a0\u2028\u3000 ",
  "a",
  "?",
  "1",
  "-",
  "#",
  "`",
  ".",
  "🙂",
  "決",
  "ก",
  "ع",
  "\u0301",
  "\u0000",
  "\ud800",
  "\udc00",
  "\ud800\ud800",
  "🙂".repeat(50),
  "🚀 🔥 ✨ 💅",
  "\u0000".repeat(40),
  "fix bug\u0000 --dangerously-skip-permissions",
  "\u202egnp.exe rename this file\u202c",
  "\u061c\u200f RTL marks at start: fix the parser",
  "أعد تصميم نظام المصادقة بالكامل مع ترحيل قاعدة البيانات",
  "שלום עולם תקן את הבאג בבקשה",
  `a${"\u0301".repeat(500)}`,
  "\ud800 lone surrogate \udfff in text",
  "zero\u200bwidth\u200djoiner\ufeffbom text fix the bug",
  "- ".repeat(300),
  "1. ".repeat(300),
  "1.\n".repeat(300),
  "#\n".repeat(300),
  "`".repeat(301),
  "``".repeat(200),
  `${"\n".repeat(500)}x${"\n".repeat(500)}`,
  `x${" ".repeat(2000)}y`,
  "use ".repeat(200),
  "effort : ".repeat(200),
  `${"a-".repeat(400)}a.zzz`,
  "   at ".repeat(300),
  "   at f (".repeat(200),
  '  File "'.repeat(200),
];

function assertKnownRoute(plan, harnesses, where) {
  const installed = (harnesses ?? catalog.resolveAvailableHarnesses(null)).map((h) => h.id);
  assert.equal(plan.tier, "local", where);
  assert.equal(MODES.includes(plan.mode), true, `${where}: mode ${plan.mode}`);
  assert.equal(installed.includes(plan.harness), true, `${where}: agent ${plan.harness}`);
  assert.equal(plan.model.harness, plan.harness, `${where}: model ${plan.model.id} of another agent`);
  assert.equal(catalog.MODELS.includes(plan.model), true, `${where}: model ${plan.model.id}`);
  if (plan.model.efforts.length === 0) assert.equal(plan.effort, null, `${where}: effort on a model with none`);
  else assert.equal(plan.model.efforts.includes(plan.effort), true, `${where}: effort ${plan.effort}`);
  assert.equal(catalog.EFFORT_ORDER.includes(plan.effort) || plan.effort === null, true, where);
  assert.equal(
    plan.mode === "team_lead" ? plan.subAgentCount >= 2 && plan.subAgentCount <= 5 : plan.subAgentCount === 0,
    true,
    where,
  );
  assert.equal(plan.teamRoles.length, plan.subAgentCount, where);

  const signals = plan.signals;
  for (const key of UNIT_SIGNALS) {
    assert.equal(signals[key] >= 0 && signals[key] <= 1, true, `${where}: ${key}=${signals[key]}`);
  }
  for (const key of ["scope", "depth"]) {
    assert.equal(signals[key] >= 0 && signals[key] <= 3, true, `${where}: ${key}=${signals[key]}`);
  }
  assert.equal(ARCHETYPES.includes(signals.archetype), true, `${where}: archetype ${signals.archetype}`);
  assert.equal(
    GATE_REASONS.includes(signals.translationGateReason),
    true,
    `${where}: ${signals.translationGateReason}`,
  );
  for (const key of ["requestedAgent", "requestedModel", "requestedEffort", "explicitMode"]) {
    assert.equal(signals[key] === null || typeof signals[key] === "string", true, `${where}: ${key}`);
  }
}

function assertKnownGate(verdict, where) {
  assert.equal(typeof verdict.needsTranslation, "boolean", where);
  assert.equal(verdict.p >= 0 && verdict.p <= 1, true, `${where}: p=${verdict.p}`);
  assert.equal(GATE_REASONS.includes(verdict.reason), true, `${where}: reason ${verdict.reason}`);
}

// Everything in a plan except the stopwatch reading.
const comparable = (plan) => ({ ...plan, jevMeta: { ...plan.jevMeta, latencyMs: 0 } });

function checkOne(text, random, where) {
  const harnesses = INSTALLS[Math.floor(random() * INSTALLS.length)];
  const options = {
    availableHarnesses: harnesses,
    hasImages: random() < 0.1,
    attachmentCount: Math.floor(random() * 4),
    rewrittenBrief: random() < 0.25 ? randomText(random, 40) : "",
  };
  const plan = local.routeLocally(text, options);
  assertKnownRoute(plan, harnesses, where);
  assertKnownGate(local.detectNeedsTranslationLocally(text, local.extractLocalSignals(text)), where);
  assert.deepEqual(comparable(local.routeLocally(text, options)), comparable(plan), `${where}: not the same twice`);
}

test("Any short text: known route, known gate verdict, same answer twice", () => {
  const seed = 20261227;
  const random = seeded(seed);
  for (let i = 0; i < 4000; i += 1) {
    const text = randomText(random, 60);
    checkOne(text, random, `seed ${seed} case ${i} ${JSON.stringify(text.slice(0, 80))}`);
  }
});

test("Any longer text: known route, known gate verdict, same answer twice", () => {
  const seed = 6012;
  const random = seeded(seed);
  for (let i = 0; i < 300; i += 1) {
    const text = randomText(random, 2500);
    checkOne(text, random, `seed ${seed} case ${i} (${text.length} chars)`);
  }
});

test("Empty, one character, whitespace kinds, emoji, right-to-left, combining marks, lone surrogates, NUL", () => {
  const random = seeded(7);
  FIXED_INPUTS.forEach((text, index) => {
    checkOne(text, random, `fixed input ${index} ${JSON.stringify(text.slice(0, 40))}`);
  });
});

test("Values that are not text are routed as their text form, never thrown on", () => {
  const random = seeded(11);
  for (const value of [
    null,
    undefined,
    0,
    42,
    -1.5,
    NaN,
    true,
    false,
    10n,
    [],
    ["fix", "typo"],
    {},
    { a: 1 },
    new Date(0),
    /x/,
  ]) {
    assert.doesNotThrow(() => checkOne(value, random, `value ${String(value)}`));
    assert.doesNotThrow(() => local.routeLocally("fix the typo", { rewrittenBrief: value }));
  }
});

// ---- Time ----
//
// Each shape below is grown to 1 KB, 8 KB (the most the router reads), 64 KB (the most a caller
// sends) and 1 MB. Node gets 10 ms for any of them, best of three. That is generous for Node,
// where one pass over 8 KB takes well under a millisecond, and it has to be tight: Herdr's engine
// is about eighty times slower and stops a script after half a second, so a pattern that rereads
// the text and still looks quick here is cut off there. Before these patterns were rewritten the
// slowest shapes took 340 ms at 8 KB in Node. `npm run test:engine` times the slowest shapes in the
// engine itself where Herdr is installed; this file is the check that runs everywhere.
const SIZES_KB = [1, 8, 64, 1024];
const BUDGET_MS = 10;

const repeatTo = (unit) => (length) => unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
const SHAPES = {
  "English prose": repeatTo("the quick brown fox jumps over the lazy dog. "),
  "Japanese prose": repeatTo("決済サービス全体をマイクロサービスに分割し、"),
  "Thai prose": repeatTo("แยกบริการชำระเงินทั้งหมด ย้ายฐานข้อมูล "),
  "Arabic prose": repeatTo("أعد تصميم نظام المصادقة، "),
  "keyword soup": repeatTo("fix typo architecture in parallel team lead refactor api frontend tests "),
  "one unbroken token": repeatTo("x"),
  digits: repeatTo("1"),
  emoji: repeatTo("🚀🔥"),
  "combining marks": (length) => `a${"\u0301".repeat(length)}`,
  "lone surrogates": repeatTo("\ud800"),
  NUL: repeatTo("\u0000"),
  "right-to-left marks": repeatTo("\u202e\u200f"),

  "blank lines": repeatTo("\n"),
  "carriage returns": repeatTo("\r"),
  "line separators": repeatTo("\u2028"),
  spaces: repeatTo(" "),
  "mixed whitespace": repeatTo(" \t\n\r\u00a0\u2028\u3000"),
  "blank lines between words": repeatTo(`go${"\n".repeat(60)}`),

  "list items that all say 1.": repeatTo("1. item\n"),
  "indented list items that all say 1.": repeatTo("\n   1. "),
  "a list whose item 2 comes last": (length) => `${repeatTo("1. item\n")(length)}2. item`,
  "numbers at line starts": repeatTo("\n12345678"),
  "digits and dots": repeatTo("1."),
  "empty dash bullets": repeatTo("-\n\n\n"),
  "empty headings": repeatTo("# \n"),
  "checkbox openers": repeatTo("- ["),

  backticks: repeatTo("`"),
  "one opening backtick": (length) => `\`${"x".repeat(length)}`,
  "a hyphenated run before a dot": (length) => `${repeatTo("a-")(length)}a.zzz`,
  "hyphens before a file ending": (length) => `${"-".repeat(length)}.ts`,
  "dotted names with unknown endings": repeatTo("file-name_1.zzz "),

  "stack frame openers on one line": repeatTo("   at f ("),
  "stack frames that never close": repeatTo("   at f (a:1:\n"),
  "stack frames that never close, carriage returns": repeatTo("   at f (a:1:\r"),
  "stack frames that never close, line separators": repeatTo("   at f (a:1:\u2028"),
  "indented at lines": repeatTo("   at foo\n"),
  "at after long indents": repeatTo(`${" ".repeat(60)}at `),
  "at after blank lines": repeatTo(`${"\n".repeat(60)} at x`),
  "python frame openers": repeatTo('  File "x\n'),
  "File after long indents": repeatTo(`${" ".repeat(60)}File `),

  "full stops then a letter": (length) => `${".".repeat(length)}x`,
  "question and exclamation marks then a letter": (length) => `${repeatTo("?!")(length)}x`,
  "ellipses inside words": repeatTo("...x"),
  commas: repeatTo(", "),
  "full stops": repeatTo(". "),
  "CJK commas": repeatTo("、"),

  "setting verbs": repeatTo("use      "),
  "effort keys": repeatTo("effort : "),
  "run this in": repeatTo("run this in "),
};

// Each shape is timed between two plain words, and again inside a document with a heading: the
// checks for a pasted spec and for a named file only run on text that looks like one.
const FRAMES = {
  "between two words": (core) => `go ${core} now`,
  "under a heading": (core) => `# Plan\n${core}\nend.`,
};

const bestOfThree = (run) => {
  let best = Infinity;
  for (let k = 0; k < 3; k += 1) {
    const started = performance.now();
    run();
    best = Math.min(best, performance.now() - started);
  }
  return best;
};

for (const [name, build] of Object.entries(SHAPES)) {
  test(`Routed in the time one pass takes, at any size: ${name}`, (t) => {
    for (const [frameName, frame] of Object.entries(FRAMES)) {
      const timings = [];
      for (const kb of SIZES_KB) {
        const text = frame(build(kb * 1024));
        const elapsed = bestOfThree(() => local.routeLocally(text));
        timings.push(`${kb} KB ${elapsed.toFixed(2)} ms`);
        assert.equal(
          elapsed <= BUDGET_MS,
          true,
          `${name}, ${frameName}: ${kb} KB took ${elapsed.toFixed(1)} ms (budget ${BUDGET_MS} ms)`,
        );
      }
      t.diagnostic(`${name}, ${frameName}: ${timings.join(", ")}`);
    }
  });
}

test("A megabyte rewritten brief costs no more than a megabyte typed", () => {
  for (const name of ["blank lines", "list items that all say 1.", "stack frames that never close"]) {
    const brief = FRAMES["between two words"](SHAPES[name](1024 * 1024));
    const elapsed = bestOfThree(() => local.routeLocally("tidy the settings page", { rewrittenBrief: brief }));
    assert.equal(elapsed <= BUDGET_MS, true, `${name} as a brief took ${elapsed.toFixed(1)} ms`);
  }
});
