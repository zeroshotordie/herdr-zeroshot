import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const rewriteCore = await importMod("rewrite-core.js");
const pipeline = await importMod("rewrite-pipeline.js");
const local = await importMod("router-local.js");

test("dynamicFence adapts cleanly to prompts containing triple backticks", () => {
  const raw = 'Keep this exact JSON:\n```json\n{"ok": true}\n```\nThanks';
  const block = rewriteCore.buildVerbatimBlock(raw);
  assert.equal(block.includes("````text\n"), true);
  assert.equal(block.includes(raw), true);
});

test("Raw mode (and legacy 'direct' alias) finishes immediately with zero translator calls", async () => {
  let calls = 0;
  for (const mode of ["raw", "direct"]) {
    const res = await pipeline.runLaunchPipeline(
      {
        rawPrompt: "Add dark mode contrast check to the settings view",
        launchMode: mode,
        jevAvailable: false,
        attachments: ["/tmp/mock.png"],
        hasImages: true,
      },
      {
        callTranslator: async () => {
          calls += 1;
          return { ok: true, structured: { title: "X", rewritten_prompt: "Y", workstreams: [] } };
        },
      },
    );
    assert.equal(res.launchMode, "raw");
    assert.equal(res.plan.tier, "local");
    assert.equal(res.usedRewrite, false);
    assert.equal(res.finalPrompt.includes("Add dark mode contrast check"), true);
    assert.equal(res.finalPrompt.includes("/tmp/mock.png"), true);
  }
  assert.equal(calls, 0);
});

test("Flipped Translate -> Route pipeline runs Flagship Translator FIRST, then routes using BOTH raw + rewritten brief", async () => {
  const order = [];
  const receivedJevArgs = [];

  const messyDump =
    "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";

  const res = await pipeline.runLaunchPipeline(
    {
      rawPrompt: messyDump,
      launchMode: "translate",
      translatorEffort: "medium",
      jevAvailable: true,
      cachedJev: {
        latencyMs: 90,
        answers: {
          needs_prompt_translation: { noul: 0.91 },
          scope_size: { score: 1.8 },
          reasoning_depth: { score: 1.5 },
          is_technical_task: { noul: 0.95 },
        },
      },
    },
    {
      callTranslator: async ({ translatorSpec }) => {
        order.push("translate");
        assert.equal(translatorSpec.effort, "medium");
        return {
          ok: true,
          provider: "claude",
          model: "opus",
          structured: {
            title: "Optimize checkout coupons & mobile UI",
            rewritten_prompt:
              "Profile coupon loading latency on checkout, fix mobile layout spacing, and add regression tests.",
            workstreams: [],
          },
        };
      },
      queryRoutingJev: async (rawPrompt, opts) => {
        order.push("final_route_jev");
        receivedJevArgs.push({ rawPrompt, rewrittenBrief: opts.rewrittenBrief });
        return {
          latencyMs: 112,
          answers: {
            is_technical_task: { noul: 0.98 },
            involves_ui_frontend: { noul: 0.88 },
            involves_testing_verification: { noul: 0.82 },
            scope_size: { score: 1.9 },
            reasoning_depth: { score: 1.6 },
          },
        };
      },
    },
  );

  assert.deepEqual(order, ["translate", "final_route_jev"]);
  assert.equal(receivedJevArgs.length, 1);
  assert.equal(receivedJevArgs[0].rawPrompt, messyDump);
  assert.equal(receivedJevArgs[0].rewrittenBrief.includes("Profile coupon loading latency"), true);
  assert.equal(res.usedRewrite, true);
  assert.equal(res.plan.postTranslation, true);
  assert.equal(res.tabTitle, "Optimize checkout coupons & mobile UI");
  assert.equal(res.finalPrompt.includes("Original Request (Verbatim)"), true);
  assert.equal(res.finalPrompt.includes(messyDump), true);
});

test("Translation pre-gate automatically bypasses tiny fixes, pasted stack traces, and structured specs", async () => {
  let calls = 0;
  const mockTranslator = async () => {
    calls += 1;
    return { ok: true, structured: { title: "Should not run", rewritten_prompt: "Nope", workstreams: [] } };
  };

  const cases = [
    "fix typo in README header",
    "TypeError: Cannot read properties of undefined (reading 'id')\n    at renderCard (src/ui/card.ts:42:11)\n    at Array.map (<anonymous>)",
    "## Fix Auth Header\n- [ ] Update `src/auth.ts` to reject expired JWTs\n- [ ] Add unit test in `tests/auth.test.mjs`",
  ];

  for (const prompt of cases) {
    const res = await pipeline.runLaunchPipeline(
      { rawPrompt: prompt, launchMode: "translate", jevAvailable: false },
      { callTranslator: mockTranslator },
    );
    assert.equal(res.usedRewrite, false, `Expected bypass for: ${prompt.slice(0, 40)}`);
    assert.equal(res.translationBypassed, true);
    assert.equal(
      res.stages.some((s) => s.stage === "translation_gate" && s.status === "bypassed_crisp"),
      true,
    );
  }
  assert.equal(calls, 0);

  // Also honors Jev's `needs_prompt_translation < 0.55` bypass!
  const jevBypass = await pipeline.runLaunchPipeline(
    {
      rawPrompt:
        "Update the retry backoff constant from 200ms to 400ms in client retries and verify existing tests pass",
      launchMode: "translate",
      jevAvailable: true,
      cachedJev: {
        latencyMs: 95,
        answers: {
          needs_prompt_translation: { noul: 0.14 },
          scope_size: { score: 0.9 },
          reasoning_depth: { score: 0.7 },
          is_technical_task: { noul: 0.95 },
        },
      },
    },
    { callTranslator: mockTranslator },
  );
  assert.equal(jevBypass.translationBypassed, true);
  assert.equal(calls, 0);
});

test("Anti-inflation guard keeps the local router's post-translation scope anchored to raw prompt", () => {
  const smallRaw = "fix the login button alignment on narrow screens";
  const inflatedBrief =
    "## Architecture & Full-Stack Verification Plan\n1. Redesign frontend responsive system\n2. Audit backend session endpoints\n3. Build comprehensive E2E Playwright harness across multiple subsystems in parallel";
  const plan = local.routeLocally(smallRaw, { rewrittenBrief: inflatedBrief });
  assert.notEqual(plan.mode, "team_lead");
  assert.equal(plan.signals.scope < 1.8, true);
});

test("Cancellation guard aborts cleanly before launch when user clicks Raw bypass", async () => {
  let cancelled = false;
  const res = await pipeline.runLaunchPipeline(
    {
      rawPrompt: "Figure out from first principles how to redesign our entire offline sync architecture cleanly",
      launchMode: "translate",
      jevAvailable: false,
    },
    {
      isCancelled: () => cancelled,
      callTranslator: async () => {
        cancelled = true; // User clicked Raw while translator was running!
        return { ok: true, structured: { title: "Sync", rewritten_prompt: "Brief", workstreams: [] } };
      },
    },
  );
  assert.equal(res.cancelled, true);
});

test("Manual overrides locked across harness/model/effort skip redundant post-translation Jev route call", async () => {
  let jevRouteCalls = 0;
  const res = await pipeline.runLaunchPipeline(
    {
      rawPrompt:
        "Rethink the entire onboarding flow from first principles so users get started faster with fewer clicks",
      launchMode: "translate",
      overrideHarness: "claude",
      overrideModel: "opus",
      overrideEffort: "high",
      jevAvailable: true,
      cachedJev: {
        latencyMs: 80,
        answers: {
          needs_prompt_translation: { noul: 0.92 },
          scope_size: { score: 1.9 },
          reasoning_depth: { score: 1.6 },
        },
      },
    },
    {
      callTranslator: async () => ({
        ok: true,
        provider: "claude",
        structured: { title: "Streamline onboarding", rewritten_prompt: "Redesign onboarding flow.", workstreams: [] },
      }),
      queryRoutingJev: async () => {
        jevRouteCalls += 1;
        return { latencyMs: 100, answers: {} };
      },
    },
  );
  assert.equal(jevRouteCalls, 0);
  assert.equal(res.usedRewrite, true);
  assert.equal(res.plan.harness, "claude");
  assert.equal(res.plan.model.id, "opus");
  assert.equal(res.plan.effort, "high");
});

test("Jev QA mode (and legacy 'jev_deep') skips Revision when clean, and revises when critical findings occur", async () => {
  const cleanInterrogation = {
    latencyMs: 110,
    answers: {
      drops_user_details: { noul: 0.05 },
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

  let callsClean = 0;
  const resClean = await pipeline.runLaunchPipeline(
    {
      rawPrompt: "Rethink and implement streaming CSV export with formula-injection protection and unit tests",
      launchMode: "jev_qa",
      jevAvailable: true,
    },
    {
      queryRoutingJev: async () => ({
        latencyMs: 120,
        answers: {
          needs_prompt_translation: { noul: 0.88 },
          scope_size: { score: 1.8 },
          reasoning_depth: { score: 1.5 },
          is_technical_task: { noul: 0.95 },
        },
      }),
      queryInterrogationJev: async () => cleanInterrogation,
      callTranslator: async () => {
        callsClean += 1;
        return {
          ok: true,
          provider: "claude",
          structured: { title: "Streaming CSV export", rewritten_prompt: "Clean brief", workstreams: [] },
        };
      },
    },
  );
  assert.equal(callsClean, 1); // Draft only; revision skipped!
  assert.equal(
    resClean.stages.some((s) => s.stage === "revision" && s.status === "passed_clean"),
    true,
  );

  let callsFlawed = 0;
  const resFlawed = await pipeline.runLaunchPipeline(
    {
      rawPrompt: "Rethink and implement streaming CSV export with formula-injection protection and unit tests",
      launchMode: "jev_deep", // legacy alias still supported
      jevAvailable: true,
    },
    {
      queryRoutingJev: async () => ({
        latencyMs: 120,
        answers: {
          needs_prompt_translation: { noul: 0.88 },
          scope_size: { score: 1.8 },
          reasoning_depth: { score: 1.5 },
          is_technical_task: { noul: 0.95 },
        },
      }),
      queryInterrogationJev: async () => ({
        ...cleanInterrogation,
        answers: { ...cleanInterrogation.answers, drops_user_details: { noul: 0.91 } },
      }),
      callTranslator: async ({ stage }) => {
        callsFlawed += 1;
        return {
          ok: true,
          provider: "claude",
          structured: {
            title: "Streaming CSV export",
            rewritten_prompt: stage === "revision" ? "Fixed brief with formula protection." : "Initial draft",
            workstreams: [],
          },
        };
      },
    },
  );
  assert.equal(callsFlawed, 2);
  assert.equal(resFlawed.finalPrompt.includes("Fixed brief with formula protection."), true);
});

test("Pipeline falls back to the local router and scrubs secrets if Jev errors", async () => {
  const res = await pipeline.runLaunchPipeline(
    {
      rawPrompt: "Debug websocket reconnect backoff in the sync client",
      launchMode: "raw",
      jevAvailable: true,
    },
    {
      queryRoutingJev: async () => {
        throw new Error("HTTP 401 Authorization: Bearer ts_supersecret123456");
      },
    },
  );
  assert.equal(res.plan.tier, "local");
  assert.equal(res.plan.degradedFromJev, true);
  assert.equal(res.plan.degradedReason.includes("ts_supersecret123456"), false);
  assert.equal(res.plan.degradedReason.includes("[REDACTED]"), true);
});

test("buildInterrogationPayload, buildTranslatorUserPayload & buildRevisionUserPayload strip secrets and home paths", () => {
  const macFile = ["", "Users", "alice", "work", "shot.png"].join("/");
  const linuxFile = ["", "home", "bob", "work", "spec.md"].join("/");

  const transPrompt = rewriteCore.buildTranslatorUserPayload(
    `Inspect ${macFile} using token=secret999 and fix layout`,
    { spaceName: linuxFile, attachments: [macFile, linuxFile] },
  );
  assert.equal(transPrompt.includes(macFile), false);
  assert.equal(transPrompt.includes(linuxFile), false);
  assert.equal(transPrompt.includes("secret999"), false);
  assert.equal(transPrompt.includes("shot.png, spec.md"), true);

  const req = rewriteCore.buildInterrogationPayload(
    `Check ${macFile} with Bearer abcdef123456 and ts_leak123456789`,
    {
      title: `Fix ${linuxFile}`,
      rewritten_prompt: `Use sk-leak123456789 on ${macFile}`,
      workstreams: [`Worker owns ${linuxFile}`],
    },
    { mode: "single" },
  );
  const serialized = JSON.stringify(req.payload);
  assert.equal(serialized.includes("ts_leak123456789"), false);
  assert.equal(serialized.includes("sk-leak123456789"), false);
  assert.equal(serialized.includes("abcdef123456"), false);
  assert.equal(serialized.includes(macFile), false);
  assert.equal(serialized.includes(linuxFile), false);
  assert.equal(serialized.includes("~/work/shot.png"), true);
  assert.equal(serialized.includes("~/work/spec.md"), true);

  // Local final prompt still carries the real local attachment paths for the local coding agent.
  const localFinal = rewriteCore.assembleFinalPrompt({ mode: "single" }, null, "Inspect screenshot", {
    usedRewrite: false,
    attachments: [macFile],
  });
  assert.equal(localFinal.includes(macFile), true);
});

test("collapseHomePaths covers non-ASCII names, Windows profiles with spaces, /root, and the registered home", () => {
  const S = "/";
  const B = "\\";
  const nonAscii = [`${S}Users`, "zoë", "proj", "a.png"].join(S);
  const winSpaced = ["C:", "Users", "Jane Doe", "Desktop", "a.txt"].join(B);
  const winForward = ["C:", "Users", "zoë", "a"].join(S);
  const rootPath = [`${S}root`, ".ssh", "id"].join(S);

  assert.equal(rewriteCore.collapseHomePaths(`see ${nonAscii} now`), "see ~/proj/a.png now");
  assert.equal(rewriteCore.collapseHomePaths(winSpaced), `~${B}Desktop${B}a.txt`);
  assert.equal(rewriteCore.collapseHomePaths(winForward), "~/a");
  assert.equal(rewriteCore.collapseHomePaths(rootPath), "~/.ssh/id");

  const oddHome = [`${S}Volumes`, "Data Disk", "me"].join(S);
  rewriteCore.registerHomePath(oddHome);
  try {
    assert.equal(rewriteCore.collapseHomePaths(`${oddHome}/proj and ${oddHome}ow`), `~/proj and ${oddHome}ow`);
    const draft = rewriteCore.buildTranslatorUserPayload(`Read ${oddHome}/notes.md with token=abc123secret`, {
      spaceName: `${oddHome}/proj`,
      attachments: [`${oddHome}/notes.md`],
    });
    assert.equal(draft.includes(oddHome), false);
    assert.equal(draft.includes("abc123secret"), false);
  } finally {
    rewriteCore.registerHomePath("");
  }

  rewriteCore.registerHomePath(S);
  assert.equal(rewriteCore.collapseHomePaths("/a/b"), "/a/b");
  rewriteCore.registerHomePath("");
});

test("buildInterrogationPayload sends at most what the scrubber reads, and says when the entry was longer", () => {
  const draft = { title: "Long spec", rewritten_prompt: "Concise brief", workstreams: [] };
  const short = rewriteCore.buildInterrogationPayload("fix the coupon box on small phones", draft, { mode: "single" });
  assert.equal(short.truncated, false);
  assert.equal(short.useLongContext, false);
  assert.equal(short.payload.state.raw_entry, "fix the coupon box on small phones");

  const massivePrompt = `START_MARKER\n${"an ordinary line of text\n".repeat(8000)}END_MARKER`;
  const big = rewriteCore.buildInterrogationPayload(massivePrompt, draft, { mode: "single" });
  assert.equal(big.truncated, true);
  assert.ok(big.payload.state.raw_entry.length <= rewriteCore.SCRUB_MAX_CHARS);
  assert.ok(big.payload.state.raw_entry.startsWith("START_MARKER\n"));
  assert.ok(!big.payload.state.raw_entry.includes("END_MARKER"), "the end of an over-long entry is not sent");
  assert.equal(big.useLongContext, false);

  // The long-context flag follows the size of what is sent: the entry, the brief and its workstreams.
  const longLine = "an ordinary line of text\n".repeat(600);
  const wide = rewriteCore.buildInterrogationPayload(
    longLine,
    { title: "Long spec", rewritten_prompt: longLine, workstreams: [longLine] },
    { mode: "single" },
  );
  assert.equal(wide.truncated, false);
  assert.equal(wide.useLongContext, true);
});

test("parseJsonLoose and extractStructured handle noisy stdout, wrapped envelopes, and malformed inputs", () => {
  const direct = rewriteCore.parseJsonLoose('{"title":"Fix","rewritten_prompt":"Body","workstreams":[]}');
  assert.equal(direct.title, "Fix");

  const noisy = rewriteCore.parseJsonLoose(
    'Loading plugins...\n{"structured_output":{"title":"A","rewritten_prompt":"B","workstreams":[]}}',
  );
  assert.equal(rewriteCore.extractStructured(noisy).rewritten_prompt, "B");

  const nestedResult = rewriteCore.extractStructured({
    result: 'Here is the JSON:\n{"title":"C","rewritten_prompt":"D","workstreams":["s1"]}',
  });
  assert.equal(nestedResult.title, "C");
  assert.deepEqual(nestedResult.workstreams, ["s1"]);

  const nestedResp = rewriteCore.extractStructured({
    response: '{"title":"E","rewritten_prompt":"F","workstreams":[]}',
  });
  assert.equal(nestedResp.rewritten_prompt, "F");

  assert.equal(rewriteCore.parseJsonLoose(""), null);
  assert.equal(rewriteCore.parseJsonLoose("not json at all"), null);
  assert.equal(rewriteCore.extractStructured(null), null);
  assert.equal(rewriteCore.extractStructured({ title: "No body" }), null);
});

test("Team Lead launches ground in Herdr hc --skill, live ready fleet, bounded nesting, and conditional Jev Decision Layer", async () => {
  const { resolveAvailableHarnesses } = await importMod("catalog.js");
  const installed = resolveAvailableHarnesses([
    { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
    { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
    { key: "codex", name: "Codex", run: ["codex", "--no-daemon"], installed: true },
  ]);

  const multiTrackPrompt =
    "Build the new billing system in parallel across frontend UI components, backend SQL migrations + API endpoints, and full E2E verification tests:\n1. Postgres schema & webhook API\n2. React checkout modal UI\n3. Playwright E2E test suite";

  // 1. Jev active + Codex confirmed signed out -> fleet excludes Codex, includes Claude & Antigravity, includes Jev stage layer + remote --on!
  const withJev = await pipeline.runLaunchPipeline(
    {
      rawPrompt: multiTrackPrompt,
      launchMode: "raw",
      jevAvailable: true,
      jevEnabled: true,
      machine: "build-box",
      availableHarnesses: installed,
      authMap: {
        claude: { status: "ready" },
        antigravity: { status: "ready" },
        codex: { status: "signed_out" },
      },
    },
    {
      queryRoutingJev: async () => ({
        latencyMs: 95,
        answers: {
          is_technical_task: { noul: 0.99 },
          involves_backend_systems: { noul: 0.92 },
          involves_ui_frontend: { noul: 0.88 },
          involves_testing_verification: { noul: 0.85 },
          is_parallel_multi_track: { noul: 0.95 },
          scope_size: { score: 2.8 },
          reasoning_depth: { score: 2.4 },
        },
      }),
    },
  );
  assert.equal(withJev.plan.mode, "team_lead");
  assert.equal(withJev.finalPrompt.includes("hc --skill"), true);
  assert.equal(withJev.finalPrompt.includes("hc templates"), true);
  assert.equal(withJev.finalPrompt.includes("hc run --bg --on build-box"), true);
  assert.equal(withJev.finalPrompt.includes("hc wait --children all"), true);
  assert.equal(withJev.finalPrompt.includes("hc send $HC_TERMINAL_ID"), true);
  assert.equal(withJev.finalPrompt.includes("hc kill <t>; hc rm <t>"), true);
  assert.equal(withJev.finalPrompt.includes("max depth 2"), true);
  assert.equal(withJev.finalPrompt.includes("codex"), false, "Signed-out Codex must NOT appear in ready fleet");
  assert.equal(withJev.finalPrompt.includes("Jev Decision Layer"), true);
  assert.equal(withJev.finalPrompt.includes("applicability `noul`"), true);
  assert.equal(withJev.finalPrompt.includes("0.4–0.6"), true);

  // 1b. When all 3 frontiers are ready, Codex also surfaces cleanly in Ready fleet.
  const allThree = await pipeline.runLaunchPipeline({
    rawPrompt: multiTrackPrompt,
    launchMode: "raw",
    jevAvailable: false,
    availableHarnesses: installed,
    authMap: {
      claude: { status: "ready" },
      antigravity: { status: "ready" },
      codex: { status: "ready" },
    },
  });
  assert.equal(allThree.finalPrompt.includes("Codex: `codex --no-daemon"), true);

  // 2. Local router (no Jev key) -> still grounds in Herdr hc --skill + ready fleet, cleanly OMITS Jev API stage block!
  const localOnly = await pipeline.runLaunchPipeline({
    rawPrompt: multiTrackPrompt,
    launchMode: "raw",
    jevAvailable: false,
    availableHarnesses: installed.slice(0, 1), // Claude only
  });
  assert.equal(localOnly.plan.mode, "team_lead");
  assert.equal(localOnly.finalPrompt.includes("hc --skill"), true);
  assert.equal(localOnly.finalPrompt.includes("claude --model opus --effort high"), true);
  assert.equal(localOnly.finalPrompt.includes("Jev Decision Layer"), false);
  assert.equal(
    localOnly.finalPrompt.includes("cross-model review"),
    false,
    "Single harness should not suggest cross-model review",
  );

  // 3. Single-agent task stays zero-bloat (no orchestration boilerplate injected).
  const singleTask = await pipeline.runLaunchPipeline({
    rawPrompt: "fix typo in README header",
    launchMode: "raw",
    jevAvailable: true,
    availableHarnesses: installed,
  });
  assert.equal(singleTask.plan.mode, "single");
  assert.equal(singleTask.finalPrompt.includes("hc --skill"), false);
  assert.equal(singleTask.finalPrompt.includes("Jev Decision Layer"), false);
});

test("Orchestrator launches include hc --skill helper grounding and conditional Jev Decision Layer", async () => {
  const { resolveAvailableHarnesses } = await importMod("catalog.js");
  const installed = resolveAvailableHarnesses([
    { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
    { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
  ]);

  const orchWithJev = await pipeline.runLaunchPipeline(
    {
      rawPrompt: "Migrate the database schema in ordered dependent stages and verify zero downtime",
      launchMode: "raw",
      jevAvailable: true,
      jevEnabled: true,
      availableHarnesses: installed,
    },
    {
      queryRoutingJev: async () => ({
        latencyMs: 90,
        answers: {
          is_technical_task: { noul: 0.98 },
          involves_backend_systems: { noul: 0.92 },
          benefits_from_plan_execute_loop: { noul: 0.93 },
          is_parallel_multi_track: { noul: 0.1 },
          has_high_ambiguity: { noul: 0.6 },
          scope_size: { score: 2.3 },
          reasoning_depth: { score: 2.1 },
        },
      }),
    },
  );
  assert.equal(orchWithJev.plan.mode, "orchestrator");
  assert.equal(orchWithJev.finalPrompt.includes("Planner -> Executor"), true);
  assert.equal(orchWithJev.finalPrompt.includes("hc --skill"), true);
  assert.equal(orchWithJev.finalPrompt.includes("Jev Decision Layer"), true);
});

// D9. A launch request that does not say the Jev switch is on means off: the launched agent is not
// told to lean on a cloud check the person never turned on, whatever was found on the machine.
test("with the Jev switch missing, an orchestrator's prompt does not offer the Jev Decision Layer", async () => {
  const { resolveAvailableHarnesses } = await importMod("catalog.js");

  const res = await pipeline.runLaunchPipeline(
    {
      rawPrompt: "Migrate the database schema in ordered dependent stages and verify zero downtime",
      launchMode: "raw",
      jevAvailable: true,
      availableHarnesses: resolveAvailableHarnesses([
        { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
        { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
      ]),
    },
    {
      queryRoutingJev: async () => ({
        latencyMs: 90,
        answers: {
          is_technical_task: { noul: 0.98 },
          benefits_from_plan_execute_loop: { noul: 0.93 },
          is_parallel_multi_track: { noul: 0.1 },
          scope_size: { score: 2.3 },
          reasoning_depth: { score: 2.1 },
        },
      }),
    },
  );

  assert.equal(res.plan.mode, "orchestrator");
  assert.equal(res.finalPrompt.includes("Jev Decision Layer"), false);
});

test("Stage 1 Flagship Translator receives Herdr hc orchestration + conditional Jev context without leaking hostnames", async () => {
  const { resolveAvailableHarnesses } = await importMod("catalog.js");
  const installed = resolveAvailableHarnesses([
    { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
    { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
    { key: "codex", name: "Codex", run: ["codex", "--no-daemon"], installed: true },
  ]);

  let capturedSystem = "";
  let capturedPayload = "";
  const seed =
    "audit all 40 pages on our site for broken links and mobile spacing bugs, then split the CSS fixes and regression tests cleanly across tracks";

  await pipeline.runLaunchPipeline(
    {
      rawPrompt: seed,
      launchMode: "translate",
      jevAvailable: true,
      jevEnabled: true,
      machine: "private-remote-host",
      availableHarnesses: installed,
      authMap: {
        claude: { status: "ready" },
        antigravity: { status: "ready" },
        codex: { status: "signed_out" },
      },
      cachedJev: {
        latencyMs: 85,
        answers: {
          needs_prompt_translation: { noul: 0.94 },
          scope_size: { score: 2.5 },
          reasoning_depth: { score: 2.0 },
          is_technical_task: { noul: 0.98 },
        },
      },
    },
    {
      callTranslator: async ({ systemPrompt, userPayload }) => {
        capturedSystem = systemPrompt;
        capturedPayload = userPayload;
        return {
          ok: true,
          provider: "claude",
          structured: {
            title: "Audit 40 pages & fix mobile",
            rewritten_prompt: "Screen all 40 pages with Jev, then fix CSS and tests via hc tracks.",
            workstreams: ["CSS Engineer: fix responsive spacing", "QA Engineer: add regression tests"],
          },
        };
      },
      queryRoutingJev: async () => ({
        latencyMs: 90,
        answers: {
          is_technical_task: { noul: 0.98 },
          is_parallel_multi_track: { noul: 0.92 },
          scope_size: { score: 2.6 },
          reasoning_depth: { score: 2.1 },
        },
      }),
    },
  );

  // System prompt teaches the translator both Herdr hc bounded depth-2 delegation AND stage-by-stage Jev.
  assert.equal(capturedSystem.includes("hc --skill"), true);
  assert.equal(capturedSystem.includes("bounded nested delegation (max depth 2"), true);
  assert.equal(capturedSystem.includes("TypeSafe Jev Decision Model: available"), true);

  // User payload tells the translator ready generic capabilities + Jev availability, while NEVER leaking machine/host or signed-out CLIs.
  assert.equal(capturedPayload.includes("Ready Agent Capabilities: multi-harness (claude, antigravity)"), true);
  assert.equal(capturedPayload.includes("codex"), false);
  assert.equal(capturedPayload.includes("TypeSafe Jev Decision Model: available (jev-1.16.0)"), true);
  assert.equal(capturedPayload.includes("private-remote-host"), false);

  // When Jev is NOT configured, translator explicitly sees `not configured`.
  const noJevPayload = rewriteCore.buildTranslatorUserPayload(seed, {
    jevActive: false,
    fleetHarnesses: ["claude"],
  });
  assert.equal(noJevPayload.includes("Ready Agent Capabilities: single-harness (claude)"), true);
  assert.equal(noJevPayload.includes("TypeSafe Jev Decision Model: not configured"), true);
});

// D15. The rewrite step and the router get the typed text and the names of attached files. A space
// name is something the person chose for themselves, and it stays on their machine.
test("the space name is handed to neither the rewrite step nor the router", async () => {
  const spaceName = "Harbor-Ledger-2031";
  const sent = [];
  const brief = {
    title: "Tidy the importer",
    rewritten_prompt: "Split the importer into parse and store steps, then add tests.",
    workstreams: [],
  };

  const res = await pipeline.runLaunchPipeline(
    {
      rawPrompt:
        "so the importer is kind of a mess and i think we should maybe split it up somehow and also there are no tests at all which worries me a bit",
      launchMode: "translate",
      jevAvailable: true,
      jevEnabled: true,
      spaceName,
      folder: "/srv/sandbox/importer",
    },
    {
      callTranslator: async (args) => {
        sent.push(args);
        return { ok: true, provider: "claude", structured: brief };
      },
      queryRoutingJev: async (prompt, opts) => {
        sent.push({ prompt, opts });
        return {
          latencyMs: 1,
          answers: { is_technical_task: { noul: 0.9 }, scope_size: { score: 1.5 }, reasoning_depth: { score: 1.5 } },
        };
      },
    },
  );

  assert.equal(res.usedRewrite, true);
  assert.equal(
    sent.some((s) => "userPayload" in s),
    true,
    "the rewrite step was called",
  );
  assert.equal(
    sent.some((s) => "opts" in s),
    true,
    "the router was called",
  );
  assert.equal(JSON.stringify(sent).includes(spaceName), false);
});
