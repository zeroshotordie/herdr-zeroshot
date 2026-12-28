// The dialog with Habits on: what Auto shows before Enter, what is frozen at Enter, what the
// person is told, and what each launch counts for.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog } from "./dialog-harness.mjs";
import { filesWith, habitOf, LEARNED_FILE, learningOn, START, shellHost } from "./fixtures/learning.mjs";
import { importMod } from "./helpers.mjs";

const core = await importMod("learn-core.js");
const { extractLocalSignals } = await importMod("router-local.js");
const sandbox = createDialogSandbox("dialog-habits");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");

const FIX = "fix the crash in the login code, the stack trace says undefined is not a function";
const KIND = core.jobKind(extractLocalSignals(FIX, { hasImages: false, attachmentCount: 0 })).id;
const HAND = (value) => ({ value, source: "hand" });
const CODEX = habitOf(KIND, { agent: HAND("codex"), effort: HAND("high") });
const DAY = 86400000;

async function open({
  store = null,
  settings = learningOn({ defaultLaunchMode: "raw", learnPlaces: false }),
  agents = ["claude", "codex"],
  shell = shellHost(),
  props = {},
  host = {},
} = {}) {
  return openDialog(sandbox, Dialog, {
    files: filesWith({ settings, store }),
    agents,
    props,
    host: { exec: shell.exec, ...host },
  });
}
const saved = (dialog) => core.readLearned(dialog.host.files.get(LEARNED_FILE) ?? null).store;
const launch = (dialog) => dialog.host.commands.find((call) => call.name === "tab.new")?.args;
const states = (dialog) => Object.fromEntries(saved(dialog).habits.map((state) => [state.part, state]));

async function onDay(offset, body) {
  const realNow = Date.now;
  Date.now = () => realNow() + offset * DAY;
  try {
    return await body();
  } finally {
    Date.now = realNow;
  }
}

test("the setup: the draft reads as a kind of job a habit may form for", () => {
  assert.match(KIND, /^fixing\//);
});

test("Auto picks the usual agent and effort, and the footer says whose pick it is", async () => {
  const dialog = await open({ store: CODEX });
  await dialog.type(FIX);
  assert.equal(dialog.view.routePlan.harness, "codex");
  assert.equal(dialog.view.routePlan.effort, "high");
  assert.match(dialog.textIn("zs-learn-note"), /^Your usual for (small|mid-size|large) fixes$/);
  assert.match(dialog.textIn("zs-status"), /High/, "the pick itself stays on the first line");
  assert.notEqual(dialog.view.planWithoutHabit.harness, "codex", "what the tooltip compares with");
  await dialog.click("zs-learn-note");
  assert.equal(dialog.view.viewMode, "settings");
});

test("the second line is not there when no habit chose anything", async () => {
  const dialog = await open({ store: CODEX });
  await dialog.type("write a short poem about the sea");
  assert.equal(dialog.find("zs-learn-note"), null);
  assert.equal(dialog.view.planWithoutHabit, null);
  await dialog.type("");
  assert.equal(dialog.find("zs-learn-note"), null);
});

test("with Habits off a habit in the file changes nothing", async () => {
  const off = await open({
    store: CODEX,
    settings: { ...learningOn({ learnHabits: false }), defaultLaunchMode: "raw" },
  });
  const never = await open({ settings: { defaultLaunchMode: "raw" } });
  for (const dialog of [off, never]) await dialog.type(FIX);
  // The time the reading took is the one part of a route that differs between two readings.
  const { jevMeta: _took, ...route } = off.view.routePlan;
  const { jevMeta: _alsoTook, ...plain } = never.view.routePlan;
  assert.deepEqual(route, plain);
  assert.equal(off.find("zs-learn-note"), null);
});

test("the start is the agent the person chose, and ZeroShot's suggestions are the built-in rules", async () => {
  const start = async (learnStart) => {
    const dialog = await open({ settings: { ...learningOn({ learnStart }), defaultLaunchMode: "raw" } });
    await dialog.type(FIX);
    return dialog.view.routePlan.harness;
  };
  assert.equal(await start("codex"), "codex");
  assert.equal(await start("builtin"), await start(null));
  assert.notEqual(await start("builtin"), "codex");
});

test("a usual agent that is not there is skipped and named", async () => {
  const dialog = await open({ store: CODEX, agents: ["claude"] });
  await dialog.type(FIX);
  assert.equal(dialog.view.routePlan.harness, "claude");
  assert.match(dialog.textIn("zs-learn-note"), /[Yy]our usual Codex is not available/);
});

test("what was shown is what the job carries, and the toast names it", async () => {
  const dialog = await open({ store: CODEX });
  await dialog.type(FIX);
  const job = dialog.view.buildJob();
  assert.equal(job.kind, KIND);
  assert.equal(job.learned.frozen, true);
  assert.equal(job.learned.habit.harness, "codex");
  assert.deepEqual([job.overrideHarness, job.overrideEffort], ["auto", "auto"], "never written as a hand pick");
  assert.equal("targetOrigin" in job, false, "Places is off");
  await dialog.pressEnter();
  assert.equal(launch(dialog).argv[0], "codex");
  assert.match(dialog.host.toasts[0].body, / · your usual Codex, High effort/);
});

test("a launch without a habit has nothing of it in the toast", async () => {
  const dialog = await open();
  await dialog.type(FIX);
  await dialog.pressEnter();
  assert.doesNotMatch(dialog.host.toasts[0].body, /usual/);
});

test("hand picks on three days form a habit; the same day counts once", async () => {
  let store = null;
  const pickCodex = async () => {
    const dialog = await open({ store });
    await dialog.type(FIX);
    await dialog.click("zs-h-codex");
    await dialog.pressEnter();
    assert.equal(launch(dialog).argv[0], "codex");
    store = saved(dialog);
    return states(dialog).agent;
  };
  assert.deepEqual([(await pickCodex()).run, (await pickCodex()).run], [1, 1]);
  assert.equal((await onDay(1, pickCodex)).run, 2);
  const third = await onDay(2, pickCodex);
  assert.deepEqual([third.run, third.active], [3, "codex"]);

  await onDay(3, async () => {
    const dialog = await open({ store });
    await dialog.type(FIX);
    assert.equal(dialog.view.routePlan.harness, "codex", "Auto follows");
    assert.match(dialog.textIn("zs-learn-note"), /^Your usual for/);
    // Picking differently twice ends it.
    for (const expected of ["codex", null]) {
      const other = await open({ store });
      await other.type(FIX);
      await other.click("zs-h-claude");
      await other.pressEnter();
      store = saved(other);
      assert.equal(states(other).agent.active, expected);
    }
    const after = await open({ store });
    await after.type(FIX);
    assert.notEqual(after.view.routePlan.harness, "codex");
  });
});

test("a pick Auto made and the person left alone clears the count", async () => {
  const store = core.recordLaunchPicks(
    core.emptyLearned(),
    { kind: KIND, picks: { agent: HAND("codex") } },
    core.dayStamp(Date.now() - DAY),
  ).store;
  const dialog = await open({ store });
  await dialog.type(FIX);
  await dialog.pressEnter();
  assert.deepEqual(saved(dialog).habits, []);
});

test("a hand pick made because the usual agent is missing counts for nothing", async () => {
  const dialog = await open({ store: CODEX, agents: ["claude", "opencode"] });
  await dialog.type(FIX);
  await dialog.click("zs-h-claude");
  await dialog.pressEnter();
  assert.deepEqual([states(dialog).agent.active, states(dialog).agent.against], ["codex", 0]);
});

test("with one agent there is no agent habit, only model and effort", async () => {
  const dialog = await open({ agents: ["claude"] });
  await dialog.type(FIX);
  await dialog.click("zs-h-claude");
  await dialog.click("zs-eff-high");
  await dialog.pressEnter();
  assert.deepEqual(Object.keys(states(dialog)), ["effort"]);
});

test("an effort counts as it was clicked", async () => {
  const dialog = await open();
  await dialog.type(FIX);
  await dialog.click("zs-eff-low");
  await dialog.pressEnter();
  assert.equal(states(dialog).effort.trying, "low");
});

test("with only Habits on the file holds no folder names or paths", async () => {
  const dialog = await open();
  await dialog.type(FIX);
  await dialog.click("zs-h-codex");
  await dialog.pressEnter();
  const text = dialog.host.files.get(LEARNED_FILE);
  assert.ok(saved(dialog).habits.length > 0);
  assert.deepEqual([saved(dialog).places, saved(dialog).blocked], [[], []]);
  assert.ok(!text.replaceAll(KIND, "").includes("/") && !text.includes("sandbox"));
});

test("with Jev on, a habit and a typed word are honoured as they are with it off", async () => {
  const { JEV_QUESTIONS } = await importMod("jev-core.js");
  const answers = Object.fromEntries(
    Object.entries(JEV_QUESTIONS).map(([key, q]) => {
      const first = Object.keys(q.criteria ?? {})[0];
      if (q.type === "noul") return [key, { type: "noul", noul: 0.1 }];
      if (q.type === "choice")
        return [key, { type: "choice", choice: first, confidence: 0.9, probabilities: { [first]: 0.9 } }];
      return [key, { type: "scale", score: 1.2, confidence: 0.9, probabilities: {} }];
    }),
  );
  const store = habitOf(KIND, { agent: HAND("codex"), model: { value: "gpt-5.4", source: "hand", agent: "codex" } });
  const dialog = await open({ store });
  dialog.view.config = { ...dialog.view.config, jevEnabled: true, jevConsent: true };
  dialog.view.jevKeyStatus = { checked: true, available: true, source: "env" };
  const routed = (text) => {
    dialog.view.text = text;
    dialog.view.jevRaw = { answers, latencyMs: 5 };
    dialog.view.jevRawPrompt = text;
    dialog.view.recomputePlan();
    return dialog.view.routePlan;
  };
  const plain = routed(FIX);
  assert.deepEqual([plain.tier, plain.pickSources.harness, plain.pickSources.model], ["jev", "habit", "habit"]);
  assert.equal(dialog.view.planWithoutHabit.tier, "jev");
  const typed = routed(`${FIX}, use codex with high effort`);
  assert.deepEqual([typed.tier, typed.pickSources.effort === "habit"], ["jev", false]);
  assert.notEqual(typed.pickSources.harness, "habit");
});

test("the corner runner records the picks its job carries", async () => {
  const maker = await open();
  await maker.type(FIX);
  await maker.click("zs-h-codex");
  const job = { ...maker.view.buildJob(true), id: "job-of-the-runner" };
  assert.equal(job.folder, START);
  const runner = await open({ props: { role: "runner", jobId: "j1", job } });
  await runner.advance(10);
  assert.equal(launch(runner).argv[0], "codex");
  assert.equal(states(runner).agent.trying, "codex");
});
