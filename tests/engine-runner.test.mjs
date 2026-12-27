// The parts of the in-engine test runner (tests/engine/in-engine.mjs) that need no Herdr: which
// modules it sends, which texts, which of them it times, which launches it runs against a stand-in
// for Herdr, what it writes, how it reports, and what it does without Herdr.
// The run inside the engine itself is `npm run test:engine`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildEngineMod,
  engineCases,
  failures,
  launchModules,
  launchProblems,
  pureModules,
  withStandInHost,
  writeBatch,
} from "./engine/in-engine.mjs";
import { checkLimits } from "./engine/mod/checks/facts.js";
import * as standInHost from "./engine/mod/checks/host.js";
import { runLaunches } from "./engine/mod/checks/launch.js";
import { BUDGET_MS, build, TIMED, timeOne } from "./engine/mod/checks/timing.js";
import { loadAllFixtures } from "./fixture-cases.mjs";
import { importMod, modDir } from "./helpers.mjs";

const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), "engine", "in-engine.mjs");

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "engine-runner-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("pureModules keeps a file only when nothing it imports, however far, comes from the host", (t) => {
  const dir = tempDir(t);
  const files = {
    "alone.js": "export const a = 1; // import { exec } from 'herdr' is only a comment here\n",
    "uses-alone.js": "import { a } from './alone.js';\nexport const text = 'from \"herdr\"';\nexport const b = a;\n",
    "host.js": 'import { exec } from "herdr";\nexport const run = exec;\n',
    "uses-host.js": "import { run } from './host.js';\nexport const c = run;\n",
    "lazy-host.js": "export const load = () => import('gpui-kit');\n",
    "side-effect.js": "import 'gpui-base';\nexport const d = 1;\n",
    "missing.js": "import { gone } from './not-there.js';\nexport const e = gone;\n",
    "round-a.js": "import { g } from './round-b.js';\nexport const f = g;\n",
    "round-b.js": "import { f } from './round-a.js';\nexport const g = () => f;\n",
    "notes.txt": "not a module",
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  assert.deepEqual(pureModules(dir), ["alone.js", "round-a.js", "round-b.js", "uses-alone.js"]);
});

test("pureModules sends every core module of the mod, and never its view", () => {
  const pure = pureModules(modDir());
  const all = fs.readdirSync(modDir()).filter((name) => name.endsWith(".js"));
  const expected = all.filter((name) => name.endsWith("-core.js") || ["router-local.js", "catalog.js"].includes(name));
  assert.ok(expected.length >= 7, `only ${expected.length} core modules found`);
  assert.deepEqual(
    expected.filter((name) => !pure.includes(name)),
    [],
    "a core module imports from the host",
  );
  assert.ok(!pure.includes("main.js"));
  for (const name of pure) {
    assert.doesNotMatch(fs.readFileSync(path.join(modDir(), name), "utf8"), /from "(herdr|gpui-[a-z]+)"/, name);
  }
});

test("engineCases is every fixture text, then the 300 generated texts, the same on every call", async () => {
  const fixtures = (await loadAllFixtures()).filter((c) => typeof c.text === "string");
  const cases = await engineCases();
  assert.equal(cases.length, fixtures.length + 300);
  assert.deepEqual(
    cases.slice(0, fixtures.length),
    fixtures.map(({ name, text }) => ({ name, text })),
  );
  assert.equal(cases[fixtures.length].name, "generated text, seed 20261227");
  assert.equal(cases.at(-1).name, "generated text, seed 20261526");
  assert.deepEqual(await engineCases(), cases);
});

test("buildEngineMod and writeBatch write a mod that loads, with the batch and Node's answers", async (t) => {
  const dir = path.join(tempDir(t), "mods", "engine-test");
  const built = await buildEngineMod(dir);
  assert.deepEqual(built.modules, pureModules(modDir()));
  assert.equal(built.expected.length, built.cases.length);
  for (const file of [
    "main.js",
    "mod.json",
    "checks/rules.js",
    "checks/facts.js",
    "checks/timing.js",
    "checks/modules.js",
    "checks/host.js",
    "checks/launch.js",
    ...built.modules,
    ...built.launchFiles,
  ]) {
    assert.ok(fs.existsSync(path.join(dir, file)), `${file} is missing from the throwaway mod`);
  }
  assert.ok(!fs.existsSync(path.join(dir, "checks", "data.js")), "the data is written per batch");
  // The files that talk to Herdr are there with the stand-in in Herdr's place.
  assert.deepEqual([...built.modules, ...built.launchFiles].sort(), [
    ...new Set([...built.modules, ...launchModules(modDir())].sort()),
  ]);
  assert.ok(built.launchFiles.includes("triage.js"));
  for (const file of built.launchFiles) {
    const copy = fs.readFileSync(path.join(dir, file), "utf8");
    assert.match(copy, /from "\.\/checks\/host\.js";/, file);
    assert.doesNotMatch(copy, /from "herdr"/, file);
  }

  writeBatch(dir, built, [3, 0]);
  const data = await import(pathToFileURL(path.join(dir, "checks", "data.js")).href);
  assert.deepEqual(data.CASES, [built.cases[3], built.cases[0]]);
  assert.deepEqual(data.EXPECTED, [built.expected[3], built.expected[0]]);
  assert.deepEqual(data.LIMITS, built.limits);
  assert.equal(data.TIMED_CASE, null, "a batch of cases times nothing");
  assert.equal(data.LAUNCH, false, "and launches nothing");
  const { MODULES } = await import(pathToFileURL(path.join(dir, "checks", "modules.js")).href);
  assert.deepEqual(Object.keys(MODULES), built.modules);
  assert.equal(typeof MODULES["router-local.js"].routeLocally, "function");
  // The answers are data, and the same on a second call: the timestamp of the call is not in them.
  const { answers, RULE_MODULES } = await import(pathToFileURL(path.join(dir, "checks", "rules.js")).href);
  const mods = Object.assign({}, ...RULE_MODULES.map((file) => MODULES[file]));
  assert.equal(JSON.stringify(answers(mods, built.cases[0].text)), built.expected[0]);

  // A check that times a text carries that text alone.
  writeBatch(dir, built, [], TIMED[0]);
  const timed = await import(`${pathToFileURL(path.join(dir, "checks", "data.js")).href}?timed`);
  assert.deepEqual(timed.CASES, []);
  assert.deepEqual(timed.TIMED_CASE, TIMED[0]);

  // So does the check that runs the launches.
  writeBatch(dir, built, [], null, true);
  const launch = await import(`${pathToFileURL(path.join(dir, "checks", "data.js")).href}?launch`);
  assert.deepEqual([launch.CASES, launch.TIMED_CASE, launch.LAUNCH], [[], null, true]);
});

test("launchModules is triage.js with all it imports, and refuses a launch path that reaches a view", (t) => {
  const dir = tempDir(t);
  const files = {
    "triage.js": "import { run } from 'herdr';\nimport { a } from './near.js';\nexport const go = () => run(a);\n",
    "near.js": "export const a = 1;\nexport const more = () => import('./far.js');\n",
    "far.js": "import './near.js';\nimport { exec } from \"herdr\";\nexport const b = exec;\n",
    "main.js":
      "import { View } from 'gpui-kit';\nimport { go } from './triage.js';\nexport default class extends View {}\n",
    "unused.js": "export const c = 3;\n",
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  assert.deepEqual(launchModules(dir), ["far.js", "near.js", "triage.js"]);

  fs.writeFileSync(path.join(dir, "far.js"), "import { div } from 'gpui-kit';\nexport const b = div;\n");
  assert.throws(() => launchModules(dir), /far\.js imports gpui-kit: the launch path has a stand-in for herdr alone/);
});

test("the mod's launch path talks to Herdr through calls the stand-in has, every one of them", () => {
  const reached = launchModules(modDir());
  const pure = pureModules(modDir());
  const talkToHerdr = reached.filter((file) => !pure.includes(file));
  const standIn = Object.fromEntries(Object.entries(standInHost));
  assert.ok(talkToHerdr.includes("triage.js") && talkToHerdr.length > 1, talkToHerdr.join(", "));
  for (const file of talkToHerdr) {
    const source = fs.readFileSync(path.join(modDir(), file), "utf8");
    const [, names] = /import \{([^}]+)\} from "herdr";/.exec(source) ?? [];
    assert.ok(names, `${file} is in the launch path, is not pure, and has no import from Herdr this test can read`);
    for (const name of names.split(",").map((part) => part.trim().split(" as ")[0])) {
      assert.equal(typeof standIn[name], "function", `${file} imports ${name}, and the stand-in has none`);
    }
  }
});

test("withStandInHost points the imports from Herdr at the stand-in and changes nothing else", () => {
  const source = [
    'import { exec, window as win } from "herdr";',
    "import { a } from './herdr.js';",
    "export { run } from 'herdr';",
    'const later = () => import("herdr");',
    '// import { notify } from "herdr" is only a comment here',
    'export const text = \'from "herdr"\' + "herdr" + `from "herdr"`;',
    "",
  ].join("\n");
  assert.equal(
    withStandInHost(source),
    [
      'import { exec, window as win } from "./checks/host.js";',
      "import { a } from './herdr.js';",
      'export { run } from "./checks/host.js";',
      'const later = () => import("./checks/host.js");',
      '// import { notify } from "herdr" is only a comment here',
      'export const text = \'from "herdr"\' + "herdr" + `from "herdr"`;',
      "",
    ].join("\n"),
  );
  assert.equal(withStandInHost("export const a = 1;\n"), "export const a = 1;\n");
});

test("the launches do in Node what their names say, and the same on a second run", async (t) => {
  const { launched } = await buildEngineMod(path.join(tempDir(t), "mods", "engine-test"));
  const again = await buildEngineMod(path.join(tempDir(t), "mods", "engine-test"));
  assert.equal(JSON.stringify(again.launched), JSON.stringify(launched), "a time or a count got into the record");
  assert.equal(new Set(launched.map((launch) => launch.name)).size, launched.length);
  assert.deepEqual(
    launched.map((launch) => launch.ended).filter((ended) => ended !== "launched"),
    [],
  );

  const named = (start) => {
    const found = launched.filter((launch) => launch.name.startsWith(start));
    assert.equal(found.length, 1, start);
    return found[0];
  };
  const started = (launch) => launch.asked.filter((entry) => "exec" in entry).map((entry) => entry.exec);
  const one = (launch, call) => {
    const found = launch.asked.filter((entry) => call in entry);
    assert.equal(found.length, 1, `${launch.name}: ${call}`);
    return found[0];
  };
  const history = (launch) => one(launch, "writeTextFile");

  const claude = named("a rewrite by Claude Code");
  assert.equal(claude.result.usedRewrite, true);
  assert.deepEqual(started(claude), ["sh", "claude", "rmdir", "chmod", "chmod"]);
  assert.deepEqual([one(claude, "run").run, one(claude, "run").space], ["tab.new", "space-1"]);
  assert.match(one(claude, "run").argv.at(-1), /^Profile coupon loading on checkout/);
  assert.match(one(claude, "notify").notify.body, / · Translated$/);
  assert.deepEqual(
    history(claude).lines.map((line) => [line.timestamp, line.latency_ms, line.tier, line.harness]),
    [["string", "number", "local", "claude"]],
  );
  // The rewrite program starts in the folder the step before it made, and nowhere else.
  const cli = claude.asked.find((entry) => entry.exec === "claude");
  assert.match(cli.cwd, /^\/srv\/sandbox\/person\/\.[a-z0-9-]+-rewrite\/rewrite\.000000000001$/);
  assert.equal(cli.seconds, 75);

  const pi = named("a rewrite by Pi");
  assert.equal(pi.result.usedRewrite, true);
  assert.deepEqual(started(pi).slice(0, 3), ["sh", "pi", "rmdir"]);

  const failed = named("the rewrite program fails");
  assert.equal(failed.result.usedRewrite, false);
  assert.equal(one(failed, "notify").notify.level, "warning");
  assert.match(
    one(failed, "notify").notify.body,
    /Not rewritten \(sent as typed\): Not signed in\. Run the sign-in command\./,
  );
  assert.match(one(failed, "run").argv.at(-1), /^hey so our checkout page/);

  const raw = named("raw, into a new space");
  assert.deepEqual(started(raw), ["chmod", "chmod"]);
  assert.deepEqual([one(raw, "run").run, one(raw, "run").name], ["space.new", "Checkout"]);

  const windows = named("a rewrite on Windows");
  assert.deepEqual(started(windows), ["powershell", "claude", "powershell"]);
  assert.equal(windows.result.usedRewrite, true);
  assert.match(history(windows).writeTextFile, /^C:\\Users\\sandbox-user\\/);

  const paired = named("a rewrite on a paired machine");
  assert.deepEqual(
    paired.asked.filter((entry) => "on" in entry).map((entry) => [entry.exec, entry.on]),
    [
      ["sh", "studio-2"],
      ["claude", "studio-2"],
      ["rmdir", "studio-2"],
    ],
  );
  assert.deepEqual([one(paired, "run").run, one(paired, "run").machine], ["space.new", "studio-2"]);

  const noKey = named("Jev turned on with no key");
  assert.deepEqual(
    noKey.result.stages.map((stage) => [stage.tier, stage.status]),
    [
      ["jev", "fallback"],
      ["local", "ok"],
    ],
  );
  assert.equal(one(noKey, "notify").notify.level, "warning");

  const nothingSent = named("a text the scrubber sends none of");
  assert.deepEqual(started(nothingSent), ["chmod", "chmod"]);
  assert.match(one(nothingSent, "notify").notify.body, /none of this text can be sent safely for a rewrite/);
  assert.match(one(nothingSent, "run").argv.at(-1), /^a{120}… \(\d+ characters, sum \d+\)$/);
});

test("runLaunches says how each launch ended: launched, back without one, thrown, or never back", async () => {
  const catalog = await importMod("catalog.js");
  const ends = async (executeDispatch) => [
    ...new Set((await runLaunches(executeDispatch, catalog)).map((launch) => launch.ended)),
  ];
  assert.deepEqual(await ends(async () => ({ launch: { harness: "claude" } })), ["launched"]);
  assert.deepEqual(await ends(async () => ({ plan: null })), ["returned without a launch"]);
  assert.deepEqual(
    await ends(async () => {
      throw new Error("Nothing to launch");
    }),
    ["threw: Nothing to launch"],
  );
  assert.deepEqual(await ends(() => new Promise(() => {})), ["still waiting after 2000 turns"]);
});

test("launchProblems says where a launch in the engine parted from Node's, or that it never loaded", () => {
  const inNode = [
    {
      name: "one",
      ended: "launched",
      result: { usedRewrite: true },
      asked: [{ run: "tab.new" }, { notify: { level: "success" } }],
    },
    { name: "two", ended: "launched", result: null, asked: [] },
  ];
  const same = JSON.parse(JSON.stringify(inNode));
  assert.deepEqual(launchProblems(inNode, { launches: same }), []);

  const other = JSON.parse(JSON.stringify(inNode));
  other[0].asked[1].notify.level = "warning";
  other[1].ended = "threw: Nothing to launch";
  assert.deepEqual(launchProblems(inNode, { launches: other }), [
    'a launch in the engine (one): asked.1.notify.level is not as in Node\n    Node:   "success"\n    engine: "warning"',
    'a launch in the engine (two): ended is not as in Node\n    Node:   "launched"\n    engine: "threw: Nothing to launch"',
  ]);
  assert.deepEqual(launchProblems(inNode, { launches: [same[0], { ...same[1], asked: [{ exec: "sh" }] }] }), [
    'a launch in the engine (two): asked.0 is not as in Node\n    Node:   nothing\n    engine: {"exec":"sh"}',
  ]);
  assert.deepEqual(launchProblems(inNode, { launches: [same[0]] }), [
    `a launch in the engine (two): the launch itself is not as in Node\n    Node:   ${JSON.stringify(inNode[1])}\n    engine: nothing`,
  ]);
  assert.deepEqual(launchProblems(inNode, { notLoaded: "invalid group" }), [
    "the launch path did not load in the engine: invalid group",
  ]);
});

test("the questions that take no text have the answers the rules expect, here in Node", async (t) => {
  const built = await buildEngineMod(path.join(tempDir(t), "mods", "engine-test"));
  const fixed = JSON.parse(built.fixed);
  assert.deepEqual(fixed.fresh, [true, true, false, false, false, false, false, false, false]);
  assert.deepEqual(
    fixed.rewriteChoices.map((choice) => choice.label),
    ["Same as the agent", "Claude Code · Claude Opus", "Pi · Default"],
    "Codex is not offered for the rewrite",
  );
  assert.deepEqual(fixed.rewriteChoiceText, ["Same as the agent", "Pi · pi:default"]);
  assert.deepEqual(
    fixed.permissionSwitch.map((text) => text.label),
    ["YOLO On", "On for Codex, Pi", "Safe Default"],
  );
  assert.deepEqual(fixed.cloudRouting, [
    true,
    false,
    { jevEnabled: true, jevConsent: true },
    { jevEnabled: false },
    true,
    false,
  ]);
});

test("every timed text has a name of its own, a limit, and an answer well inside that limit in Node", async (t) => {
  const { mods } = await buildEngineMod(path.join(tempDir(t), "mods", "engine-test"));
  assert.equal(new Set(TIMED.map((spec) => spec.name)).size, TIMED.length);
  for (const by of ["scrubber", "router"]) {
    for (const kb of [16, 64]) {
      const prose = TIMED.find((spec) => spec.name === `the ${by} on ${kb} KB of ordinary prose`);
      assert.equal(prose?.within, BUDGET_MS, `${by}, ${kb} KB of ordinary prose is held to the budget`);
    }
    assert.ok(TIMED.filter((spec) => spec.by === by).length > 4, `${by}: no constructed texts`);
  }
  for (const spec of TIMED) {
    assert.equal(build(spec).length, (spec.before ?? "").length + spec.length + (spec.after ?? "").length, spec.name);
    // No text may be allowed more than half of what the engine allows a script.
    assert.ok(spec.within >= BUDGET_MS && spec.within <= 250, spec.name);
    const { ms, answer } = timeOne(mods, spec);
    assert.ok(ms >= 0 && ms < spec.within / 2, `${spec.name}: ${ms} ms in Node`);
    assert.deepEqual(timeOne(mods, spec).answer, answer, `${spec.name}: two answers for one text`);
  }
});

test("failures is empty for a clean run and names every kind of problem otherwise", () => {
  const inTime = { name: "the router on a made-up text", within: 100, node: 0.2, engine: 100, same: true };
  const clean = { limits: [], broken: [], different: [], tooSlow: [], timings: [inTime], launches: [] };
  assert.deepEqual(failures(clean), []);
  const lines = failures({
    limits: ["Intl is listed as missing, and this engine has it"],
    tooSlow: ["sample.jsonl#7"],
    timings: [
      inTime,
      { ...inTime, name: "a slow text", engine: 100.1 },
      { ...inTime, name: "a stopped text", engine: null, same: null },
      { ...inTime, name: "a text with two answers", same: false },
    ],
    broken: Array.from({ length: 12 }, (_, k) => ({ rule: "a rule", name: `sample.jsonl#${k}`, message: "it broke" })),
    different: [{ name: "sample.jsonl#2", node: '{"a":1}', engine: '{"a":2}' }],
    launches: ["the launch path did not load in the engine: invalid group"],
  });
  assert.deepEqual(lines.slice(0, 7), [
    "limits.json: Intl is listed as missing, and this engine has it",
    "the launch path did not load in the engine: invalid group",
    "the engine stopped at its time limit on one text alone: sample.jsonl#7",
    "a slow text took 100.1 ms in the engine (it is held to 100 ms)",
    "the engine stopped a stopped text at its half-second limit",
    "Node and the engine answer differently for a text with two answers",
    "rule broken in the engine: a rule\n    sample.jsonl#0: it broke",
  ]);
  assert.equal(lines.at(-2), "... and 2 more broken");
  assert.equal(
    lines.at(-1),
    'Node and the engine answer differently for sample.jsonl#2\n    Node:   {"a":1}\n    engine: {"a":2}',
  );
  assert.equal(lines.length, 3 + 3 + 10 + 1 + 1);
});

test("checkLimits reports each kind of entry that is not true where it runs", () => {
  // Run here, in Node, every entry below is false except the made-up global: Node is not the engine.
  const wrong = checkLimits(
    {
      missingGlobals: { Intl: "", NoSuchGlobalAnywhere: "" },
      throwingGlobals: { queueMicrotask: "", NoSuchFunctionAnywhere: "" },
      differentGlobals: { Buffer: "", Map: "" },
      limitedObjects: { console: ["log"] },
      undefinedValues: { "import.meta.url": "", "import.meta.other": "" },
      differentMethods: { localeCompare: "", toLocaleString: "", toFixed: "" },
      unsupportedRegex: { vFlag: "", lookbehind: "" },
      frozenPrototypes: { Map: "" },
    },
    import.meta.url,
  );
  const plainObjectLine = "obj.constructor = value on a plain {} is listed as throwing, and here it works";
  assert.deepEqual(
    wrong.filter((line) => !line.startsWith("console is listed") && line !== plainObjectLine),
    [
      "Intl is listed as missing, and this engine has it",
      "queueMicrotask is listed as throwing when called, and here the call went through",
      "NoSuchFunctionAnywhere is listed as a function that throws, and here it is undefined",
      "Buffer is listed as different from Node's, and here it is not as the entry says",
      "no check is written for Map",
      "import.meta.url is listed as undefined, and here it is string",
      "no check is written for import.meta.other",
      "localeCompare is listed as different from Node, and here it behaves like Node",
      "toLocaleString is listed as different from Node, and here it behaves like Node",
      "no check is written for toFixed",
      "vFlag is listed as unsupported, and here /[\\p{L}--[a-z]]/v is accepted",
      "no check is written for lookbehind",
      "Map.prototype is listed as frozen, and here it is not",
    ],
  );
  assert.equal(wrong.filter((line) => line.startsWith("console is listed with log, and here it has ")).length, 1);
  // Under the parity preload Object.prototype is frozen, as in the engine, and the last line goes away.
  assert.equal(wrong.includes(plainObjectLine), !Object.isFrozen(Object.prototype));
});

test("the runner needs Herdr: without it --optional says skipped and passes, and a plain run fails", (t) => {
  const emptyPath = tempDir(t);
  const run = (...args) =>
    spawnSync(process.execPath, [RUNNER, ...args], {
      encoding: "utf8",
      env: { ...process.env, PATH: emptyPath, Path: emptyPath },
    });
  const optional = run("--optional");
  assert.equal(optional.status, 0, optional.stderr);
  assert.match(optional.stdout, /^\[test:engine\] skipped: herdr-app is not installed here\.$/m);
  const required = run();
  assert.equal(required.status, 1);
  assert.match(required.stderr, /herdr-app is not on PATH/);
});
