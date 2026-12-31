// Decision D105 on disk: who can read a saved note and the screenshots copied for it, what stops a
// write, what Undo takes away, and how the person's own save command is started. The rules about
// the text itself are in save-core.test.mjs, and what the dialog does is in dialog-save.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";
import { createModSandbox, memoryHost, SANDBOX_HOME } from "./mod-sandbox.mjs";

const core = await importMod("save-core.js");
const sandbox = createModSandbox("save-files");
test.after(sandbox.cleanup);
const config = await sandbox.importCopy("config.js");
const save = await sandbox.importCopy("save.js");

const DONE = { code: 0, stdout: "", stderr: "" };
/** A host whose programs all succeed unless `answer` says otherwise. */
const open = ({ files = {}, platform = "macos", answer = () => DONE } = {}) =>
  sandbox.setHost(memoryHost({ files, platform, exec: (bin, args) => answer(bin, args) ?? DONE }));
const ran = (host) => host.execs.map(({ bin, args }) => [bin, ...args].join(" "));
const plain = { plainFile: async () => "plain" };

const host0 = open();
const NOTES = config.notesPath();
const NOTES_FILES = config.notesFilesDir();
const PASTED = config.pastedDir();
const CLIP = `${PASTED}/clip-1.png`;
const BLOCK = "## 2031-05-10 08:00:00\n\nan idea\n";
host0.execs.length = 0;

test("the limits leave room under what Herdr can read back", () => {
  assert.deepEqual([core.NOTES_MAX_BYTES, core.NOTE_MAX_BYTES], [960 * 1024, 64 * 1024]);
  assert.ok(core.NOTES_MAX_BYTES < 1024 * 1024, "a file over 1 MiB could never be added to again");
  assert.deepEqual([core.SAVE_TIMEOUT_MS, core.WINDOWS_CMD_MAX_BYTES], [15000, 8 * 1024]);
});

// ---- The notes file ----

test("the notes and the folder of their screenshots are on the list of written places, as the person's own", () => {
  open();
  for (const place of [NOTES, `${NOTES_FILES}/`]) {
    const entry = config.writtenPlaces().find((one) => one.place === place);
    assert.match(entry?.holds ?? "", /Never deleted by Forget or uninstall/i, place);
  }
});

test("a first note makes a file only its owner can read", async () => {
  const host = open();
  assert.deepEqual(await config.appendBuiltInNote(BLOCK, { plainFile: async () => "absent" }), {
    ok: true,
    path: NOTES,
  });
  assert.equal(host.files.get(NOTES), BLOCK);
  const calls = ran(host);
  assert.equal(calls[0], `mkdir -p ${config.dataDir()}`);
  const last = calls.at(-1).split(" ");
  assert.deepEqual([last[0], last[1], last.includes(NOTES)], ["chmod", "600", true], "closed once it is there");
  assert.equal(calls.filter((call) => call.startsWith("chmod 600")).length, 2, "and the folder before");
});

test("a link, or a file nobody could look at, is never written to, by a save or by its Undo", async () => {
  for (const state of ["other", "unknown"]) {
    const host = open({ files: { [NOTES]: BLOCK } });
    const plainFile = async () => state;
    const added = await config.appendBuiltInNote("## x\n\nmore\n", { plainFile });
    assert.equal(added.ok, false, state);
    assert.match(added.error, state === "other" ? /is a link or folder/ : /Could not verify/);
    assert.deepEqual(await config.undoBuiltInNote(BLOCK, { plainFile }), { ok: false, reason: state });
    assert.equal(host.files.get(NOTES), BLOCK);
  }
});

test("notes that cannot be read are not taken for a missing file", async () => {
  const host = open({ files: { [NOTES]: BLOCK } });
  host.readTextFile = async () => {
    throw new Error("notes.md is over 1 MiB");
  };
  const added = await config.appendBuiltInNote("## x\n\nmore\n", plain);
  assert.equal(added.ok, false);
  assert.match(added.error, /Could not read notes\.md/);
  assert.deepEqual(await config.undoBuiltInNote(BLOCK, plain), { ok: false, reason: "unreadable" });
  assert.equal(host.files.get(NOTES), BLOCK);
});

test("what another window wrote in the same moment is kept, by a save and by its Undo", async () => {
  /** The file changes once, between the look at it and the write. */
  const changedOnce = (host, to) => {
    const { readTextFile } = host;
    let left = 1;
    host.readTextFile = async (file) => {
      const text = await readTextFile(file);
      if (left-- > 0) host.files.set(NOTES, to);
      return text;
    };
  };
  const theirs = "## y\n\ntheirs\n";
  const saving = open({ files: { [NOTES]: "first\n" } });
  changedOnce(saving, `first\n\n${theirs}`);
  assert.equal((await config.appendBuiltInNote(BLOCK, plain)).ok, true);
  assert.equal(saving.files.get(NOTES), `first\n\n${theirs}\n${BLOCK}`);

  const undoing = open({ files: { [NOTES]: BLOCK } });
  changedOnce(undoing, `${BLOCK}\n${theirs}`);
  assert.deepEqual(await config.undoBuiltInNote(BLOCK, plain), { ok: true });
  assert.equal(undoing.files.get(NOTES), theirs);

  const busy = open({ files: { [NOTES]: BLOCK } });
  busy.writeTextFile = async () => {
    throw new Error("the file changed since it was read");
  };
  assert.match((await config.appendBuiltInNote("## x\n\nmore\n", plain)).error, /changed since it was read/);
  assert.deepEqual(await config.undoBuiltInNote(BLOCK, plain), { ok: false, reason: "write-failed" });
});

test("a note that another program wrote over is added again, after a short wait and never twice", async () => {
  const theirs = "## y\n\ntheirs\n";
  const host = open({ files: { [NOTES]: "first\n" } });
  const { writeTextFile, readTextFile } = host;
  let writes = 0;
  // Both had read the same file, and the other program's write lands just after ours.
  host.writeTextFile = async (...args) => {
    await writeTextFile(...args);
    writes += 1;
    if (writes === 1) host.files.set(NOTES, `first\n\n${theirs}`);
  };
  const waits = [];
  const sleep = async (ms) => waits.push(ms);
  assert.deepEqual(await config.appendBuiltInNote(BLOCK, { ...plain, sleep }), { ok: true, path: NOTES });
  assert.equal(host.files.get(NOTES), `first\n\n${theirs}\n${BLOCK}`);
  assert.deepEqual([writes, waits.length], [2, 1]);
  assert.ok(waits[0] >= 15 && waits[0] < 50, `${waits[0]} ms`);

  // The look at it fails once, although the note is there.
  let reads = 0;
  host.readTextFile = async (file) => {
    reads += 1;
    if (reads === 2) throw new Error("busy");
    return readTextFile(file);
  };
  const more = "## z\n\nmore\n";
  assert.equal((await config.appendBuiltInNote(more, { ...plain, sleep })).ok, true);
  assert.equal(host.files.get(NOTES), `first\n\n${theirs}\n${BLOCK}\n${more}`);
});

test("a note that never stays is not called saved", async () => {
  const host = open({ files: { [NOTES]: "first\n" } });
  let writes = 0;
  host.writeTextFile = async () => {
    writes += 1;
    // The words are there, and not as a note of their own.
    host.files.set(NOTES, `first > ${BLOCK}`);
  };
  const added = await config.appendBuiltInNote(BLOCK, plain);
  assert.equal(added.ok, false);
  assert.match(added.error, /replaced by another program/);
  assert.equal(writes, 20);
});

// ---- Screenshots ----

const keep = (attachments, more = {}) =>
  save.preservePastedAttachments(attachments, {
    pastedDirPath: PASTED,
    notesFilesDirPath: NOTES_FILES,
    plainFile: async () => "absent",
    now: 7,
    ...more,
  });

test("a pasted screenshot is copied into a folder, and under a mode, for its owner alone", async () => {
  const host = open();
  const own = { path: "/srv/sandbox/clip-9.png" };
  const copy = `${NOTES_FILES}/note-7-0-clip-1.png`;
  const kept = await keep([{ path: CLIP, name: "clip-1.png" }, own]);
  assert.deepEqual(kept, { ok: true, attachments: [{ path: copy, name: "clip-1.png" }, own], copiedFiles: [copy] });
  assert.deepEqual(ran(host), [
    `mkdir -p ${NOTES_FILES}`,
    `chmod 700 ${NOTES_FILES}`,
    `cp -- ${CLIP} ${copy}`,
    `chmod 600 ${copy}`,
  ]);
  host.execs.length = 0;
  assert.deepEqual(await keep([own]), { ok: true, attachments: [own], copiedFiles: [] });
  assert.deepEqual(host.execs, [], "without a pasted one nothing is started");
});

test("nothing is copied into a folder that is a link, and a copy that fails takes the others along", async () => {
  for (const state of ["other", "unknown"]) {
    const host = open();
    const kept = await keep([{ path: CLIP }], { plainFile: async () => state });
    assert.match(kept.error, /is a link or cannot be verified/);
    assert.deepEqual(host.execs, []);
  }
  const host = open({ answer: (bin, args) => (bin === "cp" && args[1].endsWith("clip-2.png") ? { code: 1 } : DONE) });
  const kept = await keep([{ path: CLIP }, { path: `${PASTED}/clip-2.png` }]);
  assert.match(kept.error, /Could not copy/);
  assert.equal(ran(host).at(-1), `rm -f -- ${NOTES_FILES}/note-7-0-clip-1.png`);
});

test("Undo removes copies in the notes' own folder and nothing else", async () => {
  const host = open();
  const copy = `${NOTES_FILES}/note-7-0-clip-1.png`;
  const others = [CLIP, `${NOTES_FILES}/deep/x.png`, `${NOTES_FILES}/..`, `${NOTES_FILES}-2/x.png`, "", null];
  await save.removePreservedAttachments([copy, ...others], { notesFilesDirPath: NOTES_FILES });
  assert.deepEqual(ran(host), [`rm -f -- ${copy}`]);
  host.execs.length = 0;
  await save.removePreservedAttachments(others, { notesFilesDirPath: NOTES_FILES });
  assert.deepEqual(host.execs, []);
});

test("on Windows the paths of a copy stand in the command itself, and none is handed over after it", async () => {
  const host = open({ platform: "windows" });
  const pastedDirPath = "C:\\Homes\\O'Brien\\pasted";
  const notesFilesDirPath = "C:\\Homes\\O'Brien\\notes-files";
  const kept = await keep([{ path: `${pastedDirPath}\\clip-1.png` }], { pastedDirPath, notesFilesDirPath });
  const copy = `${notesFilesDirPath}\\note-7-0-clip-1.png`;
  assert.deepEqual(kept.copiedFiles, [copy]);
  await save.removePreservedAttachments([copy, copy], { notesFilesDirPath });
  const quoted = "'C:\\Homes\\O''Brien";
  const scripts = host.execs.filter(({ bin }) => bin === "powershell").map(({ args }) => args);
  const gone = `(${quoted}\\notes-files\\note-7-0-clip-1.png')`;
  assert.deepEqual(scripts, [
    ["-NoProfile", "-Command", `Copy-Item -LiteralPath (${quoted}\\pasted\\clip-1.png') -Destination ${gone} -Force`],
    [
      "-NoProfile",
      "-Command",
      `${gone}, ${gone} | ForEach-Object { Remove-Item -LiteralPath $_ -Force -ErrorAction SilentlyContinue }`,
    ],
  ]);
});

// ---- The person's own command ----

const MINE = { bin: "my-notes", args: ["add", "--", "an idea"], program: "my-notes" };

test("the command starts in the home folder of this computer with its arguments as they are", async () => {
  const host = open();
  assert.deepEqual(await save.runSaveCommand(MINE), { ok: true, program: "my-notes" });
  assert.deepEqual(host.execs, [
    { bin: "my-notes", args: MINE.args, opts: { cwd: SANDBOX_HOME, on: null, timeout: core.SAVE_TIMEOUT_MS } },
  ]);
  host.home = () => "";
  assert.match((await save.runSaveCommand(MINE)).error, /home folder/);
  assert.equal(host.execs.length, 1, "without a home folder it is not started somewhere else");
});

test("on Windows the program is the one on PATH, never one that lies in the home folder", async () => {
  const windowsHome = "C:\\Homes\\me";
  const at = (stdout, code = 0) => {
    const host = open({ platform: "windows", answer: (bin) => (bin === "where.exe" ? { code, stdout } : DONE) });
    host.home = () => windowsHome;
    return host;
  };
  const found = at(`${windowsHome}\\my-notes.exe\r\nC:\\Tools\\my-notes.exe\r\n`);
  assert.equal((await save.runSaveCommand(MINE)).ok, true);
  assert.deepEqual(
    found.execs.map(({ bin }) => bin),
    ["where.exe", "C:\\Tools\\my-notes.exe"],
  );
  for (const [host, why] of [
    [at(`${windowsHome}\\my-notes.exe\r\n`), /only in your home folder/],
    [at("C:\\Tools\\my-notes.cmd\r\n"), /Batch files/],
    [at("", 1), /Could not find/],
  ]) {
    sandbox.setHost(host);
    assert.match((await save.runSaveCommand(MINE)).error, why);
    assert.deepEqual(
      host.execs.map(({ bin }) => bin),
      ["where.exe"],
    );
  }
  // npm puts a script for other systems under the same name, and where.exe lists it first.
  const npm = "C:\\npm\\my-notes\r\nC:\\npm\\my-notes.cmd\r\n";
  for (const [stdout, started] of [
    [`${npm}C:\\Tools\\my-notes.EXE\r\n`, "C:\\Tools\\my-notes.EXE"],
    ["C:\\Tools\\my-notes\r\nC:\\Tools\\my-notes.com\r\n", "C:\\Tools\\my-notes.com"],
  ]) {
    const host = at(stdout);
    assert.equal((await save.runSaveCommand(MINE)).ok, true);
    assert.equal(host.execs.at(-1).bin, started);
  }
  for (const [stdout, why] of [
    [npm, /Batch files/],
    ["C:\\npm\\my-notes\r\nC:\\npm\\my-notes.ps1\r\n", /not a program Windows can start/],
    ["C:\\Windows\\System32\\cmd.exe\r\n", /cmd\.exe is not allowed/],
  ]) {
    const host = at(stdout);
    assert.match((await save.runSaveCommand(MINE)).error, why);
    assert.equal(host.execs.length, 1);
  }
  const shell = at("C:\\Windows\\System32\\cmd.exe\r\n");
  assert.match((await save.runSaveCommand({ ...MINE, bin: "C:\\Windows\\System32\\cmd.exe" })).error, /cmd\.exe/);
  assert.deepEqual(shell.execs, []);
  const whole = at("");
  assert.equal((await save.runSaveCommand({ ...MINE, bin: "D:\\own\\my-notes.exe" })).ok, true);
  assert.deepEqual(
    whole.execs.map(({ bin }) => bin),
    ["D:\\own\\my-notes.exe"],
  );
});
