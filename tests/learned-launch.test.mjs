// A whole launch through the dispatch step, on a stand-in machine, with something learned in the
// job. What is checked is what leaves: the command line of the agent that rewrites, the requests to
// TypeSafe, the launched agent's command line, and the History line. A habit chooses the launch and
// shows in none of the first two; in History it is not a hand pick (W1, W6).
import assert from "node:assert/strict";
import test from "node:test";
import { copyModBesideHost, importMod, isRewriteFolderStep, rememberedFiles, rewriteFolder } from "./helpers.mjs";

const HOST_KEY = "__learnedLaunchTestHost";
const { importCopy, remove } = copyModBesideHost(HOST_KEY);
test.after(remove);

const triage = await importCopy("triage.js");
const jev = await importCopy("jev.js");
const config = await importCopy("config.js");
const catalog = await importMod("catalog.js");
const jevCore = await importMod("jev-core.js");

const HOME = "/srv/sandbox/person";
const MESSY =
  "hey so the importer is kind of a mess and i think we should maybe split it up somehow and also there are no tests at all which worries me a bit, can you sort it out";
const BRIEF = {
  title: "Split the importer",
  rewritten_prompt: "Split the importer into a parse step and a store step, then add tests for both.",
  workstreams: [],
};
const AGENTS = catalog.resolveAvailableHarnesses(
  ["claude", "antigravity", "codex"].map((key) => ({ key, name: key, run: [key], installed: true })),
);
const USUAL = {
  mainAgent: null,
  habit: { harness: "codex", models: { codex: "gpt-5.4" }, effort: "high" },
  frozen: false,
};

// An answer to every routing question: a plain job the rewrite would help.
const ANSWERS = Object.fromEntries(
  Object.entries(jevCore.JEV_QUESTIONS).map(([key, q]) => {
    const first = Object.keys(q.criteria ?? {})[0];
    if (q.type === "noul") return [key, { noul: key === "needs_prompt_translation" ? 0.9 : 0.1 }];
    if (q.type === "choice") return [key, { choice: first, confidence: 0.9, probabilities: { [first]: 0.9 } }];
    return [key, { score: 1.2, confidence: 0.9, probabilities: {} }];
  }),
);

/** A machine with a TypeSafe key and three agents. `seen` is everything that left the mod. */
function installMachine(t) {
  const seen = { requests: [], commands: [], launches: [], toasts: [] };
  const files = rememberedFiles({ [`${HOME}/.env`]: "TYPESAFE_API_KEY=ts_abc123456\n" });
  globalThis[HOST_KEY] = {
    home: HOME,
    appHome: "/srv/sandbox/app",
    platform: "linux",
    run: (name, args) => void seen.launches.push({ name, args }),
    notify: (toast) => {
      seen.toasts.push(toast);
      return "toast";
    },
    ...files,
    async exec(bin, args = [], opts) {
      if (isRewriteFolderStep(bin, args)) return { code: 0, stdout: `${rewriteFolder(HOME)}\n`, stderr: "" };
      if (["mkdir", "rmdir", "cmd"].includes(bin)) return { code: 0, stdout: "", stderr: "" };
      // The time left on the clock is not part of what was started.
      seen.commands.push({ bin, args, opts: { ...opts, timeout: null } });
      return { code: 0, stdout: JSON.stringify({ structured_output: BRIEF }), stderr: "" };
    },
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.requests.push({ url: String(url), body: String(init.body) });
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ model: "jev-1.16.0", answers: ANSWERS }),
    };
  };
  jev.clearJevKeyCache();
  t.after(() => {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  });
  seen.history = () => {
    const text = files.files.get(config.historyPath());
    return text
      ? text
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
  };
  return seen;
}

const job = (extra) => ({
  rawPrompt: MESSY,
  launchMode: "translate",
  spaceId: "space-1",
  spaceName: "harbor",
  folder: "/srv/sandbox/harbor",
  jevEnabled: true,
  jevAvailable: true,
  availableHarnesses: AGENTS,
  authMap: { claude: { status: "ready" }, antigravity: { status: "ready" }, codex: { status: "ready" } },
  overrideHarness: "auto",
  overrideModel: "auto",
  overrideEffort: "auto",
  ...extra,
});
const dispatch = (extra) => triage.executeDispatch(job(extra), () => {}, { sleep: () => new Promise(() => {}) });

/** One launch on a fresh machine: the result and everything that left. */
async function launchOn(t, extra) {
  const seen = installMachine(t);
  const res = await dispatch(extra);
  return { res, seen };
}

for (const launchMode of ["translate", "jev_qa"]) {
  test(`${launchMode}: the rewriting agent's command line and every request to TypeSafe are the same whatever was learned`, async (t) => {
    const before = await launchOn(t, { launchMode });
    assert.ok(before.seen.commands.length >= 1, "the rewrite ran");
    assert.ok(before.seen.requests.length >= 2, "TypeSafe was asked");
    assert.equal(before.res.usedRewrite, true);

    const everything = [
      USUAL,
      { ...USUAL, mainAgent: "antigravity" },
      { mainAgent: "codex", habit: {}, frozen: false },
      {
        mainAgent: null,
        habit: { models: { claude: "haiku", antigravity: "gemini-pro-orchestrator-neon" }, effort: "max" },
        frozen: true,
        agent: "antigravity",
        agentSource: "builtin",
      },
    ];
    let launchedElsewhere = 0;
    for (const learned of everything) {
      const now = await launchOn(t, { launchMode, learned });
      assert.deepEqual(now.seen.commands, before.seen.commands, JSON.stringify(learned));
      assert.deepEqual(now.seen.requests, before.seen.requests, JSON.stringify(learned));
      if (now.seen.launches[0].args.argv.join(" ") !== before.seen.launches[0].args.argv.join(" "))
        launchedElsewhere += 1;
    }
    assert.equal(launchedElsewhere, everything.length, "what was learned did choose each launch");
  });
}

test("a habit's launch runs the command a hand pick of the same agent, model and effort runs", async (t) => {
  // Codex is never started for the rewrite, so a hand pick of it is sent as typed: the two are
  // compared sent as typed. Claude rewrites for both, so there the rewritten launch is compared.
  const usualClaude = {
    mainAgent: null,
    habit: { harness: "claude", models: { claude: "opus" }, effort: "max" },
    frozen: false,
  };
  for (const [launchMode, learned, rewritten] of [
    ["raw", USUAL, false],
    ["translate", usualClaude, true],
    ["raw", usualClaude, false],
  ]) {
    const off = { launchMode, jevEnabled: false, jevAvailable: false };
    const byHabit = await launchOn(t, { ...off, learned });
    const { harness, model, effort } = byHabit.res.plan;
    assert.deepEqual(
      [harness, model.id, effort],
      [learned.habit.harness, learned.habit.models[harness], learned.habit.effort],
    );
    const byHand = await launchOn(t, {
      ...off,
      overrideHarness: harness,
      overrideModel: model.id,
      overrideEffort: effort,
    });
    assert.equal(byHabit.res.usedRewrite, rewritten);
    assert.equal(byHabit.seen.launches.length, 1);
    assert.deepEqual(byHabit.seen.launches, byHand.seen.launches, launchMode);
    assert.equal(byHabit.res.finalPrompt, byHand.res.finalPrompt);
    assert.doesNotMatch(JSON.stringify(byHabit.seen.launches), /your usual|habit|learned/i);
  }
});

test("History records a habit's pick as the launch it was, and never as a hand pick", async (t) => {
  const byHabit = await launchOn(t, { launchMode: "raw", learned: USUAL });
  const [line] = byHabit.seen.history();
  assert.deepEqual([line.harness, line.model, line.effort], ["codex", "gpt-5.4", "high"]);
  assert.deepEqual(line.overrides, { harness: null, model: null, effort: null });

  // The same launch picked by hand is the same line but for that.
  const byHand = await launchOn(t, {
    launchMode: "raw",
    overrideHarness: "codex",
    overrideModel: "gpt-5.4",
    overrideEffort: "high",
  });
  const [handLine] = byHand.seen.history();
  assert.deepEqual(handLine.overrides, { harness: "codex", model: "gpt-5.4", effort: "high" });
  assert.deepEqual(Object.keys(line), Object.keys(handLine));

  // One part by hand, the rest by habit: only the hand pick is recorded as one.
  const mixed = await launchOn(t, { launchMode: "raw", overrideEffort: "low", learned: USUAL });
  const [mixedLine] = mixed.seen.history();
  assert.deepEqual([mixedLine.harness, mixedLine.model, mixedLine.effort], ["codex", "gpt-5.4", "low"]);
  assert.deepEqual(mixedLine.overrides, { harness: null, model: null, effort: "low" });

  // With nothing learned the line has the fields it always had.
  const plain = await launchOn(t, { launchMode: "raw" });
  assert.deepEqual(Object.keys(plain.seen.history()[0]), Object.keys(line));
});

test("a launch whose title is already open in the space opens a tab with a numbered name", async (t) => {
  const first = await launchOn(t, { launchMode: "translate", jevEnabled: false });
  const name = first.seen.launches[0].args.name;
  assert.equal(name, BRIEF.title);

  const second = await launchOn(t, {
    launchMode: "translate",
    jevEnabled: false,
    existingTabNames: ["Kestrel notes", name],
  });
  assert.equal(second.seen.launches[0].args.name, `${name} (2)`);
  assert.match(second.seen.toasts[0].title, / \(2\)$/);
  // The agent is told the same thing either way: the number is the tab's, not the task's.
  assert.equal(second.res.finalPrompt, first.res.finalPrompt);
});
