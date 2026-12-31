// Pasted screenshots are removed once they are 7 days old. The list of places the mod writes says
// "Removed after 7 days", and the clean-up used to ask `find` for `-mtime +7`, which leaves a file
// alone until it is 8 days old: find counts whole days and "+7" means more than 7 of them. The
// number is held here in three ways: what the mod asks for, what a real `find` then removes, and
// the words the person is shown.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createDialogSandbox, openDialog } from "./dialog-harness.mjs";
import { memoryHost } from "./mod-sandbox.mjs";

const sandbox = createDialogSandbox("pasted-screenshots");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");
const clipboard = await sandbox.importCopy("clipboard.js");
const config = await sandbox.importCopy("config.js");
const configCore = await sandbox.importCopy("config-core.js");
const catalog = await sandbox.importCopy("catalog.js");

const DAYS = 7;
const HOUR_MS = 60 * 60 * 1000;
const findCall = (older) => ({
  bin: "find",
  args: [config.pastedDir(), "-maxdepth", "1", "-type", "f", "-name", "clip-*.png", "-mtime", older, "-delete"],
});
const calls = (host) => host.execs.map(({ bin, args }) => ({ bin, args }));

test("the clean-up asks for screenshots 7 days old, and for nothing outside their folder", async () => {
  const host = sandbox.setHost(memoryHost());
  await clipboard.pruneStalePastedImages();
  assert.deepEqual(calls(host), [findCall("+6")], "more than 6 whole days is 7 days or more");

  // A number that is not a count of days falls back to the 7; a day is the shortest.
  for (const [asked, older] of [
    [DAYS, "+6"],
    [1, "+0"],
    [2.9, "+1"],
    [0, "+6"],
    [-3, "+0"],
    ["soon", "+6"],
  ]) {
    const again = sandbox.setHost(memoryHost());
    await clipboard.pruneStalePastedImages(asked);
    assert.deepEqual(calls(again), [findCall(older)], `asked for ${asked}`);
  }
});

test("on Windows the same 7 days are asked of PowerShell", async () => {
  const host = sandbox.setHost(memoryHost({ platform: "windows" }));
  await clipboard.pruneStalePastedImages();
  assert.equal(host.execs.length, 1);
  const [{ args }] = host.execs;
  const script = powershellScript(host.execs[0]);
  assert.ok(script.startsWith(`$d = ('${config.pastedDir()}'); if (Test-Path -LiteralPath $d)`), script);
  assert.ok(args[2].includes("-Filter 'clip-*.png' -File"));
  assert.ok(args[2].includes(`$_.LastWriteTime -lt (Get-Date).AddDays(-${DAYS})`));
});

/** The one script of a PowerShell call: what comes after it would be read as more of the command. */
function powershellScript({ bin, args }) {
  assert.deepEqual([bin, args.length, args.slice(0, 2)], ["powershell", 3, ["-NoProfile", "-Command"]]);
  assert.ok(!args[2].includes("$args"), "$args is empty after -Command");
  return args[2];
}

test("a path stands in a PowerShell command as one text, whatever is in it", () => {
  for (const [text, literal] of [
    ["C:\\Homes\\me\\clip-1.png", "('C:\\Homes\\me\\clip-1.png')"],
    ["C:\\Homes\\O'Brien", "('C:\\Homes\\O''Brien')"],
    ["a\u2018b\u2019c\u201ad\u201be", "('a\u2018\u2018b\u2019\u2019c\u201a\u201ad\u201b\u201be')"],
    ["$(calc); `$x %PATH%", "('$(calc); `$x %PATH%')"],
    ['say "hi"', "('say '+[char]34+'hi'+[char]34+'')"],
    ["one\r\ntwo\0", "('one'+[char]13+''+[char]10+'two')"],
    ["", "('')"],
    [null, "('')"],
  ]) {
    assert.equal(catalog.psLiteral(text), literal);
  }
});

test("on Windows a screenshot is pasted to, and looked for at, the path in the command itself", async () => {
  const appHome = "C:\\Homes\\O'Brien\\herdr-app";
  const onWindows = (exec, files = {}) =>
    sandbox.setHost({ ...memoryHost({ platform: "windows", exec, files }), appHome: () => appHome });
  const quotedDir = `C:\\Homes\\O''Brien\\herdr-app${config.pastedDir().split("herdr-app")[1]}`;

  const pasting = onWindows(() => ({ code: 0, stdout: "", stderr: "" }));
  const pasted = await clipboard.grabClipboardImage();
  assert.equal(pasted.ok, true);
  const save = pasting.execs.find(({ args }) => String(args[2]).includes("GetImage()"));
  assert.ok(powershellScript(save).includes(`$img.Save(('${pasted.path.replaceAll("'", "''")}'), `));

  // Of two screenshots the second is gone. A file of the person's own is not asked about.
  const attachments = ["clip-1.png", "clip-2.png"].map((name) => ({ path: `${config.pastedDir()}/${name}` }));
  attachments.push({ path: "D:\\own\\plan.pdf" });
  const drafts = { text: "an idea", attachments, savedAt: Date.now() };
  const files = { [config.draftPath()]: JSON.stringify(configCore.draftRecord(drafts, Date.now())) };
  const restoring = onWindows(() => ({ code: 0, stdout: "0\r\n", stderr: "" }), files);
  const draft = await config.loadDraft();
  assert.deepEqual(
    draft.attachments.map((file) => file.path),
    [attachments[0].path, attachments[2].path],
  );
  const look = powershellScript(restoring.execs[0]);
  assert.ok(look.includes(`@(('${quotedDir}/clip-1.png'), ('${quotedDir}/clip-2.png')) | ForEach-Object`), look);
});

test("a real find removes a screenshot that is 7 days old and keeps a younger one", {
  skip: process.platform === "win32",
}, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-pasted-"));
  try {
    const host = sandbox.setHost({
      ...memoryHost(),
      appHome: () => path.join(root, "herdr-app"),
      exec: (bin, args) =>
        new Promise((resolve) => {
          execFile(bin, args, (err, stdout, stderr) => resolve({ code: err ? 1 : 0, stdout, stderr }));
        }),
    });
    assert.equal(host.window().platform, "macos");
    const dir = config.pastedDir();
    fs.mkdirSync(path.join(dir, "kept"), { recursive: true });
    const aged = (name, hours) => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, "made up");
      const then = new Date(Date.now() - hours * HOUR_MS);
      fs.utimesSync(file, then, then);
    };
    aged("clip-new.png", 0);
    aged("clip-6-days-23-hours.png", DAYS * 24 - 1);
    aged("clip-7-days-1-hour.png", DAYS * 24 + 1);
    aged("clip-7-days-23-hours.png", (DAYS + 1) * 24 - 1);
    aged("clip-8-days-1-hour.png", (DAYS + 1) * 24 + 1);
    aged("notes-30-days.png", 30 * 24);
    aged("clip-30-days.txt", 30 * 24);
    aged(path.join("kept", "clip-30-days.png"), 30 * 24);

    await clipboard.pruneStalePastedImages();
    assert.deepEqual(fs.readdirSync(dir).sort(), [
      "clip-30-days.txt",
      "clip-6-days-23-hours.png",
      "clip-new.png",
      "kept",
      "notes-30-days.png",
    ]);
    assert.deepEqual(fs.readdirSync(path.join(dir, "kept")), ["clip-30-days.png"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the dialog cleans up when it opens, with the number of days the person is told", async () => {
  const dialog = await openDialog(sandbox, Dialog);
  assert.deepEqual(
    calls(dialog.host).filter((call) => call.bin === "find"),
    [findCall("+6")],
  );
  const told = config.writtenPlaces().find((entry) => entry.place === `${config.pastedDir()}/`);
  assert.equal(told.holds, `Screenshots pasted into the box. Removed after ${DAYS} days.`);
});
