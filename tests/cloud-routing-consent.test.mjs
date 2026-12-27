// Cloud routing sends the draft to TypeSafe while it is still being typed, so it runs only after
// the person turned it on themselves (finding RT-11, decision D9). A key found on the machine is
// not a yes, and neither is a settings file written before the question existed.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog, SANDBOX_HOME } from "./dialog-harness.mjs";
import { importMod } from "./helpers.mjs";

const configCore = await importMod("config-core.js");
const submitCore = await importMod("submit-core.js");
const channel = await importMod("channel.js");
const { CONFIG_FILENAME } = await importMod("brand.js");
const jevCore = await importMod("jev-core.js");

const sandbox = createDialogSandbox("cloud-routing-consent");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");
const config = await sandbox.importCopy("config.js");
const jev = await sandbox.importCopy("jev.js");

const KEY_FILE = { [`${SANDBOX_HOME}/.env`]: "TYPESAFE_API_KEY=ts_abc123456\n" };
const DRAFT = "the checkout page is slow and the coupon box overlaps the total on small phones";
const OLD_SETTINGS = JSON.stringify({ defaultLaunchMode: "translate", yolo: false, jevEnabled: true });

/** One answer per question, shaped like the cloud router's own. */
const honestAnswers = () =>
  Object.fromEntries(
    Object.entries(jevCore.JEV_QUESTIONS).map(([key, q]) => {
      const first = q.type === "choice" ? Object.keys(q.criteria)[0] : null;
      if (q.type === "noul") return [key, { noul: 0.1 }];
      if (q.type === "choice") return [key, { choice: first, confidence: 0.9, probabilities: { [first]: 0.9 } }];
      return [key, { score: 0.2, confidence: 0.9, probabilities: {} }];
    }),
  );

/** Counts what would have gone to the cloud router while the body runs. */
async function withRouter(body) {
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (_url, init) => {
    sent.push(String(init.body));
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ model: "jev-1.16.0", answers: honestAnswers() }),
    };
  };
  jev.clearJevKeyCache();
  try {
    await body(sent);
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
}

test("cloud routing is off in a fresh install", () => {
  assert.equal(configCore.DEFAULT_CONFIG.jevEnabled, false);
  assert.equal(configCore.DEFAULT_CONFIG.jevConsent, false);
  assert.equal(configCore.normalizeConfig({}).jevEnabled, false);
});

test("a settings file from before the question existed counts as a no", () => {
  const old = configCore.normalizeConfig(JSON.parse(OLD_SETTINGS));
  assert.deepEqual([old.jevEnabled, old.jevConsent], [false, false]);
  const saidYes = configCore.normalizeConfig({ jevEnabled: true, jevConsent: true });
  assert.deepEqual([saidYes.jevEnabled, saidYes.jevConsent], [true, true]);
  const paused = configCore.normalizeConfig({ jevEnabled: false, jevConsent: true });
  assert.deepEqual([paused.jevEnabled, paused.jevConsent], [false, true]);
  for (const odd of [
    { jevEnabled: "true", jevConsent: true },
    { jevEnabled: true, jevConsent: 1 },
    { jevEnabled: true, jevConsent: "yes" },
  ]) {
    assert.equal(configCore.normalizeConfig(odd).jevEnabled, false, JSON.stringify(odd));
  }
});

test("the gate needs the yes, the switch and a key, all three", () => {
  const key = { available: true };
  assert.equal(submitCore.cloudRoutingOn({ jevEnabled: true, jevConsent: true }, key), true);
  assert.equal(submitCore.cloudRoutingOn({ jevEnabled: true, jevConsent: false }, key), false);
  assert.equal(submitCore.cloudRoutingOn({ jevEnabled: false, jevConsent: true }, key), false);
  assert.equal(submitCore.cloudRoutingOn({ jevEnabled: true, jevConsent: true }, { available: false }), false);
  assert.equal(submitCore.cloudRoutingOn({ jevEnabled: true }, key), false);
  assert.equal(submitCore.cloudRoutingOn(null, key), false);
  assert.equal(submitCore.cloudRoutingAllowed(configCore.DEFAULT_CONFIG), false);
  assert.deepEqual(submitCore.cloudRoutingPatch(true), { jevEnabled: true, jevConsent: true });
  assert.deepEqual(submitCore.cloudRoutingPatch(false), { jevEnabled: false });
  assert.match(submitCore.CLOUD_ROUTING_NOTICE, /sent to TypeSafe as you type/);
});

test("a queued launch without the flag does not use the cloud router", () => {
  const stored = new Map();
  channel.enqueueRequest((key, value) => stored.set(key, value), { rawPrompt: "x", jevAvailable: true });
  assert.equal(stored.get(channel.REQUEST_KEY).jevEnabled, false);
  channel.enqueueRequest((key, value) => stored.set(key, value), {
    rawPrompt: "x",
    jevEnabled: true,
    jevAvailable: true,
  });
  assert.equal(stored.get(channel.REQUEST_KEY).jevEnabled, true);
});

for (const [name, files] of [
  ["a key found on the machine", KEY_FILE],
  [
    "a key plus a settings file that had it on before the question existed",
    { ...KEY_FILE, [`${SANDBOX_HOME}/.config/herdr-app/${CONFIG_FILENAME}`]: OLD_SETTINGS },
  ],
]) {
  test(`${name} never switches cloud routing on: nothing is sent while typing or at launch`, async () => {
    await withRouter(async (sent) => {
      const dialog = await openDialog(sandbox, Dialog, { files });
      assert.equal(dialog.view.jevKeyStatus.available, true, "the key was found");
      await dialog.type(DRAFT);
      await dialog.advance(5000);
      await dialog.pressEnter();
      await dialog.advance(5000);
      assert.equal(dialog.host.commands.length, 1, "the launch itself went ahead");
      assert.deepEqual(sent, []);
    });
  });
}

test("the person turns it on in Settings, next to the line that says what is sent, and only then is the draft sent", async () => {
  await withRouter(async (sent) => {
    const dialog = await openDialog(sandbox, Dialog, { files: KEY_FILE });
    assert.equal(config.configPath(), `${SANDBOX_HOME}/.config/herdr-app/${CONFIG_FILENAME}`);
    dialog.view.openDrawer("settings", dialog.cx);
    assert.ok(dialog.screenText().includes(submitCore.CLOUD_ROUTING_NOTICE));
    assert.ok(dialog.screenText().includes("Jev Paused"));

    await dialog.click("zs-toggle-jev");
    assert.ok(dialog.screenText().includes("Jev On"));
    const saved = JSON.parse(dialog.host.files.get(config.configPath()));
    assert.deepEqual([saved.jevEnabled, saved.jevConsent], [true, true]);

    dialog.view.closeDrawer(dialog.cx);
    await dialog.type(DRAFT);
    await dialog.advance(5000);
    assert.equal(sent.length, 1);
    assert.ok(sent[0].includes("coupon box"));

    dialog.view.openDrawer("settings", dialog.cx);
    await dialog.click("zs-toggle-jev");
    const paused = JSON.parse(dialog.host.files.get(config.configPath()));
    assert.deepEqual([paused.jevEnabled, paused.jevConsent], [false, true]);
    dialog.view.closeDrawer(dialog.cx);
    await dialog.type(`${DRAFT} and add tests`);
    await dialog.advance(5000);
    assert.equal(sent.length, 1, "paused means nothing more is sent");
  });
});

// ---- A yes with no key behind it ----
//
// The switch is drawn only while a key is found, so a yes whose key was gone could not be taken
// back, and it sent drafts again the day a key turned up. Now such a yes is switched off as soon
// as the dialog has looked for a key and found none: there is nothing left to take back, and a
// key that appears later meets a no. What cannot be known: a key that went and came back with the
// dialog never opened in between.

const SETTINGS = `${SANDBOX_HOME}/.config/herdr-app/${CONFIG_FILENAME}`;
const YES = JSON.stringify({ jevEnabled: true, jevConsent: true });
const LAPSED_LINE = "Jev was switched off: no TypeSafe key was found.";
const storedYes = (dialog) => {
  const stored = JSON.parse(dialog.host.files.get(SETTINGS));
  return [stored.jevEnabled, stored.jevConsent];
};
const draftsIn = (sent) => sent.filter((body) => body.includes("coupon box")).length;

test("a yes lapses once a key has been looked for and not found, and not before", () => {
  const yes = { jevEnabled: true, jevConsent: true };
  assert.equal(submitCore.cloudRoutingLapsed(yes, { checked: true, available: false }), true);
  assert.equal(submitCore.cloudRoutingLapsed(yes, { checked: true, available: true }), false);
  assert.equal(submitCore.cloudRoutingLapsed(yes, { checked: false, available: false }), false, "not looked yet");
  assert.equal(submitCore.cloudRoutingLapsed(yes, null), false);
  for (const notAYes of [{ jevEnabled: false, jevConsent: true }, { jevEnabled: true }, null]) {
    assert.equal(submitCore.cloudRoutingLapsed(notAYes, { checked: true, available: false }), false);
  }
});

test("a yes whose key is gone is switched off, and a key that turns up later meets a no", async () => {
  await withRouter(async (sent) => {
    const keyGone = await openDialog(sandbox, Dialog, { files: { [SETTINGS]: YES } });
    assert.equal(keyGone.view.jevKeyStatus.available, false);
    assert.deepEqual(storedYes(keyGone), [false, true], "switched off in the settings file, not only in this window");
    keyGone.view.openDrawer("settings", keyGone.cx);
    assert.ok(keyGone.screenText().includes(LAPSED_LINE));
    assert.ok(!keyGone.ids().includes("zs-toggle-jev"), "no yes is left to take back");
    keyGone.view.closeDrawer(keyGone.cx);
    await keyGone.type(DRAFT);
    await keyGone.advance(5000);
    await keyGone.close();
    jev.clearJevKeyCache();

    // Later a key appears in a shell file, put there for another tool. Nobody opens Settings.
    const keyBack = await openDialog(sandbox, Dialog, {
      files: {
        [SETTINGS]: keyGone.host.files.get(SETTINGS),
        [`${SANDBOX_HOME}/.zshrc`]: "export TYPESAFE_API_KEY=ts_abc123456\n",
      },
    });
    assert.equal(keyBack.view.jevKeyStatus.available, true);
    await keyBack.type(DRAFT);
    await keyBack.advance(5000);
    await keyBack.pressEnter();
    await keyBack.advance(5000);
    assert.equal(keyBack.host.commands.length, 1, "the launch itself went ahead");
    assert.deepEqual(sent, [], "nothing goes to TypeSafe on the strength of the old yes");
  });
});

test("after a lapse Jev is one switch away again, next to the line that says what is sent", async () => {
  await withRouter(async (sent) => {
    const lapsed = JSON.stringify({ jevEnabled: false, jevConsent: true });
    const dialog = await openDialog(sandbox, Dialog, { files: { [SETTINGS]: lapsed, ...KEY_FILE } });
    assert.equal(dialog.host.files.get(SETTINGS), lapsed, "with no yes stored, opening the dialog writes nothing");
    dialog.view.openDrawer("settings", dialog.cx);
    assert.ok(dialog.screenText().includes("Routing stays local until you turn Jev on."));
    assert.ok(dialog.screenText().includes(submitCore.CLOUD_ROUTING_NOTICE));
    assert.ok(!dialog.screenText().includes(LAPSED_LINE));
    await dialog.click("zs-toggle-jev");
    assert.deepEqual(storedYes(dialog), [true, true]);
    dialog.view.closeDrawer(dialog.cx);
    await dialog.type(DRAFT);
    await dialog.advance(5000);
    assert.equal(draftsIn(sent), 1);
  });
});

test("a yes with its key still there stands, until the key goes missing while the window is open", async () => {
  await withRouter(async (sent) => {
    const dialog = await openDialog(sandbox, Dialog, { files: { [SETTINGS]: YES, ...KEY_FILE } });
    assert.equal(dialog.host.files.get(SETTINGS), YES, "a standing yes is left as it is");
    await dialog.type(DRAFT);
    await dialog.advance(5000);
    assert.equal(draftsIn(sent), 1);

    // The key is taken out of the file, and the Test button looks for it afresh.
    const [keyFile, keyLine] = Object.entries(KEY_FILE)[0];
    dialog.host.files.delete(keyFile);
    dialog.view.openDrawer("settings", dialog.cx);
    await dialog.click("zs-test-jev");
    await dialog.advance(5000);
    assert.deepEqual(storedYes(dialog), [false, true]);
    assert.ok(dialog.screenText().includes(LAPSED_LINE));

    // The key is put back: the Test button finds it, and Jev stays off.
    dialog.host.files.set(keyFile, keyLine);
    await dialog.click("zs-test-jev");
    await dialog.advance(5000);
    assert.equal(dialog.view.jevKeyStatus.available, true);
    assert.ok(dialog.screenText().includes("Jev Paused"));
    assert.deepEqual(storedYes(dialog), [false, true]);
    dialog.view.closeDrawer(dialog.cx);
    await dialog.type(`${DRAFT} and add tests`);
    await dialog.advance(5000);
    assert.equal(draftsIn(sent), 1, "no draft after the lapse");
  });
});
