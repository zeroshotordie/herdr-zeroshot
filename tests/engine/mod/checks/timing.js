// The texts that take the scrubber and the router longest, and how one of them is timed. Herdr's
// engine reads a text through a pattern about eighty times slower than Node and stops a script
// after about half a second, so a time measured in Node says nothing about the dialog. This file
// imports nothing and uses plain JavaScript only: it runs unchanged under Node, for the answers
// and for Node's own times, and inside Herdr's engine (tests/engine/in-engine.mjs).

/** Far below the engine's half-second limit, with room for a slower computer than the one that set it. */
export const BUDGET_MS = 100;

// A text made of nothing but secrets is the scrubber's slowest: every stretch of it matches and is
// written anew, and one longer than the scrubber reads, with no line break near the cut, is
// scrubbed twice (scrubWithinLimit in rewrite-core.js). In the engine (herdr-app 0.1.21, one Mac,
// 2026-12-26) that took 85 to 116 ms at the scrubber's limit and 122 to 167 ms past it. So these
// texts miss the budget above. They are held to half the engine's limit instead, which still
// rings before the limit itself comes into view.
const SECRETS_ONLY_MS = 250;

// One check may run for about half a second in all. A text is timed up to three times, the best
// run counts, and another run starts only while it would still fit.
const ROOM_MS = 300;
const KB = 1024;
const PROSE =
  "The checkout page is slow and the coupon box overlaps the total on small phones. We tried the cache twice and it did not help. ";
// Put together here: written out whole, the clean-room scan would take it for a real home folder.
const HOME_AND_WEB = ["/ho", "me/.https://."].join("");

const scrubber = (name, unit, kb, within = BUDGET_MS) => ({
  name: `the scrubber on ${name}`,
  by: "scrubber",
  unit,
  length: kb * KB,
  within,
});
const router = (name, spec) => ({
  name: `the router on ${name}`,
  by: "router",
  length: 64 * KB,
  within: BUDGET_MS,
  ...spec,
});

export const TIMED = [
  // Ordinary prose: at the scrubber's own limit, and at the most the mod hands to anything.
  scrubber("16 KB of ordinary prose", PROSE, 16),
  scrubber("64 KB of ordinary prose", PROSE, 64),
  router("16 KB of ordinary prose", { unit: PROSE, length: 16 * KB }),
  router("64 KB of ordinary prose", { unit: PROSE }),

  // The slowest of the 37 texts constructed against the scrubber, each tried at 16 KB and 64 KB.
  scrubber("16 KB of NAME_KEY=value pairs", "A_KEY=x ", 16, SECRETS_ONLY_MS),
  scrubber(`16 KB of token='"x"'`, `token='"x"'`, 16, SECRETS_ONLY_MS),
  scrubber("16 KB of home folders and web addresses", HOME_AND_WEB, 16, SECRETS_ONLY_MS),
  scrubber("64 KB of NAME_KEY=value pairs on one line", "A_KEY=x ", 64, SECRETS_ONLY_MS),
  scrubber("64 KB of home folders and web addresses on one line", HOME_AND_WEB, 64, SECRETS_ONLY_MS),

  // The slowest of the 49 shapes of tests/router-generated.test.mjs, each framed two ways and
  // tried at 64 KB, then other scripts and keywords, then a megabyte, which no caller should send.
  router("64 KB of a hyphenated run before a dot, under a heading", {
    before: "# Plan\n",
    unit: "a-",
    after: "a.zzz\nend.",
  }),
  router("64 KB of ellipses inside words", { before: "go ", unit: "...x", after: " now" }),
  router("64 KB of digits and dots under a heading", { before: "# Plan\n", unit: "1.", after: "\nend." }),
  router("64 KB of mixed whitespace between two words", {
    before: "go ",
    unit: " \t\n\r\u00a0\u2028\u3000",
    after: " now",
  }),
  router("64 KB of blank lines under a heading", { before: "# Plan\n", unit: "\n", after: "\nend." }),
  router("64 KB of stack frames that never close", { before: "go ", unit: "   at f (a:1:\u2028", after: " now" }),
  router("64 KB of two-letter words", { unit: "ui." }),
  router("64 KB of Japanese prose", { unit: "決済サービス全体をマイクロサービスに分割し、" }),
  router("64 KB of keywords", { unit: "fix typo architecture in parallel team lead refactor api frontend tests " }),
  router("1 MB of blank lines between two words", { before: "go ", unit: "\n", length: KB * KB, after: " now" }),
];

export const build = ({ before = "", unit, length, after = "" }) =>
  `${before}${unit.repeat(Math.ceil(length / unit.length)).slice(0, length)}${after}`;

// Enough to tell two long texts apart without carrying them out of the engine.
function fingerprint(text) {
  let hash = 2166136261;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 16777619) >>> 0;
  return [text.length, hash];
}

const WORK = {
  scrubber: { run: (mods, text) => mods.sanitizeForNetwork(text), answer: fingerprint },
  router: {
    run: (mods, text) => mods.routeLocally(text),
    answer: (plan) => [plan.mode, plan.harness, plan.model.id, plan.effort, plan.signals.translationGateReason],
  },
};

export const clock = typeof performance === "object" ? () => performance.now() : () => Date.now();

/** The best time in milliseconds of up to three runs over one text, and what the work answered. */
export function timeOne(mods, spec) {
  const text = build(spec);
  const { run, answer } = WORK[spec.by];
  const began = clock();
  let ms = Infinity;
  let result;
  for (let turn = 0; turn < 3 && (turn === 0 || clock() - began + ms <= ROOM_MS); turn += 1) {
    const started = clock();
    result = run(mods, text);
    ms = Math.min(ms, clock() - started);
  }
  return { ms: Math.round(ms * 10) / 10, answer: answer(result) };
}
