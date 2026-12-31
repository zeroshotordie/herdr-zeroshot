// Decisions D106 to D110: the contract of the command line. Scripts rely on every flag, exit code
// and JSON field tested here: one may be added, none may change or go.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod, readModSource } from "./helpers.mjs";

const core = await importMod("cli-core.js");
const { DISPLAY_NAME, MOD_SLUG } = await importMod("brand.js");
const catalog = await importMod("catalog.js");
const { MOD_VERSION } = await importMod("version.js");
const {
  buildHerdrDoArgs,
  CLI_EXIT,
  CLI_USAGE,
  formatCliOutput,
  herdrPlatform,
  locateTerminalInSpaces,
  parseCliArgs,
  parseHerdrDoResult,
  resolveCliTarget,
} = core;

const opts = (...argv) => {
  const parsed = parseCliArgs(argv);
  assert.equal(parsed.error, null, argv.join(" "));
  assert.deepEqual([parsed.ok, parsed.exitCode], [true, 0]);
  return parsed.opts;
};
const refuses = (argv, pattern) => {
  const parsed = parseCliArgs(argv);
  assert.deepEqual([parsed.ok, parsed.exitCode, parsed.opts], [false, 2, null], argv.join(" "));
  assert.match(parsed.error, pattern);
};

test("the numbers scripts rely on", () => {
  assert.equal(core.CLI_SCHEMA_VERSION, 1);
  assert.deepEqual({ ...CLI_EXIT }, { OK: 0, RUNTIME: 1, REFUSED: 2 });
  assert.match(MOD_VERSION, /^\d+\.\d+\.\d+$/);
});

test("Node's platform names become Herdr's", () => {
  assert.deepEqual(["darwin", "win32", "linux", "freebsd", undefined].map(herdrPlatform), [
    "macos",
    "windows",
    "linux",
    "linux",
    "linux",
  ]);
});

// ---- Arguments ----

test("with a prompt alone everything else is left open", () => {
  assert.deepEqual(opts("fix", "the footer"), {
    help: false,
    version: false,
    dryRun: false,
    rewrite: false,
    json: false,
    save: false,
    agent: null,
    model: null,
    effort: null,
    mode: null,
    folder: null,
    space: null,
    newSpace: null,
    machine: null,
    attach: [],
    focus: false,
    noYolo: false,
    noQuota: false,
    autoPlace: null,
    timeoutSec: 75,
    prompt: "fix the footer",
    readStdin: false,
  });
  assert.equal(opts().prompt, "");
  assert.deepEqual(parseCliArgs(null), parseCliArgs([]));
});

test("each switch sets its own option", () => {
  for (const [flag, option, value] of [
    ["--help", "help", true],
    ["-h", "help", true],
    ["--version", "version", true],
    ["-V", "version", true],
    ["--dry-run", "dryRun", true],
    ["--rewrite", "rewrite", true],
    ["--json", "json", true],
    ["--save", "save", true],
    ["--focus", "focus", true],
    ["--background", "focus", false],
    ["--no-yolo", "noYolo", true],
    ["--no-quota", "noQuota", true],
    ["--auto-place", "autoPlace", true],
    ["--no-auto-place", "autoPlace", false],
  ]) {
    assert.deepEqual(opts(flag, "x"), { ...opts("x"), [option]: value }, flag);
    assert.equal(opts(flag, flag)[option], value, "twice says the same");
  }
  refuses(["--json=yes", "x"], /--json takes no value/);
});

test("each flag with a value sets its own option, with a space or an equals sign", () => {
  for (const [flag, typed, option, value = typed] of [
    ["--agent", "codex", "agent"],
    ["--agent", "auto", "agent"],
    ["--agent", "CLAUDE", "agent", "claude"],
    ["--model", "gpt-5.4", "model"],
    ["--effort", "high", "effort"],
    ["--mode", "raw", "mode"],
    ["--folder", "../kestrel", "folder"],
    ["--space", "Harbor Notes", "space"],
    ["--new-space", " marigold\u0007 ", "newSpace", "marigold"],
    ["--machine", "studio-2", "machine"],
    ["--timeout", "5", "timeoutSec", 5],
    ["--timeout", "7.5", "timeoutSec", 7.5],
    ["--timeout", "120", "timeoutSec", 120],
    ["--attach", "a.png", "attach", ["a.png"]],
  ]) {
    assert.deepEqual(opts(flag, typed, "x"), { ...opts("x"), [option]: value }, `${flag} ${typed}`);
    assert.deepEqual(opts(`${flag}=${typed}`, "x"), { ...opts("x"), [option]: value }, `${flag}=${typed}`);
  }
  assert.equal(opts("--folder=-odd", "x").folder, "-odd");
  assert.equal(opts("--folder=a=b", "x").folder, "a=b");
});

test("every effort and mode of the catalog is taken, and nothing else", () => {
  for (const { id } of catalog.EFFORT_LEVELS) assert.equal(opts("--effort", id).effort, id);
  for (const { id } of catalog.LAUNCH_MODES) assert.equal(opts("--mode", id).mode, id);
  refuses(["--effort", "extreme", "x"], /^--effort must be one of .*high/);
  refuses(["--mode", "swarm", "x"], /^--mode must be one of .*raw/);
});

test("a value that is missing, odd or given twice is refused", () => {
  refuses(["--agent"], /--agent needs a value/);
  refuses(["--agent", "--json", "x"], /--agent needs a value/);
  refuses(["--agent", "-", "x"], /--agent needs a value/);
  refuses(["--agent", "a b", "x"], /--agent needs an agent's id/);
  refuses(["--model", "a b", "x"], /--model needs a model's id/);
  refuses(["--model", "$(x)", "x"], /--model needs a model's id/);
  refuses(["--folder", "  ", "x"], /--folder needs a value/);
  refuses(["--folder=", "x"], /--folder needs a value/);
  refuses(["--new-space", "\u0007", "x"], /--new-space needs a name/);
  refuses(["--folder", "a\0b", "x"], /--folder needs one short line/);
  refuses(["--space", "a\nb", "x"], /--space needs one short line/);
  refuses(["--folder", "x".repeat(4097), "x"], /--folder needs one short line/);
  for (const seconds of ["4", "4.999", "121", "120.5", "0", "1e2", "ten", "0x10", " 30"]) {
    refuses(["--timeout", seconds, "x"], /--timeout needs seconds from 5 to 120/);
  }
  refuses(["--agent", "claude", "--agent", "codex", "x"], /--agent was given twice/);
  refuses(["--folder=a", "--folder", "b", "x"], /--folder was given twice/);
});

test("eight files can be attached, and a ninth is refused", () => {
  const files = Array.from({ length: 9 }, (_, i) => `file-${i}`);
  const flags = (list) => list.flatMap((file) => ["--attach", file]);
  assert.deepEqual(opts(...flags(files.slice(0, 8)), "x").attach, files.slice(0, 8));
  refuses([...flags(files), "x"], /--attach can be given 8 times at most/);
  assert.deepEqual(opts("x").attach, [], "one call's files are not in the next");
});

test("flags that exclude each other are refused in either order", () => {
  for (const [one, other] of [
    [
      ["--space", "a"],
      ["--new-space", "b"],
    ],
    [["--focus"], ["--background"]],
    [["--auto-place"], ["--no-auto-place"]],
  ]) {
    refuses([...one, ...other, "x"], /cannot be used together/);
    refuses([...other, ...one, "x"], /cannot be used together/);
  }
});

test("an unknown option is refused before --, and is text after it", () => {
  for (const flag of ["--nope", "-x", "-rf", "--JSON", "---", "--dry_run"]) {
    refuses([flag, "x"], /^Unknown option .*Put -- before a prompt/);
    assert.equal(opts("--", flag, "x").prompt, `${flag} x`);
  }
  assert.equal(opts("--json", "--", "--agent", "--", "-").prompt, "--agent -- -");
  assert.equal(opts("--", "-").readStdin, false);
  const long = parseCliArgs([`--${"x".repeat(500)}`]).error;
  assert.ok(long.length < 150, "a long text is not repeated whole");
});

test("a prompt taken for an option is not repeated in the error", () => {
  for (const [prompt, named] of [
    ["- hunter2 is the db password", "-"],
    ["-\thunter2 is the db password", "-"],
    ["--\nhunter2 is the db password", "--"],
    ["-rotate hunter2, the db password", "-rotate"],
    ["--rotate hunter2=old", "--rotate"],
  ]) {
    const { error } = parseCliArgs([prompt]);
    assert.ok(error.startsWith(`Unknown option ${JSON.stringify(named)}.`), error);
    assert.doesNotMatch(error, /hunter2|password/);
  }
});

test("no flag turns YOLO or learning on", () => {
  for (const flag of ["--yolo", "--yolo=true", "--learn", "--learn-places", "--remember"]) {
    refuses([flag, "x"], /Unknown option/);
  }
  assert.doesNotMatch(CLI_USAGE, /\s--yolo|\s--learn/);
});

test("a lone dash reads the prompt from standard input, and not beside a text", () => {
  assert.deepEqual([opts("-").readStdin, opts("-").prompt], [true, ""]);
  assert.equal(opts("--json", "-").readStdin, true);
  refuses(["-", "x"], /as text or as -, not both/);
  refuses(["x", "-"], /as text or as -, not both/);
});

test("the help names every flag and the mod by its own name", () => {
  const source = readModSource("cli-core.js");
  const flags = new Set(source.slice(0, source.indexOf("export const CLI_USAGE")).match(/(?<=")--[a-z-]+(?=")/g));
  assert.ok(flags.size >= 22, `${flags.size} flags found`);
  for (const flag of flags) assert.ok(CLI_USAGE.includes(flag), `${flag} is not in the help`);
  for (const flag of CLI_USAGE.match(/--[a-z][a-z-]+/g)) assert.ok(flags.has(flag), `${flag} does not exist`);
  assert.ok(CLI_USAGE.startsWith(`${DISPLAY_NAME}:`));
  assert.ok(CLI_USAGE.includes(`mods/${MOD_SLUG} `));
});

// ---- Where it goes ----

const HOME = "/made-up-home";
const SPACES = [
  {
    id: "s1",
    name: "Kestrel",
    folder: "/srv/kestrel",
    machine: null,
    active: false,
    tabs: [{ id: "t1", name: "Old" }],
  },
  { id: "s2", name: "Inner", folder: "/srv/kestrel/inner/", machine: null, active: false, tabs: [] },
  { id: "s3", name: "Studio", folder: "/srv/far", machine: "studio-2", active: true, tabs: [] },
  { id: "s4", name: "Home", folder: HOME, machine: null, active: false, tabs: [] },
  { id: "s5", name: "Root", folder: "/", machine: null, active: false, tabs: [] },
];
const going = (cliOpts, cwd, openSpaces = SPACES) =>
  resolveCliTarget({ cliOpts: { ...opts("x"), ...cliOpts }, cwd, openSpaces, home: HOME });
const goes = (...args) => {
  const answer = going(...args);
  assert.deepEqual([answer.ok, answer.exitCode, answer.error], [true, 0, null]);
  return answer.target;
};
const lost = (pattern, ...args) => {
  const answer = going(...args);
  assert.deepEqual([answer.ok, answer.exitCode, answer.target], [false, 2, null]);
  assert.match(answer.error, pattern);
};

test("without a flag it goes to the open space the folder belongs to, the nearest one first", () => {
  assert.deepEqual(goes({}, "/srv/kestrel/src"), {
    spaceId: "s1",
    spaceName: "Kestrel",
    machine: null,
    folder: "/srv/kestrel/src",
    createNewSpace: false,
    newSpaceName: null,
    targetOrigin: "start",
    existingTabNames: ["Old"],
  });
  assert.equal(goes({}, "/srv/kestrel").spaceId, "s1");
  assert.equal(goes({}, "/srv/kestrel/inner/deep").spaceId, "s2");
  for (const cwd of ["/srv/kestrel-two", "/srv/marigold", "/srv/far", "/srv"]) {
    const target = goes({}, cwd);
    assert.deepEqual([target.spaceId, target.createNewSpace, target.folder], [null, true, cwd], cwd);
  }
});

test("a space at the home folder or the root takes only what is run right there", () => {
  assert.equal(goes({}, HOME).spaceId, "s4");
  assert.equal(goes({}, `${HOME}/marigold`).spaceId, null);
  assert.equal(goes({}, "/").spaceId, "s5");
});

test("a space is found by its real folder too, and of two in one folder the one in front", () => {
  const linked = [{ id: "a", name: "A", folder: "/link", realFolder: "/real/harbor" }];
  assert.equal(goes({}, "/real/harbor/src", linked).spaceId, "a");
  const twins = [
    { id: "a", name: "A", folder: "/srv/x" },
    { id: "b", name: "B", folder: "/srv/x/", active: true },
  ];
  assert.equal(goes({}, "/srv/x", twins).spaceId, "b");
  assert.equal(goes({}, "/srv/x", [...twins].reverse()).spaceId, "b");
  const windows = [{ id: "w", name: "W", folder: "C:\\Work\\Harbor" }];
  assert.equal(goes({}, "c:\\work\\harbor\\src", windows).spaceId, "w");
});

test("--folder is read from where the command was run, and counts as chosen by hand", () => {
  for (const [folder, at] of [
    ["inner", "/srv/kestrel/inner"],
    ["./inner/", "/srv/kestrel/inner"],
    ["../marigold", "/srv/marigold"],
    ["../../../..", "/"],
    ["/srv/far/./x", "/srv/far/x"],
  ]) {
    const target = goes({ folder }, "/srv/kestrel");
    assert.deepEqual([target.folder, target.targetOrigin], [at, "hand"], folder);
  }
  assert.equal(goes({ folder: "inner" }, "/srv/kestrel").spaceId, "s2");
  assert.equal(goes({ folder: "..\\two" }, "C:\\Work\\one", []).folder, "C:\\Work\\two");
});

test("a leading ~ in --folder is the home folder, here and not on another machine", () => {
  for (const [folder, at] of [
    ["~", HOME],
    ["~/", HOME],
    ["~/marigold", `${HOME}/marigold`],
    ["~/../x", `${HOME.split("/").slice(0, -1).join("/")}/x`],
    ["~other/x", "/srv/kestrel/~other/x"],
    ["x/~/y", "/srv/kestrel/x/~/y"],
    ["~\\x", "/srv/kestrel/~\\x"],
  ]) {
    assert.equal(goes({ folder }, "/srv/kestrel").folder, at, folder);
  }
  assert.equal(goes({ folder: "~" }, "/srv/kestrel").spaceId, "s4");
  assert.equal(goes({ folder: "~/far", machine: "studio-2" }, "/srv/kestrel").folder, "~/far");
  assert.equal(goes({ folder: "~/far", space: "Kestrel" }, "/srv").folder, `${HOME}/far`);
  const windowsHome = "C:\\Homes\\me\\";
  for (const folder of ["~\\x", "~/x"]) {
    const { target } = resolveCliTarget({ cliOpts: { folder }, cwd: "D:\\work", openSpaces: [], home: windowsHome });
    assert.equal(target.folder, "C:\\Homes\\me\\x", folder);
  }
  assert.equal(core.expandHome("~/x", null), "~/x");
  assert.equal(core.expandHome("~/x", "/home/$&"), "/home/$&/x");
});

test("--space takes an id or a name, and never guesses between two", () => {
  for (const space of ["s1", "Kestrel", "kestrel"]) {
    const target = goes({ space }, "/srv/marigold");
    assert.deepEqual([target.spaceId, target.folder, target.targetOrigin], ["s1", "/srv/kestrel", "hand"], space);
  }
  assert.equal(goes({ space: "s1", folder: "sub" }, "/srv/marigold").folder, "/srv/marigold/sub");
  lost(/No open space is called "Nowhere"/, { space: "Nowhere" }, "/srv");
  lost(/No open space is called/, { space: "s1" }, "/srv", null);
  const twins = [
    { id: "a", name: "Notes" },
    { id: "b", name: "Notes" },
    { id: "c", name: "notes" },
  ];
  lost(/2 open spaces are called "Notes": use its id/, { space: "Notes" }, "/srv", twins);
  assert.equal(goes({ space: "notes" }, "/srv", twins).spaceId, "c", "the exact spelling comes first");
  assert.equal(goes({ space: "b" }, "/srv", twins).spaceId, "b");
});

test("--new-space makes one in the folder, whatever is open there", () => {
  const target = goes({ newSpace: "marigold" }, "/srv/kestrel");
  assert.deepEqual(
    [target.spaceId, target.createNewSpace, target.newSpaceName, target.spaceName, target.folder, target.targetOrigin],
    [null, true, "marigold", "marigold", "/srv/kestrel", "hand"],
  );
});

test("on a paired machine the folder here says nothing, and a folder there is given whole", () => {
  const target = goes({ machine: "studio-2" }, "/srv/kestrel");
  assert.deepEqual([target.machine, target.folder, target.createNewSpace], ["studio-2", "", true]);
  for (const folder of ["/srv/x", "~/x", "~", "C:\\x"]) {
    assert.equal(goes({ machine: "studio-2", folder }, "/srv/kestrel").folder, folder);
  }
  for (const folder of ["x", "./x", "~other/x"]) lost(/needs the whole path/, { machine: "studio-2", folder }, "/srv");
  const there = goes({ space: "Studio" }, "/srv/kestrel");
  assert.deepEqual([there.spaceId, there.machine, there.folder], ["s3", "studio-2", "/srv/far"]);
  assert.equal(goes({ space: "Studio", machine: "studio-2" }, "/srv").spaceId, "s3");
  lost(/is not on "studio-2"/, { space: "Kestrel", machine: "studio-2" }, "/srv");
  lost(/needs the whole path/, { space: "Studio", folder: "x" }, "/srv");
});

test("when Herdr cannot list its spaces, a launch without --space goes to a new one", () => {
  for (const spaces of [null, [], [null, { name: "no id", folder: "/srv/kestrel" }]]) {
    assert.equal(goes({}, "/srv/kestrel", spaces).createNewSpace, true);
  }
});

// ---- Herdr ----

const LAUNCH = { argv: ["claude", "do it"], task: "do it", usesTaskField: false };
const doArgs = (job, more = {}) => buildHerdrDoArgs({ job, tabTitle: "Fix it", launch: LAUNCH, ...more });
const payload = (answer) => JSON.parse(answer.args[2]);

test("a tab opens in the space, or a new space opens, in the background unless asked", () => {
  const tab = doArgs({ spaceId: "s1", folder: "/srv/kestrel", machine: "studio-2" });
  assert.deepEqual(tab.args.slice(0, 2), ["do", "tab.new"]);
  assert.deepEqual(payload(tab), {
    space: "s1",
    name: "Fix it",
    argv: LAUNCH.argv,
    focus: false,
    folder: "/srv/kestrel",
  });
  const space = doArgs({ createNewSpace: true, newSpaceName: "marigold", machine: "studio-2", folder: "" });
  assert.deepEqual(space.args.slice(0, 2), ["do", "space.new"]);
  assert.deepEqual(payload(space), {
    name: "marigold",
    tab: "Fix it",
    argv: LAUNCH.argv,
    focus: false,
    machine: "studio-2",
  });
  assert.equal(payload(doArgs({ spaceId: null })).name, "Fix it", "a new space without a name has the tab's");
  assert.equal(payload(doArgs({ spaceId: "s1", focusOnLaunch: true })).focus, true);
  for (const focusOnLaunch of [undefined, null, "true", 1]) {
    assert.equal(payload(doArgs({ spaceId: "s1", focusOnLaunch })).focus, false);
  }
  assert.equal(payload(doArgs({ spaceId: "s1" }, { tabTitle: " \n" })).name, DISPLAY_NAME);
});

test("the task is handed over apart only for an agent that takes it so", () => {
  assert.equal("task" in payload(doArgs({ spaceId: "s1" })), false);
  assert.equal(payload(doArgs({ spaceId: "s1" }, { launch: { ...LAUNCH, usesTaskField: true } })).task, "do it");
});

test("what does not fit in one argument is refused before anything is opened", () => {
  const sized = (platform, text) => doArgs({ spaceId: "s1" }, { platform, launch: { ...LAUNCH, argv: ["x", text] } });
  const room = (platform) => {
    const limit = platform === "windows" ? core.CLI_HERDR_DO_MAX_BYTES_WINDOWS : core.CLI_HERDR_DO_MAX_BYTES_POSIX;
    const empty = sized(platform, "").args[2];
    return limit - empty.length - (platform === "windows" ? empty.match(/"/g).length : 0);
  };
  for (const platform of ["macos", "linux", "windows", null]) {
    assert.equal(sized(platform, "x".repeat(room(platform))).ok, true, platform);
    for (const text of ["x".repeat(room(platform) + 1), "\u00e9".repeat(room(platform) / 2 + 1)]) {
      const answer = sized(platform, text);
      assert.deepEqual([answer.ok, answer.exitCode, answer.args], [false, 2, null]);
      assert.match(answer.error, /too long to hand to Herdr/);
    }
  }
  // A quote takes more room on a Windows command line: \" in JSON is \\\" there.
  assert.equal(sized("windows", '"'.repeat(Math.floor(room("windows") / 4))).ok, true);
  assert.equal(sized("windows", '"'.repeat(Math.floor(room("windows") / 4) + 1)).ok, false);
});

test("Herdr's answer gives the terminal, and the space when it says so", () => {
  assert.deepEqual(parseHerdrDoResult('{"pane":"p1","terminal":"term-1"}', "", 0), {
    ok: true,
    terminal: "term-1",
    spaceId: null,
    tabId: null,
    error: null,
  });
  const whole = parseHerdrDoResult('{"terminal":"t","space":"s1","tab":"b1"}', "", 0);
  assert.deepEqual([whole.spaceId, whole.tabId], ["s1", "b1"]);
  for (const terminal of ["x; rm", "-x", "$(x)", "a\nb", 7, "", "x".repeat(97)]) {
    const read = parseHerdrDoResult(JSON.stringify({ terminal }), "", 0);
    assert.deepEqual([read.ok, read.terminal], [true, null], JSON.stringify(terminal));
  }
});

test("a call that went well but says nothing readable is no failure, so nobody launches twice", () => {
  for (const stdout of ["", "done", "[1]", "null", null]) {
    const read = parseHerdrDoResult(stdout, "", 0);
    assert.deepEqual([read.ok, read.terminal, read.error], [true, null, null]);
  }
});

test("a call that failed says why on one line", () => {
  assert.match(parseHerdrDoResult('{"error":"no such space"}', "", 0).error, /no such space/i);
  assert.match(parseHerdrDoResult("", '{"error":"no such space"}', 1).error, /no such space/i);
  assert.match(parseHerdrDoResult("", "not\nrunning", 1).error, /not running/i);
  assert.equal(parseHerdrDoResult("", "", 1).error, "Herdr did not open the tab.");
  for (const code of [1, null, undefined]) assert.equal(parseHerdrDoResult('{"terminal":"t"}', "", code).ok, false);
  assert.equal(parseHerdrDoResult('{"terminal":"t"}', "", 1).terminal, null);
});

test("a terminal is found in the list of open spaces", () => {
  const spaces = [
    { id: "s1", name: "One" },
    { id: "s2", name: "Two", tabs: [{ id: "b1" }, { id: "b2", terminals: [{ terminal: "t8" }, { terminal: "t9" }] }] },
  ];
  assert.deepEqual(locateTerminalInSpaces(spaces, "t9"), { spaceId: "s2", tabId: "b2", spaceName: "Two" });
  for (const [list, id] of [
    [spaces, "t7"],
    [spaces, null],
    [spaces, ""],
    [null, "t9"],
    [[null], "t9"],
  ]) {
    assert.equal(locateTerminalInSpaces(list, id), null);
  }
});

// ---- What is printed ----

const LAUNCHED = {
  ok: true,
  agent: "claude",
  model: "sonnet",
  effort: "high",
  folder: "/srv/kestrel",
  spaceName: "Kestrel",
  tabTitle: "Fix it",
  terminal: "term-1",
  finalPrompt: "the whole prompt",
};
const json = (result) => JSON.parse(formatCliOutput(result, { json: true }));
const FIELDS = [
  "schema",
  "ok",
  "exitCode",
  "error",
  "action",
  "dryRun",
  "agent",
  "model",
  "effort",
  "mode",
  "machine",
  "folder",
  "spaceId",
  "spaceName",
  "tabId",
  "tabTitle",
  "terminal",
  "focusCommand",
  "place",
  "placeSuggestion",
  "rewriteNeeded",
  "usedRewrite",
  "rewriteFailure",
  "quotaSwitchedFrom",
  "quotaWarning",
  "savedTo",
  "warnings",
];

test("the JSON has every field each time, and no other", () => {
  assert.deepEqual(Object.keys(json({ ok: true })), FIELDS);
  assert.deepEqual(Object.keys(json({ ...LAUNCHED, apiKey: "x", env: {} })), FIELDS);
  assert.deepEqual(Object.keys(json({ ok: true, dryRun: true })), [...FIELDS, "finalPrompt"]);
  const report = json(LAUNCHED);
  assert.deepEqual([report.schema, report.ok, report.exitCode, report.action], [1, true, 0, "launch"]);
  assert.equal(report.focusCommand, "herdr-app do pane.focus --terminal term-1");
  assert.deepEqual([json({ ok: false }).exitCode, json({ ok: false, exitCode: 2 }).exitCode], [1, 2]);
  assert.match(formatCliOutput(LAUNCHED, { json: true }), /^\{.*\}\n$/);
});

test("the prompt is printed for a dry run alone", () => {
  for (const dryRun of [undefined, false, "true", 1]) {
    for (const how of [{}, { json: true }]) {
      assert.doesNotMatch(formatCliOutput({ ...LAUNCHED, dryRun }, how), /whole prompt|finalPrompt/);
    }
  }
  const dry = json({ ...LAUNCHED, dryRun: true });
  assert.deepEqual([dry.finalPrompt, dry.action], ["the whole prompt", "dry-run"]);
  const text = formatCliOutput({ ...LAUNCHED, dryRun: true });
  assert.ok(text.endsWith("Dry run: nothing was launched\n\nthe whole prompt\n"));
});

test("a terminal id that could do harm in a shell is not printed", () => {
  const report = json({ ...LAUNCHED, terminal: "x; rm" });
  assert.deepEqual([report.terminal, report.focusCommand], [null, null]);
});

test("as text, a move to another place is the first line, and each thing has one line", () => {
  const text = formatCliOutput({
    ...LAUNCHED,
    place: { name: "marigold", folder: "/srv/marigold" },
    placeSuggestion: { name: "pebble", folder: "/srv/pebble" },
    quotaSwitchedFrom: "codex",
    quotaWarning: "Codex is at its limit",
    rewriteFailure: "no answer",
    warnings: ["one\ntwo", "\u001b[31mred\u202e"],
  });
  assert.deepEqual(text.split("\n"), [
    "Place: marigold (/srv/marigold)",
    "Agent: claude",
    "Model: sonnet",
    "Effort: high",
    "Folder: /srv/kestrel",
    "Space: Kestrel",
    "Tab: Fix it",
    "Terminal: term-1",
    "Focus: herdr-app do pane.focus --terminal term-1",
    "Could also be meant for: pebble (/srv/pebble)",
    "Switched from: codex",
    "Quota: Codex is at its limit",
    "Not rewritten: no answer",
    "Warning: one two",
    "Warning: [31mred",
    "",
  ]);
});

test("a failure and a save are said in words", () => {
  assert.equal(formatCliOutput({ ok: false, error: "No such folder." }), "Error: No such folder.\n");
  assert.equal(formatCliOutput({ ok: false }), "Error: Something went wrong.\n");
  assert.equal(formatCliOutput({ ok: true, action: "save", savedTo: "notes.md" }), "Saved to: notes.md\n");
  assert.equal(json({ ok: true, action: "save" }).action, "save");
});
