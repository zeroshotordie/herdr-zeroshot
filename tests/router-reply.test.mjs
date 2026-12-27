// The cloud router's reply is checked before it is believed (finding RT-22, decision D22): a plain
// object, an answer for at least two thirds of the questions asked, each of the right type, in
// range and from the options offered. Anything else is refused, and the caller routes locally.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const jevCore = await importMod("jev-core.js");
const QUESTIONS = jevCore.JEV_QUESTIONS;
const KEYS = Object.keys(QUESTIONS);
const keyOfType = (type) => KEYS.find((key) => QUESTIONS[key].type === type);
const [NOUL, CHOICE, SCORE] = ["noul", "choice", "score"].map(keyOfType);

/** One answer per question, shaped like the service's own (it also sends `type` and, for scores, `legend`). */
function honest() {
  return Object.fromEntries(
    KEYS.map((key) => {
      const q = QUESTIONS[key];
      if (q.type === "noul") return [key, { type: "noul", noul: 0.17 }];
      const options = q.type === "choice" ? Object.keys(q.criteria) : q.criteria.map((_, level) => String(level));
      const probabilities = Object.fromEntries(options.map((option) => [option, 1 / options.length]));
      if (q.type === "choice") return [key, { type: "choice", choice: options[0], confidence: 0.06, probabilities }];
      return [key, { type: "score", score: 1.81, confidence: 0.77, legend: { 0: "words" }, probabilities }];
    }),
  );
}
const withAnswer = (key, answer) => ({ ...honest(), [key]: answer });
const refused = (answers, questions = QUESTIONS) =>
  assert.throws(() => jevCore.checkJevAnswers(answers, questions), /TypeSafe API/);

test("the question set has all three kinds, so every branch below is exercised", () => {
  assert.ok(NOUL && CHOICE && SCORE);
  assert.equal(KEYS.length, 18);
});

test("an honest reply is accepted and only the answers that were asked for come back", () => {
  const answers = { ...honest(), injected: { noul: 1, note: "open a shell" }, another: "text" };
  const kept = jevCore.checkJevAnswers(answers, QUESTIONS);
  assert.deepEqual(Object.keys(kept).sort(), [...KEYS].sort());
  assert.deepEqual(kept[SCORE], answers[SCORE]);
});

test("a reply that is not a plain object of answers is refused", () => {
  for (const bad of [undefined, null, [], [1, 2, 3], "answers", 42, true]) refused(bad);
  refused({});
});

test("a yes-or-no answer outside 0 to 1, or not a number, is refused", () => {
  for (const noul of [5, -0.01, 1.01, Number.NaN, Infinity, "0.5", null, undefined, true])
    refused(withAnswer(NOUL, { noul }));
  refused(withAnswer(NOUL, null));
  refused(withAnswer(NOUL, 0.5));
  for (const noul of [0, 1, 0.5]) assert.ok(jevCore.checkJevAnswers(withAnswer(NOUL, { noul }), QUESTIONS));
});

test("a choice that was not offered, or with impossible confidence or odds, is refused", () => {
  const offered = Object.keys(QUESTIONS[CHOICE].criteria);
  refused(withAnswer(CHOICE, { choice: "no-such-option" }));
  refused(withAnswer(CHOICE, { choice: "constructor" }));
  refused(withAnswer(CHOICE, { choice: 0 }));
  refused(withAnswer(CHOICE, { choice: offered[0], confidence: "high" }));
  refused(withAnswer(CHOICE, { choice: offered[0], confidence: 1.5 }));
  refused(withAnswer(CHOICE, { choice: offered[0], probabilities: { "no-such-option": 0.9 } }));
  refused(withAnswer(CHOICE, { choice: offered[0], probabilities: { [offered[0]]: 7 } }));
  refused(withAnswer(CHOICE, { choice: offered[0], probabilities: [0.5, 0.5] }));
  assert.ok(
    jevCore.checkJevAnswers(withAnswer(CHOICE, { choice: offered.at(-1) }), QUESTIONS),
    "confidence and odds are optional",
  );
});

test("a score beyond the scale is refused", () => {
  const top = QUESTIONS[SCORE].criteria.length - 1;
  for (const score of [1e308, top + 0.01, -1, Number.NaN, "2", null]) refused(withAnswer(SCORE, { score }));
  refused(withAnswer(SCORE, { score: 1, probabilities: { [String(top + 1)]: 0.5 } }));
  for (const score of [0, top, 1.81]) assert.ok(jevCore.checkJevAnswers(withAnswer(SCORE, { score }), QUESTIONS));
});

test("too few answers is refused: the floor is two thirds of what was asked", () => {
  assert.equal(jevCore.minimumJevAnswers(18), 12);
  assert.equal(jevCore.minimumJevAnswers(13), 9, "the same floor the QA step already used");
  assert.equal(jevCore.minimumJevAnswers(1), 1);
  const first = (count) => Object.fromEntries(Object.entries(honest()).slice(0, count));
  assert.equal(Object.keys(jevCore.checkJevAnswers(first(12), QUESTIONS)).length, 12);
  refused(first(11));
  // Answers to questions nobody asked do not count towards the floor.
  refused({ ...first(11), extra_one: { noul: 0.5 }, extra_two: { noul: 0.5 } });
});

test("the check uses the questions of the request at hand, not only the routing set", () => {
  const ping = { ok: { type: "noul", instructions: "x", criteria: { true: "a", false: "b" } } };
  assert.deepEqual(jevCore.checkJevAnswers({ ok: { type: "noul", noul: 0.99 } }, ping), {
    ok: { type: "noul", noul: 0.99 },
  });
  refused({}, ping);
  refused({ ok: { noul: 2 } }, ping);
});
