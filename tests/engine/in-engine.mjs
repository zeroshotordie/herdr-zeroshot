#!/usr/bin/env node
// Runs the pure modules of the mod inside Herdr's real engine:  npm run test:engine
//
// Node passing proves nothing about that engine, and `herdr-app check` of the mod itself only
// loads it. This builds a throwaway mod in a temp folder (the files in tests/engine/mod plus a copy
// of every mod file that needs nothing from the host), and has `herdr-app check` run it with a
// temp home and a temp app home, never the real ones. Inside the engine it checks that
//   - every one of those modules loads,
//   - tests/engine/limits.json still describes this engine,
//   - the any-text rules hold for every fixture text and generated text,
//   - the answers for each text are the ones Node gives,
//   - the scrubber and the router stay inside their time budget on ordinary prose and on the
//     slowest texts anyone has constructed for them (tests/engine/mod/checks/timing.js), and
//   - a launch runs from the dialog's hand-over to the toast as it does in Node. The files that
//     talk to Herdr take part in this one: they are copied with a stand-in in Herdr's place
//     (tests/engine/mod/checks/host.js), and a handful of launches run against it
//     (tests/engine/mod/checks/launch.js).
// The method is the review's engine probe (a module in a scratch copy throws its findings and
// the check prints them), with the fixture tables in place of the probe.
//
// With --optional a machine without Herdr prints "skipped" and passes, as tests/herdr-check.mjs does.

import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadAllFixtures } from "../fixture-cases.mjs";
import { importMod, modDir } from "../helpers.mjs";
import { hostileText, randomFrom } from "../property.mjs";
import { answers, fixedAnswers, RULE_MODULES } from "./mod/checks/rules.js";
import { TIMED, timeOne } from "./mod/checks/timing.js";
import { tokenize } from "./scan.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MARKER = "ENGINE-TEST ";
const GENERATED = 300;
const FIRST_SEED = 20261227;
// The engine stops a script that runs for about half a second, so the texts go in small batches.
const BATCH = 25;
const WORKERS = 4;
const SHOWN = 10;
const HOST = "herdr";
const STAND_IN = "./checks/host.js";
const LAUNCH_ENTRY = "triage.js";

/** The tokens of `source` that name a module: a string after `from`, after a bare `import`, or inside `import(`. */
function moduleNames(source) {
  const tokens = tokenize(source);
  return tokens.filter((token, k) => {
    const before = tokens[k - 1]?.text;
    const named = before === "from" || before === "import" || (before === "(" && tokens[k - 2]?.text === "import");
    return token.type === "string" && named;
  });
}

/** The .js files of a mod folder that, with everything they import, need nothing from the host. */
export function pureModules(dir) {
  const imports = {};
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith(".js"))) {
    imports[file] = moduleNames(fs.readFileSync(path.join(dir, file), "utf8")).map((token) => token.text.slice(1, -1));
  }
  const pure = (file, seen = new Set()) => {
    if (seen.has(file)) return true;
    seen.add(file);
    return imports[file]?.every((from) => from.startsWith("./") && pure(from.slice(2), seen)) ?? false;
  };
  return Object.keys(imports)
    .filter((file) => pure(file))
    .sort();
}

/**
 * The mod's files a launch runs through: triage.js and everything it imports, however far. Beside
 * the mod's own files they may import Herdr's calls, which have a stand-in. A view has none, so a
 * launch path that reaches one cannot run here, and this throws.
 */
export function launchModules(dir) {
  const reached = new Set();
  const visit = (file) => {
    if (reached.has(file)) return;
    reached.add(file);
    for (const token of moduleNames(fs.readFileSync(path.join(dir, file), "utf8"))) {
      const from = token.text.slice(1, -1);
      if (from.startsWith("./")) visit(from.slice(2));
      else if (from !== HOST)
        throw new Error(`${file} imports ${from}: the launch path has a stand-in for ${HOST} alone`);
    }
  };
  visit(LAUNCH_ENTRY);
  return [...reached].sort();
}

/** `source` with Herdr's calls imported from the stand-in in the throwaway mod instead. */
export function withStandInHost(source) {
  let copy = "";
  let end = 0;
  for (const token of moduleNames(source)) {
    if (token.text.slice(1, -1) !== HOST) continue;
    copy += `${source.slice(end, token.index)}${JSON.stringify(STAND_IN)}`;
    end = token.index + token.text.length;
  }
  return copy + source.slice(end);
}

/** Runs the launches in Node, on the files of the throwaway mod in `dir`. */
async function launchesInNode(dir) {
  const load = (file) => import(pathToFileURL(path.join(dir, file)).href);
  const [{ runLaunches }, { executeDispatch }, catalog] = await Promise.all(
    ["checks/launch.js", LAUNCH_ENTRY, "catalog.js"].map(load),
  );
  return runLaunches(executeDispatch, catalog);
}

/** Every fixture text, then the same generated texts the any-text tests use. */
export async function engineCases() {
  const cases = (await loadAllFixtures())
    .filter((c) => typeof c.text === "string")
    .map(({ name, text }) => ({ name, text }));
  const generate = hostileText(cases.map((c) => c.text));
  for (let seed = FIRST_SEED; seed < FIRST_SEED + GENERATED; seed += 1) {
    cases.push({ name: `generated text, seed ${seed}`, text: generate(randomFrom(seed)) });
  }
  return cases;
}

/** Writes the throwaway mod into `dir`, all but its data, and returns what the batches need. */
export async function buildEngineMod(dir) {
  const source = modDir();
  const modules = pureModules(source);
  fs.cpSync(path.join(HERE, "mod"), dir, { recursive: true });
  for (const file of modules) fs.copyFileSync(path.join(source, file), path.join(dir, file));
  // The rest of the launch path talks to Herdr. It goes in too, talking to the stand-in.
  const launchFiles = launchModules(source).filter((file) => !modules.includes(file));
  for (const file of launchFiles) {
    fs.writeFileSync(path.join(dir, file), withStandInHost(fs.readFileSync(path.join(source, file), "utf8")));
  }
  fs.writeFileSync(
    path.join(dir, "checks", "modules.js"),
    `${modules.map((file, k) => `import * as m${k} from "../${file}";\n`).join("")}export const MODULES = { ${modules
      .map((file, k) => `${JSON.stringify(file)}: m${k}`)
      .join(", ")} };\n`,
  );

  const cases = await engineCases();
  const mods = Object.assign({}, ...(await Promise.all(RULE_MODULES.map((file) => importMod(file)))));
  const expected = cases.map(({ text }) => JSON.stringify(answers(mods, text)));
  const limits = JSON.parse(fs.readFileSync(path.join(HERE, "limits.json"), "utf8"));
  const launched = await launchesInNode(dir);
  return { modules, launchFiles, limits, cases, expected, fixed: JSON.stringify(fixedAnswers(mods)), mods, launched };
}

/**
 * Gives the throwaway mod in `dir` its work for one check: the cases of one batch with the answers
 * Node gave for them, or one text to time, or the launches.
 */
export function writeBatch(dir, { limits, cases, expected }, batch, timed = null, launch = false) {
  const constant = (name, value) => `export const ${name} = ${JSON.stringify(value)};\n`;
  fs.writeFileSync(
    path.join(dir, "checks", "data.js"),
    constant("LIMITS", limits) +
      constant(
        "CASES",
        batch.map((index) => cases[index]),
      ) +
      constant(
        "EXPECTED",
        batch.map((index) => expected[index]),
      ) +
      constant("TIMED_CASE", timed) +
      constant("LAUNCH", launch),
  );
}

/** Where two launch records first differ: the path to the value, and the value on each side. */
function firstDifference(inNode, inEngine, at = "") {
  if (JSON.stringify(inNode) === JSON.stringify(inEngine)) return null;
  const bothHold = [inNode, inEngine].every((value) => value !== null && typeof value === "object");
  if (bothHold && Array.isArray(inNode) === Array.isArray(inEngine)) {
    for (const key of new Set([...Object.keys(inNode), ...Object.keys(inEngine)])) {
      const inner = firstDifference(inNode[key], inEngine[key], at ? `${at}.${key}` : key);
      if (inner) return inner;
    }
  }
  const shown = (value) => (value === undefined ? "nothing" : JSON.stringify(value));
  return { at, node: shown(inNode), engine: shown(inEngine) };
}

/**
 * What the launches did differently in the engine, as lines for a person; empty when each one
 * ended as in Node.
 * @param {{ name: string }[]} inNode  what runLaunches gave in Node
 * @param {{ notLoaded?: string, launches?: unknown[] }} inEngine  what the throwaway mod reported
 */
export function launchProblems(inNode, inEngine) {
  if (inEngine.notLoaded) return [`the launch path did not load in the engine: ${inEngine.notLoaded}`];
  return inNode.flatMap((launch, k) => {
    const differs = firstDifference(launch, inEngine.launches[k]);
    return differs
      ? [
          `a launch in the engine (${launch.name}): ${differs.at || "the launch itself"} is not as in Node\n    Node:   ${differs.node}\n    engine: ${differs.engine}`,
        ]
      : [];
  });
}

/** What the run found wrong, as lines for a person; empty when the engine agrees with everything. */
export function failures({ limits, broken, different, tooSlow, timings, launches }) {
  const lines = limits.map((line) => `limits.json: ${line}`);
  lines.push(...launches);
  for (const name of tooSlow) lines.push(`the engine stopped at its time limit on one text alone: ${name}`);
  for (const { name, engine, within, same } of timings) {
    if (engine === null) lines.push(`the engine stopped ${name} at its half-second limit`);
    else if (engine > within) lines.push(`${name} took ${engine} ms in the engine (it is held to ${within} ms)`);
    if (same === false) lines.push(`Node and the engine answer differently for ${name}`);
  }
  for (const { rule, name, message } of broken.slice(0, SHOWN)) {
    lines.push(`rule broken in the engine: ${rule}\n    ${name}: ${message}`);
  }
  if (broken.length > SHOWN) lines.push(`... and ${broken.length - SHOWN} more broken`);
  for (const { name, node, engine } of different.slice(0, SHOWN)) {
    lines.push(`Node and the engine answer differently for ${name}\n    Node:   ${node}\n    engine: ${engine}`);
  }
  if (different.length > SHOWN) lines.push(`... and ${different.length - SHOWN} more texts with different answers`);
  return lines;
}

function check(mod, env) {
  return new Promise((resolve) => {
    execFile(
      "herdr-app",
      ["check", mod],
      { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 },
      (_err, stdout, stderr) => {
        const output = `${stdout}${stderr}`;
        const line = output.split("\n").find((text) => text.includes(MARKER));
        if (line) resolve({ report: JSON.parse(line.slice(line.indexOf(MARKER) + MARKER.length)) });
        else resolve({ interrupted: /^interrupted$/m.test(output), output });
      },
    );
  });
}

/**
 * Has `herdr-app check` do every job in `queue` on a few workers, each with a copy of the mod and
 * homes of its own. `settle(job, result, queue)` takes each result and may put more jobs on the queue.
 */
async function runChecks(scratch, template, built, queue, settle) {
  const worker = async (number) => {
    const root = path.join(scratch, `worker-${number}`);
    const [mod, home, appHome] = [
      path.join(root, "mods", "engine-test"),
      path.join(root, "home"),
      path.join(root, "app-home"),
    ];
    for (const dir of [home, appHome]) fs.mkdirSync(dir, { recursive: true });
    fs.cpSync(template, mod, { recursive: true });
    // Every place the app could keep state points into the scratch folder.
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      APPDATA: home,
      LOCALAPPDATA: home,
      HERDR_APP_HOME: appHome,
    };
    for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"])
      env[key] = path.join(home, key);

    while (queue.length) {
      const job = queue.shift();
      writeBatch(mod, built, job.batch ?? [], job.timed ?? null, job.launch ?? false);
      const result = await check(mod, env);
      if (!result.report && !result.interrupted) {
        throw new Error(
          `The engine did not run the tests. herdr-app check said:\n${result.output.replaceAll(scratch, "<scratch>").trim()}`,
        );
      }
      settle(job, result, queue);
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, (_, number) => worker(number)));
}

/**
 * Times each text in Node and in the engine, one check per text. A text that took too long is
 * timed once more before it counts: the engine's times vary by about half from run to run.
 * @returns one `{ name, within, node, engine, same }` per text, times in milliseconds; `engine`
 *   is null when the engine stopped the text, `same` says whether both gave the same answer
 */
export async function engineTimes(scratch, template, built, specs) {
  const timings = specs.map(({ name, within }) => ({ name, within, node: null, engine: null, same: null }));
  const inNode = specs.map((spec) => timeOne(built.mods, spec));
  const queue = specs.map((spec, index) => ({ timed: spec, index }));
  await runChecks(scratch, template, built, queue, (job, { report }, rest) => {
    const timing = timings[job.index];
    timing.node = inNode[job.index].ms;
    if (report) {
      timing.engine = Math.min(timing.engine ?? Infinity, report.timed.ms);
      timing.same = JSON.stringify(report.timed.answer) === JSON.stringify(inNode[job.index].answer);
    }
    if (!job.again && !(timing.engine <= timing.within)) rest.push({ ...job, again: true });
  });
  return timings;
}

/**
 * Runs the launches inside the engine, in a check of their own, and compares each with Node's.
 * @returns how many launches the engine ran, and what is not as in Node, as lines for a person
 */
export async function engineLaunches(scratch, template, built) {
  let found;
  await runChecks(scratch, template, built, [{ launch: true }], (_job, { report }) => {
    found = report
      ? { ran: report.launched.launches?.length ?? 0, wrong: launchProblems(built.launched, report.launched) }
      : { ran: 0, wrong: ["the engine stopped the launches at its half-second limit"] };
  });
  return found;
}

async function main() {
  const optional = process.argv.includes("--optional");
  const version = spawnSync("herdr-app", ["--version"], { encoding: "utf8" });
  if (version.error?.code === "ENOENT") {
    if (optional) return console.log("[test:engine] skipped: herdr-app is not installed here.");
    console.error(
      "herdr-app is not on PATH. Install Herdr (https://herdr.dev), or pass --optional where there is none.",
    );
    process.exit(1);
  }

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "engine-test-"));
  try {
    const template = path.join(scratch, "template");
    const built = await buildEngineMod(template);
    const queue = [];
    for (let at = 0; at < built.cases.length; at += BATCH) {
      queue.push({ batch: built.cases.slice(at, at + BATCH).map((_, k) => at + k) });
    }
    const found = {
      limits: [],
      modules: [],
      rules: 0,
      broken: [],
      different: [],
      tooSlow: [],
      timings: [],
      launches: [],
    };
    let batches = 0;
    let fixed = built.fixed;
    await runChecks(scratch, template, built, queue, ({ batch }, { report }, rest) => {
      batches += 1;
      if (report) {
        Object.assign(found, { limits: report.limits, modules: report.modules, rules: report.rules });
        found.broken.push(...report.broken);
        found.different.push(...report.different);
        fixed = report.fixed;
      } else if (batch.length === 1) {
        found.tooSlow.push(built.cases[batch[0]].name);
      } else {
        // The engine stops a script after about half a second. Try again with half as much.
        const half = Math.ceil(batch.length / 2);
        rest.unshift({ batch: batch.slice(0, half) }, { batch: batch.slice(half) });
      }
    });
    if (fixed !== built.fixed) {
      found.different.push({
        name: "the questions that take no text (time, Settings)",
        node: built.fixed,
        engine: fixed,
      });
    }
    const launches = await engineLaunches(scratch, template, built);
    found.launches = launches.wrong;
    // Timed after the batches, so that no batch competes with a timed text for the processor.
    found.timings = await engineTimes(scratch, template, built, TIMED);

    console.log(version.stdout.trim().split("\n").join(", "));
    console.log(`${found.modules.length} modules loaded in the engine: ${found.modules.join(", ")}`);
    for (const { name, node, engine } of found.timings) {
      const inEngine = engine === null ? "stopped" : `${String(Math.round(engine)).padStart(4)} ms`;
      console.log(`  ${inEngine} in the engine, ${node.toFixed(1).padStart(4)} ms in Node: ${name}`);
    }
    const missing = built.modules.filter((file) => !found.modules.includes(file));
    const wrong = [...missing.map((file) => `${file} was not loaded`), ...failures(found)];
    if (wrong.length) {
      console.error(`\n${wrong.join("\n")}\n\n${wrong.length} problem(s) in Herdr's engine.`);
      process.exitCode = 1;
      return;
    }
    console.log("limits.json describes this engine");
    console.log(
      `${found.rules} rules hold for ${built.cases.length} texts, and Node and the engine give the same answers for each (${batches} runs of herdr-app check)`,
    );
    console.log(
      `the scrubber and the router answer as in Node on ${found.timings.length} timed texts, each within the time it is held to`,
    );
    console.log(
      `${launches.ran} launches end as in Node: the programs started, the tab or space opened, the toast and the History line`,
    );
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
