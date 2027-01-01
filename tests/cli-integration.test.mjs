// The command line as a script meets it: cli.mjs started as a program of its own, in a made-up home
// folder, with stand-ins for Herdr and for the agents on PATH. Nothing here reads the real settings,
// asks a real agent or reaches the network: every request is caught, and noted.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { packRelease } from "../scripts/pack-release.mjs";
import { importMod, modDir, REPO_ROOT, REWRITE_BASE_NAME, readBrand } from "./helpers.mjs";

const SLUG = readBrand().slug;
const CLI = path.join(modDir(), "cli.mjs");
const { version: VERSION } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
const WINDOWS = process.platform === "win32";
// The stand-ins are scripts with a #! line, which Windows cannot start.
const POSIX = { skip: WINDOWS ? "the stand-in programs need a POSIX system" : false };

const { useCliHost } = await import(pathToFileURL(CLI).href);
useCliHost();
const host = await import(pathToFileURL(path.join(modDir(), "cli-host.mjs")).href);
const { runCli } = await importMod("cli-run.js");
const learn = await importMod("learn-core.js");
const core = await importMod("cli-core.js");
const { IMAGE_ONLY_FALLBACK_PROMPT, TRANSLATOR_IMAGE_RULE } = await importMod("rewrite-core.js");

// ---- A made-up computer ----

/** Herdr: `ls` prints herdr.json, `do` opens a tab in it. Both are noted in calls.jsonl. */
const HERDR = `#!/usr/bin/env node
const fs = require("node:fs");
const root = process.env.TEST_ROOT;
const args = process.argv.slice(2);
fs.appendFileSync(root + "/calls.jsonl", JSON.stringify({ bin: "herdr-app", args, home: process.env.HERDR_APP_HOME }) + "\\n");
const herdr = JSON.parse(fs.readFileSync(root + "/herdr.json", "utf8"));
if (herdr.down) { console.error("herdr-app: no Herdr window"); process.exit(2); }
if (args[0] === "ls") console.log(JSON.stringify({ spaces: herdr.spaces, recent: [] }));
else if (herdr.refuses) { console.error(JSON.stringify({ error: herdr.refuses })); process.exit(1); }
else {
  const what = JSON.parse(args[2]);
  const tab = { id: "b-new", name: what.tab ?? what.name, terminals: [{ terminal: "t77", pane: "p1" }] };
  if (args[1] === "space.new") herdr.spaces.push({ id: "s-new", name: what.name, folder: what.folder, tabs: [tab] });
  else herdr.spaces.find((space) => space.id === what.space).tabs.push(tab);
  fs.writeFileSync(root + "/herdr.json", JSON.stringify(herdr));
  console.log(herdr.silent ? "opened" : JSON.stringify({ terminal: "t77" }));
}
`;

/** An agent's CLI: signed in as agents.json says, with its usage and its one rewrite. */
const AGENT = `#!/usr/bin/env node
const fs = require("node:fs");
const root = process.env.TEST_ROOT;
const args = process.argv.slice(2);
const agents = JSON.parse(fs.readFileSync(root + "/agents.json", "utf8"));
fs.appendFileSync(root + "/calls.jsonl", JSON.stringify({ bin: "claude", args, cwd: process.cwd() }) + "\\n");
if (args[0] === "auth") console.log(JSON.stringify({ loggedIn: agents.signedIn }));
else if (args.includes("--version")) console.log("2.1.300 (Claude Code)");
else if (args.at(-1) === "/usage") {
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 0, total_cost_usd: 0, result: agents.usage }));
} else if (agents.rewrite) console.log(JSON.stringify({ type: "result", structured_output: agents.rewrite }));
else { console.error("no rewrite today"); process.exit(1); }
`;

/**
 * The shell, but for one step: the rewrite's folder is made in the home the system has on record for
 * the account, whatever HOME says, and that is the real one of whoever runs this test.
 */
const SHELL = `#!/bin/sh
case "$2" in
  *rewrite.XXXXXXXXXXXX*) mkdir -p "$HOME/${REWRITE_BASE_NAME}" && exec mktemp -d "$HOME/${REWRITE_BASE_NAME}/rewrite.XXXXXXXXXXXX" ;;
  *) exec /bin/sh "$@" ;;
esac
`;

/** Loaded before cli.mjs: no request leaves, and each is noted with what was sent. */
const TRAP = `import fs from "node:fs";
globalThis.fetch = async (url, { body } = {}) => {
  fs.appendFileSync(process.env.TEST_ROOT + "/requests.jsonl", JSON.stringify({ url: String(url), body }) + "\\n");
  if (process.env.TEST_JEV) {
    // Jev itself, which says yes to every question and picks the first of every choice.
    const say = ({ type, criteria }) =>
      type === "noul" ? { noul: 0.95 } : type === "score" ? { score: 2, conf: 1 } : { choice: Object.keys(criteria)[0], conf: 1 };
    const questions = Object.entries(JSON.parse(body).questions);
    return new Response(JSON.stringify({ answers: Object.fromEntries(questions.map(([key, one]) => [key, say(one)])) }));
  }
  const said = process.env.TEST_PLACE_ANSWER;
  if (!said || !String(body).includes("is_destination")) throw new Error("no network in a test");
  return new Response(JSON.stringify({ answers: { is_destination: { noul: Number(said) } } }), { status: 200 });
};
if (process.env.TEST_NODE) Object.defineProperty(process, "versions", { value: { ...process.versions, node: process.env.TEST_NODE } });
`;

function makeComputer(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cli-run-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const at = (...parts) => path.join(root, ...parts);
  for (const folder of ["home", "app", "bin", "work"]) fs.mkdirSync(at(folder));
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), typeof text === "string" ? text : JSON.stringify(text));
  };
  const read = (name) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), "utf8") : null);
  const lines = (name) => (read(name) ?? "").split("\n").filter(Boolean).map(JSON.parse);
  write("trap.mjs", TRAP);
  write("herdr.json", { spaces: [] });
  write("agents.json", { signedIn: true });
  if (WINDOWS) fs.copyFileSync(process.execPath, at("bin", "claude.exe"));
  else {
    fs.symlinkSync(process.execPath, at("bin", "node"));
    for (const [name, text] of Object.entries({ "herdr-app": HERDR, claude: AGENT, sh: SHELL })) {
      fs.writeFileSync(at("bin", name), text, { mode: 0o755 });
    }
  }
  const env = {
    HOME: at("home"),
    USERPROFILE: at("home"),
    HERDR_APP_HOME: at("app"),
    TEST_ROOT: root,
    PATH: WINDOWS ? at("bin") : [at("bin"), "/usr/bin", "/bin"].join(path.delimiter),
    ...(WINDOWS ? { SystemRoot: process.env.SystemRoot, TEMP: root } : { TMPDIR: root }),
  };

  /** Runs the command. `input` is a text, null for an input that is empty, or "open" for one that never ends. */
  const cli = (args, { input = null, cwd = at("work"), script = CLI, more = {} } = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--import", pathToFileURL(at("trap.mjs")).href, script, ...args], {
        cwd,
        env: { ...env, ...more },
        stdio: ["pipe", "pipe", "pipe"],
      });
      const said = { stdout: "", stderr: "" };
      child.stdout.setEncoding("utf8").on("data", (part) => (said.stdout += part));
      child.stderr.setEncoding("utf8").on("data", (part) => (said.stderr += part));
      child.stdin.on("error", () => {});
      if (input !== "open") child.stdin.end(input ?? "");
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, ...said }));
    });
  return {
    ...{ at, write, read, lines, cli, env },
    config: (settings) => write(`app/${SLUG}.json`, settings),
    data: (name) => read(`app/data/${SLUG}/${name}`),
    /** What Herdr was asked to do. */
    asked: () =>
      lines("calls.jsonl")
        .filter(({ bin, args }) => bin === "herdr-app" && args[0] === "do")
        .map(({ args }) => ({ command: args[1], ...JSON.parse(args[2]) })),
    requests: () => lines("requests.jsonl"),
    /** The one JSON object on standard output. */
    json: async (args, how) => {
      const ended = await cli(["--json", ...args], how);
      assert.equal(ended.stderr, "", "with --json nothing goes to standard error");
      assert.equal(ended.stdout.trim().split("\n").length, 1, ended.stdout);
      const answer = JSON.parse(ended.stdout);
      assert.equal(answer.schema, 1);
      assert.equal(answer.exitCode, ended.code);
      assert.ok(!/herdr\.localhost/.test(ended.stdout), "a link made for one person's setup");
      return answer;
    },
  };
}

/** Learning switched on, with one folder learned under a name of its own. */
function teach(computer, name = "kestrel") {
  const folder = computer.at("home", "code", name);
  fs.mkdirSync(folder, { recursive: true });
  const month = new Date().toISOString().slice(0, 7);
  const place = { path: folder, name, nicknames: [], approved: true, needsTick: false, used: month, agedOn: null };
  const home = computer.at("home");
  computer.config({ learnPlaces: true, learnHabits: false, learnRules: learn.LEARN_RULES_VERSION ?? 2 });
  computer.write(
    `app/data/${SLUG}/learned.json`,
    learn.serializeLearned({ ...learn.emptyLearned(), places: [place], home }, new Date().toISOString().slice(0, 10)),
  );
  return folder;
}

// ---- Starting it ----

test("--help and --version answer at once and start nothing", async (t) => {
  const computer = makeComputer(t);
  const help = await computer.cli(["--help"]);
  assert.deepEqual([help.code, help.stdout, help.stderr], [0, core.CLI_USAGE, ""]);
  const version = await computer.cli(["-V"], { input: "open" });
  assert.deepEqual([version.code, version.stdout, version.stderr], [0, `${VERSION}\n`, ""]);
  assert.deepEqual([computer.lines("calls.jsonl"), computer.requests()], [[], []]);
});

test("it runs when it is started through a link", async (t) => {
  const computer = makeComputer(t);
  const link = computer.at("bin", "zs.mjs");
  try {
    fs.symlinkSync(CLI, link);
  } catch (err) {
    if (!WINDOWS) throw err;
    return t.skip("this account may not make links");
  }
  assert.equal((await computer.cli(["--version"], { script: link })).stdout, `${VERSION}\n`);
});

test("an older Node gets one plain line", async (t) => {
  const { code, stdout, stderr } = await makeComputer(t).cli(["--version"], { more: { TEST_NODE: "20.19.0" } });
  assert.deepEqual([code, stdout], [2, ""]);
  assert.equal(stderr, "This needs Node 22 or newer. This is Node 20.19.0.\n");
});

/** Unpacks a zip whose files are stored as they are, which is how releases are packed. */
function unpackStored(zip, into) {
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50; ) {
    assert.equal(zip.readUInt16LE(at + 8), 0, "a packed file");
    const size = zip.readUInt32LE(at + 18);
    const nameEnd = at + 30 + zip.readUInt16LE(at + 26);
    const name = zip.toString("utf8", at + 30, nameEnd);
    const start = nameEnd + zip.readUInt16LE(at + 28);
    if (!name.endsWith("/")) {
      fs.mkdirSync(path.dirname(path.join(into, name)), { recursive: true });
      fs.writeFileSync(path.join(into, name), zip.subarray(start, start + size));
    }
    at = start + size;
  }
}

test("the release zip runs, also inside somebody's CommonJS project", async (t) => {
  const computer = makeComputer(t);
  // A throwaway repository with the files as they are now, so that what is not committed yet is tested too.
  const repo = computer.at("repo");
  for (const name of ["mods", "keys.json", "RECIPE.md", "LICENSE", "package.json", "brand.json", "CHANGELOG.md"]) {
    fs.cpSync(path.join(REPO_ROOT, name), path.join(repo, name), { recursive: true });
  }
  computer.write("gitconfig", "");
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const git = (...args) => {
    const who = ["-c", "user.name=Sample", "-c", "user.email=sample@example.com", "-c", "core.autocrlf=false"];
    const env = { ...clean, GIT_CONFIG_GLOBAL: computer.at("gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
    const ran = spawnSync("git", [...who, ...args], { cwd: repo, encoding: "utf8", env });
    assert.equal(ran.status, 0, ran.stderr);
  };
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "-m", "sample");
  const { archive } = packRelease({ root: repo, tag: `v${VERSION}`, outDir: computer.at("dist") });

  computer.write("project/package.json", { type: "commonjs" });
  unpackStored(fs.readFileSync(computer.at("dist", archive)), computer.at("project"));
  const script = computer.at("project", path.basename(archive, ".zip"), "mods", SLUG, "cli.mjs");
  const help = await computer.cli(["--help"], { script });
  assert.deepEqual([help.code, help.stdout, help.stderr], [0, core.CLI_USAGE, ""]);
  const plan = await computer.json(["--dry-run", "--agent", "claude", "Fix the login bug"], { script });
  assert.deepEqual([plan.ok, plan.agent, plan.finalPrompt], [true, "claude", "Fix the login bug"]);
});

// ---- What is refused ----

test("a wrong command line is refused before anything is asked", async (t) => {
  const computer = makeComputer(t);
  computer.write("work/note.txt", "x");
  const wrong = [
    [["--nope", "hi"], /Unknown option "--nope"/],
    [["--folder", "not-there", "hi"], /There is no folder .*not-there/],
    [["--folder", "note.txt", "hi"], /There is no folder/],
    [["--attach", "not-there.png", "hi"], /There is no file .*not-there\.png/],
    [["--attach", ".", "hi"], /There is no file/],
    [[], /There is no prompt/],
    [["   "], /There is no prompt/],
  ];
  for (const [args, why] of wrong) {
    const answer = await computer.json(args);
    assert.deepEqual([answer.ok, answer.exitCode], [false, 2], args.join(" "));
    assert.match(answer.error, why);
  }
  const plain = await computer.cli(["--nope", "hi"]);
  assert.deepEqual([plain.code, plain.stdout], [2, ""]);
  assert.match(plain.stderr, /^Error: Unknown option/);
  const words = await computer.cli(["--nope", "--", "fix", "--json"]);
  assert.match(words.stderr, /^Error: Unknown option/, "--json after -- is text");
  assert.deepEqual(computer.lines("calls.jsonl"), []);
});

test("after -- everything is the prompt, and no flag in it counts", POSIX, async (t) => {
  const computer = makeComputer(t);
  const answer = await computer.json(["--dry-run", "--", "--save --no-yolo fix it", "--agent"]);
  assert.deepEqual([answer.ok, answer.action], [true, "dry-run"]);
  assert.equal(answer.finalPrompt, "--save --no-yolo fix it --agent");
  // --json after -- is text, so the error is a plain one.
  const plain = await computer.cli(["--agent", "nobody", "--", "fix", "--json"]);
  assert.deepEqual([plain.code, plain.stdout], [2, ""]);
  assert.match(plain.stderr, /^Error: /);
});

test("no agent, every agent signed out, and a model of another agent are refused", POSIX, async (t) => {
  const computer = makeComputer(t);
  const refusal = async (args, why) => {
    const answer = await computer.json(args);
    assert.deepEqual([answer.ok, answer.exitCode], [false, 2]);
    assert.match(answer.error, why);
  };
  await refusal(["--agent", "codex", "fix it"], /Codex.* is not installed/);
  await refusal(["--model", "no-such-model", "fix it"], /No model is called "no-such-model"/);
  await refusal(["--agent", "claude", "--model", "gpt-6-sol", "fix it"], /no model called|No model is called/i);
  computer.write("agents.json", { signedIn: false });
  await refusal(["fix it"], /signed out/);
  computer.config({ authBypass: true });
  assert.equal((await computer.json(["--dry-run", "fix it"])).ok, true);
  fs.rmSync(computer.at("bin", "claude"));
  await refusal(["fix it"], /No agent is installed/);
  assert.deepEqual(computer.asked(), []);
});

// ---- Standard input ----

test("the prompt is read from a pipe, with - and without", POSIX, async (t) => {
  const computer = makeComputer(t);
  const piped = { input: "\ufeffFix the  login bug\n" };
  for (const args of [["--dry-run"], ["--dry-run", "-"]]) {
    assert.equal((await computer.json(args, piped)).finalPrompt, "Fix the  login bug");
  }
  // With words on the command line nobody waits for a pipe that never ends.
  assert.equal((await computer.json(["--dry-run", "From the words"], { input: "open" })).finalPrompt, "From the words");
});

test("an input that is too long or never ends is refused", async (t) => {
  const computer = makeComputer(t);
  const [long, endless, asked] = await Promise.all([
    computer.json(["-"], { input: "a".repeat(core.CLI_STDIN_MAX_BYTES + 1) }),
    computer.json(["--save"], { input: "open" }),
    // Asked for with -, the input may take as long as the whole run may.
    computer.json(["--save", "--timeout", "6", "-"], { input: "open" }),
  ]);
  assert.deepEqual([long.exitCode, long.error], [2, "Standard input is over 512 KB."]);
  assert.deepEqual([endless.exitCode, endless.error], [2, "Standard input did not end within 5 seconds."]);
  assert.deepEqual([asked.exitCode, asked.error], [2, "Standard input did not end within 6 seconds."]);
  assert.deepEqual([computer.data("notes.md"), computer.lines("calls.jsonl")], [null, []]);
});

// ---- A dry run ----

test("a dry run shows the plan and leaves nothing behind", POSIX, async (t) => {
  const computer = makeComputer(t);
  const foreign = '{"zeroshot:auth":{"claude":{"status":"signed_out"}}}';
  computer.write("app/shared.json", foreign);
  const answer = await computer.json(["--dry-run", "Fix the login bug"]);
  assert.deepEqual([answer.ok, answer.action, answer.dryRun, answer.agent], [true, "dry-run", true, "claude"]);
  assert.deepEqual([answer.finalPrompt, answer.folder], ["Fix the login bug", computer.at("work")]);
  assert.deepEqual([answer.terminal, answer.focusCommand, answer.warnings], [null, null, []]);
  assert.deepEqual([computer.asked(), computer.requests(), computer.data("history.jsonl")], [[], [], null]);
  assert.equal(computer.read("app/shared.json"), foreign);

  computer.write("herdr.json", { down: true });
  const alone = await computer.json(["--dry-run", "Fix the login bug"]);
  assert.equal(alone.ok, true);
  assert.match(alone.warnings.join("\n"), /Herdr did not answer/);
});

const LONG = `Please rework the sign-in page. ${"It should remember the last account and say why a sign-in failed. ".repeat(8)}`;
const REWRITE = { title: "Rework sign-in", rewritten_prompt: "Rework the sign-in page as described.", workstreams: [] };

test("a dry run pays for a rewrite only with --rewrite", POSIX, async (t) => {
  const computer = makeComputer(t);
  computer.write("agents.json", { signedIn: true, rewrite: REWRITE });
  const rewrites = () => computer.lines("calls.jsonl").filter(({ args }) => args.includes("--json-schema")).length;
  const plain = await computer.json(["--dry-run", LONG]);
  assert.deepEqual([plain.rewriteNeeded, plain.usedRewrite, rewrites()], [true, false, 0]);
  assert.match(plain.warnings.join("\n"), /Add --rewrite/);
  const shown = await computer.json(["--dry-run", "--rewrite", LONG]);
  assert.deepEqual([shown.rewriteNeeded, shown.usedRewrite, rewrites()], [true, true, 1]);
  assert.equal(shown.tabTitle, REWRITE.title);
  assert.ok(shown.finalPrompt.includes(REWRITE.rewritten_prompt) && shown.finalPrompt.includes(LONG.trim()));
  assert.deepEqual(computer.asked(), []);
});

// ---- A launch ----

test("a launch opens one tab, says where it is, and writes one line of History", POSIX, async (t) => {
  const computer = makeComputer(t);
  teach(computer);
  const learned = computer.data("learned.json");
  computer.write("herdr.json", { spaces: [{ id: "s1", name: "Work", folder: computer.at("work"), tabs: [] }] });
  computer.write("work/shot.png", "x");
  const answer = await computer.json(["--attach", "shot.png", "Fix the login bug"]);
  assert.deepEqual([answer.ok, answer.error, answer.action], [true, null, "launch"]);
  assert.deepEqual([answer.spaceId, answer.spaceName, answer.tabId, answer.terminal], ["s1", "Work", "b-new", "t77"]);
  assert.equal(answer.focusCommand, "herdr-app do pane.focus --terminal t77");
  assert.ok(!("finalPrompt" in answer), "a real launch does not repeat the prompt");

  const [tab, ...others] = computer.asked();
  assert.equal(others.length, 0);
  assert.deepEqual([tab.command, tab.space, tab.focus], ["tab.new", "s1", false]);
  const typed = JSON.stringify(tab);
  assert.ok(typed.includes("Fix the login bug") && typed.includes(computer.at("work", "shot.png")));

  const [line, ...more] = computer.data("history.jsonl").trim().split("\n");
  assert.equal(more.length, 0);
  assert.equal(Object.keys(JSON.parse(line)).length, 9);
  assert.ok(!/login|shot\.png|cli-run-/i.test(line), line);
  assert.equal(computer.data("learned.json"), learned);
  assert.deepEqual([computer.requests(), computer.read("app/shared.json")], [[], null]);
  assert.ok(
    computer.lines("calls.jsonl").every((call) => call.bin !== "herdr-app" || call.home === computer.at("app")),
    "herdr-app was not told which Herdr",
  );
  assert.ok(
    computer.lines("calls.jsonl").every((call) => call.bin !== "claude" || call.cwd !== computer.at("work")),
    "an agent's CLI was started in the folder the command ran in",
  );
});

test("a folder with no open space gets one, and --focus is passed on", POSIX, async (t) => {
  const computer = makeComputer(t);
  const { code, stdout } = await computer.cli(["--focus", "--model", "opus", "Fix the login bug"]);
  assert.equal(code, 0);
  assert.match(stdout, /^Agent: claude\nModel: opus\n/);
  assert.match(stdout, /^Terminal: t77$/m);
  const [space] = computer.asked();
  assert.deepEqual([space.command, space.focus, space.folder], ["space.new", true, computer.at("work")]);
});

const SECRET = "hunter2 is the db password, rotate it";

test("a real launch prints none of the prompt's words, in JSON and as plain text", POSIX, async (t) => {
  const computer = makeComputer(t);
  const work = { id: "s1", name: "Work", folder: computer.at("work"), tabs: [] };
  for (const [spaces, flags, spaceName, silent] of [
    [[work], [], "Work", false],
    [[work], ["--new-space", "ops"], "ops", false],
    // Herdr names a new space by the title, and that is made of the prompt.
    [[], [], null, false],
    [[], [], null, true],
  ]) {
    computer.write("herdr.json", { spaces, silent });
    const launched = await computer.cli(["--json", "--mode", "raw", ...flags, SECRET]);
    computer.write("herdr.json", { spaces, silent });
    const plain = await computer.cli(["--mode", "raw", ...flags, SECRET]);
    assert.deepEqual([launched.code, plain.code], [0, 0]);
    for (const { stdout, stderr } of [launched, plain]) assert.doesNotMatch(stdout + stderr, /hunter2|password|rotate/);
    const answer = JSON.parse(launched.stdout);
    assert.deepEqual([answer.ok, answer.tabTitle, answer.spaceName], [true, null, spaceName]);
    assert.deepEqual([answer.tabId, answer.terminal], ["b-new", "t77"], "the ids say which one it is");
    assert.match(plain.stdout, /^Tab: b-new$/m);
    assert.match(plain.stdout, spaceName ? new RegExp(`^Space: ${spaceName}$`, "m") : /^Space: s-new$/m);
  }
  const titles = computer.asked().map((asked) => (asked.command === "tab.new" ? asked.name : asked.tab));
  assert.ok(
    titles.every((title) => title.includes("hunter2")),
    "the tab itself is still named",
  );

  computer.write("herdr.json", { spaces: [] });
  const shown = await computer.json(["--dry-run", "--mode", "raw", SECRET]);
  assert.match(shown.tabTitle, /hunter2/);
  assert.equal(shown.spaceName, shown.tabTitle);
  const named = await computer.json(["--dry-run", "--new-space", "ops", SECRET]);
  assert.equal(named.spaceName, "ops");

  const dash = [await computer.cli([`- ${SECRET}`]), await computer.cli(["--json", `- ${SECRET}`])];
  for (const { code, stdout, stderr } of dash) {
    assert.equal(code, 2);
    assert.match(stdout + stderr, /Unknown option/);
    assert.doesNotMatch(stdout + stderr, /hunter2|password|rotate/);
  }
});

test("--folder takes a ~ that the shell left standing", POSIX, async (t) => {
  const computer = makeComputer(t);
  fs.mkdirSync(computer.at("home", "code"));
  for (const args of [["--folder=~/code"], ["--folder", "~/code"]]) {
    const answer = await computer.json(["--dry-run", ...args, "Fix it"]);
    assert.deepEqual([answer.ok, answer.folder], [true, computer.at("home", "code")]);
  }
  const gone = await computer.json(["--dry-run", "--folder=~/nothing", "Fix it"]);
  assert.equal(gone.exitCode, 2);
  assert.ok(gone.error.includes(computer.at("home", "nothing")), gone.error);
});

test("a folder reached through a link goes to the space that is open there", POSIX, async (t) => {
  const computer = makeComputer(t);
  fs.symlinkSync(computer.at("work"), computer.at("link"));
  computer.write("herdr.json", { spaces: [{ id: "s1", name: "Work", folder: computer.at("work"), tabs: [] }] });
  assert.equal((await computer.json(["--dry-run", "--folder", computer.at("link"), "Fix it"])).spaceId, "s1");
});

test("the tab is found again when Herdr's answer names no terminal", POSIX, async (t) => {
  const computer = makeComputer(t);
  computer.write("herdr.json", { silent: true, spaces: [] });
  const answer = await computer.json(["Fix the login bug"]);
  assert.deepEqual([answer.ok, answer.spaceId, answer.tabId, answer.terminal], [true, "s-new", "b-new", "t77"]);
});

test("a launch Herdr refuses, or cannot hear, ends with 1", POSIX, async (t) => {
  const computer = makeComputer(t);
  computer.write("herdr.json", { spaces: [], refuses: "That folder is locked." });
  const no = await computer.json(["Fix the login bug"]);
  assert.deepEqual([no.ok, no.exitCode, no.error], [false, 1, "That folder is locked."]);
  assert.equal(computer.asked().length, 1, "asked once");
  computer.write("herdr.json", { down: true });
  const down = await computer.json(["Fix the login bug"]);
  assert.equal(down.exitCode, 1);
  assert.match(down.error, /nothing was launched/);
  assert.deepEqual([computer.asked().length, computer.data("history.jsonl")], [1, null]);
});

test("the prompt launches as typed when the rewrite fails, and the answer says so", POSIX, async (t) => {
  const computer = makeComputer(t);
  const answer = await computer.json([LONG]);
  assert.deepEqual([answer.ok, answer.rewriteNeeded, answer.usedRewrite], [true, true, false]);
  assert.match(answer.rewriteFailure, /no rewrite today/);
  assert.ok(JSON.stringify(computer.asked()[0]).includes(LONG.trim()));
});

test("usage is looked up for Auto, and not with --no-quota or an agent named", POSIX, async (t) => {
  const computer = makeComputer(t);
  computer.write("agents.json", { signedIn: true, usage: "Current session: 99% used · Resets 4pm (UTC)" });
  const looked = () => computer.lines("calls.jsonl").filter(({ args }) => args.at(-1) === "/usage").length;
  await computer.json(["--dry-run", "--no-quota", "Fix it"]);
  await computer.json(["--dry-run", "--agent", "claude", "Fix it"]);
  assert.equal(looked(), 0);
  assert.match((await computer.json(["--dry-run", "Fix it"])).quotaWarning, /Claude/);
  assert.equal(looked(), 1);
});

test("with the rewrite's agent at its limit the text goes as typed, unasked", POSIX, async (t) => {
  const computer = makeComputer(t);
  const usage = "Current session: 99% used · Resets 4pm (UTC)";
  computer.write("agents.json", { signedIn: true, usage, rewrite: REWRITE });
  const answer = await computer.json([LONG]);
  assert.deepEqual([answer.ok, answer.rewriteNeeded, answer.usedRewrite], [true, true, false]);
  assert.match(answer.rewriteFailure, /Claude Code is at (?:your quota reserve|its quota limit)/);
  assert.ok(!computer.lines("calls.jsonl").some(({ args }) => args.includes("--json-schema")), "it was asked");
  assert.ok(JSON.stringify(computer.asked()[0]).includes(LONG.trim()));
});

test("YOLO is as Settings say, and --no-yolo keeps the agent's questions", POSIX, async (t) => {
  const computer = makeComputer(t);
  const skips = () => JSON.stringify(computer.asked().at(-1).argv).includes("--dangerously-skip-permissions");
  await computer.json(["Fix the login bug"]);
  assert.equal(skips(), false);
  computer.config({ yolo: true });
  await computer.json(["Fix the login bug"]);
  assert.equal(skips(), true);
  await computer.json(["--no-yolo", "Fix the login bug"]);
  assert.equal(skips(), false);
});

test("stopped from outside, it ends at once and takes what it started along", POSIX, async (t) => {
  const computer = makeComputer(t);
  const slow = '#!/bin/sh\necho $$ > "$TEST_ROOT/pid"\nexec sleep 30\n';
  fs.writeFileSync(computer.at("bin", "claude"), slow, { mode: 0o755 });
  const child = spawn(process.execPath, [CLI, "Fix it"], {
    cwd: computer.at("work"),
    env: computer.env,
    stdio: "ignore",
  });
  const ended = new Promise((resolve) => child.on("close", resolve));
  for (let look = 0; look < 100 && !computer.read("pid"); look++) await new Promise((next) => setTimeout(next, 50));
  const pid = Number(computer.read("pid"));
  assert.ok(pid > 0, "the agent's CLI was never started");
  child.kill("SIGTERM");
  assert.equal(await ended, 143);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
  assert.deepEqual(computer.asked(), []);
});

// ---- Pictures without text ----

// One real pixel: what is attached as a picture may be looked at before it is sent anywhere.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const addPicture = (computer, name = "work/error.png") => {
  fs.mkdirSync(path.dirname(computer.at(name)), { recursive: true });
  fs.writeFileSync(computer.at(name), PIXEL);
  return computer.at(name);
};
const JEV_ON = { jevEnabled: true, jevConsent: true };
const JEV_KEY = { TYPESAFE_API_KEY: "made-up" };

test("a picture alone is planned with the safe request, and nobody is asked about it", POSIX, async (t) => {
  const computer = makeComputer(t);
  teach(computer);
  const picture = addPicture(computer);
  const settings = JSON.parse(computer.read(`app/${SLUG}.json`));
  computer.config({ ...settings, ...JEV_ON });
  for (const words of [[], ["  "], ["?"]]) {
    const plan = await computer.json(["--dry-run", "--attach", "error.png", ...words], { more: JEV_KEY });
    assert.deepEqual([plan.ok, plan.exitCode, plan.action, plan.error], [true, 0, "dry-run", null]);
    assert.ok(plan.finalPrompt.includes(IMAGE_ONLY_FALLBACK_PROMPT) && plan.finalPrompt.includes(picture));
    assert.match(plan.tabTitle, /Image: error\.png/);
    assert.deepEqual([plan.folder, plan.place, plan.placeSuggestion], [computer.at("work"), null, null]);
    assert.deepEqual([plan.rewriteNeeded, plan.warnings], [false, []]);
  }
  assert.deepEqual([computer.requests(), computer.asked()], [[], []]);
  await computer.json(["--dry-run", "--attach", "error.png", "Fix the login bug"], { more: JEV_KEY });
  assert.ok(computer.requests().length > 0, "with words Jev is asked, so the empty list above says something");
});

test("a picture alone is launched, and the answer names neither it nor the prompt", POSIX, async (t) => {
  const computer = makeComputer(t);
  const picture = addPicture(computer);
  const launched = await computer.cli(["--json", "--attach", "error.png"]);
  const answer = JSON.parse(launched.stdout);
  assert.deepEqual([launched.code, answer.ok, answer.action], [0, true, "launch"]);
  assert.deepEqual([answer.tabTitle, answer.spaceName, answer.terminal], [null, null, "t77"]);
  assert.ok(!("finalPrompt" in answer));
  assert.doesNotMatch(launched.stdout + launched.stderr, /error\.png|Inspect the attached/);

  const [space, ...others] = computer.asked();
  assert.equal(others.length, 0);
  assert.match(space.tab, /Image: error\.png/);
  const typed = JSON.stringify(space);
  assert.ok(typed.includes(IMAGE_ONLY_FALLBACK_PROMPT) && typed.includes(picture));
  assert.doesNotMatch(computer.data("history.jsonl"), /error\.png/);
});

test("only a picture goes without text, and only from this computer", async (t) => {
  const computer = makeComputer(t);
  addPicture(computer);
  computer.write("work/server.log", "x");
  computer.write("work/notes.txt", "x");
  const noText = /There is no prompt\..*Only a picture can go without text/;
  for (const [args, why] of [
    [["--attach", "notes.txt"], noText],
    [["--dry-run", "--attach", "notes.txt", "--attach", "server.log", " ? "], noText],
    [["--save", "--attach", "notes.txt"], noText],
    [["--attach", "not-there.png"], /There is no file .*not-there\.png/],
    [["--machine", "studio", "--attach", "/srv/error.png"], /On a paired machine a prompt needs text/],
    [["--dry-run", "--machine", "studio", "--attach", "/srv/error.png", "..."], /a prompt needs text/],
    [["--machine", "studio"], /There is no prompt/],
  ]) {
    const answer = await computer.json(args);
    assert.deepEqual([answer.ok, answer.exitCode], [false, 2], args.join(" "));
    assert.match(answer.error, why);
  }
  assert.deepEqual([computer.lines("calls.jsonl"), computer.data("notes.md")], [[], null]);
});

// ---- Pictures for the rewrite ----

const CODEX = '#!/bin/sh\n[ "$1" = login ] && echo "Logged in using ChatGPT"\nexit 0\n';
const PI = `#!/bin/sh
[ "$1" = --list-models ] || exit 1
echo "provider  model     context  max-out  thinking  images"
echo "acme      reader    200K     64K      yes       yes"
echo "acme      worker    200K     64K      yes       no"
echo "other     worker    200K     64K      yes       yes"
`;
const addProgram = (computer, name, text) => fs.writeFileSync(computer.at("bin", name), text, { mode: 0o755 });
const SAME = { rewriteImages: "same", rewriteImagesNoticeShown: true };
/** The rewrites that were paid for, each as whether it was told that pictures come along. */
const rewritesSeen = (computer) =>
  computer
    .lines("calls.jsonl")
    .filter(({ args }) => args.includes("--json-schema"))
    .map(({ args }) => args.some((arg) => arg.includes(TRANSLATOR_IMAGE_RULE)));

test("pictures go to the rewrite as Settings say, and not before the window said so", POSIX, async (t) => {
  const computer = makeComputer(t);
  addPicture(computer);
  computer.write("work/scan.heic", "x");
  addProgram(computer, "codex", CODEX);
  computer.write("agents.json", { signedIn: true, rewrite: REWRITE });
  const claude = ["--agent", "claude"];
  const codex = ["--agent", "codex"];
  const slots = { translator: "claude:opus" };
  for (const [settings, flags, goes] of [
    [{}, claude, false],
    [{ rewriteImages: "same", rewriteImagesNoticeShown: false }, claude, false],
    [SAME, claude, true],
    [{ ...SAME, slots }, codex, false],
    [{ rewriteImages: "never", rewriteImagesNoticeShown: true }, claude, false],
    [{ rewriteImages: "yes", rewriteImagesNoticeShown: true }, claude, false],
    [{ rewriteImages: "any", slots }, codex, true],
    // Codex starts, and nobody is there to do the rewrite.
    [{ rewriteImages: "any" }, codex, false],
    [SAME, [...claude, "--mode", "raw"], false],
  ]) {
    const which = JSON.stringify([settings, flags]);
    computer.config(settings);
    const before = rewritesSeen(computer).length;
    const planned = await computer.json(["--dry-run", ...flags, "--attach", "error.png", "fix this"]);
    assert.deepEqual([planned.ok, planned.agent, planned.rewriteNeeded], [true, flags[1], goes], which);
    assert.equal(/sends the attached pictures to the rewrite first/.test(planned.warnings.join("\n")), goes, which);
    assert.equal(rewritesSeen(computer).length, before, "a plain dry run pays for none");

    const launched = await computer.json([...flags, "--attach", "error.png", "fix this"]);
    assert.deepEqual([launched.ok, launched.agent, launched.rewriteNeeded], [true, flags[1], goes], which);
    assert.deepEqual(rewritesSeen(computer).slice(before), goes ? [true] : [], which);
  }

  // A long text is rewritten either way, and then without the pictures.
  computer.config({ rewriteImages: "never" });
  const before = rewritesSeen(computer).length;
  assert.equal((await computer.json([...claude, "--attach", "error.png", LONG])).usedRewrite, true);
  assert.deepEqual(rewritesSeen(computer).slice(before), [false]);
  // Nor is there a picture to send without one, or with one of a kind that no rewrite reads.
  computer.config(SAME);
  for (const files of [[], ["--attach", "scan.heic"]]) {
    assert.equal((await computer.json(["--dry-run", ...claude, ...files, "fix this"])).rewriteNeeded, false);
  }
  const alone = await computer.json(["--dry-run", ...claude, "--attach", "error.png"]);
  assert.equal(alone.rewriteNeeded, true, "a picture alone is rewritten too");
  // The file that says so cannot be read, and it may hold a no.
  computer.config('{"rewriteImages": "any"');
  assert.equal(
    (await computer.json(["--dry-run", ...claude, "--attach", "error.png", "fix this"])).rewriteNeeded,
    false,
  );
});

test("with Pi, the same service means the same provider for both models", POSIX, async (t) => {
  const computer = makeComputer(t);
  addPicture(computer);
  addProgram(computer, "pi", PI);
  for (const [rewriteImages, rewriter, model, goes] of [
    ["same", "acme/reader", "acme/worker", true],
    ["same", "acme/reader", "other/worker", false],
    ["same", "acme/worker", "acme/worker", false],
    ["any", "acme/reader", "other/worker", true],
    ["any", "acme/worker", "other/worker", false],
  ]) {
    computer.config({ rewriteImages, rewriteImagesNoticeShown: true, slots: { translator: rewriter } });
    const plan = await computer.json(["--dry-run", "--model", model, "--attach", "error.png", "fix this"]);
    const which = JSON.stringify([rewriteImages, rewriter, model]);
    assert.deepEqual([plan.ok, plan.agent, plan.model], [true, "pi", model], which);
    assert.equal(plan.rewriteNeeded, goes, which);
  }
});

test("a rewrite that is shown pictures is never asked about the folder", POSIX, async (t) => {
  const computer = makeComputer(t);
  const kestrel = teach(computer);
  addPicture(computer);
  const settings = JSON.parse(computer.read(`app/${SLUG}.json`));
  computer.write("agents.json", { signedIn: true, rewrite: { ...REWRITE, destination_place: "kestrel" } });
  const asked = () => computer.lines("calls.jsonl").findLast(({ args }) => args.includes("--json-schema")).args;
  const args = ["--auto-place", "--attach", "error.png", MENTION];

  const judged = await computer.json(["--dry-run", "--rewrite", ...args]);
  assert.equal(judged.folder, kestrel, "without pictures it is the judge");
  assert.ok(asked().join("\n").includes("destination_place"));

  computer.config({ ...settings, ...SAME });
  const answer = await computer.json(args);
  assert.deepEqual([answer.ok, answer.rewriteNeeded, answer.folder], [true, true, computer.at("work")]);
  assert.deepEqual([answer.place, answer.placeSuggestion], [null, { name: "kestrel", folder: kestrel }]);
  assert.equal(computer.asked()[0].folder, computer.at("work"));
  assert.deepEqual(rewritesSeen(computer), [false, true]);
  assert.ok(!asked().join("\n").includes("destination_place"));
});

test("what a rewrite made of a picture goes to no Jev", POSIX, async (t) => {
  const computer = makeComputer(t);
  addPicture(computer);
  const rewrite = { ...REWRITE, rewritten_prompt: "PICTURE-WORD: rebuild the billing system." };
  computer.write("agents.json", { signedIn: true, rewrite });
  const how = { more: { ...JEV_KEY, TEST_JEV: "1" } };
  const args = ["--dry-run", "--rewrite", "--mode", "jev_qa", "--attach", "error.png", "fix this"];
  const sent = () => JSON.stringify(computer.requests());

  computer.config({ ...JEV_ON, ...SAME });
  const shown = await computer.json(args, how);
  assert.deepEqual([shown.usedRewrite, computer.requests().length], [true, 1]);
  assert.ok(shown.finalPrompt.includes("PICTURE-WORD") && !sent().includes("PICTURE-WORD"));
  assert.match(shown.warnings.join("\n"), /Jev's review was left out/);

  computer.config({ ...JEV_ON, rewriteImages: "never" });
  const plain = await computer.json(args, how);
  assert.ok(plain.usedRewrite && sent().includes("PICTURE-WORD"), "without pictures Jev reads the rewrite");
});

// ---- Places ----

test("a place the text starts with moves the launch, unless a flag says otherwise", POSIX, async (t) => {
  const computer = makeComputer(t);
  const kestrel = teach(computer);
  const text = "In kestrel, fix the header";
  const moved = await computer.json([text]);
  assert.deepEqual([moved.folder, moved.place], [kestrel, { name: "kestrel", folder: kestrel }]);
  assert.equal(computer.asked()[0].folder, kestrel);
  assert.match((await computer.cli(["--dry-run", text])).stdout, /^Place: .*kestrel/);
  for (const flags of [["--no-auto-place"], ["--folder", "."]]) {
    const stayed = await computer.json(["--dry-run", ...flags, text]);
    assert.deepEqual([stayed.folder, stayed.place], [computer.at("work"), null], flags.join(" "));
  }
});

const MENTION = "Please fix the broken header in kestrel";

test("a place only mentioned is suggested, and moves the launch with --auto-place", POSIX, async (t) => {
  const computer = makeComputer(t);
  const kestrel = teach(computer);
  const suggestion = { name: "kestrel", folder: kestrel };
  const suggested = await computer.json(["--dry-run", MENTION]);
  assert.deepEqual([suggested.folder, suggested.place], [computer.at("work"), null]);
  assert.deepEqual(suggested.placeSuggestion, suggestion);

  // The rewrite is the judge when there is no Jev.
  const judged = { ...REWRITE, destination_place: "kestrel" };
  computer.write("agents.json", { signedIn: true, rewrite: judged });
  const told = await computer.json(["--auto-place", MENTION]);
  assert.deepEqual([told.folder, told.place, told.placeSuggestion], [kestrel, suggestion, null]);
  assert.equal(computer.asked()[0].folder, kestrel);

  // It says the place is not where the work is.
  computer.write("agents.json", { signedIn: true, rewrite: { ...REWRITE, destination_place: null } });
  const stayed = await computer.json(["--dry-run", "--rewrite", "--auto-place", MENTION]);
  assert.deepEqual([stayed.folder, stayed.place, stayed.placeSuggestion], [computer.at("work"), null, null]);
});

test("a place the rewrite names stays a suggestion without --auto-place", POSIX, async (t) => {
  const computer = makeComputer(t);
  const kestrel = teach(computer);
  computer.write("agents.json", { signedIn: true, rewrite: { ...REWRITE, destination_place: "kestrel" } });
  const answer = await computer.json([`${LONG} This is for the kestrel project.`]);
  assert.deepEqual([answer.ok, answer.usedRewrite], [true, true]);
  assert.deepEqual([answer.folder, answer.place], [computer.at("work"), null]);
  assert.deepEqual(answer.placeSuggestion, { name: "kestrel", folder: kestrel });
  assert.equal(computer.asked()[0].folder, computer.at("work"));
});

test("Jev judges a mentioned place when the person said yes to it", POSIX, async (t) => {
  const computer = makeComputer(t);
  const kestrel = teach(computer);
  const settings = JSON.parse(computer.read(`app/${SLUG}.json`));
  const more = { TYPESAFE_API_KEY: "made-up", TEST_PLACE_ANSWER: "0.97" };
  await computer.json(["--dry-run", MENTION], { more });
  assert.deepEqual(computer.requests(), [], "asked without a yes");

  computer.config({ ...settings, jevEnabled: true, jevConsent: true });
  const suggested = await computer.json(["--dry-run", MENTION], { more });
  assert.deepEqual([suggested.place, suggested.placeSuggestion?.folder], [null, kestrel]);
  const moved = await computer.json(["--dry-run", "--auto-place", MENTION], { more });
  assert.deepEqual([moved.place?.folder, moved.folder], [kestrel, kestrel]);
  const no = await computer.json(["--dry-run", "--auto-place", MENTION], {
    more: { ...more, TEST_PLACE_ANSWER: "0.02" },
  });
  assert.deepEqual([no.place, no.placeSuggestion, no.folder], [null, null, computer.at("work")]);
  // Sure that it is not meant, Jev also takes back a place the text starts with.
  const leading = (answer) =>
    computer.json(["--dry-run", "In kestrel, fix the header"], { more: { ...more, TEST_PLACE_ANSWER: answer } });
  assert.equal((await leading("0.97")).folder, kestrel);
  const taken = await leading("0.02");
  assert.deepEqual([taken.place, taken.placeSuggestion?.folder, taken.folder], [null, kestrel, computer.at("work")]);
  assert.ok(!JSON.stringify(computer.requests()).includes(computer.at("home")), "a path was sent");
});

test("a place that was swapped for a link, or is gone, launches nothing", POSIX, async (t) => {
  const computer = makeComputer(t);
  const kestrel = teach(computer);
  fs.rmdirSync(kestrel);
  const refusal = async (args) => {
    const answer = await computer.json(args);
    assert.deepEqual([answer.ok, answer.exitCode], [false, 2]);
    assert.match(answer.error, /folder of kestrel was moved, deleted or replaced/);
  };
  await refusal(["In kestrel, fix the header"]);
  fs.mkdirSync(computer.at("elsewhere"));
  fs.symlinkSync(computer.at("elsewhere"), kestrel);
  await refusal(["In kestrel, fix the header"]);
  computer.write("agents.json", { signedIn: true, rewrite: { ...REWRITE, destination_place: "kestrel" } });
  await refusal(["--auto-place", MENTION]);
  assert.deepEqual([computer.asked(), computer.data("history.jsonl")], [[], null]);
});

// ---- Saving ----

/** Nothing but the save itself happened. */
function onlySaved(computer) {
  assert.deepEqual(
    [computer.lines("calls.jsonl"), computer.requests(), computer.data("history.jsonl"), computer.data("learned.json")],
    [[], [], null, null],
  );
}

test("--save adds to the notes, with a copy of nothing but what was pasted", POSIX, async (t) => {
  const computer = makeComputer(t);
  computer.write("work/plan.txt", "x");
  const shown = await computer.json(["--save", "--dry-run", "First idea"]);
  const target = computer.at("app", "data", SLUG, "notes.md");
  assert.deepEqual([shown.saved, shown.dryRun, shown.saveMode, shown.target], [false, true, "notes", target]);
  assert.ok(!("finalPrompt" in shown), "there is no prompt in a save");
  assert.equal(computer.data("notes.md"), null);

  const saved = await computer.json(["--save", "--attach", "plan.txt", "First idea"]);
  assert.deepEqual([saved.ok, saved.saved, saved.savedTo], [true, true, target]);
  await computer.json(["--save"], { input: "Second idea" });
  const notes = computer.data("notes.md");
  assert.ok(notes.indexOf("First idea") < notes.indexOf("Second idea"));
  assert.ok(notes.includes(computer.at("work", "plan.txt")));
  onlySaved(computer);
});

test("--save runs the person's own command with the text as one argument", POSIX, async (t) => {
  const computer = makeComputer(t);
  const keeper = computer.at("bin", "keep");
  const text = "it's $(touch hacked); `id`";
  fs.writeFileSync(keeper, `#!/bin/sh\nprintf '%s|' "$#" "$@" > "$TEST_ROOT/kept"\n`, { mode: 0o755 });
  computer.config({ saveCommand: [keeper, "add"] });
  assert.equal((await computer.json(["--save", "--dry-run", text])).saveMode, "command");
  assert.equal(computer.read("kept"), null);
  const saved = await computer.json(["--save", text]);
  assert.deepEqual([saved.ok, saved.saved, saved.saveMode], [true, true, "command"]);
  assert.equal(computer.read("kept"), `2|add|${text}|`);

  const dash = await computer.json(["--save", "--", "--delete-all"]);
  assert.deepEqual([dash.ok, dash.exitCode], [false, 2]);
  fs.writeFileSync(keeper, "#!/bin/sh\necho full >&2; exit 3\n", { mode: 0o755 });
  const full = await computer.json(["--save", "more"]);
  assert.deepEqual([full.ok, full.exitCode], [false, 1]);
  assert.ok(!/editor|draft/.test(`${dash.error}${full.error}`), "words made for the window");
  assert.equal(computer.data("notes.md"), null);
  onlySaved(computer);
});

/** What a script reads of a save: these fields are there whatever became of it. */
const saveFields = (out) => {
  assert.equal("finalPrompt" in out, false, "there is no prompt in a save");
  const { ok, exitCode, action, dryRun, saved, saveMode, target } = out;
  return { ok, exitCode, action, dryRun, saved, saveMode, target };
};

test("a save that is refused or fails prints every field of a save", POSIX, async (t) => {
  const computer = makeComputer(t);
  const refused = { ok: false, exitCode: 2, action: "save", dryRun: false, saved: false, saveMode: null, target: null };
  const keeper = computer.at("bin", "keep");
  fs.writeFileSync(keeper, "#!/bin/sh\necho full >&2; exit 3\n", { mode: 0o755 });
  computer.config({ saveCommand: [keeper, "add"] });
  const fields = async (args, how) => saveFields(await computer.json(args, how));

  assert.deepEqual(await fields(["--save", "--", "- buy milk"]), refused);
  assert.deepEqual(await fields(["--save", "--dry-run", "--", "- buy milk"]), { ...refused, dryRun: true });
  assert.deepEqual(await fields(["--save", "--bogus", "x"]), refused);
  assert.deepEqual(await fields(["--bogus", "--dry-run", "--save", "x"]), { ...refused, dryRun: true });
  assert.deepEqual(await fields(["--save"]), refused);
  const command = { ...refused, saveMode: "command", target: "keep" };
  assert.deepEqual(await fields(["--save", "more"]), { ...command, exitCode: 1 });
  assert.deepEqual(await fields(["--save", "--attach", "not-there.png", "more"]), command);

  computer.config({});
  const notes = { ...refused, saveMode: "notes", target: computer.at("app", "data", SLUG, "notes.md") };
  const long = { input: "a".repeat(64 * 1024 + 1) };
  assert.deepEqual(await fields(["--save"], long), notes);
  assert.deepEqual(await fields(["--save", "--dry-run"], long), { ...notes, dryRun: true });

  // After -- the same words are text, and the refused launch is no save.
  const launch = await computer.json(["--bogus", "--", "--save", "--dry-run"]);
  assert.deepEqual([launch.action, launch.dryRun, "saved" in launch], ["launch", false, false]);
  const plain = await computer.cli(["--save", "--dry-run", "--bogus", "x"]);
  assert.deepEqual([plain.code, plain.stdout], [2, ""]);
  assert.match(plain.stderr, /^Error: Unknown option.*\nDry run: nothing was saved\n$/);
  const shown = await computer.cli(["--save", "--dry-run", "An idea"]);
  assert.equal(shown.stdout, `Would save to: ${notes.target}\nDry run: nothing was saved\n`);
  assert.equal(computer.data("notes.md"), null);
  onlySaved(computer);
});

test("eight saves in the same moment are all kept, and so are lines of History", async (t) => {
  const computer = makeComputer(t);
  const old = "# Mine\n\nkeep this\n";
  computer.write(`app/data/${SLUG}/notes.md`, old);
  const thoughts = Array.from({ length: 8 }, (_, i) => `thought number ${i + 1} end`);
  const saved = await Promise.all(thoughts.map((text) => computer.json(["--save", text])));
  assert.deepEqual(
    saved.map(({ ok, exitCode, error }) => [ok, exitCode, error]),
    thoughts.map(() => [true, 0, null]),
  );
  const notes = computer.data("notes.md").split("\n");
  assert.ok(computer.data("notes.md").startsWith(old));
  for (const text of thoughts) assert.equal(notes.filter((line) => line === text).length, 1, text);

  const url = (name) => JSON.stringify(pathToFileURL(path.join(modDir(), name)).href);
  computer.write(
    "append.mjs",
    `const { useCliHost } = await import(${url("cli.mjs")});
useCliHost();
const { appendRoutingHistory } = await import(${url("history.js")});
for (let k = 0; k < 4; k++) {
  const latencyMs = Number(process.argv[2]) * 10 + k;
  const added = await appendRoutingHistory({ tier: "local", latencyMs, mode: "single", harness: "claude", model: "sonnet", effort: "low" });
  if (!added.ok) throw new Error(added.error);
}`,
  );
  const numbers = Array.from({ length: 8 }, (_, i) => i + 1);
  const ended = await Promise.all(numbers.map((n) => computer.cli([String(n)], { script: computer.at("append.mjs") })));
  assert.deepEqual(
    ended.map(({ code, stderr }) => [code, stderr]),
    numbers.map(() => [0, ""]),
  );
  const lines = computer.data("history.jsonl").trim().split("\n");
  const wanted = numbers.flatMap((n) => [0, 1, 2, 3].map((k) => n * 10 + k));
  assert.deepEqual(
    lines.map((line) => JSON.parse(line).latency_ms).sort((a, b) => a - b),
    wanted,
  );
  const left = fs.readdirSync(computer.at("app", "data", SLUG)).sort();
  assert.deepEqual(left, ["history.jsonl", "notes.md"], "no lock and no temporary file is left");
});

test("--save refuses a save command it cannot use, and settings it cannot read", async (t) => {
  const computer = makeComputer(t);
  for (const settings of [{ saveCommand: "notes add" }, '{"saveCommand": ["keep"']) {
    computer.config(settings);
    const answer = await computer.json(["--save", "An idea"]);
    assert.deepEqual([answer.ok, answer.exitCode], [false, 2]);
    assert.match(answer.error, /Nothing was saved/);
  }
  assert.equal(computer.data("notes.md"), null);
});

test("a pasted screenshot is copied beside the notes, and the note names the copy", POSIX, async (t) => {
  const computer = makeComputer(t);
  const pasted = `app/data/${SLUG}/pasted/clip-1.png`;
  computer.write(pasted, "picture");
  await computer.json(["--save", "--attach", computer.at(pasted), "Look at this"]);
  const copies = fs.readdirSync(computer.at("app", "data", SLUG, "notes-files"));
  assert.equal(copies.length, 1);
  const notes = computer.data("notes.md");
  assert.ok(notes.includes(`notes-files/${copies[0]}`) && !notes.includes("pasted/clip-1.png"), notes);
});

test("a picture alone is saved as a note of its own", POSIX, async (t) => {
  const computer = makeComputer(t);
  const pasted = `app/data/${SLUG}/pasted/clip-1.png`;
  addPicture(computer, pasted);
  // A folder may have a line break in its name, and a note has one heading.
  addPicture(computer, "work\n## odd/error.png");
  const cwd = computer.at("work\n## odd");
  const files = ["--attach", computer.at(pasted), "--attach", "error.png"];
  const shown = await computer.json(["--save", "--dry-run", ...files], { cwd });
  assert.deepEqual([shown.ok, shown.saved, shown.saveMode, computer.data("notes.md")], [true, false, "notes", null]);

  const saved = await computer.json(["--save", ...files], { cwd });
  const target = computer.at("app", "data", SLUG, "notes.md");
  assert.deepEqual([saved.ok, saved.saved, saved.savedTo, saved.warnings], [true, true, target, []]);
  const [copy, ...more] = fs.readdirSync(computer.at("app", "data", SLUG, "notes-files"));
  assert.equal(more.length, 0);
  const kept = computer.at("app", "data", SLUG, "notes-files", copy);
  assert.deepEqual(fs.readFileSync(kept), PIXEL);
  const list = `Attachments:\n- ${kept}\n- ${computer.at("work ## odd", "error.png")}\n`;
  const [head, ...rest] = computer.data("notes.md").split("\n");
  assert.match(head, /^## \d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.equal(rest.join("\n"), `\n${list}`);

  await computer.json(["--save", ...files.slice(2), "?"], { cwd });
  assert.match(computer.data("notes.md"), /\n\n\?\n\nAttachments:\n- /, "what was typed stays");
  onlySaved(computer);
});

test("a picture alone is not handed to a save command, which takes text only", POSIX, async (t) => {
  const computer = makeComputer(t);
  addPicture(computer);
  addProgram(computer, "keep", '#!/bin/sh\necho "$@" > "$TEST_ROOT/kept"\n');
  computer.config({ saveCommand: [computer.at("bin", "keep"), "add"] });
  for (const dryRun of [false, true]) {
    const answer = await computer.json(["--save", ...(dryRun ? ["--dry-run"] : []), "--attach", "error.png"]);
    const fields = {
      ok: false,
      exitCode: 2,
      action: "save",
      dryRun,
      saved: false,
      saveMode: "command",
      target: "keep",
    };
    assert.deepEqual(saveFields(answer), fields);
    assert.match(answer.error, /given text only, and there is no text/);
  }
  assert.deepEqual([computer.read("kept"), computer.data("notes.md")], [null, null]);
  onlySaved(computer);
});

// ---- Windows, and the time limit, on a stand-in host ----

/** Runs runCli() in this process on a host whose programs all answer from here. */
async function runOnHost(t, computer, argv, overrides, { wait = null } = {}) {
  const ran = [];
  t.after(host.resetCliHost);
  host.resetCliHost();
  host.setCliHostOverrides({
    home: () => computer.at("home"),
    appHome: () => computer.at("app"),
    knownAgents: async () => [{ key: "claude", name: "Claude Code", run: ["claude"], installed: true }],
    refreshSpaces: async () => ({ ok: true, spaces: [], error: null }),
    exec: async (bin, args) => {
      ran.push([bin, ...args]);
      return { code: 1, stdout: "", stderr: "" };
    },
    ...overrides,
  });
  const sleep = wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()));
  // Node 22 exits the event loop if a test awaits only an unref'd timer (cli.mjs keeps the same handle).
  const working = setInterval(() => {}, 1000);
  try {
    return { ran, ended: await runCli(argv, { cwd: computer.at("work"), sleep }) };
  } finally {
    clearInterval(working);
  }
}

test("on Windows nothing that was learned and no usage is read", async (t) => {
  const computer = makeComputer(t);
  teach(computer);
  const { ran, ended } = await runOnHost(t, computer, ["--json", "--dry-run", "In kestrel, fix the header"], {
    window: () => ({ platform: core.herdrPlatform("win32"), visible: true }),
  });
  assert.deepEqual([ended.result.ok, ended.result.place, ended.result.folder], [true, null, computer.at("work")]);
  const commands = ran.map((command) => command.join(" ")).join("\n");
  assert.ok(!/\/usage/.test(commands), commands);
  assert.ok(!ran.some(([bin]) => bin === "sh"), commands);
});

test("on a paired machine the agents there are asked, and nothing of this computer is used", async (t) => {
  const computer = makeComputer(t);
  teach(computer);
  const asked = [];
  const launched = [];
  const far = { id: "s9", name: "Far", folder: "/srv/app", machine: "studio", tabs: [] };
  const answers = {
    knownAgents: async ({ on }) => {
      asked.push(on);
      return [{ key: "claude", name: "Claude Code", run: ["claude"], installed: true }];
    },
    refreshSpaces: async () => ({ ok: true, spaces: [far], error: null }),
    runHerdrDo: async (command, payload) => {
      launched.push({ command, ...JSON.parse(payload) });
      return { ok: true, code: 0, stdout: '{"terminal":"t5"}', stderr: "", timedOut: false };
    },
  };
  const args = ["--json", "--space", "Far", "--attach", "/srv/app/shot.png", "In kestrel, fix the header"];
  const { ran, ended } = await runOnHost(t, computer, args, answers);
  const { result } = ended;
  assert.deepEqual([result.ok, result.machine, result.place, result.terminal], [true, "studio", null, "t5"]);
  assert.deepEqual([asked, launched.length, launched[0].space], [["studio"], 1, "s9"]);
  assert.match(result.warnings.join("\n"), /looked for on studio, not here/);
  assert.ok(!ran.some((command) => command.includes("/usage")));
  const short = await runOnHost(t, computer, ["--json", "--space", "Far", "--attach", "shot.png", "Fix it"], answers);
  assert.deepEqual([short.ended.exitCode, launched.length], [2, 1]);
  assert.match(short.ended.result.error, /needs the whole path/);
});

test("no picture goes to a rewrite on Windows or for a paired machine, whatever Settings say", async (t) => {
  const computer = makeComputer(t);
  addPicture(computer);
  computer.config({ rewriteImages: "any", rewriteImagesNoticeShown: true });
  const far = { id: "s9", name: "Far", folder: "/srv/app", machine: "studio", tabs: [] };
  const on = (platform) => ({
    window: () => ({ platform, visible: true }),
    refreshSpaces: async () => ({ ok: true, spaces: [far], error: null }),
    exec: async (_bin, args) =>
      args[0] === "auth" ? { code: 0, stdout: '{"loggedIn":true}', stderr: "" } : { code: 1, stdout: "", stderr: "" },
  });
  const here = ["--attach", computer.at("work", "error.png")];
  const there = ["--attach", "/srv/app/error.png"];
  const plan = async (platform, args) =>
    (await runOnHost(t, computer, ["--json", "--dry-run", "--agent", "claude", ...args], on(platform))).ended;
  for (const [platform, args, goes] of [
    ["macos", here, true],
    ["linux", here, true],
    ["windows", here, false],
    ["macos", ["--machine", "studio", ...there], false],
    ["macos", ["--space", "Far", ...there], false],
  ]) {
    const { result } = await plan(platform, [...args, "fix this"]);
    assert.deepEqual([result.ok, result.rewriteNeeded], [true, goes], `${platform} ${args.join(" ")}`);
  }
  // Without text a space on a paired machine is refused as --machine is.
  const { exitCode, result } = await plan("macos", ["--space", "Far", ...there]);
  assert.equal(exitCode, 2);
  assert.match(result.error, /On a paired machine a prompt needs text/);
});

test("a Herdr that does not answer in time is asked once, and the answer says what may have happened", async (t) => {
  const computer = makeComputer(t);
  let asked = 0;
  const { ended } = await runOnHost(t, computer, ["--json", "--agent", "claude", "Fix it"], {
    runHerdrDo: async () => {
      asked += 1;
      return { ok: false, code: -1, stdout: "", stderr: "timed out after 30 s", timedOut: true };
    },
  });
  assert.deepEqual([asked, ended.exitCode], [1, 1]);
  assert.equal(ended.result.error, "Timed out waiting for Herdr (the session may have started).");
});

test("a launch Herdr was asked for is reported, also when --timeout is over by then", async (t) => {
  const computer = makeComputer(t);
  let timeIsUp = () => {};
  const { ended } = await runOnHost(
    t,
    computer,
    ["--json", "--agent", "claude", "--timeout", "5", "Fix it"],
    {
      runHerdrDo: async () => {
        timeIsUp();
        await new Promise((resolve) => setTimeout(resolve, 50));
        return { ok: true, code: 0, stdout: '{"terminal":"t5"}', stderr: "", timedOut: false };
      },
    },
    {
      wait: (ms) =>
        new Promise((resolve) => {
          if (ms === 5000) timeIsUp = resolve;
          else setTimeout(resolve, ms).unref();
        }),
    },
  );
  assert.deepEqual([ended.exitCode, ended.result.ok, ended.result.terminal], [0, true, "t5"]);
});

test("Auto switches agents from a script too, but not before the window said that it does", async (t) => {
  const quota = await importMod("quota.js");
  t.after(quota.resetQuotaMemory);
  const seconds = Math.floor(Date.now() / 1000);
  const reading = JSON.stringify({
    type: "event_msg",
    timestamp: new Date().toISOString(),
    payload: {
      type: "token_count",
      rate_limits: { primary: { used_percent: 15, window_minutes: 300, resets_at: seconds + 3600 } },
    },
  });
  const agent = (key, name) => ({ key, name, run: [key], installed: true });
  const said = (stdout) => ({ code: 0, stdout, stderr: "" });
  const host = {
    knownAgents: async () => [agent("claude", "Claude Code"), agent("codex", "Codex")],
    window: () => ({ platform: "macos", visible: true }),
    exec: async (bin, args) => {
      if (bin === "claude" && args[0] === "auth") return said('{"loggedIn":true}');
      if (bin === "codex" && args[0] === "login") return said("Logged in using ChatGPT");
      if (bin === "sh" && args.join(" ").includes("token_count")) return said(`${reading}\n`);
      return { code: 1, stdout: "", stderr: "" };
    },
  };
  const computer = makeComputer(t);
  const text = "write a product announcement and explain our rollout plan";
  const on = { quotaAutoSwitch: true, quotaRules: 2, quotaNoticeShown: true };
  for (const [settings, picked, from] of [
    [on, "codex", "claude"],
    // What 1.4.0 wrote on every save, and the same after another setting was saved.
    [{ quotaEnabled: true, quotaAutoSwitch: false }, "claude", null],
    [{ ...on, quotaNoticeShown: false }, "claude", null],
    [{ ...on, quotaAutoSwitch: false }, "claude", null],
  ]) {
    quota.resetQuotaMemory();
    const limit = { startedMs: Date.now(), untilMs: Date.now() + 600000, reason: "Rate limit hit" };
    quota.recordRateLimitCooldown("claude", limit);
    computer.config(settings);
    const { ended } = await runOnHost(t, computer, ["--json", "--dry-run", text], host);
    const { agent: chosen, quotaSwitchedFrom } = ended.result;
    assert.deepEqual([chosen, quotaSwitchedFrom ?? null], [picked, from], JSON.stringify(settings));
  }
});

test("when --timeout is over before the tab was asked for, it never is", async (t) => {
  const computer = makeComputer(t);
  let asked = 0;
  let agentsLooked = () => {};
  const { ended } = await runOnHost(
    t,
    computer,
    ["--json", "--timeout", "5", "Fix it"],
    {
      knownAgents: () => new Promise((resolve) => (agentsLooked = resolve)),
      runHerdrDo: async () => {
        asked += 1;
        return { ok: true, code: 0, stdout: "{}", stderr: "", timedOut: false };
      },
    },
    { wait: (ms) => (ms === 5000 ? Promise.resolve() : new Promise(() => {})) },
  );
  assert.deepEqual([ended.exitCode, ended.result.error], [1, "Not ready within 5 seconds. Nothing was launched."]);
  agentsLooked([{ key: "claude", name: "Claude Code", run: ["claude"], installed: true }]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(asked, 0);
});

// ---- The host itself ----

test("a program that runs too long is ended with what it started", POSIX, async (t) => {
  const computer = makeComputer(t);
  host.resetCliHost();
  const script = '(sleep 2; echo late > "$1") & sleep 30';
  await assert.rejects(host.exec("sh", ["-c", script, "sh", computer.at("late")], { timeout: 300 }), /timed out after/);
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal(computer.read("late"), null);
});

test("a program that cannot start is an error, and its arguments reach it untouched", POSIX, async () => {
  await assert.rejects(host.exec("no-such-program-here", []), /cannot start/);
  const { stdout } = await host.exec("printf", ["%s", "a b; $HOME `id`"]);
  assert.equal(stdout, "a b; $HOME `id`");
  assert.equal((await host.exec("sh", ["-c", "exit 7"])).code, 7);
  assert.equal((await host.exec("pwd", [])).stdout.trim(), os.homedir());
});

test("a paired machine is reached through hc, with the program's own arguments after --", POSIX, async (t) => {
  const computer = makeComputer(t);
  const before = process.env.PATH;
  const hc = (text) => fs.writeFileSync(computer.at("bin", "hc"), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  process.env.PATH = computer.at("bin") + path.delimiter + before;
  t.after(() => {
    process.env.PATH = before;
  });
  host.resetCliHost();
  hc(`printf '%s|' "$@"`);
  const { stdout } = await host.exec("claude", ["--on", "x y"], { on: "studio", cwd: "/srv/app", timeout: 4000 });
  assert.equal(stdout, "exec|--on|studio|--cwd|/srv/app|--timeout|4|--|claude|--on|x y|");
  hc("echo '[hc] timed out after 4000 ms: ended' >&2; exit 124");
  await assert.rejects(host.exec("claude", [], { on: "studio", timeout: 4000 }), /timed out after 4 s/);
  hc(`echo '{"error":{"kind":"unknown_machine","message":"no machine studio"}}' >&2; exit 4`);
  await assert.rejects(host.exec("claude", [], { on: "studio" }), /no machine studio/);
  hc("exit 44");
  assert.equal(await host.readTextFile("/srv/app/none", { on: "studio" }), null);
});

test("a file is written whole, and only when it is as it was read", async (t) => {
  const computer = makeComputer(t);
  const file = computer.at("work", "settings.json");
  await host.writeTextFile(file, "one", null);
  await assert.rejects(host.writeTextFile(file, "two", null), /changed since it was read/);
  await assert.rejects(host.writeTextFile(file, "two", "other"), /changed since it was read/);
  await host.writeTextFile(file, "two", "one");
  assert.equal(await host.readTextFile(file), "two");
  assert.deepEqual(fs.readdirSync(computer.at("work")), ["settings.json"], "a temporary file was left");
  await assert.rejects(host.writeTextFile(computer.at("no", "file"), "x", null));
  assert.equal(await host.readTextFile(computer.at("no", "file")), null);
  fs.writeFileSync(file, "a".repeat(1024 * 1024 + 1));
  await assert.rejects(host.readTextFile(file), /over 1 MiB/);
  if (!WINDOWS) {
    fs.writeFileSync(computer.at("own.json"), "one", { mode: 0o640 });
    fs.symlinkSync(computer.at("own.json"), computer.at("linked.json"));
    await host.writeTextFile(computer.at("linked.json"), "two", "one");
    assert.deepEqual(
      [computer.read("own.json"), fs.lstatSync(computer.at("linked.json")).isSymbolicLink()],
      ["two", true],
    );
    assert.equal(fs.statSync(computer.at("own.json")).mode & 0o777, 0o640);
  }
});

test("one command line writes a file at a time, also through a link to it", async (t) => {
  const computer = makeComputer(t);
  const file = computer.at("work", "notes.md");
  const lock = computer.at("work", ".notes.md.lock");
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  computer.write("work/notes.md", "one");
  let through = file;
  if (!WINDOWS) {
    through = computer.at("linked.md");
    fs.symlinkSync(file, through);
  }
  // Another program is at work in the file, and what it writes counts.
  fs.writeFileSync(lock, "another program");
  const both = Promise.allSettled([
    host.writeTextFile(through, "two", "one"),
    host.writeTextFile(file, "three", "one"),
  ]);
  await pause(150);
  assert.equal(computer.read("work/notes.md"), "one", "it did not wait");
  fs.rmSync(lock);
  const [first, second] = await both;
  const [lost, kept] = first.status === "rejected" ? [first, "three"] : [second, "two"];
  assert.match(String(lost.reason), /changed since it was read/, "both had read the same text, so one is too late");
  assert.equal(computer.read("work/notes.md"), kept);

  // A program that was ended in the middle of a write left its lock behind, now or before the clock changed.
  for (const [text, seconds] of [
    ["four", -6],
    ["five", 3600],
  ]) {
    fs.writeFileSync(lock, "gone");
    const then = new Date(Date.now() + seconds * 1000);
    fs.utimesSync(lock, then, then);
    const before = computer.read("work/notes.md");
    const started = Date.now();
    await host.writeTextFile(file, text, before);
    assert.ok(Date.now() - started < 2000, "an old lock is not waited for");
    assert.equal(computer.read("work/notes.md"), text);
  }

  // One that is held on and on ends in an error, and is left to whoever holds it.
  fs.writeFileSync(lock, "another program");
  const ahead = new Date(Date.now() + 4000);
  fs.utimesSync(lock, ahead, ahead);
  await assert.rejects(host.writeTextFile(file, "six", "five"), /in use by another program/);
  assert.deepEqual([computer.read("work/.notes.md.lock"), computer.read("work/notes.md")], ["another program", "five"]);
  fs.rmSync(lock);
  assert.deepEqual(fs.readdirSync(computer.at("work")), ["notes.md"]);
});

test("a write that stood still gives way to what happened meanwhile", async (t) => {
  const computer = makeComputer(t);
  const file = computer.at("work", "notes.md");
  const lock = computer.at("work", ".notes.md.lock");
  const { fsyncSync } = fs;
  t.after(() => {
    fs.fsyncSync = fsyncSync;
  });
  const meanwhile = (act) => {
    fs.fsyncSync = (handle) => {
      fsyncSync(handle);
      act();
    };
  };
  // Herdr's window takes no lock.
  for (const before of ["one", null]) {
    fs.rmSync(file, { force: true });
    if (before !== null) computer.write("work/notes.md", before);
    meanwhile(() => computer.write("work/notes.md", "from the window"));
    await assert.rejects(host.writeTextFile(file, "two", before), /changed since it was read/);
    assert.equal(computer.read("work/notes.md"), "from the window");
    assert.deepEqual(fs.readdirSync(computer.at("work")), ["notes.md"]);
  }
  // Another command line took the lock for an old one, and it is not ours to remove.
  meanwhile(() => fs.writeFileSync(lock, "another program"));
  await assert.rejects(host.writeTextFile(file, "two", "from the window"), /in use by another program/);
  assert.deepEqual(
    [computer.read("work/.notes.md.lock"), computer.read("work/notes.md")],
    ["another program", "from the window"],
  );
});

const HERDR_INSTALLED = spawnSync("herdr-app", ["--version"], { stdio: "ignore" }).error === undefined;
test("herdr-app finds nothing wrong with the mod", { skip: HERDR_INSTALLED ? false : "no herdr-app here" }, () => {
  const { status, stdout, stderr } = spawnSync("herdr-app", ["check", modDir()], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
  assert.ok(!/warning/i.test(stdout), stdout);
});
