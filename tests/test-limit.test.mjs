// Every way the suite is run gives each test a time limit, holds the number of tests that ran to
// the recorded count, and never ends a run by force.
//
// The limit. Without it, a bug that makes a test wait for ever shows up as a job that ran out of
// time, with no test named. (Review round 4: six seeded bugs were caught only as a run that never
// ended.) What the limit covers depends on Node. From Node 24 it is each test: the test is named
// at once, and the file of that test may run on, so the job's own limit is what ends the run. On
// Node 22 it is a whole test file, which is stopped and named: so the limit has to be far above
// what the slowest file takes. A loop that never gives the turn back is ended on Node 22 only.
//
// The count and the forced exit. tests/count-reporter.mjs says what went wrong with the forced
// exit; the tests below run its case, a test registered after a wait, with the suite's own
// options.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { countVerdict, isWholeSuite } from "./count-reporter.mjs";
import { REPO_ROOT } from "./helpers.mjs";

const { scripts } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
const LIMIT = / --test-timeout=(\d+)(?= |$)/;
const COUNTED = " --test-reporter=./tests/count-reporter.mjs --test-reporter-destination=stdout";
const FORCED_EXIT = "--test-force-exit";
const suiteRuns = Object.entries(scripts).filter(([, command]) => / --test(?: |$)/.test(command));
/** The options `npm test` gives node, with another time limit when one is named. */
const suiteOptions = (limit) =>
  scripts.test
    .replace(LIMIT, limit ? ` --test-timeout=${limit}` : "$&")
    .split(" ")
    .slice(1);

test("every script that runs the suite carries the same time limit and the count, and none ends the run by force", () => {
  assert.deepEqual(
    suiteRuns.map(([name]) => name),
    ["test", "test:parity", "coverage"],
  );
  const limit = scripts.test.match(LIMIT)?.[1];
  assert.equal(Number(limit) >= 60_000, true, `the limit is ${limit} ms`);
  for (const [name, command] of suiteRuns) {
    assert.equal(command.match(LIMIT)?.[1], limit, name);
    assert.equal(command.includes(COUNTED), true, `${name} does not count its tests`);
    assert.equal(command.includes(FORCED_EXIT), false, `${name} ends its run by force`);
  }
  // The replay of seeded bugs starts the suite itself.
  const replay = fs.readFileSync(path.join(REPO_ROOT, "scripts", "mutate.mjs"), "utf8");
  assert.equal(replay.includes(FORCED_EXIT), false, "the replay ends its runs by force");
});

test("no workflow runs the suite any other way than through those scripts", () => {
  const dir = path.join(REPO_ROOT, ".github", "workflows");
  const files = fs.readdirSync(dir);
  assert.equal(files.length > 0, true);
  for (const name of files) {
    assert.doesNotMatch(fs.readFileSync(path.join(dir, name), "utf8"), /\bnode\s(?:[^\n]*\s)?--test(?:\s|$)/m, name);
  }
});

// A throwaway folder laid out like this repository: the reporter under tests/, its recorded
// count beside it, and the test files given.
function scratchSuite(t, recorded, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "test-limit-"));
  // Windows refuses to remove a folder while a program still holds it, one that was just stopped
  // included. The removal is tried again for up to 50 seconds, each wait longer than the last,
  // before it counts as failed.
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }));
  fs.mkdirSync(path.join(dir, "tests"));
  fs.copyFileSync(path.join(REPO_ROOT, "tests", "count-reporter.mjs"), path.join(dir, "tests", "count-reporter.mjs"));
  fs.writeFileSync(path.join(dir, "tests", "count-floor.json"), JSON.stringify({ minimumTests: recorded }));
  for (const [name, lines] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), lines.join("\n"));
  return dir;
}

// This run is itself inside a test run; a run started from here must not think it is one of its files.
function plainEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

const LATE = {
  "late.test.mjs": [
    'import test from "node:test";',
    'test("registered before the wait", () => {});',
    "await new Promise((resolve) => setTimeout(resolve, 300));",
    'test("registered after the wait", () => {});',
  ],
};
const runLate = (dir, ...more) =>
  spawnSync(process.execPath, [...suiteOptions(), ...more], {
    cwd: dir,
    env: plainEnv(),
    encoding: "utf8",
    timeout: 60_000,
  });

test("a test that a file registers after a wait runs like any other", (t) => {
  const run = runLate(scratchSuite(t, 2, LATE));

  assert.equal(run.status, 0, run.stdout);
  assert.match(run.stdout, /✔ registered after the wait/);
  assert.match(run.stdout, /^ℹ tests 2$/m);
  assert.doesNotMatch(run.stdout, /count-floor/);
});

test("a whole run with fewer tests than recorded fails and says so; with more it passes and says so", (t) => {
  const fewer = runLate(scratchSuite(t, 3, LATE));
  assert.equal(fewer.status, 1, fewer.stdout);
  assert.match(fewer.stdout, /^ℹ fail 0$/m);
  assert.match(fewer.stdout, /^✖ 2 tests ran, and tests\/count-floor\.json records 3\./m);

  const more = runLate(scratchSuite(t, 1, LATE));
  assert.equal(more.status, 0, more.stdout);
  assert.match(more.stdout, /^ℹ 2 tests ran, more than the 1 recorded: raise the count/m);
});

test("a run of one file, or of tests picked by name, is not held to the count of the whole suite", (t) => {
  const dir = scratchSuite(t, 3, LATE);
  for (const narrowed of [["late.test.mjs"], ["--test-skip-pattern=before"], ["--test-name-pattern=after"]]) {
    const run = runLate(dir, ...narrowed);
    assert.equal(run.status, 0, `${narrowed}: ${run.stdout}`);
    assert.doesNotMatch(run.stdout, /count-floor/, String(narrowed));
  }

  assert.equal(isWholeSuite([], ["--test", "--test-timeout=180000"]), true);
  assert.equal(isWholeSuite(["tests/a.test.mjs"], ["--test"]), false);
  for (const option of ["--test-name-pattern=a", "--test-skip-pattern=a", "--test-only", "--test-shard=1/2"]) {
    assert.equal(isWholeSuite([], ["--test", option]), false, option);
  }
  assert.deepEqual(
    [countVerdict(5, 5), countVerdict(4, 5).fails, countVerdict(6, 5).fails],
    [{ fails: false, line: "" }, true, false],
  );
});

test("a test that waits for ever fails at the limit, and the failure says what ran out of time", async (t) => {
  const dir = scratchSuite(t, 1, {
    "stuck.test.mjs": [
      'import test from "node:test";',
      // Far past the limit, but not for ever: a process this run leaves behind when it is
      // stopped below ends by itself, and sooner than the scratch folder's removal gives up.
      'test("a wait that never ends", async () => {',
      "  const giveUp = Date.now() + 20_000;",
      "  while (Date.now() < giveUp) await new Promise((resolve) => setImmediate(resolve));",
      "});",
    ],
  });
  const TIMED_OUT = /^✖ ran out of time: (?:a wait that never ends|.*stuck\.test\.mjs)\./m;
  // The suite's own options, with a limit short enough to wait for here. From Node 24 the file
  // runs on after its test has failed and node's own reporter says nothing until it ends: the
  // line waited for is the count reporter's. The run is stopped once it has said it.
  const output = await new Promise((resolve) => {
    const child = spawn(process.execPath, suiteOptions(1500), {
      cwd: dir,
      env: plainEnv(),
      stdio: ["ignore", "pipe", "ignore"],
      detached: process.platform !== "win32",
    });
    let said = "";
    // The run and the test file it started, which would otherwise live on in the scratch folder.
    // Windows has no process group to signal: taskkill ends a program with all it started.
    const stop = () => {
      try {
        if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
        else process.kill(-child.pid, "SIGKILL");
      } catch {
        // It ended in the meantime.
      }
    };
    const tooLong = setTimeout(stop, 60_000);
    child.stdout.on("data", (chunk) => {
      said += chunk;
      if (TIMED_OUT.test(said)) stop();
    });
    child.on("close", () => {
      clearTimeout(tooLong);
      resolve(said);
    });
  });

  assert.match(output, TIMED_OUT);
});
