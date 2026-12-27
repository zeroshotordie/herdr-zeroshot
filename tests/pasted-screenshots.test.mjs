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
  const [{ bin, args }] = host.execs;
  assert.equal(bin, "powershell");
  assert.ok(args[2].includes("-Filter 'clip-*.png' -File"));
  assert.ok(args[2].includes(`$_.LastWriteTime -lt (Get-Date).AddDays(-${DAYS})`));
  assert.equal(args.at(-1), config.pastedDir());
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
