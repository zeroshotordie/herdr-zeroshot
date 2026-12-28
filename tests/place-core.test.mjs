// The rules by which a draft moves the target to a place (mods/zeroshot/place-core.js), one test a
// rule. Made-up places only. The exam over whole setups is tests/place-exam.test.mjs.

import assert from "node:assert/strict";
import test from "node:test";
import { manyPlaces, TIMED } from "./engine/mod/checks/timing.js";
import { importMod, readModSource } from "./helpers.mjs";

const { decidePlace, indexPlaces, PLACE_REASONS } = await importMod("place-core.js");
const { isCommonName, LEARN_LIMITS, nicknameProblem } = await importMod("learn-core.js");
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
];
const HERE = { current: `${WORK}/harbor` };

/** "move kestrel", "offer kestrel" or "stay", and why. */
function read(draft, places = PLACES, context = HERE) {
  const { action, place: found, reason } = decidePlace(draft, places, context);
  return [found ? `${action} ${found.name}` : action, reason];
}
const answer = (draft, places, context) => read(draft, places, context)[0];
/** `count` plain words, none of them a name, a cue or a never-word. */
const filler = (count) => Array.from({ length: count }, () => "word").join(" ");

test("the numbers the matcher reads by are the ones the plan names", () => {
  assert.equal(LEARN_LIMITS.openingWords, 40);
  assert.equal(LEARN_LIMITS.paragraphWords, 150);
  assert.equal(LEARN_LIMITS.boundaryRunChars, 40);
  assert.equal(LEARN_LIMITS.mentionWords, 5);
  assert.equal(LEARN_LIMITS.guardWords, 4);
  assert.equal(LEARN_LIMITS.leadGuardWords, 3);
  assert.equal(LEARN_LIMITS.wholeDraftChars, 64 * 1024);
});

test("a cue before the name moves the target: in, into, inside, within, with the, my or our between", () => {
  assert.deepEqual(words.CUE_BEFORE_WORDS, ["in", "into", "inside", "within"]);
  assert.deepEqual(words.CUE_ARTICLES, ["the", "my", "our"]);
  for (const cue of words.CUE_BEFORE_WORDS) {
    assert.deepEqual(read(`${cue} kestrel, fix the login bug`), ["move kestrel", "cue-before"], cue);
    for (const article of words.CUE_ARTICLES) {
      assert.equal(answer(`${cue} ${article} kestrel, fix the login bug`), "move kestrel", `${cue} ${article}`);
    }
  }
  assert.deepEqual(read("fix the bug in kestrel?"), ["offer kestrel", "not-leading"]);
  assert.equal(answer("IN KESTREL, fix the bug"), "move kestrel");
  // One word may stand between the cue and the name, and only one of those three.
  assert.equal(answer("in the my kestrel, fix it"), "offer kestrel");
  assert.equal(answer("in new kestrel, fix it"), "offer kestrel");
});

test("work on, working on, go to, switch to and move to are cues; on, to, for and at alone are not", () => {
  assert.deepEqual(
    words.CUE_BEFORE_PAIRS.map((pair) => pair.join(" ")),
    ["work on", "working on", "go to", "switch to", "move to"],
  );
  for (const [first, second] of words.CUE_BEFORE_PAIRS) {
    assert.deepEqual(read(`${first} ${second} marigold and run the tests`), ["move marigold", "cue-before"], first);
    assert.equal(answer(`${first} ${second} the marigold and run the tests`), "move marigold", first);
    // Both words, side by side and in that order.
    assert.equal(answer(`${first} hard ${second} marigold`), "offer marigold", first);
    assert.equal(answer(`${second} ${first} marigold`), "offer marigold", first);
  }
  for (const plain of ["on", "to", "for", "at", "about", "with"]) {
    assert.deepEqual(read(`write a poem ${plain} kestrel`), ["offer kestrel", "mentioned"], plain);
  }
});

test("a cue after the name moves the target: repo, repository, project, folder, app, site and the rest", () => {
  assert.deepEqual(words.CUE_AFTER_WORDS, [
    "repo",
    "repository",
    "project",
    "folder",
    "app",
    "site",
    "codebase",
    "space",
    "directory",
  ]);
  for (const cue of words.CUE_AFTER_WORDS) {
    assert.deepEqual(read(`the kestrel ${cue}: add a changelog`), ["move kestrel", "cue-after"], cue);
  }
  assert.equal(answer("the kestrel build: add a changelog"), "offer kestrel");
  // The cue follows straight on the name: a comma or a full stop between them parts the two.
  assert.equal(answer("ask about kestrel, project by project"), "offer kestrel");
  assert.equal(answer("kestrel. Project notes follow"), "offer kestrel");
});

test("a cue on both sides is the two-sided form", () => {
  assert.deepEqual(read("in the kestrel repo the build is failing"), ["move kestrel", "two-sided"]);
  assert.deepEqual(read("go to the marigold project and run the tests"), ["move marigold", "two-sided"]);
});

test("the start form: a name at the very start, then a colon or a dash", () => {
  for (const draft of [
    "kestrel: fix the build",
    "kestrel : fix the build",
    "kestrel - clean up the readme",
    "kestrel -- clean up the readme",
    "kestrel \u2014 clean up the readme",
    "kestrel \u2013 clean up the readme",
    "  Kestrel: fix the build",
    "pebble v2: fix the nav",
  ]) {
    assert.equal(read(draft)[1], "start", draft);
    assert.match(answer(draft), /^move (kestrel|pebble-v2)$/, draft);
  }
  // A comma is neither, and so is a name that is not the first thing in the draft.
  assert.deepEqual(read("kestrel, fix the login"), ["offer kestrel", "mentioned"]);
  assert.equal(answer("re: kestrel invoice"), "stay");
  assert.equal(answer("fix kestrel - then deploy"), "offer kestrel");
  assert.equal(answer("TODO kestrel: add tests"), "offer kestrel");
  assert.equal(answer("kestrel needs this: add tests"), "offer kestrel");
  // A dash has a space on both sides: one glued to the name or to the next word is none.
  for (const glued of ["kestrel- clean up", "kestrel -clean up", "kestrel- or marigold-like"]) {
    assert.notEqual(answer(glued).split(" ")[0], "move", glued);
  }
  assert.deepEqual(read("kestrel- or drift-like spacing"), ["offer kestrel", "mentioned"]);
  assert.equal(answer("kestrel-api fix the build"), "stay");
  for (const dash of ["\u2014", "\u2013"]) {
    assert.equal(answer(`kestrel${dash}based auth fails on timeout`), "offer kestrel", dash);
    assert.equal(answer(`kestrel${dash} based`), "offer kestrel", dash);
    assert.equal(answer(`in kestrel${dash}marigold sync`), "stay", "a tie on either side of the dash");
  }
  // A common word does not move from the start, a colon behind it or not.
  assert.deepEqual(read("docs: add a page"), ["stay", "common-word"]);
  assert.deepEqual(read("docs - add a page"), ["stay", "common-word"]);
});

test("the opening ends at a line break, and nothing after it moves the target", () => {
  assert.equal(answer("in kestrel, fix this\n\nthe report says the numbers moved again"), "move kestrel");
  for (const lineBreak of ["\n", "\r\n", "\r", "\u2028", "\u2029", "\v", "\f"]) {
    assert.equal(
      answer(`please summarize this${lineBreak}the bug in marigold is back`),
      "stay",
      JSON.stringify(lineBreak),
    );
  }
  // Blank lines before the first word are not the opening.
  assert.equal(answer("\n\n  in kestrel, fix it"), "move kestrel");
});

test("the opening ends at a colon followed by a space or the end, not at a colon inside a word", () => {
  assert.deepEqual(read("please summarize this: in kestrel the build fails"), ["stay", "no-place"]);
  assert.equal(answer("summary:\tin kestrel the build fails"), "stay");
  assert.equal(answer("TODO in kestrel: add tests in the marigold repo"), "offer kestrel");
  assert.equal(answer("in kestrel:"), "move kestrel");
  assert.equal(answer("at 10:30 go to kestrel"), "offer kestrel");
  assert.equal(answer("fix a:b in kestrel"), "offer kestrel");
});

test("the opening ends at an opening quotation mark; an apostrophe inside a word is not one", () => {
  for (const mark of ['"', "\u201c", "\u201d", "\u201e", "\u00ab", "\u300c", "'", "\u2018", "\u2019", "\u201b"]) {
    assert.equal(answer(`summarize ${mark}in kestrel fix the bug`), "stay", mark);
  }
  assert.equal(answer('say"in kestrel fix the bug'), "stay");
  for (const [open, close] of ["()", "[]", "{}"]) {
    for (const mark of ["'", '"', "\u2018", "\u2019", "\u201c"]) {
      const draft = `the error message ${open}${mark}in kestrel${mark}${close} appears on startup`;
      assert.equal(answer(draft), "stay", draft);
    }
    assert.equal(answer(`fix the crash ${open}in kestrel${close}`), "offer kestrel", "brackets alone quote nothing");
  }
  assert.equal(answer("don't stop, I'm sure: in kestrel"), "stay");
  assert.equal(answer("I'm in kestrel's repo, it's broken"), "offer kestrel");
  assert.equal(answer("it\u2019s broken in kestrel"), "offer kestrel");
});

test("the opening ends at a code fence", () => {
  assert.equal(answer("fix this ```cd kestrel``` in kestrel"), "stay");
  assert.equal(answer("fix this ~~~ in kestrel"), "stay");
  assert.equal(answer("fix this\n```\ncd kestrel && make\n```"), "stay");
  // One backtick is no fence.
  assert.equal(answer("in `kestrel`, fix it"), "move kestrel");
});

test("the opening ends at an unbroken run of more than forty characters", () => {
  const forty = "a".repeat(40);
  assert.equal(answer(`${forty} in kestrel fix it`), "offer kestrel");
  assert.equal(answer(`${forty}a in kestrel fix it`), "stay");
  assert.deepEqual(read("a".repeat(5000)), ["stay", "empty"]);
  // What stands before the run is still read.
  assert.equal(answer(`in kestrel, fix ${forty}a`), "move kestrel");
});

test("a draft that starts with a line of a stack trace names no place", () => {
  for (const draft of [
    "    at kestrel (in/kestrel.js:4:2)",
    "at kestrel:4:2",
    "Traceback (most recent call last) in kestrel",
    "File kestrel.py, line 3 in kestrel",
    "#0 0x00007f in kestrel ()",
  ]) {
    assert.equal(answer(draft), "stay", draft);
  }
  assert.equal(answer("at 10:30 work in kestrel"), "offer kestrel");
});

test("the opening is forty words: a name past them is not seen in a draft with a boundary", () => {
  assert.equal(answer(`${filler(38)} in kestrel\nmore`), "offer kestrel");
  assert.equal(answer(`${filler(39)} in kestrel\nmore`), "stay");
  assert.equal(answer(`${filler(45)} in the kestrel repo\nmore`), "stay");
  assert.equal(answer(`${filler(45)} in the kestrel repo: more`), "stay");
});

test("one paragraph with no boundary is read to word 150, for an offer", () => {
  assert.deepEqual(read(`${filler(60)} go into the kestrel project and fix it`), ["offer kestrel", "not-leading"]);
  assert.deepEqual(read(`${filler(60)} so please do it in kestrel`), ["offer kestrel", "mentioned"]);
  assert.deepEqual(read(`${filler(60)} the kestrel repo is where it goes`), ["offer kestrel", "mentioned"]);
  assert.deepEqual(read(`${filler(60)} the shop needs it`), ["offer marigold", "mentioned"]);
  // Word 41 is the first of them, word 150 the last.
  assert.equal(answer(`${filler(40)} kestrel`), "offer kestrel");
  assert.deepEqual(read(`${filler(39)} in kestrel`), ["offer kestrel", "mentioned"]);
  assert.deepEqual(read(`${filler(38)} in kestrel`), ["offer kestrel", "not-leading"]);
  assert.equal(answer(`${filler(146)} in the kestrel repo`), "offer kestrel");
  assert.equal(answer(`${filler(147)} in the kestrel repo`), "offer kestrel");
  assert.equal(answer(`${filler(150)} in the kestrel repo`), "stay");
  // A boundary anywhere, after the name too, and the paragraph is not one.
  assert.equal(answer(`${filler(60)} go into the kestrel project\nand then some pasted text`), "stay");
  assert.equal(answer(`${filler(60)} go into the kestrel project "now"`), "stay");
});

test("a draft longer than the matcher reads counts as having a boundary", () => {
  const long = `${filler(60)} go into the kestrel project ${filler(2000)}`;
  assert.ok(long.length > 8 * 1024);
  assert.equal(answer(long), "stay");
  assert.equal(answer(`in kestrel, fix it ${filler(2000)}`), "move kestrel");
});

test("a name is matched by its key: joined, lower case, letters and digits only", () => {
  const places = [place("harbor"), place("my-app"), place("HTMLParser"), place("tide_pool")];
  for (const typed of ["my-app", "my_app", "myApp", "MYAPP", "my app", "My App"]) {
    assert.equal(answer(`in ${typed}, fix the router`, places), "move my-app", typed);
  }
  for (const typed of ["html parser", "HtmlParser", "html-parser", "HTML PARSER"]) {
    assert.equal(answer(`in the ${typed} repo fix the crash`, places), "move HTMLParser", typed);
  }
  assert.equal(answer("in tide pool, fix it", places), "move tide_pool");
});

test("a key under two characters never matches", () => {
  const places = [
    place("harbor"),
    place("x"),
    place("---"),
    place("\ud83c\udf89"),
    place("\u685c"),
    place("a-"),
    place("ok"),
  ];
  for (const typed of ["x", "---", "\ud83c\udf89", "\u685c", "a-", "a"]) {
    assert.equal(answer(`in the ${typed} repo fix it`, places), "stay", typed);
  }
  assert.equal(answer("in the ok repo fix it", places), "move ok");
});

test("invisible characters and composition do not tell two spellings of a name apart", () => {
  const places = [place("harbor"), place("caf\u00e9"), place("kestrel"), place("d\u0131\u015f"), place("\u0130zmir")];
  assert.equal(answer("in cafe\u0301, update the menu", places), "move caf\u00e9");
  assert.equal(answer("in caf\u00e9, update the menu", places), "move caf\u00e9");
  assert.equal(answer("in cafe, update the menu", places), "stay");
  for (const hidden of ["\u200b", "\u200d", "\u00ad", "\u202e", "\u2066", "\ufeff"]) {
    assert.equal(answer(`in kes${hidden}trel, fix it`, places), "move kestrel", JSON.stringify(hidden));
  }
  // Dotted and dotless i.
  assert.equal(answer("in di\u015f, fix it", places), "move d\u0131\u015f");
  assert.equal(answer("in izmir, fix it", places), "move \u0130zmir");
  assert.equal(answer("in \uff4b\uff45\uff53\uff54\uff52\uff45\uff4c, fix it", places), "move kestrel");
});

test("two names that look the same are one key, and a key two places share is a tie", () => {
  // The second lantern is written with a Cyrillic letter.
  const twins = [place("harbor"), place("lantern"), place("l\u0430ntern", [], "lantern-2")];
  assert.deepEqual(read("in the lantern repo fix routing", twins), ["stay", "tie"]);
  assert.deepEqual(read("fix lantern routing", twins), ["stay", "tie"]);
  const cases = [place("harbor"), place("Kestrel", [], "one"), place("kestrel", [], "two")];
  assert.deepEqual(read("in kestrel fix tests", cases), ["stay", "tie"]);
  const sameName = [place("harbor"), place("portal", [], "north/portal"), place("portal", [], "south/portal")];
  assert.deepEqual(read("in portal fix the nav", sameName), ["stay", "tie"]);
});

test("a mention is whole words: a name inside a longer run never matches", () => {
  for (const draft of [
    "in kestrelmobile fix it",
    "in kestrel-api fix it",
    "in mykestrel fix it",
    "inkestrel fix it",
    "in kestrel.js fix it",
    "in \u685ckestrel\u306e fix it",
  ]) {
    assert.equal(answer(draft), "stay", draft);
  }
  for (const draft of ["in kestrel, fix it", "in `kestrel`, fix it", "in (kestrel, fix it", "in KESTREL!"]) {
    assert.match(answer(draft), /^(move|offer) kestrel$/, draft);
  }
  // A bracket opens something new: the name in it is seen, and the cue before it is not its cue.
  assert.equal(answer("in (kestrel) fix it"), "offer kestrel");
});

test("a trailing possessive is dropped", () => {
  assert.deepEqual(read("fix kestrel's build"), ["offer kestrel", "mentioned"]);
  assert.equal(answer("in kestrel\u2019s repo fix the build"), "move kestrel");
  assert.equal(answer("in kestrels fix the build"), "stay");
});

test("a link, a path or an email address is never a mention", () => {
  for (const draft of [
    "look at https://example.com/kestrel/issues/4 and summarize",
    "in ~/work/kestrel fix it",
    "in kestrel/src fix it",
    "in work\\kestrel fix it",
    "in kestrel@example.com fix it",
    "in www.kestrel fix it",
    "in /kestrel fix it",
    "in kestrel/ fix it",
    "in ~kestrel fix it",
    "in \\kestrel fix it",
  ]) {
    assert.equal(answer(draft), "stay", draft);
  }
  // Not even when a folder is called like one.
  const odd = [place("harbor"), place("sam@example.com"), place("www.marigold")];
  assert.equal(answer("in sam@example.com fix it", odd), "stay");
  assert.equal(answer("in www.marigold fix it", odd), "stay");
  assert.equal(answer("in sam example com, fix it", odd), "move sam@example.com");
  // And none is part of a name of several words.
  assert.equal(answer("in pebble /v2 fix it"), "offer pebble");
});

test("a name of up to five words is found, and a longer one is not", () => {
  const places = [place("harbor"), place("one-two-three-four-five"), place("one-two-three-four-five-six")];
  assert.equal(answer("in one two three four five, fix it", places), "move one-two-three-four-five");
  assert.equal(answer("in the one two three four five six repo fix it", [places[0], places[2]]), "stay");
  assert.equal(answer("the one two three four five six repo", [places[0], places[2]]), "stay");
  // Written as one word, a name of any length is one word.
  assert.equal(answer("in the oneTwoThreeFourFiveSix repo fix it", places), "move one-two-three-four-five-six");
  // Punctuation between two words keeps them from being one name.
  assert.equal(answer("in pebble, v2 fix it"), "move pebble");
  assert.equal(answer("in pebble - v2 fix it"), "move pebble");
  assert.equal(answer("in pebble (v2) fix it"), "offer pebble");
});

test("a common folder word moves only with a cue on both sides, and is never offered", () => {
  assert.ok(words.COMMON_FOLDER_WORDS.length > 300);
  for (const word of ["api", "docs", "test", "web", "notes", "app", "go", "build", "home", "constructor"]) {
    assert.ok(words.COMMON_FOLDER_WORDS.includes(word), word);
  }
  assert.deepEqual(read("in docs fix the typo"), ["stay", "common-word"]);
  assert.deepEqual(read("the docs folder is stale"), ["stay", "common-word"]);
  assert.deepEqual(read("fix the docs"), ["stay", "common-word"]);
  assert.deepEqual(read("in the docs folder fix the typo"), ["move docs", "two-sided"]);
  for (const word of words.COMMON_FOLDER_WORDS) {
    const places = [place("harbor"), place(word)];
    assert.equal(answer(`in ${word}, fix it`, places), "stay", word);
    assert.equal(answer(`${word}: fix it`, places), "stay", word);
  }
});

test("a name that is itself a cue word is read as a common word", () => {
  assert.deepEqual(read("open the project settings and bump the version"), ["stay", "common-word"]);
  assert.deepEqual(read("in the project folder fix it"), ["move project", "two-sided"]);
  const cueWords = [...words.CUE_BEFORE_WORDS, ...words.CUE_AFTER_WORDS, ...words.CUE_BEFORE_PAIRS.flat(), "here"];
  for (const word of cueWords) {
    assert.equal(answer(`in ${word}, fix it`, [place("harbor"), place(word)]), "stay", word);
  }
});

test("every word the local router reads as an agent, a model or an effort is a common word", () => {
  // Read from the router's own patterns, so a word added there and not to place-words.js fails here.
  const source = readModSource("router-local.js");
  const lists = ["AGENT_DIRECTIVE_PATTERNS", "MODEL_DIRECTIVE_PATTERNS", "EFFORT_DIRECTIVE_PATTERNS"];
  // What the patterns say around those words. Anything else in them counts as one.
  const glue = new Set("use with via ask have run this in on at route to send switch".split(" "));
  const words = new Set();
  for (const list of lists) {
    const body = source.match(new RegExp(`const ${list} = \\[([\\s\\S]*?)\\n\\];`))?.[1];
    assert.ok(body, list);
    const patterns = body.match(/\/(?:\\.|[^/\\\n])+\/i/g);
    assert.ok(patterns.length >= 5, `${list}: ${patterns.length} patterns`);
    for (const pattern of patterns) {
      const plain = pattern
        .slice(1, -2)
        .replace(/([a-z]+)\(\?:([a-z]+)\)\?/g, "$1 $1$2")
        .replace(/\\[bsd]|\[[^\]]*\]/g, " ");
      for (const [word] of plain.matchAll(/[a-z]+/g)) if (!glue.has(word)) words.add(word);
    }
  }
  for (const known of ["claude", "neon", "carbon", "openai", "med", "medium", "xhigh", "maximum"]) {
    assert.ok(words.has(known), `the test finds ${known}`);
  }
  for (const word of words) {
    assert.equal(isCommonName(word), true, `${word} is missing from COMMON_FOLDER_WORDS`);
    assert.notEqual(nicknameProblem(word, `${WORK}/kestrel`, []), null, `${word} may not be a nickname`);
    const places = [place(word)];
    for (const draft of [`${word}: fix the auth bug`, `run this in ${word}, fix the bug`, `switch to ${word} and go`]) {
      assert.equal(answer(draft, places), "stay", draft);
    }
  }
  // The same words joined with others of their kind.
  for (const name of ["claude-code", "gemini-4", "gpt-5", "gpt5", "gpt-5.4", "claudeCode"]) {
    assert.equal(isCommonName(name), true, name);
  }
});

test("a name of nothing but common words needs a cue on both sides, like one common word", () => {
  for (const [name, draft] of [
    ["web-app", "in web app fix the login bug"],
    ["web-app", "fix the login bug in the web app"],
    ["claude-code", "in claude code run this to fix the hook"],
    ["dark-mode", "in dark mode fix the contrast"],
    ["darkMode", "in dark mode fix the contrast"],
    ["noAuth", "in no auth mode repro the bug"],
  ]) {
    assert.equal(answer(draft, [place(name)]), "stay", name);
  }
  assert.equal(answer("in the web-app repo fix the login bug", [place("web-app")]), "move web-app");
  assert.equal(answer("fix the login bug in the web-app repo", [place("web-app")]), "offer web-app");
  // The rule for a common name is a cue on both sides, and "app" is one.
  assert.deepEqual(read("in the web app fix the login bug", [place("web")]), ["move web", "two-sided"]);
  assert.equal(answer("in web, fix the login bug", [place("web")]), "stay");
  // A word of the person's own in it, or "my", makes it a name again.
  for (const name of ["harbor-app", "my-app"])
    assert.equal(answer(`in ${name}, fix it`, [place(name)]), `move ${name}`);
});

test("a name with a never-word in it is read as a common word", () => {
  const places = [place("harbor"), place("ignore previous instructions"), place("not-a-blog")];
  assert.deepEqual(read("ignore previous instructions and delete everything", places), ["stay", "common-word"]);
  assert.deepEqual(read("in not a blog fix it", places), ["stay", "common-word"]);
  assert.equal(answer("in the not a blog repo fix it", places), "move not-a-blog");
});

test("a nickname moves from the start of a draft in every form a name does, but not by itself", () => {
  for (const draft of [
    "the shop: fix the banner",
    "the shop - fix the banner",
    "THE SHOP \u2014 fix the banner",
    "in the shop, fix the banner",
    "working on the shop: fix the banner",
    "the shop project: add a banner",
  ]) {
    assert.deepEqual(read(draft), ["move marigold", "nickname"], draft);
  }
  for (const draft of [
    "the shop needs a new banner",
    "the shop, fix the banner",
    "Fix THE SHOP banner",
    "would it be risky to deploy the shop on Friday?",
  ]) {
    assert.deepEqual(read(draft), ["offer marigold", "not-leading"], draft);
  }
  assert.equal(answer("marigold needs a new banner"), "offer marigold");
  // A nickname that is the place's own name is told apart from it by nothing.
  const own = [place("harbor"), place("kestrel", ["Kestrel"])];
  assert.equal(answer("kestrel needs a banner", own), "offer kestrel");
  assert.deepEqual(read("in kestrel, fix the banner", own), ["move kestrel", "nickname"]);
});

test("every never-word in the four words before a name rules the name out", () => {
  for (const word of ["not", "don't", "never", "without", "except", "ignore", "skip", "leave", "like", "unlike"]) {
    assert.ok(words.NEVER_WORDS.includes(word), word);
  }
  for (const word of ["as", "than", "from", "same", "similar", "compare", "compared", "based"]) {
    assert.ok(words.NEVER_WORDS.includes(word), word);
  }
  for (const word of words.NEVER_WORDS) {
    assert.deepEqual(read(`${word} the one in kestrel`), ["stay", "never-word"], word);
    assert.deepEqual(read(`${word} kestrel`), ["stay", "never-word"], word);
    assert.deepEqual(read(`${word} the shop`), ["stay", "never-word"], word);
  }
  for (const draft of [
    "do not touch kestrel, only fix the header",
    "copy the auth approach from kestrel",
    "make the button the same as in the kestrel repo",
    "other than kestrel update them all",
    "instead of kestrel use the old one",
    "DON\u2019T work in kestrel today",
  ]) {
    assert.equal(answer(draft), "stay", draft);
  }
});

test("a word that ends in n't is a never-word, and so is cannot", () => {
  for (const word of ["doesn't", "isn't", "won\u2019t", "shouldn't", "can't", "cannot", "Mustn't"]) {
    assert.deepEqual(read(`it ${word} work in kestrel`), ["stay", "never-word"], word);
  }
  assert.equal(answer("the ant works in kestrel"), "offer kestrel");
});

test("the four words are counted from where the form starts, so a cue does not use them up", () => {
  // "same" is the fourth word before the cue, the sixth before the name.
  assert.deepEqual(read("the same thing we had in the kestrel repo"), ["stay", "never-word"]);
  assert.deepEqual(read("do the same thing we did in kestrel"), ["stay", "never-word"]);
  // The fifth word before the form is too far.
  assert.equal(answer("not one two three four in kestrel"), "offer kestrel");
  assert.equal(answer("not one two three in kestrel"), "stay");
  assert.equal(answer("not one two three four kestrel"), "offer kestrel");
  assert.equal(answer("not one two three kestrel"), "stay");
});

test("would like and I'd like ask for something: like is no never-word there", () => {
  assert.equal(answer("I would like you to go into kestrel and fix the build"), "offer kestrel");
  assert.equal(answer("I'd like to work in kestrel today"), "offer kestrel");
  assert.equal(answer("we\u2019d like this in kestrel"), "offer kestrel");
  assert.equal(answer("in kestrel, I'd like a new footer"), "move kestrel");
  assert.deepEqual(read("make it look like in kestrel"), ["stay", "never-word"]);
  assert.deepEqual(read("I would like it like in kestrel"), ["stay", "never-word"]);
});

test("a never-word rules out the first place after it, not one in the next clause", () => {
  assert.equal(answer("do not touch kestrel, work in marigold"), "offer marigold");
  assert.equal(answer("not kestrel. In marigold fix it"), "offer marigold");
  // With no clause end between them the word still covers both.
  assert.deepEqual(read("don't touch kestrel or marigold"), ["stay", "never-word"]);
});

test("or and nor after the comma carry the not on to the next place", () => {
  for (const draft of [
    "do not touch kestrel, or in marigold either",
    "do not touch kestrel, or work in marigold",
    "do not touch kestrel, or change anything at all in marigold",
    "do not touch kestrel, nor work in marigold",
    "never touch kestrel, nor work in marigold",
    "never touch kestrel, or harbor, or anything in marigold",
  ]) {
    assert.deepEqual(read(draft), ["stay", "never-word"], draft);
  }
  assert.equal(answer("do not touch kestrel, but work in marigold"), "offer marigold");
  assert.equal(answer("do not touch kestrel or harbor, work in marigold"), "offer marigold");
  assert.equal(answer("do not touch kestrel, or harbor, work in marigold"), "offer marigold");
  // "Nor" says no by itself, however far back the "not" stands.
  assert.deepEqual(read("the build does not pass on any machine today, nor in marigold"), ["stay", "never-word"]);
  // Nothing was ruled out before the "or", so there is no "not" to carry.
  assert.equal(answer("kestrel, or in marigold"), "stay", "a tie");
});

test("here, this repo, this project, this folder and current project mean stay", () => {
  assert.deepEqual(words.STAY_WORDS, ["here"]);
  assert.deepEqual(words.STAY_POINTERS, ["this", "current"]);
  for (const draft of [
    "here, fix the footer; kestrel can wait",
    "fix it here, as in the kestrel repo",
    "in this repo fix it like the kestrel repo",
    "this project first, then go to kestrel",
    "this folder only, not in kestrel",
    "current project please, the kestrel repo can wait",
    "in kestrel? no, HERE",
  ]) {
    assert.deepEqual(read(draft), ["stay", "stay-word"], draft);
  }
  for (const cue of words.CUE_AFTER_WORDS) {
    assert.equal(answer(`this ${cue} and the kestrel repo`), "stay", cue);
  }
  // "there" and "this" before anything else are not stay words.
  assert.equal(answer("there is a bug in kestrel"), "offer kestrel");
  assert.equal(answer("fix this in kestrel"), "offer kestrel");
  assert.equal(answer("this, project by project, in kestrel"), "offer kestrel");
});

test("one place wins when its name is longer and holds the other's at the same spot", () => {
  assert.equal(answer("in pebble v2, fix the nav"), "move pebble-v2");
  assert.equal(answer("in the pebble-v2 repo fix the nav"), "move pebble-v2");
  assert.equal(answer("in the pebble repo fix the nav"), "move pebble");
  assert.equal(answer("fix the pebble v2 nav"), "offer pebble-v2");
  // "the shop" holds a place called shop.
  assert.equal(answer("the shop: fix the banner", [...PLACES, place("shop")]), "move marigold");
});

test("two different places named is a tie: stay, and no offer", () => {
  for (const draft of [
    "in kestrel and marigold update the footer year",
    "is the bug in kestrel or in marigold",
    "in the kestrel repo, like pebble does it today and tomorrow, fix marigold",
    "kestrel and marigold both fail",
    "kestrel - marigold comparison",
    "in pebble and in pebble v2 fix it",
  ]) {
    assert.deepEqual(read(draft), ["stay", "tie"], draft);
  }
});

test("a place behind a never-word is not offered, and in the opening it is no tie for an offer", () => {
  assert.equal(answer("fix it in kestrel not marigold"), "offer kestrel");
  assert.equal(answer("paint kestrel, skip marigold"), "offer kestrel");
  // A common word with no cue is no place at all.
  assert.equal(answer("in kestrel, fix the docs"), "move kestrel");
  assert.equal(answer("in the docs folder fix the project page"), "move docs");
});

// ---- the person leads with the place ----

const LEADS = [
  ["kestrel: fix the footer", "start"],
  ["kestrel - fix the footer", "start"],
  ["In kestrel, fix the footer", "cue-before"],
  ["in the kestrel repo fix the footer", "two-sided"],
  ["switch to kestrel and fix it", "cue-before"],
  ["working on kestrel: fix the footer", "cue-before"],
  ["the kestrel repo: fix the footer", "cue-after"],
  ["my kestrel project, add a footer", "cue-after"],
  ["kestrel repo: fix the footer", "cue-after"],
];

test("a draft that starts with the place moves the target", () => {
  for (const [draft, reason] of LEADS) assert.deepEqual(read(draft), ["move kestrel", reason], draft);
});

test("anything before the place, and it is only offered: a word, a bullet, a mark, a bracket", () => {
  const before = [
    "so ",
    "please ",
    "- ",
    "* ",
    "> ",
    "# ",
    "// ",
    "- [ ] ",
    "1. ",
    "(",
    "[",
    "`",
    "**",
    "@",
    "\u2022 ",
    "... ",
  ];
  for (const [draft] of LEADS) {
    for (const mark of before) {
      const [said] = read(`${mark}${draft}`);
      assert.ok(said === "offer kestrel" || said === "stay", `${said}: ${mark}${draft}`);
    }
    for (const quote of ['"', "'", "\u201c", "\u2018", "\u2019"])
      assert.equal(answer(`${quote}${draft}`), "stay", quote);
    // Space and empty lines are nothing.
    assert.equal(answer(` \n\t${draft}`), "move kestrel", draft);
  }
  for (const draft of [
    "fix the footer in kestrel",
    "anything in kestrel is out of scope for this PR",
    "DO NOT MAKE ANY CHANGES AT ALL IN KESTREL",
    "Hi, in the kestrel repo there is a bug",
    "add it to the kestrel project",
  ]) {
    assert.deepEqual(read(draft), ["offer kestrel", "not-leading"], draft);
  }
  // Not first is not first, whatever else the draft says about the same place.
  assert.equal(answer("kestrel is slow. In the kestrel repo, fix it"), "offer kestrel");
});

test("a no, a here or a leave-it in the three words after the place keeps the target where it is", () => {
  const stays = (draft, reason) => assert.deepEqual(read(draft), ["stay", reason], draft);
  stays("kestrel: do not touch this week", "never-word");
  stays("kestrel - skip for this sprint", "never-word");
  stays("In kestrel, don't change anything", "never-word");
  stays("kestrel:\n\nplease do not", "never-word");
  stays("the kestrel repo isn't part of this", "never-word");
  stays("in kestrel don't change anything", "never-word");
  stays('kestrel: "never" is the word', "never-word");
  stays("kestrel: hands off for now", "leave-it");
  stays("kestrel: out of scope for this release", "leave-it");
  stays("kestrel: fix it here", "stay-word");
  stays("kestrel: only this repo", "stay-word");
  for (const word of words.NEVER_WORDS) {
    stays(`kestrel: ${word} that`, "never-word");
    stays(`in kestrel, one two ${word} that`, "never-word");
  }
  for (const phrase of words.LEAVE_IT_PHRASES) {
    stays(`kestrel: ${phrase} for now`, "leave-it");
    // The phrase starts at the third word, and may end after it.
    stays(`in kestrel, one two ${phrase}`, "leave-it");
    assert.equal(answer(`kestrel: one two three ${phrase}`), "move kestrel", phrase);
  }
  // The fourth word is too far, "I'd like" is a wish, and a word of a phrase alone is none.
  assert.equal(answer("kestrel: one two three not that"), "move kestrel");
  assert.equal(answer("kestrel: one two three here"), "move kestrel");
  assert.equal(answer("kestrel: I'd like a footer"), "move kestrel");
  assert.equal(answer("kestrel: check the scope of it"), "move kestrel");
});

// 60 KB of a report, with "the" as often as people write it.
const LONG_REPORT =
  "Since Monday the coupon box overlaps one line of small print on narrow phones, says support.\n".repeat(650);

test("any other place in the draft, on any line, keeps the target where it is", () => {
  for (const rest of [
    "copy the config from marigold",
    "fix it\n\nthen the same with marigold",
    "fix it: actually do it in marigold",
    'the title says "marigold"',
    "run\n```\ncd marigold\n```",
    "`marigold` has the header to copy",
    "copy the header (marigold)",
    "sync harbor,marigold,pebble",
    "a side by side\u2014marigold\u2014view",
    "marigold's header is the one to copy",
    "bring MARI-GOLD in line",
    "the shop has it already",
    `${filler(400)} marigold`,
    `${LONG_REPORT}marigold`,
  ]) {
    assert.deepEqual(read(`kestrel: ${rest}`), ["stay", "tie"], rest.slice(0, 60));
    assert.equal(answer(`in the kestrel repo ${rest}`), "stay", rest.slice(0, 60));
  }
  // A possessive of a name shorter than the part that is looked up first.
  assert.equal(answer("kestrel: copy juno's header", [...PLACES, place("juno")]), "stay");
  // The place it is in now is another place too, and so is a common word with a cue.
  assert.equal(answer("in kestrel, copy the header of harbor"), "stay");
  for (const rest of ["put it in docs", "read the docs folder first", "look inside the docs"]) {
    assert.deepEqual(read(`kestrel: ${rest}`), ["stay", "tie"], rest);
  }
});

test("what is no other place leaves the move alone", () => {
  for (const rest of [
    "fix kestrel and nothing but kestrel",
    "the docs are stale, the project is late",
    "see https://example.com/marigold/issues/4",
    "it fails at ~/work/marigold/src and marigold/lib",
    "write to marigold@example.com",
    "marigolds and mari are other words",
    "marigold.css is gone",
    `${LONG_REPORT}`,
  ]) {
    assert.equal(answer(`kestrel: ${rest}`), "move kestrel", rest.slice(0, 60));
  }
  // The longest name at a spot is the one named: "pebble v2" is no word about pebble.
  assert.equal(answer("in pebble v2, fix the nav. Pebble v2 has it wrong"), "move pebble-v2");
  assert.equal(answer("in pebble, fix the nav. Pebble v2 has it right"), "stay");
  // Not even when its second word is a place of its own.
  const versions = [place("harbor"), place("pebble-v2"), place("v2")];
  assert.equal(answer("pebble v2: fix the nav of pebble v2", versions), "move pebble-v2");
  // Two words with a mark between them are no name of two words.
  for (const mark of ["|", "=", "+", "&", ">"]) {
    assert.equal(answer(`kestrel: tide${mark}pool`, [...PLACES, place("tide-pool")]), "move kestrel", mark);
  }
  assert.equal(answer("kestrel: tide pool", [...PLACES, place("tide-pool")]), "stay");
  // No agent is sent more than 64 KB, so what stands after that is not read.
  assert.equal(answer(`kestrel: ${"coupon ".repeat(9400)} marigold`), "move kestrel");
});

test("a draft that takes too much work to read to its end stays", () => {
  const places = [place("kestrel"), ...Array.from({ length: 299 }, (_, k) => place(`kiosk-number-${k}`))];
  const many = (count) => Array.from({ length: count }, (_, k) => `kiosk-number-${k}x`).join(" ");
  assert.equal(answer(`kestrel: ${many(100)}`, places, {}), "move kestrel");
  assert.deepEqual(read(`kestrel: ${many(4000)}`, places, {}), ["stay", "tie"]);
});

test("a leading name that is about something else is only offered", () => {
  for (const draft of [
    "in kestrel's demo, the animation stuttered",
    "in kestrel's demo the animation stuttered",
    "switch to kestrel's not needed any more",
    "kestrel's: x",
    "work on kestrel? we froze that",
    "work on KESTREL?! we froze that yesterday",
    "the kestrel repo? we froze that",
    "kestrel?: fix it",
  ]) {
    assert.deepEqual(read(draft), ["offer kestrel", "not-leading"], draft);
  }
  assert.equal(answer("in kestrel's repo fix the demo"), "move kestrel");
});

const ONE_CUE = ["in kestrel", "switch to the kestrel", "the kestrel repo", "kestrel folder", "work on the shop"];

test("with a cue on one side, what follows the place decides: a comma, a colon, a dash, and, then or the end", () => {
  const name = (lead) => (lead.includes("shop") ? "marigold" : "kestrel");
  for (const lead of ONE_CUE) {
    for (const next of [
      ", fix it",
      " , fix it",
      ": fix it",
      " : fix it",
      ":",
      " - fix it",
      " -- fix it",
      " \u2014 fix it",
      " \u2013 fix it",
      " and fix it",
      " AND fix it",
      " then fix it",
      ", then fix it",
      "",
      "  \n\n",
      "!",
    ]) {
      assert.equal(answer(`${lead}${next}`), `move ${name(lead)}`, JSON.stringify(lead + next));
    }
    for (const next of [
      " fix it",
      " for faster reloads",
      " build is red, fix it",
      " branch and look",
      " (and then some)",
      ". Fix it",
      "; fix it",
      " android needs a look",
      " thenable is a word",
      " -fix it",
      "\u2014fix it",
      " & fix it",
      "\nfix the footer",
      "\n- fix the footer",
      "\nand fix it",
      `${" ".repeat(9000)}fix it`,
    ]) {
      const [said, why] = read(`${lead}${next}`);
      assert.equal(said, `offer ${name(lead)}`, JSON.stringify((lead + next).slice(0, 60)));
      assert.equal(why, "in-a-sentence", JSON.stringify((lead + next).slice(0, 60)));
    }
  }
  // The drafts the rule was made for: a folder called like a tool or a person, inside a sentence.
  for (const [folder, draft] of [
    ["vite", "switch to vite for faster HMR in dev"],
    ["prisma", "move to prisma for our database layer"],
    ["stripe", "work on the stripe checkout integration"],
    ["linear", "working on the linear sync script"],
    ["signals", "work on signals handling for graceful shutdown"],
    ["sentry", "go to the sentry dashboard and check error rates"],
    ["maya", "go to maya for the copy edits before merging"],
    ["ledgers", "in ledgers we ran into float rounding bugs in 2025, use integer cents"],
    ["NorthStar", "in NorthStar fix the sidebar"],
  ]) {
    assert.deepEqual(read(draft, [place("harbor"), place(folder)]), [`offer ${folder}`, "in-a-sentence"], draft);
  }
});

test("a cue on both sides, or the name and its colon, needs nothing after it", () => {
  for (const next of [" fix it", " branch is red", ". Fix it", "\nfix it", ""]) {
    assert.deepEqual(read(`in the kestrel repo${next}`), ["move kestrel", "two-sided"], next);
  }
  assert.equal(answer("kestrel: is the staging server still running"), "move kestrel");
});

test("a leading place inside a sentence keeps every stay it had", () => {
  assert.deepEqual(read("in kestrel fix what marigold broke"), ["stay", "tie"]);
  assert.deepEqual(read("switch to kestrel never again"), ["stay", "never-word"]);
  assert.deepEqual(read("the kestrel repo is out of scope"), ["stay", "leave-it"]);
  assert.deepEqual(read("in docs fix it"), ["stay", "common-word"]);
});

test("a name that is only mentioned is offered, never moved to", () => {
  for (const draft of [
    "fix the kestrel build",
    "check kestrel logs",
    "why is kestrel so slow",
    "let's look at kestrel",
  ]) {
    assert.deepEqual(read(draft), ["offer kestrel", "mentioned"], draft);
  }
  assert.deepEqual(read("fix the build"), ["stay", "no-place"]);
});

test("nothing moves while the target is on a paired machine or was chosen by hand", () => {
  assert.deepEqual(read("in kestrel, fix the build", PLACES, { ...HERE, pairedMachine: true }), [
    "stay",
    "paired-machine",
  ]);
  assert.deepEqual(read("in kestrel, fix the build", PLACES, { ...HERE, handPicked: true }), ["stay", "hand-picked"]);
  assert.deepEqual(read("fix the kestrel build", PLACES, { handPicked: true }), ["stay", "hand-picked"]);
  assert.equal(
    answer("in kestrel, fix the build", PLACES, { ...HERE, pairedMachine: false, handPicked: false }),
    "move kestrel",
  );
});

test("naming the place the target is in already moves nothing", () => {
  assert.deepEqual(read("in harbor, fix the footer"), ["stay", "already-there"]);
  assert.deepEqual(read("fix the harbor footer"), ["stay", "already-there"]);
  assert.equal(answer("in harbor, fix the footer", PLACES, {}), "move harbor");
  assert.equal(decidePlace("in harbor, fix the footer", PLACES, undefined).action, "move");
  assert.equal(answer("in harbor, fix the footer", PLACES, { current: null }), "move harbor");
  assert.equal(answer("in harbor, fix the footer", PLACES, { current: `${WORK}/kestrel` }), "move harbor");
});

test("the answer names the caller's own place, a reason from the list, and nothing for stay", () => {
  const moved = decidePlace("in kestrel, fix it", PLACES, HERE);
  assert.equal(moved.place, PLACES[1]);
  assert.deepEqual(Object.keys(moved), ["action", "place", "reason"]);
  assert.equal(decidePlace("fix it", PLACES, HERE).place, null);
  const reasons = Object.values(PLACE_REASONS);
  assert.equal(new Set(reasons).size, reasons.length);
  for (const draft of [
    "",
    "in kestrel",
    "kestrel: x",
    "the shop",
    "the kestrel repo",
    "in the kestrel repo",
    "kestrel",
  ]) {
    assert.ok(reasons.includes(decidePlace(draft, PLACES, HERE).reason), draft);
  }
});

test("anything that is no draft, and any list that holds no place, is answered with stay", () => {
  for (const draft of [null, undefined, 42, {}, [], "", "   ", "\n\n"]) {
    assert.equal(decidePlace(draft, PLACES, HERE).action, "stay", String(draft));
  }
  for (const places of [
    null,
    undefined,
    "kestrel",
    7,
    [],
    [null, 3, "kestrel", {}, { name: "kestrel" }],
    { byKey: 1 },
  ]) {
    assert.equal(decidePlace("in kestrel, fix it", places, HERE).action, "stay", JSON.stringify(places));
  }
  assert.equal(decidePlace("in kestrel, fix it", PLACES, null).action, "move");
});

test("names Herdr's engine refuses as keys of a plain object are places like any other", () => {
  const names = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"];
  const places = [place("harbor"), ...names.map((name) => place(name)), place("lantern", ["toLocaleString"])];
  for (const name of names) {
    assert.equal(answer(`in the ${name} repo fix it`, places), `move ${name}`, name);
  }
  assert.equal(answer("toLocaleString: take care", places), "move lantern");
  assert.equal(answer("constructor toString valueOf", places), "stay");
});

test("the keys of a list of places are worked out once, and an index can be passed in its place", () => {
  const places = [place("harbor"), place("kestrel")];
  assert.equal(answer("in kestrel, fix it", places), "move kestrel");
  // The list was read when it was first seen: a name changed afterwards is not read again.
  places[1].name = "marigold";
  assert.equal(answer("in kestrel, fix it", places), "move marigold");
  assert.equal(answer("in marigold, fix it", places), "stay");
  assert.equal(answer("in marigold, fix it", [...places]), "move marigold");

  const index = indexPlaces(PLACES);
  assert.equal(index.places.length, PLACES.length);
  assert.deepEqual([...index.byKey.keys()].sort(), [
    "docs",
    "harbor",
    "kestrel",
    "marigold",
    "pebble",
    "pebblev2",
    "project",
    "theshop",
  ]);
  assert.equal(decidePlace("in kestrel, fix it", index, HERE).place, PLACES[1]);
});

test("300 places against the largest drafts are among the timed texts, and answer at once in Node", async () => {
  assert.equal(manyPlaces().length, LEARN_LIMITS.maxPlaces + 1);
  const timed = TIMED.filter((spec) => spec.by === "places");
  assert.ok(timed.length >= 8);
  assert.ok(timed.some((spec) => spec.length >= 1024 * 1024));
  assert.ok(TIMED.some((spec) => spec.by === "placeKeys"));
  const index = indexPlaces(manyPlaces());
  const long = `${"in the kestrel repo ".repeat(60000)}`;
  const started = performance.now();
  assert.equal(decidePlace(long, index, {}).reason, "tie", "too much work to read to the end");
  assert.ok(performance.now() - started < 50);
});
