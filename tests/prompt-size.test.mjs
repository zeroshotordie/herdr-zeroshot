import assert from "node:assert/strict";
import test from "node:test";
import { copyModBesideHost, importMod, rememberedFiles } from "./helpers.mjs";

// RT-10 (decisions D8 and D27). A prompt travels as one program argument, and a program with too
// large an argument, or with a NUL byte in one, does not start. So the text is cut to 64 KB in
// three places: what the translator is handed, the brief it returns, and the launched prompt.

const HOST_KEY = "__promptSizeTestHost";
const { importCopy, remove } = copyModBesideHost(HOST_KEY);
test.after(remove);

const triage = await importCopy("triage.js");
const jev = await importCopy("jev.js");
const catalog = await importMod("catalog.js");
const pipeline = await importMod("rewrite-pipeline.js");

const LIMIT = 64 * 1024;
const bytes = (text) => Buffer.byteLength(String(text), "utf8");
// A cut inside a character shows up as U+FFFD once the bytes are read back.
const wholeCharacters = (text) => !Buffer.from(text, "utf8").toString("utf8").includes("\uFFFD");
const MESSY_PROMPT =
  "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";
const BRIEF = {
  title: "Optimize checkout coupons",
  rewritten_prompt: "Profile coupon loading on checkout.",
  workstreams: [],
};

// ---- Counting and cutting bytes without TextEncoder (the engine has none) ----

test("bytes are counted as UTF-8, for one, two, three and four byte characters and a stray half pair", () => {
  for (const text of [
    "",
    "plain",
    "é",
    "日本語",
    "😀",
    "a😀é日",
    "half \uD83D pair",
    "\uDE00 other half",
    "x".repeat(70_000),
  ]) {
    assert.equal(catalog.utf8Bytes(text), bytes(text), JSON.stringify(text.slice(0, 20)));
  }
});

test("a cut keeps the longest start that fits and never ends inside a character", () => {
  assert.equal(catalog.cutToBytes("abcdef", 6), "abcdef");
  assert.equal(catalog.cutToBytes("abcdef", 5), "abcde");
  assert.equal(catalog.cutToBytes("abcdef", 0), "");
  // "é" is 2 bytes, "日" is 3, "😀" is 4 (and two code units).
  assert.equal(catalog.cutToBytes("aé", 2), "a");
  assert.equal(catalog.cutToBytes("aé", 3), "aé");
  assert.equal(catalog.cutToBytes("日日", 5), "日");
  assert.equal(catalog.cutToBytes("a😀b", 4), "a");
  assert.equal(catalog.cutToBytes("a😀b", 5), "a😀");

  for (const unit of ["é", "日", "😀", "a😀é日"]) {
    for (const max of [LIMIT - 3, LIMIT - 2, LIMIT - 1, LIMIT]) {
      const cut = catalog.cutToBytes(unit.repeat(40_000), max);
      assert.equal(bytes(cut) <= max, true);
      assert.equal(bytes(cut) > max - 4, true, "nothing that fits is dropped");
      assert.equal(wholeCharacters(cut), true);
    }
  }
});

// ---- The launched prompt ----

const AGENTS = ["claude", "antigravity", "codex", "pi", "opencode", "aider"];
const INSTALLED = catalog.resolveAvailableHarnesses(
  [...AGENTS.slice(0, 5), "aider"].map((key) => ({
    key,
    name: key,
    run: [key === "antigravity" ? "agy" : key],
    installed: true,
  })),
);
// Antigravity and OpenCode take the prompt as one "--flag=<text>" token; the flag is not prompt.
const promptOf = (cmd) =>
  cmd.usesTaskField ? cmd.task : cmd.argv.find((arg) => arg.includes("checkout")).replace(/^--[a-z-]+=/, "");
const build = (harness, prompt, extra = {}) =>
  catalog.buildLaunchCommand({
    harness,
    model: "auto",
    prompt,
    title: "Checkout",
    availableHarnesses: INSTALLED,
    ...extra,
  });

for (const harness of AGENTS) {
  for (const platform of [null, "linux", "macos"]) {
    test(`${harness} on ${platform ?? "another machine"}: a 5 MB prompt is launched as at most 64 KB, and says it was cut`, () => {
      const cmd = build(harness, `fix the checkout 日本 😀 ${"é".repeat(2_600_000)}`, { platform });
      const prompt = promptOf(cmd);

      assert.equal(cmd.promptTruncated, true);
      assert.equal(bytes(prompt) <= LIMIT, true, `${bytes(prompt)} bytes`);
      assert.equal(bytes(prompt) > LIMIT - 8, true, "the room is used");
      assert.equal(wholeCharacters(prompt), true);
      assert.equal(
        prompt.endsWith(
          "[Cut to 64 KB to fit a program argument. The rest was not sent: attach large context as a file instead.]",
        ),
        true,
      );
      assert.equal(cmd.argv.reduce((n, arg) => n + bytes(arg), 0) + bytes(cmd.task ?? "") < LIMIT + 2048, true);
    });
  }

  test(`${harness}: a prompt of exactly 64 KB is launched whole`, () => {
    const whole = `fix the checkout ${"x".repeat(LIMIT)}`.slice(0, LIMIT);
    const cmd = build(harness, whole);

    assert.equal(cmd.promptTruncated, false);
    assert.equal(promptOf(cmd).endsWith(whole), true);
  });

  test(`${harness}: NUL bytes are taken out of the prompt and the title`, () => {
    const cmd = build(harness, "fix the\0 checkout\0", { title: "Check\0out" });

    assert.equal(
      [...cmd.argv, cmd.task ?? ""].some((arg) => arg.includes("\0")),
      false,
    );
    assert.equal(promptOf(cmd).endsWith("fix the checkout"), true);
    assert.equal(cmd.promptTruncated, false);
  });
}

test("on this computer's Windows the smaller Windows limit still wins, and both cuts are reported", () => {
  const cmd = build("claude", `fix the checkout ${"x".repeat(200_000)}`, { platform: "windows" });

  assert.equal(promptOf(cmd).length < 32_767, true);
  assert.equal(cmd.windowsArgvTruncated, true);
  assert.equal(cmd.promptTruncated, true);
});

// ---- What the translator is handed, and what is taken from it ----

const ONE_AGENT_JOB = { is_technical_task: { noul: 0.9 }, scope_size: { score: 1.5 }, reasoning_depth: { score: 1.5 } };
// Tracks are written into the launched prompt only for a team lead.
const TEAM_LEAD_JOB = {
  is_technical_task: { noul: 0.99 },
  involves_backend_systems: { noul: 0.92 },
  involves_ui_frontend: { noul: 0.88 },
  involves_testing_verification: { noul: 0.85 },
  is_parallel_multi_track: { noul: 0.95 },
  scope_size: { score: 2.8 },
  reasoning_depth: { score: 2.4 },
};
// One flagged check is enough to send a draft back for a revision.
const REVIEW_ASKS_FOR_REVISION = {
  latencyMs: 1,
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

function runPipeline(job, { reply = BRIEF, review = null, answers = ONE_AGENT_JOB } = {}) {
  const seen = { translatorInputs: [], briefsRouted: [], reviewed: [] };
  return pipeline
    .runLaunchPipeline(
      { rawPrompt: MESSY_PROMPT, launchMode: "translate", jevAvailable: true, jevEnabled: true, ...job },
      {
        callTranslator: async ({ stage, userPayload }) => {
          seen.translatorInputs.push({ stage, userPayload });
          return { ok: true, provider: "claude", structured: reply };
        },
        queryRoutingJev: async (_prompt, opts) => {
          seen.briefsRouted.push(opts.rewrittenBrief);
          return { latencyMs: 1, answers };
        },
        queryInterrogationJev: review
          ? async (payload) => {
              seen.reviewed.push(payload);
              return review;
            }
          : undefined,
      },
    )
    .then((res) => ({ res, seen }));
}

test("a 2.6 MB paste is handed to the translator as at most 64 KB, cut at its tail", async () => {
  const paste = `${MESSY_PROMPT} ${"and also the logs say error 日本 ".repeat(80_000)}`;

  const { res, seen } = await runPipeline({ rawPrompt: paste });

  assert.equal(seen.translatorInputs.length, 1);
  const handed = seen.translatorInputs[0].userPayload;
  assert.equal(bytes(handed) <= LIMIT, true, `${bytes(handed)} bytes`);
  assert.equal(wholeCharacters(handed), true);
  assert.equal(handed.includes(`User Raw Input:\n${MESSY_PROMPT}`), true, "the start of the typed text is still there");
  assert.equal(res.usedRewrite, true);
});

test("file names and typed text that pass 64 KB together are cut to it, with the room used and the text's start kept", async () => {
  // Neither part is long alone: 50 KB of file names, then 18 KB of text.
  const attachments = Array.from(
    { length: 100 },
    (_, i) => `/srv/sandbox/notes/${String(i).padStart(3, "0")}-${"n".repeat(490)}.txt`,
  );
  const text = `${MESSY_PROMPT} ${"and also the logs say error 日本 ".repeat(500)}`;

  const { seen } = await runPipeline({ rawPrompt: text, attachments });

  const handed = seen.translatorInputs[0].userPayload;
  assert.equal(bytes(handed) <= LIMIT, true, `${bytes(handed)} bytes`);
  assert.equal(bytes(handed) > LIMIT - 8, true, "the room is used");
  assert.equal(wholeCharacters(handed), true);
  assert.equal(handed.includes(`User Raw Input:\n${MESSY_PROMPT}`), true, "the start of the typed text is still there");
  assert.equal(handed.endsWith(text.slice(-40)), false, "the tail of the typed text is what was dropped");
});

test("a short text is handed to the translator untouched", async () => {
  const { seen } = await runPipeline({});

  assert.equal(seen.translatorInputs[0].userPayload.endsWith(`User Raw Input:\n${MESSY_PROMPT}`), true);
});

// A text longer than the scrubber reads (16,384 characters) that opens with one unbroken run has no
// place where the scrubber can cut it, so none of it is sent. The translator would be asked to
// rewrite an empty request.
const NOTHING_SENT = `${"a".repeat(16 * 1024)} ${MESSY_PROMPT}`;
const NOTHING_SENT_REASON =
  "none of this text can be sent safely for a rewrite. Put your request first, ahead of any long stretch without a space";

test("a text the scrubber sends none of is not handed to the translator: it goes out as typed, with the notice and the reason", async () => {
  const { res, seen } = await runPipeline({ rawPrompt: NOTHING_SENT });

  assert.deepEqual(seen.translatorInputs, []);
  assert.equal(res.usedRewrite, false);
  assert.equal(res.rewriteFailure, NOTHING_SENT_REASON);
  assert.deepEqual(
    res.stages.find((s) => s.stage === "translate"),
    { stage: "translate", status: "fallback", latency_ms: 0, reason: NOTHING_SENT_REASON },
  );
  assert.equal(res.finalPrompt.includes(NOTHING_SENT), true);
  assert.equal(res.finalPrompt.split(pipeline.NOT_REWRITTEN_NOTICE).length - 1, 1);
});

test("the corner window never says a rewrite is under way for a text that is not handed over", async () => {
  const shown = [];
  await pipeline.runLaunchPipeline(
    { rawPrompt: NOTHING_SENT, launchMode: "translate", jevAvailable: false },
    { callTranslator: async () => ({ ok: true, structured: BRIEF }), onStage: (label) => shown.push(label) },
  );

  assert.deepEqual(
    shown.filter((label) => label.startsWith("Translating")),
    [],
  );
});

test("a 5 MB brief from the translator is taken as at most 64 KB, on to the router and into the result", async () => {
  const { res, seen } = await runPipeline(
    {},
    { reply: { ...BRIEF, rewritten_prompt: `Do the task. ${"日".repeat(1_700_000)}` } },
  );

  assert.equal(res.usedRewrite, true);
  const routed = seen.briefsRouted.filter(Boolean);
  assert.equal(routed.length > 0, true);
  for (const brief of routed) {
    assert.equal(bytes(brief) <= LIMIT, true, `${bytes(brief)} bytes went to the router`);
    assert.equal(bytes(brief) > LIMIT - 8, true);
    assert.equal(wholeCharacters(brief), true);
  }
});

test("tracks count toward the brief's 64 KB: they are kept in order while they fit, and never cut in half", async () => {
  const track = (n) => `Track ${n}: ${"y".repeat(20_000)}`;
  const { res } = await runPipeline(
    {},
    {
      answers: TEAM_LEAD_JOB,
      reply: {
        ...BRIEF,
        rewritten_prompt: "x".repeat(20_000),
        workstreams: [track(1), track(2), track(3), "short one"],
      },
    },
  );

  // 20,000 for the brief leaves room for two tracks of 20,009 bytes, not three. Nothing after the
  // first one that does not fit is kept, so the list never has a hole in it.
  assert.equal(res.plan.mode, "team_lead");
  assert.equal(res.finalPrompt.includes(`1. ${track(1)}\n2. ${track(2)}\n`), true);
  assert.equal(res.finalPrompt.includes("Track 3: y"), false);
  assert.equal(res.finalPrompt.includes("short one"), false);
});

test("a revision is not asked for when the text and its draft do not fit in one argument together", async () => {
  const review = REVIEW_ASKS_FOR_REVISION;
  // 38 KB of text and a 38 KB draft: each fits an argument, the two together do not.
  const long = `${MESSY_PROMPT} ${"日本語のメモ ".repeat(2_000)}`;

  const fits = await runPipeline({ launchMode: "jev_qa" }, { review });
  assert.deepEqual(
    fits.seen.translatorInputs.map((c) => c.stage),
    ["draft", "revision"],
    "the review does ask for a revision",
  );

  const tooLong = await runPipeline(
    { launchMode: "jev_qa", rawPrompt: long },
    { review, reply: { ...BRIEF, rewritten_prompt: "日本語の手順 ".repeat(2_000) } },
  );
  assert.deepEqual(
    tooLong.seen.translatorInputs.map((c) => c.stage),
    ["draft"],
  );
  const stage = tooLong.res.stages.find((s) => s.stage === "revision");
  assert.deepEqual([stage.status, stage.reason], ["skipped", "The text and its draft are too long to revise"]);
  assert.equal(tooLong.res.usedRewrite, true);
});

// The reviser is handed the draft through the scrubber, which reads 16,384 characters of each part.
// What comes back takes the draft's place, so a longer draft is launched as it is.
const STEPS = Array.from(
  { length: 600 },
  (_, i) => `Step ${i + 1}: check the coupon loader for case ${i + 1} and write down what it does.`,
);
// A reviser that changes nothing: it hands back the draft exactly as it was shown it.
const draftAsShown = (userPayload) =>
  JSON.parse(userPayload.slice(userPayload.indexOf("Current Draft JSON:") + "Current Draft JSON:".length));

for (const [what, draft] of [
  ["brief", { ...BRIEF, rewritten_prompt: STEPS.join("\n") }],
  ["track", { ...BRIEF, workstreams: ["Track 1: read the loader", `Track 2: ${STEPS.join("\n")}`] }],
]) {
  test(`a draft whose ${what} is longer than the scrubber reads is not sent for a revision, and is launched whole`, async () => {
    const seen = [];
    const res = await pipeline.runLaunchPipeline(
      { rawPrompt: MESSY_PROMPT, launchMode: "jev_qa", jevAvailable: true, jevEnabled: true },
      {
        callTranslator: async ({ stage, userPayload }) => {
          seen.push(stage);
          return { ok: true, provider: "claude", structured: stage === "revision" ? draftAsShown(userPayload) : draft };
        },
        queryRoutingJev: async () => ({ latencyMs: 1, answers: TEAM_LEAD_JOB }),
        queryInterrogationJev: async () => REVIEW_ASKS_FOR_REVISION,
      },
    );

    assert.equal(STEPS.join("\n").length > 16_384, true);
    assert.deepEqual(seen, ["draft"]);
    const stage = res.stages.find((s) => s.stage === "revision");
    assert.deepEqual([stage.status, stage.reason], ["skipped", "The text and its draft are too long to revise"]);
    assert.equal(res.finalPrompt.includes(STEPS.at(-1)), true, "the last step of the draft is launched");
  });
}

test("a draft of exactly what the scrubber reads is still sent for a revision", async () => {
  const seen = [];
  await pipeline.runLaunchPipeline(
    { rawPrompt: MESSY_PROMPT, launchMode: "jev_qa", jevAvailable: true, jevEnabled: true },
    {
      callTranslator: async ({ stage }) => {
        seen.push(stage);
        return {
          ok: true,
          provider: "claude",
          structured: {
            ...BRIEF,
            rewritten_prompt: "check it. ".repeat(2_000).slice(0, 16_384).trim().padEnd(16_384, "!"),
          },
        };
      },
      queryRoutingJev: async () => ({ latencyMs: 1, answers: ONE_AGENT_JOB }),
      queryInterrogationJev: async () => REVIEW_ASKS_FOR_REVISION,
    },
  );

  assert.deepEqual(seen, ["draft", "revision"]);
});

test("a long draft that the review passes is recorded as passed, not as too long", async () => {
  const quiet = {
    latencyMs: 1,
    answers: Object.fromEntries(
      Object.entries(REVIEW_ASKS_FOR_REVISION.answers).map(([k, v]) => [k, "noul" in v ? { noul: 0.02 } : v]),
    ),
  };
  const res = await pipeline.runLaunchPipeline(
    { rawPrompt: MESSY_PROMPT, launchMode: "jev_qa", jevAvailable: true, jevEnabled: true },
    {
      callTranslator: async () => ({
        ok: true,
        provider: "claude",
        structured: { ...BRIEF, rewritten_prompt: STEPS.join("\n") },
      }),
      queryRoutingJev: async () => ({ latencyMs: 1, answers: ONE_AGENT_JOB }),
      queryInterrogationJev: async () => quiet,
    },
  );

  assert.equal(res.stages.find((s) => s.stage === "revision").status, "passed_clean");
});

// ---- The person is told ----

function installHost(files = {}) {
  const host = { launches: [], toasts: [], programs: [] };
  globalThis[HOST_KEY] = {
    home: "/srv/sandbox/person",
    appHome: "/srv/sandbox/app",
    platform: "linux",
    run: (name, args) => void host.launches.push({ name, args }),
    notify: (toast) => host.toasts.push(toast),
    ...rememberedFiles(files),
    exec: async (bin) => {
      host.programs.push(bin);
      return { code: 0, stdout: "", stderr: "" };
    },
  };
  return host;
}
const rawJob = (rawPrompt) => ({
  rawPrompt,
  launchMode: "raw",
  spaceId: "space-1",
  folder: "/srv/sandbox/storefront",
  jevEnabled: false,
  jevAvailable: false,
  availableHarnesses: INSTALLED.filter((h) => h.id === "claude"),
  authMap: { claude: { status: "ready" } },
});
const dispatch = (job) => triage.executeDispatch(job, () => {}, { sleep: () => new Promise(() => {}) });

test("a launch whose prompt was cut says so in a warning toast, and the launched argument is 64 KB at most", async () => {
  const host = installHost();

  await dispatch(rawJob(`${MESSY_PROMPT} ${"and also the logs say error ".repeat(100_000)}`));

  assert.equal(host.launches.length, 1);
  assert.equal(host.launches[0].args.argv.reduce((n, arg) => n + bytes(arg), 0) < LIMIT + 2048, true);
  assert.equal(host.toasts[0].level, "warning");
  assert.equal(host.toasts[0].body.endsWith(" · Cut to 64 KB: the rest of the text was not sent"), true);
});

test("a text the scrubber sends none of starts no program for a rewrite, and the toast says why", async () => {
  const host = installHost();

  const res = await dispatch({ ...rawJob(NOTHING_SENT), launchMode: "translate" });

  // chmod closes the History file to other accounts: the one program this launch needs.
  assert.deepEqual(
    host.programs.filter((bin) => bin !== "chmod"),
    [],
  );
  assert.equal(res.usedRewrite, false);
  assert.equal(host.launches.length, 1);
  assert.equal(host.launches[0].args.argv.at(-1).includes(NOTHING_SENT), true);
  assert.equal(host.toasts[0].level, "warning");
  assert.equal(host.toasts[0].body.endsWith(` · Not rewritten (sent as typed): ${NOTHING_SENT_REASON}`), true);
});

// Jev is asked about what the scrubber lets out too. Asked about nothing it would still answer,
// and that answer would plan the launch as if it had read what the person wrote.

/** A key for Jev and a stand-in for the network that keeps every request body it is sent. */
function jevWithinReach(t) {
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(init.body));
    return { ok: false, status: 503, text: async () => "made-up outage", json: async () => ({}) };
  };
  jev.clearJevKeyCache();
  t.after(() => {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  });
  return { sent, keyFile: { "/srv/sandbox/person/.env": "TYPESAFE_API_KEY=ts_abc123456\n" } };
}
const NOT_SENT_TO_JEV = "none of this text can be sent safely to Jev";
const withJev = (rawPrompt) => ({ ...rawJob(rawPrompt), jevEnabled: true, jevAvailable: true });
const routing = (res) => res.stages.filter((s) => s.stage === "routing").map((s) => [s.tier, s.status, s.reason]);

test("a text the scrubber sends none of is not sent to Jev: no request is made, and the local router plans", async (t) => {
  const { sent, keyFile } = jevWithinReach(t);
  const host = installHost(keyFile);

  const res = await dispatch(withJev(NOTHING_SENT));

  assert.deepEqual(sent, []);
  assert.deepEqual(routing(res), [
    ["jev", "fallback", NOT_SENT_TO_JEV],
    ["local", "ok", undefined],
  ]);
  assert.equal(res.plan.tier, "local");
  assert.equal(host.launches.length, 1);

  // With a rewrite asked for as well, neither Jev nor a program is asked.
  await dispatch({ ...withJev(NOTHING_SENT), launchMode: "translate" });
  assert.deepEqual(sent, []);
  assert.deepEqual(
    host.programs.filter((bin) => bin !== "chmod"),
    [],
  );
  assert.equal(host.launches.length, 2);
});

test("a text whose request comes first is still sent to Jev, as far as the scrubber reads", async (t) => {
  const { sent, keyFile } = jevWithinReach(t);
  installHost(keyFile);

  const res = await dispatch(withJev(`${MESSY_PROMPT} ${"a".repeat(20_000)}`));

  assert.deepEqual(
    sent.map((body) => body.state.entry.prompt),
    [MESSY_PROMPT],
  );
  assert.deepEqual(routing(res), [
    ["jev", "fallback", "TypeSafe API HTTP 503: made-up outage"],
    ["local", "ok", undefined],
  ]);
});

test("the dialog's preview asks through the same call, and gets the same refusal without a request", async (t) => {
  const { sent, keyFile } = jevWithinReach(t);
  installHost(keyFile);

  for (const text of [NOTHING_SENT, "", " \n "]) {
    await assert.rejects(jev.queryJevRouting(text, { folder: "/srv/sandbox/storefront" }), {
      message: NOT_SENT_TO_JEV,
    });
  }
  assert.deepEqual(sent, []);
});

test("a launch whose prompt fits says nothing about a cut", async () => {
  const host = installHost();

  await dispatch(rawJob(MESSY_PROMPT));

  assert.equal(host.toasts[0].level, "success");
  assert.equal(host.toasts[0].body.includes("Cut to"), false);
});
