// The Undo pill that follows every launch: which tab it closes and which it never touches, how the
// draft comes back, and that nothing is learned from a launch until the pill is gone.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, liveSpaces, openDialog } from "./dialog-harness.mjs";
import { filesWith, KESTREL, LEARNED_FILE, learningOn, START, shellHost, storeWith } from "./fixtures/learning.mjs";
import { importMod } from "./helpers.mjs";

const core = await importMod("learn-core.js");
const { UNDO_TOOLTIP } = await importMod("submit-core.js");
const { sharedKey } = await importMod("brand.js");
const sandbox = createDialogSandbox("dialog-undo");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");

const DRAFT = "fix the typo on the start page";
const DRAFT_KEY = sharedKey("draft.v1");
const RAW = learningOn({ defaultLaunchMode: "raw", learnNoticeShown: true });

// All windows of the mod share its memory: one left open would be handed the draft of the next
// test, and a draft nobody took would turn up in that test's dialog.
const windows = [];
async function clearUp() {
  for (const dialog of windows.splice(0)) await dialog.close();
  await (await openDialog(sandbox, Dialog, {})).close();
}
test.afterEach(clearUp);

const spacesNow = () =>
  liveSpaces(
    [
      {
        id: "space-1",
        name: "sandbox",
        active: true,
        machine: null,
        folder: START,
        tabs: [{ id: "tab-1", name: "zsh" }],
      },
      { id: "space-2", name: "birds", machine: null, folder: "/srv/birds", tabs: [{ id: "tab-2", name: DRAFT }] },
    ],
    { space: "space-1", tab: "tab-1" },
  );

async function open({
  settings = RAW,
  store = null,
  props = {},
  shared = {},
  spaces = spacesNow(),
  host = {},
  mod = { sandbox, Dialog },
} = {}) {
  const shell = shellHost();
  const dialog = await openDialog(mod.sandbox, mod.Dialog, {
    files: filesWith({ settings, store }),
    agents: ["claude", "codex"],
    shared,
    props,
    host: { exec: shell.exec, window: () => ({ platform: "macos" }), ...spaces.host, ...host },
  });
  windows.push(dialog);
  return { ...dialog, spaces };
}
/** Types a draft, lets the window be drawn, presses Enter and opens the pill that asks for. */
async function launch(dialog, text = DRAFT) {
  await dialog.type(text);
  dialog.screenText();
  await dialog.pressEnter();
  const [pill] = await dialog.openPills();
  return pill;
}
/** The dialog as Herdr leaves it once it closed itself: gone. */
async function launchAndClose(dialog, text) {
  const pill = await launch(dialog, text);
  await dialog.close();
  return pill;
}
const learnedPaths = (dialog) =>
  core.readLearned(dialog.host.files.get(LEARNED_FILE) ?? null).store.places.map((place) => place.path);
const reopened = (dialog) => dialog.spaces.commands.filter(({ name }) => name === "mod.open");

// ---- the pill ----

test("a launch opens one small window with Undo, which says where the work went", async () => {
  const dialog = await open();
  const pill = await launch(dialog);
  const asked = dialog.host.overlays.filter((spec) => spec.props.role === "undo");
  assert.equal(asked.length, 1);
  assert.deepEqual([asked[0].kind, asked[0].width, asked[0].height], ["window", 360, 48]);
  assert.match(pill.textIn("zs-undo-pill"), /^\s*Opened in sandbox · Claude/);
  assert.equal(pill.find("zs-undo-btn").tip, UNDO_TOOLTIP);
  assert.match(UNDO_TOOLTIP, /Files the agent already changed stay changed/);
  assert.equal(pill.find("zs-undo-btn").tab, 0, "the keyboard reaches it");
});

test("the pill is there for eight seconds, and the pointer on it holds the time", async () => {
  const dialog = await open();
  const pill = await launch(dialog);
  await dialog.advance(4000);
  pill.hover("zs-undo-pill", true);
  await dialog.advance(10000);
  assert.ok(pill.find("zs-undo-pill"), "held under the pointer");
  pill.hover("zs-undo-pill", false);
  await dialog.advance(3800);
  assert.ok(pill.find("zs-undo-pill"));
  await dialog.advance(600);
  assert.ok(dialog.host.closedOverlays.includes("pill-1"));
  assert.deepEqual(dialog.spaces.asked(), [], "it closes itself and nothing else");
});

test("a pointer left lying on the pill does not keep it for ever", async () => {
  const dialog = await open();
  const pill = await launch(dialog);
  pill.hover("zs-undo-pill", true);
  await dialog.advance(37000);
  assert.ok(pill.find("zs-undo-pill"));
  await dialog.advance(2000);
  assert.ok(dialog.host.closedOverlays.includes("pill-1"));
});

test("a pill without a launch to undo closes itself", async () => {
  const dialog = await open({ props: { role: "undo" } });
  await dialog.advance(10);
  assert.deepEqual(dialog.host.closedOverlays, ["overlay-1"]);
  assert.equal(dialog.find("zs-undo-btn"), null);
});

test("what is handed to the pill holds the draft once, and none of the folders Auto knows", async () => {
  const dialog = await open({ store: storeWith([KESTREL]) });
  await launch(dialog);
  const { undoData } = dialog.host.overlays.at(-1).props;
  assert.deepEqual(JSON.parse(JSON.stringify(undoData)), undoData, "Herdr passes it on as JSON");
  const text = JSON.stringify(undoData);
  assert.ok(!text.includes(KESTREL));
  assert.equal(undoData.learningResult.launch.argv, undefined, "not the command line, which holds the prompt");
});

// ---- the corner ----

const ROUGH =
  "hey so the importer is kind of a mess and i think we should maybe split it up somehow and also there are no tests at all which worries me a bit, can you sort it out";

/** A copy of the mod with a memory of its own, so that no window of another test stands in the corner. */
async function freshMod(t, label) {
  const own = createDialogSandbox(label);
  t.after(own.cleanup);
  return { sandbox: own, Dialog: (await own.importCopy("main.js")).default };
}
const overlap = (a, b) =>
  a.at.x < b.at.x + b.width && b.at.x < a.at.x + a.width && a.at.y < b.at.y + b.height && b.at.y < a.at.y + a.height;

test("Undo pills and rewrite pills never stand on each other, and a pill that goes makes room", async (t) => {
  const dialog = await open({ mod: await freshMod(t, "dialog-undo-corner") });
  const small = (role) => dialog.host.overlays.filter((spec) => spec.props.role === role);
  const launchIn = async (text, launchMode) => {
    const beside = await dialog.openBeside({ props: {} });
    beside.view.launchMode = launchMode;
    await beside.type(text);
    beside.screenText();
    await beside.pressEnter();
    await beside.close();
  };
  await launchIn(DRAFT, "raw");
  await launchIn(ROUGH, "translate");
  await launchIn("write the release notes", "raw");
  const [[undo, later], [rewrite]] = [small("undo"), small("runner")];
  assert.deepEqual(
    [undo.at, rewrite.at, later.at],
    [
      { x: 24, y: 24 },
      { x: 24, y: 80 },
      { x: 24, y: 136 },
    ],
  );
  for (const [a, b] of [
    [undo, rewrite],
    [undo, later],
    [rewrite, later],
  ])
    assert.equal(overlap(a, b), false);

  const [pill, notes] = await dialog.openPills();
  await pill.click("zs-undo-close");
  await launchIn(`${ROUGH} please`, "translate");
  const next = small("runner")[1];
  assert.deepEqual(next.at, undo.at, "the lowest free place");
  // Herdr closes the window of the first pill only now. Its place is somebody else's.
  await pill.close();
  await launchIn("tidy the changelog", "raw");
  assert.deepEqual(small("undo")[2].at, { x: 24, y: 192 });

  await notes.close();
  await launchIn("tidy the readme", "raw");
  assert.deepEqual(small("undo")[3].at, later.at, "a pill Herdr closes by itself makes room too");

  // The rewrite pill launches: its Undo pill opens while it still stands there, and then it goes.
  await dialog.openBeside(rewrite);
  assert.deepEqual(small("undo")[4].at, { x: 24, y: 248 });
  await launchIn("tidy the footer", "raw");
  assert.deepEqual(small("undo")[5].at, rewrite.at);
});

test("eight small windows have a place each, and one that could not be opened takes none", async (t) => {
  let refuse = 0;
  const overlays = [];
  const openOverlay = (spec) => {
    if (refuse-- > 0) throw new Error("no window");
    overlays.push(spec);
  };
  const dialog = await open({ mod: await freshMod(t, "dialog-undo-corner-full"), host: { openOverlay } });
  const launchIn = async (text, launchMode = "raw") => {
    const beside = await dialog.openBeside({ props: {} });
    beside.view.launchMode = launchMode;
    await beside.type(text);
    beside.screenText();
    await beside.pressEnter();
    await beside.close();
  };
  refuse = 1;
  await launchIn(DRAFT);
  refuse = 1;
  await launchIn(ROUGH, "translate");
  const before = overlays.length;
  for (let k = before; k < 9; k++) await launchIn(`fix typo number ${k}`);
  const rows = overlays.map((spec) => spec.at.y);
  assert.deepEqual(rows.slice(0, 8), [24, 80, 136, 192, 248, 304, 360, 416]);
  assert.equal(rows[8], 24, "with all of them taken it still opens");
});

// ---- which tab ----

test("Undo closes the one tab this launch opened, and goes back to what was on screen", async () => {
  const dialog = await open();
  const pill = await launch(dialog);
  const [made] = dialog.spaces.made;
  assert.deepEqual(dialog.spaces.tabIds(), ["tab-1", made, "tab-2"]);
  await dialog.close();
  await pill.click("zs-undo-btn");
  assert.deepEqual(dialog.spaces.asked(), [
    { name: "tab.close", args: { id: made, confirmed: true } },
    { name: "space.select", args: { id: "space-1" } },
    { name: "tab.select", args: { id: "tab-1" } },
    { name: "mod.open", args: { name: "zeroshot" } },
  ]);
  assert.deepEqual(dialog.spaces.tabIds(), ["tab-1", "tab-2"], "the tab of the same name elsewhere stays");
  assert.ok(dialog.host.closedOverlays.includes("pill-1"));
});

test("someone who looks at something else by now is left there", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  dialog.spaces.at = { space: "space-2", tab: "tab-2" };
  await pill.click("zs-undo-btn");
  assert.deepEqual(
    dialog.spaces.asked().map(({ name }) => name),
    ["tab.close", "mod.open"],
  );
});

test("a launch in the background moves nobody, on the way out or back", async () => {
  const dialog = await open({ settings: { ...RAW, focusOnLaunch: false } });
  const pill = await launchAndClose(dialog);
  assert.deepEqual(dialog.spaces.at, { space: "space-1", tab: "tab-1" }, "the setup");
  await pill.click("zs-undo-btn");
  assert.deepEqual(
    dialog.spaces.asked().map(({ name }) => name),
    ["tab.close", "mod.open"],
  );
});

test("two tabs that could be it, or none, and there is no Undo", async () => {
  for (const change of [
    (spaces) => spaces.open[0].tabs.push({ id: "someone-elses", name: spaces.open[0].tabs[1].name }),
    (spaces) => {
      spaces.open[0].tabs[1].name = "renamed at once";
    },
  ]) {
    const dialog = await open();
    await dialog.type(DRAFT);
    dialog.screenText();
    await dialog.pressEnter();
    change(dialog.spaces);
    const [pill] = await dialog.openPills();
    await dialog.advance(5000);
    assert.ok(pill.find("zs-undo-pill"));
    assert.equal(pill.find("zs-undo-btn"), null);
    assert.ok(pill.find("zs-undo-close"), "the pill can still be sent away");
  }
});

test("a tab Herdr lists a moment later is found, and Undo appears then", async () => {
  const spaces = spacesNow();
  const late = [];
  const run = (name, args) => (name === "tab.new" ? late.push(() => spaces.run(name, args)) : spaces.run(name, args));
  const dialog = await open({ spaces, host: { run } });
  const pill = await launch(dialog);
  assert.equal(pill.find("zs-undo-btn"), null);
  await dialog.advance(1000);
  assert.equal(pill.find("zs-undo-btn"), null);
  for (const open of late) open();
  await dialog.advance(200);
  assert.ok(pill.find("zs-undo-btn"));
});

test("a tab opened by somebody else meanwhile stays", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  dialog.spaces.open[0].tabs.push({ id: "someone-elses", name: "zsh" });
  await pill.click("zs-undo-btn");
  assert.deepEqual(dialog.spaces.tabIds(), ["tab-1", "someone-elses", "tab-2"]);
});

test("two launches close together: each pill undoes its own", async () => {
  const dialog = await open();
  const first = await launchAndClose(dialog);
  const again = await dialog.openBeside({ props: {} });
  const second = await launch({ ...dialog, ...again }, DRAFT);
  const [one, two] = dialog.spaces.made;
  assert.deepEqual(dialog.spaces.tabIds(), ["tab-1", one, two, "tab-2"]);
  await second.click("zs-undo-btn");
  assert.deepEqual(dialog.spaces.tabIds(), ["tab-1", one, "tab-2"]);
  await first.click("zs-undo-btn");
  assert.deepEqual(dialog.spaces.tabIds(), ["tab-1", "tab-2"]);
});

/** Launches of one title in one space, whose tabs Herdr lists only when a test says so. */
async function lateLaunches() {
  const spaces = spacesNow();
  const late = [];
  const run = (name, args) => (name === "tab.new" ? late.push(() => spaces.run(name, args)) : spaces.run(name, args));
  const dialog = await open({ spaces, host: { run } });
  /** Launches once more, and leaves the pill for the test to open. */
  const press = async (text = DRAFT) => {
    const again = await dialog.openBeside({ props: {} });
    await again.type(text);
    again.screenText();
    await again.pressEnter();
    await again.close();
  };
  return { dialog, late, press };
}

test("a tab one pill took for its own is never taken by another", async () => {
  // Herdr lists the first tab only after the second launch looked at what was open.
  const { dialog, late, press } = await lateLaunches();
  await press();
  const [first] = await dialog.openPills();
  await press();
  late[0]();
  await dialog.advance(200);
  assert.ok(first.find("zs-undo-btn"));
  const [second] = await dialog.openPills();
  await dialog.advance(200);
  assert.equal(second.find("zs-undo-btn"), null, "one tab, one Undo");
  late[1]();
  await dialog.advance(200);
  assert.ok(second.find("zs-undo-btn"));
  await second.click("zs-undo-btn");
  await first.click("zs-undo-btn");
  assert.deepEqual(dialog.spaces.tabIds(), ["tab-1", "tab-2"]);
});

test("two launches that look for the same title at once: neither gets Undo, and both still teach", async () => {
  const { dialog, late, press } = await lateLaunches();
  await press();
  await press();
  const pills = await dialog.openPills();
  assert.equal(pills.length, 2, "the setup");
  late[1]();
  await dialog.advance(200);
  // A third one now could be handed a tab of theirs.
  await press();
  pills.push(...(await dialog.openPills()));
  late[0]();
  await dialog.advance(4000);
  assert.deepEqual(
    pills.map((pill) => pill.find("zs-undo-btn")),
    [null, null, null],
  );
  assert.deepEqual(learnedPaths(dialog), []);
  await dialog.advance(9000);
  assert.deepEqual(learnedPaths(dialog), [START]);
  assert.deepEqual(dialog.spaces.asked(), [], "and nothing is closed");
});

test("another title, or a pill that is gone, takes no Undo away", async () => {
  const { dialog, late, press } = await lateLaunches();
  await press();
  const [gone] = await dialog.openPills();
  await gone.close();
  await press("write the release notes");
  await press();
  const pills = await dialog.openPills();
  late[1]();
  late[2]();
  await dialog.advance(200);
  for (const pill of pills) assert.ok(pill.find("zs-undo-btn"));
});

test("a new space goes with its one tab, and stays when somebody opened a second one in it", async () => {
  for (const [second, asked, left] of [
    [false, "space.close", 2],
    [true, "tab.close", 3],
  ]) {
    const dialog = await open({ store: storeWith([KESTREL]) });
    const pill = await launchAndClose(dialog, "in the kestrel repo, fix the typo");
    const made = dialog.spaces.open[2];
    assert.equal(made.folder, KESTREL, "the setup");
    if (second) made.tabs.push({ id: "my-own-tab", name: "notes" });
    await pill.click("zs-undo-btn");
    assert.equal(dialog.spaces.asked()[0].name, asked);
    assert.equal(dialog.spaces.open.length, left);
    if (second) assert.deepEqual(made.tabs, [{ id: "my-own-tab", name: "notes" }]);
    await clearUp();
  }
});

test("a session closed by hand before Undo closes nothing else, and the draft still comes back", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  dialog.spaces.open[0].tabs.pop();
  await pill.click("zs-undo-btn");
  assert.deepEqual(
    dialog.spaces.asked().map(({ name }) => name),
    ["mod.open"],
  );
  assert.equal(dialog.host.shared(DRAFT_KEY).text, DRAFT);
});

test("Herdr refusing to close the tab is said, and the draft still comes back", async () => {
  const spaces = spacesNow();
  const run = (name, args) => {
    if (name === "tab.close") throw new Error("not now");
    spaces.run(name, args);
  };
  const dialog = await open({ spaces, host: { run } });
  const pill = await launchAndClose(dialog);
  await pill.click("zs-undo-btn");
  const told = dialog.host.toasts.find((toast) => / · Undo$/.test(toast.title));
  assert.equal(told.body, "The session could not be closed: not now");
  assert.equal(reopened(dialog).length, 1);
});

// ---- the draft ----

test("with the dialog closed, Undo opens it, and the draft is back with its settings", async () => {
  const dialog = await open();
  await dialog.type(DRAFT);
  await dialog.click("zs-customize-toggle");
  await dialog.click("zs-h-codex");
  await dialog.click("zs-eff-high");
  await dialog.pressEnter();
  const [pill] = await dialog.openPills();
  await dialog.close();
  assert.equal(dialog.host.shared(DRAFT_KEY)?.text || null, null, "the launch had cleared it");
  await pill.click("zs-undo-btn");
  assert.equal(reopened(dialog).length, 1);
  const again = await dialog.openBeside({ props: {} });
  assert.equal(again.view.text, DRAFT);
  assert.equal(again.view.editor.value(), DRAFT);
  assert.deepEqual([again.view.harness, again.view.effort, again.view.launchMode], ["codex", "high", "raw"]);
  assert.equal(again.view.targetOrigin, "hand", "the same words do not move it a second time");
  const next = await dialog.openBeside({ props: {} });
  assert.equal(next.view.harness, "auto", "once: the dialog after that starts as always");
  await again.close();
  await next.close();
});

test("files come back with the draft", async () => {
  const files = [{ path: "/srv/sandbox/shot.png", name: "shot.png", isImage: true }];
  const dialog = await open({ shared: { [DRAFT_KEY]: { text: DRAFT, attachments: files, at: Date.now() } } });
  assert.equal(dialog.view.attachments.length, 1, "the setup");
  dialog.screenText();
  await dialog.pressEnter();
  const [pill] = await dialog.openPills();
  await dialog.close();
  await pill.click("zs-undo-btn");
  const again = await dialog.openBeside({ props: {} });
  assert.deepEqual(
    again.view.attachments.map((one) => [one.path, one.isImage]),
    [["/srv/sandbox/shot.png", true]],
  );
  await again.close();
});

test("the same words with another file are another draft: the undone one is offered beside it", async () => {
  const file = (name) => ({ path: `/srv/sandbox/${name}`, name, isImage: true });
  const dialog = await open({
    shared: { [DRAFT_KEY]: { text: DRAFT, attachments: [file("old.png")], at: Date.now() } },
  });
  dialog.screenText();
  await dialog.pressEnter();
  const [pill] = await dialog.openPills();
  await dialog.close();
  dialog.host.sharedState.set(DRAFT_KEY, { text: DRAFT, attachments: [file("new.png")], at: Date.now() });
  await pill.click("zs-undo-btn");
  const again = await dialog.openBeside({ props: {} });
  assert.deepEqual(again.view.attachments, [file("new.png")], "what was put there since is left as it is");
  await again.click("zs-undo-restore");
  assert.deepEqual(again.view.attachments, [file("old.png")]);
  await again.close();
});

test("two undone drafts with the same words are told apart by their files", async () => {
  const file = (name) => ({ path: `/srv/sandbox/${name}`, name, isImage: true });
  const dialog = await open();
  const pills = [];
  for (const name of ["old.png", "new.png"]) {
    dialog.host.sharedState.set(DRAFT_KEY, { text: DRAFT, attachments: [file(name)], at: Date.now() });
    const beside = await dialog.openBeside({ props: {} });
    beside.screenText();
    await beside.pressEnter();
    pills.push(...(await dialog.openPills()));
    await beside.close();
  }
  await dialog.close();
  for (const pill of pills) await pill.click("zs-undo-btn");
  const again = await dialog.openBeside({ props: {} });
  assert.deepEqual(again.view.attachments, [file("old.png")], "the first one brought back is in the box");
  assert.deepEqual(again.view.undoOffer.attachments, [file("new.png")]);
  await again.click("zs-undo-restore");
  again.view.undoOffer = null;
  await again.close();
  const next = await dialog.openBeside({ props: {} });
  assert.equal(next.find("zs-undo-restore-banner"), null, "the one in the box was not offered beside itself");
  await next.close();
});

test("a dialog that is open and empty is filled in, and never toggled closed", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  const again = await dialog.openBeside({ props: {} });
  assert.equal(again.view.text, "");
  await pill.click("zs-undo-btn");
  assert.deepEqual(reopened(dialog), [], "opening an open dialog would close it");
  assert.equal(again.view.text, DRAFT);
  assert.equal(again.view.editor.value(), DRAFT);
  assert.equal(again.find("zs-undo-restore-banner"), null);
  await again.close();
});

test("a new draft in the open dialog is not written over: the old one is offered", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  const again = await dialog.openBeside({ props: {} });
  await again.type("something else entirely");
  await pill.click("zs-undo-btn");
  assert.deepEqual(reopened(dialog), []);
  assert.equal(again.view.text, "something else entirely");
  assert.match(again.textIn("zs-undo-restore-banner"), /Restore previous draft/);
  await again.click("zs-undo-restore");
  assert.equal(again.view.text, DRAFT);
  assert.ok(again.find("zs-undo-restore-banner"), "and the other one can be had back in turn");
  await again.click("zs-undo-restore");
  assert.equal(again.view.text, "something else entirely");
  await again.close();
});

test("an offer nobody took is kept as the draft when the dialog closes empty", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  const again = await dialog.openBeside({ props: {} });
  await again.type("x");
  await pill.click("zs-undo-btn");
  await again.type("");
  await again.close();
  assert.equal(dialog.host.shared(DRAFT_KEY).text, DRAFT);
});

test("a draft typed and put away since is not lost: the next dialog has both", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  const between = await dialog.openBeside({ props: {} });
  await between.type("something else entirely");
  await between.close();
  await pill.click("zs-undo-btn");
  assert.equal(dialog.host.shared(DRAFT_KEY).text, "something else entirely");
  const again = await dialog.openBeside({ props: {} });
  assert.equal(again.view.text, "something else entirely");
  await again.click("zs-undo-restore");
  assert.equal(again.view.text, DRAFT);
  await again.close();
});

const NEWER = "something else entirely";
const offerIn = (window) => window.textIn("zs-undo-restore-banner");
/** A dialog with a newer draft in the box and the undone one offered above it. */
async function withOffer(dialog) {
  await dialog.type(DRAFT);
  await dialog.click("zs-customize-toggle");
  await dialog.click("zs-h-codex");
  await dialog.pressEnter();
  const [pill] = await dialog.openPills();
  await dialog.close();
  const again = await dialog.openBeside({ props: {} });
  await again.type(NEWER);
  await pill.click("zs-undo-btn");
  assert.match(offerIn(again), /Restore previous draft/, "the setup");
  return again;
}

test("closed with a newer draft in the box, the undone one is offered again next time", async () => {
  const dialog = await open();
  const again = await withOffer(dialog);
  await again.close();
  assert.equal(dialog.host.shared(DRAFT_KEY).text, NEWER);
  const next = await dialog.openBeside({ props: {} });
  assert.equal(next.view.text, NEWER);
  await next.click("zs-undo-restore");
  assert.deepEqual([next.view.text, next.view.harness], [DRAFT, "codex"]);
  await next.close();
});

test("a newer draft launched as typed leaves the undone one for the next dialog, picks and all", async () => {
  const dialog = await open();
  const again = await withOffer(dialog);
  again.screenText();
  await again.pressEnter();
  await again.close();
  const next = await dialog.openBeside({ props: {} });
  assert.deepEqual([next.view.text, next.view.harness], [DRAFT, "codex"]);
  assert.equal(offerIn(next), null);
  await next.close();
});

test("a newer draft handed to the rewrite leaves the undone one for the next dialog", async () => {
  const dialog = await open();
  const again = await withOffer(dialog);
  await again.type(ROUGH);
  again.view.launchMode = "translate";
  again.screenText();
  await again.pressEnter();
  assert.ok(
    dialog.host.overlays.some((spec) => spec.props.role === "runner"),
    "the setup",
  );
  // From the moment the window is on its way out, before Herdr has closed it.
  const next = await dialog.openBeside({ props: {} });
  assert.equal(next.view.text, ROUGH, "kept until the rewrite has launched");
  await next.click("zs-undo-restore");
  assert.equal(next.view.text, DRAFT);
  await next.close();
  await again.close();
});

test("two Undos in a row: the second is offered, and Dismiss goes on to the first", async () => {
  for (const openMeanwhile of [true, false]) {
    const dialog = await open();
    const first = await launchAndClose(dialog, DRAFT);
    const between = await dialog.openBeside({ props: {} });
    const second = await launch({ ...dialog, ...between }, "write the release notes");
    await between.close();
    let now = await dialog.openBeside({ props: {} });
    await now.type(NEWER);
    if (!openMeanwhile) await now.close();
    await first.click("zs-undo-btn");
    await second.click("zs-undo-btn");
    if (!openMeanwhile) now = await dialog.openBeside({ props: {} });
    assert.equal(now.view.text, NEWER);
    assert.equal(now.view.undoOffer.draft, "write the release notes");
    await now.click("zs-undo-dismiss");
    assert.equal(now.view.undoOffer.draft, DRAFT);
    assert.match(offerIn(now), /Restore previous draft\s+Dismiss/);
    await now.click("zs-undo-dismiss");
    assert.equal(offerIn(now), null);
    assert.equal(now.view.text, NEWER, "the box is left alone");
    await now.close();
    await clearUp();
  }
});

test("two Undos with the dialog closed and no other draft: one is in the box, the other is offered", async () => {
  const dialog = await open();
  const first = await launchAndClose(dialog, DRAFT);
  const between = await dialog.openBeside({ props: {} });
  await between.type("write the release notes");
  await between.click("zs-customize-toggle");
  await between.click("zs-h-codex");
  await between.pressEnter();
  const [second] = await dialog.openPills();
  await between.close();
  await second.click("zs-undo-btn");
  await first.click("zs-undo-btn");
  const now = await dialog.openBeside({ props: {} });
  assert.deepEqual([now.view.text, now.view.harness], ["write the release notes", "codex"]);
  assert.equal(now.view.undoOffer.draft, DRAFT, "and not the one in the box beside itself");
  await now.click("zs-undo-restore");
  assert.equal(now.view.text, DRAFT);
  await now.close();
});

const restoreOf = (draft) => ({
  draft,
  attachments: [],
  target: { spaceId: "space-1", spaceName: "sandbox", machine: null, folder: START, createNewSpace: false },
  picks: { harness: "auto", model: "auto", effort: "auto", launchMode: "raw", focusOnLaunch: true },
});

test("Undos that arrive together, or while the dialog closes, are all kept, five at most", async () => {
  const dialog = await open();
  await dialog.type(NEWER);
  for (let k = 1; k <= 3; k++) dialog.view.handBack(restoreOf(`draft ${k}`));
  await dialog.settle();
  assert.equal(dialog.view.undoOffer.draft, "draft 3");
  for (let k = 4; k <= 7; k++) dialog.view.handBack(restoreOf(`draft ${k}`));
  await dialog.close();
  const next = await dialog.openBeside({ props: {} });
  const offered = [];
  while (next.view.undoOffer) {
    offered.push(next.view.undoOffer.draft);
    await next.click("zs-undo-dismiss");
  }
  assert.equal(offered.length, 5);
  assert.deepEqual([...offered].sort(), ["draft 3", "draft 4", "draft 5", "draft 6", "draft 7"]);
  await next.close();
});

test("a draft restored into an emptied box leaves no empty one on offer", async () => {
  const dialog = await open();
  const again = await withOffer(dialog);
  await again.type("");
  await again.click("zs-undo-restore");
  assert.equal(again.view.text, DRAFT);
  assert.equal(offerIn(again), null);
  await again.close();
});

test("with its space gone, a restored draft stays where the dialog is and is not moved again", async () => {
  const dialog = await open({ store: storeWith([KESTREL]) });
  await dialog.click("zs-space-space-2");
  const pill = await launchAndClose(dialog, "in the kestrel repo, fix the typo");
  dialog.spaces.open = dialog.spaces.open.filter((space) => space.id !== "space-2");
  await pill.click("zs-undo-btn");
  const again = await dialog.openBeside({ props: {} });
  await again.settle();
  assert.equal(again.view.text, "in the kestrel repo, fix the typo");
  assert.ok(
    again.view.activePlacesList.some((place) => place.path === KESTREL),
    "Auto could move it",
  );
  assert.deepEqual([again.view.target.spaceId, again.view.targetOrigin], ["space-1", "hand"]);
  await again.close();
});

test("Undo pressed twice is one Undo", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  const { handlers } = pill.find("zs-undo-btn");
  handlers.click({}, dialog.cx);
  handlers.click({}, dialog.cx);
  await dialog.advance(9000);
  assert.equal(reopened(dialog).length, 1);
  assert.equal(dialog.spaces.asked().filter(({ name }) => name === "tab.close").length, 1);
});

// ---- learning waits for the pill ----

test("nothing is learned while Undo is still there, and all of it once the time is over", async () => {
  const dialog = await open();
  await launchAndClose(dialog);
  await dialog.advance(7000);
  assert.deepEqual(learnedPaths(dialog), []);
  await dialog.advance(1500);
  assert.deepEqual(learnedPaths(dialog), [START]);
});

test("the cross keeps the session and saves at once", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  await pill.click("zs-undo-close");
  assert.deepEqual(learnedPaths(dialog), [START]);
  assert.ok(dialog.host.closedOverlays.includes("pill-1"));
  assert.deepEqual(dialog.spaces.asked(), []);
  const [again] = [dialog.host.files.get(LEARNED_FILE)];
  await dialog.advance(9000);
  assert.equal(dialog.host.files.get(LEARNED_FILE), again, "once");
});

test("a launch taken back teaches nothing", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  await pill.click("zs-undo-btn");
  await pill.close();
  await dialog.advance(20000);
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
});

test("a pill Herdr closes by itself still saves what the launch taught", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  await pill.close();
  assert.deepEqual(learnedPaths(dialog), [START]);
});

test("with no window for the pill, the launch is learned from right away", async () => {
  const dialog = await open({
    host: {
      openOverlay: () => {
        throw new Error("no window");
      },
    },
  });
  await dialog.type(DRAFT);
  dialog.screenText();
  await dialog.pressEnter();
  assert.equal(dialog.spaces.launches().length, 1);
  assert.deepEqual(learnedPaths(dialog), [START]);
});

test("a launch that failed has no pill", async () => {
  const dialog = await open({
    host: {
      run: () => {
        throw new Error("no such agent");
      },
    },
  });
  await dialog.type(DRAFT);
  dialog.screenText();
  await dialog.pressEnter();
  assert.deepEqual(await dialog.openPills(), []);
});

// ---- the other two routes ----

test("a launch from the corner runner has the same pill, and Undo brings the same draft back", async () => {
  const spaces = spacesNow();
  const job = {
    id: "job-of-the-runner",
    rawPrompt: DRAFT,
    launchMode: "raw",
    spaceId: "space-1",
    spaceName: "sandbox",
    machine: null,
    folder: START,
    createNewSpace: false,
    overrideHarness: "codex",
    overrideModel: "auto",
    overrideEffort: "auto",
    availableHarnesses: [{ id: "codex", label: "Codex", short: "Codex" }],
    attachments: ["/srv/sandbox/shot.png"],
    startedAt: Date.now(),
    targetOrigin: "start",
  };
  const runner = await open({ spaces, props: { role: "runner", jobId: "j1", job } });
  await runner.advance(10);
  const [pill] = await runner.openPills();
  assert.match(pill.textIn("zs-undo-pill"), /^\s*Opened in sandbox · Codex/);
  await pill.click("zs-undo-btn");
  const again = await runner.openBeside({ props: {} });
  assert.equal(again.view.text, DRAFT);
  assert.deepEqual([again.view.harness, again.view.attachments[0].name], ["codex", "shot.png"]);
  await again.close();
});

test("Undo leaves a tab with split panes open, says so in a toast, and does not claim Session closed", async () => {
  const dialog = await open();
  const pill = await launchAndClose(dialog);
  // Simulate the person splitting a second pane into the launched tab before pressing Undo.
  const launchedTab = dialog.spaces.open.flatMap((s) => s.tabs).find((t) => t.id === dialog.spaces.made[0]);
  launchedTab.panes = 2;
  const fresh = await dialog.openBeside({ props: {} });
  await fresh.type("a newer draft");
  await pill.click("zs-undo-btn");
  assert.deepEqual(dialog.spaces.asked(), [], "split tab is never closed");
  assert.ok(
    dialog.host.toasts.some((n) => /split another pane/i.test(n.body)),
    "toast explains the session stayed open",
  );
  assert.match(fresh.textIn("zs-undo-restore-banner"), /Session still open/);
  assert.doesNotMatch(fresh.textIn("zs-undo-restore-banner"), /Session closed/);
  await fresh.close();
});
