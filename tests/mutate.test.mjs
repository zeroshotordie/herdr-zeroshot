import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  FIT_TEST,
  failingFiles,
  findProblems,
  loadMutations,
  plant,
  suiteArgs,
  summarize,
  verdict,
} from "../scripts/mutate.mjs";
import { modDir, REPO_ROOT } from "./helpers.mjs";

const DATA_DIR = path.join(REPO_ROOT, "tests", "mutations");
const WORKFLOWS = path.join(REPO_ROOT, ".github", "workflows");
const REPLAY_WORKFLOW = "seeded-bugs.yml";

const SOURCE = { "a.js": "if (ready) launch();\nif (ready) log();\nreturn done;\n" };
const readSource = (file) => SOURCE[file] ?? null;
const bug = (over = {}) => ({
  id: "X01",
  area: "demo",
  file: "a.js",
  find: "return done;",
  replace: "return !done;",
  what: "result flipped",
  equivalent: false,
  ...over,
});

test("mutation data: area files load with their area name, the floor file is not a list of bugs", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mutations-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const entry = { id: "X01", file: "a.js", find: "a", replace: "b", what: "w" };
  fs.writeFileSync(
    path.join(dir, "demo.json"),
    JSON.stringify({ mutations: [entry], equivalent: [{ ...entry, id: "X02", reason: "r" }] }),
  );
  fs.writeFileSync(path.join(dir, "floor.json"), JSON.stringify({ minimumCaught: 1 }));
  assert.deepEqual(
    loadMutations(dir).map((m) => [m.id, m.area, m.equivalent]),
    [
      ["X01", "demo", false],
      ["X02", "demo", true],
    ],
  );
});

test("mutation data: a bug whose text is gone, or occurs twice, is reported and never skipped", () => {
  assert.deepEqual(findProblems([bug()], readSource), []);
  assert.match(findProblems([bug({ find: "return finished;" })], readSource)[0], /occurs 0 times in a\.js/);
  assert.match(findProblems([bug({ find: "if (ready)" })], readSource)[0], /occurs 2 times in a\.js/);
  assert.match(findProblems([bug({ file: "gone.js" })], readSource)[0], /gone\.js does not exist/);
});

test("mutation data: duplicate ids, no-op bugs and equivalent entries without a reason are reported", () => {
  assert.match(findProblems([bug(), bug()], readSource)[0], /id is missing or used twice/);
  assert.match(findProblems([bug({ replace: "return done;" })], readSource)[0], /same text/);
  assert.match(findProblems([bug({ equivalent: true })], readSource)[0], /needs a "reason"/);
});

test("mutation score: totals per area, equivalent entries counted apart", () => {
  const results = [
    bug({ id: "A1", area: "one", caught: true }),
    bug({ id: "A2", area: "one", caught: false }),
    bug({ id: "B1", area: "two", caught: false, equivalent: true, reason: "r" }),
  ];
  assert.deepEqual(summarize(results), {
    areas: {
      one: { seeded: 2, caught: 1, survived: 1, equivalent: 0 },
      two: { seeded: 1, caught: 0, survived: 0, equivalent: 1 },
    },
    total: { seeded: 3, caught: 1, survived: 1, equivalent: 1 },
  });
});

test("mutation verdict: a full run fails under the floor, an area run fails on any survivor", () => {
  const results = [bug({ id: "A1", caught: true }), bug({ id: "A2", caught: false })];
  assert.deepEqual(verdict(results, { area: null, minimumCaught: 1 }), []);
  assert.match(verdict(results, { area: null, minimumCaught: 2 })[0], /catches 1 seeded bug\(s\); the floor is 2/);
  assert.match(verdict(results, { area: "demo", minimumCaught: 0 })[0], /1 seeded bug\(s\) in "demo" survive/);
  assert.deepEqual(verdict([results[0]], { area: "demo", minimumCaught: 0 }), []);
});

test("mutation verdict: an entry listed as equivalent that the suite catches is an error", () => {
  const results = [bug({ id: "E1", caught: true, equivalent: true, reason: "r" })];
  assert.match(verdict(results, { area: null, minimumCaught: 0 })[0], /E1 is listed as equivalent/);
});

test("mutation replay: the files to run again are read from the closing list of a failed run", () => {
  const output = [
    "✔ a test that passed (1.2ms)",
    "✖ failing tests:",
    "",
    "test at tests/launch.test.mjs:12:1",
    "✖ the launch waits for the write (3.4ms)",
    "  AssertionError [ERR_ASSERTION]: 1 !== 2",
    "      at TestContext.<anonymous> (file:///scratch/tests/launch.test.mjs:14:10)",
    "",
    "test at tests/launch.test.mjs:40:3",
    "✖ another one in the same file (0.5ms)",
    "",
    "test at tests\\could not load.test.mjs:1:1",
    "✖ tests\\could not load.test.mjs (20ms)",
  ].join("\n");
  assert.deepEqual(failingFiles(output), ["tests/launch.test.mjs", "tests\\could not load.test.mjs"]);
  assert.deepEqual(failingFiles("the run was stopped at its time limit"), []);
});

test("mutation replay: a bug is planted as written, and only a run with a bug leaves the fit test out", () => {
  assert.equal(plant("cost = n;\n", bug({ find: "n;", replace: "$& + $1;" })), "cost = $& + $1;\n");

  const skip = `--test-skip-pattern=^${FIT_TEST}$`;
  const planted = suiteArgs({ testConcurrency: 2, files: ["tests/a.test.mjs"], planted: true });
  assert.equal(planted.includes(skip), true);
  assert.equal(planted.at(-1), "tests/a.test.mjs");
  // The unchanged copy, which every replay runs first, still checks that the bugs fit.
  assert.deepEqual(
    suiteArgs({ testConcurrency: 2 }).filter((arg) => arg.includes("skip")),
    [],
  );
});

// The replay itself takes minutes and no push starts it, so a stale entry would go unseen until
// the next release. This runs with the suite, in milliseconds. tests/mutate-replay.test.mjs holds
// that the replay leaves this test, and no other, out of its runs with a bug.
test(FIT_TEST, () => {
  const entries = loadMutations(DATA_DIR);
  const readSource = (file) => {
    const full = path.join(modDir(), file);
    return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
  };
  const { minimumCaught } = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "floor.json"), "utf8"));

  assert.deepEqual(findProblems(entries, readSource), []);
  assert.equal(minimumCaught > 0 && minimumCaught <= entries.filter((m) => !m.equivalent).length, true);
});

test("on GitHub the replay has one job for each area, only a person starts it, and nothing waits for it", () => {
  const replay = fs.readFileSync(path.join(WORKFLOWS, REPLAY_WORKFLOW), "utf8");
  const areas = replay.match(/^ +area: \[(.+)\]$/m)?.[1].split(", ");

  assert.deepEqual(areas, [...new Set(loadMutations(DATA_DIR).map((m) => m.area))]);
  assert.match(replay, /^on:\n {2}workflow_dispatch:\n\n/m);
  for (const name of fs.readdirSync(WORKFLOWS)) {
    if (name === REPLAY_WORKFLOW) continue;
    assert.doesNotMatch(fs.readFileSync(path.join(WORKFLOWS, name), "utf8"), /seeded-bugs|mutate/, name);
  }
});
