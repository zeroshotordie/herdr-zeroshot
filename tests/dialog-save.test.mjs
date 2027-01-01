// Save without launching (D105) in the real dialog: the notes file with its own Undo, the person's
// own save command, what is refused, and that a save leaves no other trace anywhere. Also the
// change to learning settings that another window's settings must survive.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog, SANDBOX_HOME } from "./dialog-harness.mjs";
import {
  CONFIG_FILE,
  KESTREL,
  LEARNED_FILE,
  learnedFile,
  learningOn,
  shellHost,
  storeWith,
} from "./fixtures/learning.mjs";
import { importMod } from "./helpers.mjs";

const { MOD_SLUG, sharedKey } = await importMod("brand.js");
const { NOTES_MAX_BYTES, SAVE_TIMEOUT_MS } = await importMod("save-core.js");
const { cloudRoutingPatch } = await importMod("submit-core.js");
const sandbox = createDialogSandbox("dialog-save");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");
const jev = await sandbox.importCopy("jev.js");

const DATA = `${SANDBOX_HOME}/.config/herdr-app/data/${MOD_SLUG}`;
const NOTES = `${DATA}/notes.md`;
const NOTES_FILES = `${DATA}/notes-files`;
const HISTORY = `${DATA}/history.jsonl`;
const CLIP = `${DATA}/pasted/clip-1.png`;
const DRAFT = "half an idea about sorting the invoice export by month";
const DRAFT_KEY = sharedKey("draft.v1");
const MAC_SAVE = { platform: true, shift: true };
const OTHER_SAVE = { control: true, shift: true };
const MINE = ["my-notes", "add", "--", "{text}"];
const DONE = { code: 0, stdout: "", stderr: "" };

const windows = [];
test.afterEach(async () => {
  for (const dialog of windows.splice(0)) await dialog.close();
  // A draft nobody took back must not turn up in the next test.
  for (let k = 0; k < 6; k++) await (await openDialog(sandbox, Dialog, {})).close();
});

/** The few file commands a save uses, done on the stand-in host's own files. */
function fileCommand(files, bin, args) {
  if (bin === "mkdir" || bin === "chmod") return DONE;
  const paths = args.slice(args.indexOf("--") + 1);
  if (bin === "cp") {
    if (!files.has(paths[0])) return { code: 1, stdout: "", stderr: "no such file" };
    files.set(paths[1], files.get(paths[0]));
    return DONE;
  }
  if (bin === "rm") {
    for (const path of paths) files.delete(path);
    return DONE;
  }
  return null;
}

/**
 * Opens the dialog. `run(bin, args, opts)` answers the person's own save command and `linked` makes
 * every file the mod asks about a link.
 */
async function open({
  settings = {},
  files = {},
  run = () => DONE,
  platform = "macos",
  linked = false,
  shared = {},
  host = {},
} = {}) {
  const shell = shellHost({ linked });
  const execs = [];
  const dialog = await openDialog(sandbox, Dialog, {
    files: { [CONFIG_FILE]: JSON.stringify(settings), ...files },
    shared,
    host: {
      window: () => ({ platform }),
      async exec(bin, args, opts) {
        execs.push({ bin, args, opts });
        if (bin === "sh") return shell.exec.call(this, bin, args, opts);
        if (bin === "claude") return { code: 1, stdout: "", stderr: "" };
        return fileCommand(this.files, bin, args) ?? run(bin, args, opts);
      },
      ...host,
    },
  });
  windows.push(dialog);
  return { ...dialog, execs };
}
const notesIn = (dialog) => dialog.host.files.get(NOTES) ?? null;
const savedSettings = (dialog) => JSON.parse(dialog.host.files.get(CONFIG_FILE));
const mine = (dialog) => dialog.execs.filter(({ bin }) => bin === "my-notes");
const copies = (dialog) => [...dialog.host.files.keys()].filter((file) => file.startsWith(`${NOTES_FILES}/`));
const launches = (dialog) => dialog.host.commands.filter(({ name }) => name === "tab.new" || name === "space.new");
const closedItself = (dialog) => dialog.host.closedOverlays.includes("overlay-1");
/** A call that answers when the test says so. */
function held() {
  let answer = () => {};
  const promise = new Promise((resolve) => {
    answer = resolve;
  });
  return { promise, answer };
}

// ---- the notes file ----

test("a save goes into the notes file, clears the draft, says so and closes", async () => {
  const dialog = await open({ files: { [NOTES]: "my own line\n" } });
  await dialog.type(DRAFT);
  assert.match(dialog.find("zs-save").tip, /notes\.md.*Cmd\+Shift\+S/);
  await dialog.click("zs-save");
  assert.match(
    notesIn(dialog),
    new RegExp(`^my own line\\n\\n## \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d\\n\\n${DRAFT}\\n$`),
  );
  assert.equal(dialog.view.text, "");
  assert.equal(dialog.host.sharedState.has(DRAFT_KEY), false);
  assert.equal(closedItself(dialog), true);
  const [toast] = dialog.host.toasts;
  assert.deepEqual([toast.title, toast.body, toast.level], ["ZeroShot · Saved", "Saved to notes.md", "success"]);
  assert.deepEqual(launches(dialog), []);
});

test("Cmd+Shift+S saves on a Mac and Ctrl+Shift+S elsewhere, whatever the letter's case", async () => {
  for (const [platform, key, held, other] of [
    ["macos", "s", MAC_SAVE, OTHER_SAVE],
    ["macos", "S", MAC_SAVE, { ...MAC_SAVE, alt: true }],
    ["linux", "s", OTHER_SAVE, MAC_SAVE],
    ["linux", "S", OTHER_SAVE, { control: true }],
  ]) {
    const dialog = await open({ platform });
    await dialog.type(DRAFT);
    await dialog.pressKey(key, other);
    assert.equal(notesIn(dialog), null, `${platform}: another key`);
    dialog.view.openDrawer("settings", dialog.cx);
    await dialog.pressKey(key, held);
    assert.equal(notesIn(dialog), null, `${platform}: not while Settings is open`);
    dialog.view.closeDrawer(dialog.cx);
    await dialog.pressKey(key, held);
    assert.ok(notesIn(dialog)?.includes(DRAFT), platform);
  }
});

test("a blank box has nothing to save: the button is dimmed and the key says so", async () => {
  const dialog = await open();
  for (const text of ["", " \n ", "..."]) {
    await dialog.type(text);
    assert.equal(dialog.find("zs-save").handlers.click, undefined);
    await dialog.pressKey("s", MAC_SAVE);
    assert.equal(dialog.view.error, "Type something to save first.");
  }
  assert.equal(notesIn(dialog), null);
  assert.equal(dialog.view.saving, false);
});

test("Undo takes the note out again and brings back the text, its files and the picks", async () => {
  const dialog = await open({ files: { [NOTES]: "my own line\n" } });
  await dialog.type(DRAFT);
  dialog.view.addAttachments(["/srv/sandbox/plan.pdf"], dialog.cx);
  dialog.view.selectEffort("high", dialog.cx);
  await dialog.click("zs-save");
  assert.match(notesIn(dialog), /Attachments:\n- \/srv\/sandbox\/plan\.pdf\n$/);
  const [asked] = dialog.host.overlays;
  assert.deepEqual([asked.props.role, asked.props.undoKind, asked.width, asked.height], ["undo", "save", 360, 48]);
  await dialog.close();

  const [pill] = await dialog.openPills();
  assert.match(pill.textIn("zs-undo-pill"), /Saved to notes\.md/);
  await pill.click("zs-undo-btn");
  assert.equal(notesIn(dialog), "my own line\n");
  assert.deepEqual(dialog.host.commands, [{ name: "mod.open", args: { name: MOD_SLUG } }], "no session is closed");
  assert.equal(dialog.host.toasts.length, 1, "nothing to explain");

  const again = await dialog.openBeside({ props: {} });
  assert.equal(again.view.text, DRAFT);
  assert.deepEqual(
    again.view.attachments.map((file) => file.path),
    ["/srv/sandbox/plan.pdf"],
  );
  assert.equal(again.view.effort, "high");
  assert.equal(again.view.targetOrigin, "start", "nothing was launched there, so the target still follows the draft");
  await again.close();
});

test("the pill of a save goes after eight seconds, held by the pointer, and teaches nothing", async () => {
  const dialog = await open({ settings: learningOn() });
  await dialog.advance(100);
  await dialog.type(DRAFT);
  await dialog.click("zs-save");
  const [pill] = await dialog.openPills();
  pill.hover("zs-undo-pill", true);
  await dialog.advance(12000);
  assert.ok(pill.find("zs-undo-btn"));
  pill.hover("zs-undo-pill", false);
  await dialog.advance(9000);
  assert.ok(dialog.host.closedOverlays.includes("pill-1"));
  assert.ok(notesIn(dialog).includes(DRAFT), "the note stays");
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
});

test("Undo after the note was edited leaves the file alone, restores the draft and says so", async () => {
  const dialog = await open({ files: { [CLIP]: "pixels" } });
  await dialog.type(DRAFT);
  dialog.view.addAttachments([CLIP], dialog.cx);
  await dialog.click("zs-save");
  await dialog.close();
  const edited = notesIn(dialog).replace("half an idea", "a whole idea");
  dialog.host.files.set(NOTES, edited);
  const [pill] = await dialog.openPills();
  await pill.click("zs-undo-btn");
  assert.equal(notesIn(dialog), edited);
  assert.equal(copies(dialog).length, 1, "the note still points at its screenshot");
  assert.equal(dialog.host.toasts.at(-1).body, "Draft restored; notes.md was changed since saving");
  const again = await dialog.openBeside({ props: {} });
  assert.equal(again.view.text, DRAFT);
  await again.close();
});

test("a pasted screenshot is copied beside the notes, and Undo removes the copy and not the original", async () => {
  const dialog = await open({ files: { [CLIP]: "pixels" } });
  await dialog.type(DRAFT);
  dialog.view.addAttachments([CLIP, "/srv/sandbox/own.png"], dialog.cx);
  await dialog.click("zs-save");
  const [copy] = copies(dialog);
  assert.ok(notesIn(dialog).endsWith(`Attachments:\n- ${copy}\n- /srv/sandbox/own.png\n`));
  assert.equal(notesIn(dialog).includes(CLIP), false, "not the one that is removed after a week");
  const [pill] = await dialog.openPills();
  await dialog.close();
  await pill.click("zs-undo-btn");
  assert.deepEqual(copies(dialog), []);
  assert.equal(dialog.host.files.get(CLIP), "pixels");
  const again = await dialog.openBeside({ props: {} });
  assert.deepEqual(
    again.view.attachments.map((file) => file.path),
    [CLIP, "/srv/sandbox/own.png"],
  );
  await again.close();
});

test("a save that fails keeps the draft and the window, and leaves no copy behind", async () => {
  const full = "x".repeat(NOTES_MAX_BYTES);
  for (const [how, why] of [
    [{ files: { [CLIP]: "pixels", [NOTES]: full } }, /notes\.md is full/],
    [{ linked: true, files: {} }, /link/],
    [{ files: {} }, /Could not copy/],
  ]) {
    const dialog = await open(how);
    await dialog.type(DRAFT);
    dialog.view.addAttachments([CLIP], dialog.cx);
    await dialog.click("zs-save");
    assert.match(dialog.view.error, why);
    assert.match(dialog.textIn("zs-status"), why, "the person reads why");
    assert.equal(dialog.view.text, DRAFT);
    assert.equal(dialog.view.attachments.length, 1);
    assert.equal(dialog.view.saving, false);
    assert.equal(closedItself(dialog), false);
    assert.deepEqual(copies(dialog), []);
    assert.deepEqual([dialog.host.toasts, dialog.host.overlays], [[], []]);
    await dialog.type(`${DRAFT} and more`);
    assert.equal(dialog.view.error, null);
  }
});

test("a note too long to keep is refused and not cut", async () => {
  const dialog = await open();
  const long = "word ".repeat(14000);
  await dialog.type(long);
  await dialog.click("zs-save");
  assert.match(dialog.view.error, /over 64 KB/);
  assert.equal(dialog.view.text, long);
  assert.equal(notesIn(dialog), null);
});

test("an undone draft on offer is not lost when another text is saved", async () => {
  const dialog = await open();
  await dialog.type(DRAFT);
  dialog.view.undoOffer = { ...dialog.view.currentRestore(), draft: "the older one", attachments: [] };
  await dialog.click("zs-save");
  await dialog.close();
  const again = await dialog.openBeside({ props: {} });
  assert.equal(again.view.text, "the older one");
  await again.close();
});

test("pictures alone are a note too, and Undo brings them back", async () => {
  const dialog = await open({ files: { [CLIP]: "pixels" } });
  dialog.view.addAttachments(["/srv/sandbox/plan.pdf"], dialog.cx);
  assert.equal(dialog.find("zs-save").handlers.click, undefined, "a PDF alone is no draft");
  dialog.view.addAttachments([CLIP], dialog.cx);
  await dialog.pressKey("s", MAC_SAVE);
  const [copy] = copies(dialog);
  assert.match(notesIn(dialog), /^## \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\n\nAttachments:\n/);
  assert.ok(notesIn(dialog).endsWith(`- /srv/sandbox/plan.pdf\n- ${copy}\n`));
  assert.equal(closedItself(dialog), true);
  const [pill] = await dialog.openPills();
  await dialog.close();
  await pill.click("zs-undo-btn");
  assert.equal(notesIn(dialog)?.trim() || null, null);
  assert.deepEqual(copies(dialog), []);
  const again = await dialog.openBeside({ props: {} });
  assert.deepEqual(
    again.view.attachments.map((file) => file.path),
    ["/srv/sandbox/plan.pdf", CLIP],
  );
  await again.close();
});

// ---- the person's own command ----

test("pictures alone are not given to a save command, which takes text only", async () => {
  const dialog = await open({ settings: { saveCommand: MINE } });
  dialog.view.addAttachments(["/srv/a.png"], dialog.cx);
  await dialog.click("zs-save");
  assert.match(dialog.textIn("zs-status"), /takes text only/);
  assert.deepEqual([mine(dialog), notesIn(dialog)], [[], null]);
  assert.equal(dialog.view.attachments.length, 1);
  assert.equal(closedItself(dialog), false);
});

test("a save command gets the text as one argument, in the home folder, with no Undo", async () => {
  const dialog = await open({ settings: { saveCommand: MINE } });
  const text = 'keep "$(this)"; as it is\nsecond line';
  await dialog.type(text);
  assert.match(dialog.find("zs-save").tip, /my-notes/);
  await dialog.click("zs-save");
  const [call] = mine(dialog);
  assert.deepEqual(call.args, ["add", "--", text]);
  assert.deepEqual([call.opts.cwd, call.opts.on], [SANDBOX_HOME, null]);
  assert.equal(mine(dialog).length, 1);
  assert.equal(notesIn(dialog), null);
  assert.equal(dialog.host.toasts[0].body, "Saved via my-notes");
  assert.deepEqual(dialog.host.overlays, [], "nothing can take it back, so no Undo is offered");
  assert.equal(closedItself(dialog), true);
  assert.equal(dialog.view.text, "");
});

test("the toast says what was left out and that a remote target was not used", async () => {
  const remote = { spaceId: null, spaceName: "@studio", machine: "studio", folder: "/srv/app", createNewSpace: true };
  const command = await open({ settings: { saveCommand: MINE } });
  await command.type(DRAFT);
  command.view.addAttachments(["/srv/a.png", "/srv/b.pdf"], command.cx);
  command.view.selectTarget(remote, command.cx);
  await command.click("zs-save");
  assert.equal(command.host.toasts[0].body, "Saved via my-notes (saved locally) · 2 attachments not included");
  assert.equal(mine(command)[0].opts.on, null, "never on the other machine");

  const notes = await open();
  await notes.type(DRAFT);
  notes.view.selectTarget(remote, notes.cx);
  await notes.click("zs-save");
  assert.equal(notes.host.toasts[0].body, "Saved to notes.md (saved locally)");
});

test("a command that fails or never ends keeps the draft", async () => {
  const failed = await open({
    settings: { saveCommand: MINE },
    run: () => ({ code: 3, stdout: "", stderr: "the vault is locked" }),
  });
  await failed.type(DRAFT);
  await failed.click("zs-save");
  assert.match(failed.view.error, /the vault is locked/);
  assert.deepEqual([failed.view.text, closedItself(failed), failed.host.toasts], [DRAFT, false, []]);

  const stuck = await open({ settings: { saveCommand: MINE }, run: () => new Promise(() => {}) });
  await stuck.type(DRAFT);
  await stuck.click("zs-save");
  await stuck.advance(SAVE_TIMEOUT_MS - 1000);
  assert.equal(stuck.view.saving, true);
  await stuck.advance(1500);
  assert.match(stuck.view.error, /timed out/);
  assert.deepEqual([stuck.view.saving, stuck.view.text], [false, DRAFT]);
});

test("a save command that cannot be used saves nowhere, and never into the notes file instead", async () => {
  const dialog = await open({ settings: { saveCommand: ["my-notes", 7] } });
  await dialog.type(DRAFT);
  const why = "Your save command in Settings is invalid. Fix or clear it in Settings > Save without launching.";
  for (const press of [() => dialog.click("zs-save"), () => dialog.pressKey("s", MAC_SAVE)]) {
    dialog.view.error = null;
    await press();
    assert.equal(dialog.view.error, why);
  }
  assert.deepEqual([notesIn(dialog), mine(dialog), dialog.view.text], [null, [], DRAFT]);
  dialog.view.openDrawer("settings", dialog.cx);
  assert.match(dialog.textIn("zs-save-destination"), /cannot be used/);
  await dialog.click("zs-save-command-clear");
  assert.equal(savedSettings(dialog).saveCommandInvalid, false);
  dialog.view.closeDrawer(dialog.cx);
  await dialog.click("zs-save");
  assert.ok(notesIn(dialog).includes(DRAFT), "chosen on purpose, the notes file is used");
});

const UNREAD = "Your settings file could not be read, so it is not known where to save. Nothing was saved.";

test("with a settings file that cannot be read a save goes nowhere, and the dialog says so", async () => {
  // One comma too many, in a file that names a save command.
  const broken = `{ "saveCommand": ${JSON.stringify(MINE)}, }`;
  const dialog = await open({ files: { [CONFIG_FILE]: broken } });
  await dialog.type(DRAFT);
  assert.equal(dialog.find("zs-save").tip, UNREAD);
  for (const press of [() => dialog.click("zs-save"), () => dialog.pressKey("s", MAC_SAVE)]) {
    dialog.view.error = null;
    await press();
    assert.equal(dialog.view.error, UNREAD);
  }
  assert.deepEqual([notesIn(dialog), mine(dialog), dialog.view.text], [null, [], DRAFT]);
  assert.deepEqual([dialog.view.saving, closedItself(dialog), dialog.host.toasts], [false, false, []]);
  dialog.view.openDrawer("settings", dialog.cx);
  assert.match(dialog.textIn("zs-save-destination"), /could not be read, so nothing is saved\. Repair or remove/);
  assert.equal(dialog.host.files.get(CONFIG_FILE), broken);
});

/** Opens the dialog with its settings file on a slow disk: `read.answer(text)` is when it is read. */
async function openUnread(how = {}) {
  const read = held();
  const { readTextFile } = (await open(how)).host;
  const dialog = await open({
    ...how,
    host: {
      readTextFile(file) {
        return file === CONFIG_FILE ? read.promise : readTextFile.call(this, file);
      },
    },
  });
  return { dialog, read };
}

test("a save pressed before the settings were read waits for them, and goes where they say", async () => {
  for (const press of [(dialog) => dialog.click("zs-save"), (dialog) => dialog.pressKey("s", MAC_SAVE)]) {
    const { dialog, read } = await openUnread();
    await dialog.pressKey("s", MAC_SAVE);
    assert.equal(dialog.view.error, "Type something to save first.", "a blank box needs no settings");
    await dialog.type(DRAFT);
    assert.equal(dialog.find("zs-save").tip, "Reading settings...");
    dialog.view.openDrawer("settings", dialog.cx);
    assert.equal(dialog.textIn("zs-save-destination"), "Reading your settings file...");
    dialog.view.closeDrawer(dialog.cx);

    await press(dialog);
    assert.equal(dialog.view.saving, true);
    assert.deepEqual([notesIn(dialog), mine(dialog)], [null, []]);
    read.answer(JSON.stringify({ saveCommand: MINE }));
    await dialog.settle();
    assert.deepEqual(
      mine(dialog).map(({ args }) => args),
      [["add", "--", DRAFT]],
    );
    assert.equal(notesIn(dialog), null);
    assert.equal(closedItself(dialog), true);
  }

  const { dialog: plain, read: none } = await openUnread();
  await plain.type(DRAFT);
  await plain.click("zs-save");
  none.answer(null);
  await plain.settle();
  assert.ok(notesIn(plain).includes(DRAFT), "with no settings file it is the notes file");
});

test("settings that turn out to be unusable, or never come, keep the text of a save that waited", async () => {
  for (const [text, why] of [
    [`{ "saveCommand": ${JSON.stringify(MINE)}, }`, UNREAD],
    [JSON.stringify({ saveCommand: ["my-notes", 7] }), /save command in Settings is invalid/],
    [null, /still being read/],
  ]) {
    const { dialog, read } = await openUnread();
    await dialog.type(DRAFT);
    await dialog.click("zs-save");
    if (text === null) await dialog.advance(5000);
    else read.answer(text);
    await dialog.settle();
    if (typeof why === "string") assert.equal(dialog.view.error, why);
    else assert.match(dialog.view.error, why);
    assert.deepEqual([notesIn(dialog), mine(dialog), dialog.view.text], [null, [], DRAFT]);
    assert.deepEqual([dialog.view.saving, closedItself(dialog)], [false, false]);
  }
});

test("a window closed while its save waited for the settings saves nothing and keeps the draft", async () => {
  const { dialog, read } = await openUnread();
  await dialog.type(DRAFT);
  await dialog.click("zs-save");
  await dialog.close();
  read.answer(JSON.stringify({ saveCommand: MINE }));
  await dialog.settle();
  assert.deepEqual([notesIn(dialog), mine(dialog)], [null, []]);
  assert.match(dialog.host.files.get(`${DATA}/draft.json`), new RegExp(DRAFT));
});

test("a typing mistake in the save command stays in the file when something else is changed", async () => {
  for (const typed of [["my-notes", 7], "my-notes add -- {text}", ["my-notes", ""]]) {
    const dialog = await open({ settings: { saveCommand: typed } });
    dialog.view.openDrawer("settings", dialog.cx);
    await dialog.click("zs-toggle-yolo");
    dialog.view.updateConfigPatch({ focusOnLaunch: false }, dialog.cx);
    await dialog.settle();
    const { saveCommand, saveCommandInvalid, yolo, focusOnLaunch } = savedSettings(dialog);
    assert.deepEqual([saveCommand, saveCommandInvalid, yolo, focusOnLaunch], [typed, true, true, false]);
    assert.deepEqual(dialog.view.config.saveCommand, [], "it is kept in the file and never run");

    dialog.view.saveCommandInput.set_value("my-notes add -- {text}");
    await dialog.click("zs-save-command-apply");
    const fixed = savedSettings(dialog);
    assert.deepEqual([fixed.saveCommand, fixed.saveCommandInvalid], [MINE, false]);
  }
  const cleared = await open({ settings: { saveCommand: ["my-notes", 7] } });
  cleared.view.openDrawer("settings", cleared.cx);
  await cleared.click("zs-save-command-clear");
  assert.deepEqual([savedSettings(cleared).saveCommand, savedSettings(cleared).saveCommandInvalid], [[], false]);
});

test("a draft that starts with a dash needs a command that says where its options end", async () => {
  const open1 = await open({ settings: { saveCommand: ["my-notes", "add"] } });
  await open1.type("--delete everything older");
  await open1.click("zs-save");
  assert.match(open1.view.error, /starts with '-'/);
  assert.deepEqual([mine(open1), open1.view.text], [[], "--delete everything older"]);

  const open2 = await open({ settings: { saveCommand: MINE } });
  await open2.type("--delete everything older");
  await open2.click("zs-save");
  assert.deepEqual(mine(open2)[0].args, ["add", "--", "--delete everything older"]);
});

test("on Windows a batch file is never started, named outright or found on PATH", async () => {
  for (const bin of ["notes.bat", "C:\\tools\\Notes.CMD", "notes.cmd. "]) {
    const dialog = await open({ platform: "windows", settings: { saveCommand: [bin, "{text}"] } });
    await dialog.type(DRAFT);
    await dialog.pressKey("s", OTHER_SAVE);
    assert.match(dialog.view.error, /Batch files/, bin);
    assert.equal(
      dialog.execs.some((call) => call.bin === bin),
      false,
    );
    assert.deepEqual([dialog.view.text, notesIn(dialog)], [DRAFT, null]);
  }
  const ran = [];
  const found = await open({
    platform: "windows",
    settings: { saveCommand: MINE },
    run: (bin) => {
      ran.push(bin);
      return bin === "where.exe" ? { code: 0, stdout: "C:\\tools\\my-notes.cmd\r\n", stderr: "" } : DONE;
    },
  });
  await found.type(DRAFT);
  ran.length = 0;
  await found.pressKey("s", OTHER_SAVE);
  assert.match(found.view.error, /Batch files/);
  assert.deepEqual(ran, ["where.exe"]);

  found.view.openDrawer("settings", found.cx);
  found.view.saveCommandInput.set_value("notes.bat {text}");
  await found.click("zs-save-command-apply");
  assert.match(found.textIn("zs-save-command-problem"), /Batch files/);
  found.view.saveCommandInput.set_value("cmd /c echo {text}");
  await found.click("zs-save-command-apply");
  assert.match(found.textIn("zs-save-command-problem"), /cmd\.exe is not allowed/);
  assert.deepEqual(savedSettings(found).saveCommand, MINE);
});

// ---- one thing at a time ----

test("while a save runs, Enter, Esc, Close and another save do nothing", async () => {
  const wait = held();
  const dialog = await open({ settings: { saveCommand: MINE }, run: () => wait.promise });
  await dialog.type("fix the typo in the footer");
  await dialog.click("zs-save");
  assert.equal(dialog.view.saving, true);
  assert.match(dialog.textIn("zs-status"), /Saving…/);
  for (const id of ["zs-save", "zs-launch"]) assert.equal(dialog.find(id).handlers.click, undefined, id);
  await dialog.pressEnter();
  await dialog.pressKey("enter");
  dialog.view.submit(dialog.cx, { forceRaw: true });
  await dialog.pressKey("escape");
  await dialog.pressKey("s", MAC_SAVE);
  await dialog.click("zs-close");
  const asked = dialog.host.commands.length;
  dialog.view.launchFrontierSignIn("claude");
  await dialog.settle();
  assert.equal(dialog.host.commands.length, asked, "signing in would close the window in the middle of it");
  assert.deepEqual(launches(dialog), []);
  assert.equal(closedItself(dialog), false);
  assert.equal(mine(dialog).length, 1);
  wait.answer(DONE);
  await dialog.settle();
  assert.equal(closedItself(dialog), true);
  assert.equal(dialog.view.text, "");
});

test("while a launch is on its way nothing is saved, and the button is gone", async () => {
  const dialog = await open();
  await dialog.type(DRAFT);
  dialog.view.submitting = true;
  assert.equal(dialog.find("zs-save"), null);
  await dialog.pressKey("s", MAC_SAVE);
  assert.equal(notesIn(dialog), null);
  dialog.view.submitting = false;
});

test("what is typed while a save runs stays in the box", async () => {
  for (const change of [
    (dialog) => dialog.type(`${DRAFT}, and by customer`),
    (dialog) => dialog.view.addAttachments(["/srv/late.pdf"], dialog.cx),
  ]) {
    const wait = held();
    const dialog = await open({ settings: { saveCommand: MINE }, run: () => wait.promise });
    await dialog.type(DRAFT);
    await dialog.click("zs-save");
    await change(dialog);
    const now = [dialog.view.text, dialog.view.attachments.length];
    wait.answer(DONE);
    await dialog.settle();
    assert.deepEqual([dialog.view.text, dialog.view.attachments.length], now);
    assert.equal(closedItself(dialog), false, "the window stays with it");
    assert.equal(dialog.view.saving, false);
    assert.equal(dialog.host.toasts[0].body, "Saved via my-notes");
    assert.equal(mine(dialog)[0].args.at(-1), DRAFT, "what was there at the press was saved");
  }
});

// ---- M3: no other trace ----

test("a save asks no server and no agent, and writes no History and nothing learned", async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return { ok: false, status: 500, json: async () => ({}), text: async () => "" };
  };
  try {
    const learned = learnedFile(storeWith([KESTREL]));
    const files = { [`${SANDBOX_HOME}/.env`]: "TYPESAFE_API_KEY=ts_abc123456\n", [LEARNED_FILE]: learned };
    const settings = learningOn({ ...cloudRoutingPatch(true), learnNoticeShown: true });
    const text = "look at the rewrite idea, the one that kestrel uses for its invoices";

    jev.clearJevKeyCache();
    const control = await open({ settings, files });
    await control.advance(100);
    await control.type(text);
    await control.advance(1000);
    assert.ok(calls.length > 0, "left alone, this draft is asked about");
    await control.type("");
    await control.close();

    for (const saveCommand of [[], MINE]) {
      const dialog = await open({ settings: { ...settings, saveCommand }, files });
      await dialog.advance(1000);
      const before = { execs: dialog.execs.length, settings: dialog.host.files.get(CONFIG_FILE) };
      calls.length = 0;
      await dialog.type(text);
      await dialog.click("zs-save");
      await dialog.advance(20000);
      await dialog.close();
      await dialog.letPillsGo();
      assert.deepEqual(calls, []);
      const ran = new Set(dialog.execs.slice(before.execs).map(({ bin }) => bin));
      for (const bin of saveCommand.length > 0 ? ["my-notes"] : ["sh", "mkdir", "chmod"]) ran.delete(bin);
      assert.deepEqual([...ran], [], "no agent, no usage check, no rewrite");
      assert.equal(dialog.host.files.has(HISTORY), false);
      assert.equal(dialog.host.files.get(LEARNED_FILE), learned);
      assert.equal(dialog.host.files.get(CONFIG_FILE), before.settings);
      assert.deepEqual(launches(dialog), []);
    }

    const wait = held();
    const slow = await open({ settings: { ...settings, saveCommand: MINE }, files, run: () => wait.promise });
    await slow.advance(1000);
    calls.length = 0;
    await slow.type(text);
    await slow.click("zs-save");
    await slow.advance(1000);
    assert.equal(slow.view.saving, true);
    assert.deepEqual(calls, [], "nor while a slow command is still at work");
    wait.answer({ code: 1, stdout: "", stderr: "no" });
    await slow.settle();
    await slow.advance(1000);
    assert.ok(calls.length > 0, "a draft that stays is asked about again");

    // Pressed before the settings were read, which then turn out to have a router switched on.
    const { dialog: early, read } = await openUnread({ files, run: () => new Promise(() => {}) });
    await early.type(text);
    await early.click("zs-save");
    calls.length = 0;
    read.answer(JSON.stringify({ ...settings, saveCommand: MINE }));
    await early.advance(3000);
    assert.equal(mine(early).length, 1);
    assert.equal(early.view.saving, true);
    assert.deepEqual(calls, [], "nor by what was waiting for the settings as well");
    await early.advance(SAVE_TIMEOUT_MS);
    assert.match(early.view.error, /timed out/);
    assert.ok(calls.length > 0, "after the save it is asked about");
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
});

// ---- Settings ----

test("Settings says where a save goes, takes a command and goes back to the notes file", async () => {
  const dialog = await open({ settings: { quotaReservePct: 15 } });
  dialog.view.openDrawer("settings", dialog.cx);
  const input = () => dialog.view.saveCommandInput;
  assert.ok(dialog.find("zs-card-save"));
  assert.equal(dialog.textIn("zs-save-destination"), `Built-in notes file (data/${MOD_SLUG}/notes.md)`);
  assert.deepEqual([input().placeholder, input().value()], ["my-notes add -- {text}", ""]);

  for (const [typed, why] of [
    ["my-notes add | sort", /without shell pipes/],
    ['my-notes "add', /not closed/],
  ]) {
    input().set_value(typed);
    await dialog.click("zs-save-command-apply");
    assert.match(dialog.textIn("zs-save-command-problem"), why);
    assert.equal(savedSettings(dialog).saveCommand, undefined, "nothing was saved");
  }

  input().set_value("my-notes add --tag 'from box' -- {text}");
  input().listeners.submit({}, dialog.cx);
  await dialog.settle();
  assert.equal(dialog.find("zs-save-command-problem"), null);
  assert.deepEqual(savedSettings(dialog).saveCommand, ["my-notes", "add", "--tag", "from box", "--", "{text}"]);
  assert.equal(savedSettings(dialog).quotaReservePct, 15);
  assert.match(dialog.textIn("zs-save-destination"), /my-notes add --tag 'from box' -- \{text\}/);

  dialog.view.openDrawer("settings", dialog.cx);
  assert.equal(input().value(), "my-notes add --tag 'from box' -- {text}", "opened again, it is there to edit");
  await dialog.click("zs-save-command-clear");
  assert.deepEqual([savedSettings(dialog).saveCommand, input().value()], [[], ""]);

  let released = 0;
  input().release = () => {
    released += 1;
  };
  await dialog.close();
  assert.deepEqual([released, dialog.view.saveCommandInput], [1, null]);
});

test("every new element of a save carries the mod's own id", async () => {
  const dialog = await open({ settings: { saveCommand: ["x", 1] } });
  await dialog.type(DRAFT);
  const seen = new Set(dialog.ids());
  dialog.view.openDrawer("settings", dialog.cx);
  dialog.view.saveCommandInput.set_value("a | b");
  await dialog.click("zs-save-command-apply");
  for (const id of dialog.ids()) seen.add(id);
  for (const id of ["zs-save", "zs-card-save", "zs-save-command-input", "zs-save-command-problem"])
    assert.ok(seen.has(id), id);
  assert.deepEqual(
    [...seen].filter((id) => !String(id).startsWith("zs-")),
    [],
  );
});

// ---- two windows ----

test("a change to learning leaves what another window saved meanwhile as it is", async () => {
  const theirs = { quotaAutoSwitch: false, quotaRules: 2, quotaNoticeShown: true, saveCommand: MINE, yolo: true };
  const before = { quotaAutoSwitch: true, quotaRules: 2, quotaNoticeShown: true };
  const elsewhere = (dialog) => dialog.host.files.set(CONFIG_FILE, JSON.stringify({ ...before, ...theirs }));
  const kept = (dialog) => {
    const now = savedSettings(dialog);
    return Object.fromEntries(Object.keys(theirs).map((key) => [key, now[key]]));
  };

  const toggled = await open({ settings: before });
  await toggled.advance(100);
  elsewhere(toggled);
  toggled.view.openDrawer("settings", toggled.cx);
  await toggled.settle();
  await toggled.click("zs-learn-habits");
  await toggled.settle();
  assert.equal(savedSettings(toggled).learnHabits, false);
  assert.deepEqual(kept(toggled), theirs);

  const noticed = await open({ settings: before });
  await noticed.advance(100);
  assert.ok(noticed.find("zs-learn-notice"));
  elsewhere(noticed);
  await noticed.type("fix the typo in the footer");
  await noticed.pressEnter();
  await noticed.close();
  assert.equal(savedSettings(noticed).learnNoticeShown, true);
  assert.deepEqual(kept(noticed), theirs);
});
