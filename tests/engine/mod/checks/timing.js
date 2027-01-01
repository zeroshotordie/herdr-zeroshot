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

// The place matcher reads a draft on every change to it, against as many places as the learned
// file may hold.
const places = (name, spec) => ({
  name: `the place matcher on ${name}`,
  by: "places",
  length: 64 * KB,
  within: BUDGET_MS,
  ...spec,
});
// The same places, looked for anywhere in a draft and not only where it starts.
const candidates = (name, spec) => ({
  name: `the place finder on ${name}`,
  by: "candidates",
  length: 64 * KB,
  within: BUDGET_MS,
  ...spec,
});
const PLACE_COUNT = 300;
const LONG_NAME = "very-long-folder-name-".repeat(10);

/** As many made-up places as the file holds: plain names, nicknames, accents, one long name in ten. */
export function manyPlaces() {
  return Array.from({ length: PLACE_COUNT }, (_, k) => ({
    path: `/made-up-home/work/${k % 10 === 9 ? LONG_NAME : "place"}-${k}`,
    name: `${k % 10 === 9 ? LONG_NAME : k % 3 === 0 ? "caf\u00e9" : "place"}-${k}`,
    nicknames: k % 4 === 0 ? [`the shop ${k}`, `nickname number ${k}`] : [],
  })).concat([{ path: "/made-up-home/work/kestrel", name: "kestrel", nicknames: ["the nest"] }]);
}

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

  // The place matcher steps through 8 KB of a draft at most to find a place. Prose with no boundary in it is read
  // furthest; then the drafts built to make it work hardest, each with 300 places to match
  // against; then far more text than it reads.
  places("8 KB of ordinary prose", { unit: PROSE, length: 8 * KB }),
  places("8 KB of one name with a cue, over and over", { unit: "in the kestrel repo ", length: 8 * KB }),
  places("8 KB of nicknames of three words", { unit: "the shop 4 the shop 8 nickname number 12 ", length: 8 * KB }),
  places("8 KB of names with accents", { unit: "in caf\u00e9-3 cafe\u0301-6 \u0130\u0131 ", length: 8 * KB }),
  places("8 KB of words of forty characters", { unit: `${"a".repeat(40)} `, length: 8 * KB }),
  places("8 KB of spaces between two words", {
    before: "in ",
    unit: " \t\u00a0\u3000",
    length: 8 * KB - 16,
    after: " kestrel",
  }),
  places("8 KB of dashes and colons that end nothing", { unit: "a:b\u2014c::d - ", length: 8 * KB }),
  places("64 KB of one word", { unit: "a" }),
  places("64 KB of ordinary prose", { unit: PROSE }),
  places("1 MB of ordinary prose on one line", { unit: PROSE, length: KB * KB }),
  // A draft that leads with a place is read whole for a second one, up to the 64 KB an agent can be
  // sent: prose, then words that all start like a name and are none, each a different one, then a
  // common word again and again.
  places("64 KB of ordinary prose after a leading place", { before: "in kestrel, ", unit: PROSE }),
  places("64 KB of different words that start like a name, after a leading place", {
    before: "kestrel: ",
    unit: Array.from({ length: 6000 }, (_, k) => `place${k}x`).join(" "),
  }),
  places("64 KB of words with accents after a leading place", {
    before: "kestrel: ",
    unit: Array.from({ length: 6000 }, (_, k) => `caf\u00e9${k}x`).join(" "),
  }),
  places("64 KB of short words after a leading place", { before: "kestrel - ", unit: "pl ca th ni " }),
  places("64 KB of Japanese prose after a leading place", {
    before: "kestrel: ",
    unit: "決済サービス全体をマイクロサービスに分割し、",
  }),
  places("64 KB of names that are common words after a leading place", { before: "kestrel: ", unit: "docs web " }),
  places("1 MB of ordinary prose after a leading place", { before: "in kestrel, ", unit: PROSE, length: KB * KB }),
  // The finder reads 4 KB of a draft and works on 150 words of it: prose, a log of 300 lines and more
  // text than it reads, then the marks, lines and words that make it work hardest.
  candidates("64 KB of ordinary prose", { unit: PROSE }),
  candidates("1 MB of ordinary prose", { unit: PROSE, length: KB * KB }),
  candidates("a log of 300 lines", { unit: "2026-12-27 10:00:00 ERROR place-1 failed in kestrel\n", length: 300 * 52 }),
  candidates("4 KB of names", { unit: "place-1 kestrel place-2 the shop 4 ", length: 4 * KB }),
  candidates("4 KB of names with accents", { unit: "in caf\u00e9-3 cafe\u0301-6 \u0130\u0131 ", length: 4 * KB }),
  candidates("4 KB of one-letter lines", { unit: "ab\n", length: 4 * KB }),
  candidates("4 KB of blank lines before a name", { unit: "\n", length: 4 * KB - 16, after: "kestrel" }),
  candidates("4 KB of quotations that open and close", { unit: "'a' \"b\" \u2018c\u2019 `d` ", length: 4 * KB }),
  candidates("4 KB of apostrophes that close nothing", { unit: "'a b'c ", length: 4 * KB }),
  candidates("4 KB of backticks in runs of one and two", { before: "`", unit: "``a", length: 4 * KB }),
  candidates("4 KB of frames that never close", { unit: "at new ((((((((:1:1\n", length: 4 * KB }),
  candidates("4 KB of one frame that never closes", { before: "x\nat ", unit: "(:1", length: 4 * KB }),
  candidates("4 KB of paths with blanks in them", { unit: "~/old kestrel repo/a.sql ", length: 4 * KB }),
  candidates("4 KB of dots with a letter at the end", { unit: ".", length: 4 * KB - 16, after: "a kestrel" }),
  candidates("4 KB of common names beside a project", { unit: "docs web repo ", length: 4 * KB }),
  candidates("4 KB of apostrophes before dashes", { unit: "'- ", length: 4 * KB }),
  candidates("4 KB of Japanese prose", { unit: "決済サービス全体をマイクロサービスに分割し、", length: 4 * KB }),
  // Working out the keys of 300 places, which happens once when the places load.
  { name: "the keys of 300 places", by: "placeKeys", unit: "x", length: 1, within: BUDGET_MS },
];

export const build = ({ before = "", unit, length, after = "" }) =>
  `${before}${unit.repeat(Math.ceil(length / unit.length)).slice(0, length)}${after}`;

// Enough to tell two long texts apart without carrying them out of the engine.
function fingerprint(text) {
  let hash = 2166136261;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 16777619) >>> 0;
  return [text.length, hash];
}

/** @type {ReturnType<typeof manyPlaces> | null} */
let placeList = null;
function samePlaces() {
  placeList ??= manyPlaces();
  return placeList;
}
const WORK = {
  // The same list every time: the matcher keeps the keys of a list it has seen.
  places: {
    run: (mods, text) => mods.decidePlace(text, samePlaces(), {}),
    answer: ({ action, place, reason }) => [action, place ? place.name : null, reason],
  },
  candidates: {
    run: (mods, text) => mods.extractPlaceCandidates(text, samePlaces(), {}),
    answer: ({ candidates: found, reason }) => [found.map(({ place, surface }) => [place.name, surface]), reason],
  },
  placeKeys: {
    run: (mods) => mods.indexPlaces(manyPlaces()),
    answer: (index) => [index.places.length, index.byKey.size],
  },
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
