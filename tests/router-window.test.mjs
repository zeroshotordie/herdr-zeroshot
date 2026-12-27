// The router reads a bounded amount of any text: of a long one, its start and its end. Herdr's
// engine stops a script after about half a second and reads far slower than Node, so the cost of
// routing must not depend on how much a person pasted.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const local = await importMod("router-local.js");

const prose = (chars) => "the quick brown fox jumps over the lazy dog. ".repeat(Math.ceil(chars / 45)).slice(0, chars);
// Everything in a plan except the stopwatch reading.
const comparable = (plan) => ({ ...plan, jevMeta: { ...plan.jevMeta, latencyMs: 0 } });

const START = `Here is the log from last night. ${prose(6000)}`;
const END = `${prose(6000)} What went wrong?`;
const QUIET_MIDDLE = "x ".repeat(50_000);
const LOUD_MIDDLE = `\nTypeError: boom\n    at run (app.js:1:2)\n${"1. fix the css\n2. migrate the database\n3. add tests in parallel, team lead\n".repeat(2000)}`;

test("Of a long text the router reads the start and the end, never the middle", () => {
  assert.deepEqual(
    comparable(local.routeLocally(START + LOUD_MIDDLE + END)),
    comparable(local.routeLocally(START + QUIET_MIDDLE + END)),
  );
  assert.deepEqual(
    local.detectNeedsTranslationLocally(START + LOUD_MIDDLE + END, local.extractLocalSignals(START)),
    local.detectNeedsTranslationLocally(START + QUIET_MIDDLE + END, local.extractLocalSignals(START)),
  );
});

test("A long rewritten brief is read the same way", () => {
  const typed = "sort out the settings page";
  assert.deepEqual(
    comparable(local.routeLocally(typed, { rewrittenBrief: START + LOUD_MIDDLE + END })),
    comparable(local.routeLocally(typed, { rewrittenBrief: START + QUIET_MIDDLE + END })),
  );
});

test("An ask at either end of a long paste is still read", () => {
  const log = "2026-01-01 12:00:00 worker heartbeat ok\n".repeat(5000);

  const askLast = local.extractLocalSignals(`${log}\nwhy is the css layout broken? use codex`);
  assert.equal(askLast.requestedAgent, "codex");
  assert.equal(askLast.uiFrontend >= 0.78, true);
  assert.equal(askLast.debugging, 0.84);

  const askFirst = local.extractLocalSignals(`use opus. rename the database column\n${log}`);
  assert.equal(askFirst.requestedModel, "opus");
  assert.equal(askFirst.backendSystems >= 0.78, true);
});

test("A text of 8 KB or less is read whole", () => {
  const half = prose(4096 - 3);
  assert.equal(local.extractLocalSignals(`${half} css ${half}`).uiFrontend, 0.78);
  assert.equal(local.extractLocalSignals(`${half}${half} css ${half}${half}`).uiFrontend, 0.08);
});

// RT-41, a known limit that the reference page states. Over 8 KB the plan is made from the two
// ends, so a request typed between two pastes gets the plan of the pastes. Nothing else is lost:
// the agent is still handed every word.
test("A request between two pastes in a text over 8 KB gets the plan of the pastes, rewritten or not, and still reaches the agent", async () => {
  const pipeline = await importMod("rewrite-pipeline.js");
  const ask =
    "Split the whole payment service into microservices, migrate the database, rebuild the frontend, and add load tests and monitoring. I want three teams working in parallel and a rollback plan.";
  const log = "2026-01-01 12:00:00 worker heartbeat ok\n".repeat(105);
  const plan = (text) => {
    const { mode, harness, effort } = local.routeLocally(text);
    return { mode, harness, effort };
  };
  const between = `${log}\n${ask}\n${log}`;

  assert.equal(between.length > 8192 && between.length < 16384, true);
  assert.equal(plan(ask).mode, "team_lead");
  assert.deepEqual(plan(`${ask}\n${log}${log}`), plan(ask), "typed first, the request is read");
  assert.deepEqual(plan(`${log}${log}\n${ask}`), plan(ask), "typed last, the request is read");
  assert.deepEqual(plan(between), plan(`${log}\n${log}`), "typed in the middle, it is not");
  assert.equal(plan(between).mode, "single");

  const launched = await pipeline.runLaunchPipeline({ rawPrompt: between, launchMode: "raw" }, {});
  assert.equal(launched.plan.mode, "single");
  assert.equal(launched.finalPrompt.includes(ask), true);

  // A rewrite that states the request does not move the plan either: the plan stays close to
  // what the typed text itself showed.
  const rewrite = { title: "Split the payment service", rewritten_prompt: ask, workstreams: [] };
  const rewritten = await pipeline.runLaunchPipeline(
    { rawPrompt: between, launchMode: "translate" },
    { callTranslator: async () => ({ ok: true, provider: "claude", structured: rewrite }) },
  );
  assert.equal(rewritten.usedRewrite, true);
  assert.equal(rewritten.plan.mode, "single");
});
