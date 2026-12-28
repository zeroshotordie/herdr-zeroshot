// The compose window with its settings folded away: the Customize tray, the count on its button,
// Reset, the words of the header and the footer, and what Settings says about modes and privacy.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog } from "./dialog-harness.mjs";
import { CONFIG_FILE, filesWith, KESTREL, learningOn, START, shellHost, storeWith } from "./fixtures/learning.mjs";
import { importMod } from "./helpers.mjs";

const { SETTINGS_MODE_LABELS } = await importMod("settings-core.js");
const sandbox = createDialogSandbox("dialog-customize");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");

const SPACES = [
  { id: "space-1", name: "sandbox", active: true, machine: null, folder: START },
  { id: "space-2", name: "birds", machine: null, folder: KESTREL },
];
const TRAY = ["zs-h-codex", "zs-eff-high", "zs-pipe-raw", "zs-model-menu"];

async function open({ settings = learningOn(), platform = "macos", store = null } = {}) {
  return openDialog(sandbox, Dialog, {
    files: filesWith({ settings, store }),
    agents: ["claude", "codex"],
    host: { exec: shellHost().exec, spaces: () => SPACES, window: () => ({ platform }) },
  });
}
const button = (dialog) => dialog.textIn("zs-customize-toggle").trim();

test("the dialog opens with the text box and no row of settings", async () => {
  const dialog = await open();
  assert.equal(dialog.find("zs-controls"), null);
  for (const id of TRAY) assert.equal(dialog.find(id), null, id);
  assert.ok(dialog.find("zs-launch") && dialog.find("zs-target-trigger"));
  assert.equal(button(dialog), "Customize");
});

test("Customize opens the tray and closes it again", async () => {
  const dialog = await open();
  await dialog.click("zs-customize-toggle");
  assert.ok(dialog.find("zs-controls"));
  for (const id of TRAY) assert.ok(dialog.find(id), id);
  await dialog.click("zs-customize-toggle");
  assert.equal(dialog.find("zs-controls"), null);
});

test("Cmd+; opens it on a Mac and Ctrl+; elsewhere, and neither does the other's", async () => {
  for (const [platform, own, other] of [
    ["macos", { platform: true }, { control: true }],
    ["linux", { control: true }, { platform: true }],
    ["windows", { control: true }, { platform: true }],
  ]) {
    const dialog = await open({ platform });
    for (const wrong of [other, {}, { ...own, alt: true }]) await dialog.pressKey(";", wrong);
    assert.equal(dialog.find("zs-controls"), null, `${platform}: a semicolon is a semicolon`);
    await dialog.pressKey(";", own);
    assert.ok(dialog.find("zs-controls"), platform);
    await dialog.pressKey(";", own);
    assert.equal(dialog.find("zs-controls"), null, platform);
    assert.match(dialog.find("zs-customize-toggle").tip, platform === "macos" ? /Cmd\+;/ : /Ctrl\+;/);
  }
});

test("the button counts what is held by hand, with the tray folded too", async () => {
  const dialog = await open();
  await dialog.click("zs-customize-toggle");
  await dialog.click("zs-h-codex");
  assert.equal(button(dialog), "Customize · 1");
  await dialog.click("zs-eff-high");
  await dialog.click("zs-pipe-raw");
  assert.equal(button(dialog), "Customize · 3");
  await dialog.click("zs-customize-toggle");
  assert.equal(button(dialog), "Customize · 3", "a hidden setting is not a forgotten one");
  await dialog.click("zs-space-space-2");
  assert.equal(button(dialog), "Customize · 4", "a folder picked by hand counts");
});

test("a setting that is the person's own default is not counted", async () => {
  const dialog = await open({ settings: learningOn({ defaultLaunchMode: "raw", focusOnLaunch: false }) });
  assert.equal(button(dialog), "Customize");
  await dialog.click("zs-customize-toggle");
  await dialog.click("zs-focus-toggle");
  assert.equal(button(dialog), "Customize · 1");
});

test("Reset puts back every one of them, the folder too, and lets Auto read the draft again", async () => {
  const dialog = await open({ store: storeWith([KESTREL]) });
  await dialog.click("zs-customize-toggle");
  for (const id of ["zs-h-codex", "zs-eff-high", "zs-pipe-raw", "zs-focus-toggle"]) await dialog.click(id);
  await dialog.click("zs-space-space-1");
  await dialog.type("in the kestrel repo, fix the typo");
  assert.equal(button(dialog), "Customize · 5");
  assert.equal(dialog.view.targetOrigin, "hand");
  await dialog.click("zs-reset");
  assert.equal(button(dialog), "Customize");
  const { harness, model, effort, launchMode, focusOnLaunch, config } = dialog.view;
  assert.deepEqual([harness, model, effort], ["auto", "auto", "auto"]);
  assert.deepEqual([launchMode, focusOnLaunch], [config.defaultLaunchMode, config.focusOnLaunch]);
  assert.deepEqual([dialog.view.targetOrigin, dialog.view.target.spaceId], ["auto", "space-2"]);
  assert.equal(dialog.view.text, "in the kestrel repo, fix the typo", "the draft is no setting");
});

test("there is a Reset only when there is something to reset", async () => {
  const dialog = await open();
  assert.equal(dialog.find("zs-reset"), null);
  await dialog.click("zs-space-space-2");
  assert.ok(dialog.find("zs-reset"));
  await dialog.click("zs-reset");
  assert.equal(dialog.find("zs-reset"), null);
  assert.equal(dialog.view.target.spaceId, "space-1");
});

test("the footer's route line opens the tray, and says what is locked", async () => {
  const dialog = await open();
  assert.match(dialog.textIn("zs-status"), /Routing on this computer/);
  await dialog.click("zs-status");
  assert.ok(dialog.find("zs-controls"));
  await dialog.click("zs-h-codex");
  assert.match(dialog.textIn("zs-status"), /Locked: Codex/);
});

test("the footer names a target picked by hand, with the tray folded, until it is reset", async () => {
  const dialog = await open({ store: storeWith([KESTREL]) });
  assert.doesNotMatch(dialog.textIn("zs-status"), /sandbox/, "where the dialog opened is no pick");
  await dialog.click("zs-space-space-2");
  assert.equal(dialog.find("zs-controls"), null);
  assert.match(dialog.textIn("zs-status"), / · birds$/);
  await dialog.type("fix the typo");
  await dialog.click("zs-customize-toggle");
  await dialog.click("zs-focus-toggle");
  await dialog.click("zs-customize-toggle");
  assert.match(dialog.textIn("zs-status"), / · birds · Background$/);
  await dialog.click("zs-reset");
  assert.doesNotMatch(dialog.textIn("zs-status"), /birds|Background/);
  await dialog.type("in the kestrel repo, fix the typo");
  assert.equal(dialog.view.targetOrigin, "auto", "the setup");
  assert.doesNotMatch(dialog.textIn("zs-status"), /birds|kestrel/, "what Auto moved is on the Launch button");
});

test("in Settings there is no tray and no Customize", async () => {
  const dialog = await open();
  await dialog.click("zs-customize-toggle");
  await dialog.click("zs-gear-btn");
  assert.equal(dialog.find("zs-customize-toggle"), null);
  assert.equal(dialog.find("zs-controls"), null);
  await dialog.pressKey("/", { platform: true });
  await dialog.click("zs-drawer-back");
  assert.ok(dialog.find("zs-controls"), "back where the person left it");
});

test("every control of the tray has words or a tooltip, not only a picture", async () => {
  const dialog = await open();
  await dialog.click("zs-customize-toggle");
  const nameless = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return "";
    const text = node.kids.map((kid) => (typeof kid === "object" ? walk(kid) : String(kid ?? ""))).join(" ");
    if (node.handlers.click && !text.trim() && !node.tip) nameless.push(node.id);
    return text;
  };
  walk(dialog.find("zs-controls"));
  assert.deepEqual(nameless, []);
});

test("Settings names every launch mode in words, and the one picked is the default from then on", async () => {
  const dialog = await open();
  await dialog.click("zs-gear-btn");
  for (const label of Object.values(SETTINGS_MODE_LABELS)) assert.ok(dialog.screenText().includes(label), label);
  await dialog.click("zs-def-mode-raw");
  assert.equal(JSON.parse(dialog.host.files.get(CONFIG_FILE)).defaultLaunchMode, "raw");
  await dialog.click("zs-drawer-back");
  assert.equal(button(dialog), "Customize", "a default is not an override");
});

test("Settings says what leaves this computer, and never that nothing does", async () => {
  const dialog = await open();
  await dialog.click("zs-gear-btn");
  const text = dialog.textIn("zs-learn-privacy");
  assert.match(text, /It is told the word you typed, and never the folder's path/);
  assert.match(text, /Jev \(if it is on\) or the agent that rewrites your text is asked/);
  assert.doesNotMatch(dialog.textIn("zs-card-learning"), /sends none of it|nothing leaves/i);
});

test("looking around writes nothing to the settings file", async () => {
  const dialog = await open({ settings: {} });
  await dialog.click("zs-customize-toggle");
  await dialog.click("zs-h-codex");
  await dialog.click("zs-gear-btn");
  await dialog.click("zs-drawer-back");
  await dialog.close();
  assert.equal(dialog.host.files.get(CONFIG_FILE), "{}");
});
