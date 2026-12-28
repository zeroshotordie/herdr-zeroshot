import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  bestCatchers,
  catchHolds,
  coverageMap,
  FIT_TEST,
  failingFiles,
  findCatch,
  findProblems,
  loadMutations,
  plant,
  searchSteps,
  showsFailure,
  showsTimeout,
  slowFiles,
  suiteArgs,
  summarize,
  unlockFolders,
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

test("mutation replay: a run stopped at its first failure has already named the file", () => {
  const passing = ["ok 1 - fine", "  ---", "  duration_ms: 0.4", "  type: 'test'", "  ...", ""].join("\n");
  const failed = `${passing}not ok 2 - broken\n  ---\n  location: '/scratch/copy-1/tests/launch.test.mjs:12:1'\n  failureType: 'testCodeFailure'\n`;

  assert.equal(showsFailure(passing), false);
  // Half a line has not named the file yet.
  assert.equal(showsFailure(failed.slice(0, -8)), false);
  assert.equal(showsFailure(failed), true);
  assert.equal(showsFailure(failed), true, "asking twice gives the same answer");
  assert.deepEqual(failingFiles(failed, "/scratch/copy-1"), [path.join("tests", "launch.test.mjs")]);
  assert.equal(showsTimeout(failed), false);
  assert.equal(showsTimeout(failed.replace("testCodeFailure", "testTimeoutFailure")), true);
  assert.equal(showsTimeout("✖ ran out of time: a test that waits. If this run does not end\n"), true);
  assert.equal(showsFailure("✖ ran out of time: a test that waits. If this run does not end\n"), true);
});

// a.test loads one.js by an import. b.test hands the name two.js to a helper, and two.js imports
// one.js. c.test starts a script that names one.js. d.test touches nothing of the mod.
const SCRIPTS = new Map([
  ["mods/demo/one.js", "export const one = 1;"],
  ["mods/demo/two.js", 'import { one } from "./one.js";\nexport const two = one + one;'],
  ["mods/demo/alone.js", "export {};"],
  ["tests/helpers.mjs", 'import fs from "node:fs";'],
  ["tests/engine/runner.mjs", 'export const ENTRY = "one.js";'],
  ["tests/a.test.mjs", 'import { one } from "../mods/demo/one.js";'],
  ["tests/b.test.mjs", 'import { load } from "./helpers.mjs";\nawait load("two.js");'],
  ["tests/c.test.mjs", 'const RUNNER = path.join(HERE, "engine", "runner.mjs");'],
  ["tests/d.test.mjs", 'import "./helpers.mjs";\n// one.js is only talked about here'],
]);

test("mutation coverage: imports, names handed to a helper and started scripts lead to a mod file", () => {
  const map = coverageMap(SCRIPTS, "mods/demo");
  assert.deepEqual(map.tests, ["tests/a.test.mjs", "tests/b.test.mjs", "tests/c.test.mjs", "tests/d.test.mjs"]);
  assert.deepEqual(map.direct("one.js"), ["tests/a.test.mjs", "tests/c.test.mjs"]);
  assert.deepEqual(map.covering("one.js"), ["tests/a.test.mjs", "tests/b.test.mjs", "tests/c.test.mjs"]);
  assert.deepEqual(map.direct("two.js"), ["tests/b.test.mjs"]);
  assert.deepEqual(map.covering("alone.js"), []);
});

test("mutation coverage: files that import each other do not trap the search", () => {
  const circle = new Map([
    ["mods/demo/one.js", 'import "./two.js";'],
    ["mods/demo/two.js", 'import "./one.js";'],
    ["tests/a.test.mjs", 'import "../mods/demo/one.js";'],
  ]);
  assert.deepEqual(coverageMap(circle, "mods/demo").covering("two.js"), ["tests/a.test.mjs"]);
});

test("mutation search: the narrow lists come first and the whole suite is always last", () => {
  const map = coverageMap(SCRIPTS, "mods/demo");
  const [a, b, c] = map.tests;
  const one = bug({ file: "one.js" });
  assert.deepEqual(searchSteps(map, one), [[a, c], [a, b, c], []]);
  assert.deepEqual(searchSteps(map, one, { likely: [c] }), [[c], [a, c], [a, b, c], []]);
  assert.deepEqual(searchSteps(map, one, { slow: new Set([a]) }), [[c], [a, c], [a, b, c], []]);
  assert.deepEqual(searchSteps(map, one, { slow: new Set([a, c]) }), [[a, c], [a, b, c], []]);
  // The same list twice, no list at all, and a list as long as the suite add no run.
  assert.deepEqual(searchSteps(map, bug({ file: "two.js" })), [[b], []]);
  assert.deepEqual(searchSteps(map, bug({ file: "alone.js" })), [[]]);
  assert.deepEqual(searchSteps({ ...map, covering: () => map.tests }, one), [[a, c], []]);
  assert.deepEqual(searchSteps(map, { ...one, equivalent: true }), [[]]);

  const tally = new Map([
    ["w", 1],
    ["x", 4],
    ["y", 2],
    ["z", 3],
  ]);
  assert.deepEqual(bestCatchers(tally), ["x", "z", "y"]);
  assert.deepEqual(bestCatchers(tally, new Set(["x"])), ["z", "y", "w"]);
  assert.deepEqual(bestCatchers(new Map()), []);
});

test("mutation search: a file is slow when its tests take more than a second together", () => {
  const root = path.resolve("scratch");
  const line = (file, seconds) =>
    `<testcase name="n" time="${seconds}" classname="test" file="${path.join(root, "tests", file)}"/>`;
  const report = [line("a.test.mjs", 0.7), line("b.test.mjs", 0.7), line("a.test.mjs", 0.6)].join("\n");
  assert.deepEqual([...slowFiles(report, root)], ["tests/a.test.mjs"]);
  assert.deepEqual([...slowFiles("", root)], []);
});

// A stand-in for the runs: `fails` says which lists of files fail, and `ran` keeps what was asked.
function fakeRuns(fails, more = {}) {
  const ran = [];
  const run = async (files) => {
    ran.push(files);
    return { passed: !fails(files), failing: [], hung: false, ...more };
  };
  return { ran, run };
}

test("mutation search: it stops at the first failure, and only the whole suite lets a bug survive", async () => {
  const steps = [["a"], ["a", "b"], []];

  const early = fakeRuns((files) => files.includes("b"), { failing: ["b"] });
  assert.deepEqual(await findCatch(steps, early.run), { caught: true, suspects: ["b"], hung: false });
  assert.deepEqual(early.ran, [["a"], ["a", "b"]]);

  const missedByTheMap = fakeRuns((files) => files.length === 0, { failing: ["z"] });
  assert.deepEqual(await findCatch(steps, missedByTheMap.run), { caught: true, suspects: ["z"], hung: false });
  assert.deepEqual(missedByTheMap.ran, steps);

  const survivor = fakeRuns(() => false);
  assert.deepEqual(await findCatch(steps, survivor.run), { caught: false, suspects: [], hung: false });
  assert.deepEqual(survivor.ran, steps);

  const cutShort = fakeRuns(() => true, { hung: true });
  assert.deepEqual(await findCatch(steps, cutShort.run), { caught: true, suspects: ["a"], hung: true });
});

test("mutation search: a catch that does not repeat still meets the whole suite before it counts as survived", async () => {
  const repeats = fakeRuns((files) => files.includes("a"));
  assert.equal(await catchHolds(["a"], repeats.run), true);
  assert.deepEqual(repeats.ran, [["a"]]);

  const caughtElsewhere = fakeRuns((files) => files.length === 0);
  assert.equal(await catchHolds(["a"], caughtElsewhere.run), true);
  assert.deepEqual(caughtElsewhere.ran, [["a"], []]);

  const chance = fakeRuns(() => false);
  assert.equal(await catchHolds(["a"], chance.run), false);
  assert.deepEqual(chance.ran, [["a"], []]);

  const nothingNamed = fakeRuns(() => false);
  assert.equal(await catchHolds([], nothingNamed.run), false);
  assert.deepEqual(nothingNamed.ran, [[]]);
});

test("mutation replay: a folder that a stopped test left locked can still be removed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mutate-locked-"));
  const locked = path.join(dir, "outer", "locked");
  fs.mkdirSync(locked, { recursive: true });
  fs.writeFileSync(path.join(locked, "left.json"), "{}");
  fs.chmodSync(locked, 0o000);

  unlockFolders(dir);
  fs.rmSync(dir, { recursive: true });
  assert.equal(fs.existsSync(dir), false);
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
