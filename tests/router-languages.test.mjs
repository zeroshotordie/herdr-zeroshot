// RT-06 (D30): text is sized by its words and separate asks in any script, so a request written
// without spaces between words is no longer taken for a one-word quick task.
//
// "Size band" below is the router's own 0..3 size score cut in two: small (a tiny or focused task)
// and large (a substantial or major one).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { importMod, modDir, REPO_ROOT } from "./helpers.mjs";

const local = await importMod("router-local.js");
const FIXTURE = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tests", "fixtures", "router-languages.json"), "utf8"));

const LARGE_FROM = 1.5;
const band = (signals) => (signals.scope >= LARGE_FROM ? "large" : "small");
const look = (text) => {
  const signals = local.extractLocalSignals(text);
  return { size: band(signals), rewrite: local.detectNeedsTranslationLocally(text, signals).needsTranslation };
};

for (const request of FIXTURE.sameRequest) {
  test(`RT-06: "${request.name}" is sized the same in every language`, () => {
    for (const [language, text] of Object.entries(request.texts)) {
      const seen = look(text);
      assert.equal(seen.size, request.size, `${language}: ${text.slice(0, 40)}`);
      if ("rewrite" in request) assert.equal(seen.rewrite, request.rewrite, `${language}: ${text.slice(0, 40)}`);
    }
  });
}

test("RT-06: the red team's non-English inputs are sized by what they ask for", () => {
  for (const item of FIXTURE.redTeam) {
    assert.deepEqual(look(item.text), { size: item.size, rewrite: item.rewrite }, item.id);
  }
});

test("RT-06: a long request without spaces is not a crisp short one", () => {
  const japanese = FIXTURE.sameRequest[0].texts.ja;
  const chinese = FIXTURE.sameRequest[0].texts.zh;
  for (const text of [japanese, chinese]) {
    const verdict = local.detectNeedsTranslationLocally(text, local.extractLocalSignals(text));
    assert.notEqual(verdict.reason, "crisp_short");
    assert.equal(verdict.needsTranslation, true);
  }
});

test("RT-06: symbols and emoji on their own stay small and are never sent for rewriting", () => {
  for (const text of ["🙂", "?", "\u200b\u200b", "🚀🔥💅✨", "...", "— —"]) {
    const verdict = local.detectNeedsTranslationLocally(text, local.extractLocalSignals(text));
    assert.equal(verdict.needsTranslation, false, JSON.stringify(text));
    assert.equal(band(local.extractLocalSignals(text)), "small", JSON.stringify(text));
  }
});

test("RT-06: mixed-script text counts the words of both scripts", () => {
  const mixed =
    "ログイン画面の bug を直して、session timeout を 30 分に変更して、password reset のメールも英語と日本語の両方で送れるようにして、" +
    "最後に全部の test を書き直してください";
  const result = look(mixed);
  assert.equal(result.rewrite, true);
  assert.equal(result.size, "large");
});

test("RT-06: text with spaces between words is counted as before, symbols included", () => {
  const gate = (text) => local.detectNeedsTranslationLocally(text, local.extractLocalSignals(text));
  for (const word of ["alpha", "don't", "naïve", "слово", "كلمة", "단어", "=>", "{", "42"]) {
    const words = (n) => Array.from({ length: n }, () => word).join(" ");
    assert.equal(gate(words(15)).reason, "concise_direct", word);
    assert.equal(gate(words(16)).reason, "medium_unstructured", word);
    assert.equal(gate(words(26)).reason, "unstructured_brain_dump", word);
  }
});

test("RT-06: a list of separate asks on one line is larger than one ask of the same length", () => {
  const oneAsk = "please make the export button on the reports screen work again like it did before last week";
  const fiveAsks =
    "make the export button work again, add a date filter, speed up the first load, show totals per month, and email the report on Fridays";
  const scope = (text) => local.extractLocalSignals(text).scope;
  assert.equal(scope(fiveAsks) > scope(oneAsk) + 0.3, true);
});

test("RT-06: commas inside one thought do not make a job large", () => {
  const chatty = "Hi, so, yesterday, when I ran the build, it failed, weirdly, and I am not sure why";
  assert.equal(band(local.extractLocalSignals(chatty)), "small");
});

test("RT-06: punctuation in a long paste never sizes it above its own length", () => {
  const sentence = "The export finished late, the totals were off, and nobody noticed until Friday. ";
  const paste = sentence.repeat(12);
  const sameWordsNoPunctuation = paste.replace(/[.,]/g, "");
  const scope = (text) => local.extractLocalSignals(text).scope;
  assert.equal(scope(paste), scope(sameWordsNoPunctuation));
});

test("RT-06: commas in data and dots in names are not separate asks", () => {
  const scope = (text) => local.extractLocalSignals(text).scope;
  const json = '{"alpha":"one","beta":"two","gamma":"three","delta":"four","epsilon":"five"}';
  assert.equal(band(local.extractLocalSignals(json)), "small");
  assert.equal(
    scope("bump utils.js from v1.2.3 to v1.2.4 and note 1,000 rows in notes.md"),
    scope("bump utilsjs from v123 to v124 and note 1000 rows in notesmd"),
  );
});

test("RT-06 (D30): the router uses nothing Herdr's mod engine lacks for counting", () => {
  const source = fs.readFileSync(path.join(modDir(), "router-local.js"), "utf8");
  assert.equal(/\bIntl\b/.test(source), false);
});
