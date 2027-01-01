// Decision D105: saving a thought without a launch. What a save command may be, how the draft is
// handed to it, and how a note gets into the notes file and out again.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const core = await importMod("save-core.js");
const submitCore = await importMod("submit-core.js");
const {
  appendNoteContent,
  buildSaveExecSpec,
  formatBuiltInNote,
  formatSaveCommand,
  hasDashSeparatorBeforeText,
  isWindowsBatchTarget,
  parseSaveCommand,
  removeBuiltInNote,
  validateSaveArgv,
} = core;

const refuses = (answer, pattern) => {
  assert.equal(answer.ok, false, JSON.stringify(answer));
  assert.match(answer.error, pattern);
};
const parses = (line, argv) => assert.deepEqual(parseSaveCommand(line), { ok: true, argv }, line);

// ---- The command ----

test("no save command is the notes file, and is no mistake", () => {
  for (const raw of [null, undefined, "", []]) assert.deepEqual(validateSaveArgv(raw), { ok: true, argv: [] });
  for (const line of ["", "   ", null, undefined]) assert.deepEqual(parseSaveCommand(line), { ok: true, argv: [] });
});

test("a save command is a list of texts within its limits", () => {
  const argv = ["jot", "--tag", "ideas", "{text}"];
  assert.deepEqual(validateSaveArgv(argv), { ok: true, argv });
  for (const raw of ["jot", 7, true, { 0: "jot", length: 1 }]) refuses(validateSaveArgv(raw), /must be a list/);
  for (const raw of [[7], ["jot", null], ["jot", ""], ["jot", ["x"]], [""]])
    refuses(validateSaveArgv(raw), /must be text/);
  // biome-ignore lint/suspicious/noSparseArray: a hole is what is tested
  refuses(validateSaveArgv(["jot", , "x"]), /must be text/);
  for (const bad of ["a\0b", "a\nb", "a\rb"]) refuses(validateSaveArgv(["jot", bad]), /on one line/);
  refuses(validateSaveArgv([" ", "x"]), /Start the save command with a program/);
  refuses(validateSaveArgv(["{text}"]), /Start the save command with a program/);

  const parts = (n) => Array.from({ length: n }, () => "x");
  assert.equal(validateSaveArgv(parts(core.SAVE_CMD_MAX_ARGS)).ok, true);
  refuses(validateSaveArgv(parts(core.SAVE_CMD_MAX_ARGS + 1)), /32 parts at most/);
  assert.equal(validateSaveArgv(["jot", "x".repeat(core.SAVE_CMD_MAX_ARG_CHARS)]).ok, true);
  refuses(validateSaveArgv(["jot", "x".repeat(core.SAVE_CMD_MAX_ARG_CHARS + 1)]), /1024 characters at most/);
});

test("the checked command is a copy, so a later change to the list does not get past the check", () => {
  const raw = ["jot"];
  const { argv } = validateSaveArgv(raw);
  raw.push("a\0b");
  assert.deepEqual(argv, ["jot"]);
});

test("a typed line is split as a shell would split it", () => {
  parses("jot", ["jot"]);
  parses("  jot   --tag\tideas  ", ["jot", "--tag", "ideas"]);
  parses("jot 'two words' \"and two\" {text}", ["jot", "two words", "and two", "{text}"]);
  parses("jot --title='a b'c", ["jot", "--title=a bc"]);
  parses("jot two\\ words", ["jot", "two words"]);
  parses('jot "a \\"quote\\" and \\\\"', ["jot", 'a "quote" and \\']);
  parses("jot 'a \\ b'", ["jot", "a \\ b"]);
  parses("jot \\'x\\'", ["jot", "'x'"]);
  parses('jot "it\'s"', ["jot", "it's"]);
  // A Windows path can be typed as it is.
  parses("C:\\Tools\\jot.exe --add", ["C:\\Tools\\jot.exe", "--add"]);
  parses('"C:\\My Tools\\jot.exe" --add', ["C:\\My Tools\\jot.exe", "--add"]);
});

test("shell syntax is turned down outside quotes, and is plain text inside them", () => {
  for (const line of ["jot | sort", "jot && x", "jot; x", "jot > file", "jot < file", "jot `x`", "jot &", "jot|sort"]) {
    refuses(parseSaveCommand(line), /without shell pipes or redirects/);
  }
  parses("jot '|' \"a > b\" \\;", ["jot", "|", "a > b", ";"]);
  // No shell runs, so a dollar sign is a dollar sign.
  parses("jot $HOME *.md", ["jot", "$HOME", "*.md"]);
});

test("a line that is not finished is turned down", () => {
  refuses(parseSaveCommand("jot 'open"), /quote in the save command is not closed/);
  refuses(parseSaveCommand('jot "open'), /quote in the save command is not closed/);
  refuses(parseSaveCommand("jot \\"), /ends in a backslash/);
  refuses(parseSaveCommand("jot ''"), /none may be empty/);
  refuses(parseSaveCommand("jot\nx"), /on one line/);
  refuses(parseSaveCommand("jot a\0b"), /on one line/);
  refuses(parseSaveCommand("{text} x"), /Start the save command with a program/);
});

test("a command is shown as a line that reads back the same", () => {
  assert.equal(formatSaveCommand(["jot", "--add", "{text}"]), "jot --add {text}");
  assert.equal(formatSaveCommand(["jot", "two words"]), "jot 'two words'");
  for (const argv of [
    ["jot", "it's", '"', "\\", "a\\", 'it\'s "both" \\ of them'],
    ["C:\\My Tools\\jot.exe", "C:\\x\\", "|", ">", "$HOME", "`x`", "#", "caf\u00e9 \u{1f4dd}"],
    ["jot", " ", "\t", "--a=b c"],
  ]) {
    const line = formatSaveCommand(argv);
    parses(line, argv);
  }
  for (const raw of [[], null, "jot", ["jot", ""]]) assert.equal(formatSaveCommand(raw), "");
});

// ---- Running it ----

test("with no command the draft goes to the notes file", () => {
  assert.deepEqual(buildSaveExecSpec([], "an idea"), { ok: true, mode: "notes" });
  refuses(buildSaveExecSpec("jot", "an idea"), /must be a list/);
});

test("the draft takes the place of {text}, or comes last", () => {
  const args = (argv, text = "an idea") => buildSaveExecSpec(argv, text, { platform: "macos" }).args;
  assert.deepEqual(args(["jot", "--add", "{text}", "--quiet"]), ["--add", "an idea", "--quiet"]);
  assert.deepEqual(args(["jot", "--add"]), ["--add", "an idea"]);
  assert.deepEqual(args(["jot", "{text}", "{text}"]), ["an idea", "an idea"]);
  assert.deepEqual(args(["jot", "--title={text}"]), ["--title={text}", "an idea"], "only an argument of its own");
  // The draft is not read again: what looks like a token or a pattern in it stays as it is.
  assert.deepEqual(args(["jot", "{text}"], "use {text} and $& here"), ["use {text} and $& here"]);
  assert.deepEqual(args(["jot", "{text}"], "  an\0 idea\nof two lines \n"), ["an idea\nof two lines"]);
});

test("the program is found under the home folder, and named without its folder", () => {
  const spec = (argv, machine) => buildSaveExecSpec(argv, "an idea", machine);
  const home = "/made-up-home/";
  const own = spec(["~/bin/jot"], { home, platform: "linux" });
  assert.deepEqual([own.mode, own.bin, own.program], ["command", "/made-up-home/bin/jot", "jot"]);
  assert.equal(spec(["~/bin/jot"], { platform: "linux" }).bin, "~/bin/jot", "no home known");
  assert.equal(spec(["~other/jot"], { home, platform: "linux" }).bin, "~other/jot");
  assert.equal(spec(["jot", "~/x"], { home, platform: "linux" }).args[0], "~/x", "an argument is left alone");
  const windows = spec(["C:\\Tools\\jot.exe"], { home, platform: "windows" });
  assert.deepEqual([windows.bin, windows.program], ["C:\\Tools\\jot.exe", "jot.exe"]);
});

test("a draft with nothing in it is not saved anywhere", () => {
  for (const text of ["", "  \n", "...", "\u200b", null, undefined, "\0"]) {
    refuses(buildSaveExecSpec([], text), /Type something/);
    refuses(buildSaveExecSpec(["jot"], text), /Type something/);
    refuses(formatBuiltInNote(text), /Type something/);
  }
  assert.equal(submitCore.hasLaunchableText, core.hasLaunchableText, "one rule for a launch and for a save");
});

test("a draft too long for a command is refused, measured in bytes, and less fits on Windows", () => {
  const fits = (text, platform) => buildSaveExecSpec(["jot"], text, { platform });
  for (const [platform, limit] of [
    ["macos", core.NOTE_MAX_BYTES],
    ["linux", core.NOTE_MAX_BYTES],
    ["windows", core.WINDOWS_CMD_MAX_BYTES],
  ]) {
    assert.equal(fits("x".repeat(limit), platform).ok, true, platform);
    refuses(fits("x".repeat(limit + 1), platform), /too long for the save command \(kept in the editor\)/);
    refuses(fits("\u00e9".repeat(limit / 2 + 1), platform), /too long/);
  }
});

test("on Windows a batch file is refused, however its name is written", () => {
  for (const bin of ["jot.bat", "jot.CMD", "C:\\Tools\\jot.cmd", "jot.bat.", "jot.cmd ", "jot.cmd. ."]) {
    assert.equal(isWindowsBatchTarget(bin), true, bin);
    refuses(buildSaveExecSpec([bin], "an idea", { platform: "windows" }), /Batch files/);
    assert.equal(buildSaveExecSpec([bin], "an idea", { platform: "linux" }).ok, true);
  }
  for (const bin of ["jot.exe", "jot", "bat", "jot.bat.exe", "jot.cmdx", null])
    assert.equal(isWindowsBatchTarget(bin), false);
});

test("on Windows cmd.exe is refused, which would read the text as commands", () => {
  for (const bin of ["cmd", "CMD.exe", "C:\\Windows\\System32\\cmd.exe", "C:/Windows/cmd", "C:cmd.exe", "cmd.exe. ."]) {
    refuses(buildSaveExecSpec([bin, "/c", "echo", "{text}"], "an idea", { platform: "windows" }), /^cmd\.exe is not/);
    assert.equal(buildSaveExecSpec([bin], "an idea", { platform: "linux" }).ok, true);
  }
  for (const bin of ["jot.exe", "cmdr.exe", "my-cmd", "C:\\cmd\\jot.exe", null]) {
    assert.equal(core.windowsProgramProblem(bin), null, bin);
  }
  assert.match(core.windowsProgramProblem("cmd.cmd"), /^Batch files/);
});

test("a draft that starts with a dash is not read as an option", () => {
  const saved = (argv, text = "-rf is dangerous") => buildSaveExecSpec(argv, text, { platform: "macos" });
  for (const argv of [["jot"], ["jot", "{text}"], ["jot", "--", "--add", "{text}"], ["jot", "{text}", "--"]]) {
    refuses(saved(argv), /Draft starts with '-'/);
    refuses(saved(argv, "  -x idea"), /Draft starts with '-'/);
    assert.equal(saved(argv, "an idea").ok, true);
  }
  assert.deepEqual(saved(["jot", "--", "{text}"]).args, ["--", "-rf is dangerous"]);
  assert.deepEqual(saved(["jot", "--"]).args, ["--", "-rf is dangerous"]);
  assert.equal(hasDashSeparatorBeforeText(["jot", "--", "{text}", "{text}"]), true);
  assert.equal(hasDashSeparatorBeforeText([]), false);
  assert.equal(hasDashSeparatorBeforeText(null), false);
});

// ---- The notes file ----

const NOW = new Date(2026, 2, 4, 5, 6, 7).getTime();

test("a note has this computer's time, the text and its attachments", () => {
  assert.deepEqual(formatBuiltInNote("  an idea\nof two lines\n", { now: NOW }), {
    ok: true,
    block: "## 2026-03-04 05:06:07\n\nan idea\nof two lines\n",
  });
  assert.equal(
    formatBuiltInNote("an idea", { now: NOW, attachments: ["/srv/a.png", { path: "/srv/b\n.png" }, null, {}, " "] })
      .block,
    "## 2026-03-04 05:06:07\n\nan idea\n\nAttachments:\n- /srv/a.png\n- /srv/b .png\n",
  );
});

test("a picture is a note without any text, and a save command is still not run for it", () => {
  const picture = { path: "/srv/a.png", isImage: true };
  for (const text of ["", " \n", "\u0000", null]) {
    assert.deepEqual(
      formatBuiltInNote(text, { now: NOW, attachments: [{ path: "/srv/b.pdf", isImage: false }, picture] }),
      {
        ok: true,
        block: "## 2026-03-04 05:06:07\n\nAttachments:\n- /srv/b.pdf\n- /srv/a.png\n",
      },
    );
    refuses(buildSaveExecSpec(["jot"], text), /Type something/);
  }
  assert.equal(
    formatBuiltInNote("?", { now: NOW, attachments: [picture] }).block,
    "## 2026-03-04 05:06:07\n\n?\n\nAttachments:\n- /srv/a.png\n",
  );
  for (const attachments of [
    [],
    null,
    ["/srv/a.png"],
    [{ path: "/srv/b.pdf", isImage: false }],
    [{ path: " ", isImage: true }],
  ]) {
    refuses(formatBuiltInNote("", { now: NOW, attachments }), /Type something/);
  }
});

test("a note that is too long is refused, never cut", () => {
  assert.equal(formatBuiltInNote("x".repeat(core.NOTE_MAX_BYTES)).ok, true);
  refuses(formatBuiltInNote("x".repeat(core.NOTE_MAX_BYTES + 1)), /over 64 KB \(kept in the editor\)/);
  refuses(formatBuiltInNote("\u00e9".repeat(core.NOTE_MAX_BYTES / 2 + 1)), /over 64 KB/);
});

test("a note goes to the end, one empty line after what is there", () => {
  const block = "## x\n\nan idea\n";
  const after = (existing) => appendNoteContent(existing, block).text;
  assert.equal(after(null), block);
  assert.equal(after(""), block);
  assert.equal(after("first"), `first\n\n${block}`);
  assert.equal(after("first\n"), `first\n\n${block}`);
  assert.equal(after("first\n\n"), `first\n\n${block}`);
});

test("a full notes file takes no more, and is left as it is", () => {
  const room = core.NOTES_MAX_BYTES - 2;
  assert.equal(appendNoteContent("x".repeat(room - 5), "block").ok, true);
  refuses(appendNoteContent("x".repeat(room - 4), "block"), /notes\.md is full \(960 KB limit\)/);
  refuses(appendNoteContent("\u00e9".repeat(core.NOTES_MAX_BYTES / 2), "block"), /is full/);
});

test("Undo takes out the note that was added and nothing else", () => {
  const one = formatBuiltInNote("one", { now: NOW }).block;
  const two = formatBuiltInNote("two", { now: NOW }).block;
  const both = appendNoteContent(one, two).text;
  assert.deepEqual(removeBuiltInNote(both, two), { ok: true, text: one });
  assert.deepEqual(removeBuiltInNote(one, one), { ok: true, text: "" });
  // Something was added behind it in the meantime.
  assert.deepEqual(removeBuiltInNote(both, one), { ok: true, text: two });
  const three = appendNoteContent(both, "## y\n\nthree\n").text;
  assert.deepEqual(removeBuiltInNote(three, two), { ok: true, text: `${one}\n## y\n\nthree\n` });
});

test("of two notes that are the same, Undo takes the last, and only from the end", () => {
  const block = formatBuiltInNote("same", { now: NOW }).block;
  const twice = appendNoteContent(block, block).text;
  assert.deepEqual(removeBuiltInNote(twice, block), { ok: true, text: block });
  assert.deepEqual(removeBuiltInNote(`${twice}\nmore\n`, block), { ok: false });
});

test("Undo does nothing when the note was changed, or is only part of a line", () => {
  const block = "## x\n\nan idea\n";
  for (const file of ["", "## x\n\nan idea, changed\n", "## x\n\nan idea", `# ${block}`, null, undefined, 7]) {
    assert.deepEqual(removeBuiltInNote(file, block), { ok: false }, JSON.stringify(file));
  }
  for (const nothing of ["", null, undefined]) assert.deepEqual(removeBuiltInNote("first\n", nothing), { ok: false });
});

test("parseSaveCommand rejects non-string values rather than coercing them into commands", () => {
  for (const odd of [123, {}, ["notes"], true]) {
    assert.equal(parseSaveCommand(odd).ok, false, String(odd));
  }
});
