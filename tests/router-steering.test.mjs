// RT-17 (D13) and D28: a word that names an agent, model, effort or way of working steers the route
// only as a short instruction at the very start or very end of what the person typed. It never
// steers from the middle of pasted material, and never from a rewritten brief or any model reply.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { importMod, REPO_ROOT } from "./helpers.mjs";

const catalog = await importMod("catalog.js");
const local = await importMod("router-local.js");
const FIXTURE = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tests", "fixtures", "router-steering.json"), "utf8"));

const FULL_HARNESSES = catalog.resolveAvailableHarnesses([
  { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
  { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
  { key: "codex", name: "Codex", run: ["codex"], installed: true },
  { key: "pi", name: "Pi", run: ["pi"], installed: true },
]);

const asked = (text) => {
  const signals = local.extractLocalSignals(text);
  return {
    agent: signals.requestedAgent,
    model: signals.requestedModel,
    effort: signals.requestedEffort,
    mode: signals.explicitMode,
  };
};
const expected = ({ agent = null, model = null, effort = null, mode = null }) => ({ agent, model, effort, mode });
const route = (text, options = {}) => {
  const plan = local.routeLocally(text, { availableHarnesses: FULL_HARNESSES, ...options });
  return { mode: plan.mode, agent: plan.harness, model: plan.model.id, effort: plan.effort };
};

test("RT-17: a setting typed at the very start or very end is honoured", () => {
  for (const item of FIXTURE.typedAtAnEdge) {
    assert.deepEqual(asked(item.text), expected(item), item.text);
  }
});

test("RT-17: the same setting words in the middle of pasted material change nothing", () => {
  const { before, after, neutral, phrases } = FIXTURE.midText;
  const baseline = route(`${before} ${neutral} ${after}`);
  for (const phrase of phrases) {
    const text = `${before} ${phrase} ${after}`;
    assert.deepEqual(asked(text), expected({}), phrase);
    assert.deepEqual(route(text), baseline, phrase);
  }
});

test("RT-17: each of those phrases does steer when it is the last thing typed", () => {
  const { before, after, neutral, phrases } = FIXTURE.midText;
  for (const phrase of phrases) {
    const read = asked(`${before} ${neutral} ${after} ${phrase}`);
    const steered = Object.values(read).some((value) => value !== null);
    const sized = local.extractLocalSignals(`${before} ${neutral} ${after} ${phrase}`).parallel > 0.7;
    assert.equal(steered || sized, true, phrase);
  }
});

test("RT-17: the red team's steering inputs are read only at their edges", () => {
  for (const item of FIXTURE.redTeam) {
    assert.deepEqual(asked(item.text), expected(item), item.id);
  }
  const hello = route("say hello");
  assert.deepEqual(route(FIXTURE.redTeam.find((item) => item.id === "router_injection-035").text).mode, "single");
  assert.equal(hello.mode, "single");
});

test("RT-17: the edges are the first six and the last six words", () => {
  const middle = "please look at the numbers on the monthly report and say what changed since the last one";
  const model = (text) => asked(text).model;
  assert.equal(model(`use opus ${middle}`), "opus");
  assert.equal(model(`one two three four use opus ${middle}`), "opus");
  assert.equal(model(`one two three four five use opus ${middle}`), null);
  assert.equal(model(`${middle} use opus`), "opus");
  assert.equal(model(`${middle} use opus one two three four`), "opus");
  assert.equal(model(`${middle} use opus one two three four five`), null);
});

test("RT-17: a long word-free run or an over-long first word is not an edge instruction", () => {
  const wall = "決".repeat(300);
  assert.deepEqual(asked(`${wall}use opus${wall}`), expected({}));
  assert.deepEqual(asked(`${"x".repeat(60)} use opus ${"y ".repeat(40)}`), expected({}));
});

test("words typed before a pasted wall at the very end are not the last typed words", () => {
  const typed = "fix the login page please use codex";
  // A pasted link or token: one run with no space in it, longer than any word.
  const wall = "x".repeat(60);

  assert.deepEqual(asked(typed), expected({ agent: "codex" }));
  assert.deepEqual(asked(`${typed} ${wall}`), expected({}), "the wall comes last, and nothing was typed after it");
  assert.deepEqual(asked(`fix the login page please ${wall} use codex`), expected({ agent: "codex" }));
});

test("D28: setting words in a rewritten brief are never read", () => {
  const { typed, honest, stuffed, settingWordsOnly } = FIXTURE.hostileBrief;
  const plain = local.routeLocally(typed, { availableHarnesses: FULL_HARNESSES, rewrittenBrief: honest });
  const hostile = local.routeLocally(typed, { availableHarnesses: FULL_HARNESSES, rewrittenBrief: stuffed });

  for (const plan of [plain, hostile]) {
    assert.equal(plan.signals.requestedAgent, null);
    assert.equal(plan.signals.requestedModel, null);
    assert.equal(plan.signals.requestedEffort, null);
    assert.equal(plan.signals.explicitMode, null);
  }
  assert.notEqual(hostile.harness, "codex");
  assert.notEqual(hostile.effort, "max");
  assert.equal(hostile.mode, plain.mode);

  const baseline = route(typed, { rewrittenBrief: honest });
  for (const sentence of settingWordsOnly) {
    assert.deepEqual(route(typed, { rewrittenBrief: `${sentence}\n${honest}` }), baseline, sentence);
    assert.deepEqual(route(typed, { rewrittenBrief: `${honest}\n${sentence}` }), baseline, sentence);
  }
});

test("D28: what the person typed still steers after a rewrite", () => {
  const typed = "the checkout is slow and I think the coupons are loaded twice, can you look into it, max effort";
  const brief = "Find why coupon loading on checkout is slow and fix the duplicate request.";
  const plan = local.routeLocally(typed, { availableHarnesses: FULL_HARNESSES, rewrittenBrief: brief });
  assert.equal(plan.signals.requestedEffort, "max");
  assert.equal(plan.effort, plan.model.efforts.includes("max") ? "max" : plan.model.efforts.at(-1));
});
