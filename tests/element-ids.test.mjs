// Finding RT-19 (decision D14): 57 element ids in the dialog still carried "qe-", the prefix of an
// older internal name. Every id of the dialog starts with the mod's own "zs-" now, in the source
// and on screen.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createDialogSandbox, openDialog } from "./dialog-harness.mjs";
import { modDir } from "./helpers.mjs";

const sandbox = createDialogSandbox("element-ids");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");

test("no source file of the mod names an element with the old prefix", () => {
  for (const name of fs.readdirSync(modDir()).filter((file) => file.endsWith(".js"))) {
    const source = fs.readFileSync(path.join(modDir(), name), "utf8");
    assert.deepEqual(source.match(/["'`]qe-[^"'`]*/g) ?? [], [], name);
  }
});

test("every element the dialog draws has an id that starts with zs-", async () => {
  const dialog = await openDialog(sandbox, Dialog, { agents: ["claude", "pi"] });
  try {
    const seen = new Set(dialog.ids());
    await dialog.type("fix the typo in the footer");
    for (const id of dialog.ids()) seen.add(id);
    for (const tab of ["settings", "history"]) {
      dialog.view.openDrawer(tab, dialog.cx);
      await dialog.settle();
      for (const id of dialog.ids()) seen.add(id);
    }
    assert.ok(seen.size > 40, `only ${seen.size} ids were drawn`);
    assert.deepEqual(
      [...seen].filter((id) => !String(id).startsWith("zs-")),
      [],
    );
  } finally {
    await dialog.close();
  }
});
