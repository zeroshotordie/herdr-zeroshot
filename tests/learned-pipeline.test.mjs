// What was learned, carried through a whole launch. The job brings one optional `learned` value;
// the pipeline routes with it and sends none of it anywhere. These tests hold the walls: the
// rewrite, the review and Jev are handed exactly what they were handed before anything was learned
// (W1), nothing moves a habit's pick after Enter (W2), typed words still win with Jev on (W3), and
// a job with nothing learned launches as it always did (W7).
import assert from "node:assert/strict";
import test from "node:test";
import { loadAllFixtures } from "./fixture-cases.mjs";
import { importMod } from "./helpers.mjs";

const catalog = await importMod("catalog.js");
const jevCore = await importMod("jev-core.js");
const local = await importMod("router-local.js");
const pipeline = await importMod("rewrite-pipeline.js");

const known = (...agents) =>
  catalog.resolveAvailableHarnesses(
    agents.map((agent) =>
      typeof agent === "string" ? { key: agent, name: agent, run: [agent], installed: true } : agent,
    ),
  );
const THREE = known("claude", "antigravity", "codex");
const FIVE = known("claude", "antigravity", "codex", "pi", "opencode");

// Made-up requests and rewrites.
const FIX = "the login form throws a null pointer when the password is empty, find the cause and fix it";
const MESSY =
  "hey so the importer is kind of a mess and i think we should maybe split it up somehow and also there are no tests at all which worries me a bit, can you sort it out";
const PARALLEL =
  "Build the new billing system in parallel across frontend UI components, backend SQL migrations + API endpoints, and full E2E verification tests:\n1. Postgres schema & webhook API\n2. React checkout modal UI\n3. Playwright E2E test suite";
const BRIEF = {
  title: "Split the importer",
  rewritten_prompt: "Split the importer into a parse step and a store step, then add tests for both.",
  workstreams: [],
};
// A rewrite that reads as interface work, which the built-in rules give to another agent.
const SCREEN_BRIEF = {
  title: "Redesign the import screen",
  rewritten_prompt:
    "Redesign the import screen: new layout, responsive spacing, dark theme contrast, icons and animations, with screenshots of every state.",
  workstreams: [],
};

const USUAL = {
  mainAgent: null,
  habit: { harness: "codex", models: { codex: "gpt-5.4" }, effort: "high" },
  frozen: false,
};
const picked = (plan) => [plan.harness, plan.model.id, plan.effort];
const REPORT_KEYS = ["pickSources", "habitPicks", "habitSkipped", "habitNote", "unavailableNote"];
// The time this machine's own router took is not part of the launch.
const steady = (res) => ({ ...res, plan: { ...res.plan, jevMeta: { ...res.plan.jevMeta, latencyMs: 0 } } });
const withoutReport = (plan) => Object.fromEntries(Object.entries(plan).filter(([key]) => !REPORT_KEYS.includes(key)));

/** Jev's answers: a plain backend job the rewrite would help, with whatever the test changes. */
const answers = (changes = {}) => ({
  is_technical_task: { noul: 0.95 },
  involves_backend_systems: { noul: 0.85 },
  involves_ui_frontend: { noul: 0.1 },
  involves_multimodal_media: { noul: 0.05 },
  has_parallel_workstreams: { noul: 0.1 },
  benefits_from_plan_execute_loop: { noul: 0.2 },
  needs_prompt_translation: { noul: 0.9 },
  scope_size: { score: 1.3 },
  reasoning_depth: { score: 1.3 },
  ...changes,
});
// Work Jev reads as one build planned first, large enough that an agent without a planner of its
// own would be launched as a team lead instead. The agent a habit names changes the mode here.
const STAGED = answers({
  benefits_from_plan_execute_loop: { noul: 0.92 },
  scope_size: { score: 2.3 },
  reasoning_depth: { score: 2.2 },
});
const AS_SCREEN_WORK = answers({
  involves_ui_frontend: { noul: 0.95 },
  involves_multimodal_media: { noul: 0.9 },
  involves_backend_systems: { noul: 0.05 },
  names_agent: { noul: 0.95 },
  requested_agent: { choice: "antigravity", probabilities: { antigravity: 0.9 } },
  names_effort: { noul: 0.95 },
  requested_effort: { choice: "max", probabilities: { max: 0.9 } },
});
// A review that finds a dropped detail, so a revision is asked for too.
const REVIEW = {
  latencyMs: 5,
  answers: {
    drops_user_details: { noul: 0.91 },
    contradicts_user_intent: { noul: 0.02 },
    blurs_inferred_with_stated: { noul: 0.1 },
    invents_unverified_facts_or_paths: { noul: 0.04 },
    invents_unasked_requirements: { noul: 0.08 },
    disproportionately_bloated: { noul: 0.1 },
    has_scope_drift: { noul: 0.05 },
    leaves_assumptions_unchallenged: { noul: 0.1 },
    misses_critical_edge_cases: { noul: 0.12 },
    reads_like_rigid_checklist: { noul: 0.1 },
    intent_depth: { score: 2.8 },
    clarity_score: { score: 2.9 },
    verifiability_score: { score: 2.7 },
  },
};

/**
 * One launch with stand-ins for the rewrite, the review and Jev. `sent` is everything handed to
 * any of them, in order, exactly as it was handed.
 */
async function launch(job, { first = answers(), afterRewrite = first, brief = BRIEF } = {}) {
  const sent = [];
  const res = await pipeline.runLaunchPipeline(
    {
      rawPrompt: MESSY,
      launchMode: "translate",
      jevEnabled: true,
      jevAvailable: true,
      availableHarnesses: THREE,
      ...job,
    },
    {
      now: () => 1000,
      callTranslator: async (args) => {
        sent.push(["rewrite", args]);
        return { ok: true, provider: "claude", structured: brief };
      },
      queryRoutingJev: async (prompt, opts) => {
        sent.push(["route", prompt, opts]);
        return { latencyMs: 5, answers: opts.rewrittenBrief ? afterRewrite : first };
      },
      queryInterrogationJev: async (payload, opts) => {
        sent.push(["review", payload, opts]);
        return REVIEW;
      },
    },
  );
  return { res, sent, text: JSON.stringify(sent) };
}

const fixtureTexts = (await loadAllFixtures()).map((c) => c.text).filter((text) => typeof text === "string");

// ---- Nothing learned changes nothing (W7) ----

test("a job with nothing learned gets a plan with the keys it always had, and the same launch", async () => {
  for (const launchMode of ["raw", "translate", "jev_qa"]) {
    const before = await launch({ launchMode });
    for (const nothing of [undefined, null, "codex", 0, []]) {
      const now = await launch({ launchMode, learned: nothing });
      assert.deepEqual(now, before);
      for (const key of REPORT_KEYS) assert.equal(key in now.res.plan, false, `${launchMode}: ${key}`);
    }
  }
});

test("an empty learned value moves nothing in the launch, for every fixture text and each way of launching", async () => {
  const translate = async () => ({ ok: true, provider: "claude", structured: BRIEF });
  const ways = [
    { launchMode: "raw", jevAvailable: false },
    { launchMode: "translate", jevAvailable: false },
    {
      launchMode: "translate",
      jevAvailable: false,
      overrideHarness: "codex",
      overrideModel: "gpt-5.4",
      overrideEffort: "low",
    },
    { launchMode: "raw", jevAvailable: true, cachedJev: { latencyMs: 5, answers: STAGED } },
  ];
  for (const rawPrompt of [...fixtureTexts, FIX, MESSY, PARALLEL]) {
    for (const way of ways) {
      const job = { rawPrompt, availableHarnesses: FIVE, existingTabNames: [], ...way };
      const deps = { now: () => 1000, callTranslator: translate };
      const before = await pipeline.runLaunchPipeline(job, deps);
      for (const empty of [{}, { mainAgent: null, habit: {}, frozen: true }]) {
        const now = await pipeline.runLaunchPipeline({ ...job, learned: empty }, deps);
        assert.deepEqual(steady({ ...now, plan: withoutReport(now.plan) }), steady(before), rawPrompt.slice(0, 60));
        assert.deepEqual(now.plan.habitPicks, {});
      }
    }
  }
});

// ---- Nothing learned is sent anywhere (W1) ----

test("the rewrite, the review and Jev are handed byte-for-byte the same whatever was learned", async () => {
  const everything = [
    USUAL,
    { ...USUAL, mainAgent: "codex" },
    { mainAgent: "claude", habit: {}, frozen: false },
    { mainAgent: null, habit: { harness: "claude", effort: "max" }, frozen: false },
    {
      mainAgent: "codex",
      habit: { models: { antigravity: "gemini-pro-orchestrator-neon", claude: "haiku" } },
      frozen: true,
      agent: "claude",
    },
    {
      mainAgent: "pi",
      habit: { harness: "codex", models: { codex: "gpt-5.4" }, effort: "high" },
      frozen: true,
      agent: "codex",
      agentSource: "habit",
    },
  ];
  const ways = [
    { launchMode: "translate" },
    { launchMode: "jev_qa" },
    { launchMode: "raw" },
    { launchMode: "jev_qa", cachedJev: { latencyMs: 5, answers: STAGED } },
    { launchMode: "translate", jevAvailable: false },
    { launchMode: "jev_qa", overrideModel: "opus" },
    { launchMode: "translate", rawPrompt: `${MESSY}, use opus` },
  ];
  let launchedElsewhere = 0;
  for (const way of ways) {
    const before = await launch(way, { first: STAGED });
    for (const learned of everything) {
      const now = await launch({ ...way, learned }, { first: STAGED });
      assert.equal(now.text, before.text, `${JSON.stringify(way)} / ${JSON.stringify(learned)}`);
      assert.equal(now.sent.length, before.sent.length);
      if (now.res.plan.harness !== before.res.plan.harness) launchedElsewhere += 1;
    }
    assert.doesNotMatch(before.text, /your usual|you start from/);
  }
  // What was learned did choose the launches. It only never left the machine.
  assert.ok(launchedElsewhere >= 12, String(launchedElsewhere));
});

test("the first guess at the mode, sent with the rewrite and the review, is made with nothing learned", async () => {
  // With nothing learned this work goes to the agent that plans and then builds. A habit of another
  // agent launches it as a team lead, and that must not show in anything sent.
  const options = { availableHarnesses: THREE, typed: {} };
  assert.equal(jevCore.decideRouteFromJev({ answers: STAGED }, options).mode, "orchestrator");
  assert.equal(jevCore.decideRouteFromJev({ answers: STAGED }, { ...options, learned: USUAL }).mode, "team_lead");

  const { res, sent } = await launch({ launchMode: "jev_qa", learned: USUAL }, { first: STAGED });
  assert.deepEqual([res.plan.mode, res.plan.harness], ["team_lead", "codex"]);
  const stages = sent.map(([stage]) => stage);
  assert.deepEqual(stages, ["route", "rewrite", "review", "rewrite", "route"]);
  const [draft, revision] = sent.filter(([stage]) => stage === "rewrite").map(([, args]) => args.userPayload);
  assert.match(draft, /Initial Mode Estimate: orchestrator /);
  assert.match(revision, /Execution Mode: orchestrator\b/);
  const review = sent.find(([stage]) => stage === "review");
  assert.equal(review[1].state.mode, "orchestrator");
});

test("who rewrites, and its model and effort, never follow a habit or the agent Auto starts from", async () => {
  const spec = (run) => run.sent.find(([stage]) => stage === "rewrite")[1].translatorSpec;
  const before = spec(await launch({}));
  assert.equal(before.harness, "claude");
  for (const learned of [USUAL, { mainAgent: "codex", habit: { harness: "antigravity", effort: "max" } }]) {
    assert.deepEqual(spec(await launch({ learned })), before);
  }
  // A hand pick of the agent still does choose who rewrites, as before.
  assert.equal(spec(await launch({ overrideHarness: "codex", learned: USUAL })).harness, "codex");
});

// ---- Frozen at Enter (W2) ----

test("frozen at Enter: with Jev on, a rewrite that would route elsewhere moves nothing a habit chose", async () => {
  const typed = local.readTypedSettings(MESSY);
  const shown = local.routeLocally(MESSY, { availableHarnesses: THREE, learned: USUAL, typed });
  assert.deepEqual(picked(shown), ["codex", "gpt-5.4", "high"]);
  const frozen = jevCore.freezeLearned(shown, USUAL);
  const elsewhere = { afterRewrite: AS_SCREEN_WORK, brief: SCREEN_BRIEF };

  // With nothing learned, the rewritten job goes to the agent and effort Jev names.
  const before = await launch({}, elsewhere);
  assert.equal(before.res.plan.harness, "antigravity");
  assert.notEqual(before.res.plan.effort, shown.effort);

  for (const launchMode of ["translate", "jev_qa"]) {
    const { res } = await launch({ launchMode, learned: frozen }, elsewhere);
    assert.equal(res.usedRewrite, true);
    assert.equal(res.plan.postTranslation, true);
    assert.equal(res.plan.tier, "jev");
    assert.deepEqual(picked(res.plan), picked(shown));
    assert.deepEqual(res.plan.pickSources, { harness: "habit", model: "habit", effort: "habit" });
    assert.deepEqual(res.plan.habitPicks, shown.habitPicks);
    assert.equal(res.plan.habitNote, "your usual Codex, GPT-5.4, High effort");
  }
});

test("a job that arrives unfrozen is frozen by the pipeline before any step can move a pick", async () => {
  const elsewhere = { first: AS_SCREEN_WORK, afterRewrite: AS_SCREEN_WORK, brief: SCREEN_BRIEF };
  for (const launchMode of ["raw", "translate", "jev_qa"]) {
    // Jev names another agent and effort from its first answer on.
    const { res } = await launch({ launchMode, learned: USUAL }, elsewhere);
    assert.deepEqual(picked(res.plan), ["codex", "gpt-5.4", "high"], launchMode);
  }
  // With Jev's answers already in the job, the dialog showed Jev's route: that is what is frozen.
  const cachedJev = { latencyMs: 5, answers: answers() };
  const shown = jevCore.decideRouteFromJev(cachedJev, { availableHarnesses: THREE, learned: USUAL, typed: {} });
  const { res } = await launch({ cachedJev, learned: USUAL }, elsewhere);
  assert.deepEqual(picked(res.plan), picked(shown));
  // The job's own value is left as it came.
  assert.equal(USUAL.frozen, false);
});

test("what is frozen is the route that was on screen: Jev's when its answers came with the job", async () => {
  // This machine's own router sends the text to one agent, Jev's answers to another, and the
  // person has a usual model for Jev's. The dialog showed Jev's route, usual model included.
  const usual = { mainAgent: null, habit: { models: { claude: "haiku" } }, frozen: false };
  const namesClaude = answers({
    names_agent: { noul: 0.95 },
    requested_agent: { choice: "claude", probabilities: { claude: 0.9 } },
  });
  assert.equal(local.routeLocally(MESSY, { availableHarnesses: THREE }).harness, "codex");
  for (const launchMode of ["raw", "translate", "jev_qa"]) {
    const job = { launchMode, cachedJev: { latencyMs: 5, answers: namesClaude }, learned: usual };
    const { res } = await launch(job, { first: namesClaude });
    assert.deepEqual([res.plan.harness, res.plan.model.id, res.plan.pickSources.model], ["claude", "haiku", "habit"]);
  }
});

test("frozen at Enter: a model habit keeps its agent through a rewrite that reads as another agent's work", async () => {
  const usual = { mainAgent: null, habit: { models: { claude: "haiku" } }, frozen: false };
  const shown = local.routeLocally(FIX, { availableHarnesses: THREE, learned: usual });
  assert.deepEqual([shown.harness, shown.model.id, shown.pickSources.harness], ["claude", "haiku", "builtin"]);
  const screenWork = answers({
    involves_ui_frontend: { noul: 0.95 },
    involves_multimodal_media: { noul: 0.9 },
    involves_backend_systems: { noul: 0.05 },
  });
  const elsewhere = { first: answers(), afterRewrite: screenWork, brief: SCREEN_BRIEF };
  assert.equal((await launch({ rawPrompt: FIX, launchMode: "translate" }, elsewhere)).res.plan.harness, "antigravity");

  for (const learned of [jevCore.freezeLearned(shown, usual), usual]) {
    const { res } = await launch({ rawPrompt: FIX, launchMode: "translate", learned }, elsewhere);
    assert.equal(res.usedRewrite, true);
    assert.deepEqual([res.plan.harness, res.plan.model.id], ["claude", "haiku"]);
    assert.deepEqual([res.plan.pickSources.harness, res.plan.pickSources.model], ["builtin", "habit"]);
  }
});

// ---- Typed words (W3) ----

test("with Jev on, a typed model word switches the model habit off for that launch", async () => {
  const usual = { mainAgent: null, habit: { models: { claude: "haiku" } }, frozen: false };
  const names = answers({
    names_agent: { noul: 0.95 },
    requested_agent: { choice: "claude", probabilities: { claude: 0.9 } },
  });
  // The dialog had Jev's route on screen (its answers came with the job), or this machine's own.
  for (const shownBy of [{}, { cachedJev: { latencyMs: 5, answers: names } }]) {
    for (const launchMode of ["raw", "translate"]) {
      // No typed word: the habit chooses the model, with Jev routing.
      const plain = await launch({ rawPrompt: FIX, launchMode, learned: usual, ...shownBy }, { first: names });
      assert.deepEqual([plain.res.plan.tier, plain.res.plan.model.id], ["jev", "haiku"]);
      assert.equal(plain.res.plan.pickSources.model, "habit");

      const typed = { rawPrompt: `${FIX}, use opus`, launchMode, ...shownBy };
      const before = await launch(typed, { first: names });
      const now = await launch({ ...typed, learned: usual }, { first: names });
      assert.equal(now.res.plan.tier, "jev");
      assert.notEqual(now.res.plan.model.id, "haiku");
      assert.deepEqual(picked(now.res.plan), picked(before.res.plan));
      assert.notEqual(now.res.plan.pickSources.model, "habit");
      assert.deepEqual(now.res.plan.habitPicks, {});
      // The launch itself is the launch there was before anything was learned.
      assert.equal(now.res.finalPrompt, before.res.finalPrompt);
    }
  }
});

// ---- A habit's launch is the hand-picked launch ----

test("the prompt launched for a habit's pick is byte-for-byte the prompt for the same pick made by hand", async () => {
  const translate = async () => ({ ok: true, provider: "claude", structured: BRIEF });
  const habits = [
    USUAL,
    { mainAgent: null, habit: { harness: "claude", models: { claude: "opus" }, effort: "max" }, frozen: false },
    {
      mainAgent: null,
      habit: { harness: "antigravity", models: { antigravity: "gemini-pro-orchestrator-neon" } },
      frozen: false,
    },
    { mainAgent: null, habit: { models: { claude: "haiku" }, effort: "low" }, frozen: false },
  ];
  let compared = 0;
  for (const rawPrompt of [FIX, MESSY, PARALLEL, "fix the typo in the footer"]) {
    for (const launchMode of ["raw", "translate"]) {
      for (const learned of habits) {
        const job = {
          rawPrompt,
          launchMode,
          jevAvailable: false,
          availableHarnesses: THREE,
          attachments: ["/srv/sandbox/shot.png"],
        };
        const deps = { now: () => 1000, callTranslator: translate };
        const byHabit = await pipeline.runLaunchPipeline({ ...job, learned }, deps);
        const byHand = await pipeline.runLaunchPipeline(
          {
            ...job,
            overrideHarness: byHabit.plan.harness,
            overrideModel: byHabit.plan.model.id,
            overrideEffort: byHabit.plan.effort ?? "auto",
          },
          deps,
        );
        assert.equal(byHabit.plan.mode, byHand.plan.mode);
        assert.equal(byHabit.finalPrompt, byHand.finalPrompt, `${rawPrompt.slice(0, 40)} / ${launchMode}`);
        assert.equal(byHabit.tabTitle, byHand.tabTitle);
        assert.doesNotMatch(byHabit.finalPrompt, /your usual|habit|learned/i);
        compared += 1;
      }
    }
  }
  assert.equal(compared, 32);
});

// ---- The team lead's helpers (PLAN 5.1) ----

const fleetOf = (prompt) => prompt.split("\n").find((line) => line.startsWith("- **Ready fleet:**"));
const reviewOf = (prompt) => /one bounded cross-model review via `([^`]+)`/.exec(prompt)?.[1] ?? null;
const teamLead = (agents, learned, more = {}) =>
  pipeline.runLaunchPipeline({
    rawPrompt: PARALLEL,
    launchMode: "raw",
    jevAvailable: false,
    availableHarnesses: agents,
    learned,
    ...more,
  });

test("line-up with one agent: every helper is the agent Auto starts from, and there is no review line", async () => {
  const res = await teamLead(known("codex"), { mainAgent: "codex" });
  assert.deepEqual([res.plan.mode, res.plan.harness, res.plan.pickSources.harness], ["team_lead", "codex", "start"]);
  assert.equal(
    fleetOf(res.finalPrompt),
    '- **Ready fleet:** Deep/Lead: `codex --no-daemon --model gpt-5.4 -c model_reasoning_effort="high"` · Balanced: `codex --no-daemon -c model_reasoning_effort="medium"` · Fast: `codex --no-daemon -c model_reasoning_effort="low"`',
  );
  assert.equal(reviewOf(res.finalPrompt), null);
  assert.doesNotMatch(res.finalPrompt, /cross-model review/);
});

test("line-up with two agents: every helper is the start, and the other agent reviews", async () => {
  const res = await teamLead(known("claude", "codex"), { mainAgent: "codex" });
  const fleet = fleetOf(res.finalPrompt);
  assert.match(fleet, /Deep\/Lead: `codex [^`]*` · Balanced: `codex [^`]*` · Fast: `codex [^`]*`$/);
  assert.doesNotMatch(fleet, /claude|UI\/Multimodal/);
  assert.equal(reviewOf(res.finalPrompt), "claude --model opus --effort high");

  // The other way round, the review goes the other way.
  const turned = await teamLead(known("claude", "codex"), { mainAgent: "claude" });
  assert.doesNotMatch(fleetOf(turned.finalPrompt), /codex/);
  assert.match(reviewOf(turned.finalPrompt), /^codex /);
});

test("line-up with five agents: only the start helps, and the first other signed-in agent in order reviews", async () => {
  const context = (learned, more = {}) =>
    pipeline.buildOrchestrationContext(
      { mode: "team_lead", harness: "codex" },
      {},
      { availableHarnesses: FIVE, learned, ...more },
    );
  const first = (cmd) => cmd?.split(" ")[0] ?? null;

  for (const start of ["claude", "antigravity", "codex", "pi", "opencode"]) {
    const { fleet, crossModelReviewer } = context({ mainAgent: start });
    assert.deepEqual([first(fleet.deep), first(fleet.balanced), first(fleet.fast)], [start, start, start]);
    assert.deepEqual([fleet.ui, fleet.extras], [null, []]);
    // Fixed order, the start left out, nobody passed over.
    assert.equal(first(crossModelReviewer), start === "claude" ? "antigravity" : "claude");
  }
  // Each size of work gets the start's own model for it, and the person's pin when there is one.
  assert.deepEqual(Object.values(context({ mainAgent: "claude" }).fleet).slice(0, 3), [
    "claude --model opus --effort high",
    "claude --model sonnet --effort medium",
    "claude --model haiku --effort low",
  ]);
  const pinned = context({ mainAgent: "claude" }, { slots: { deep: "auto", balanced: "auto", fast: "claude:sonnet" } });
  assert.equal(pinned.fleet.fast, "claude --model sonnet --effort low");

  // A signed-out agent is not asked to review: the next one in order is.
  const authMap = { claude: { status: "signed_out" }, antigravity: { status: "signed_out" } };
  assert.equal(first(context({ mainAgent: "pi" }, { authMap }).crossModelReviewer), "codex");
  // The last of the five reviews when it is the only other one signed in.
  const onlyLast = {
    claude: { status: "signed_out" },
    antigravity: { status: "signed_out" },
    codex: { status: "signed_out" },
  };
  assert.equal(first(context({ mainAgent: "pi" }, { authMap: onlyLast }).crossModelReviewer), "opencode");

  // In the launched prompt too.
  const res = await teamLead(FIVE, { mainAgent: "pi" });
  assert.equal(
    fleetOf(res.finalPrompt),
    "- **Ready fleet:** Deep/Lead: `pi --thinking high` · Balanced: `pi --thinking medium` · Fast: `pi --thinking low`",
  );
  assert.equal(reviewOf(res.finalPrompt), "claude --model opus --effort high");
});

test("the line-up follows the start on each way through the pipeline", async () => {
  const translate = async () => ({
    ok: true,
    provider: "claude",
    structured: { title: "Billing system", rewritten_prompt: PARALLEL, workstreams: [] },
  });
  const ways = [
    ["sent as typed", { launchMode: "raw" }, null],
    ["no rewrite to be had", { launchMode: "translate" }, null],
    ["rewritten", { launchMode: "translate" }, translate],
    [
      "every part picked by hand",
      { launchMode: "translate", overrideHarness: "claude", overrideModel: "opus", overrideEffort: "high" },
      translate,
    ],
  ];
  for (const [name, way, callTranslator] of ways) {
    const job = { rawPrompt: PARALLEL, jevAvailable: false, availableHarnesses: FIVE, ...way };
    const before = await pipeline.runLaunchPipeline(job, { callTranslator });
    assert.match(fleetOf(before.finalPrompt), /UI\/Multimodal: `antigravity /, name);
    const res = await pipeline.runLaunchPipeline({ ...job, learned: { mainAgent: "pi" } }, { callTranslator });
    assert.equal(res.plan.mode, "team_lead", name);
    assert.equal(res.usedRewrite, callTranslator !== null, name);
    assert.equal(
      fleetOf(res.finalPrompt),
      "- **Ready fleet:** Deep/Lead: `pi --thinking high` · Balanced: `pi --thinking medium` · Fast: `pi --thinking low`",
      name,
    );
  }
});

test("a start that cannot be used, or none, leaves the line-up as it was", () => {
  const plan = { mode: "team_lead", harness: "codex" };
  const before = pipeline.buildOrchestrationContext(plan, {}, { availableHarnesses: FIVE });
  assert.match(before.fleet.ui, /^antigravity /);
  assert.equal(before.fleet.extras.length, 3);

  const context = (learned, more = {}) =>
    pipeline.buildOrchestrationContext(plan, {}, { availableHarnesses: FIVE, learned, ...more });
  for (const learned of [
    null,
    undefined,
    {},
    { mainAgent: null, habit: { harness: "pi" } },
    { mainAgent: "marigold" },
    { mainAgent: "--yolo" },
  ]) {
    assert.deepEqual(context(learned), before);
  }
  const authMap = { pi: { status: "signed_out" } };
  assert.deepEqual(
    context({ mainAgent: "pi" }, { authMap }),
    pipeline.buildOrchestrationContext(plan, {}, { availableHarnesses: FIVE, authMap }),
  );
});

test("an agent that is not one of the five built in can be the start of the line-up", () => {
  const agents = known("claude", { key: "marigold", name: "Marigold", run: ["marigold", "--plain"], installed: true });
  const { fleet, crossModelReviewer } = pipeline.buildOrchestrationContext(
    { mode: "team_lead", harness: "marigold" },
    {},
    { availableHarnesses: agents, learned: { mainAgent: "marigold" } },
  );
  assert.deepEqual(
    [fleet.deep, fleet.balanced, fleet.fast],
    ["marigold --plain", "marigold --plain", "marigold --plain"],
  );
  assert.equal(crossModelReviewer, "claude --model opus --effort high");
});

// ---- Tab names (PLAN 8) ----

test("a launch whose tab title is already open gets a numbered one, on each way through the pipeline", async () => {
  const translate = async () => ({ ok: true, provider: "claude", structured: BRIEF });
  const ways = [
    ["sent as typed", { rawPrompt: MESSY, launchMode: "raw" }],
    ["no rewrite needed", { rawPrompt: "fix typo in README header", launchMode: "translate" }],
    ["rewritten", { rawPrompt: MESSY, launchMode: "translate" }],
    ["team lead", { rawPrompt: PARALLEL, launchMode: "raw" }],
  ];
  for (const [name, way] of ways) {
    const job = { jevAvailable: false, availableHarnesses: THREE, ...way };
    const deps = { callTranslator: translate };
    const alone = await pipeline.runLaunchPipeline(job, deps);
    assert.ok(alone.tabTitle.length > 0, name);
    for (const none of [undefined, null, [], ["Harbor notes"], "not a list"]) {
      assert.equal(
        (await pipeline.runLaunchPipeline({ ...job, existingTabNames: none }, deps)).tabTitle,
        alone.tabTitle,
      );
    }
    const second = await pipeline.runLaunchPipeline({ ...job, existingTabNames: [alone.tabTitle.toUpperCase()] }, deps);
    assert.equal(second.tabTitle, `${alone.tabTitle} (2)`, name);
    const third = await pipeline.runLaunchPipeline(
      { ...job, existingTabNames: [alone.tabTitle, second.tabTitle] },
      deps,
    );
    assert.equal(third.tabTitle, `${alone.tabTitle} (3)`, name);
    // The title without its number is still what the rest of the launch is told.
    assert.equal(third.cleanTitle, alone.cleanTitle);
  }
});
