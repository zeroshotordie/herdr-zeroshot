// An unsent draft is private text the person never chose to send anywhere (finding RT-07, decision
// D6). It is cleared when the dialog closes blank, dropped after 24 hours, kept in files only their
// owner can read, and every place the mod writes is listed for the uninstall steps.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createDialogSandbox, openDialog, SANDBOX_HOME } from "./dialog-harness.mjs";
import { importMod, modDir } from "./helpers.mjs";
import { memoryHost } from "./mod-sandbox.mjs";

const configCore = await importMod("config-core.js");
const { MOD_SLUG, sharedKey } = await importMod("brand.js");
const sandbox = createDialogSandbox("draft-lifetime");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");
const config = await sandbox.importCopy("config.js");
const history = await sandbox.importCopy("history.js");

const DRAFT_KEY = sharedKey("draft.v1");
const DAY = 24 * 60 * 60 * 1000;
const TEXT = "half an idea about the invoice export that I have not finished typing";

/** Runs the body with the clock moved, then puts it back. */
async function at(when, body) {
  const realNow = Date.now;
  Date.now = () => when;
  try {
    return await body();
  } finally {
    Date.now = realNow;
  }
}

test("a blank draft is nothing to keep, and a kept draft carries the time it was saved", () => {
  assert.equal(configCore.draftRecord({ text: "", attachments: [] }, 5), null);
  assert.equal(configCore.draftRecord({ text: "  \n\t ", attachments: [] }, 5), null);
  assert.equal(configCore.draftRecord(null, 5), null);
  assert.deepEqual(configCore.draftRecord({ text: TEXT, attachments: [] }, 5), { text: TEXT, attachments: [], at: 5 });
  assert.equal(configCore.draftRecord({ text: "", attachments: [{ path: "/srv/sandbox/a.png" }] }, 5).at, 5);
});

test("a stored draft is read back for 24 hours and not a millisecond longer", () => {
  const stored = { text: TEXT, attachments: [], at: 1_000 };
  assert.deepEqual(configCore.readDraftRecord(stored, 1_000), { text: TEXT, attachments: [] });
  assert.deepEqual(configCore.readDraftRecord(stored, 1_000 + DAY - 1), { text: TEXT, attachments: [] });
  assert.equal(configCore.readDraftRecord(stored, 1_000 + DAY), null);
  assert.equal(configCore.readDraftRecord(stored, 999), null, "saved in the future: the clock moved back, age unknown");
  assert.equal(configCore.readDraftRecord({ text: TEXT, attachments: [] }, 1_000), null, "no time on it: age unknown");
  assert.equal(configCore.readDraftRecord({ text: TEXT, at: "yesterday" }, 1_000), null);
  assert.equal(configCore.readDraftRecord({ text: "   ", attachments: [], at: 1_000 }, 1_000), null);
  assert.equal(configCore.readDraftRecord("text", 1_000), null);
});

test("the draft file is emptied once the draft is a day old", async () => {
  const host = sandbox.setHost(memoryHost());
  await at(1_000, () => config.saveDraft({ text: TEXT, attachments: [] }));
  assert.deepEqual(JSON.parse(host.files.get(config.draftPath())), { text: TEXT, attachments: [], at: 1_000 });
  assert.deepEqual(await at(1_000 + DAY - 1, () => config.loadDraft()), { text: TEXT, attachments: [] });
  assert.equal(await at(1_000 + DAY, () => config.loadDraft()), null);
  assert.equal(host.files.get(config.draftPath()), "", "the text must not stay on disk");
});

test("a draft typed and left is kept in both places; closing the dialog blank clears both", async () => {
  let dialog = await openDialog(sandbox, Dialog);
  await dialog.type(TEXT);
  await dialog.close();
  const files = Object.fromEntries(dialog.host.files);
  const shared = Object.fromEntries(dialog.host.sharedState);
  assert.equal(shared[DRAFT_KEY].text, TEXT);
  assert.equal(typeof shared[DRAFT_KEY].at, "number");
  assert.equal(JSON.parse(files[config.draftPath()]).text, TEXT);

  dialog = await openDialog(sandbox, Dialog, { files, shared });
  assert.equal(dialog.view.text, TEXT, "the draft comes back on the next open");
  await dialog.type("");
  await dialog.close();
  assert.equal(dialog.host.sharedState.has(DRAFT_KEY), false);
  assert.equal(dialog.host.files.get(config.draftPath()), "");

  dialog = await openDialog(sandbox, Dialog, { files, shared });
  await dialog.type("   \n  ");
  await dialog.close();
  assert.equal(dialog.host.sharedState.has(DRAFT_KEY), false, "only spaces left: nothing to keep");
  assert.equal(dialog.host.files.get(config.draftPath()), "");
});

test("a day-old draft is not shown again and is removed from both places when the dialog opens", async () => {
  const old = { text: TEXT, attachments: [], at: Date.now() - DAY - 1 };
  const draftFile = `${SANDBOX_HOME}/.config/herdr-app/${path.posix.join("data", path.basename(modDir()), "draft.json")}`;
  const dialog = await openDialog(sandbox, Dialog, {
    files: { [draftFile]: `${JSON.stringify(old)}\n` },
    shared: { [DRAFT_KEY]: old },
  });
  assert.equal(draftFile, config.draftPath());
  assert.equal(dialog.view.text, "");
  assert.equal(dialog.host.sharedState.has(DRAFT_KEY), false);
  assert.equal(dialog.host.files.get(draftFile), "");

  const undated = { text: TEXT, attachments: [] };
  const second = await openDialog(sandbox, Dialog, {
    files: { [draftFile]: `${JSON.stringify(undated)}\n` },
    shared: { [DRAFT_KEY]: undated },
  });
  assert.equal(second.view.text, "", "a draft with no time on it has no known age");
  assert.equal(second.host.sharedState.has(DRAFT_KEY), false);
  assert.equal(second.host.files.get(draftFile), "");
});

test("a draft of pictures alone is kept like any other and comes back", async () => {
  const picture = { path: "/srv/sandbox/shot.png", name: "shot.png", isImage: true };
  const first = await openDialog(sandbox, Dialog);
  first.view.addAttachments([picture.path], first.cx);
  await first.close();
  const files = Object.fromEntries(first.host.files);
  const shared = Object.fromEntries(first.host.sharedState);
  assert.deepEqual(shared[DRAFT_KEY].attachments, [picture]);
  const again = await openDialog(sandbox, Dialog, { files, shared });
  assert.deepEqual([again.view.text, again.view.attachments], ["", [picture]]);
  assert.ok(again.view.routePlan, "and is ready to launch");
  again.view.attachments = [];
  await again.close();
  assert.equal(again.host.sharedState.has(DRAFT_KEY), false);
});

// ---- owner-only files ----

/** A host backed by a real temp folder, so the modes the mod sets can be read back from disk. */
function diskHost(root, platform = process.platform === "darwin" ? "macos" : "linux") {
  const run = (bin, args) =>
    new Promise((resolve) => {
      if (bin !== "mkdir" && bin !== "chmod") return resolve({ code: 127, stdout: "", stderr: "" });
      execFile(bin, args, (err, stdout, stderr) => resolve({ code: err ? 1 : 0, stdout, stderr }));
    });
  const host = {
    execs: [],
    home: () => root,
    appHome: () => path.join(root, "herdr-app"),
    window: () => ({ platform }),
    readTextFile: async (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null),
    writeTextFile: async (file, text, expected) => {
      const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
      if (current !== expected) throw new Error("the file changed since it was read");
      fs.writeFileSync(file, text, { mode: 0o644 });
    },
    exec: (bin, args) => {
      host.execs.push({ bin, args });
      return run(bin, args);
    },
  };
  return host;
}

const mode = (file) => (fs.statSync(file).mode & 0o777).toString(8);

test("settings, draft and history are readable by their owner only", {
  skip: process.platform === "win32",
}, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-modes-"));
  try {
    fs.mkdirSync(path.join(root, "herdr-app"), { mode: 0o755 });
    sandbox.setHost(diskHost(root));
    assert.equal((await config.saveConfig({ yolo: false })).ok, true);
    await config.saveDraft({ text: TEXT, attachments: [] });
    assert.equal(
      (
        await history.appendRoutingHistory({
          tier: "local",
          mode: "single",
          harness: "claude",
          model: "sonnet",
          effort: "medium",
        })
      ).ok,
      true,
    );
    assert.equal(mode(config.dataDir()), "700");
    assert.equal(mode(config.configPath()), "600");
    assert.equal(mode(config.draftPath()), "600");
    assert.equal(mode(config.historyPath()), "600");

    // Files left wide open by an older version are closed the next time the dialog opens.
    for (const file of [config.configPath(), config.draftPath(), config.historyPath()]) fs.chmodSync(file, 0o644);
    fs.chmodSync(config.dataDir(), 0o755);
    await config.restrictToOwner();
    assert.deepEqual([config.dataDir(), config.configPath(), config.draftPath(), config.historyPath()].map(mode), [
      "700",
      "600",
      "600",
      "600",
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("each first write closes what it made there and then, not when the dialog next opens", {
  skip: process.platform === "win32",
}, async () => {
  /** Runs `write` on a machine that has Herdr's folder and nothing of the mod's yet. */
  const onFreshMachine = async (write) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-first-write-"));
    try {
      fs.mkdirSync(path.join(root, "herdr-app"));
      fs.chmodSync(path.join(root, "herdr-app"), 0o755);
      const host = sandbox.setHost(diskHost(root));
      await write();
      const closing = [
        `chmod 700 ${config.dataDir()}`,
        `chmod 600 ${config.configPath()} ${config.draftPath()} ${config.historyPath()} ${config.learnedPath()} ${config.notesPath()}`,
      ];
      const made = `mkdir -p ${config.dataDir()}`;
      const modes = [config.configPath(), config.dataDir(), config.draftPath()].map((file) =>
        fs.existsSync(file) ? mode(file) : null,
      );
      return { calls: host.execs.map((call) => [call.bin, ...call.args].join(" ")), closing, made, modes };
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  };

  const settings = await onFreshMachine(() => config.saveConfig({ yolo: false }));
  assert.deepEqual(settings.calls, settings.closing);
  assert.deepEqual(settings.modes, ["600", null, null]);

  // The draft's folder is not there yet: it is made and closed, then the draft is written and closed.
  const draft = await onFreshMachine(() => config.saveDraft({ text: TEXT, attachments: [] }));
  assert.deepEqual(draft.calls, [draft.made, ...draft.closing, ...draft.closing]);
  assert.deepEqual(draft.modes, [null, "700", "600"]);

  const folder = await onFreshMachine(() => config.ensureDir(config.dataDir()));
  assert.deepEqual(folder.calls, [folder.made, ...folder.closing]);
  assert.deepEqual(folder.modes, [null, "700", null]);
});

test("the dialog closes the files when it opens, and Windows is left alone", async () => {
  const dialog = await openDialog(sandbox, Dialog);
  const chmods = dialog.host.execs.filter((call) => call.bin === "chmod").map((call) => call.args.join(" "));
  assert.deepEqual(chmods, [
    `700 ${config.dataDir()}`,
    `600 ${config.configPath()} ${config.draftPath()} ${config.historyPath()} ${config.learnedPath()} ${config.notesPath()}`,
  ]);

  const windows = sandbox.setHost(memoryHost({ platform: "windows" }));
  await config.restrictToOwner();
  await config.saveDraft({ text: TEXT, attachments: [] });
  assert.deepEqual(
    windows.execs.filter((call) => call.bin === "chmod"),
    [],
  );
});

// ---- every place the mod writes ----

const sources = fs.readdirSync(modDir()).filter((name) => name.endsWith(".js"));
const read = (name) => fs.readFileSync(path.join(modDir(), name), "utf8");

test("the list of written places names every shared entry and every file the source writes", () => {
  sandbox.setHost(memoryHost());
  const places = config.writtenPlaces();
  const listed = places.map((entry) => `${entry.place} ${entry.holds}`).join("\n");

  const sharedNames = new Set(
    sources.flatMap((name) => [...read(name).matchAll(/sharedKey\("([^"]+)"\)/g)].map((m) => m[1])),
  );
  assert.ok(sharedNames.size >= 8, "the scan found the shared entries");
  assert.deepEqual([...sharedNames].sort(), [...configCore.SHARED_ENTRY_NAMES].sort());
  for (const name of sharedNames) assert.ok(listed.includes(sharedKey(name)), `${name} is missing from the list`);

  // Files are written through the host in two modules only, at paths the list names.
  const writers = sources.filter((name) => /\bwriteTextFile\(/.test(read(name)));
  assert.deepEqual(writers.sort(), ["config.js", "history.js"]);
  for (const file of [
    config.configPath(),
    config.draftPath(),
    config.historyPath(),
    config.notesPath(),
    `${config.notesFilesDir()}/`,
    `${config.pastedDir()}/`,
  ]) {
    assert.ok(
      places.some((entry) => entry.place === file),
      `${file} is missing from the list`,
    );
  }
  const outsideHerdr = places.filter((entry) => !entry.place.startsWith(`${SANDBOX_HOME}/.config/herdr-app/`));
  assert.deepEqual(
    outsideHerdr.map((entry) => entry.place),
    [`${SANDBOX_HOME}/.${MOD_SLUG}-rewrite/`],
    "one place outside Herdr's own folder",
  );
});

// Decision D32: the launch step starts the rewrite CLI in a new folder inside one private folder
// under the account's home. The mod makes that folder, so the uninstall steps must name it.
test("the private folder of the rewrite step is on the list, where each platform has it", async () => {
  sandbox.setHost(memoryHost());
  const unix = config.writtenPlaces().find((entry) => entry.place.includes("-rewrite"));
  assert.equal(unix.place, `${SANDBOX_HOME}/.${MOD_SLUG}-rewrite/`);
  assert.match(unix.holds, /Each rewrite gets a new empty folder inside it/);
  assert.match(unix.holds, /copies of them are in that folder while it runs and are removed with it/);

  sandbox.setHost(memoryHost({ platform: "windows" }));
  const windows = config.writtenPlaces().find((entry) => entry.place.includes("-rewrite"));
  assert.equal(windows.place, `%LOCALAPPDATA%\\.${MOD_SLUG}-rewrite\\`);
});

// The launch step makes the folder, so it alone names it. A second spelling of the name here
// could drift, and the uninstall steps would then point at a folder that does not exist.
test("the uninstall list takes the rewrite folder's name from the launch step", async () => {
  const catalog = await importMod("catalog.js");
  assert.equal(catalog.REWRITE_BASE_NAME, `.${MOD_SLUG}-rewrite`);
  assert.doesNotMatch(read("config.js"), /-rewrite/, "config.js spells the folder's name itself");

  const renamed = createDialogSandbox("draft-lifetime-renamed", {
    "catalog.js": (source) =>
      source.replace(/export const REWRITE_BASE_NAME = [^;]+;/, 'export const REWRITE_BASE_NAME = ".moved-elsewhere";'),
  });
  try {
    renamed.setHost(memoryHost());
    const copy = await renamed.importCopy("config.js");
    const outside = copy
      .writtenPlaces()
      .filter((entry) => !entry.place.startsWith(`${SANDBOX_HOME}/.config/herdr-app/`));
    assert.deepEqual(
      outside.map((entry) => entry.place),
      [`${SANDBOX_HOME}/.moved-elsewhere/`],
    );
  } finally {
    renamed.cleanup();
  }
});
