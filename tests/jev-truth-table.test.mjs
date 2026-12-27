import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const catalog = await importMod("catalog.js");
const jevCore = await importMod("jev-core.js");

const INSTALLED_BOTH = catalog.resolveAvailableHarnesses([
  { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
  { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
  { key: "codex", name: "Codex", run: ["codex"], installed: true },
]);

function makeAnswers(overrides = {}) {
  return {
    names_agent: { noul: 0.05 },
    requested_agent: {
      choice: "claude",
      probabilities: { claude: 0.2, antigravity: 0.2, codex: 0.2, pi: 0.2, opencode: 0.2 },
    },
    names_effort: { noul: 0.05 },
    requested_effort: { choice: "medium", probabilities: { low: 0.2, medium: 0.2, high: 0.2, xhigh: 0.2, max: 0.2 } },
    is_technical_task: { noul: 0.95 },
    task_archetype: {
      choice: "targeted_code_change",
      probabilities: {
        quick_fix_or_lookup: 0.05,
        targeted_code_change: 0.8,
        ui_ux_or_frontend_build: 0.05,
        deep_debugging_or_systems: 0.05,
        architecture_or_fullstack_build: 0.05,
      },
    },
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
    ...overrides,
  };
}

test("JEV_QUESTIONS contains all 18 atomic questions (including needs_prompt_translation) and builds clean request payload", () => {
  assert.equal(jevCore.JEV_SIGNAL_KEYS.length, 18);
  assert.equal(jevCore.JEV_SIGNAL_KEYS.includes("needs_prompt_translation"), true);
  const payload = jevCore.buildJevRequestPayload("Fix race condition", {
    rewrittenBrief: "Diagnose and fix the lock race condition in session cache.",
    spaceName: "api-service",
    hasImages: true,
    attachmentCount: 2,
  });
  assert.equal(payload.model, "jev-1.16.0");
  assert.equal(payload.state.entry.prompt, "Fix race condition");
  assert.equal(payload.state.entry.rewritten_brief, "Diagnose and fix the lock race condition in session cache.");
  assert.deepEqual(Object.keys(payload.state.entry).sort(), [
    "attachment_count",
    "has_images",
    "prompt",
    "rewritten_brief",
  ]);
  assert.equal(payload.state.entry.has_images, true);
  assert.equal(payload.state.entry.attachment_count, 2);
});

test("buildJevRequestPayload scrubs secrets and collapses OS home paths in BOTH prompt and rewritten_brief", () => {
  const sampleMacPath = ["", "Users", "alice", "secret", "app.ts"].join("/");
  const sampleLinuxPath = ["", "home", "bob", "repo"].join("/");
  const payload = jevCore.buildJevRequestPayload(
    `Fix ${sampleMacPath} using Bearer token12345678 and ts_leak123456789 and sk-leak123456789`,
    {
      rewrittenBrief: `Inspect ${sampleLinuxPath}/config.ts without ts_leak123456789`,
      spaceName: sampleLinuxPath,
    },
  );
  const body = JSON.stringify(payload);
  assert.equal(body.includes("ts_leak123456789"), false);
  assert.equal(body.includes("sk-leak123456789"), false);
  assert.equal(body.includes("token12345678"), false);
  assert.equal(body.includes(sampleMacPath), false);
  assert.equal(body.includes(sampleLinuxPath), false);
  assert.equal(body.includes("~/secret/app.ts"), true);
  assert.equal(body.includes("~/repo/config.ts"), true);
});

test("Jev truth table routes deep backend bug to Claude", () => {
  const plan = jevCore.decideRouteFromJev(
    { model: "jev-1.16.0", latencyMs: 138, answers: makeAnswers() },
    { availableHarnesses: INSTALLED_BOTH },
  );
  assert.equal(plan.tier, "jev");
  assert.equal(plan.mode, "single");
  assert.equal(plan.harness, "claude");
  assert.equal(plan.model.id, "sonnet");
  assert.match(plan.summaryLine, /⚡ Jev 138ms/);
});

test("Jev truth table routes sequential migration to Antigravity Orchestrator when installed & available", () => {
  const plan = jevCore.decideRouteFromJev(
    {
      model: "jev-1.16.0",
      latencyMs: 162,
      answers: makeAnswers({
        involves_debugging_failure: { noul: 0.05 },
        benefits_from_plan_execute_loop: { noul: 0.88 },
        has_high_ambiguity: { noul: 0.6 },
        scope_size: { score: 1.9, probabilities: { 0: 0.02, 1: 0.2, 2: 0.68, 3: 0.1 } },
        reasoning_depth: { score: 1.9, probabilities: { 0: 0.02, 1: 0.2, 2: 0.68, 3: 0.1 } },
      }),
    },
    { availableHarnesses: INSTALLED_BOTH },
  );
  assert.equal(plan.mode, "orchestrator");
  assert.equal(plan.harness, "antigravity");
  assert.equal(plan.model.id, "gemini-pro-orchestrator-neon");
  assert.equal(plan.effort, null);
});

test("Jev truth table routes parallel multi-domain build to Team Lead (2..5 roles)", () => {
  const plan = jevCore.decideRouteFromJev(
    {
      model: "jev-1.16.0",
      latencyMs: 155,
      answers: makeAnswers({
        involves_ui_frontend: { noul: 0.9 },
        involves_backend_systems: { noul: 0.9 },
        involves_testing_verification: { noul: 0.85 },
        involves_multimodal_media: { noul: 0.85 },
        has_parallel_workstreams: { noul: 0.92 },
        scope_size: { score: 2.7, probabilities: { 0: 0, 1: 0.05, 2: 0.25, 3: 0.7 } },
        reasoning_depth: { score: 2.3, probabilities: { 0: 0, 1: 0.1, 2: 0.5, 3: 0.4 } },
      }),
    },
    { availableHarnesses: INSTALLED_BOTH },
  );
  assert.equal(plan.mode, "team_lead");
  assert.equal(plan.subAgentCount >= 3 && plan.subAgentCount <= 5, true);
  assert.equal(plan.teamRoles.length, plan.subAgentCount);
});

test("Jev excludes confirmed signed-out CLIs from Auto-routing while preserving manual overrides", () => {
  const authMap = {
    claude: { status: "ready" },
    antigravity: { status: "ready" },
    codex: { status: "signed_out" },
  };
  const autoSkipped = jevCore.decideRouteFromJev(
    {
      model: "jev-1.16.0",
      latencyMs: 120,
      answers: makeAnswers({
        names_agent: { noul: 0.95 },
        requested_agent: { choice: "codex", probabilities: { codex: 0.95, claude: 0.02, antigravity: 0.01 } },
      }),
    },
    { availableHarnesses: INSTALLED_BOTH, authMap },
  );
  assert.notEqual(autoSkipped.harness, "codex");
  assert.deepEqual(autoSkipped.skippedSignedOut, ["codex"]);

  // Explicit manual harness override still honors user choice.
  const manualOverride = jevCore.decideRouteFromJev(
    { model: "jev-1.16.0", latencyMs: 120, answers: makeAnswers() },
    {
      availableHarnesses: INSTALLED_BOTH,
      authMap,
      overrides: { overrideHarness: "codex", overrideModel: "auto", overrideEffort: "high" },
    },
  );
  assert.equal(manualOverride.harness, "codex");
  assert.equal(manualOverride.effort, "high");
});

test("Free-plan live discovered Antigravity models prevent routing to unavailable Neon/Orchestrator tiers", () => {
  const freePlanDiscovered = [
    {
      id: "gemini-4-hydrogen",
      canonical: "gemini-4-hydrogen",
      harness: "antigravity",
      label: "Gemini Hydrogen",
      short: "Gemini Hydrogen",
      tier: "fast",
      efforts: ["low", "medium", "high"],
      defaultEffort: "low",
      discovered: true,
    },
  ];
  const agyOnly = catalog.resolveAvailableHarnesses([
    { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
  ]);
  const plan = jevCore.decideRouteFromJev(
    {
      model: "jev-1.16.0",
      latencyMs: 130,
      answers: makeAnswers({
        involves_ui_frontend: { noul: 0.92 },
        scope_size: { score: 2.5, probabilities: { 0: 0, 1: 0.1, 2: 0.3, 3: 0.6 } },
        reasoning_depth: { score: 2.4, probabilities: { 0: 0, 1: 0.1, 2: 0.4, 3: 0.5 } },
      }),
    },
    { availableHarnesses: agyOnly, discoveredModels: freePlanDiscovered },
  );
  assert.equal(plan.harness, "antigravity");
  assert.equal(plan.model.id, "gemini-4-hydrogen");
});

test("Jev respects explicit prompt agent & effort signals, and manual overrides win over both", () => {
  const promptGuided = jevCore.decideRouteFromJev(
    {
      model: "jev-1.16.0",
      latencyMs: 120,
      answers: makeAnswers({
        names_agent: { noul: 0.95 },
        requested_agent: {
          choice: "codex",
          probabilities: { codex: 0.95, claude: 0.02, antigravity: 0.01, pi: 0.01, opencode: 0.01 },
        },
        names_effort: { noul: 0.92 },
        requested_effort: {
          choice: "xhigh",
          probabilities: { xhigh: 0.92, high: 0.05, medium: 0.02, low: 0.01, max: 0 },
        },
      }),
    },
    { availableHarnesses: INSTALLED_BOTH },
  );
  assert.equal(promptGuided.harness, "codex");
  assert.equal(promptGuided.effort, "xhigh");

  const manualWins = jevCore.decideRouteFromJev(
    {
      model: "jev-1.16.0",
      latencyMs: 120,
      answers: makeAnswers({
        names_agent: { noul: 0.95 },
        requested_agent: { choice: "codex", probabilities: { codex: 0.95 } },
      }),
    },
    {
      availableHarnesses: INSTALLED_BOTH,
      overrides: { overrideHarness: "claude", overrideModel: "opus", overrideEffort: "max" },
    },
  );
  assert.equal(manualWins.harness, "claude");
  assert.equal(manualWins.model.id, "opus");
  assert.equal(manualWins.effort, "max");
});

test("Bimodal score uncertainty bumps low/medium effort up one notch", () => {
  const plan = jevCore.decideRouteFromJev(
    {
      model: "jev-1.16.0",
      latencyMs: 140,
      answers: makeAnswers({
        scope_size: { score: 1.1, probabilities: { 0: 0.45, 1: 0.1, 2: 0.1, 3: 0.35 } },
        reasoning_depth: { score: 0.8, probabilities: { 0: 0.5, 1: 0.3, 2: 0.15, 3: 0.05 } },
      }),
    },
    { availableHarnesses: INSTALLED_BOTH },
  );
  assert.equal(plan.uncertainSignals.includes("scope_bimodal"), true);
  assert.equal(plan.effort, "high");
});
