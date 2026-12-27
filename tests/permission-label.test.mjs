// Decision D12 (RT-14): the mod starts an agent with the launch line Herdr has for it. When that
// line already skips permission prompts, the mod's own switch being off does not make the launch
// safe, and Settings used to say "Safe Default" all the same.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog } from "./dialog-harness.mjs";
import { importMod } from "./helpers.mjs";

const { permissionSwitchText } = await importMod("settings-core.js");

const sandbox = createDialogSandbox("permission-label");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");

const agent = (label, run) => ({ id: label.toLowerCase(), label, run });
const PLAIN = [agent("Claude Code", ["claude"]), agent("Codex", ["codex", "--no-daemon"]), agent("Pi", ["pi"])];

test("with the switch off and plain launch lines, Settings says Safe Default", () => {
  for (const agents of [PLAIN, [], null, undefined, [agent("Odd", null)], [agent("Odd", "not a list")]]) {
    assert.equal(permissionSwitchText(false, agents).label, "Safe Default");
  }
  assert.match(permissionSwitchText(false, PLAIN).note, /^Safe by default\./);
});

test("with the switch on, Settings says so whatever the launch lines hold", () => {
  assert.equal(permissionSwitchText(true, PLAIN).label, "YOLO On");
  assert.equal(
    permissionSwitchText(true, [agent("Claude Code", ["claude", "--dangerously-skip-permissions"])]).label,
    "YOLO On",
  );
});

for (const [what, run] of [
  ["Claude Code's flag", ["claude", "--dangerously-skip-permissions"]],
  ["Codex's flag", ["codex", "--dangerously-bypass-approvals-and-sandbox"]],
  ["the short flag", ["some-agent", "--yolo"]],
  ["the permission mode, as two words", ["claude", "--permission-mode", "bypassPermissions"]],
  ["the permission mode, as one word", ["claude", "--model", "sonnet", "--permission-mode=bypassPermissions"]],
]) {
  test(`a launch line that carries ${what} is named, with where it comes from`, () => {
    const text = permissionSwitchText(false, [agent("Pi", ["pi"]), agent("House Agent", run)]);
    assert.equal(text.label, "On for House Agent");
    assert.match(
      text.note,
      /^From your Herdr agent settings: the launch line of House Agent already skips permission prompts\./,
    );
    assert.match(text.note, /Turning this switch off does not change that\.$/);
  });
}

test("every agent whose launch line skips prompts is named, and no other", () => {
  const text = permissionSwitchText(false, [
    agent("Claude Code", ["claude", "--dangerously-skip-permissions"]),
    agent("Codex", ["codex"]),
    agent("House Agent", ["house", "--yolo"]),
  ]);
  assert.equal(text.label, "On for Claude Code, House Agent");
  assert.ok(!text.note.includes("Codex"));
});

test("a flag that only looks alike, or another permission mode, is not taken for the real one", () => {
  for (const run of [
    ["claude", "--dangerously-skip-permissions-not"],
    ["claude", "--permission-mode", "plan"],
    ["claude", "--permission-mode=acceptEdits"],
    ["claude", "bypassPermissions"],
    ["claude", "--name", "--yolo-branch"],
  ]) {
    assert.equal(permissionSwitchText(false, [agent("Claude Code", run)]).label, "Safe Default", run.join(" "));
  }
});

test("Settings shows the honest label for an agent that Herdr starts with its skip flag", async () => {
  const flagged = { key: "claude", name: "claude", run: ["claude", "--dangerously-skip-permissions"], installed: true };
  const dialog = await openDialog(sandbox, Dialog, { agents: [flagged, "pi"] });
  try {
    dialog.view.openDrawer("settings", dialog.cx);
    assert.equal(dialog.view.config.yolo, false);
    assert.equal(dialog.textIn("zs-toggle-yolo").trim(), "On for Claude Code");
    assert.ok(!dialog.screenText().includes("Safe Default"));
    assert.ok(
      dialog
        .screenText()
        .includes("From your Herdr agent settings: the launch line of Claude Code already skips permission prompts."),
    );
  } finally {
    await dialog.close();
  }

  const plain = await openDialog(sandbox, Dialog, { agents: ["claude", "pi"] });
  try {
    plain.view.openDrawer("settings", plain.cx);
    assert.equal(plain.textIn("zs-toggle-yolo").trim(), "Safe Default");
  } finally {
    await plain.close();
  }
});
