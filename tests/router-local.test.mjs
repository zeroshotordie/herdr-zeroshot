import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const catalog = await importMod("catalog.js");
const local = await importMod("router-local.js");

const FULL_HARNESSES = catalog.resolveAvailableHarnesses([
  { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
  { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
  { key: "codex", name: "Codex", run: ["codex", "--no-daemon"], installed: true },
  { key: "pi", name: "Pi", run: ["pi"], installed: true },
]);

test("The local router respects explicit agent & effort directives", () => {
  const plan = local.routeLocally("use codex on high effort to write unit tests for auth.ts", {
    availableHarnesses: FULL_HARNESSES,
  });
  assert.equal(plan.tier, "local");
  assert.equal(plan.harness, "codex");
  assert.equal(plan.effort, "high");

  const neonPlan = local.routeLocally("have gemini neon redesign the sidebar layout at xhigh effort", {
    availableHarnesses: FULL_HARNESSES,
  });
  assert.equal(neonPlan.harness, "antigravity");
  assert.equal(neonPlan.model.id, "gemini-4-neon");
  assert.equal(neonPlan.effort, "xhigh");
});

test("The local router does NOT false-positive when an agent name is only the subject", () => {
  const sig = local.extractLocalSignals("fix codex login timeout in our CLI wrapper");
  assert.equal(sig.namesAgent < 0.5, true);
  assert.equal(sig.requestedAgent, null);

  const sig2 = local.extractLocalSignals("debug why claude hooks fail on Windows");
  assert.equal(sig2.namesAgent < 0.5, true);
  assert.equal(sig2.requestedAgent, null);
});

test("The local router routes quick typo fix to fast model & low effort", () => {
  const plan = local.routeLocally("fix typo in README header", {
    availableHarnesses: FULL_HARNESSES,
  });
  assert.equal(plan.mode, "single");
  assert.equal(plan.effort, "low");
  assert.equal(["haiku", "gemini-4-hydrogen"].includes(plan.model.id), true);
});

test("The local router routes attached screenshots / UI work to Antigravity when installed", () => {
  const plan = local.routeLocally("match the spacing and visual alignment from this screenshot", {
    hasImages: true,
    attachmentCount: 1,
    availableHarnesses: FULL_HARNESSES,
  });
  assert.equal(plan.harness, "antigravity");
  assert.equal(plan.signals.multimodal >= 0.9, true);
});

test("The local router constrains routing strictly to installed harnesses", () => {
  const codexOnly = catalog.resolveAvailableHarnesses([
    { key: "codex", name: "Codex", run: ["codex"], installed: true },
  ]);
  const plan = local.routeLocally("redesign the modal UI with new animations and screenshots", {
    hasImages: true,
    availableHarnesses: codexOnly,
  });
  assert.equal(plan.harness, "codex");
});

test("The local router promotes parallel multi-subsystem build to Team Lead", () => {
  const plan = local.routeLocally(
    "Build the new billing system in parallel across frontend UI components, backend SQL migrations + API endpoints, and full E2E verification tests:\n1. Postgres schema & webhook API\n2. React checkout modal UI\n3. Playwright E2E test suite",
    { availableHarnesses: FULL_HARNESSES },
  );
  assert.equal(plan.mode, "team_lead");
  assert.equal(plan.subAgentCount >= 2 && plan.subAgentCount <= 5, true);
  assert.equal(plan.teamRoles.length, plan.subAgentCount);
});

test("Empty and whitespace-only prompts degrade calmly across router, pre-gate, title, and Jev payload", async () => {
  const { shouldTranslatePrompt } = await importMod("rewrite-pipeline.js");
  const { deriveFallbackTitle } = await importMod("rewrite-core.js");
  const { buildJevRequestPayload } = await importMod("jev-core.js");

  for (const blank of ["", "   \n\t  ", null, undefined]) {
    const plan = local.routeLocally(blank, { availableHarnesses: FULL_HARNESSES });
    assert.equal(plan.tier, "local");
    assert.equal(plan.mode, "single");
    assert.equal(Boolean(plan.harness), true);

    const gate = shouldTranslatePrompt(blank, { launchMode: "translate" });
    assert.equal(gate.translate, false);

    const title = deriveFallbackTitle(blank);
    assert.equal(typeof title === "string" && title.length > 0, true);

    const payload = buildJevRequestPayload(blank);
    assert.equal(payload.state.entry.prompt, "");
  }
});
