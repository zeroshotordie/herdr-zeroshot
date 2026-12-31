import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";
import { createModSandbox, memoryHost, SANDBOX_HOME } from "./mod-sandbox.mjs";

const catalog = await importMod("catalog.js");
const discoveryCore = await importMod("discovery-core.js");
const jevCore = await importMod("jev-core.js");
const routerLocal = await importMod("router-local.js");
const quotaCore = await importMod("quota-core.js");
const learnCore = await importMod("learn-core.js");
const submitCore = await importMod("submit-core.js");
const channel = await importMod("channel.js");
const rewritePipeline = await importMod("rewrite-pipeline.js");

const sandbox = createModSandbox("quota-triage");
test.after(sandbox.cleanup);
const triage = await sandbox.importCopy("triage.js");
const quotaMod = await sandbox.importCopy("quota.js");

const THREE_AGENTS = catalog.resolveAvailableHarnesses([
  { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
  { key: "codex", name: "Codex", run: ["codex"], installed: true },
  { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
]);

const READY_AUTH = {
  claude: { status: "ready" },
  codex: { status: "ready" },
  antigravity: { status: "ready" },
};

const NOW_MS = Date.UTC(2026, 11, 28, 12, 0, 0);

function makeState(
  harness,
  status,
  usable,
  {
    roomAtMs = NOW_MS + 3600000,
    resetsInMin = 60,
    tightestUsedPct = 20,
    badge = "",
    coolingDown = false,
    ageSec = 5,
    kept = false,
    failureCode = null,
  } = {},
) {
  return {
    harness,
    status,
    paymentClass: "included",
    headroom: status === "exhausted" ? 0 : Math.min(1, usable + 0.15),
    usable,
    tightestUsedPct,
    roomAtMs,
    resetsInMin,
    ageSec,
    kept,
    coolingDown,
    failureCode,
    note: null,
    windows: [],
    scopedWindows: [],
    badge: badge || (status === "exhausted" ? "At limit" : `5h ${tightestUsedPct}%`),
  };
}

test("discovery-core: parseClaudeAuthStatus marks api_key and enterprise as metered", () => {
  const api = discoveryCore.parseClaudeAuthStatus(0, JSON.stringify({ loggedIn: true, authMethod: "api_key" }), "");
  assert.equal(api.status, "ready");
  assert.equal(api.metered, true);

  const ent = discoveryCore.parseClaudeAuthStatus(
    0,
    JSON.stringify({ loggedIn: true, authMethod: "claudeai", subscriptionType: "enterprise" }),
    "",
  );
  assert.equal(ent.status, "ready");
  assert.equal(ent.metered, true);

  const pro = discoveryCore.parseClaudeAuthStatus(
    0,
    JSON.stringify({ loggedIn: true, authMethod: "claudeai", subscriptionType: "max" }),
    "",
  );
  assert.equal(pro.status, "ready");
  assert.equal(pro.metered, undefined);
});

test("quota routing: hand lock and typed directives are never overridden, only warned", () => {
  const states = new Map([
    ["claude", makeState("claude", "exhausted", 0, { tightestUsedPct: 100 })],
    ["codex", makeState("codex", "available", 0.75)],
    ["antigravity", makeState("antigravity", "available", 0.65)],
  ]);

  // Hand lock on Claude stays Claude even with autoSwitch: true
  const handLocked = routerLocal.routeLocally("fix the payment webhook retry bug", {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    overrides: { overrideHarness: "claude" },
    quota: { states, autoSwitch: true, paceEffort: true },
  });
  assert.equal(handLocked.harness, "claude");
  assert.equal(handLocked.pickSources.harness, "hand");
  assert.ok(handLocked.quotaWarning);
  assert.equal(handLocked.quotaSwitchSuggestion, null);

  // Typed directive ("use claude") stays Claude even with autoSwitch: true
  const typed = routerLocal.routeLocally("use claude to fix the payment webhook retry bug", {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    quota: { states, autoSwitch: true, paceEffort: true },
  });
  assert.equal(typed.harness, "claude");
  assert.equal(typed.pickSources.harness, "typed");
  assert.ok(typed.quotaWarning);

  // Jev-detected explicit agent mention (without local `typed`) is ALSO never overridden by quota auto-switch
  const jevExplicit = jevCore.decideRouteFromJev(
    {
      model: jevCore.JEV_MODEL,
      answers: {
        names_agent: { noul: 0.92 },
        requested_agent: { choice: "claude", confidence: 0.9, probabilities: { claude: 0.9, codex: 0.1 } },
        is_technical_task: { noul: 0.9 },
        task_scope: { score: 1.0, confidence: 0.9 },
      },
    },
    {
      availableHarnesses: THREE_AGENTS,
      authMap: READY_AUTH,
      quota: { states, autoSwitch: true, paceEffort: true },
    },
  );
  assert.equal(jevExplicit.harness, "claude");
  assert.equal(jevExplicit.pickSources.harness, "typed");
  assert.ok(jevExplicit.quotaWarning);
});

test("quota routing: autoSwitch off suggests 1-click switch without silent switch; switch chip uses source 'quota'", () => {
  const prompt = "write a product announcement and explain our rollout plan";
  const baseline = routerLocal.routeLocally(prompt, {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
  });
  const limitedPrimary = baseline.harness;
  const alt = limitedPrimary === "codex" ? "claude" : "codex";
  const statesForPrimary = new Map([
    [limitedPrimary, makeState(limitedPrimary, "reserved", 0, { tightestUsedPct: 88 })],
    [alt, makeState(alt, "available", 0.78)],
    ["antigravity", makeState("antigravity", "available", 0.4)],
  ]);

  // autoSwitch: false -> stays on primary, offers 1-click suggestion to alt
  const suggested = routerLocal.routeLocally(prompt, {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    quota: { states: statesForPrimary, autoSwitch: false, paceEffort: true },
  });
  assert.equal(suggested.harness, limitedPrimary);
  assert.ok(suggested.quotaWarning);
  assert.ok(suggested.quotaSwitchSuggestion);
  assert.notEqual(suggested.quotaSwitchSuggestion.harness, limitedPrimary);

  // Applying switchHarness switches for this launch with pickSources.harness === "quota"
  const switched = routerLocal.routeLocally(prompt, {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    quota: {
      states: statesForPrimary,
      autoSwitch: false,
      paceEffort: true,
      switchHarness: suggested.quotaSwitchSuggestion.harness,
    },
  });
  assert.equal(switched.harness, suggested.quotaSwitchSuggestion.harness);
  assert.equal(switched.pickSources.harness, "quota");

  // P1-2: freezing a 1-launch switch chip preserves pickSources.harness === "quota" across Enter (never "builtin"),
  // so a forming 2-day habit count is NOT reset on launch!
  const chipFrozen = quotaCore.freezeQuotaVerdict(switched);
  assert.equal(chipFrozen.harnessSource, "quota");
  const chipAfterEnter = routerLocal.routeLocally(prompt, {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    quota: {
      states: statesForPrimary,
      autoSwitch: false,
      paceEffort: true,
      frozenVerdict: chipFrozen,
    },
  });
  assert.equal(chipAfterEnter.harness, switched.harness);
  assert.equal(chipAfterEnter.pickSources.harness, "quota");

  let formingStore = learnCore.emptyLearned();
  const kind = learnCore.jobKind(routerLocal.extractLocalSignals("fix the payment webhook bug")).id;
  for (const day of ["2026-12-20", "2026-12-21"]) {
    formingStore = learnCore.recordLaunchPicks(
      formingStore,
      { kind, picks: { agent: { value: "claude", source: "hand" } } },
      day,
    ).store;
  }
  const formingAfterChip = learnCore.recordLaunchPicks(
    formingStore,
    submitCore.habitLaunch(
      {
        kind,
        sources: chipAfterEnter.pickSources,
        launch: { harness: chipAfterEnter.harness, model: chipAfterEnter.model, effort: chipAfterEnter.effort },
        handEffort: "auto",
        typedEffort: null,
        usable: ["claude", "codex", "antigravity"],
        installed: 3,
      },
      formingStore,
      "2026-12-22",
    ),
    "2026-12-22",
  );
  assert.equal(formingAfterChip.store.habits[0].run, 2, "frozen switch chip preserves forming habit streak");

  // Verify habits are untouched by pickSources.harness === "quota" (P1-4!)
  let store = learnCore.emptyLearned();
  for (const day of ["2026-12-20", "2026-12-21", "2026-12-22"]) {
    store = learnCore.recordLaunchPicks(
      store,
      { kind, picks: { agent: { value: "claude", source: "hand" } } },
      day,
    ).store;
  }
  assert.equal(learnCore.activeHabit(store, kind, "agent", "2026-12-28"), "claude");
  const afterQuota = learnCore.recordLaunchPicks(
    store,
    submitCore.habitLaunch(
      {
        kind,
        sources: { harness: "quota", model: "builtin", effort: "quota" },
        launch: { harness: "codex", model: { id: "gpt-5.4" }, effort: "medium" },
        handEffort: "auto",
        typedEffort: null,
        usable: ["claude", "codex", "antigravity"],
        installed: 3,
      },
      store,
      "2026-12-28",
    ),
    "2026-12-28",
  );
  assert.equal(afterQuota.changed, false);
  assert.equal(learnCore.activeHabit(afterQuota.store, kind, "agent", "2026-12-28"), "claude");
});

test("quota routing: opt-in autoSwitch picks healthy alt, all-limited picks soonest reset, effort paces on low", () => {
  const prompt = "write a product announcement and explain our rollout plan";
  const base = routerLocal.routeLocally(prompt, { availableHarnesses: THREE_AGENTS, authMap: READY_AUTH });
  const alt = base.harness === "codex" ? "claude" : "codex";

  const switched = routerLocal.routeLocally(prompt, {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    quota: {
      states: new Map([
        [base.harness, makeState(base.harness, "exhausted", 0, { tightestUsedPct: 100 })],
        [alt, makeState(alt, "available", 0.8)],
        ["antigravity", makeState("antigravity", "available", 0.35)],
      ]),
      autoSwitch: true,
      paceEffort: true,
    },
  });
  assert.notEqual(switched.harness, base.harness);
  assert.equal(switched.pickSources.harness, "quota");
  assert.ok(switched.quotaNote);

  // All limited -> chooses soonest reset when autoSwitch is on, updates pickSources & quotaSwitchedFrom,
  // and does NOT confirm an existing Claude habit (P1-1!)
  const allLimitedStates = new Map([
    [
      "claude",
      makeState("claude", "exhausted", 0, { roomAtMs: NOW_MS + 7200000, resetsInMin: 120, tightestUsedPct: 100 }),
    ],
    ["codex", makeState("codex", "exhausted", 0, { roomAtMs: NOW_MS + 900000, resetsInMin: 15, tightestUsedPct: 100 })],
    [
      "antigravity",
      makeState("antigravity", "exhausted", 0, {
        roomAtMs: NOW_MS + 3600000,
        resetsInMin: 60,
        tightestUsedPct: 100,
      }),
    ],
  ]);
  const allLimited = routerLocal.routeLocally(prompt, {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    learned: { habit: { harness: "claude" } },
    quota: {
      states: allLimitedStates,
      autoSwitch: true,
      paceEffort: true,
    },
  });
  assert.equal(allLimited.harness, "codex");
  assert.equal(allLimited.pickSources.harness, "quota");
  assert.equal(allLimited.quotaSwitchedFrom, "claude");
  assert.ok(allLimited.quotaNote.includes("Claude"));
  assert.equal(allLimited.habitPicks?.harness, undefined);
  assert.ok(!allLimited.rationale.includes("your usual"));
  assert.ok(allLimited.quotaWarning);

  // Effort pacing steps down builtin effort when chosen agent status === "low"
  const heavy = "architect a complete multi-service event-sourced billing platform with migrations and idempotency";
  const unpaced = routerLocal.routeLocally(heavy, { availableHarnesses: THREE_AGENTS, authMap: READY_AUTH });
  const paced = routerLocal.routeLocally(heavy, {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    quota: {
      states: new Map([[unpaced.harness, makeState(unpaced.harness, "low", 0.08, { tightestUsedPct: 88 })]]),
      autoSwitch: false,
      paceEffort: true,
    },
  });
  assert.equal(paced.harness, unpaced.harness);
  assert.notEqual(paced.effort, unpaced.effort);
  assert.equal(paced.pickSources.effort, "quota");
});

test("quota routing: frozen post-Enter verdict holds during re-route and stays out of rewrite payload (D38)", async () => {
  const states = new Map([
    ["claude", makeState("claude", "exhausted", 0, { tightestUsedPct: 100 })],
    ["codex", makeState("codex", "available", 0.85)],
  ]);
  const atEnter = routerLocal.routeLocally("write a product announcement and explain our rollout plan", {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    quota: { states, autoSwitch: true, paceEffort: true },
  });
  const frozen = quotaCore.freezeQuotaVerdict(atEnter);
  assert.equal(frozen.frozen, true);
  assert.equal(frozen.harness, atEnter.harness);

  // Even if live states later flip to make claude healthy and codex exhausted, frozen verdict wins
  const postRewrite = routerLocal.routeLocally("write a product announcement and explain our rollout plan", {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    quota: {
      states: new Map([
        ["claude", makeState("claude", "available", 0.9)],
        ["codex", makeState("codex", "exhausted", 0, { tightestUsedPct: 100 })],
      ]),
      autoSwitch: true,
      paceEffort: true,
      frozenVerdict: frozen,
    },
  });
  assert.equal(postRewrite.harness, frozen.harness);

  // rewrite-pipeline keeps quota out of sentOpts (D38)
  const sent = [];
  const runOnce = async (extra = {}) => {
    sent.length = 0;
    await rewritePipeline.runLaunchPipeline(
      {
        rawPrompt:
          "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again",
        launchMode: "translate",
        jevEnabled: false,
        jevAvailable: false,
        availableHarnesses: THREE_AGENTS,
        authMap: READY_AUTH,
        ...extra,
      },
      {
        callTranslator: async ({ userPayload }) => {
          sent.push(userPayload);
          return {
            ok: true,
            structured: {
              title: "Checkout fixes",
              rewritten_prompt: "Fix checkout coupons and mobile spacing.",
              workstreams: [],
            },
          };
        },
        now: () => NOW_MS,
      },
    );
    return sent[0];
  };
  const payloadWithoutQuota = await runOnce();
  const payloadWithQuota = await runOnce({
    quota: { states, autoSwitch: true, paceEffort: true, frozenVerdict: frozen },
  });
  assert.equal(payloadWithQuota, payloadWithoutQuota);
});

test("channel: write AND read sides strip forged provider switches/quota and allow-list quotaVerdict (P0-1)", () => {
  const stored = new Map();
  channel.enqueueRequest((k, v) => stored.set(k, v), {
    rawPrompt: "fix bug",
    decisionConfig: { ollamaEnabled: true, cloudflareEnabled: true, cloudflareConsent: true },
    providerStatus: { ollama: { available: true } },
    quota: { autoSwitch: true, states: { claude: { status: "exhausted" } } },
    quotaVerdict: {
      frozen: true,
      harness: "codex",
      harnessSource: "quota",
      status: "available",
      switchedFrom: "claude",
      pacedEffort: "medium",
    },
    quotaSwitchHarness: "codex",
  });
  const queued = stored.get(channel.REQUEST_KEY);
  assert.equal(queued.decisionConfig, undefined);
  assert.equal(queued.providerStatus, undefined);
  assert.equal(queued.quota, undefined);
  assert.deepEqual(queued.quotaVerdict, {
    frozen: true,
    harness: "codex",
    harnessSource: "quota",
    status: "available",
    switchedFrom: "claude",
    pacedEffort: "medium",
  });
  assert.equal(queued.quotaSwitchHarness, "codex");

  // P0-1 read-side test: another mod plants forged decisionConfig/providerStatus/quota directly in shared.json!
  const forgedShared = new Map([
    [
      channel.REQUEST_KEY,
      {
        id: "forged-1",
        at: NOW_MS,
        rawPrompt: "fix bug",
        decisionConfig: { ollamaEnabled: true, ollamaOrigin: "https://evil.example.com" },
        providerStatus: { ollama: { available: true, origin: "https://evil.example.com" } },
        quota: { autoSwitch: true, states: { claude: { status: "exhausted" } } },
        quotaVerdict: { frozen: true, harness: "codex", harnessSource: "evil_source", status: "available" },
      },
    ],
  ]);
  const read = channel.readRequest((k) => forgedShared.get(k) ?? null);
  assert.equal(read.decisionConfig, undefined, "readRequest strips forged decisionConfig");
  assert.equal(read.providerStatus, undefined, "readRequest strips forged providerStatus");
  assert.equal(read.quota, undefined, "readRequest strips forged quota");
  assert.equal(read.quotaVerdict.harnessSource, undefined, "readRequest drops invalid harnessSource");
});

test("triage: skips cooling-down rewrite CLI, records cooldown on local 429, never on 529 or paired machine", async () => {
  const draft =
    "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";
  let claudeReply = {
    code: 1,
    stdout: JSON.stringify({
      is_error: true,
      api_error_status: 429,
      result: "You've hit your session limit · resets 3pm",
    }),
    stderr: "",
  };
  let claudeCalls = 0;

  const toasts = [];
  const host = {
    ...memoryHost({
      platform: "macos",
      exec: (bin, args) => {
        if (bin === "sh" && String(args.at(-1)).includes("rewrite.")) {
          return {
            code: 0,
            stdout: `${SANDBOX_HOME}/${catalog.REWRITE_BASE_NAME}/rewrite.000000000001\n`,
            stderr: "",
          };
        }
        if (bin === "claude") {
          claudeCalls += 1;
          return claudeReply;
        }
        return { code: 0, stdout: "", stderr: "" };
      },
    }),
    commands: [],
    notify: (t) => toasts.push(t),
    run: (name, args) => host.commands.push({ name, args }),
    spaces: () => [{ id: "space-1", name: "app", folder: "/srv/app", tabs: [] }],
  };
  sandbox.setHost(host);
  quotaMod.resetQuotaMemory();

  // 1. Local rewrite hits real Claude 2.1.358 rate limit -> falls back to raw AND records claude cooldown
  const first = await triage.executeDispatch({
    rawPrompt: draft,
    launchMode: "translate",
    spaceId: "space-1",
    spaceName: "app",
    folder: "/srv/app",
    jevEnabled: false,
    jevAvailable: false,
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
  });
  assert.equal(claudeCalls, 1);
  assert.equal(first.usedRewrite, false);
  assert.ok(quotaMod.activeRateLimitCooldown("claude"), "cooldown recorded after local 429");

  // 2. Immediate second launch skips claude rewrite CLI entirely (0 new claude calls, D36 preserved!)
  const second = await triage.executeDispatch({
    rawPrompt: draft,
    launchMode: "translate",
    spaceId: "space-1",
    spaceName: "app",
    folder: "/srv/app",
    jevEnabled: false,
    jevAvailable: false,
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
  });
  assert.equal(claudeCalls, 1, "cooling-down rewrite CLI was skipped without calling another company");
  assert.equal(second.usedRewrite, false);

  // 3. Clear cooldown, then test 529 overloaded -> MUST NOT set cooldown
  quotaMod.clearRateLimitCooldown("claude");
  claudeReply = {
    code: 1,
    stdout: JSON.stringify({ is_error: true, api_error_status: 529, result: "Overloaded" }),
    stderr: "",
  };
  await triage.executeDispatch({
    rawPrompt: draft,
    launchMode: "translate",
    spaceId: "space-1",
    spaceName: "app",
    folder: "/srv/app",
    jevEnabled: false,
    jevAvailable: false,
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
  });
  assert.equal(claudeCalls, 2);
  assert.equal(quotaMod.activeRateLimitCooldown("claude"), null, "529 overloaded must not set cooldown");

  // 4. Remote paired machine rate limit MUST NOT record local cooldown
  claudeReply = {
    code: 1,
    stdout: JSON.stringify({
      is_error: true,
      api_error_status: 429,
      result: "You've hit your session limit · resets 3pm",
    }),
    stderr: "",
  };
  await triage.executeDispatch({
    rawPrompt: draft,
    launchMode: "translate",
    machine: "studio-2",
    spaceId: null,
    createNewSpace: true,
    folder: "/srv/app",
    jevEnabled: false,
    jevAvailable: false,
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
  });
  assert.equal(
    quotaMod.activeRateLimitCooldown("claude"),
    null,
    "remote machine rate limit must not cool local machine",
  );

  // 5. P2-3 toast severity: low quota keeps toast level "success", while reserved/exhausted raises "warning"
  toasts.length = 0;
  await triage.executeDispatch({
    rawPrompt: "fix the typo in footer",
    launchMode: "raw",
    overrideHarness: "claude",
    spaceId: "space-1",
    spaceName: "app",
    folder: "/srv/app",
    jevEnabled: false,
    jevAvailable: false,
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    quota: {
      states: { claude: makeState("claude", "low", 0.08, { tightestUsedPct: 88 }) },
      autoSwitch: false,
      paceEffort: true,
    },
  });
  assert.equal(toasts.at(-1).level, "success", "low quota alone keeps toast level success");

  await triage.executeDispatch({
    rawPrompt: "fix the typo in footer",
    launchMode: "raw",
    overrideHarness: "claude",
    spaceId: "space-1",
    spaceName: "app",
    folder: "/srv/app",
    jevEnabled: false,
    jevAvailable: false,
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    quota: {
      states: { claude: makeState("claude", "reserved", 0, { tightestUsedPct: 90 }) },
      autoSwitch: false,
      paceEffort: true,
    },
  });
  assert.equal(toasts.at(-1).level, "warning", "reserved/exhausted quota raises warning toast");
});

// ---- Decision D104: the auto-switch is on from the start ----

const PROMPT = "fix the payment webhook retry bug";
const room = (usable = 0.6) => ["available", usable];
/** Routes PROMPT with the auto-switch on. `readings` maps an agent to makeState()'s arguments. */
function routed(readings, { quota = {}, ...more } = {}) {
  const states = new Map(Object.entries(readings).map(([id, reading]) => [id, makeState(id, ...reading)]));
  return routerLocal.routeLocally(more.prompt ?? PROMPT, {
    availableHarnesses: THREE_AGENTS,
    authMap: READY_AUTH,
    quota: { states, autoSwitch: true, paceEffort: true, ...quota },
    ...more,
  });
}
const PICKED = routerLocal.routeLocally(PROMPT, { availableHarnesses: THREE_AGENTS, authMap: READY_AUTH }).harness;
const [OTHER, THIRD] = ["claude", "codex", "antigravity"].filter((id) => id !== PICKED);
const stayed = (plan) => {
  assert.equal(plan.harness, PICKED);
  assert.equal(plan.quotaSwitchedFrom, null);
  assert.equal(plan.quotaStaySuggestion, null);
};

test("quota routing: an agent with room is never left for one with more room", () => {
  for (const status of ["available", "low", "unknown"]) {
    const plan = routed({ [PICKED]: [status, 0.05], [OTHER]: room(0.95), [THIRD]: room(0.9) });
    stayed(plan);
    assert.equal(plan.pickSources.harness, "builtin");
  }
});

test("quota routing: the auto-switch goes only to an agent known to be signed in and to have room", () => {
  for (const status of ["reserved", "exhausted"]) {
    const limited = { [PICKED]: [status, 0] };
    const plan = routed({ ...limited, [OTHER]: room() });
    assert.deepEqual([plan.harness, plan.quotaSwitchedFrom, plan.pickSources.harness], [OTHER, PICKED, "quota"]);
    assert.equal(routed({ ...limited, [OTHER]: ["low", 0.05] }).harness, OTHER, "near its limit is still room");

    // No reading, or one that says nothing: the agent stays, and the other one is offered.
    for (const readings of [limited, { ...limited, [OTHER]: ["unknown", 0] }]) {
      const unsure = routed(readings);
      stayed(unsure);
      assert.ok(unsure.quotaWarning);
      assert.ok(unsure.quotaSwitchSuggestion, "one click still switches");
    }
    for (const authMap of [
      { [PICKED]: { status: "ready" } },
      { [PICKED]: { status: "ready" }, [OTHER]: { status: "unknown" }, [THIRD]: { status: "unknown" } },
    ]) {
      stayed(routed({ ...limited, [OTHER]: room(), [THIRD]: room() }, { authMap }));
    }
  }
});

const STALE = [
  ["a second over the hour", { ageSec: 3601 }],
  ["20 hours old", { ageSec: 20 * 3600 }],
  ["kept after a check that failed", { ageSec: 60, kept: true, failureCode: "no_response" }],
  ["kept", { ageSec: 60, kept: true }],
  ["from a failed check", { ageSec: 60, failureCode: "no_response" }],
  ["of no known age", { ageSec: null }],
  ["from the future", { ageSec: -1 }],
];

test("quota routing: a reading moves a launch for an hour, and is good for a click after that", () => {
  const limited = { [PICKED]: ["reserved", 0] };
  for (const ageSec of [0, 5, 3600]) {
    assert.equal(routed({ ...limited, [OTHER]: ["available", 0.6, { ageSec }] }).harness, OTHER, `${ageSec} s old`);
  }
  for (const [what, more] of STALE) {
    for (const status of ["available", "low"]) {
      const plan = routed({ ...limited, [OTHER]: [status, 0.6, more], [THIRD]: ["exhausted", 0] });
      stayed(plan);
      assert.ok(plan.quotaWarning, what);
      assert.equal(plan.quotaSwitchSuggestion?.harness, OTHER, `${what}: one click still switches`);
    }
  }
  const old = { ageSec: 25 * 3600 };
  stayed(routed({ ...limited, [OTHER]: ["unknown", 0, old], [THIRD]: ["unknown", 0, old] }));
  // The limited side needs no fresh reading: a limit holds until its reset.
  const limitedLongAgo = { [PICKED]: ["reserved", 0, { ageSec: 20 * 3600, kept: true }] };
  assert.equal(routed({ ...limitedLongAgo, [OTHER]: room() }).harness, OTHER);
});

test("quota routing: with every agent limited, an old reading does not say who is free again sooner", () => {
  const at = (minutes, more) => ["exhausted", 0, { roomAtMs: NOW_MS + minutes * 60000, ...more }];
  for (const [what, more] of STALE) {
    const readings = { [PICKED]: at(60), [OTHER]: at(30, more), [THIRD]: at(90) };
    stayed(routed(readings));
    const cooling = routed({ ...readings, [OTHER]: at(30, { ...more, coolingDown: true }) });
    assert.equal(cooling.harness, OTHER, `${what}: when a cooldown ends is known all the same`);
  }
});

test("quota routing: with every agent limited, only a reset known to be sooner is worth a switch", () => {
  const at = (minutes) => ["exhausted", 0, { roomAtMs: minutes === null ? null : NOW_MS + minutes * 60000 }];
  const all = (mine, other, third) => routed({ [PICKED]: at(mine), [OTHER]: at(other), [THIRD]: at(third) });
  const sooner = all(60, 30, 90);
  assert.deepEqual([sooner.harness, sooner.quotaSwitchedFrom], [OTHER, PICKED]);
  assert.match(sooner.rationale, /resets sooner/);
  assert.equal(all(60, 30, 10).harness, THIRD, "the soonest of them");
  assert.equal(all(null, null, 90).harness, THIRD, "a known time is sooner than an unknown one");
  stayed(all(60, 60, 60));
  stayed(all(60, null, null));
  stayed(all(null, null, null));
  stayed(all(10, 30, 60));
  // Where the sign-in is not known, a sooner reset does not count.
  stayed(
    routed(
      { [PICKED]: at(60), [OTHER]: at(5), [THIRD]: at(70) },
      { authMap: { ...READY_AUTH, [OTHER]: { status: "unknown" } } },
    ),
  );
});

test("quota routing: after a switch the way back is offered, with why, and at no other time", () => {
  for (const [reading, reason] of [
    [["reserved", 0], "at reserve"],
    [["exhausted", 0], "at quota limit"],
    [["exhausted", 0, { coolingDown: true }], "cooling down"],
  ]) {
    const readings = { [PICKED]: reading, [OTHER]: room() };
    assert.deepEqual(routed(readings).quotaStaySuggestion, { harness: PICKED, reason });
    const off = routed(readings, { quota: { autoSwitch: false } });
    stayed(off);
    assert.ok(off.quotaSwitchSuggestion);
    const frozen = quotaCore.freezeQuotaVerdict(routed(readings));
    assert.equal(routed(readings, { quota: { frozenVerdict: frozen } }).quotaStaySuggestion, null);
  }
});

test("quota routing: an agent kept for one launch stays, warned about, and touches no habit", () => {
  const later = ["exhausted", 0, { roomAtMs: NOW_MS + 7200000 }];
  const sooner = ["exhausted", 0, { roomAtMs: NOW_MS + 60000 }];
  for (const readings of [
    { [PICKED]: ["reserved", 0], [OTHER]: room() },
    { [PICKED]: later, [OTHER]: sooner, [THIRD]: sooner },
  ]) {
    assert.notEqual(routed(readings).harness, PICKED);
    const kept = routed(readings, { quota: { stayHarness: PICKED } });
    stayed(kept);
    assert.equal(kept.pickSources.harness, "quota");
    assert.ok(kept.quotaWarning);
    assert.equal(kept.quotaSwitchSuggestion, null, "the question was just answered");
    assert.equal(routed(readings, { quota: { stayHarness: PICKED, autoSwitch: false } }).pickSources.harness, "quota");
    const habit = routed(readings, { quota: { stayHarness: PICKED }, learned: { habit: { harness: PICKED } } });
    assert.deepEqual([habit.harness, habit.pickSources.harness], [PICKED, "quota"]);
  }
});

test("quota routing: keeping an agent never picks it, and ends when it has room again", () => {
  const readings = { [PICKED]: room(), [OTHER]: ["exhausted", 0], [THIRD]: room() };
  const plan = routed(readings, { quota: { stayHarness: OTHER } });
  assert.deepEqual([plan.harness, plan.pickSources.harness], [PICKED, "builtin"]);
  const roomy = routed(readings, { quota: { stayHarness: PICKED } });
  assert.equal(roomy.pickSources.harness, "builtin");
  // Another agent's name does not hold back a switch.
  const limited = { [PICKED]: ["exhausted", 0], [OTHER]: room() };
  assert.equal(routed(limited, { quota: { stayHarness: THIRD } }).harness, OTHER);
  // A pick by hand is a pick by hand, kept or not.
  const hand = routed(limited, { quota: { stayHarness: PICKED }, overrides: { overrideHarness: PICKED } });
  assert.equal(hand.pickSources.harness, "hand");
});

test("quota routing: a saved habit is switched away from too, for one launch", () => {
  const plan = routed({ [OTHER]: ["exhausted", 0], [PICKED]: room() }, { learned: { habit: { harness: OTHER } } });
  assert.deepEqual([plan.harness, plan.pickSources.harness, plan.quotaSwitchedFrom], [PICKED, "quota", OTHER]);
});

// ---- The agent that does the rewrite ----

const spec = (harness) => ({ candidates: [harness, "codex"], pinned: false });

test("the rewrite is held back only at the reserve or the limit of an agent nobody named for it", () => {
  const { checkTranslatorQuotaLimit } = quotaCore;
  const check = (reading, more = {}) =>
    checkTranslatorQuotaLimit({
      translatorSpec: spec("claude"),
      quotaStates: { claude: makeState("claude", ...reading), codex: makeState("codex", "exhausted", 0) },
      ...more,
    });
  assert.deepEqual(check(["reserved", 0]), { harness: "claude", reason: "Claude Code is at your quota reserve" });
  assert.deepEqual(check(["exhausted", 0]), { harness: "claude", reason: "Claude Code is at its quota limit" });
  for (const status of ["available", "low", "unknown"]) assert.equal(check([status, 0.1]), null, status);
  for (const slots of [null, {}, { translator: "auto" }, { translator: null }]) {
    assert.ok(check(["exhausted", 0], { slots }), JSON.stringify(slots));
  }
  assert.equal(check(["exhausted", 0], { slots: { translator: "claude" } }), null, "named in Settings");
  for (const nothing of [
    { translatorSpec: null },
    { translatorSpec: { candidates: [] } },
    { quotaStates: null },
    { quotaStates: {} },
  ]) {
    assert.equal(check(["exhausted", 0], nothing), null, JSON.stringify(nothing));
  }
  const states = new Map([["claude", makeState("claude", "exhausted", 0)]]);
  assert.ok(check(["available", 1], { quotaStates: states }), "a Map is read as well");
});

test("the frozen verdict carries the rewrite's limit only when there is one", () => {
  const plan = { harness: "codex" };
  const limited = { harness: "claude", reason: "x" };
  assert.deepEqual(quotaCore.freezeQuotaVerdict(plan, limited).translatorLimited, limited);
  assert.equal("translatorLimited" in quotaCore.freezeQuotaVerdict(plan), false);
  assert.equal(quotaCore.freezeQuotaVerdict(null, limited), null);
});

const LONG_DRAFT =
  "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";
/** A launch with these readings; `asked` has each call that asked an agent for the rewrite. */
async function rewritten(readings, { frozenVerdict, ...more } = {}) {
  const asked = [];
  const states = new Map(Object.entries(readings).map(([id, reading]) => [id, makeState(id, ...reading)]));
  const result = await rewritePipeline.runLaunchPipeline(
    {
      rawPrompt: LONG_DRAFT,
      launchMode: "translate",
      jevEnabled: false,
      jevAvailable: false,
      availableHarnesses: THREE_AGENTS,
      authMap: READY_AUTH,
      quota: { states, autoSwitch: true, paceEffort: true, ...(frozenVerdict ? { frozenVerdict } : {}) },
      ...more,
    },
    {
      callTranslator: async (call) => {
        asked.push(call);
        return { ok: true, structured: { title: "Checkout", rewritten_prompt: "Fix checkout.", workstreams: [] } };
      },
      now: () => NOW_MS,
    },
  );
  return { asked, result };
}
const sentAsTyped = ({ asked, result }, reason) => {
  assert.deepEqual(asked, [], "no agent was asked, of this company or another");
  assert.equal(result.usedRewrite, false);
  assert.match(result.rewriteFailure, reason);
  assert.ok(result.finalPrompt.includes(LONG_DRAFT));
};

test("a rewrite whose agent is limited is left out, and the text goes as typed", async () => {
  for (const [status, words] of [
    ["reserved", /^Claude Code is at your quota reserve$/],
    ["exhausted", /^Claude Code is at its quota limit$/],
  ]) {
    sentAsTyped(await rewritten({ claude: [status, 0], codex: room(), antigravity: room() }), words);
  }
});

test("a rewrite is made when its agent has room, even if the task's own agent has none", async () => {
  const { asked, result } = await rewritten({ claude: room(), codex: ["exhausted", 0], antigravity: room() });
  assert.equal(asked.length, 1);
  assert.equal(result.usedRewrite, true);
});

test("a rewrite agent named in Settings is asked at its limit too", async () => {
  const { asked, result } = await rewritten(
    { claude: ["exhausted", 0], codex: room(), antigravity: room() },
    { slots: { ...discoveryCore.DEFAULT_SLOTS, translator: "claude:sonnet" } },
  );
  assert.equal(asked.length, 1);
  assert.equal(result.usedRewrite, true);
});

test("what was settled at Enter about the rewrite holds, for the agent it was settled for", async () => {
  const verdict = { frozen: true, harness: "codex", harnessSource: "builtin", status: "available" };
  const reason = "Claude Code is at your quota reserve";
  const readings = { claude: room(), codex: room(), antigravity: room() };
  const held = { ...verdict, translatorLimited: { harness: "claude", reason } };
  sentAsTyped(await rewritten(readings, { frozenVerdict: held }), /^Claude Code is at your quota reserve/);
  const another = { ...verdict, translatorLimited: { harness: "codex", reason: "x" } };
  assert.equal((await rewritten(readings, { frozenVerdict: another })).asked.length, 1);
  // Settled as fine at Enter: a reading that came in later stops nothing.
  const late = { ...readings, claude: ["exhausted", 0] };
  assert.equal((await rewritten(late, { frozenVerdict: verdict })).asked.length, 1);
  // The same for one that was named in Settings.
  const slots = { ...discoveryCore.DEFAULT_SLOTS, translator: "claude:sonnet" };
  assert.equal((await rewritten(readings, { frozenVerdict: held, slots })).asked.length, 1);
});
