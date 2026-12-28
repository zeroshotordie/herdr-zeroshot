#!/usr/bin/env node
// Replays the seeded bugs in tests/mutations/*.json: plants one bug at a time in a scratch copy
// of the repository, runs the tests there, and counts how many bugs the suite catches. The working
// tree is never changed.
//
// Usage:
//   node scripts/mutate.mjs                 every bug; fails under the floor in tests/mutations/floor.json
//   node scripts/mutate.mjs --area launch   one area; fails if any of its bugs survives
//   node scripts/mutate.mjs --jobs 4        scratch copies to run side by side
//
// A bug is a file inside the mod folder, the exact text to find and its replacement. The text
// must occur exactly once: when an edit removes or doubles it, the run stops and names the entry,
// so a stale bug gets rewritten for the new code and is never quietly skipped.
//
// Most bugs are caught by a test of the file they are in, so those tests run first: the test files
// that caught the most bugs in that file so far, then all that load the file themselves, the slow
// ones last, then every test file whose imports lead to it. One failure is
// enough, and the run stops there. The order only saves time: a bug those tests miss still meets
// the whole suite, and only the whole suite can say that a bug survived.
//
// The copies run side by side, and on a machine that busy a test can fail for no reason of the
// bug's. So a catch counts only when the test file that failed fails again with nothing else
// running. When it does not, the whole suite runs on the bug, again with nothing else running, and
// a bug that passes that too is listed and counted as survived. Only the bugs that make a test wait
// until it runs out of time are run again beside each other, after all the rest: the wait is long,
// takes no work, and has a limit many times what any test needs.
//
// The whole replay is the last step of `npm run verify`. On GitHub only a person starts it
// (.github/workflows/seeded-bugs.yml, one job for each area). tests/mutate.test.mjs holds, on
// every run of the suite, that each bug here still fits the code.
//
// That one test is left out of the runs with a bug planted: planting takes the bug's text out of
// the code, so it would fail for every bug and every bug would count as caught.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// A bug that makes a test wait for ever is caught when the test runs out of time, and the wait is
// paid twice (the run beside the other copies, then the run alone), so the limit here is shorter
// than the three minutes of `npm test`. A run that never ends reaches either. It is still several
// times what the slowest test takes alone.
const TEST_TIMEOUT_MS = 45_000;
// The last resort, for a bug that never gives the turn back, which no limit per test can end.
const SUITE_TIMEOUT_MS = 600_000;
// More copies than this side by side slow each other down and make tests run out of time.
const MAX_DEFAULT_JOBS = 12;
// How many of the test files that caught other bugs in the same file are tried before the rest.
const LIKELY_FILES = 3;
// How the spec reporter and the count reporter start a line about a failure, and how long a run
// that has printed one may then stay silent before it is stopped.
const FAILURE_MARK = "✖";
const QUIET_AFTER_FAILURE_MS = 30_000;
// A test file whose tests take longer than this together waits until the quicker ones have missed.
const SLOW_FILE_MS = 1000;
// How the TAP reporter names the place of a failed test and the kind of failure, as soon as it has
// failed.
const FAILED_AT = /^ *location: '(.+):\d+:\d+'\r?\n *failureType: '(\w+)'$/gm;
const TIMEOUT_FAILURE = "testTimeoutFailure";
// How the count reporter names a test that ran out of time.
const OUT_OF_TIME = /^✖ ran out of time: .*$/m;
/** The name of the test that holds each bug's text is still in the code. */
export const FIT_TEST = "every seeded bug in the repository still fits the code it is planted in";

/** Reads every area file in `dir`; the area is the file name. */
export function loadMutations(dir) {
  const entries = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith(".json") || name === "floor.json") continue;
    const doc = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
    const area = name.slice(0, -".json".length);
    for (const m of doc.mutations ?? []) entries.push({ ...m, area, equivalent: false });
    for (const m of doc.equivalent ?? []) entries.push({ ...m, area, equivalent: true });
  }
  return entries;
}

/** One line per entry that cannot be replayed as written. `readSource(file)` returns text or null. */
export function findProblems(entries, readSource) {
  const problems = [];
  const seen = new Set();
  for (const m of entries) {
    const label = `${m.area}/${m.id ?? "(no id)"}`;
    if (!m.id || seen.has(m.id)) problems.push(`${label}: the id is missing or used twice`);
    seen.add(m.id);
    for (const key of ["file", "find", "what"]) {
      if (typeof m[key] !== "string" || !m[key]) problems.push(`${label}: "${key}" is missing`);
    }
    if (typeof m.replace !== "string") problems.push(`${label}: "replace" is missing`);
    if (m.find === m.replace) problems.push(`${label}: "find" and "replace" are the same text`);
    if (m.equivalent && !m.reason) problems.push(`${label}: an equivalent entry needs a "reason"`);
    if (typeof m.file !== "string" || typeof m.find !== "string" || !m.find) continue;
    const source = readSource(m.file);
    if (source === null) {
      problems.push(`${label}: ${m.file} does not exist`);
      continue;
    }
    const matches = source.split(m.find).length - 1;
    if (matches !== 1) {
      problems.push(`${label}: the text to find occurs ${matches} times in ${m.file}, expected exactly once`);
    }
  }
  return problems;
}

/** `source` with the bug `m` in it. The replacement is taken as written, a `$` in it too. */
export function plant(source, m) {
  return source.replace(m.find, () => m.replace);
}

/**
 * The test files a failed run names; none when it was cut short before it named one. A run stopped
 * at its first failure has no closing list, but by then the TAP reporter has named the file, with
 * its full path: `root` is the folder the run was in.
 */
export function failingFiles(output, root = "") {
  const listed = [...output.matchAll(/^test at (.+):\d+:\d+$/gm)].map((match) => match[1]);
  const named = [...output.matchAll(FAILED_AT)].map((match) => path.relative(root, match[1].replaceAll("\\\\", "\\")));
  return [...new Set([...listed, ...named])];
}

/** Whether the output already shows a failed test, so that the rest of the run can add nothing. */
export function showsFailure(output) {
  return output.search(FAILED_AT) !== -1 || OUT_OF_TIME.test(output);
}

/** Whether a test in the output ran out of time. */
export function showsTimeout(output) {
  return OUT_OF_TIME.test(output) || [...output.matchAll(FAILED_AT)].some((match) => match[2] === TIMEOUT_FAILURE);
}

/** The test files whose tests took long, read from the JUnit report of a run in `root`. */
export function slowFiles(report, root) {
  const spent = new Map();
  for (const [tag] of report.matchAll(/<testcase [^>]*>/g)) {
    const file = tag.match(/ file="([^"]+)"/)?.[1];
    const ms = Number(tag.match(/ time="([^"]+)"/)?.[1]) * 1000;
    if (file && ms) spent.set(file, (spent.get(file) ?? 0) + ms);
  }
  const slow = [...spent].filter(([, ms]) => ms > SLOW_FILE_MS);
  return new Set(slow.map(([file]) => path.relative(root, file).split(path.sep).join("/")));
}

/**
 * Which test files reach which files of the mod, read from the code without running it. `sources`
 * maps the path of every script under the tests and the mod folder, from the root and with forward
 * slashes, to its text.
 *
 * One file leads to another when it holds the other's name as a string: an import does, and so does
 * a test that hands the name to a helper, which loads a copy of the mod or starts a script. A name
 * without a leading dot stands for every file so called.
 *
 * Both functions take a file name of the mod. `direct` gives the test files that get to it through
 * test code alone, `covering` those that get to it at all, through other files of the mod too.
 */
export function coverageMap(sources, modRel) {
  const known = [...sources.keys()];
  const inMod = (file) => file.startsWith(`${modRel}/`);
  const leadsTo = new Map();
  for (const [file, text] of sources) {
    const next = new Set();
    for (const [, name] of text.matchAll(/["'`]([^"'`\n]+\.m?js)["'`]/g)) {
      if (name.startsWith(".")) next.add(path.posix.join(path.posix.dirname(file), name));
      else for (const other of known) if (path.posix.basename(other) === path.posix.basename(name)) next.add(other);
    }
    leadsTo.set(
      file,
      [...next].filter((other) => sources.has(other)),
    );
  }

  const reach = (start, throughMod) => {
    const seen = new Set([start]);
    for (const file of seen) {
      if (inMod(file) && !throughMod) continue;
      for (const next of leadsTo.get(file)) seen.add(next);
    }
    return seen;
  };
  const tests = known.filter((file) => /^tests\/[^/]+\.test\.mjs$/.test(file)).sort();
  const lookup = (throughMod) => {
    const reached = tests.map((file) => ({ file, seen: reach(file, throughMod) }));
    return (modFile) => reached.filter(({ seen }) => seen.has(`${modRel}/${modFile}`)).map(({ file }) => file);
  };
  return { tests, direct: lookup(false), covering: lookup(true) };
}

/** The quick test files that have caught the most bugs so far, best first. `tally` maps a file to its count. */
export function bestCatchers(tally, slow = new Set()) {
  return [...tally]
    .filter(([file]) => !slow.has(file))
    .sort((a, b) => b[1] - a[1])
    .slice(0, LIKELY_FILES)
    .map(([file]) => file);
}

/**
 * The runs to try on the bug `m`, in order, each a list of test files: the `likely` ones when there
 * are any, then the ones the coverage map names, first without the `slow` ones. The last is always
 * the empty list, which stands for the whole suite; a list from the map that would run no more than
 * the one before it, or no less than the suite, is left out. A bug listed as equivalent is expected
 * to survive, which only the whole suite can say, so it goes there at once.
 */
export function searchSteps({ tests, direct, covering }, m, { likely = [], slow = new Set() } = {}) {
  if (m.equivalent) return [[]];
  const steps = likely.length ? [likely] : [];
  const near = direct(m.file);
  let size = 0;
  for (const files of [near.filter((file) => !slow.has(file)), near, covering(m.file)]) {
    if (files.length > size && files.length < tests.length) {
      steps.push(files);
      size = files.length;
    }
  }
  return [...steps, []];
}

/**
 * Tries `steps` in order until one fails. `run(files)` resolves to `{ passed, failing, hung }`.
 * `suspects` are the files to run again: the ones that failed, or all of the step's when the run
 * named none. `hung` says that a test ran out of time.
 */
export async function findCatch(steps, run) {
  for (const files of steps) {
    const { passed, failing, hung } = await run(files);
    if (!passed) return { caught: true, suspects: failing.length ? failing : files, hung };
  }
  return { caught: false, suspects: [], hung: false };
}

/**
 * Whether a catch holds with nothing else running: its suspects fail again or, when they pass, the
 * whole suite fails.
 */
export async function catchHolds(suspects, run) {
  if (suspects.length && !(await run(suspects)).passed) return true;
  return !(await run([])).passed;
}

/** Totals per area and overall. `results` are entries with a boolean `caught`. */
export function summarize(results) {
  const blank = () => ({ seeded: 0, caught: 0, survived: 0, equivalent: 0 });
  const areas = {};
  const total = blank();
  for (const r of results) {
    areas[r.area] ??= blank();
    const row = areas[r.area];
    const column = r.equivalent ? "equivalent" : r.caught ? "caught" : "survived";
    for (const t of [row, total]) {
      t.seeded += 1;
      t[column] += 1;
    }
  }
  return { areas, total };
}

/** Why the run fails, one line each; empty when it passes. */
export function verdict(results, { area, minimumCaught }) {
  const failures = [];
  for (const r of results) {
    if (r.equivalent && r.caught) {
      failures.push(`${r.id} is listed as equivalent, but the suite catches it: move it to "mutations".`);
    }
  }
  const { total } = summarize(results);
  if (area) {
    if (total.survived) failures.push(`${total.survived} seeded bug(s) in "${area}" survive the suite.`);
  } else if (total.caught < minimumCaught) {
    failures.push(`The suite catches ${total.caught} seeded bug(s); the floor is ${minimumCaught}.`);
  }
  return failures;
}

function parseArgs(argv) {
  const opts = { area: null, jobs: Math.min(MAX_DEFAULT_JOBS, os.availableParallelism()) };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--area" && argv[i + 1]) opts.area = argv[++i];
    else if (argv[i] === "--jobs" && Number(argv[i + 1]) >= 1) opts.jobs = Math.floor(Number(argv[++i]));
    else throw new Error(`Unknown argument "${argv[i]}". Usage: node scripts/mutate.mjs [--area <name>] [--jobs <n>]`);
  }
  return opts;
}

// The scratch copies must not hear about the caller's repository, test run or personal git config.
function cleanEnv(extra = {}) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_") && key !== "NODE_TEST_CONTEXT"),
  );
  return { ...env, ...extra };
}

function git(cwd, args, env = process.env) {
  const run = spawnSync("git", args, { cwd, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${run.stderr}`);
  return run.stdout;
}

/**
 * A copy of everything git would publish, as a repository of its own with one commit that carries
 * the first commit's identity and date, so the tests that read git pass in the copy.
 */
function makeScratch(dir, files, gitEnv) {
  for (const rel of files) {
    const target = path.join(dir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), target);
  }
  git(dir, ["init", "--quiet"], gitEnv);
  git(dir, ["add", "--all"], gitEnv);
  git(dir, ["-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "scratch copy"], gitEnv);
}

/**
 * Makes every folder under `dir` one that can be emptied. A few tests lock a folder to see what the
 * mod does then, and one that is stopped before its end leaves it locked.
 */
export function unlockFolders(dir) {
  fs.chmodSync(dir, 0o700);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) unlockFolders(path.join(dir, entry.name));
  }
}

// The test runner starts one process for each test file, and stopping the runner alone leaves
// those behind, still running. So each run is a process group of its own and is stopped as one.
// Windows has no such groups: there only the runner is stopped.
const running = new Set();
function stop(child) {
  try {
    if (process.platform === "win32") child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // It ended in the meantime.
  }
}

/**
 * The test runner's arguments for one run: the whole suite, or only `files` when some are named.
 * `planted` says a seeded bug is in the copy, and leaves out the one test that then fails whatever
 * the bug is. `timesFile` is where to write how long each test took.
 */
export function suiteArgs({ testConcurrency, files = [], planted = false, timesFile = "" }) {
  return [
    "--test",
    // The spec reporter, whatever this Node picks when its output is not a terminal: its closing
    // list names the files that failed.
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    // Names the file of a failed test at once, where the spec reporter waits for the end of the run.
    "--test-reporter=tap",
    "--test-reporter-destination=stdout",
    // Names a test the moment it runs out of time, and fails a whole run that lost tests.
    "--test-reporter=./tests/count-reporter.mjs",
    "--test-reporter-destination=stdout",
    ...(timesFile ? ["--test-reporter=junit", `--test-reporter-destination=${timesFile}`] : []),
    `--test-concurrency=${testConcurrency}`,
    `--test-timeout=${TEST_TIMEOUT_MS}`,
    ...(planted ? [`--test-skip-pattern=^${FIT_TEST}$`] : []),
    ...files,
  ];
}

/** One run in `cwd`. With `firstFailure` it is stopped as soon as one test has failed. */
function runSuite(cwd, { env, firstFailure = false, ...options }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, suiteArgs(options), {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    running.add(child);
    let output = "";
    let quiet = null;
    let failed = false;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    const heard = (chunk) => {
      output += chunk;
      if (firstFailure && !failed && showsFailure(output)) {
        failed = true;
        stop(child);
      }
      // A run that has reported a failure and then says nothing more has told all it will: the
      // file of a test that never ends runs on after the test was named.
      if (quiet || chunk.includes(FAILURE_MARK)) {
        clearTimeout(quiet);
        quiet = setTimeout(() => stop(child), QUIET_AFTER_FAILURE_MS);
      }
    };
    child.stdout.on("data", heard);
    child.stderr.on("data", heard);
    const timer = setTimeout(() => stop(child), SUITE_TIMEOUT_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(quiet);
      running.delete(child);
      resolve({
        passed: code === 0 && !failed,
        output,
        failing: failingFiles(output, cwd),
        hung: showsTimeout(output),
      });
    });
  });
}

async function main(argv) {
  const opts = parseArgs(argv);
  const brand = JSON.parse(fs.readFileSync(path.join(ROOT, "brand.json"), "utf8"));
  const modRel = path.posix.join("mods", brand.slug);
  const dataDir = path.join(ROOT, "tests", "mutations");
  const { minimumCaught } = JSON.parse(fs.readFileSync(path.join(dataDir, "floor.json"), "utf8"));

  const all = loadMutations(dataDir);
  const sources = new Map();
  const readSource = (file) => {
    if (!sources.has(file)) {
      const full = path.join(ROOT, modRel, file);
      sources.set(file, fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null);
    }
    return sources.get(file);
  };
  const problems = findProblems(all, readSource);
  if (problems.length) {
    console.error(`These seeded bugs no longer fit the code. Rewrite each one for the code as it is now:\n`);
    for (const p of problems) console.error(`  ${p}`);
    return 2;
  }

  const entries = opts.area ? all.filter((m) => m.area === opts.area) : all;
  if (!entries.length) {
    console.error(`No seeded bugs for area "${opts.area}". Areas: ${[...new Set(all.map((m) => m.area))].join(", ")}`);
    return 2;
  }

  const files = git(ROOT, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"])
    .split("\0")
    // Files only: node_modules may be a link to a folder, which git lists and no test needs.
    .filter((rel) => rel && fs.statSync(path.join(ROOT, rel), { throwIfNoEntry: false })?.isFile());
  // The first commit is the publisher's whoever made the latest ones, so the copies pass the
  // clean-room history tests for a contributor too.
  const firstCommit = git(ROOT, ["rev-list", "--max-parents=0", "HEAD"]).trim().split("\n").at(-1);
  const [name, email, date] = git(ROOT, ["log", "-1", "--format=%an%x09%ae%x09%aI", firstCommit]).trim().split("\t");

  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mutate-")));
  const removeBase = () => {
    unlockFolders(base);
    fs.rmSync(base, { recursive: true, force: true });
  };
  // The runs are groups of their own, so a Ctrl-C or a stop from outside does not reach them.
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ]) {
    process.on(signal, () => {
      for (const child of running) stop(child);
      removeBase();
      process.exit(code);
    });
  }

  try {
    const emptyConfig = path.join(base, "empty-gitconfig");
    fs.writeFileSync(emptyConfig, "");
    const gitEnv = cleanEnv({
      GIT_CONFIG_GLOBAL: emptyConfig,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: email,
      GIT_COMMITTER_DATE: date,
    });
    const jobs = Math.min(opts.jobs, entries.length);
    const testConcurrency = Math.max(1, Math.floor(os.availableParallelism() / jobs));
    const scratches = Array.from({ length: jobs }, (_, i) => path.join(base, `copy-${i}`));
    for (const dir of scratches) makeScratch(dir, files, gitEnv);

    // A run that is stopped leaves its temporary folders behind, so they go where the copies go.
    const temp = path.join(base, "tmp");
    fs.mkdirSync(temp);
    const env = cleanEnv({ TMPDIR: temp, TMP: temp, TEMP: temp });

    const timesFile = path.join(base, "times.xml");
    const testConcurrencyAlone = os.availableParallelism();
    const baseline = await runSuite(scratches[0], { env, testConcurrency: testConcurrencyAlone, timesFile });
    if (!baseline.passed) {
      console.error(baseline.output.split(/\r?\n/).slice(-40).join("\n"));
      console.error("\nThe suite is not green in an unchanged scratch copy, so no result would mean anything.");
      return 2;
    }

    const runWithBug = async (dir, m, concurrency, files) => {
      const target = path.join(dir, modRel, m.file);
      const original = readSource(m.file);
      fs.writeFileSync(target, plant(original, m));
      try {
        return await runSuite(dir, { env, testConcurrency: concurrency, files, planted: true, firstFailure: true });
      } finally {
        fs.writeFileSync(target, original);
      }
    };

    const scripts = files.filter(
      (rel) => /\.m?js$/.test(rel) && (rel.startsWith("tests/") || rel.startsWith(`${modRel}/`)),
    );
    const coverage = coverageMap(
      new Map(scripts.map((rel) => [rel, fs.readFileSync(path.join(ROOT, rel), "utf8")])),
      modRel,
    );

    const slow = slowFiles(fs.readFileSync(timesFile, "utf8"), scratches[0]);

    // The bugs that need the whole suite go first, so that no copy is left with one at the end.
    const queue = entries
      .map((m, index) => ({ m, index }))
      .sort((a, b) => Number(b.m.equivalent) - Number(a.m.equivalent));
    const results = new Array(entries.length);
    const tallies = new Map();
    await Promise.all(
      scratches.map(async (dir) => {
        while (queue.length) {
          const { m, index } = queue.shift();
          if (!tallies.has(m.file)) tallies.set(m.file, new Map());
          const tally = tallies.get(m.file);
          const steps = searchSteps(coverage, m, { likely: bestCatchers(tally, slow), slow });
          const found = await findCatch(steps, (files) => runWithBug(dir, m, testConcurrency, files));
          // A long list is one that a run cut short left whole: it says nothing about any one file.
          if (found.suspects.length <= LIKELY_FILES) {
            for (const file of found.suspects) tally.set(file, (tally.get(file) ?? 0) + 1);
          }
          results[index] = { ...m, ...found };
        }
      }),
    );

    const unrepeated = [];
    const again = (dir, r, files) => runWithBug(dir, r, testConcurrencyAlone, files);
    // One at a time now, nothing else running.
    const confirmAlone = async (r) => {
      if (await catchHolds(r.suspects, (files) => again(scratches[0], r, files))) return;
      r.caught = false;
      unrepeated.push(r);
    };
    const catches = results.filter((r) => r.caught);
    for (const r of catches.filter(({ hung }) => !hung)) await confirmAlone(r);

    // The waits side by side. One that passes here gets no benefit of the doubt: it is run alone.
    const waits = catches.filter(({ hung }) => hung);
    const passedNow = [];
    await Promise.all(
      scratches.map(async (dir) => {
        while (waits.length) {
          const r = waits.shift();
          if ((await again(dir, r, r.suspects)).passed) passedNow.push(r);
        }
      }),
    );
    for (const r of passedNow) await confirmAlone(r);

    const { areas, total } = summarize(results);
    console.log("area        seeded  caught  survived  equivalent");
    for (const [area, row] of [...Object.entries(areas), ["total", total]]) {
      console.log(
        `${area.padEnd(10)}  ${String(row.seeded).padStart(6)}  ${String(row.caught).padStart(6)}  ${String(row.survived).padStart(8)}  ${String(row.equivalent).padStart(10)}`,
      );
    }
    const lineOf = (m) => readSource(m.file).split(m.find)[0].split("\n").length;
    const survivors = results.filter((r) => !r.caught && !r.equivalent);
    if (survivors.length) console.log("\nSurvived (no test notices the bug):");
    for (const m of survivors) console.log(`  ${m.id}  ${modRel}/${m.file}:${lineOf(m)}  ${m.what}`);
    if (unrepeated.length)
      console.log("\nFailed a test beside the other copies but not on its own (counted as not caught):");
    for (const m of unrepeated) console.log(`  ${m.id}  ${m.suspects.join(", ") || "the run was cut short"}`);
    const equivalents = results.filter((r) => r.equivalent);
    if (equivalents.length) console.log("\nEquivalent (changes no behaviour, not held against the suite):");
    for (const m of equivalents) console.log(`  ${m.id}  ${modRel}/${m.file}:${lineOf(m)}  ${m.reason}`);

    const failures = verdict(results, { area: opts.area, minimumCaught });
    const floorNote = opts.area ? "" : ` (floor: ${minimumCaught})`;
    console.log(`\nCaught ${total.caught} of ${total.seeded} seeded bugs${floorNote}.`);
    for (const f of failures) console.error(f);
    return failures.length ? 1 : 0;
  } finally {
    removeBase();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err.message);
      process.exit(2);
    },
  );
}
