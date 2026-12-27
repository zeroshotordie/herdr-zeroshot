// The router's keyword lists, pinned phrase by phrase. The lists decide what kind of work a text
// describes; the router looks every word of the text up in them in one pass, so these tests hold
// the lists and the whole-word rule still.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { importMod, REPO_ROOT } from "./helpers.mjs";

const local = await importMod("router-local.js");
const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tests", "fixtures", "router-keywords.json"), "utf8"));

// How a hit in each list shows in the signals, and what the signal reads without one.
const SHOWS = {
  ui: { hit: (s) => s.uiFrontend >= 0.78, miss: (s) => s.uiFrontend === 0.08 },
  backend: { hit: (s) => s.backendSystems >= 0.78, miss: (s) => s.backendSystems === 0.08 },
  testing: { hit: (s) => s.testing === 0.84, miss: (s) => s.testing === 0.08 },
  research: { hit: (s) => s.research === 0.8, miss: (s) => s.research === 0.1 },
  multimodal: { hit: (s) => s.multimodal === 0.82, miss: (s) => s.multimodal === 0.06 },
  debugging: { hit: (s) => s.debugging === 0.84, miss: (s) => s.debugging === 0.08 },
  prose: { hit: (s) => s.isTechnical === 0.15, miss: (s) => s.isTechnical === 0.9 },
  parallel: { hit: (s) => s.parallel === 0.88, miss: (s) => s.parallel === 0.15 },
  ambiguity: { hit: (s) => s.ambiguity === 0.82, miss: (s) => s.ambiguity !== 0.82 },
  planExecute: { hit: (s) => s.planExecuteLoop === 0.84, miss: (s) => s.planExecuteLoop === 0.18 },
  quick: { hit: (s) => s.ambiguity === 0.12, miss: (s) => s.ambiguity !== 0.12 },
  deep: { hit: (s) => s.depth >= 1.8, miss: (s) => s.depth < 1.8 },
};

const titleCase = (phrase) => phrase.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());

for (const [list, parts] of Object.entries(fixture.lists)) {
  const phrases = parts.flat();

  test(`Every "${list}" keyword counts as whole words, in any letter case`, () => {
    for (const phrase of phrases) {
      for (const written of [phrase, phrase.toUpperCase(), titleCase(phrase)]) {
        for (const text of [written, `so ${written} then`, `(${written}).`, `so\n${written}\nthen`]) {
          assert.equal(SHOWS[list].hit(local.extractLocalSignals(text)), true, `${list}: ${JSON.stringify(text)}`);
        }
      }
    }
  });

  test(`No "${list}" keyword counts inside a longer word`, () => {
    for (const phrase of phrases) {
      for (const text of [`zz${phrase}zz`, `so zz${phrase}zz then`, `9${phrase}_`]) {
        assert.equal(SHOWS[list].miss(local.extractLocalSignals(text)), true, `${list}: ${JSON.stringify(text)}`);
      }
    }
  });
}

test("A phrase does not count when its last word runs on", () => {
  let checked = 0;
  for (const [list, parts] of Object.entries(fixture.lists)) {
    for (const phrase of parts.flat().filter((entry) => /[^a-z0-9]/.test(entry))) {
      // Only where the words before the last one are not keywords of this list themselves.
      const opening = phrase.slice(0, phrase.search(/[a-z0-9]+$/));
      if (!SHOWS[list].miss(local.extractLocalSignals(`${opening}zz`))) continue;
      assert.equal(SHOWS[list].miss(local.extractLocalSignals(`${phrase}zz`)), true, `${list}: ${phrase}zz`);
      assert.equal(SHOWS[list].miss(local.extractLocalSignals(`${phrase}_`)), true, `${list}: ${phrase}_`);
      checked += 1;
    }
  }
  assert.equal(checked > 60, true, `only ${checked} phrases checked`);
});

test("A list in two parts reads a hit in each part as stronger than two hits in one", () => {
  for (const [list, signal] of [
    ["ui", "uiFrontend"],
    ["backend", "backendSystems"],
  ]) {
    const [first, second] = fixture.lists[list];
    assert.equal(local.extractLocalSignals(`${first[0]} ${first[1]}`)[signal], 0.78);
    assert.equal(local.extractLocalSignals(`${second[0]} ${second[1]}`)[signal], 0.78);
    assert.equal(local.extractLocalSignals(`${first[0]} ${second[0]}`)[signal], 0.88);
  }
});

test("Phrases whose words may stand any whitespace apart are still read", () => {
  for (const [list, phrases] of Object.entries(fixture.spacedPhrases)) {
    for (const phrase of phrases) {
      for (const text of [phrase, `we do it ${phrase.toUpperCase()} here`]) {
        assert.equal(SHOWS[list].hit(local.extractLocalSignals(text)), true, `${list}: ${JSON.stringify(text)}`);
      }
      assert.equal(SHOWS[list].miss(local.extractLocalSignals(`zz${phrase}zz`)), true, `${list}: zz${phrase}zz`);
    }
  }
});

test("A phrase is read where its first word stands, not across a line break or a second space", () => {
  assert.equal(local.extractLocalSignals("dark mode").uiFrontend, 0.78);
  assert.equal(local.extractLocalSignals("dark\nmode").uiFrontend, 0.08);
  assert.equal(local.extractLocalSignals("dark  mode").uiFrontend, 0.08);
  assert.equal(local.extractLocalSignals("zzdark mode, then dark").uiFrontend, 0.08);
});

test("Letters are compared in lower case, so a Turkish capital İ beside a keyword reads as an i", () => {
  assert.equal(local.extractLocalSignals("APİ").backendSystems, 0.78);
});
