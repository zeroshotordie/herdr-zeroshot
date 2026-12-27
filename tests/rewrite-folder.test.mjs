import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { importMod, REWRITE_BASE_NAME } from "./helpers.mjs";

// D32. The folder a rewrite CLI starts in is made inside one base that belongs to the account
// alone, straight under its home. These tests run the real shell steps, in a stand-in home: the
// step that looks the home up is only ever run to read, because it does not listen to $HOME and
// would otherwise write into the home of whoever runs the tests.

const catalog = await importMod("catalog.js");
const { ACCOUNT_HOME_STEP, PRIVATE_FOLDER_STEP, acceptRewriteFolder, rewriteFolderCommand, rewriteFolderRemoval } =
  catalog;
const posix = { skip: process.platform === "win32" ? "needs a POSIX shell" : false };

const sandboxes = [];
const sandbox = (name = "home") => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-rewrite-folder-"));
  sandboxes.push(root);
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { mode: 0o755 });
  return dir;
};
test.after(() => {
  for (const root of sandboxes) fs.rmSync(root, { recursive: true, force: true });
});

/** Runs the folder step with `h` already set, as the lookup step would leave it. */
const makeIn = (home, env = {}) =>
  spawnSync("sh", ["-c", PRIVATE_FOLDER_STEP], { env: { PATH: process.env.PATH, h: home, ...env }, encoding: "utf8" });
const mode = (file) => fs.statSync(file).mode & 0o777;
const DAY = 24 * 60 * 60 * 1000;
const age = (file, days) => {
  const then = new Date(Date.now() - days * DAY);
  fs.lutimesSync(file, then, then);
};

test("the folder step makes a private base and prints one new folder inside it, and nothing else", posix, () => {
  const home = sandbox();

  const first = makeIn(home);
  const second = makeIn(home);

  assert.deepEqual([first.status, first.stderr], [0, ""]);
  const made = first.stdout.replace(/\n$/, "");
  assert.match(made, /^[^\n]+$/);
  assert.equal(path.dirname(made), path.join(home, REWRITE_BASE_NAME));
  assert.match(path.basename(made), /^rewrite\.[A-Za-z0-9]{12}$/);
  assert.equal(acceptRewriteFolder(first.stdout, { localHome: home }), made);
  assert.equal(mode(path.dirname(made)), 0o700);
  assert.equal(mode(made), 0o700);
  assert.deepEqual(fs.readdirSync(made), []);
  assert.notEqual(second.stdout, first.stdout);
  assert.deepEqual(fs.readdirSync(home), [REWRITE_BASE_NAME]);
});

test("TMPDIR has no say in where the folder is made", posix, () => {
  const home = sandbox();
  const elsewhere = sandbox("elsewhere");

  const res = makeIn(home, {
    TMPDIR: elsewhere,
    TMP: elsewhere,
    TEMP: elsewhere,
    XDG_CACHE_HOME: elsewhere,
    HOME: elsewhere,
  });

  assert.equal(res.status, 0);
  assert.equal(res.stdout.startsWith(`${home}/${REWRITE_BASE_NAME}/rewrite.`), true);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test("a home with spaces, a quote and a dollar sign in its path survives the fixed command", posix, () => {
  const home = sandbox("my home's $HOME `x`");

  const res = makeIn(home);

  assert.equal(res.status, 0);
  assert.equal(acceptRewriteFolder(res.stdout, { localHome: home }), res.stdout.trimEnd());
  assert.equal(fs.statSync(res.stdout.trimEnd()).isDirectory(), true);
});

test("a base that is already there with loose permissions is closed again on every run", posix, () => {
  const home = sandbox();
  const base = path.join(home, REWRITE_BASE_NAME);
  fs.mkdirSync(base);
  fs.chmodSync(base, 0o777);

  const res = makeIn(home);

  assert.equal(res.status, 0);
  assert.equal(mode(base), 0o700);
});

test("a base that is a link is refused, and nothing is made where the link points", posix, () => {
  const home = sandbox();
  const target = sandbox("target");
  fs.symlinkSync(target, path.join(home, REWRITE_BASE_NAME));

  const res = makeIn(home);

  assert.deepEqual([res.status, res.stdout], [catalog.REWRITE_FOLDER_BASE_NOT_PRIVATE, ""]);
  assert.deepEqual(fs.readdirSync(target), []);
  assert.equal(mode(target), 0o755, "the folder behind the link keeps its permissions");
});

test("a base that is a file is refused", posix, () => {
  const home = sandbox();
  fs.writeFileSync(path.join(home, REWRITE_BASE_NAME), "");

  const res = makeIn(home);

  assert.deepEqual([res.status, res.stdout], [catalog.REWRITE_FOLDER_BASE_NOT_PRIVATE, ""]);
});

for (const loose of [0o777, 0o775, 0o757]) {
  test(
    `a home other accounts can write to (mode ${loose.toString(8)}) is refused: nothing above the base would be private`,
    posix,
    () => {
      const home = sandbox();
      fs.chmodSync(home, loose);

      const res = makeIn(home);

      assert.deepEqual([res.status, res.stdout], [catalog.REWRITE_FOLDER_NO_HOME, ""]);
      assert.deepEqual(fs.readdirSync(home), []);
    },
  );
}

for (const home of ["", "/", "//", "relative/home", "~nobody", "/no/such/home/anywhere"]) {
  test(`a home of ${JSON.stringify(home)} is refused and nothing is made`, posix, () => {
    const cwd = sandbox("cwd");

    const res = spawnSync("sh", ["-c", PRIVATE_FOLDER_STEP], {
      cwd,
      env: { PATH: process.env.PATH, h: home },
      encoding: "utf8",
    });

    assert.deepEqual([res.status, res.stdout], [catalog.REWRITE_FOLDER_NO_HOME, ""]);
    assert.deepEqual(fs.readdirSync(cwd), []);
    assert.equal(fs.existsSync(`/${REWRITE_BASE_NAME}`), false);
  });
}

test("a home given as a path from the current folder is refused even when that folder is there", posix, () => {
  const cwd = sandbox("cwd");
  fs.mkdirSync(path.join(cwd, "relative/home"), { recursive: true, mode: 0o755 });

  const res = spawnSync("sh", ["-c", PRIVATE_FOLDER_STEP], {
    cwd,
    env: { PATH: process.env.PATH, h: "relative/home" },
    encoding: "utf8",
  });

  assert.deepEqual([res.status, res.stdout], [catalog.REWRITE_FOLDER_NO_HOME, ""]);
  assert.deepEqual(fs.readdirSync(path.join(cwd, "relative/home")), []);
});

test("without a find program the home cannot be checked, so the step refuses", posix, () => {
  const home = sandbox();
  const bin = sandbox("bin");
  for (const tool of ["mkdir", "chmod", "mktemp", "rmdir"]) {
    const found = ["/bin", "/usr/bin"].map((dir) => path.join(dir, tool)).find((file) => fs.existsSync(file));
    fs.symlinkSync(found, path.join(bin, tool));
  }

  const res = spawnSync("/bin/sh", ["-c", PRIVATE_FOLDER_STEP], { env: { PATH: bin, h: home }, encoding: "utf8" });

  assert.deepEqual([res.status, res.stdout], [catalog.REWRITE_FOLDER_NO_HOME, ""]);
  assert.deepEqual(fs.readdirSync(home), []);
});

/** A folder with one stand-in program in it, to put first on PATH. */
const standIn = (tool, script) => {
  const bin = sandbox("bin");
  fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return bin;
};

// /usr is there on every POSIX system, belongs to root and is closed to other accounts, so only
// the question "is it mine" can refuse it. Run as root the step would accept it, and write there.
const anothersFolder = {
  skip: posix.skip || (fs.statSync("/usr").uid === process.getuid() ? "this account owns /usr" : false),
};
test("a home that belongs to another account is refused, and nothing is made in it", anothersFolder, () => {
  const res = makeIn("/usr");

  assert.deepEqual([res.status, res.stdout], [catalog.REWRITE_FOLDER_NO_HOME, ""]);
  assert.equal(fs.existsSync(`/usr/${REWRITE_BASE_NAME}`), false);
});

// It takes a second account to run this one for real, so the check is held by its text: the base
// must be a folder, not a link, and this account's own, and the step stops when it is not.
test("the step asks whether the base is this account's own before it uses it", () => {
  const lines = PRIVATE_FOLDER_STEP.split("\n");
  const check = `[ -d "$b" ] && [ ! -L "$b" ] && [ -O "$b" ] || exit ${catalog.REWRITE_FOLDER_BASE_NOT_PRIVATE}`;

  assert.equal(lines.includes(check), true);
  assert.equal(lines.indexOf(check) > lines.indexOf('mkdir "$b" 2>/dev/null'), true, "asked after the base is made");
  assert.equal(lines.indexOf(check) < lines.findIndex((line) => line.startsWith("chmod ")), true);
  assert.equal(lines.indexOf(check) < lines.findIndex((line) => line.startsWith("mktemp ")), true);
});

test("when the base cannot be closed to other accounts, no folder is made in it", posix, () => {
  const home = sandbox();
  const bin = standIn("chmod", "exit 1");

  const res = makeIn(home, { PATH: `${bin}:${process.env.PATH}` });

  assert.deepEqual([res.status, res.stdout], [catalog.REWRITE_FOLDER_BASE_NOT_PRIVATE, ""]);
  assert.deepEqual(fs.readdirSync(path.join(home, REWRITE_BASE_NAME)), []);
});

test("the base is made closed to other accounts from the start, not only by the chmod after it", posix, () => {
  const home = sandbox();
  const bin = standIn("chmod", "exit 0");
  const before = process.umask(0o022);

  const res = makeIn(home, { PATH: `${bin}:${process.env.PATH}` });
  process.umask(before);

  assert.equal(res.status, 0);
  assert.equal(mode(path.join(home, REWRITE_BASE_NAME)), 0o700);
  assert.equal(mode(res.stdout.trimEnd()), 0o700);
});

test("empty folders a stopped run left behind go after a day; nothing else is touched", posix, () => {
  const home = sandbox();
  const base = path.join(home, REWRITE_BASE_NAME);
  const elsewhere = sandbox("elsewhere");
  fs.mkdirSync(base, { mode: 0o700 });
  const at = (name) => path.join(base, name);
  fs.writeFileSync(path.join(elsewhere, "keep.txt"), "kept");

  fs.mkdirSync(at("rewrite.oldEMPTY0001"));
  fs.mkdirSync(at("rewrite.freshEMPTY01"));
  fs.mkdirSync(at("rewrite.oldWITHFILE1"));
  fs.writeFileSync(at("rewrite.oldWITHFILE1/note.txt"), "kept");
  fs.symlinkSync(elsewhere, at("rewrite.oldLINK00001"));
  // A link to an empty folder and a plain file, both of the step's own name shape: rmdir takes
  // neither, which is why the sweep leaves the same things with or without its -type d.
  const emptyElsewhere = sandbox("empty-elsewhere");
  fs.symlinkSync(emptyElsewhere, at("rewrite.oldLINK00002"));
  fs.writeFileSync(at("rewrite.oldFILE00001"), "kept");
  fs.mkdirSync(at("rewrite.short"));
  fs.mkdirSync(at("something-else"));
  fs.mkdirSync(at("rewrite.oldEMPTY0001.bak"));
  for (const name of [
    "rewrite.oldEMPTY0001",
    "rewrite.oldWITHFILE1",
    "rewrite.oldLINK00001",
    "rewrite.oldLINK00002",
    "rewrite.oldFILE00001",
    "rewrite.short",
    "something-else",
    "rewrite.oldEMPTY0001.bak",
  ]) {
    age(at(name), 3);
  }

  const res = makeIn(home);

  assert.equal(res.status, 0);
  const made = path.basename(res.stdout.trimEnd());
  assert.deepEqual(
    fs.readdirSync(base).sort(),
    [
      made,
      "rewrite.freshEMPTY01",
      "rewrite.oldWITHFILE1",
      "rewrite.oldLINK00001",
      "rewrite.oldLINK00002",
      "rewrite.oldFILE00001",
      "rewrite.short",
      "something-else",
      "rewrite.oldEMPTY0001.bak",
    ].sort(),
  );
  assert.equal(fs.readFileSync(at("rewrite.oldWITHFILE1/note.txt"), "utf8"), "kept");
  assert.equal(fs.lstatSync(at("rewrite.oldLINK00001")).isSymbolicLink(), true);
  assert.deepEqual(fs.readdirSync(elsewhere), ["keep.txt"]);
  assert.equal(fs.lstatSync(at("rewrite.oldLINK00002")).isSymbolicLink(), true);
  assert.deepEqual(fs.readdirSync(emptyElsewhere), []);
  assert.equal(fs.readFileSync(at("rewrite.oldFILE00001"), "utf8"), "kept");
});

// ---- the step that finds the home: read only ----

const account = os.userInfo();
const lookUp = (env) =>
  spawnSync("sh", ["-c", `${ACCOUNT_HOME_STEP}\nprintf %s "$h"`], {
    env: { PATH: process.env.PATH, ...env },
    encoding: "utf8",
  });

for (const [label, env] of [
  ["not set", {}],
  ["empty", { HOME: "" }],
  ["the top of the disk", { HOME: "/" }],
  ["pointed at another folder", { HOME: "/srv/sandbox/moved-home" }],
]) {
  test(`with HOME ${label}, the home is still the one the account database has`, posix, () => {
    const res = lookUp(env);

    if (/^[A-Za-z0-9_][A-Za-z0-9._@-]*$/.test(account.username)) {
      assert.deepEqual([res.status, res.stdout], [0, account.homedir]);
    } else {
      assert.equal(res.status, 11, "an account name the step will not hand to the shell");
    }
  });
}

for (const name of [
  "-",
  "+",
  "",
  "two words",
  "a;touch pwned",
  "$(touch pwned)",
  "`touch pwned`",
  "a/../../etc",
  "-root",
  "ok\ntouch pwned",
]) {
  test(`an account name of ${JSON.stringify(name)} is never handed to the shell`, posix, () => {
    const bin = sandbox("bin");
    const cwd = sandbox("cwd");
    fs.writeFileSync(
      path.join(bin, "id"),
      `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(name).replace(/\$/g, "\\$").replace(/`/g, "\\`")}\n`,
      { mode: 0o755 },
    );

    const res = spawnSync("sh", ["-c", `${ACCOUNT_HOME_STEP}\nprintf %s "$h"`], {
      cwd,
      env: { PATH: `${bin}:${process.env.PATH}`, OLDPWD: "/srv/sandbox/old", PWD: cwd },
      encoding: "utf8",
    });

    assert.deepEqual([res.status, res.stdout], [11, ""]);
    assert.deepEqual(fs.readdirSync(cwd), [], "something from the name was run");
  });
}

test("an account lookup that fails is not believed, whatever it printed", posix, () => {
  const bin = standIn("id", "echo nobody\nexit 1");

  const res = lookUp({ PATH: `${bin}:${process.env.PATH}` });

  assert.deepEqual([res.status, res.stdout], [11, ""]);
});

// ---- the command as a whole ----

test("the command is the lookup step followed by the folder step, and is the same text every time", () => {
  const { bin, args } = rewriteFolderCommand();

  assert.deepEqual([bin, args], ["sh", ["-c", `${ACCOUNT_HOME_STEP}\n${PRIVATE_FOLDER_STEP}`]]);
  assert.deepEqual(rewriteFolderCommand(), rewriteFolderCommand());
  assert.deepEqual(rewriteFolderCommand({ windows: true }), rewriteFolderCommand({ windows: true }));
});

test("neither command reads where to work from an environment variable", () => {
  const posixScript = rewriteFolderCommand().args[1];
  const windowsScript = rewriteFolderCommand({ windows: true }).args.at(-1);

  assert.equal(/\$\{?(HOME|TMPDIR|TMP|TEMP|XDG_[A-Z_]+|PWD|OLDPWD)\b/.test(posixScript), false);
  assert.equal(/-p\b|-t\b|--tmpdir/.test(posixScript.split("\n").at(-1)), false, "mktemp is given the full path");
  assert.equal(/\$env:|%[A-Za-z]+%|GetTempPath/i.test(windowsScript), false);
  assert.equal(windowsScript.includes("GetFolderPath('LocalApplicationData')"), true);
  assert.equal(windowsScript.includes(`'${REWRITE_BASE_NAME}'`), true);
});

// No test runs the Windows step for real, on Windows or anywhere else, so the check against a
// base that is a link is held by its text: asked right after the base is made, before any folder
// is made inside it.
test("on Windows the step stops at a base that is a link before it makes anything inside", () => {
  const steps = rewriteFolderCommand({ windows: true }).args.at(-1).split("; ");
  const check = `if ((Get-Item -LiteralPath $b -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { exit ${catalog.REWRITE_FOLDER_BASE_NOT_PRIVATE} }`;

  assert.equal(steps.includes(check), true);
  assert.equal(steps.indexOf(check), steps.findIndex((step) => step.includes("New-Item")) + 1);
  assert.equal(steps.indexOf(check) < steps.findIndex((step) => step.includes("rewrite.")), true);
});

// ---- what comes back ----

const HOME = "/home/sandbox-user";
const GOOD = `${HOME}/${REWRITE_BASE_NAME}/rewrite.Ab3dEf6hIj9k`;

test("the printed folder is returned as printed, without its line break", () => {
  assert.equal(acceptRewriteFolder(`${GOOD}\n`, { localHome: HOME }), GOOD);
  assert.equal(acceptRewriteFolder(GOOD, { localHome: HOME }), GOOD);
  assert.equal(acceptRewriteFolder(`${GOOD}\n`), GOOD, "another machine: its own home, whatever it is");
  assert.equal(acceptRewriteFolder(`${GOOD}\n`, { localHome: `${HOME}/` }), GOOD);
});

test("a name with two dots in it is not a way up", () => {
  const home = "/home/a..b";
  const folder = `${home}/${REWRITE_BASE_NAME}/rewrite.Ab3dEf6hIj9k`;

  assert.equal(acceptRewriteFolder(folder, { localHome: home }), folder);
});

for (const [label, printed, opts] of [
  ["nothing", "", {}],
  ["two folders", `${GOOD}\n${GOOD}\n`, {}],
  ["a blank line first", `\n${GOOD}\n`, {}],
  ["a carriage return inside", `${HOME}/${REWRITE_BASE_NAME}/rewrite.Ab3dEf\r6hIj9k`, {}],
  ["a NUL inside", `${HOME}\0/${REWRITE_BASE_NAME}/rewrite.Ab3dEf6hIj9k`, {}],
  ["a .. part", `${HOME}/../other/${REWRITE_BASE_NAME}/rewrite.Ab3dEf6hIj9k`, {}],
  ["a .. part at the end", `${GOOD}/..`, {}],
  ["a . part", `${HOME}/./${REWRITE_BASE_NAME}/rewrite.Ab3dEf6hIj9k`, {}],
  ["no home above the base", `/${REWRITE_BASE_NAME}/rewrite.Ab3dEf6hIj9k`, {}],
  ["a base under another name", `${HOME}/.cache/rewrite.Ab3dEf6hIj9k`, {}],
  ["a base whose name only starts the same", `${HOME}/${REWRITE_BASE_NAME}-old/rewrite.Ab3dEf6hIj9k`, {}],
  ["the base itself", `${HOME}/${REWRITE_BASE_NAME}`, {}],
  ["a folder under another name", `${HOME}/${REWRITE_BASE_NAME}/tmp.Ab3dEf6hIj9k`, {}],
  ["a folder name that is too short", `${HOME}/${REWRITE_BASE_NAME}/rewrite.Ab3dEf6hIj9`, {}],
  ["a folder name that is too long", `${HOME}/${REWRITE_BASE_NAME}/rewrite.Ab3dEf6hIj9kL`, {}],
  ["a folder name with another character in it", `${HOME}/${REWRITE_BASE_NAME}/rewrite.Ab3dEf-hIj9k`, {}],
  ["a folder name with a space at its end", `${GOOD} `, {}],
  ["a folder below the new folder", `${GOOD}/deeper`, {}],
  ["another home than this computer's", GOOD, { localHome: "/home/somebody-else" }],
  ["a home that only starts the same", GOOD, { localHome: "/home/sandbox" }],
  ["a home deeper than this computer's", `${HOME}/sub/${REWRITE_BASE_NAME}/rewrite.Ab3dEf6hIj9k`, { localHome: HOME }],
  ["a Windows path on a POSIX machine", `C:\\Users\\x\\${REWRITE_BASE_NAME}\\rewrite.Ab3dEf6hIj9k`, {}],
  ["a POSIX path on Windows", GOOD, { windows: true }],
  ["a network share", `\\\\server\\share\\${REWRITE_BASE_NAME}\\rewrite.Ab3dEf6hIj9k`, { windows: true }],
  ["a base at the top of a drive", `C:\\${REWRITE_BASE_NAME}\\rewrite.Ab3dEf6hIj9k`, { windows: true }],
  ["a path without a drive", `\\Users\\x\\${REWRITE_BASE_NAME}\\rewrite.Ab3dEf6hIj9k`, { windows: true }],
  ["a .. part on Windows", `C:\\Users\\x\\..\\${REWRITE_BASE_NAME}\\rewrite.Ab3dEf6hIj9k`, { windows: true }],
]) {
  test(`an answer with ${label} is refused`, () => {
    assert.equal(acceptRewriteFolder(printed, opts), null);
  });
}

test("on Windows the folder in the local app-data folder is believed, with either line ending", () => {
  const folder = `C:\\Users\\sandbox-user\\AppData\\Local\\${REWRITE_BASE_NAME}\\rewrite.0a1b2c3d4e5f`;

  assert.equal(acceptRewriteFolder(`${folder}\r\n`, { windows: true }), folder);
  assert.equal(acceptRewriteFolder(`${folder}\n`, { windows: true }), folder);
  assert.equal(acceptRewriteFolder(folder.replace(/\\/g, "/"), { windows: true }), folder.replace(/\\/g, "/"));
});

// ---- removing the folder again ----

const LEAF = "rewrite.0a1b2c3d4e5f";
const inAccountFolder = (name, leaf = LEAF) =>
  ["C:", "Users", name, "AppData", "Local", REWRITE_BASE_NAME, leaf].join("\\");

test("away from Windows the folder is handed to rmdir as one argument, whatever is in its path", () => {
  const folder = `/home/it's & me/${REWRITE_BASE_NAME}/${LEAF}`;

  assert.deepEqual(rewriteFolderRemoval(folder), { bin: "rmdir", args: [folder] });
});

test("on Windows the removal is one fixed text with the folder's own name in it, and no path", () => {
  const { bin, args } = rewriteFolderRemoval(inAccountFolder("sandbox-user"), { windows: true });

  assert.deepEqual([bin, args.slice(0, 2), args.length], ["powershell", ["-NoProfile", "-Command"], 3]);
  const script = args[2];
  assert.equal(script.includes("GetFolderPath('LocalApplicationData')"), true);
  assert.equal(script.includes(`'${REWRITE_BASE_NAME}'`), true);
  assert.equal(script.endsWith(`[IO.Directory]::Delete((Join-Path $b '${LEAF}'))`), true);
  assert.equal(script.includes("sandbox-user"), false);
  // An empty folder only, by a call that takes no pattern and goes no deeper.
  assert.equal(/Remove-Item|-Recurse|rmdir|\bcmd\b|\$env:|%[A-Za-z]+%|\$true/i.test(script), false);
});

// cmd reads these in an argument as its own; Windows allows every one of them in an account's name.
for (const name of ["R&D", "100%user%", "it's me", "a^b", "x;calc", "$(calc)", "`calc`", "a|b", "(1)", "名前"]) {
  test(`on Windows an account folder named ${name} changes nothing in the removal command`, () => {
    assert.deepEqual(
      rewriteFolderRemoval(inAccountFolder(name), { windows: true }),
      rewriteFolderRemoval(inAccountFolder("sandbox-user"), { windows: true }),
    );
  });
}

for (const [label, leaf] of [
  ["a quote and a command", "rewrite.0a1b2c3d4e5f'; calc; '"],
  ["a quote", "rewrite.0a1b2c3d4e'f"],
  ["a dollar sign", "rewrite.0a1b2c3d4e$f"],
  ["a space", "rewrite.0a1b2c3d4e f"],
  ["a line break", "rewrite.0a1b2c\n3d4e5f"],
  ["a line break at its end", `${LEAF}\n`],
  ["eleven characters", "rewrite.0a1b2c3d4e5"],
  ["thirteen characters", "rewrite.0a1b2c3d4e5f6"],
  ["another start", "tmp.0a1b2c3d4e5f"],
  ["nothing", ""],
]) {
  test(`on Windows a folder name with ${label} gives no removal command at all`, () => {
    assert.equal(rewriteFolderRemoval(inAccountFolder("sandbox-user", leaf), { windows: true }), null);
  });
}

test("on Windows a folder written with forward slashes is removed by the same name", () => {
  assert.deepEqual(
    rewriteFolderRemoval(inAccountFolder("sandbox-user").replace(/\\/g, "/"), { windows: true }),
    rewriteFolderRemoval(inAccountFolder("sandbox-user"), { windows: true }),
  );
});
