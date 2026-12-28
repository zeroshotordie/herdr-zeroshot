// What leaves the machine is scrubbed first, and the scrubber reads a bounded amount of text:
// Herdr stops a script after half a second, and its engine is slow at patterns (decision D31).
// So of a very long text only the start goes to the rewrite step and to cloud routing. The rest
// goes nowhere but to the agent the person starts, and the dialog says so before the launch.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog } from "./dialog-harness.mjs";
import { importMod } from "./helpers.mjs";

const core = await importMod("rewrite-core.js");
const jevCore = await importMod("jev-core.js");
const submitCore = await importMod("submit-core.js");

const sandbox = createDialogSandbox("long-text");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");

const CAP = core.SCRUB_MAX_CHARS;
const LINE = "the server log says the coupon request timed out again\n";
const LAST_WORDS = "please find out why the coupon request times out";
const longText = () => `${LINE.repeat(Math.ceil((3 * CAP) / LINE.length))}${LAST_WORDS}`;

test("the notice appears only once the text is longer than what the scrubber reads", () => {
  assert.equal(submitCore.longTextNotice(""), null);
  assert.equal(submitCore.longTextNotice("x".repeat(CAP)), null);
  assert.equal(submitCore.longTextNotice(`  ${"x".repeat(CAP)}\n`), null, "blanks around the text do not count");
  const notice = submitCore.longTextNotice("x".repeat(CAP + 1));
  assert.match(notice, /only about the first 16,000 characters go to the rewrite step and cloud routing/);
  assert.match(notice, /The rest is sent nowhere but to the agent you start\./);
});

test("the rewrite step and the cloud router are sent only the start of a very long text", () => {
  const text = longText();
  const rewrite = core.buildTranslatorUserPayload(text, {});
  const typedPart = rewrite.slice(rewrite.indexOf("User Raw Input:\n") + "User Raw Input:\n".length);
  assert.ok(typedPart.length <= CAP && typedPart.length > CAP - 2 * LINE.length);
  assert.ok(text.startsWith(typedPart));
  assert.ok(!rewrite.includes(LAST_WORDS));

  const routed = jevCore.buildJevRequestPayload(text, { rewrittenBrief: text });
  assert.ok(routed.state.entry.prompt.length <= CAP);
  assert.ok(routed.state.entry.rewritten_brief.length <= CAP);
  assert.ok(!JSON.stringify(routed.state).includes(LAST_WORDS));
});

test("the dialog shows the notice while the text is too long, and the agent still gets every word", async () => {
  const dialog = await openDialog(sandbox, Dialog, {});
  try {
    await dialog.type("a short request");
    assert.equal(dialog.find("zs-long-text-note"), null);

    await dialog.type(longText());
    assert.ok(dialog.find("zs-long-text-note"), "no notice under a very long text");
    assert.ok(dialog.screenText().includes("The rest is sent nowhere but to the agent you start."));

    await dialog.click("zs-customize-toggle");
    await dialog.click("zs-pipe-raw");
    await dialog.pressEnter();
    await dialog.advance(60000);
    await dialog.settle();
    const launches = dialog.host.commands.filter((c) => c.name === "tab.new");
    assert.equal(launches.length, 1);
    assert.ok(JSON.stringify(launches[0].args).includes(LAST_WORDS), "the end of the text did not reach the agent");
  } finally {
    await dialog.close();
  }
});
