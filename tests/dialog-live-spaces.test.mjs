// The folders of the spaces that are open count as places while the dialog is open: by their real
// path, never one that takes a tick or that the person ruled out, and in memory only.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog } from "./dialog-harness.mjs";
import {
  filesWith,
  HARBOR,
  HOME,
  KESTREL,
  LEARNED_FILE,
  learningOn,
  MARIGOLD,
  START,
  shellHost,
  storeWith,
} from "./fixtures/learning.mjs";
import { importMod } from "./helpers.mjs";

const core = await importMod("learn-core.js");
const sandbox = createDialogSandbox("dialog-live-spaces");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");
const { REAL_PATHS_TIMEOUT_MS } = await sandbox.importCopy("learn-shell.js");

const DRAFT = "in the kestrel repo, fix the typo on the start page";
const ACTIVE = { id: "space-1", name: "sandbox", active: true, machine: null, folder: START };
const spaceAt = (folder, more = {}) => ({ id: "space-2", name: "birds", machine: null, folder, ...more });

async function open({ spaces = [ACTIVE, spaceAt(KESTREL)], store = null, shell = shellHost(), settings, host } = {}) {
  const dialog = await openDialog(sandbox, Dialog, {
    files: filesWith({ settings: settings ?? learningOn({ defaultLaunchMode: "raw" }), store }),
    agents: ["claude"],
    host: { exec: shell.exec, spaces: () => spaces, window: () => ({ platform: "macos" }), ...host },
  });
  return { ...dialog, shell };
}
const store = (dialog) => core.readLearned(dialog.host.files.get(LEARNED_FILE) ?? null).store;
const known = (dialog) => dialog.view.activePlacesList.map((place) => place.path);

test("the folder of an open space is a place, though nothing was learned yet", async () => {
  const dialog = await open();
  assert.deepEqual(known(dialog), [START, KESTREL]);
  await dialog.type(DRAFT);
  assert.deepEqual([dialog.view.targetOrigin, dialog.view.target.spaceId], ["auto", "space-2"]);
  assert.match(dialog.textIn("zs-target-trigger"), /kestrel/);
});

test("it goes by the folder's own name, not by what the space is called", async () => {
  const dialog = await open();
  await dialog.type("in the birds repo, fix the typo on the start page");
  assert.equal(dialog.view.targetOrigin, "start");
});

test("a space whose folder is a link counts by the real folder", async () => {
  const link = "/srv/sandbox/link";
  const dialog = await open({ spaces: [ACTIVE, spaceAt(link)], shell: shellHost({ links: { [link]: KESTREL } }) });
  assert.deepEqual(known(dialog), [START, KESTREL]);
  await dialog.type(DRAFT);
  assert.equal(dialog.view.target.folder, KESTREL);
  await dialog.type("in the link repo, fix the typo on the start page");
  assert.equal(dialog.view.targetOrigin, "start", "the link's name is nobody's");
});

test("a link into Downloads or a temporary folder is refused by where it leads", async () => {
  for (const real of [`${HOME}/Downloads/kestrel`, "/tmp/kestrel", "/var/tmp/kestrel", `${HOME}/tmp/kestrel`]) {
    const shell = shellHost({ links: { [KESTREL]: real } });
    const dialog = await open({ shell });
    assert.deepEqual(known(dialog), [START], real);
    await dialog.type(DRAFT);
    assert.equal(dialog.view.targetOrigin, "start", real);
  }
});

test("a folder the person said never to use stays out, open or not", async () => {
  const dialog = await open({ store: storeWith([MARIGOLD], (had) => ({ ...had, blocked: [KESTREL] })) });
  assert.deepEqual(known(dialog), [MARIGOLD, START]);
  await dialog.type(DRAFT);
  assert.equal(dialog.view.targetOrigin, "start");
});

test("a space on another machine, one without a folder and a folder that is gone add nothing", async () => {
  const spaces = [
    ACTIVE,
    spaceAt(KESTREL, { machine: "made-up-box" }),
    { id: "space-3", name: "empty", machine: null, folder: null },
    spaceAt(HARBOR, { id: "space-4" }),
  ];
  const dialog = await open({ spaces, shell: shellHost({ gone: [HARBOR] }) });
  assert.deepEqual(known(dialog), [START]);
});

test("a place learned already is there once, with its nickname", async () => {
  const had = storeWith([KESTREL], (one) => core.addNickname(one, KESTREL, "the nest").store);
  const dialog = await open({ store: had });
  assert.deepEqual(known(dialog), [KESTREL, START]);
  await dialog.type("the nest: fix the typo on the start page");
  assert.equal(dialog.view.target.spaceId, "space-2");
});

test("folders that do not answer in two seconds do not count, and what was learned still does", async () => {
  assert.equal(REAL_PATHS_TIMEOUT_MS, 2000);
  const shell = shellHost();
  const { exec } = shell;
  // A drive that hangs: every call that names the folder on it.
  shell.exec = function hanging(bin, args, opts) {
    return args.includes(HARBOR) ? new Promise(() => {}) : exec.call(this, bin, args, opts);
  };
  const dialog = await open({ spaces: [ACTIVE, spaceAt(HARBOR)], store: storeWith([KESTREL]), shell });
  assert.deepEqual(known(dialog), [], "nothing is taken on trust meanwhile");
  await dialog.advance(1999);
  assert.deepEqual(known(dialog), []);
  await dialog.advance(1);
  assert.deepEqual(known(dialog), [KESTREL]);
  await dialog.type("in the harbor repo, fix the typo on the start page");
  assert.equal(dialog.view.targetOrigin, "start");
  await dialog.type(DRAFT);
  assert.equal(dialog.view.target.folder, KESTREL);
});

test("without a word about where the home folder is, no open space counts", async () => {
  const dialog = await open({ shell: shellHost({ slow: ["paths"] }), store: storeWith([KESTREL]) });
  await dialog.advance(10000);
  assert.deepEqual(known(dialog), []);
  await dialog.type(DRAFT);
  assert.equal(dialog.view.targetOrigin, "start");
});

test("open spaces are never written down: only a launch into one makes it a place", async () => {
  const dialog = await open();
  await dialog.type(DRAFT);
  await dialog.click("zs-gear-btn");
  assert.equal(dialog.find("zs-learn-places-fold"), null, "and Settings does not list them as learned");
  await dialog.click("zs-drawer-back");
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
  dialog.screenText();
  await dialog.pressEnter();
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
  await dialog.letPillsGo();
  assert.deepEqual(
    store(dialog).places.map((place) => place.path),
    [KESTREL],
    "the one launched into, not the other",
  );
  assert.ok(!dialog.host.files.get(LEARNED_FILE).includes("liveSpace"));
});

test("a change made in Settings writes only that change", async () => {
  const dialog = await open({ host: { pickFolder: async () => HARBOR } });
  await dialog.click("zs-gear-btn");
  await dialog.click("zs-learn-add-folder");
  assert.deepEqual(
    store(dialog).places.map((place) => place.path),
    [HARBOR],
  );
  assert.deepEqual(known(dialog), [HARBOR, START, KESTREL]);
});

test("with Places off no folder is looked up and none counts", async () => {
  const dialog = await open({ settings: learningOn({ learnPlaces: false, defaultLaunchMode: "raw" }) });
  assert.deepEqual(known(dialog), []);
  assert.ok(dialog.shell.calls.every((call) => !call.args.includes(KESTREL)));
});
