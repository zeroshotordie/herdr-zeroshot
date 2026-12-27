// Decision D18: the slogan "Right agent, right model, right effort" claimed what nothing measures.
// The empty box now says what the mod does, in the one sentence used everywhere.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createDialogSandbox, openDialog } from "./dialog-harness.mjs";
import { importMod, modDir } from "./helpers.mjs";

const { DISPLAY_NAME } = await importMod("brand.js");

const sandbox = createDialogSandbox("dialog-words");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");

test("the empty box says what the mod does and how to use it", async () => {
  const dialog = await openDialog(sandbox, Dialog, {});
  try {
    const [what, keys] = dialog.view.editor.placeholder.split("\n\n");
    assert.equal(what, `Type half an idea. ${DISPLAY_NAME} rewrites it into a real prompt and starts an agent on it.`);
    assert.equal(keys, "Enter launches · Shift+Enter adds a line · Paste or drop screenshots or files.");
  } finally {
    await dialog.close();
  }
});

test("the dialog's source no longer carries the old slogan", () => {
  const source = fs.readFileSync(path.join(modDir(), "main.js"), "utf8");
  assert.doesNotMatch(source, /right agent|right model|right effort|one shot\./i);
});
