// Which places a draft names in the person's own words (extractPlaceCandidates in
// mods/zeroshot/place-core.js). A judge is asked about these and nothing else, so what is pasted,
// quoted or part of a path must never be among them. Made-up places only.

import assert from "node:assert/strict";
import test from "node:test";
import { manyPlaces } from "./engine/mod/checks/timing.js";
import { loadPlaceExam } from "./fixtures/place-exam.mjs";
import { importMod } from "./helpers.mjs";

const { decidePlace, extractPlaceCandidates, indexPlaces, OVERFLOW_REASON, PLACE_REASONS } =
  await importMod("place-core.js");
const { LEARN_LIMITS } = await importMod("learn-core.js");
const words = await importMod("place-words.js");

const WORK = "/made-up-home/work";
const place = (name, nicknames = [], folder = name) => ({ path: `${WORK}/${folder}`, name, nicknames });
const PLACES = [
  place("harbor"),
  place("kestrel"),
  place("marigold", ["the shop"]),
  place("pebble"),
  place("pebble-v2"),
  place("docs"),
  place("project"),
  place("api"),
];
const HERE = { current: `${WORK}/harbor` };
const read = (draft, places = PLACES, context = HERE) => extractPlaceCandidates(draft, places, context);
/** The names found, in order; the one the target is in with a star. */
const names = (draft, places, context) =>
  read(draft, places, context).candidates.map((one) => (one.isCurrent ? `*${one.place.name}` : one.place.name));
const surfaces = (draft, places) => read(draft, places).candidates.map((one) => one.surface);
const nothing = (reason) => ({ candidates: [], nonCurrent: [], reason });

test("a place is found wherever the draft names it, with the words as they were typed", () => {
  for (const [draft, surface] of [
    ["fix the header in kestrel", "kestrel"],
    ["can you fix KESTREL's header please", "KESTREL"],
    ["fix the header (Kestrel)", "Kestrel"],
    ["is it kestrel?!", "kestrel"],
    ["**kestrel** needs a footer", "kestrel"],
    ["the footer\n\n- kestrel\n", "kestrel"],
    ["fix it in kestrel\u2019s sidebar", "kestrel"],
    ["fix it\u2014kestrel is broken", "kestrel"],
  ]) {
    const { candidates, nonCurrent, reason } = read(draft);
    assert.deepEqual(candidates, [{ place: PLACES[1], surface, isCurrent: false }], draft);
    assert.deepEqual([nonCurrent, reason], [candidates, PLACE_REASONS.mentioned], draft);
    assert.ok(draft.includes(surface));
  }
  assert.deepEqual(surfaces("tidy the pebble  v2 nav"), ["pebble  v2"], "the blanks between are the person's too");
  assert.deepEqual(surfaces("give The Shop a banner"), ["The Shop"]);
  assert.deepEqual(surfaces("fix caf\u00e9 now", [place("caf\u00e9")]), ["caf\u00e9"]);
  assert.deepEqual(surfaces("fix cafe\u0301 now", [place("caf\u00e9")]), ["cafe\u0301"], "a mark on the last letter");
});

test("several places come in the order they are named, each once, the current one marked", () => {
  const { candidates, nonCurrent } = read("copy the nav from harbor into kestrel, and Harbor's footer into marigold");
  assert.deepEqual(
    candidates.map(({ place: { name }, surface, isCurrent }) => [name, surface, isCurrent]),
    [
      ["harbor", "harbor", true],
      ["kestrel", "kestrel", false],
      ["marigold", "marigold", false],
    ],
  );
  assert.deepEqual(nonCurrent, candidates.slice(1));
  assert.deepEqual(read("fix the harbor footer"), {
    candidates: [{ place: PLACES[0], surface: "harbor", isCurrent: true }],
    nonCurrent: [],
    reason: PLACE_REASONS.alreadyThere,
  });
  assert.deepEqual(names("fix the harbor footer", PLACES, {}), ["harbor"], "no current place is known");
  assert.deepEqual(names("marigold and the shop are one"), ["marigold"]);
  assert.deepEqual(names("kestrel,marigold;pebble"), ["kestrel", "marigold", "pebble"]);
});

test("the longest name at a spot is the one named", () => {
  assert.deepEqual(names("fix the pebble v2 nav"), ["pebble-v2"]);
  assert.deepEqual(names("fix the pebble nav"), ["pebble"]);
  assert.deepEqual(names("fix the pebble, v2 comes later"), ["pebble"]);
  assert.deepEqual(names("fix pebble\nv2 comes later"), ["pebble"], "a name does not go over a line break");
  const long = place("one two three four five");
  assert.deepEqual(names("open one-two three_four five now", [long]), ["one two three four five"]);
  assert.deepEqual(names("open one two three four five six", [place("one two three four five six")]), []);
  assert.deepEqual(names("marigolds, kestrels and pebbles", PLACES), []);
});

// ---- what may not move at all ----

test("nothing is looked for when the target may not move or there is nothing to read", () => {
  const draft = "fix the header in kestrel";
  assert.deepEqual(read(draft, PLACES, { ...HERE, pairedMachine: true }), nothing("paired-machine"));
  assert.deepEqual(read(draft, PLACES, { ...HERE, handPicked: true }), nothing("hand-picked"));
  assert.deepEqual(names(draft, PLACES, { pairedMachine: false, handPicked: false }), ["kestrel"]);
  assert.deepEqual(names(draft, PLACES, null), ["kestrel"]);
  assert.deepEqual(names(draft, PLACES, undefined), ["kestrel"]);
  for (const empty of ["", "  \n ", null, undefined, 5, ["kestrel"]]) {
    assert.deepEqual(read(empty).candidates, [], String(empty));
  }
  assert.deepEqual(read(""), nothing("empty"));
  assert.deepEqual(read("fix the header"), nothing("no-place"));
  for (const none of [[], null, "kestrel", {}]) assert.deepEqual(read(draft, none), nothing("no-place"));
});

test("a draft that starts with a stack trace asks for nothing", () => {
  for (const trace of [
    "TypeError: x\n    at run (/srv/a.js:4:2)\n",
    "Traceback (most recent call last)\n  File x\n",
    "    at run (/srv/a.js:4:2)\n",
    "\n\n    at run (/srv/a.js:4:2)\n",
  ]) {
    const found = names(`${trace}kestrel`);
    // The first one starts with the message, so what stands after the frames is the person's own.
    assert.deepEqual(found, trace.startsWith("TypeError") ? ["kestrel"] : [], JSON.stringify(trace));
  }
});

test("here in the opening means stay, unless it only hands something over", () => {
  for (const draft of [
    "do it here",
    "fix it here in kestrel",
    "here, fix the footer; kestrel can wait",
    "the bug here is in kestrel",
    "in this repo fix it like kestrel",
    "current project please, kestrel can wait",
  ]) {
    assert.deepEqual(read(draft), nothing("stay-word"), draft);
  }
  for (const start of ["here is", "Here are", "here was", "here were", "here comes", "here you go,"]) {
    assert.deepEqual(names(`${start} what I want in kestrel`), ["kestrel"], start);
  }
  assert.deepEqual(names("I am stuck. Here is what I want in kestrel"), ["kestrel"]);
  assert.deepEqual(names("here's what I want in kestrel"), ["kestrel"]);
  assert.deepEqual(read("here is the plan: do it here, not in kestrel"), nothing("stay-word"));
  // After the opening a bare "here" is for the judge to read.
  assert.deepEqual(names("fix the header in kestrel\nthe color here is wrong"), ["kestrel"]);
});

test("a phrase that says to stay does so anywhere in the person's own words", () => {
  assert.deepEqual(words.EXPLICIT_STAY_PHRASES, [
    "do it here",
    "stay here",
    "keep it here",
    "here instead",
    "this repo instead",
    "stay in this repo",
  ]);
  for (const phrase of words.EXPLICIT_STAY_PHRASES) {
    for (const draft of [
      `fix the timeout in kestrel\nwait no, ${phrase}`,
      `fix kestrel:\n\n${phrase.toUpperCase()}!`,
      `(${phrase})\nlike kestrel`,
    ]) {
      assert.deepEqual(read(draft), nothing("stay-word"), draft);
    }
    // Not when somebody else says it.
    assert.deepEqual(names(`fix the timeout in kestrel\n> ${phrase}`), ["kestrel"], phrase);
    assert.deepEqual(names(`fix the timeout in kestrel, the button says "${phrase}"`), ["kestrel"], phrase);
  }
  assert.deepEqual(names("fix kestrel\ndo it. Here goes"), ["kestrel"], "a full stop parts the words");
});

// ---- what is pasted ----

test("everything from the first code fence on is pasted, closed or not", () => {
  for (const fence of ["```", "~~~", "````", "```js"]) {
    assert.deepEqual(names(`fix this\n${fence}\ncd kestrel\n${fence.slice(0, 3)}\nin marigold`), [], fence);
    assert.deepEqual(names(`fix this\n${fence}\ncd kestrel\n`), [], `${fence} left open`);
    assert.deepEqual(names(`fix marigold\n${fence}\ncd kestrel\n`), ["marigold"], fence);
    assert.deepEqual(names(`fix marigold ${fence} kestrel`), ["marigold"], `${fence} inside a line`);
  }
  // Three fences: whether the last one opens or closes cannot be told, so nothing after the first is read.
  assert.deepEqual(names("a\n```\nx\n```\nb\n```\nkestrel"), []);
});

test("a code span is skipped, and one that never closes takes the rest with it", () => {
  assert.deepEqual(names("run `cd kestrel` in marigold"), ["marigold"]);
  assert.deepEqual(names("run ``cd `kestrel` ` `` in marigold"), ["marigold"]);
  assert.deepEqual(names("see `one\nkestrel` and marigold"), ["marigold"]);
  assert.deepEqual(names("in marigold run `cd kestrel"), ["marigold"]);
  assert.deepEqual(names("don`t break kestrel"), ["kestrel"], "typed for an apostrophe");
});

test("a quotation is skipped, in every kind of mark", () => {
  for (const [from, to] of [
    ['"', '"'],
    ["'", "'"],
    ["\u201c", "\u201d"],
    ["\u2018", "\u2019"],
    ["\u201d", "\u201d"],
    ["\u2019", "\u2019"],
    ["\u201e", "\u201c"],
    ["\u201a", "\u2018"],
    ["\u00ab ", " \u00bb"],
    ["\u2039", "\u203a"],
    ["\u300c", "\u300d"],
    ["\u300e", "\u300f"],
  ]) {
    if (from !== "\u2019") {
      assert.deepEqual(names(`they wrote ${from}fix kestrel now${to} about marigold`), ["marigold"], from + to);
      assert.deepEqual(names(`(${from}fix kestrel${to}), then marigold`), ["marigold"], from + to);
    }
    assert.deepEqual(names(`${from}don't touch kestrel${to} is about marigold`), ["marigold"], from + to);
  }
  assert.deepEqual(names("the end.\u201d Then fix kestrel"), ["kestrel"], "a closing mark on its own opens nothing");
  assert.deepEqual(names('it says "one\nfix kestrel\ntwo" in marigold'), ["marigold"], "over three lines");
  assert.deepEqual(names("it says 'one\nfix kestrel\ntwo' in marigold"), ["marigold"], "over three lines");
  assert.deepEqual(names('the log said"fix kestrel" in marigold'), ["marigold"], "no blank before it");
});

test("a quotation that never closes takes the rest with it", () => {
  for (const mark of ['"', "\u201c", "\u00ab", "\u300c"]) {
    assert.deepEqual(names(`fix marigold. They wrote ${mark}please\nfix kestrel`), ["marigold"], mark);
  }
  // Also when its end lies past what is read.
  assert.deepEqual(names(`fix marigold "${"so ".repeat(2000)}" kestrel`), ["marigold"]);
});

test("an apostrophe opens no quotation, and neither do inches", () => {
  for (const draft of [
    "don't break it, fix the header in kestrel",
    "kestrel's header isn't what it was",
    "the users' page in kestrel",
    "the '90s look in kestrel",
    "the \u201890s look in kestrel",
    "it\u2019s the users\u2019 page in kestrel",
    "rock 'n' roll theme for kestrel",
    "don't break kestrel, it is the users' favorite",
    "it says 'saved' in kestrel\nand on the users' page",
    'a 27" screen breaks kestrel',
    "a 6' 2\" banner in kestrel",
  ]) {
    assert.deepEqual(names(draft), ["kestrel"], draft);
  }
  // A plural inside a quotation does not end it early.
  assert.deepEqual(names("they said 'the users' page in kestrel' about marigold"), ["marigold"]);
});

test("quoted lines, log lines and stack frames are skipped, whatever stands around them", () => {
  const pasted = [
    "ERROR in kestrel app",
    "WARN kestrel is slow",
    "  INFO kestrel started",
    "FATAL kestrel",
    "DEBUG kestrel",
    "[2031-03-10 09:00] kestrel up",
    "2031-03-10 kestrel up",
    "2031-03-10T09:00:00Z kestrel up",
    "    at kestrel (kestrel.js:4:2)",
    "    at async kestrel (file:///srv/a b/x.js:4:2)",
    "    at new Kestrel (x.js:4:2)",
    "  at com.example.Kestrel.run(Kestrel.java:12)",
    "Caused by: kestrel went away",
    "Traceback (most recent call last) kestrel",
    "  File kestrel, line 4",
    "#0  0x00007fff in kestrel ()",
  ];
  for (const line of pasted) {
    for (const end of ["\n", "\r\n", "\u2028"]) {
      assert.deepEqual(names(`look at this${end}${line}${end}and fix marigold`), ["marigold"], line);
    }
    assert.deepEqual(names(line), [], line);
  }
  // A mark that opens in a pasted line opens nothing in the person's own.
  assert.deepEqual(names('see\nERROR "boom\nfix marigold'), ["marigold"]);
  // Not at the start of a line, these are words like any other.
  assert.deepEqual(names("why is there an ERROR in kestrel"), ["kestrel"]);
  assert.deepEqual(names("error in kestrel after 2031-03-10"), ["kestrel"]);
  assert.deepEqual(names("look at kestrel (the footer)"), ["kestrel"]);
});

test("a log level in any letters, in brackets or before a colon, starts a pasted line", () => {
  for (const line of [
    "[ERROR] kestrel failed",
    "(warning) kestrel failed",
    "[info] kestrel started",
    "error: kestrel failed",
    "  Warning: kestrel is slow",
    "Info: kestrel started",
    "fatal: kestrel is not there",
    "debug) kestrel",
    "[TRACE] kestrel",
  ]) {
    assert.deepEqual(names(line), [], line);
    assert.deepEqual(names(`look at this\n${line}\nand fix marigold`), ["marigold"], line);
  }
  assert.deepEqual(names("error handling in kestrel is off"), ["kestrel"], "a sentence that starts with the word");
  assert.deepEqual(names("information: kestrel needs a page"), ["kestrel"]);
});

test("a time of day, a package manager's error and a shell command start a pasted line", () => {
  for (const line of [
    "12:03:44 kestrel started",
    "  12:03:44.120 kestrel started",
    "12:03:44,120 kestrel started",
    "npm ERR! kestrel failed",
    "npm error code ENOENT kestrel",
    "pnpm ERR_ kestrel failed",
    "ERR_PNPM_NO_MATCHING_VERSION kestrel",
    "$ cd kestrel",
    "  % make kestrel",
    "$ ./run kestrel",
    "$ ~/bin/run kestrel",
  ]) {
    assert.deepEqual(names(line), [], line);
    assert.deepEqual(names(`look at this\n${line}\nand fix marigold`), ["marigold"], line);
  }
  assert.deepEqual(names("$ 500 in kestrel"), ["kestrel"], "money is no command");
  assert.deepEqual(names("12:03 is when kestrel stopped"), ["kestrel"], "and a time in a sentence is no log");
  assert.deepEqual(names("npm errors in kestrel"), ["kestrel"]);
});

test("a line indented by a tab or four spaces is code", () => {
  for (const line of [
    "    cd kestrel && make",
    "      cd kestrel && make",
    "\tcd kestrel && make",
    "\t\tcd kestrel && make",
  ]) {
    assert.deepEqual(names(`look at this\n${line}\nand fix marigold`), ["marigold"], JSON.stringify(line));
  }
  assert.deepEqual(names("the footer:\n  - kestrel"), ["kestrel"], "a list is indented by less");
});

test("a markdown heading is pasted, with or without a colon before it", () => {
  assert.deepEqual(names("## Bug in kestrel"), []);
  assert.deepEqual(names("look at this\n### Bug in kestrel\nand fix marigold"), ["marigold"]);
  assert.deepEqual(names("fix issue #12 in kestrel"), ["kestrel"]);
  assert.deepEqual(names("#kestrel needs a footer"), ["kestrel"], "a tag is no heading");
});

test("a quotation in > lines goes on to the next empty line, marked or not", () => {
  for (const end of ["\n", "\r\n", "\u2028"]) {
    const text = (...lines) => lines.join(end);
    assert.deepEqual(names(text("> fix kestrel", "", "and fix marigold")), ["marigold"]);
    assert.deepEqual(names(text("  > > fix kestrel", "", "and fix marigold")), ["marigold"]);
    assert.deepEqual(names(text("they wrote", "> the importer", "in kestrel is broken")), []);
    assert.deepEqual(names(text("> one", "two", "kestrel", "", "fix marigold")), ["marigold"]);
    assert.deepEqual(names(text(">", "kestrel", " ", "fix marigold")), ["marigold"]);
  }
  assert.deepEqual(names("kestrel > marigold"), ["kestrel", "marigold"], "only at the start of a line");
});

test("a log of three hundred lines names nothing, and neither does what stands past it", () => {
  const line = (k) => `2031-03-10 09:00:${k % 60} request failed in kestrel for pebble`;
  const log = Array.from({ length: 300 }, (_, k) => line(k)).join("\n");
  assert.deepEqual(names(log), []);
  assert.deepEqual(names(`fix marigold\n${log}`), ["marigold"]);
  assert.deepEqual(names(`${log}\nfix marigold`), [], "past what is read");
  assert.deepEqual(names(`${log.slice(0, 3000)}\nfix marigold`), ["marigold"]);
});

test("links, addresses, paths and files name no place", () => {
  for (const draft of [
    "see https://example.com/kestrel/issues",
    "see www.kestrel.example",
    "write to kestrel@example.com",
    "it is in ~/work/kestrel",
    "it is in /srv/kestrel/lib",
    "it is in C:\\work\\kestrel",
    "it is in src/kestrel",
    "branch fix/kestrel",
    "open kestrel.js",
    "open kestrel.test.ts:12:4,",
    "open (Kestrel.MD)",
    "kestrel.sql's first line",
    "from ~/Downloads/old kestrel repo/schema.sql",
    "from (~/Downloads/old kestrel repo/schema.sql)",
    "from /Volumes/big disk/old kestrel copy/schema.sql",
    "from /Volumes/big disk/old kestrel notes.txt",
    "from ./my kestrel files/a.txt",
    "from C:/My kestrel files/a.txt",
    "from ~/one kestrel two/three pebble four/five.txt",
  ]) {
    assert.deepEqual(names(draft), [], draft);
    assert.deepEqual(names(`${draft}\nfix marigold`), ["marigold"], draft);
  }
  assert.deepEqual(names("~/Downloads/old marigold repo/schema.sql"), []);
});

test("a path ends where it says so: at its file, at punctuation, at the line, or a few words on", () => {
  for (const draft of [
    "open ~/notes.txt and fix kestrel/a.js in kestrel",
    "read ~/work/lantern, then fix kestrel and src/a.js",
    "read ~/work/lantern\nfix kestrel and src/a.js",
    "read ~/work/lantern then go on and fix the header of kestrel in src/a.js",
    "it is https://example.com/a and kestrel and src/a.js",
    "one / two kestrel src/a.js",
    "// kestrel is slow",
  ]) {
    assert.deepEqual(names(draft), ["kestrel"], draft);
  }
});

test("a run of letters longer than a name can be is no name and costs nothing", () => {
  const run = "kestrel".repeat(40);
  assert.deepEqual(names(`${run} marigold`, [...PLACES, place(run)]), ["marigold"]);
});

// ---- how much is read ----

test("the draft is cut to 4,096 characters first, and never through a word", () => {
  const { placeScanChars } = LEARN_LIMITS;
  // Few words, so that only the length counts.
  const pad = (length) => `go${" ".repeat(length - 2)}`;
  assert.deepEqual(names(`${pad(placeScanChars - 7)}kestrel`), ["kestrel"]);
  assert.deepEqual(names(`${pad(placeScanChars - 7)}kestrel is slow`), ["kestrel"]);
  assert.deepEqual(names(`${pad(placeScanChars - 6)}kestrel`), []);
  assert.deepEqual(names(`${pad(placeScanChars - 7)}kestrelwood`), [], "half a word is not another one");
  assert.deepEqual(names("k".repeat(5000)), []);
  // A fence past the cut changes nothing, for the cut comes first.
  assert.deepEqual(names(`fix kestrel ${pad(placeScanChars)}\n\`\`\`\nx`), ["kestrel"]);
});

test("at most 150 of the person's own words are read", () => {
  const filler = (count) => Array.from({ length: count }, () => "so").join(" ");
  assert.deepEqual(names(`${filler(149)} kestrel`), ["kestrel"]);
  assert.deepEqual(names(`${filler(150)} kestrel`), []);
  // A name the limit cuts in two is not read as a shorter one.
  assert.deepEqual(names(`${filler(148)} pebble v2`), ["pebble-v2"]);
  assert.deepEqual(names(`${filler(149)} pebble v2`), []);
  // Pasted words do not count.
  assert.deepEqual(names(`"${filler(300)}" kestrel`), ["kestrel"]);
  assert.deepEqual(names(`> ${filler(300)}\n\nkestrel`), ["kestrel"]);
});

// ---- common names, ties, too many ----

test("a common name counts only beside a word for a project that is not the name itself", () => {
  assert.deepEqual(words.EXPLICIT_PROJECT_NOUNS, ["repo", "repository", "project", "codebase", "space"]);
  for (const draft of [
    "fix the api tests",
    "open the project settings",
    "open the project settings and the project page",
    "read the docs",
    "in the docs folder fix the links",
    "tidy the project",
  ]) {
    assert.deepEqual(read(draft), nothing("common-word"), draft);
  }
  for (const noun of words.EXPLICIT_PROJECT_NOUNS.filter((word) => word !== "project")) {
    assert.deepEqual(names(`fix the links in the docs ${noun}`), ["docs"], noun);
    assert.deepEqual(names(`fix the links in the project ${noun}`), ["project"], noun);
  }
  assert.deepEqual(names("fix the api project"), ["api"], "project is no place here, or it would be the longer name");
  // The word has to be the person's own, and to do more than complete the name.
  assert.deepEqual(names('fix the docs, not the "repo" button'), []);
  assert.deepEqual(names("fix the docs in repo/readme"), []);
  assert.deepEqual(names("open the project settings", [...PLACES, place("settings")]), []);
  assert.deepEqual(names("the web project is slow", [place("web project")]), []);
  assert.deepEqual(names("the web project repo is slow", [place("web project")]), ["web project"]);
});

test("a nickname and a name of the person's own need no such word", () => {
  assert.deepEqual(names("the shop is slow"), ["marigold"]);
  assert.deepEqual(names("fix it in web", [{ ...place("web"), nicknames: ["web"] }]), ["web"], "nicknamed by its name");
  assert.deepEqual(names("fix the docs of kestrel"), ["kestrel"], "docs is not asked about");
});

test("one name for two places is a tie, and no other place wins by it", () => {
  const two = [...PLACES, place("portal"), place("portal", [], "old/portal"), place("docs", [], "old/docs")];
  assert.deepEqual(read("fix the nav in portal", two), nothing("tie"));
  assert.deepEqual(read("fix the nav in kestrel like portal", two), nothing("tie"));
  assert.deepEqual(read("fix portal", two, { current: `${WORK}/portal` }), nothing("tie"), "also when one is current");
  assert.deepEqual(read("fix the shop", [...PLACES, place("the-shop")]), nothing("tie"), "a nickname and a name");
  assert.deepEqual(names("fix kestrel", two), ["kestrel"]);
  // A common word that names no place in this draft ties nothing. As a place it does.
  assert.deepEqual(names("fix the docs of kestrel", two), ["kestrel"]);
  assert.deepEqual(read("fix kestrel in the docs repo", two), nothing("tie"));
});

test("more than five places are too many to ask about", () => {
  const list = ["alder", "birch", "cedar", "dogwood", "elm", "fir"].map((name) => place(name));
  const said = (count) =>
    `update ${list
      .slice(0, count)
      .map((one) => one.name)
      .join(", ")}`;
  assert.equal(LEARN_LIMITS.placeJudgeMaxCandidates, 5);
  assert.equal(names(said(5), list).length, 5);
  assert.deepEqual(read(said(6), list), nothing(OVERFLOW_REASON));
  assert.deepEqual(read(said(6), list, { current: list[0].path }), nothing(OVERFLOW_REASON), "the current one counts");
  assert.equal(names(`${said(5)}, elm and elm`, list).length, 5, "one place named again is one place");
});

// ---- beside the rules ----

test("every draft of the exam that should move, and every offer, names its place", () => {
  const exam = loadPlaceExam();
  const asked = exam.entries.filter((entry) => entry.expect !== "stay");
  assert.ok(asked.length >= 20);
  for (const { id, draft, setup, place: wanted } of asked) {
    const { places, context } = exam.setups[setup];
    const found = extractPlaceCandidates(draft, places, context).nonCurrent.map((one) => one.place.name);
    assert.ok(found.includes(wanted), `${id}: ${JSON.stringify(draft.slice(0, 80))} gave ${found}`);
  }
});

test("a place whose name is an inherited method's is found like any other", () => {
  for (const name of ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"]) {
    const list = [place(name)];
    assert.equal(names(`fix it in the ${name} repo`, list)[0], name);
  }
});

test("an index can be passed in place of the list, and the finder leaves the matcher's answers alone", () => {
  const index = indexPlaces(PLACES);
  const draft = "in kestrel, copy the header of marigold";
  const before = decidePlace(draft, index, HERE);
  assert.deepEqual(read(draft, index), read(draft));
  assert.equal(read(draft, index).candidates[0].place, PLACES[1], "the caller's own object");
  assert.deepEqual(decidePlace(draft, index, HERE), before);
});

test("a pasted document under a markdown heading after a colon names nothing", () => {
  assert.deepEqual(
    names(
      "Check how our importer handles this pasted GitHub issue:\n## Problem\nThe role dropdown in kestrel is broken",
    ),
    [],
  );
  assert.deepEqual(names("kestrel:\n## Details\nFix the role dropdown"), ["kestrel"]);
  for (const heading of ["**Bug**", "**Bug**:", "  **What is wrong:**  "]) {
    assert.deepEqual(names(`look at this:\n${heading}\nThe dropdown in kestrel is broken`), [], heading);
  }
  assert.deepEqual(names("look at this:\n**Bug in kestrel**\n"), [], "the heading itself too");
  assert.deepEqual(names("look at this\n**Bug**\nin kestrel"), ["kestrel"], "bold alone, with no colon before it");
  assert.deepEqual(names("two things:\n**kestrel** needs a footer"), ["kestrel"], "bold in a sentence");
});

test("300 places against a megabyte answer at once in Node", () => {
  const index = indexPlaces(manyPlaces());
  for (const unit of ["in the kestrel repo ", "\n", "'a ", '"a" ', "~/a b ", "(", "a, "]) {
    const long = unit.repeat(Math.ceil((1024 * 1024) / unit.length));
    const started = performance.now();
    read(long, index);
    assert.ok(performance.now() - started < 50, JSON.stringify(unit));
  }
});
