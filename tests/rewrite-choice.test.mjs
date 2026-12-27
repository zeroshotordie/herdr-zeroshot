// Decisions D34 and D35: the person may choose in Settings who does the rewrite step. The choice
// applies whatever agent is picked for the task. Only the CLIs on the one list the catalog exports
// are offered, and a saved choice that names any other agent counts as no choice from the moment
// the settings load.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog, SANDBOX_HOME } from "./dialog-harness.mjs";
import { importMod } from "./helpers.mjs";

const catalog = await importMod("catalog.js");
const configCore = await importMod("config-core.js");
const settingsCore = await importMod("settings-core.js");
const { CONFIG_FILENAME } = await importMod("brand.js");

const sandbox = createDialogSandbox("rewrite-choice");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");

const SETTINGS_FILE = `${SANDBOX_HOME}/.config/herdr-app/${CONFIG_FILENAME}`;
const EVERY_AGENT = catalog.BUILTIN_HARNESSES.map((h) => h.id);
const MAY_REWRITE = catalog.REWRITE_AGENT_IDS;
const MAY_NOT_REWRITE = EVERY_AGENT.filter((id) => !MAY_REWRITE.includes(id));
const PICK = "zs-slot-pick-translator-";
// One long unbroken line, so the dialog asks for a rewrite.
const MESSY =
  "so the coupon box on the checkout page sometimes eats the code and sometimes not and I think it has to do with the cart refresh or maybe the session thing we added last week not sure can you look into it and also the totals look off";

const loaded = (translator, rest = {}) =>
  configCore.normalizeConfig({ ...rest, slots: { translator } }).slots.translator;
const picksOnScreen = (dialog) => dialog.ids().filter((id) => id.startsWith(PICK));
const agentOf = (pickId) => pickId.slice(PICK.length).split(":")[0];
const rewriteRow = (dialog) => dialog.textIn("zs-slot-translator").replace(/\s+/g, " ").trim();

test("today the rewrite step runs on Claude Code and Pi, and on no other agent", () => {
  assert.deepEqual(MAY_REWRITE, ["claude", "pi"]);
  assert.deepEqual(MAY_NOT_REWRITE, ["antigravity", "codex", "opencode"]);
});

test("a saved choice that names an agent off the list loads as no choice", () => {
  for (const id of MAY_NOT_REWRITE) assert.equal(loaded(`${id}:some-model`), "auto", id);
  for (const saved of [
    "gemini:gemini-4-neon",
    "agy:some-model",
    "openai-codex:gpt-5.4",
    "Codex:GPT-5.4",
    " codex : gpt-5.4 ",
    "made-up-agent:some-model",
  ]) {
    assert.equal(loaded(saved), "auto", saved);
  }
  assert.equal(loaded("gpt-5.4"), "auto", "a model id alone names its agent too");
  assert.equal(loaded("house-model", { extraModels: [{ id: "house-model", harness: "codex" }] }), "auto");
});

test("a saved choice that names an agent on the list is kept as saved, and so is no choice", () => {
  for (const id of MAY_REWRITE) assert.equal(loaded(`${id}:some-model`), `${id}:some-model`);
  assert.equal(loaded("claude-code:opus"), "claude-code:opus");
  assert.equal(loaded("opus"), "opus");
  assert.equal(loaded("house-model", { extraModels: [{ id: "house-model", harness: "pi" }] }), "house-model");
  assert.equal(loaded("auto"), "auto");
  assert.equal(configCore.normalizeConfig({}).slots.translator, "auto");
  // Pi's models are read from the machine after the settings load, so an id the catalog does not
  // know yet is left for the launch step to judge.
  assert.equal(loaded("model-found-later"), "model-found-later");
});

test("only the rewrite choice is narrowed: the model slots keep any agent", () => {
  const slots = configCore.normalizeConfig({
    slots: { deep: "codex:gpt-5.4", balanced: "antigravity:some-model", fast: "opencode:opencode-default" },
  }).slots;
  assert.deepEqual(
    [slots.deep, slots.balanced, slots.fast],
    ["codex:gpt-5.4", "antigravity:some-model", "opencode:opencode-default"],
  );
});

test("the choices are the picked agent, then models of the agents on the list, each under its agent's name", () => {
  const offered = [
    { value: "auto", label: "Auto (Best fit)" },
    { value: "claude:opus", label: "Claude Opus", harness: "claude" },
    { value: "antigravity:some-model", label: "Some Model", harness: "antigravity" },
    { value: "codex:gpt-5.4", label: "Codex GPT-5.4", harness: "codex" },
    { value: "pi:pi-default", label: "Pi (CLI Default)", harness: "pi" },
    { value: "pi:maker/some-model", label: "maker: some-model", harness: "pi" },
    { value: "opencode:opencode-default", label: "OpenCode (CLI Default)", harness: "opencode" },
    { value: "made-up-agent:some-model", label: "Some Model", harness: "made-up-agent" },
  ];
  assert.deepEqual(
    settingsCore.rewriteChoices(offered, null).map((choice) => [choice.value, choice.label]),
    [
      ["auto", "Same as the agent"],
      ["claude:opus", "Claude Code · Claude Opus"],
      ["pi:pi-default", "Pi (CLI Default)"],
      ["pi:maker/some-model", "Pi · maker: some-model"],
    ],
  );
});

test("Settings asks who does the rewrite, offers only agents on the list, and saves the choice for the launch step", async () => {
  const dialog = await openDialog(sandbox, Dialog, { agents: EVERY_AGENT });
  try {
    dialog.view.openDrawer("settings", dialog.cx);
    assert.equal(rewriteRow(dialog), "Who does the rewrite Same as the agent");

    await dialog.click("zs-slot-open-translator");
    const picks = picksOnScreen(dialog);
    assert.equal(picks[0], `${PICK}auto`);
    assert.equal(dialog.textIn(picks[0]), "Same as the agent");
    assert.deepEqual([...new Set(picks.slice(1).map(agentOf))].sort(), [...MAY_REWRITE].sort());
    for (const pick of picks.slice(1)) {
      const agentName = catalog.harnessById(agentOf(pick)).label;
      assert.ok(dialog.textIn(pick).startsWith(agentName), `${dialog.textIn(pick)} does not start with ${agentName}`);
    }
    const shown = picks.map((pick) => dialog.textIn(pick)).join("\n");
    for (const id of MAY_NOT_REWRITE)
      assert.ok(!shown.includes(catalog.harnessById(id).short), `${id} is offered: ${shown}`);

    const claudeOpus = `${PICK}claude:opus`;
    await dialog.click(claudeOpus);
    assert.equal(JSON.parse(dialog.host.files.get(SETTINGS_FILE)).slots.translator, "claude:opus");
    assert.equal(rewriteRow(dialog), "Who does the rewrite Claude Code · Claude Opus");
    assert.equal(dialog.view.buildJob(false).slots.translator, "claude:opus");
  } finally {
    await dialog.close();
  }
});

test("a settings file that names Codex for the rewrite opens as Same as the agent", async () => {
  const files = { [SETTINGS_FILE]: JSON.stringify({ slots: { translator: "codex:gpt-5.4", deep: "codex:gpt-5.4" } }) };
  const dialog = await openDialog(sandbox, Dialog, { agents: EVERY_AGENT, files });
  try {
    assert.equal(dialog.view.config.slots.translator, "auto");
    assert.equal(dialog.view.config.slots.deep, "codex:gpt-5.4");
    dialog.view.openDrawer("settings", dialog.cx);
    assert.equal(rewriteRow(dialog), "Who does the rewrite Same as the agent");
    assert.equal(dialog.view.buildJob(false).slots.translator, "auto");
  } finally {
    await dialog.close();
  }
});

test("one more id on the catalog's list brings that agent back, in Settings and on load", async () => {
  const listLine = 'export const REWRITE_AGENT_IDS = ["claude", "pi"];';
  const withCodex = createDialogSandbox("rewrite-choice-codex", {
    "catalog.js": (source) => source.replace(listLine, 'export const REWRITE_AGENT_IDS = ["claude", "pi", "codex"];'),
  });
  try {
    const editedConfigCore = await withCodex.importCopy("config-core.js");
    assert.equal(
      editedConfigCore.normalizeConfig({ slots: { translator: "codex:gpt-5.4" } }).slots.translator,
      "codex:gpt-5.4",
    );
    assert.equal(
      editedConfigCore.normalizeConfig({ slots: { translator: "antigravity:some-model" } }).slots.translator,
      "auto",
    );

    const { default: EditedDialog } = await withCodex.importCopy("main.js");
    const dialog = await openDialog(withCodex, EditedDialog, { agents: EVERY_AGENT });
    try {
      dialog.view.openDrawer("settings", dialog.cx);
      await dialog.click("zs-slot-open-translator");
      assert.deepEqual([...new Set(picksOnScreen(dialog).slice(1).map(agentOf))].sort(), ["claude", "codex", "pi"]);
    } finally {
      await dialog.close();
    }
  } finally {
    withCodex.cleanup();
  }
});

// The launch step decides whether a rewrite is possible and tells the person why not. The dialog
// used to decide it first and quietly sent "Raw" instead, so that reason was never shown.
test("with only an agent that cannot rewrite, the launch still carries the mode the person chose", async () => {
  const dialog = await openDialog(sandbox, Dialog, { agents: ["opencode"] });
  try {
    await dialog.type(MESSY);
    await dialog.pressEnter();
    assert.equal(dialog.host.overlays.length, 1, "the launch was not handed to the corner runner");
    assert.equal(dialog.host.overlays[0].props.job.launchMode, "translate");
    assert.equal(dialog.host.overlays[0].props.job.overrideHarness, "auto");
  } finally {
    await dialog.close();
  }
});
