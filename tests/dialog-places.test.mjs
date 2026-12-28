// The dialog with Places on: when the draft moves the target, what the person sees before Enter,
// the last check at Enter, and what a launch teaches on each of the three routes.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog } from "./dialog-harness.mjs";
import {
  CONFIG_FILE,
  filesWith,
  HARBOR,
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
const { sharedKey } = await importMod("brand.js");
const sandbox = createDialogSandbox("dialog-places");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");

const DRAFT = "in the kestrel repo, fix the typo on the start page";
const ACTIVE = { id: "space-1", name: "sandbox", active: true, machine: null, folder: START };
const KESTREL_SPACE = { id: "space-2", name: "birds", active: false, machine: null, folder: KESTREL };

/** Opens the dialog on a computer where learning is on and kestrel and marigold are places. */
async function open({
  store = storeWith([KESTREL, MARIGOLD]),
  settings = learningOn({ defaultLaunchMode: "raw" }),
  spaces = [ACTIVE],
  shell = shellHost(),
  shared = {},
  props = {},
  platform = "macos",
  host = {},
  files = {},
} = {}) {
  const dialog = await openDialog(sandbox, Dialog, {
    files: { ...filesWith({ settings, store }), ...files },
    agents: ["claude", "codex"],
    shared,
    props,
    host: { exec: shell.exec, spaces: () => spaces, window: () => ({ platform }), ...host },
  });
  shell.calls.length = 0;
  return { ...dialog, shell };
}
const saved = (dialog) => core.readLearned(dialog.host.files.get(LEARNED_FILE) ?? null).store;
const placePaths = (dialog) => saved(dialog).places.map((place) => place.path);
const launches = (dialog) => dialog.host.commands.filter((call) => /^(tab|space)\.new$/.test(call.name));
/** Types, lets the window be drawn, then presses Enter: the order things happen in for a person. */
async function typeAndEnter(dialog, text) {
  await dialog.type(text);
  dialog.screenText();
  await dialog.pressEnter();
}

/** The same, and then the Undo pill runs out unpressed: only then is a launch learned from. */
async function launchAndKeep(dialog, text) {
  await typeAndEnter(dialog, text);
  await dialog.letPillsGo();
}
/** The settings of a person who switched both kinds of learning off. */
const LEARN_OFF = Object.freeze({ learnPlaces: false, learnHabits: false, learnRules: 2 });

// ---- before Enter ----

test("a draft that starts with a place moves the target, and says so on the header and the button", async () => {
  const dialog = await open();
  assert.match(dialog.textIn("zs-target-trigger"), /^\s*sandbox/);
  assert.equal(dialog.textIn("zs-launch").trim(), "Launch  ↵");
  await dialog.type(DRAFT);
  assert.match(dialog.textIn("zs-target-trigger"), /kestrel.*auto.*new space/);
  assert.equal(dialog.textIn("zs-launch").trim(), "Launch in kestrel ↵");

  await dialog.type("fix the typo on the start page");
  assert.match(dialog.textIn("zs-target-trigger"), /^\s*sandbox/, "the words are gone: back to where it opened");
  assert.equal(dialog.textIn("zs-launch").trim(), "Launch  ↵");
  assert.equal(dialog.find("zs-target-mark-0"), null);

  await dialog.type("fix the typo, but do not touch the kestrel repo");
  assert.match(dialog.textIn("zs-target-trigger"), /^\s*sandbox/);
});

test("with a space open there, the target is that space and no new one", async () => {
  const dialog = await open({ spaces: [ACTIVE, KESTREL_SPACE] });
  await dialog.type(DRAFT);
  assert.equal(dialog.view.target.spaceId, "space-2");
  assert.doesNotMatch(dialog.textIn("zs-target-trigger"), /new space/);
});

test("a space whose own folder is a link to the place is that place's space", async () => {
  const link = "/srv/sandbox/link";
  const spaces = [ACTIVE, { ...KESTREL_SPACE, folder: link }];
  const dialog = await open({ spaces, shell: shellHost({ links: { [link]: KESTREL } }) });
  await dialog.type(DRAFT);
  assert.equal(dialog.view.target.spaceId, "space-2");
  assert.equal(dialog.view.target.folder, KESTREL, "the real path is named, not the link");
});

test("naming the place the dialog opened in moves nothing", async () => {
  const deep = {
    spaces: [{ ...ACTIVE, folder: KESTREL }],
    host: { focused: () => ({ space: "space-1", cwd: `${KESTREL}/src` }) },
  };
  const dialog = await open(deep);
  await dialog.type(DRAFT);
  assert.equal(dialog.view.targetOrigin, "start");
  assert.equal(dialog.view.target.folder, `${KESTREL}/src`);
});

test("a nickname is what is shown, and the folder's own name is not", async () => {
  const store = storeWith([KESTREL], (had) => core.addNickname(had, KESTREL, "the nest").store);
  const dialog = await open({ store });
  await dialog.type("the nest: fix the typo on the start page");
  assert.match(dialog.textIn("zs-target-trigger"), /the nest/);
  assert.equal(dialog.textIn("zs-launch").trim(), "Launch in the nest ↵");
  assert.doesNotMatch(`${dialog.textIn("zs-target-trigger")}${dialog.textIn("zs-launch")}`, /kestrel/);
});

test("a hand pick stays until Reset, and opening the list without choosing is no pick", async () => {
  const dialog = await open({ spaces: [ACTIVE, KESTREL_SPACE] });
  dialog.view.targetMenuOpen = true;
  dialog.view.targetMenuOpen = false;
  await dialog.type(DRAFT);
  assert.equal(dialog.view.targetOrigin, "auto");
  await dialog.click("zs-space-space-1");
  assert.equal(dialog.view.target.spaceId, "space-1");
  await dialog.type(`${DRAFT} and the footer`);
  assert.equal(dialog.view.target.spaceId, "space-1", "Auto leaves it alone");
  assert.equal(dialog.textIn("zs-launch").trim(), "Launch  ↵");
  await dialog.click("zs-reset");
  assert.equal(dialog.view.target.spaceId, "space-2", "Auto reads the draft again");
});

test("on a paired machine Auto moves nothing", async () => {
  const remote = { ...ACTIVE, machine: "made-up-box" };
  const dialog = await open({ spaces: [remote] });
  await dialog.type(DRAFT);
  assert.equal(dialog.view.targetOrigin, "start");
});

test("a draft that was there when the dialog opened is followed as well", async () => {
  const shared = { [sharedKey("draft.v1")]: { text: DRAFT, attachments: [], at: Date.now() } };
  const dialog = await open({ shared });
  assert.equal(dialog.textIn("zs-launch").trim(), "Launch in kestrel ↵");
});

test("Shift+Enter is a change to the draft too", async () => {
  const dialog = await open();
  await dialog.type("in kestrel");
  assert.equal(dialog.view.targetOrigin, "auto");
  await dialog.type("in");
  dialog.view.editor.replace = () => {
    dialog.view.editor.text = "in kestrel,\nfix it";
  };
  dialog.view.editor.listeners.submit({ shift: true }, dialog.cx);
  await dialog.settle();
  assert.equal(dialog.view.targetOrigin, "auto");
});

for (const [name, settings] of [
  ["Places is off", learningOn({ learnPlaces: false })],
  ["both switches are off", learningOn({ learnPlaces: false, learnHabits: false })],
  ["the yes is another account's", learningOn({ learnStamp: { home: "/home/kestrel", wording: 1 } })],
]) {
  test(`nothing moves when ${name}, whatever the file holds`, async () => {
    const dialog = await open({ settings: { ...settings, defaultLaunchMode: "raw" } });
    await dialog.type(DRAFT);
    assert.equal(dialog.view.targetOrigin, "start");
    assert.equal(dialog.textIn("zs-launch").trim(), "Launch  ↵");
  });
}

test("on Windows nothing moves, nothing is learned and no shell call is made", async () => {
  const dialog = await open({ platform: "windows" });
  await typeAndEnter(dialog, DRAFT);
  assert.equal(launches(dialog)[0].args.space, "space-1");
  assert.deepEqual(dialog.shell.calls, []);
});

test("with both switches off the dialog makes no learning call at all", async () => {
  const dialog = await open({ settings: { ...LEARN_OFF, defaultLaunchMode: "raw" }, store: null });
  await launchAndKeep(dialog, DRAFT);
  assert.equal(launches(dialog).length, 1);
  assert.deepEqual(dialog.shell.calls, []);
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
});

// ---- at Enter ----

test("Enter launches into the place that was drawn, named by its stored real path", async () => {
  const dialog = await open();
  await typeAndEnter(dialog, DRAFT);
  const [launch] = launches(dialog);
  assert.equal(launch.name, "space.new");
  assert.equal(launch.args.folder, KESTREL);
  assert.equal(launch.args.name, "kestrel");
  const check = dialog.shell.calls.find((call) => call.use === "check");
  assert.deepEqual([check.args, check.opts.timeout], [[KESTREL], 2000]);
  assert.match(dialog.host.toasts[0].body, / in kestrel/);
});

test("in a space that is open, the tab names the real path too", async () => {
  const link = "/srv/sandbox/link";
  const spaces = [ACTIVE, { ...KESTREL_SPACE, folder: link }];
  const dialog = await open({ spaces, shell: shellHost({ links: { [link]: KESTREL } }) });
  await typeAndEnter(dialog, DRAFT);
  const [launch] = launches(dialog);
  assert.deepEqual([launch.name, launch.args.space, launch.args.folder], ["tab.new", "space-2", KESTREL]);
});

test("a nickname names the new space and nothing the agent gets", async () => {
  const store = storeWith([KESTREL], (had) => core.addNickname(had, KESTREL, "the nest").store);
  const dialog = await open({ store });
  await typeAndEnter(dialog, "the nest: fix the typo on the start page");
  const [{ args }] = launches(dialog);
  assert.equal(args.name, "the nest");
  const typedOnly = JSON.stringify(args.argv).replaceAll("the nest: fix the typo", "");
  assert.doesNotMatch(typedOnly, /kestrel/);
});

test("a match the screen had not shown yet does not count", async () => {
  const dialog = await open();
  dialog.screenText();
  await dialog.type(DRAFT);
  await dialog.pressEnter();
  assert.equal(launches(dialog)[0].args.space, "space-1", "the header still said where it opened");
});

test("a place that is gone, or moved behind a link, launches nothing and keeps the draft", async () => {
  for (const shell of [shellHost({ gone: [KESTREL] }), shellHost({ links: { [KESTREL]: HARBOR } })]) {
    const dialog = await open({ shell });
    await typeAndEnter(dialog, DRAFT);
    assert.deepEqual(launches(dialog), []);
    assert.equal(dialog.view.text, DRAFT);
    assert.deepEqual(dialog.host.closedOverlays, []);
    assert.match(dialog.textIn("zs-status"), /kestrel is gone\. Not launched\./);
    assert.equal(dialog.view.submitting, false);
    assert.equal(dialog.textIn("zs-launch").trim(), "Launch in kestrel ↵", "no other folder takes its place unasked");
    await dialog.click("zs-space-space-1");
    await dialog.pressEnter();
    assert.equal(launches(dialog)[0].args.space, "space-1", "a hand pick launches at once");
  }
});

test("while the check runs, Enter and Launch Raw do nothing, and Esc takes the launch back", async () => {
  const dialog = await open({ shell: shellHost({ slow: ["check"] }) });
  await typeAndEnter(dialog, DRAFT);
  assert.match(dialog.textIn("zs-status"), /Checking the folder/);
  await dialog.pressEnter();
  dialog.view.submit(dialog.cx, { forceRaw: true });
  await dialog.settle();
  assert.equal(dialog.shell.uses().filter((use) => use === "check").length, 1);

  await dialog.pressKey("escape");
  assert.equal(dialog.view.submitting, false);
  assert.deepEqual(dialog.host.closedOverlays, [], "the dialog stays open");
  await dialog.advance(2500);
  assert.deepEqual(launches(dialog), []);
  assert.equal(dialog.view.error, null, "a check taken back says nothing more");
});

test("the check has a Cancel button of its own", async () => {
  const dialog = await open({ shell: shellHost({ slow: ["check"] }) });
  await typeAndEnter(dialog, DRAFT);
  assert.equal(dialog.find("zs-launch-raw-now"), null);
  await dialog.click("zs-check-cancel");
  assert.equal(dialog.view.submitting, false);
  assert.equal(dialog.view.text, DRAFT);
});

test("a check that does not end in two seconds launches nothing", async () => {
  const dialog = await open({ shell: shellHost({ slow: ["check"] }) });
  await typeAndEnter(dialog, DRAFT);
  await dialog.advance(1999);
  assert.equal(dialog.view.submitting, true);
  await dialog.advance(1);
  assert.deepEqual(launches(dialog), []);
  assert.match(dialog.textIn("zs-status"), /Could not check kestrel\. Not launched\./);
  assert.equal(dialog.view.submitting, false);
});

test("a target chosen by hand, or the one the dialog opened on, is not checked", async () => {
  const dialog = await open();
  await typeAndEnter(dialog, "fix the typo on the start page");
  assert.ok(!dialog.shell.uses().includes("check"));
  assert.equal(launches(dialog)[0].args.folder, START);
});

test("a dialog closed during the check launches nothing", async () => {
  const shell = shellHost({ slow: ["check"] });
  const dialog = await open({ shell });
  await typeAndEnter(dialog, DRAFT);
  await dialog.close();
  await dialog.advance(2500);
  assert.deepEqual(launches(dialog), []);
});

// ---- tab names, for everyone ----

test("the job lists the tabs open in the target space, with learning off as well", async () => {
  const tabs = [{ id: "t1", name: "Fix the start page typo" }, { id: "t2", name: null }, {}];
  const dialog = await open({ settings: LEARN_OFF, store: null, spaces: [{ ...ACTIVE, tabs }] });
  await dialog.type("fix the start page typo");
  assert.deepEqual(dialog.view.buildJob().existingTabNames, ["Fix the start page typo"]);
  dialog.view.selectTarget(
    { spaceId: null, spaceName: "x", machine: null, folder: START, createNewSpace: true },
    dialog.cx,
  );
  assert.deepEqual(dialog.view.buildJob().existingTabNames, []);
});

test("a job carries nothing of learning while it is off", async () => {
  const dialog = await open({ settings: LEARN_OFF, store: null });
  await dialog.type(DRAFT);
  const fields = [
    "startedAt",
    "targetOrigin",
    "placeRealPath",
    "newSpaceName",
    "kind",
    "learned",
    "pickSources",
    "habitPicks",
    "habitNote",
  ];
  for (const field of fields) assert.equal(field in dialog.view.buildJob(), false, field);
});

test("a job carries the place and not the store", async () => {
  const store = storeWith([KESTREL, MARIGOLD], (had) => core.addNickname(had, MARIGOLD, "the garden").store);
  const dialog = await open({ store });
  await dialog.type(DRAFT);
  const job = dialog.view.buildJob();
  assert.deepEqual([job.targetOrigin, job.placeRealPath, job.newSpaceName], ["auto", KESTREL, "kestrel"]);
  assert.doesNotMatch(JSON.stringify(job), /marigold|the garden/);
});

// ---- what a launch teaches ----

test("a launch into the root of its space makes a place, after the launch", async () => {
  const dialog = await open({ store: null });
  await launchAndKeep(dialog, "fix the typo on the start page");
  assert.equal(launches(dialog).length, 1);
  assert.deepEqual(placePaths(dialog), [START]);
  assert.equal(saved(dialog).places[0].approved, false);
  assert.deepEqual(dialog.shell.uses().slice(0, 1), ["paths"], "one call for the real paths");
  assert.deepEqual(dialog.host.closedOverlays, ["overlay-1", "pill-1"]);
});

test("a launch that only inherited a deeper folder makes none; one chosen by hand does", async () => {
  const deep = { store: null, host: { focused: () => ({ space: "space-1", cwd: `${START}/src` }) } };
  const inherited = await open(deep);
  await launchAndKeep(inherited, "fix the typo on the start page");
  assert.equal(launches(inherited)[0].args.folder, `${START}/src`);
  assert.deepEqual(placePaths(inherited), []);

  const picked = await open({ store: null, host: { pickFolder: async () => HARBOR } });
  picked.view.pickNewSpaceFolder(picked.cx);
  await picked.settle();
  await launchAndKeep(picked, "fix the typo on the start page");
  assert.deepEqual(placePaths(picked), [HARBOR]);
});

test("a folder that takes a tick is kept as one Auto never uses", async () => {
  const spaces = [{ ...ACTIVE, folder: "/tmp/kestrel" }];
  const dialog = await open({ store: null, spaces });
  await launchAndKeep(dialog, "fix the typo on the start page");
  assert.deepEqual(
    saved(dialog).places.map((place) => [place.path, place.needsTick]),
    [["/tmp/kestrel", true]],
  );
  const next = await open({ store: saved(dialog) });
  await next.type(DRAFT);
  assert.equal(next.view.targetOrigin, "start");
});

test("the place is stored by its real path", async () => {
  const dialog = await open({ store: null, shell: shellHost({ links: { [START]: KESTREL } }) });
  await launchAndKeep(dialog, "fix the typo on the start page");
  assert.deepEqual(placePaths(dialog), [KESTREL]);
});

test("a launch that did not go ahead teaches nothing", async () => {
  const dialog = await open({
    store: null,
    host: {
      run: () => {
        throw new Error("no such agent");
      },
    },
  });
  await launchAndKeep(dialog, "fix the typo on the start page");
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
  assert.match(dialog.view.error, /no such agent/);
});

test("a remote launch teaches no place", async () => {
  const dialog = await open({
    store: null,
    spaces: [{ ...ACTIVE, machine: "made-up-box" }],
    host: { machines: () => [{ name: "made-up-box", layout: "ready" }] },
  });
  await launchAndKeep(dialog, "fix the typo on the start page");
  assert.equal(launches(dialog).length, 1);
  assert.deepEqual(placePaths(dialog), []);
});

test("Forget or a switch-off while the launch was on its way wins", async () => {
  const dialog = await open({ store: null });
  await dialog.type("fix the typo on the start page");
  dialog.screenText();
  dialog.host.files.set(CONFIG_FILE, JSON.stringify({ learnForgotAt: Date.now() + 1 }));
  await dialog.pressEnter();
  await dialog.letPillsGo();
  assert.equal(launches(dialog).length, 1);
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
});

test("a write that fails is told once and holds up nothing", async () => {
  const dialog = await open({ store: null });
  const write = dialog.host.writeTextFile;
  dialog.host.writeTextFile = (file, ...rest) =>
    file === LEARNED_FILE ? Promise.reject(new Error("disk full")) : write(file, ...rest);
  await launchAndKeep(dialog, "fix the typo on the start page");
  await dialog.advance(10);
  assert.equal(launches(dialog).length, 1);
  assert.deepEqual(dialog.host.closedOverlays, ["overlay-1", "pill-1"]);
  const told = dialog.host.toasts.filter((toast) => / · Learning$/.test(toast.title));
  assert.deepEqual(
    told.map((toast) => toast.body),
    ["Launched, but nothing was learned from it: disk full"],
  );
});

test("a shell that never answers after the launch holds up neither the window nor the pill for long", async () => {
  const shell = shellHost();
  const dialog = await open({ store: null, shell });
  shell.slow.push("paths");
  await typeAndEnter(dialog, "fix the typo on the start page");
  assert.equal(launches(dialog).length, 1, "the launch does not wait");
  assert.deepEqual(dialog.host.closedOverlays, ["overlay-1"], "and the window closes at once");
  const [pill] = await dialog.openPills();
  await pill.click("zs-undo-close");
  await dialog.advance(2000);
  assert.equal(dialog.host.closedOverlays.length, 2, "two seconds is the most the pill waits");
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
});

test("a file that is left alone pauses learning without a toast", async () => {
  const dialog = await open({ files: { [LEARNED_FILE]: "{ damaged" }, store: null });
  await launchAndKeep(dialog, "fix the typo on the start page");
  assert.equal(dialog.host.files.get(LEARNED_FILE), "{ damaged");
  assert.ok(!dialog.host.toasts.some((toast) => /Learning/.test(toast.title)));
});

// ---- the other two routes ----

const runnerJob = (more = {}) => ({
  id: `job-${Math.random()}`,
  rawPrompt: "fix the typo on the start page",
  launchMode: "raw",
  spaceId: "space-1",
  spaceName: "sandbox",
  machine: null,
  folder: START,
  createNewSpace: false,
  overrideHarness: "auto",
  overrideModel: "auto",
  overrideEffort: "auto",
  availableHarnesses: [{ id: "claude", label: "Claude Code", short: "Claude" }],
  attachments: [],
  startedAt: Date.now(),
  targetOrigin: "start",
  ...more,
});

test("the corner runner teaches the same, on its own launch and on Raw", async () => {
  const own = await open({ store: null, props: { role: "runner", jobId: "j1", job: runnerJob() } });
  await own.advance(10);
  await own.letPillsGo();
  assert.equal(launches(own).length, 1);
  assert.deepEqual(placePaths(own), [START]);

  const shell = shellHost();
  const raw = await open({
    store: null,
    shell,
    props: { role: "runner", jobId: "j2", job: null },
  });
  raw.view.job = runnerJob({ launchMode: "translate" });
  raw.view.launched = false;
  raw.view.runnerLaunchRawNow(raw.cx);
  await raw.advance(10);
  await raw.letPillsGo();
  assert.equal(launches(raw).length, 1);
  assert.deepEqual(placePaths(raw), [START]);
});

test("a job sent a second time opens no tab and teaches nothing", async () => {
  const job = runnerJob();
  const props = { role: "runner", jobId: "j3", job };
  const first = await open({ store: null, props });
  await first.advance(10);
  assert.equal(launches(first).length, 1);
  const second = await open({ store: null, props });
  await second.advance(10);
  assert.equal(launches(second).length, 0);
  assert.equal(second.host.files.has(LEARNED_FILE), false);
  assert.deepEqual(second.shell.calls, []);
  assert.deepEqual(second.host.toasts, []);
});

test("a job from before Places was switched on makes no place", async () => {
  const { targetOrigin: _none, ...job } = runnerJob({ kind: "fixing/small" });
  const dialog = await open({ store: null, props: { role: "runner", jobId: "j4", job } });
  await dialog.advance(10);
  await dialog.letPillsGo();
  assert.equal(launches(dialog).length, 1);
  assert.deepEqual(placePaths(dialog), []);
});

test("the sidebar worker teaches the same from the job in its queue", async () => {
  const dialog = await open({ store: null, props: { role: "trigger" } });
  dialog.view.runWorkerJob({ ...runnerJob(), id: "queued-1" }, dialog.cx);
  await dialog.advance(10);
  await dialog.letPillsGo();
  assert.equal(launches(dialog).length, 1);
  assert.deepEqual(placePaths(dialog), [START]);
});

// ---- Jev ----

test("moving the target does not send the draft to Jev again", async () => {
  const dialog = await open({ spaces: [ACTIVE, KESTREL_SPACE] });
  dialog.view.config = { ...dialog.view.config, jevEnabled: true, jevConsent: true };
  dialog.view.jevKeyStatus = { checked: true, available: true, source: "env" };
  await dialog.type("fix the typo on the start page please");
  dialog.view.jevTimer?.cancel();
  dialog.view.jevTimer = null;
  dialog.view.jevRaw = { answers: {} };
  dialog.view.jevRawPrompt = dialog.view.text;
  assert.ok(dialog.view.matchingCachedJev());
  dialog.view.routePlan = null;
  dialog.view.recomputePlan = () => {};
  await dialog.click("zs-space-space-2");
  assert.ok(dialog.view.matchingCachedJev(), "the answer still counts for the same words");
  assert.equal(dialog.view.jevTimer, null);
});
