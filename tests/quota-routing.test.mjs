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
  { roomAtMs = NOW_MS + 3600000, resetsInMin = 60, tightestUsedPct = 20, badge = "", coolingDown = false } = {},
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
    ageSec: 5,
    coolingDown,
    failureCode: null,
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
