// Routing uses what was learned on this machine and learns nothing itself. One optional `learned`
// value reaches the routing table: the agent Auto starts from, the person's usual picks for this
// kind of job, and whether Enter was pressed. These tests hold the order a route is made in (hand
// pick, typed words, model pins, habit, start, built-in rules), what happens to a habit that
// cannot be used, and that nothing passed as learned leaves every route as it was.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadAllFixtures } from "./fixture-cases.mjs";
import { importMod, REPO_ROOT } from "./helpers.mjs";

const catalog = await importMod("catalog.js");
const jevCore = await importMod("jev-core.js");
const local = await importMod("router-local.js");

const known = (...agents) =>
  catalog.resolveAvailableHarnesses(
    agents.map((agent) =>
      typeof agent === "string" ? { key: agent, name: agent, run: [agent], installed: true } : agent,
    ),
  );
const THREE = known("claude", "antigravity", "codex");
const FIVE = known("claude", "antigravity", "codex", "pi", "opencode");
const WITH_MARIGOLD = known("claude", "codex", {
  key: "marigold",
  name: "Marigold",
  run: ["marigold"],
  installed: true,
});

// Made-up requests. FIX goes to Claude by the built-in rules, SCREEN to Antigravity, STAGED to
// Antigravity's planner.
const FIX = "the login form throws a null pointer when the password is empty, find the cause and fix it";
const SCREEN = "restyle the settings page so the buttons line up and the dark theme has enough contrast";
const STAGED =
  "migrate the billing service to the new queue step by step, first the schema, then the workers, then the api, plan it before building and verify each stage, it touches several files and services and needs care with the old data and retries";

const NEW_KEYS = ["pickSources", "habitPicks", "habitSkipped", "habitNote", "unavailableNote"];
const KEYS_BEFORE = [
  "tier",
  "postTranslation",
  "degradedFromJev",
  "degradedReason",
  "mode",
  "subAgentCount",
  "teamRoles",
  "harness",
  "model",
  "effort",
  "summaryLine",
  "rationale",
  "signals",
  "affinities",
  "uncertainSignals",
  "skippedSignedOut",
  "jevMeta",
];

const learned = (habit = {}, mainAgent = null, more = {}) => ({ mainAgent, habit, frozen: false, ...more });
const route = (text, options = {}) => local.routeLocally(text, { availableHarnesses: THREE, ...options });
const picked = (plan) => [plan.harness, plan.model.id, plan.effort];
const withoutReport = (plan) => Object.fromEntries(Object.entries(plan).filter(([key]) => !NEW_KEYS.includes(key)));
// The time a route took is not part of the route.
const comparable = (plan) => JSON.parse(JSON.stringify({ ...plan, jevMeta: { ...plan.jevMeta, latencyMs: 0 } }));

/** Jev's answers for a plain backend fix, with whatever the test changes. */
function jevAnswers(changes = {}) {
  return {
    names_agent: { noul: 0.05 },
    requested_agent: {
      choice: "claude",
      probabilities: { claude: 0.2, antigravity: 0.2, codex: 0.2, pi: 0.2, opencode: 0.2 },
    },
    names_effort: { noul: 0.05 },
    requested_effort: { choice: "medium", probabilities: { low: 0.2, medium: 0.2, high: 0.2, xhigh: 0.2, max: 0.2 } },
    is_technical_task: { noul: 0.95 },
    task_archetype: { choice: "targeted_code_change", probabilities: { targeted_code_change: 0.8 } },
    involves_ui_frontend: { noul: 0.1 },
    involves_backend_systems: { noul: 0.85 },
    involves_testing_verification: { noul: 0.2 },
    involves_research_exploration: { noul: 0.15 },
    involves_multimodal_media: { noul: 0.05 },
    involves_debugging_failure: { noul: 0.8 },
    has_parallel_workstreams: { noul: 0.1 },
    has_high_ambiguity: { noul: 0.2 },
    benefits_from_plan_execute_loop: { noul: 0.2 },
    needs_prompt_translation: { noul: 0.65 },
    scope_size: { score: 1.2, probabilities: { 0: 0.1, 1: 0.7, 2: 0.15, 3: 0.05 } },
    reasoning_depth: { score: 1.3, probabilities: { 0: 0.1, 1: 0.6, 2: 0.25, 3: 0.05 } },
    ...changes,
  };
}
const jevNames = (agent, effort = null) =>
  jevAnswers({
    names_agent: { noul: 0.95 },
    requested_agent: { choice: agent, probabilities: { [agent]: 0.9 } },
    ...(effort
      ? { names_effort: { noul: 0.95 }, requested_effort: { choice: effort, probabilities: { [effort]: 0.9 } } }
      : {}),
  });
const routeFromJev = (answers, options = {}) =>
  jevCore.decideRouteFromJev({ answers, latencyMs: 80 }, { availableHarnesses: THREE, ...options });

const fixtureTexts = (await loadAllFixtures()).map((c) => c.text).filter((text) => typeof text === "string");
// The fixture of setting words typed at the start or the end of a request.
const steering = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tests", "fixtures", "router-steering.json"), "utf8"));
const typedTexts = [...steering.typedAtAnEdge.map((c) => c.text), ...fixtureTexts];

// ---- Nothing learned changes nothing (W7) ----

test("with nothing passed as learned a plan has exactly the keys it always had, on both routers", () => {
  for (const nothing of [undefined, null, "claude", 7, ["claude"], false]) {
    for (const text of [FIX, SCREEN, STAGED, ""]) {
      assert.deepEqual(Object.keys(route(text, { learned: nothing })), KEYS_BEFORE, `learned: ${String(nothing)}`);
    }
    assert.deepEqual(Object.keys(routeFromJev(jevAnswers(), { learned: nothing })), KEYS_BEFORE);
  }
  assert.deepEqual(Object.keys(route(FIX)), KEYS_BEFORE);
});

test("an empty learned value adds the report and moves no pick, for every fixture text", () => {
  const empties = [{}, learned(), { mainAgent: null, habit: {}, frozen: true }, { habit: { models: {} } }];
  const settings = [
    {},
    { availableHarnesses: FIVE },
    { overrides: { overrideHarness: "codex" } },
    { overrides: { overrideModel: "haiku", overrideEffort: "max" } },
    { authMap: { claude: { status: "signed_out" } } },
    { slots: { deep: "claude:sonnet", balanced: "codex:gpt-5.4", fast: "auto" } },
  ];
  for (const text of fixtureTexts) {
    for (const options of settings) {
      const before = comparable(route(text, options));
      for (const empty of empties) {
        const plan = route(text, { ...options, learned: empty });
        assert.deepEqual(Object.keys(plan), [...KEYS_BEFORE, ...NEW_KEYS]);
        assert.deepEqual(comparable(withoutReport(plan)), before, text.slice(0, 60));
        assert.deepEqual(plan.habitPicks, {});
        assert.deepEqual([plan.habitSkipped, plan.habitNote, plan.unavailableNote], [[], "", ""]);
      }
    }
  }
  for (const answers of [jevAnswers(), jevNames("codex", "high")]) {
    const before = routeFromJev(answers);
    for (const empty of empties) {
      assert.deepEqual(withoutReport(routeFromJev(answers, { learned: empty })), before);
    }
  }
});

// ---- The order, part by part ----

test("agent: hand pick, then a typed word, then the habit, then the start, then the built-in rules", () => {
  const usual = learned({ harness: "codex" }, "antigravity");
  const cases = [
    ["built-in rules", FIX, {}, "claude", "builtin"],
    ["the start", FIX, { learned: learned({}, "antigravity") }, "antigravity", "start"],
    ["a habit outranks the start", FIX, { learned: usual }, "codex", "habit"],
    ["a typed word outranks the habit", `${FIX}, use claude`, { learned: usual }, "claude", "typed"],
    [
      "a hand pick outranks them all",
      `${FIX}, use claude`,
      { learned: usual, overrides: { overrideHarness: "antigravity" } },
      "antigravity",
      "hand",
    ],
    [
      "a picked model is a hand pick of its agent",
      FIX,
      { learned: usual, overrides: { overrideModel: "haiku" } },
      "claude",
      "hand",
    ],
  ];
  for (const [name, text, options, agent, source] of cases) {
    const plan = route(text, { learned: {}, ...options });
    assert.equal(plan.harness, agent, name);
    assert.equal(plan.pickSources.harness, source, name);
  }
});

test("model: hand pick, typed word, the person's own pin, the habit of the chosen agent, then the built-in rules", () => {
  const usual = learned({ models: { claude: "haiku", codex: "gpt-5.4" } });
  const pinned = { deep: "auto", balanced: "claude:opus", fast: "auto" };
  const cases = [
    ["built-in rules", FIX, {}, "sonnet", "builtin"],
    ["the habit of the agent that was chosen", FIX, { learned: usual }, "haiku", "habit"],
    [
      "another agent's habit is not this agent's",
      FIX,
      { learned: learned({ models: { codex: "gpt-5.4" } }) },
      "sonnet",
      "builtin",
    ],
    ["a pin for this size of work", FIX, { slots: pinned }, "opus", "pin"],
    ["a pin outranks the habit", FIX, { learned: usual, slots: pinned }, "opus", "pin"],
    [
      "a pin for another size of work leaves the habit alone",
      FIX,
      { learned: usual, slots: { deep: "claude:opus", balanced: "auto", fast: "auto" } },
      "haiku",
      "habit",
    ],
    [
      "a typed word outranks pin and habit",
      `${FIX}, use opus`,
      { learned: usual, slots: { balanced: "claude:sonnet" } },
      "opus",
      "typed",
    ],
    [
      "a hand pick outranks them all",
      `${FIX}, use opus`,
      { learned: usual, overrides: { overrideModel: "sonnet" } },
      "sonnet",
      "hand",
    ],
    [
      "the habit follows a hand-picked agent",
      FIX,
      { learned: usual, overrides: { overrideHarness: "codex" } },
      "gpt-5.4",
      "habit",
    ],
  ];
  for (const [name, text, options, model, source] of cases) {
    const plan = route(text, { learned: {}, ...options });
    assert.equal(plan.model.id, model, name);
    assert.equal(plan.pickSources.model, source, name);
  }
});

test("effort: hand pick, typed word, habit, then the built-in rules, and a habit is lowered to what the model takes", () => {
  const usual = learned({ effort: "max" });
  const cases = [
    ["built-in rules", FIX, {}, "medium", "builtin"],
    ["the habit", FIX, { learned: usual }, "max", "habit"],
    ["a typed word outranks the habit", `${FIX}, low effort`, { learned: usual }, "low", "typed"],
    [
      "a hand pick outranks them all",
      `${FIX}, low effort`,
      { learned: usual, overrides: { overrideEffort: "high" } },
      "high",
      "hand",
    ],
    // Haiku takes low, medium and high; Codex stops at extra high.
    ["lowered for Haiku", FIX, { learned: usual, overrides: { overrideModel: "haiku" } }, "high", "habit"],
    ["lowered for Codex", FIX, { learned: learned({ harness: "codex", effort: "max" }) }, "xhigh", "habit"],
  ];
  for (const [name, text, options, effort, source] of cases) {
    const plan = route(text, { learned: {}, ...options });
    assert.equal(plan.effort, effort, name);
    assert.equal(plan.pickSources.effort, source, name);
  }
  // A model whose effort cannot be set has none, whatever the habit says.
  const planner = route(STAGED, { learned: usual });
  assert.deepEqual([planner.model.tier, planner.effort, planner.pickSources.effort], ["orchestrator", null, "builtin"]);
  assert.deepEqual(planner.habitPicks, {});
});

test("a habit's picks are reported by id, with a short note for the footer and the toast", () => {
  const plan = route(FIX, { learned: learned({ harness: "codex", models: { codex: "gpt-5.4" }, effort: "high" }) });
  assert.deepEqual(picked(plan), ["codex", "gpt-5.4", "high"]);
  assert.deepEqual(plan.pickSources, { harness: "habit", model: "habit", effort: "habit" });
  assert.deepEqual(plan.habitPicks, { harness: "codex", model: "gpt-5.4", effort: "high" });
  assert.equal(plan.habitNote, "your usual Codex, GPT-5.4, High effort");
  assert.equal(plan.unavailableNote, "");
  assert.match(plan.rationale, /your usual Codex/);

  const effortOnly = route(FIX, { learned: learned({ effort: "low" }) });
  assert.deepEqual(effortOnly.habitPicks, { effort: "low" });
  assert.equal(effortOnly.habitNote, "your usual Low effort");
});

// ---- A habit that cannot be used now ----

test("a habit whose agent is missing or signed out is skipped and said, and that agent is never chosen", () => {
  const usual = learned({ harness: "codex", models: { codex: "gpt-5.4" } });

  const missing = route(FIX, { availableHarnesses: known("claude", "antigravity"), learned: usual });
  assert.deepEqual([missing.harness, missing.pickSources.harness], ["claude", "builtin"]);
  assert.deepEqual(missing.habitSkipped, [{ part: "harness", value: "codex", reason: "missing" }]);
  assert.equal(missing.unavailableNote, "your usual Codex is not available");
  assert.deepEqual(missing.habitPicks, {});

  const signedOut = route(FIX, { authMap: { codex: { status: "signed_out" } }, learned: usual });
  assert.deepEqual([signedOut.harness, signedOut.pickSources.harness], ["claude", "builtin"]);
  assert.deepEqual(signedOut.habitSkipped, [{ part: "harness", value: "codex", reason: "signed_out" }]);
  assert.equal(signedOut.unavailableNote, "your usual Codex is not available");

  // An agent whose sign-in state is not known counts as usable, as it does for Auto.
  assert.equal(route(FIX, { authMap: { codex: { status: "unknown" } }, learned: usual }).harness, "codex");
  // With the sign-in check switched off the person has said to use it anyway.
  assert.equal(
    route(FIX, { authMap: { codex: { status: "signed_out" } }, authBypass: true, learned: usual }).harness,
    "codex",
  );
});

test("a signed-out agent picked by hand gets no habit's model or effort", () => {
  const usual = learned({ models: { codex: "gpt-5.4" }, effort: "xhigh" });
  const options = { overrides: { overrideHarness: "codex" }, learned: usual };
  assert.deepEqual(picked(route(FIX, options)), ["codex", "gpt-5.4", "xhigh"]);

  const plan = route(FIX, { ...options, authMap: { codex: { status: "signed_out" } } });
  assert.deepEqual(
    picked(plan),
    picked(route(FIX, { ...options, learned: null, authMap: { codex: { status: "signed_out" } } })),
  );
  assert.deepEqual(plan.pickSources, { harness: "hand", model: "builtin", effort: "builtin" });
});

test("a habit whose model is no longer offered is skipped and said", () => {
  const plan = route(FIX, { learned: learned({ models: { claude: "kestrel-9" } }) });
  assert.deepEqual([plan.model.id, plan.pickSources.model], ["sonnet", "builtin"]);
  assert.deepEqual(plan.habitSkipped, [{ part: "model", value: "kestrel-9", reason: "not_offered" }]);
  assert.equal(plan.unavailableNote, "your usual kestrel-9 is not available");

  // Antigravity reports the models this account has; one it no longer lists is not offered.
  const listed = [
    { id: "gemini-helium", harness: "antigravity", label: "Gemini Helium", tier: "balanced", discovered: true },
  ];
  const dropped = route(SCREEN, {
    discoveredModels: listed,
    learned: learned({ models: { antigravity: "gemini-4-neon" } }),
  });
  assert.equal(dropped.model.id, "gemini-helium");
  assert.deepEqual(dropped.habitSkipped, [{ part: "model", value: "gemini-4-neon", reason: "not_offered" }]);

  // A model filed under the wrong agent is not that agent's model.
  const misfiled = route(FIX, { learned: learned({ models: { claude: "gpt-5.4" } }) });
  assert.deepEqual([misfiled.model.id, misfiled.habitSkipped[0].reason], ["sonnet", "not_offered"]);
});

test("a signed-out agent is never chosen by a habit or as the start, on either router, frozen or not", () => {
  const agents = ["claude", "antigravity", "codex", "pi", "opencode"];
  let checked = 0;
  for (const usualAgent of agents) {
    for (const start of [null, ...agents]) {
      for (const signedOut of [[usualAgent], [start ?? "claude"], [usualAgent, start ?? "pi", "claude"]]) {
        const authMap = Object.fromEntries(signedOut.map((id) => [id, { status: "signed_out" }]));
        const options = { availableHarnesses: FIVE, authMap };
        const usual = learned({ harness: usualAgent, models: { [usualAgent]: "sonnet" }, effort: "high" }, start);
        const held = { ...usual, frozen: true, agent: usualAgent, agentSource: "habit" };
        for (const value of [usual, held]) {
          const plans = [
            route(FIX, { ...options, learned: value }),
            route(SCREEN, { ...options, learned: value }),
            routeFromJev(jevAnswers(), { ...options, learned: value, typed: {} }),
          ];
          for (const plan of plans) {
            assert.equal(signedOut.includes(plan.harness), false, `${usualAgent}/${start}/${signedOut}`);
            checked += 1;
          }
        }
      }
    }
  }
  assert.equal(checked, 5 * 6 * 3 * 2 * 3);
});

test("with Jev on, the person's own model pin still outranks a model habit", () => {
  const usual = learned({ models: { claude: "haiku" } });
  const pinned = { deep: "claude:opus", balanced: "claude:opus", fast: "claude:opus" };
  const habit = routeFromJev(jevAnswers(), { learned: usual, typed: {} });
  assert.deepEqual([habit.harness, habit.model.id, habit.pickSources.model], ["claude", "haiku", "habit"]);
  const plan = routeFromJev(jevAnswers(), { learned: usual, typed: {}, slots: pinned });
  assert.deepEqual([plan.tier, plan.model.id, plan.pickSources.model], ["jev", "opus", "pin"]);
  assert.deepEqual(plan.habitPicks, {});
  // Once frozen, what was shown at Enter stays: a pin read later cannot move it either.
  const frozen = jevCore.freezeLearned(habit, usual);
  assert.equal(routeFromJev(jevAnswers(), { learned: frozen, typed: {}, slots: pinned }).model.id, "haiku");
});

// ---- The agent Auto starts from (PLAN 5.1) ----

test("with a start chosen no built-in agent preference applies, whatever the work", () => {
  for (const text of [FIX, SCREEN, STAGED, "", ...fixtureTexts.slice(0, 40)]) {
    const typed = local.readTypedSettings(text);
    if (typed.harness) continue;
    const plan = route(text, { learned: learned({}, "codex") });
    assert.deepEqual([plan.harness, plan.pickSources.harness], ["codex", "start"], text.slice(0, 60));
  }
  // The built-in rules send plan-then-build work to Antigravity's planner. Not with a start.
  assert.equal(route(STAGED).model.tier, "orchestrator");
  assert.equal(route(STAGED, { learned: learned({}, "claude") }).harness, "claude");
  // Model and effort still follow the size of the work, as they do for that agent picked by hand.
  for (const text of ["fix the typo in the footer", FIX, STAGED]) {
    const plan = route(text, { learned: learned({}, "claude") });
    assert.deepEqual(picked(plan), picked(route(text, { overrides: { overrideHarness: "claude" } })));
    assert.deepEqual([plan.pickSources.model, plan.pickSources.effort], ["builtin", "builtin"]);
  }
  assert.notEqual(
    route("fix the typo in the footer", { learned: learned({}, "claude") }).model.id,
    route(STAGED, { learned: learned({}, "claude") }).model.id,
  );
});

test("a start that is missing or signed out leaves the choice to the built-in rules and says so", () => {
  const missing = route(FIX, { availableHarnesses: known("claude", "antigravity"), learned: learned({}, "codex") });
  assert.deepEqual([missing.harness, missing.pickSources.harness], ["claude", "builtin"]);
  assert.deepEqual(missing.habitSkipped, [{ part: "start", value: "codex", reason: "missing" }]);
  assert.equal(missing.unavailableNote, "Codex, the agent you start from, is not available");

  const signedOut = route(SCREEN, { authMap: { codex: { status: "signed_out" } }, learned: learned({}, "codex") });
  assert.deepEqual([signedOut.harness, signedOut.pickSources.harness], ["antigravity", "builtin"]);
  assert.equal(signedOut.habitSkipped[0].reason, "signed_out");
});

test("any agent with a safe id can be the start or the usual agent, not only the five built in", () => {
  const start = route(FIX, { availableHarnesses: WITH_MARIGOLD, learned: learned({}, "marigold") });
  assert.deepEqual(
    [start.harness, start.pickSources.harness, start.model.id],
    ["marigold", "start", "marigold-default"],
  );
  const usual = route(FIX, { availableHarnesses: WITH_MARIGOLD, learned: learned({ harness: "Marigold" }) });
  assert.deepEqual([usual.harness, usual.habitNote], ["marigold", "your usual Marigold"]);
  // Other names for a built-in agent are read as they are everywhere else.
  assert.equal(route(FIX, { learned: learned({}, "gemini") }).harness, "antigravity");
});

test("an id shaped like a flag, a path or a sentence is dropped before it can choose or be shown", () => {
  const unsafe = ["--yolo", "../kestrel", "/srv/harbor", "codex; rm", "auto", "", 7, null, "x".repeat(120), "co dex"];
  for (const id of unsafe) {
    const plan = route(FIX, {
      learned: { mainAgent: id, habit: { harness: id, models: { claude: id, [String(id)]: "haiku" }, effort: id } },
    });
    assert.deepEqual(picked(plan), picked(route(FIX)), String(id));
    assert.deepEqual([plan.habitSkipped, plan.unavailableNote], [[], ""], String(id));
    assert.equal(jevCore.normalizeLearned({ mainAgent: id, habit: { harness: id } }).mainAgent, null);
  }
  assert.deepEqual(
    jevCore.normalizeLearned({
      mainAgent: " Codex ",
      habit: { harness: "agy", models: { CLAUDE: "Haiku" }, effort: "HIGH" },
    }),
    {
      mainAgent: "codex",
      habit: { harness: "antigravity", models: { claude: "haiku" }, effort: "high" },
      frozen: false,
    },
  );
  // A file can hold any number of agents; routing reads the first 32.
  const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`agent-${i}`, `model-${i}`]));
  const kept = Object.keys(jevCore.normalizeLearned({ habit: { models: many } }).habit.models);
  assert.deepEqual(kept, Object.keys(many).slice(0, 32));
  assert.equal(jevCore.normalizeLearned(null), null);
  assert.equal(jevCore.normalizeLearned("codex"), null);
});

test("a model habit filed under an agent named like a built-in method is read like any other", () => {
  const agents = known("claude", { key: "constructor", name: "Constructor", run: ["constructor"], installed: true });
  const models = [{ id: "harbor-1", harness: "constructor", label: "Harbor One", efforts: ["low", "high"] }];
  const usual = {
    mainAgent: "constructor",
    habit: { models: JSON.parse('{"constructor":"harbor-1","__proto__":"haiku"}') },
  };
  const plan = route(FIX, { availableHarnesses: agents, extraModels: models, learned: usual });
  assert.deepEqual([plan.harness, plan.model.id, plan.pickSources.model], ["constructor", "harbor-1", "habit"]);
  const frozen = jevCore.freezeLearned(plan, usual);
  assert.deepEqual(Object.entries(frozen.habit.models), [["constructor", "harbor-1"]]);
  assert.deepEqual(
    picked(route(SCREEN, { availableHarnesses: agents, extraModels: models, learned: frozen })),
    picked(plan),
  );
});

// ---- Typed words outrank anything learned (W3) ----

test("a typed setting word leaves its part exactly as it was before anything was learned", () => {
  const everything = learned(
    { harness: "codex", models: { claude: "haiku", codex: "gpt-5.4", antigravity: "gemini-4-neon" }, effort: "low" },
    "codex",
  );
  const seen = { harness: 0, model: 0, effort: 0 };
  for (const text of typedTexts) {
    const typed = local.readTypedSettings(text);
    if (!typed.harness && !typed.model && !typed.effort) continue;
    const [before, plan] = [route(text), route(text, { learned: everything })];
    if (typed.harness) {
      seen.harness += 1;
      assert.equal(plan.harness, before.harness, text);
      assert.ok(["typed", "builtin"].includes(plan.pickSources.harness), text);
    }
    if (typed.model) {
      seen.model += 1;
      assert.equal(plan.model.id, before.model.id, text);
      assert.ok(["typed", "builtin"].includes(plan.pickSources.model), text);
    }
    if (typed.effort) {
      seen.effort += 1;
      assert.ok(["typed", "builtin"].includes(plan.pickSources.effort), text);
      if (plan.model.id === before.model.id) assert.equal(plan.effort, before.effort, text);
    }
  }
  assert.ok(seen.harness >= 5 && seen.model >= 3 && seen.effort >= 5, JSON.stringify(seen));
});

test("a typed word for an agent that cannot be used still switches the habit and the start off for that part", () => {
  const usual = learned({ harness: "antigravity" }, "antigravity");
  const text = `${FIX}, use codex`;
  const options = { availableHarnesses: known("claude", "antigravity") };
  const plan = route(text, { ...options, learned: usual });
  assert.deepEqual([plan.harness, plan.pickSources.harness], [route(text, options).harness, "builtin"]);
  assert.equal(route(FIX, { ...options, learned: usual }).harness, "antigravity");
});

test("the typed words handed to the routing table are the ones the local router reads", () => {
  for (const text of [...typedTexts, FIX, `${FIX}, use opus`, "codex: tidy the build", "", null, 12]) {
    const signals = local.extractLocalSignals(text);
    assert.deepEqual(local.readTypedSettings(text), {
      harness: signals.requestedAgent,
      model: signals.requestedModel,
      effort: signals.requestedEffort,
    });
  }
  assert.deepEqual(local.readTypedSettings("tidy the build, use opus max"), {
    harness: "claude",
    model: "opus",
    effort: null,
  });
  // A setting word in the middle of pasted material is not a setting (D13).
  const paste = `${"lorem ipsum dolor sit amet ".repeat(8)} use opus on max ${"consectetur adipiscing elit sed ".repeat(8)}`;
  assert.deepEqual(local.readTypedSettings(paste), { harness: null, model: null, effort: null });
});

test("with Jev on, a typed model word read on this machine switches the model habit off", () => {
  const usual = learned({ models: { claude: "haiku" } });
  const text = `${FIX}, use opus`;
  const typed = local.readTypedSettings(text);
  assert.equal(typed.model, "opus");

  // No typed word: the habit chooses the model on the Jev path as it does on the local one.
  const habit = routeFromJev(jevAnswers(), { learned: usual, typed: local.readTypedSettings(FIX) });
  assert.deepEqual([habit.tier, habit.model.id, habit.pickSources.model], ["jev", "haiku", "habit"]);

  // The typed word: the habit is off, and the model is the one Jev's route had before.
  const before = routeFromJev(jevNames("claude"));
  const plan = routeFromJev(jevNames("claude"), { learned: usual, typed });
  assert.deepEqual([plan.model.id, plan.pickSources.model], [before.model.id, "builtin"]);
  assert.deepEqual(plan.habitPicks, {});

  // The same holds when Jev did not notice the word at all, for the agent too.
  const unnoticed = routeFromJev(jevAnswers(), {
    learned: learned({ harness: "codex", models: { claude: "haiku" } }, "codex"),
    typed,
  });
  assert.deepEqual(picked(unnoticed), picked(routeFromJev(jevAnswers())));
  assert.deepEqual(unnoticed.pickSources, { harness: "builtin", model: "builtin", effort: "builtin" });

  // A typed effort word does the same for the usual effort.
  const typedEffort = local.readTypedSettings(`${FIX}, low effort`);
  assert.equal(typedEffort.effort, "low");
  const usualEffort = learned({ effort: "max" });
  assert.equal(routeFromJev(jevAnswers(), { learned: usualEffort, typed: {} }).effort, "max");
  const kept = routeFromJev(jevAnswers(), { learned: usualEffort, typed: typedEffort });
  assert.deepEqual([kept.effort, kept.pickSources.effort], [routeFromJev(jevAnswers()).effort, "builtin"]);
});

test("a caller that routes from Jev's answers and passes no typed words still gets the habit", () => {
  // Jev always names some agent and effort as its best guess. A guess is not a typed word.
  const plan = routeFromJev(jevAnswers(), { learned: learned({ harness: "codex", effort: "high" }, "antigravity") });
  assert.deepEqual([plan.harness, plan.effort], ["codex", "high"]);
  assert.deepEqual([plan.pickSources.harness, plan.pickSources.effort], ["habit", "habit"]);
});

test("with learning off, the Jev path routes as it always did whether or not typed words are passed", () => {
  for (const answers of [jevAnswers(), jevNames("claude"), jevNames("codex", "high")]) {
    for (const text of [FIX, `${FIX}, use opus`, "use codex on high effort to write unit tests for the parser"]) {
      const typed = local.readTypedSettings(text);
      assert.deepEqual(routeFromJev(answers, { typed }), routeFromJev(answers));
      assert.deepEqual(withoutReport(routeFromJev(answers, { typed, learned: {} })), routeFromJev(answers));
    }
  }
});

test("on the Jev path the words Jev read outrank a habit before Enter", () => {
  const usual = learned({ harness: "antigravity", effort: "low" }, "antigravity");
  const plan = routeFromJev(jevNames("codex", "high"), { learned: usual, typed: {} });
  assert.deepEqual([plan.harness, plan.effort], ["codex", "high"]);
  assert.deepEqual([plan.pickSources.harness, plan.pickSources.effort], ["typed", "typed"]);
});

// ---- Frozen at Enter (W2) ----

test("freezeLearned keeps what a habit chose in the plan on screen, and the agent shown beside it", () => {
  const usual = learned(
    { harness: "codex", models: { claude: "haiku", codex: "gpt-5.4" }, effort: "high" },
    "antigravity",
  );
  assert.deepEqual(jevCore.freezeLearned(route(FIX, { learned: usual }), usual), {
    mainAgent: "antigravity",
    habit: { harness: "codex", models: { codex: "gpt-5.4" }, effort: "high" },
    frozen: true,
    agent: "codex",
    agentSource: "habit",
  });

  // Only the model came from a habit: the agent is held beside it, marked with where it came from.
  const modelOnly = learned({ models: { claude: "haiku" } });
  assert.deepEqual(jevCore.freezeLearned(route(FIX, { learned: modelOnly }), modelOnly), {
    mainAgent: null,
    habit: { models: { claude: "haiku" } },
    frozen: true,
    agent: "claude",
    agentSource: "builtin",
  });

  // Nothing a habit chose: nothing is held, only the start travels on.
  const startOnly = learned({ models: { codex: "gpt-5.4" } }, "claude");
  assert.deepEqual(jevCore.freezeLearned(route(FIX, { learned: startOnly }), startOnly), {
    mainAgent: "claude",
    habit: {},
    frozen: true,
  });
  assert.equal(jevCore.freezeLearned(route(FIX), null), null);
});

test("frozen at Enter: Jev naming another agent, effort or kind of work moves nothing a habit chose", () => {
  const usual = learned({ harness: "codex", models: { codex: "gpt-5.4" }, effort: "low" });
  const shown = route(FIX, { learned: usual });
  const frozen = jevCore.freezeLearned(shown, usual);

  const elsewhere = [
    jevNames("claude", "max"),
    jevNames("antigravity"),
    jevAnswers({
      involves_ui_frontend: { noul: 0.95 },
      involves_multimodal_media: { noul: 0.95 },
      involves_backend_systems: { noul: 0.05 },
    }),
    jevAnswers({
      scope_size: { score: 2.9 },
      reasoning_depth: { score: 2.9 },
      has_parallel_workstreams: { noul: 0.95 },
    }),
  ];
  for (const answers of elsewhere) {
    // Unfrozen, Jev would have moved it. This is what the rule is there to stop.
    const moved = routeFromJev(answers, { learned: usual, typed: {}, postTranslation: true });
    const plan = routeFromJev(answers, { learned: frozen, typed: {}, postTranslation: true });
    assert.deepEqual(picked(plan), picked(shown));
    assert.deepEqual(plan.pickSources, shown.pickSources);
    assert.deepEqual(plan.habitPicks, shown.habitPicks);
    assert.equal(plan.habitNote, shown.habitNote);
    if (answers.names_agent.noul > 0.7) assert.notDeepEqual(picked(moved), picked(shown));
  }
  // The local router after a rewrite cannot move it either.
  const brief = "Redesign the whole settings screen with new layouts, animations and screenshots of every state.";
  assert.deepEqual(picked(route(FIX, { rewrittenBrief: brief, learned: frozen })), picked(shown));
});

test("frozen at Enter: a model habit keeps the agent it was shown with", () => {
  const usual = learned({ models: { claude: "haiku" } });
  const shown = route(FIX, { learned: usual });
  assert.deepEqual([...picked(shown).slice(0, 2), shown.pickSources.harness], ["claude", "haiku", "builtin"]);
  const frozen = jevCore.freezeLearned(shown, usual);

  // After the rewrite the work reads as interface work, which the built-in rules give to Antigravity.
  const asScreenWork = jevAnswers({
    involves_ui_frontend: { noul: 0.95 },
    involves_multimodal_media: { noul: 0.9 },
    involves_backend_systems: { noul: 0.05 },
    involves_debugging_failure: { noul: 0.05 },
    task_archetype: { choice: "ui_ux_or_frontend_build", probabilities: { ui_ux_or_frontend_build: 0.9 } },
  });
  // Unfrozen, the agent moves and the habit's model is dropped without a word.
  const moved = routeFromJev(asScreenWork, { learned: usual, typed: {} });
  assert.deepEqual([moved.harness, moved.pickSources.model], ["antigravity", "builtin"]);
  // Frozen, both stay, and the agent keeps the source it was shown with.
  const plan = routeFromJev(asScreenWork, { learned: frozen, typed: {} });
  assert.deepEqual(picked(plan).slice(0, 2), ["claude", "haiku"]);
  assert.deepEqual([plan.pickSources.harness, plan.pickSources.model], ["builtin", "habit"]);
  assert.deepEqual(plan.habitPicks, { model: "haiku" });

  // Filled by hand without the agent: a frozen model still names its own agent.
  const byHand = { mainAgent: null, habit: { models: { claude: "haiku" } }, frozen: true };
  assert.deepEqual(picked(routeFromJev(asScreenWork, { learned: byHand, typed: {} })).slice(0, 2), ["claude", "haiku"]);
});

test("frozen at Enter: an effort habit keeps the agent it was shown with, and a hand pick still outranks it", () => {
  const usual = learned({ effort: "high" });
  const shown = route(FIX, { learned: usual });
  const frozen = jevCore.freezeLearned(shown, usual);
  assert.deepEqual([frozen.agent, frozen.habit], ["claude", { effort: "high" }]);

  const plan = routeFromJev(jevNames("codex", "low"), { learned: frozen, typed: {} });
  assert.deepEqual([plan.harness, plan.effort], ["claude", "high"]);

  const byHand = routeFromJev(jevNames("codex", "low"), {
    learned: frozen,
    typed: {},
    overrides: { overrideHarness: "antigravity", overrideEffort: "medium" },
  });
  assert.deepEqual([byHand.harness, byHand.effort], ["antigravity", "medium"]);
  assert.deepEqual([byHand.pickSources.harness, byHand.pickSources.effort], ["hand", "hand"]);
});

test("frozen at Enter: an agent that has gone since is skipped and said, never launched", () => {
  const usual = learned({ harness: "codex", models: { codex: "gpt-5.4" } });
  const frozen = jevCore.freezeLearned(route(FIX, { learned: usual }), usual);
  const plan = route(FIX, { authMap: { codex: { status: "signed_out" } }, learned: frozen });
  assert.deepEqual([plan.harness, plan.pickSources.harness], ["claude", "builtin"]);
  assert.deepEqual(plan.habitSkipped, [{ part: "harness", value: "codex", reason: "signed_out" }]);
  assert.deepEqual(plan.habitPicks, {});
});

// ---- A habit's pick is the same pick made by hand (W1) ----

test("what a habit chose launches exactly what the same agent, model and effort picked by hand would", () => {
  const models = [{ id: "harbor-plan", harness: "codex", label: "Harbor Plan", tier: "orchestrator", efforts: [] }];
  const habits = [
    learned({ harness: "codex", models: { codex: "gpt-5.4" }, effort: "high" }),
    learned({ harness: "antigravity", models: { antigravity: "gemini-pro-orchestrator-neon" } }),
    learned({ harness: "codex", models: { codex: "harbor-plan" } }),
    learned({ models: { claude: "haiku", antigravity: "gemini-4-neon" }, effort: "xhigh" }),
    learned({ effort: "low" }, "codex"),
  ];
  const launched = (plan) => [plan.mode, plan.subAgentCount, plan.teamRoles, plan.harness, plan.model, plan.effort];
  let compared = 0;
  for (const text of [FIX, SCREEN, STAGED, "fix the typo in the footer", ...fixtureTexts.slice(0, 60)]) {
    for (const usual of habits) {
      const byHabit = route(text, { extraModels: models, learned: usual });
      const byHand = route(text, {
        extraModels: models,
        learned: learned({}, usual.mainAgent),
        overrides: {
          overrideHarness: byHabit.harness,
          overrideModel: byHabit.model.id,
          overrideEffort: byHabit.effort ?? "auto",
        },
      });
      assert.deepEqual(launched(byHabit), launched(byHand), `${text.slice(0, 50)} / ${JSON.stringify(usual.habit)}`);
      compared += 1;
    }
  }
  assert.ok(compared > 300);
  // A usual model that plans and then builds turns one task into plan-then-build, as picking it does.
  const planner = route(FIX, { extraModels: models, learned: habits[2] });
  assert.deepEqual([planner.mode, planner.model.id], ["orchestrator", "harbor-plan"]);
  assert.match(planner.rationale, /your usual Harbor Plan \(it plans, then builds\)/);
});
