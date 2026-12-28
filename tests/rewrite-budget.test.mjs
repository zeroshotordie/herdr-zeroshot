import assert from "node:assert/strict";
import test from "node:test";
import { copyModBesideHost, importMod, isRewriteFolderStep, rememberedFiles, rewriteFolder } from "./helpers.mjs";

// RT-23 (decision D23). The rewrite step has one 75 second budget: the draft, the review and the
// revision share it. Before this, each of four CLIs got 65 seconds of its own, twice.
// D36. One CLI does the rewrite: when it fails or runs past its limit, no other is started.
// RT-40. The 75 seconds are kept on the mod's own clock as well: a program Herdr does not stop,
// and a folder step or a removal that never answers, end the step all the same.

const HOST_KEY = "__rewriteBudgetTestHost";
const { importCopy, remove } = copyModBesideHost(HOST_KEY);
test.after(remove);

const triage = await importCopy("triage.js");
const jev = await importCopy("jev.js");
const catalog = await importMod("catalog.js");
const jevCore = await importMod("jev-core.js");
const pipeline = await importMod("rewrite-pipeline.js");

const BUDGET = 75_000;
const REVIEW_LIMIT = 12_000;
const MESSY_PROMPT =
  "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";
const DRAFT = {
  title: "Optimize checkout coupons",
  rewritten_prompt: "Profile coupon loading on checkout.",
  workstreams: [],
};
const ROUTE_ANSWERS = {
  needs_prompt_translation: { noul: 0.88 },
  scope_size: { score: 1.8 },
  reasoning_depth: { score: 1.5 },
  is_technical_task: { noul: 0.95 },
};
// One flagged check is enough to send the draft back for a revision.
const REVIEW_ANSWERS = {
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
};

/** Runs the pipeline on a clock that only moves when a step says how long it took. */
async function runOnClock({ draftTakes = 0, reviewTakes = 0, job = {} }) {
  let now = 1_000_000;
  const translatorCalls = [];
  const reviewCalls = [];
  const res = await pipeline.runLaunchPipeline(
    { rawPrompt: MESSY_PROMPT, launchMode: "jev_qa", jevAvailable: true, ...job },
    {
      now: () => now,
      queryRoutingJev: async () => ({ latencyMs: 1, answers: ROUTE_ANSWERS }),
      queryInterrogationJev: async (_payload, opts) => {
        reviewCalls.push(opts);
        now += reviewTakes;
        return { latencyMs: 1, answers: REVIEW_ANSWERS };
      },
      callTranslator: async (args) => {
        translatorCalls.push(args);
        if (args.stage === "draft") now += draftTakes;
        return {
          ok: true,
          provider: "claude",
          structured: { ...DRAFT, rewritten_prompt: `Brief from the ${args.stage}.` },
        };
      },
    },
  );
  const stage = (name) => res.stages.find((s) => s.stage === name);
  return { res, translatorCalls, reviewCalls, stage };
}

test("the draft, the review and the revision share one 75 second budget", async () => {
  const { res, translatorCalls, reviewCalls } = await runOnClock({ draftTakes: 20_000, reviewTakes: 5_000 });

  assert.deepEqual(
    translatorCalls.map((c) => [c.stage, c.timeoutMs]),
    [
      ["draft", BUDGET],
      ["revision", BUDGET - 20_000 - 5_000],
    ],
  );
  assert.deepEqual(
    reviewCalls.map((c) => c.timeoutMs),
    [REVIEW_LIMIT],
    "a review never holds the launch longer than its own limit",
  );
  assert.equal(res.finalPrompt.includes("Brief from the revision."), true);
});

test("the review round goes to the CLI that wrote the draft, and to no other", async () => {
  const both = catalog.resolveAvailableHarnesses(
    ["claude", "pi"].map((key) => ({ key, name: key, run: [key], installed: true })),
  );
  const { translatorCalls } = await runOnClock({
    draftTakes: 1_000,
    reviewTakes: 1_000,
    job: { availableHarnesses: both },
  });

  assert.deepEqual(
    translatorCalls.map((c) => [c.stage, c.translatorSpec.candidates]),
    [
      ["draft", ["claude"]],
      ["revision", ["claude"]],
    ],
  );
});

test("with under 10 seconds left after the draft, the draft goes out without a review", async () => {
  const { res, translatorCalls, reviewCalls, stage } = await runOnClock({ draftTakes: BUDGET - 9_999 });

  assert.deepEqual(
    translatorCalls.map((c) => c.stage),
    ["draft"],
  );
  assert.equal(reviewCalls.length, 0);
  assert.equal(stage("jev_interrogation").status, "skipped");
  assert.equal(res.usedRewrite, true);
  assert.equal(res.findings, null);
  assert.equal(res.finalPrompt.includes("Brief from the draft."), true);
});

test("with exactly 10 seconds left the review and the revision still run", async () => {
  const { translatorCalls, reviewCalls } = await runOnClock({ draftTakes: BUDGET - 10_000 });

  assert.deepEqual(
    reviewCalls.map((c) => c.timeoutMs),
    [10_000],
  );
  assert.deepEqual(
    translatorCalls.map((c) => [c.stage, c.timeoutMs]),
    [
      ["draft", BUDGET],
      ["revision", 10_000],
    ],
  );
});

test("with under 10 seconds left after the review, no revision is started and the draft goes out", async () => {
  const { res, translatorCalls, reviewCalls, stage } = await runOnClock({ draftTakes: 60_000, reviewTakes: 5_001 });

  assert.equal(reviewCalls.length, 1);
  assert.deepEqual(
    translatorCalls.map((c) => c.stage),
    ["draft"],
  );
  assert.equal(stage("revision").status, "skipped");
  assert.equal(res.usedRewrite, true);
  assert.equal(res.finalPrompt.includes("Brief from the draft."), true);
});

// ---- The translator CLIs behind one call share what that call was given. ----

const CLI_BINS = ["claude", "agy", "codex", "pi"];
const ALL_FOUR_INSTALLED = catalog.resolveAvailableHarnesses(
  [
    ["claude", "claude"],
    ["antigravity", "agy"],
    ["codex", "codex"],
    ["pi", "pi"],
  ].map(([key, bin]) => ({ key, name: key, run: [bin], installed: true })),
);
const okReply = () => ({ code: 0, stdout: JSON.stringify({ structured_output: DRAFT }), stderr: "" });

/**
 * Stand-in host on a clock the test moves. `cli(bin, opts, clock)` answers for a translator CLI and
 * says how long it took by moving the clock. The mod reads the time from `Date.now`, so that is
 * swapped for the length of one test.
 */
function installHost(t, { cli, envFile = null, folderTakes = 0, neverAnswers = [] }) {
  const clock = { now: 5_000_000 };
  const realNow = Date.now;
  Date.now = () => clock.now;
  t.after(() => {
    Date.now = realNow;
  });

  const host = { clock, runs: [], made: [], removed: [], launches: [], toasts: [] };
  globalThis[HOST_KEY] = {
    home: "/srv/sandbox/person",
    appHome: "/srv/sandbox/app",
    platform: "linux",
    run: (name, args) => void host.launches.push({ name, args, at: clock.now }),
    notify: (toast) => host.toasts.push(toast),
    ...rememberedFiles(envFile === null ? {} : { "/srv/sandbox/person/.env": envFile }),
    async exec(bin, args = [], opts = {}) {
      if (isRewriteFolderStep(bin, args)) {
        if (neverAnswers.includes("the folder step")) return new Promise(() => {});
        clock.now += folderTakes;
        host.made.push(rewriteFolder("/srv/sandbox/person", host.made.length + 1));
        return { code: 0, stdout: `${host.made.at(-1)}\n`, stderr: "" };
      }
      if (bin === "rmdir") host.removed.push(args.at(-1));
      if (bin === "rmdir" && neverAnswers.includes("the removal")) return new Promise(() => {});
      if (!CLI_BINS.includes(bin)) return { code: 0, stdout: "", stderr: "" };
      host.runs.push({ bin, timeout: opts.timeout });
      return cli(bin, opts, clock);
    },
  };
  return host;
}

const job = (extra = {}) => ({
  rawPrompt: MESSY_PROMPT,
  spaceId: "space-1",
  spaceName: "storefront",
  folder: "/srv/sandbox/storefront",
  launchMode: "translate",
  jevEnabled: true,
  jevAvailable: false,
  availableHarnesses: ALL_FOUR_INSTALLED,
  authMap: {},
  ...extra,
});
const lastToast = (host) => host.toasts.find((toast) => /Not rewritten/.test(toast.body ?? ""));
// Both listed CLIs are installed and neither is known to be signed out, so a failure of the first
// says where the other can be picked.
const PICK_PI = 'To use Pi instead, choose it under "Who does the rewrite" in Settings';

for (const [label, cli] of [
  // The wording Herdr 0.1.21 uses when it stops a program at its limit.
  [
    "the host says it was stopped at its limit",
    () => Promise.reject(new Error("claude took longer than 75 s and was stopped")),
  ],
  [
    "the whole limit passed, whatever the error says",
    (_bin, opts, clock) => {
      clock.now += opts.timeout;
      return Promise.reject(new Error("killed"));
    },
  ],
]) {
  test(`a CLI that runs out of time ends the rewrite step: ${label}`, async (t) => {
    const host = installHost(t, { cli });
    const res = await triage.executeDispatch(job());

    assert.deepEqual(host.runs, [{ bin: "claude", timeout: BUDGET }]);
    assert.equal(res.usedRewrite, false);
    assert.equal(host.launches.length, 1);
    assert.equal(lastToast(host).level, "warning");
    assert.equal(
      lastToast(host).body.endsWith(
        `Not rewritten (sent as typed): the rewrite ran out of time (claude did not answer). ${PICK_PI}`,
      ),
      true,
    );
    assert.deepEqual(host.removed, host.made);
  });
}

for (const [label, cli] of [
  ["cannot start", () => Promise.reject(new Error("spawn claude ENOENT"))],
  [
    "fails slowly, with most of the budget left",
    (_bin, _opts, clock) => {
      clock.now += 40_000;
      return { code: 1, stdout: "", stderr: "spawn claude ENOENT" };
    },
  ],
]) {
  test(`a CLI that ${label} ends the step too: the time left is not spent on another CLI`, async (t) => {
    const host = installHost(t, { cli: (bin, opts, clock) => (bin === "claude" ? cli(bin, opts, clock) : okReply()) });
    const res = await triage.executeDispatch(job());

    assert.deepEqual(host.runs, [{ bin: "claude", timeout: BUDGET }]);
    assert.equal(res.usedRewrite, false);
    assert.equal(lastToast(host).body.endsWith(`Not rewritten (sent as typed): spawn claude ENOENT. ${PICK_PI}`), true);
    assert.deepEqual(host.removed, host.made);
  });
}

test("the CLI is not started with under 10 seconds left once its folder is made", async (t) => {
  const host = installHost(t, { cli: okReply, folderTakes: BUDGET - 9_999 });
  const res = await triage.executeDispatch(job());

  assert.deepEqual(host.runs, []);
  assert.equal(res.usedRewrite, false);
  assert.match(lastToast(host).body, /Not rewritten \(sent as typed\): the rewrite ran out of time$/);
  assert.deepEqual(host.removed, host.made);
});

test("the CLI is still started with exactly 10 seconds left, and gets those 10 seconds", async (t) => {
  const host = installHost(t, { cli: okReply, folderTakes: BUDGET - 10_000 });
  const res = await triage.executeDispatch(job());

  assert.deepEqual(host.runs, [{ bin: "claude", timeout: 10_000 }]);
  assert.equal(res.usedRewrite, true);
});

test("a review that never answers is dropped after 12 seconds, and the draft is launched", async (t) => {
  const routeAnswers = Object.fromEntries(
    Object.entries(jevCore.JEV_QUESTIONS).map(([key, q]) => {
      const first = Object.keys(q.criteria ?? {})[0];
      if (q.type === "noul") return [key, { noul: key === "needs_prompt_translation" ? 0.9 : 0.1 }];
      if (q.type === "choice") return [key, { choice: first, confidence: 0.9, probabilities: { [first]: 0.9 } }];
      return [key, { score: 0.2, confidence: 0.9, probabilities: {} }];
    }),
  );
  const realFetch = globalThis.fetch;
  let reviewsAsked = 0;
  globalThis.fetch = async (_url, init) => {
    if ("drops_user_details" in JSON.parse(init.body).questions) {
      reviewsAsked += 1;
      return new Promise(() => {});
    }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ model: "jev-1.16.0", answers: routeAnswers }),
    };
  };
  jev.clearJevKeyCache();
  t.after(() => {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  });

  // The draft takes 60 seconds, so 15 are left, and the review gets 12 of them.
  const host = installHost(t, {
    envFile: "TYPESAFE_API_KEY=ts_abc123456\n",
    cli: (_bin, _opts, clock) => {
      clock.now += 60_000;
      return okReply();
    },
  });
  // Only the wait for the review's share of the budget ever ends; the review's own, shorter network
  // limit never fires, so nothing else can let the launch through.
  const waits = [];
  const sleep = (ms) => {
    waits.push(ms);
    return ms === REVIEW_LIMIT ? Promise.resolve() : new Promise(() => {});
  };
  const res = await triage.executeDispatch(job({ launchMode: "jev_qa", jevAvailable: true }), () => {}, { sleep });

  assert.equal(reviewsAsked, 1);
  assert.equal(waits.includes(REVIEW_LIMIT), true);
  assert.equal(res.usedRewrite, true);
  assert.equal(res.findings, null);
  assert.equal(host.launches.length, 1);
  assert.equal(host.runs.length, 1);
});

// ---- RT-40: the mod's own clock, for a host that does not stop what it started. ----

const STILL_WAITING = "still waiting";
/** What `work` resolves to, or STILL_WAITING when the event loop has turned 200 times without it. */
function unlessStuck(work) {
  const turns = (async () => {
    for (let turn = 0; turn < 200; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    return STILL_WAITING;
  })();
  return Promise.race([work, turns]);
}
/** The host's wait on the test's clock: only a wait `ends` names is ever over, `late` ms late. */
const waitOn =
  (clock, ends, late = 0) =>
  (ms) => {
    if (!ends(ms)) return new Promise(() => {});
    clock.now += ms + late;
    return Promise.resolve();
  };
const never = () => new Promise(() => {});

test("a program that never answers, on a host that never stops it, ends with the 75 seconds: the folder step is counted in and the removal is not waited for", async (t) => {
  const host = installHost(t, { cli: never, folderTakes: 5_000, neverAnswers: ["the removal"] });
  const began = host.clock.now;
  const sleep = waitOn(host.clock, (ms) => ms === BUDGET - 5_000 || ms === 0);
  const res = await unlessStuck(triage.executeDispatch(job(), () => {}, { sleep }));

  assert.notEqual(res, STILL_WAITING);
  assert.deepEqual(host.runs, [{ bin: "claude", timeout: BUDGET - 5_000 }]);
  assert.equal(res.usedRewrite, false);
  assert.deepEqual(
    host.launches.map((launch) => launch.at - began),
    [BUDGET],
  );
  assert.equal(
    lastToast(host).body.endsWith(
      `Not rewritten (sent as typed): the rewrite ran out of time (claude did not answer). ${PICK_PI}`,
    ),
    true,
  );
  assert.deepEqual(host.removed, host.made);
});

test("a folder step that never answers ends after its 5 seconds, and no CLI is started", async (t) => {
  const host = installHost(t, { cli: okReply, neverAnswers: ["the folder step"] });
  const began = host.clock.now;
  const sleep = waitOn(host.clock, (ms) => ms === 5_000);
  const res = await unlessStuck(triage.executeDispatch(job(), () => {}, { sleep }));

  assert.notEqual(res, STILL_WAITING);
  assert.deepEqual(host.runs, []);
  assert.equal(res.usedRewrite, false);
  assert.deepEqual(
    host.launches.map((launch) => launch.at - began),
    [5_000],
  );
  assert.match(
    lastToast(host).body,
    /Not rewritten \(sent as typed\): making the folder for the rewrite took longer than 5 s$/,
  );
});

test("a removal that never answers holds a finished rewrite for 5 seconds at most", async (t) => {
  const host = installHost(t, { cli: okReply, neverAnswers: ["the removal"] });
  const began = host.clock.now;
  const sleep = waitOn(host.clock, (ms) => ms === 5_000 && host.removed.length === 1);
  const res = await unlessStuck(triage.executeDispatch(job(), () => {}, { sleep }));

  assert.notEqual(res, STILL_WAITING);
  assert.equal(res.usedRewrite, true);
  assert.deepEqual(
    host.launches.map((launch) => launch.at - began),
    [5_000],
  );
});

test("when the host stops the program a moment late, the removal is asked for and not waited for", async (t) => {
  const host = installHost(t, {
    neverAnswers: ["the removal"],
    cli: (_bin, opts, clock) => {
      clock.now += opts.timeout + 250;
      return Promise.reject(new Error("claude took longer than 75 s and was stopped"));
    },
  });
  const began = host.clock.now;
  const sleep = waitOn(host.clock, (ms) => ms === 0);
  const res = await unlessStuck(triage.executeDispatch(job(), () => {}, { sleep }));

  assert.notEqual(res, STILL_WAITING);
  assert.deepEqual(
    host.launches.map((launch) => launch.at - began),
    [BUDGET + 250],
  );
  assert.deepEqual(host.removed, host.made);
});

for (const [label, sleep] of [
  ["rejects", () => Promise.reject(new Error("no timers here"))],
  [
    "throws",
    () => {
      throw new Error("no timers here");
    },
  ],
]) {
  test(`a host wait that ${label} does not cut the rewrite short: Herdr's own limit is what is left`, async (t) => {
    // The answer comes a few turns of the event loop later, as a real program's does: after the
    // wait has failed, not before.
    const host = installHost(t, {
      cli: async () => {
        for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
        return okReply();
      },
    });
    const res = await unlessStuck(triage.executeDispatch(job(), () => {}, { sleep }));

    assert.notEqual(res, STILL_WAITING);
    assert.deepEqual(host.runs, [{ bin: "claude", timeout: BUDGET }]);
    assert.equal(res.usedRewrite, true);
    assert.deepEqual(host.removed, host.made);
  });
}
