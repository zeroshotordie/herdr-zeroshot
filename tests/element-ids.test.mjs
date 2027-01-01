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

// What places the mod in a sidebar is a layout block, and that names no role and has no overlay.
test("a sidebar block is the small button, an overlay is the dialog, and a named role is that role", async () => {
  for (const [props, has, hasNot] of [
    [{ overlay: undefined }, "zs-trigger", "zs-launch"],
    [{ overlay: "overlay-1" }, "zs-launch", "zs-trigger"],
    [{ overlay: "overlay-1", role: "trigger" }, "zs-trigger", "zs-launch"],
    [{ overlay: undefined, role: "modal" }, "zs-launch", "zs-trigger"],
  ]) {
    const dialog = await openDialog(sandbox, Dialog, { props });
    const ids = dialog.ids();
    assert.ok(ids.includes(has) && !ids.includes(hasNot), JSON.stringify(props));
    await dialog.close();
  }
});

test("Herdr's own check, which opens no overlay, draws the dialog", async () => {
  const checked = createDialogSandbox("element-ids-check", {
    "main.js": (source) => source.replace("this.isCheck = checking();", "this.isCheck = true;"),
  });
  try {
    const { default: Checked } = await checked.importCopy("main.js");
    const dialog = await openDialog(checked, Checked, { props: { overlay: undefined } });
    assert.equal(dialog.view.isCheck, true, "the setup");
    assert.ok(dialog.ids().includes("zs-launch"));
    await dialog.close();
  } finally {
    checked.cleanup();
  }
});

test("the choice about pictures and its one-time line are on screen under these ids", async () => {
  const dialog = await openDialog(sandbox, Dialog);
  await dialog.type("the coupon box overlaps the total on small phones, fix it");
  dialog.view.addAttachments(["/srv/sandbox/shot.png"], dialog.cx);
  const ids = new Set(dialog.ids());
  dialog.view.openDrawer("settings", dialog.cx);
  for (const id of dialog.ids()) ids.add(id);
  for (const id of ["notice", "notice-off"]) assert.ok(ids.has(`zs-images-${id}`), id);
  for (const id of ["mode", "same", "any", "never"]) assert.ok(ids.has(`zs-rewrite-images-${id}`), id);
  await dialog.close();
});

test("the sidebar button shows its shortcut keycap, switches to a Draft badge when a draft waits, and folds for a narrow rail", async () => {
  const binding = [{ section: "global", keys: "cmd-i", action: "mod.open:zeroshot" }];
  const wide = await openDialog(sandbox, Dialog, {
    props: { overlay: undefined },
    host: { keys: () => binding },
  });
  try {
    assert.ok(wide.ids().every((id) => String(id).startsWith("zs-")));
    assert.ok(wide.find("zs-trigger"));
    assert.ok(wide.find("zs-trigger-key"));
    assert.equal(wide.find("zs-trigger-draft"), null);

    // Collapsing the sidebar to a rail switches to the compact icon button without text badges.
    wide.find("zs-trigger-wrap").handlers.size_change({ width: 44, height: 48 }, wide.cx);
    assert.ok(wide.find("zs-trigger"));
    assert.equal(wide.find("zs-trigger-key"), null);

    // Expanding back with a saved unsent draft shows the Draft pill instead of the keycap.
    wide.host.sharedState.set("zeroshot.draft.v1", { text: "unsent idea", attachments: [], at: Date.now() });
    wide.find("zs-trigger-wrap").handlers.size_change({ width: 240, height: 48 }, wide.cx);
    assert.ok(wide.find("zs-trigger-draft"));
    assert.equal(wide.find("zs-trigger-key"), null);
  } finally {
    await wide.close();
  }
});
