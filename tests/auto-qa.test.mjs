// The review that runs without being asked: only for a rewrite of work that reads as large or as
// unclear, never in Raw, never on a score that is missing, and never for longer than its limit. A
// review that does not come back costs the launch nothing but the wait.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const core = await importMod("rewrite-core.js");
const pipeline = await importMod("rewrite-pipeline.js");

const MESSY =
  "hey so the importer is kind of a mess and i think we should maybe split it up somehow and also there are no tests at all which worries me a bit, can you sort it out";
const routing = (scope, ambiguity) => ({
  latencyMs: 1,
  answers: {
    is_technical_task: { noul: 0.95 },
    needs_prompt_translation: { noul: 0.9 },
    reasoning_depth: { score: 1.2 },
    ...(scope === undefined ? {} : { scope_size: { score: scope } }),
    ...(ambiguity === undefined ? {} : { has_high_ambiguity: { noul: ambiguity } }),
  },
});
const review = (dropped) => ({
  latencyMs: 1,
  answers: Object.fromEntries(
    core.JEV_INTERROGATION_KEYS.map((key) => {
      if (core.JEV_INTERROGATION_QUESTIONS[key].type === "score") return [key, { score: 2.9 }];
      return [key, { noul: key === "drops_user_details" ? dropped : 0.02 }];
    }),
  ),
});

/** One launch; `reviews` holds what the review was asked with, `stages` which rewrites ran. */
async function launch({ answers = routing(1.8, 0.1), reply = () => review(0.02), job = {}, draftTakes = 0 } = {}) {
  const reviews = [];
  const rewrites = [];
  let now = 1000;
  const res = await pipeline.runLaunchPipeline(
    { rawPrompt: MESSY, launchMode: "translate", jevEnabled: true, jevAvailable: true, ...job },
    {
      now: () => now,
      queryRoutingJev: async () => answers,
      queryInterrogationJev: async (payload, opts) => {
        reviews.push(opts);
        return reply(payload);
      },
      callTranslator: async ({ stage }) => {
        rewrites.push(stage);
        if (stage === "draft") now += draftTakes;
        return {
          ok: true,
          provider: "claude",
          structured: { title: "Split it", rewritten_prompt: `From the ${stage}.`, workstreams: [] },
        };
      },
    },
  );
  return { res, reviews, rewrites, stage: (name) => res.stages.find((s) => s.stage === name) };
}

test("a review is asked for from scope 1.75 or ambiguity 0.65 on, and for nothing less", () => {
  assert.deepEqual(
    [core.AUTO_QA_SCOPE_THRESHOLD, core.AUTO_QA_AMBIGUITY_THRESHOLD, core.AUTO_QA_TIMEOUT_MS],
    [1.75, 0.65, 12000],
  );
  for (const [signals, wanted] of [
    [{ scope: 1.75, ambiguity: 0 }, true],
    [{ scope: 1.7499, ambiguity: 0.6499 }, false],
    [{ scope: 0, ambiguity: 0.65 }, true],
    [{ scope: 3 }, true],
    [{ ambiguity: 1 }, true],
    [{ scope: Number.NaN, ambiguity: 0.9 }, true],
    [{ scope: 2, ambiguity: Number.NaN }, true],
  ]) {
    assert.equal(core.shouldAutoRunJevQa(signals), wanted, JSON.stringify(signals));
  }
});

test("a score that is missing or no finite number never asks for a review, and never throws", () => {
  const odd = [undefined, null, Number.NaN, Number.POSITIVE_INFINITY, "2", "0.9", true, {}, [3]];
  for (const value of odd) {
    assert.equal(core.shouldAutoRunJevQa({ scope: value, ambiguity: value }), false, String(value));
  }
  for (const none of [undefined, null, {}, 7, "scope", []]) assert.equal(core.shouldAutoRunJevQa(none), false);
});

test("Translate: a large or an unclear task is reviewed, any other is not", async () => {
  for (const [answers, ran] of [
    [routing(1.75, 0.1), true],
    [routing(1.0, 0.65), true],
    [routing(1.74, 0.64), false],
    [routing(undefined, undefined), false],
    [routing("many", undefined), false],
  ]) {
    const { res, reviews } = await launch({ answers });
    assert.equal(reviews.length, ran ? 1 : 0, JSON.stringify(answers.answers));
    assert.equal(res.autoQaRan, ran);
    assert.equal(Boolean(res.findings), ran);
    assert.equal(res.usedRewrite, true);
  }
});

test("a review that finds a dropped detail gets the draft revised", async () => {
  const { res, rewrites } = await launch({ reply: () => review(0.91) });
  assert.deepEqual(rewrites, ["draft", "revision"]);
  assert.equal(res.autoQaRan, true);
  assert.ok(res.finalPrompt.startsWith("From the revision."));
});

test("Always QA reviews every rewrite, and that is not counted as one that ran on its own", async () => {
  for (const answers of [routing(1.0, 0.1), routing(3, 1)]) {
    const { res, reviews } = await launch({ answers, job: { launchMode: "jev_qa" } });
    assert.equal(reviews.length, 1);
    assert.ok(res.findings);
    assert.equal(res.autoQaRan, false);
  }
});

test("Raw never rewrites and never reviews, however large the task", async () => {
  const { res, reviews, rewrites } = await launch({ answers: routing(3, 1), job: { launchMode: "raw" } });
  assert.deepEqual([reviews, rewrites], [[], []]);
  assert.equal(res.autoQaRan, false);
});

test("a text that is sent as typed is not reviewed", async () => {
  const answers = routing(2.5, 0.9);
  answers.answers.needs_prompt_translation = { noul: 0.1 };
  const { res, reviews } = await launch({ answers });
  assert.deepEqual([res.translationBypassed, reviews.length, res.autoQaRan], [true, 0, false]);
});

test("the review gets 12 seconds, or what is left of the rewrite's time when that is less", async () => {
  for (const [draftTakes, limit] of [
    [0, 12_000],
    [63_000, 12_000],
    [64_000, 11_000],
  ]) {
    const { reviews } = await launch({ draftTakes });
    assert.deepEqual(
      reviews.map((opts) => opts.timeoutMs),
      [limit],
    );
  }
  assert.equal((await launch({ draftTakes: 65_001 })).reviews.length, 0, "under 10 seconds left: not started");
});

test("a review that times out, fails or answers half launches the finished draft", async () => {
  const half = { answers: { drops_user_details: { noul: 0.99 } } };
  const fails = () => Promise.reject(new Error("HTTP 500"));
  for (const reply of [() => null, () => half, () => ({ answers: "nonsense" }), fails]) {
    const { res, rewrites, stage } = await launch({ reply });
    assert.deepEqual(rewrites, ["draft"]);
    assert.equal(stage("jev_interrogation").status, "skipped");
    assert.deepEqual([res.usedRewrite, res.rewriteFailure, res.autoQaRan, res.findings], [true, null, false, null]);
    assert.ok(res.finalPrompt.startsWith("From the draft."));
  }
});
