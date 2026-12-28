// Who says which folder the draft means, and when: Jev while the person types and for a moment
// after Enter, the rewrite step with two seconds to stop it, or the person with the chip.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, liveSpaces, openDialog, SANDBOX_HOME } from "./dialog-harness.mjs";
import { filesWith, HARBOR, KESTREL, learningOn, MARIGOLD, START, shellHost, storeWith } from "./fixtures/learning.mjs";
import { importMod, isRewriteFolderStep, rewriteFolder } from "./helpers.mjs";

const { JEV_QUESTIONS } = await importMod("jev-core.js");
const sandbox = createDialogSandbox("dialog-judge");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");
const jev = await sandbox.importCopy("jev.js");

const NAMES_IT = "the importer in kestrel is a mess and has no tests, can you sort it out";
const LEADS = "kestrel: bump the version";
const PLAIN = "fix the typo on the start page";
const RAW = { defaultLaunchMode: "raw", learnNoticeShown: true };
const JEV_ON = { jevEnabled: true, jevConsent: true };
const KEY_FILE = { [`${SANDBOX_HOME}/.env`]: "TYPESAFE_API_KEY=ts_abc123456\n" };

const routingAnswers = () =>
  Object.fromEntries(
    Object.entries(JEV_QUESTIONS).map(([key, q]) => {
      const first = q.type === "choice" ? Object.keys(q.criteria)[0] : null;
      if (q.type === "noul") return [key, { noul: 0.1 }];
      if (q.type === "choice") return [key, { choice: first, confidence: 0.9, probabilities: { [first]: 0.9 } }];
      return [key, { score: 0.2, confidence: 0.9, probabilities: {} }];
    }),
  );

/** Stands in for Jev. Questions about a place wait in `asked` until the test answers them. */
const realFetch = globalThis.fetch;
let asked = [];
test.beforeEach(() => {
  asked = [];
  jev.clearJevKeyCache();
  globalThis.fetch = (_url, init) => {
    const body = JSON.parse(init.body);
    const reply = (answers) => ({
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ model: "jev", answers }),
    });
    const item = body.state?.item;
    if (!item?.candidate && !item?.candidates) return Promise.resolve(reply(routingAnswers()));
    return new Promise((resolve, reject) => {
      asked.push({
        item,
        text: init.body,
        /** How likely it is that the one place asked about is meant. */
        says: (noul) => resolve(reply({ is_destination: { type: "noul", noul } })),
        picks: (choice, likely = 0.95) =>
          resolve(
            reply({
              has_single_destination: { type: "noul", noul: likely },
              which_destination: { type: "choice", choice, confidence: 0.9, probabilities: { [choice]: 0.9 } },
            }),
          ),
        fails: () => reject(new Error("no network")),
      });
    });
  };
});
test.after(() => {
  globalThis.fetch = realFetch;
});

const windows = [];
test.afterEach(async () => {
  for (const dialog of windows.splice(0)) await dialog.close();
});

async function open({
  settings = {},
  folders = [KESTREL, MARIGOLD],
  judged = null,
  shell = shellHost(),
  host = {},
} = {}) {
  const spaces = liveSpaces(
    [
      {
        id: "space-1",
        name: "sandbox",
        active: true,
        machine: null,
        folder: START,
        tabs: [{ id: "tab-1", name: "zsh" }],
      },
    ],
    { space: "space-1", tab: "tab-1" },
  );
  const rewrites = [];
  // Called as a method of the stand-in host, whose files the shell looks at.
  async function exec(bin, args = [], opts = {}) {
    if (isRewriteFolderStep(bin, args)) return { code: 0, stdout: `${rewriteFolder(SANDBOX_HOME)}\n`, stderr: "" };
    if (bin !== "claude" || !args.includes("--json-schema")) return shell.exec.call(this, bin, args, opts);
    rewrites.push(args.join(" "));
    const brief = {
      title: "Sort the importer",
      rewritten_prompt: "Sort it.",
      workstreams: [],
      destination_place: judged,
    };
    return { code: 0, stdout: JSON.stringify({ structured_output: brief }), stderr: "" };
  }
  const dialog = await openDialog(sandbox, Dialog, {
    files: { ...filesWith({ settings: learningOn({ ...RAW, ...settings }), store: storeWith(folders) }), ...KEY_FILE },
    agents: ["claude"],
    host: { exec, window: () => ({ platform: "macos" }), ...spaces.host, ...host },
  });
  windows.push(dialog);
  return { ...dialog, spaces, shell, rewrites };
}
const where = (dialog) => dialog.view.target.folder;
/** Notes the target after everything that redraws the window. */
function watchTarget(dialog) {
  const seen = [where(dialog)];
  dialog.cx.notify = () => {
    if (seen.at(-1) !== where(dialog)) seen.push(where(dialog));
  };
  return seen;
}

// ---- Jev, before Enter ----

test("Jev is asked once, after the person pauses, and only when the draft names another folder", async () => {
  const dialog = await open({ settings: JEV_ON });
  await dialog.type(PLAIN);
  await dialog.advance(2000);
  assert.equal(asked.length, 0, "no folder named, nothing asked");
  await dialog.type("the importer in kestrel");
  await dialog.advance(200);
  await dialog.type(NAMES_IT);
  await dialog.advance(399);
  assert.equal(asked.length, 0);
  await dialog.advance(1);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].item.candidate, "kestrel");
  for (const secret of [KESTREL, MARIGOLD, "marigold", SANDBOX_HOME])
    assert.ok(!asked[0].text.includes(secret), secret);
});

test("a yes moves the target once, and until then the header and the footer keep still", async () => {
  const dialog = await open({ settings: JEV_ON });
  const seen = watchTarget(dialog);
  await dialog.type(NAMES_IT);
  assert.equal(dialog.find("zs-place-chip"), null, "no chip that the answer would take away again");
  await dialog.advance(400);
  assert.equal(dialog.find("zs-place-chip"), null);
  asked[0].says(0.95);
  await dialog.settle();
  assert.deepEqual(seen, [START, KESTREL]);
  assert.match(dialog.textIn("zs-target-trigger"), /kestrel/);
  assert.equal(dialog.find("zs-place-chip"), null);

  await dialog.type(`${NAMES_IT} please`);
  await dialog.advance(400);
  asked[1].says(0.95);
  await dialog.settle();
  assert.deepEqual(seen, [START, KESTREL], "typing on does not make it jump back and forth");
});

test("a no leaves the target alone, and nothing asks the person again", async () => {
  const dialog = await open({ settings: JEV_ON });
  const seen = watchTarget(dialog);
  await dialog.type(NAMES_IT);
  await dialog.advance(400);
  asked[0].says(0.1);
  await dialog.settle();
  assert.deepEqual(seen, [START]);
  assert.equal(dialog.find("zs-place-chip"), null);
  assert.equal(dialog.find("zs-place-rewrite-hint"), null);
});

test("a folder the draft leads with moves at once; only a sure no takes it back", async () => {
  for (const [noul, target] of [
    [0.03, START],
    [0.73, KESTREL],
    [0.95, KESTREL],
  ]) {
    asked = [];
    const dialog = await open({ settings: JEV_ON });
    await dialog.type(LEADS);
    assert.equal(where(dialog), KESTREL, "the rules on this computer do not wait");
    const seen = watchTarget(dialog);
    await dialog.advance(400);
    asked[0].says(noul);
    await dialog.settle();
    assert.equal(where(dialog), target, `at ${noul}`);
    assert.equal(seen.length, target === START ? 2 : 1);
  }
});

test("a message to somebody whose name is a folder's stays where it is", async () => {
  const maya = `${SANDBOX_HOME}/work/maya`;
  const dialog = await open({ settings: JEV_ON, folders: [maya] });
  await dialog.type("maya: can you look at the footer when you are back");
  assert.equal(where(dialog), maya, "the setup: by the rules alone it would move");
  dialog.screenText();
  await dialog.pressEnter();
  asked[0].says(0.03);
  await dialog.settle();
  assert.equal(dialog.spaces.launches()[0].args.folder, START);
});

test("of several folders the one Jev picks is taken", async () => {
  const dialog = await open({ settings: JEV_ON });
  await dialog.type("the importer in kestrel broke when we changed marigold, sort out kestrel");
  await dialog.advance(400);
  assert.deepEqual(asked[0].item.candidates, ["kestrel", "marigold"]);
  asked[0].picks("c0");
  await dialog.settle();
  assert.equal(where(dialog), KESTREL);
});

test("an answer about an older draft is not used for a newer one", async () => {
  const dialog = await open({ settings: JEV_ON });
  await dialog.type(NAMES_IT);
  await dialog.advance(400);
  await dialog.type(PLAIN);
  asked[0].says(0.95);
  await dialog.settle();
  assert.equal(where(dialog), START);
});

test("the same question is not sent twice, and an answer is dropped when the folder was", async () => {
  const dialog = await open({ settings: JEV_ON });
  await dialog.type(NAMES_IT);
  await dialog.advance(400);
  asked[0].says(0.95);
  await dialog.settle();
  await dialog.type(PLAIN);
  await dialog.type(NAMES_IT);
  await dialog.advance(400);
  assert.equal(asked.length, 1);
  assert.equal(where(dialog), KESTREL);
  await dialog.click("zs-gear-btn");
  await dialog.click("zs-learn-places");
  assert.equal(where(dialog), START);
});

test("with Jev off, or no yes to it, nothing about a folder is sent", async () => {
  for (const settings of [{}, { jevEnabled: true }, { ...JEV_ON, learnPlaces: false }]) {
    const dialog = await open({ settings });
    await dialog.type(NAMES_IT);
    await dialog.advance(3000);
    assert.equal(asked.length, 0, JSON.stringify(settings));
  }
});

// ---- Jev, at Enter ----

test("Enter before the answer waits for it, and launches where it says", async () => {
  const dialog = await open({ settings: JEV_ON });
  await dialog.type(NAMES_IT);
  dialog.screenText();
  await dialog.pressEnter();
  assert.equal(asked.length, 1, "asked at once, without the pause");
  assert.match(dialog.textIn("zs-status"), /Checking the folder/);
  await dialog.pressEnter();
  assert.equal(dialog.spaces.launches().length, 0);
  await dialog.advance(300);
  asked[0].says(0.95);
  await dialog.settle();
  const launches = dialog.spaces.launches();
  assert.deepEqual([launches.length, launches[0].args.folder], [1, KESTREL]);
  assert.ok(dialog.shell.uses().includes("check"), "its folder is checked as always");
});

test("an answer to the words before the last change does not end the wait for the right one", async () => {
  const dialog = await open({ settings: JEV_ON });
  await dialog.type(NAMES_IT);
  await dialog.advance(400);
  await dialog.type(`${NAMES_IT}, but only look at it`);
  asked[0].says(0.95);
  await dialog.settle();
  assert.equal(where(dialog), START);
  assert.equal(dialog.find("zs-place-chip"), null);
  dialog.screenText();
  await dialog.pressEnter();
  assert.deepEqual([asked.length, dialog.spaces.launches().length], [2, 0]);
  asked[1].says(0.1);
  await dialog.settle();
  assert.equal(dialog.spaces.launches()[0].args.folder, START);
});

test("after 600 ms the launch goes where the screen said, and a later answer changes nothing", async () => {
  const dialog = await open({ settings: JEV_ON });
  await dialog.type(NAMES_IT);
  dialog.screenText();
  await dialog.pressEnter();
  await dialog.advance(599);
  assert.equal(dialog.spaces.launches().length, 0);
  await dialog.advance(1);
  assert.deepEqual(
    dialog.spaces.launches().map(({ args }) => args.folder),
    [START],
  );
  asked[0].says(0.95);
  await dialog.advance(100);
  assert.equal(dialog.spaces.launches().length, 1);
});

test("with no answer in 600 ms, a folder the screen had not shown yet does not count either", async () => {
  const dialog = await open({ settings: JEV_ON });
  dialog.screenText();
  await dialog.type(LEADS);
  assert.equal(where(dialog), KESTREL, "the setup: the draft moved it, and nothing was drawn since");
  await dialog.pressEnter();
  assert.equal(asked.length, 1);
  await dialog.advance(600);
  assert.deepEqual(
    dialog.spaces.launches().map(({ args }) => args.folder),
    [START],
  );
});

test("Esc while it waits takes the launch back and keeps the draft", async () => {
  const dialog = await open({ settings: JEV_ON });
  await dialog.type(NAMES_IT);
  dialog.screenText();
  await dialog.pressEnter();
  await dialog.pressKey("escape");
  asked[0].says(0.95);
  await dialog.advance(2000);
  assert.deepEqual(dialog.spaces.launches(), []);
  assert.deepEqual([dialog.view.text, dialog.view.submitting], [NAMES_IT, false]);
});

test("a dialog closed while it waits launches nothing", async () => {
  const dialog = await open({ settings: JEV_ON });
  await dialog.type(NAMES_IT);
  dialog.screenText();
  await dialog.pressEnter();
  await dialog.close();
  asked[0].says(0.95);
  await dialog.advance(2000);
  assert.deepEqual(dialog.spaces.launches(), []);
});

// ---- the chip, when nobody else can say ----

test("on Raw without Jev the footer asks, and a click opens the work there", async () => {
  const dialog = await open();
  await dialog.type(NAMES_IT);
  assert.equal(where(dialog), START);
  assert.equal(dialog.textIn("zs-place-chip").trim(), "Open in kestrel?");
  assert.equal(dialog.find("zs-place-chip").tab, 0);
  await dialog.click("zs-place-chip");
  assert.equal(where(dialog), KESTREL);
  assert.equal(dialog.find("zs-place-chip"), null);
  dialog.screenText();
  await dialog.pressEnter();
  assert.equal(dialog.spaces.launches()[0].args.folder, KESTREL);
  assert.ok(dialog.shell.uses().includes("check"), "its folder is checked too: nobody opened it today");
});

test("Enter on the chip takes the folder, and does not launch the draft past it", async () => {
  const dialog = await open();
  await dialog.type(NAMES_IT);
  let stopped = 0;
  const cx = { ...dialog.cx, stop_propagation: () => stopped++ };
  const { handlers } = dialog.find("zs-place-chip");
  handlers.key_down({ key: "a" }, cx);
  assert.deepEqual([stopped, where(dialog)], [0, START]);
  handlers.key_down({ key: "enter" }, cx);
  assert.deepEqual([stopped, where(dialog)], [1, KESTREL]);
  assert.deepEqual(dialog.spaces.launches(), []);
});

test("the chip left alone changes nothing about the launch", async () => {
  const dialog = await open();
  await dialog.type(NAMES_IT);
  dialog.screenText();
  await dialog.pressEnter();
  assert.equal(dialog.spaces.launches()[0].args.folder, START);
});

test("when Jev cannot be reached the chip is there after all", async () => {
  const dialog = await open({ settings: JEV_ON });
  await dialog.type(NAMES_IT);
  await dialog.advance(400);
  assert.equal(dialog.find("zs-place-chip"), null);
  asked[0].fails();
  await dialog.settle();
  assert.equal(dialog.textIn("zs-place-chip").trim(), "Open in kestrel?");
});

// ---- the rewrite step, and two seconds to stop it ----

const TRANSLATE = { defaultLaunchMode: "translate" };
/** Presses Enter on a draft that names a folder and opens the corner window that does the rewrite. */
async function inCorner(options = {}) {
  const dialog = await open({ settings: TRANSLATE, judged: "kestrel", ...options });
  await dialog.type(NAMES_IT);
  assert.match(dialog.textIn("zs-place-rewrite-hint"), /May open in kestrel, checked during rewrite/);
  assert.equal(dialog.find("zs-place-chip"), null);
  dialog.screenText();
  await dialog.pressEnter();
  const spec = dialog.host.overlays.find((one) => one.props.role === "runner");
  assert.ok(spec, "the rewrite runs in the corner");
  assert.deepEqual(JSON.parse(JSON.stringify(spec.props.job)), spec.props.job, "Herdr passes it on as JSON");
  await dialog.close();
  const runner = await dialog.openBeside(spec, "runner-1");
  await dialog.settle();
  return { ...dialog, runner };
}

test("the corner says where the work is about to open, and it opens there after two seconds", async () => {
  const { runner, spaces, rewrites, advance, host } = await inCorner();
  assert.equal(rewrites.length, 1);
  assert.ok(!rewrites[0].includes(KESTREL), "the rewriting agent is told no path");
  assert.match(runner.textIn("zs-runner-pill"), /Opening in kestrel…/);
  assert.match(runner.textIn("zs-runner-stay"), /Stay in sandbox/);
  await advance(1999);
  assert.deepEqual(spaces.launches(), []);
  await advance(1);
  assert.deepEqual(
    spaces.launches().map(({ name, args }) => [name, args.folder]),
    [["space.new", KESTREL]],
  );
  assert.ok(host.closedOverlays.includes("runner-1"));
});

test("Stay launches at once where the dialog was", async () => {
  const { runner, spaces, settle } = await inCorner();
  await runner.click("zs-runner-stay");
  await settle();
  assert.deepEqual(
    spaces.launches().map(({ name, args }) => [name, args.space, args.folder]),
    [["tab.new", "space-1", START]],
  );
});

test("Cancel launches nothing and keeps the draft", async () => {
  const { runner, spaces, advance, host } = await inCorner();
  await runner.click("zs-runner-cancel");
  await advance(5000);
  assert.deepEqual(spaces.launches(), []);
  assert.ok(host.closedOverlays.includes("runner-1"));
  assert.match([...host.files.values()].join("\n"), /the importer in kestrel is a mess/);
});

test("a folder that is gone, or does not answer, launches nothing anywhere, and says so (D56)", async () => {
  for (const shell of [shellHost({ gone: [KESTREL] }), shellHost({ slow: ["check"] })]) {
    const { spaces, advance, host } = await inCorner({ shell });
    await advance(5000);
    assert.deepEqual(spaces.launches(), []);
    const told = host.toasts.find((toast) => / · Not launched$/.test(toast.title));
    assert.match(told.body, /kestrel/);
    assert.ok(host.closedOverlays.includes("runner-1"));
    assert.match([...host.files.values()].join("\n"), /the importer in kestrel is a mess/, "the draft is still there");
  }
});

test("a rewrite that names no folder, or one nobody asked about, moves nothing", async () => {
  for (const judged of [null, "none", "harbor", HARBOR]) {
    const { spaces, advance } = await inCorner({ judged });
    await advance(100);
    assert.deepEqual(
      spaces.launches().map(({ args }) => args.folder),
      [START],
      String(judged),
    );
  }
});

test("Jev's no is not judged again by the rewrite", async () => {
  const dialog = await open({ settings: { ...TRANSLATE, ...JEV_ON }, judged: "kestrel" });
  await dialog.type(NAMES_IT);
  await dialog.advance(400);
  asked[0].says(0.1);
  await dialog.settle();
  assert.equal(dialog.find("zs-place-rewrite-hint"), null);
  assert.equal("placeCandidates" in dialog.view.buildJob(), false);
});

// ---- the same in the dialog itself, when no corner window can be opened ----

async function inDialog(options = {}) {
  const openOverlay = (spec) => {
    if (spec.props?.role === "runner") throw new Error("no window");
  };
  const dialog = await open({ settings: TRANSLATE, judged: "kestrel", host: { openOverlay }, ...options });
  await dialog.type(NAMES_IT);
  dialog.screenText();
  await dialog.pressEnter();
  return dialog;
}

test("in the dialog: the footer shows the move, with Stay and Cancel", async () => {
  const after = async (press) => {
    const dialog = await inDialog();
    assert.match(dialog.textIn("zs-status"), /Opening in kestrel/);
    await press(dialog);
    return dialog;
  };
  const went = await after((dialog) => dialog.advance(2000));
  assert.equal(went.spaces.launches()[0].args.folder, KESTREL);
  const stayed = await after((dialog) => dialog.click("zs-move-stay"));
  assert.equal(stayed.spaces.launches()[0].args.folder, START);
  for (const press of [(dialog) => dialog.click("zs-move-cancel"), (dialog) => dialog.pressKey("escape")]) {
    const back = await after(press);
    await back.advance(5000);
    assert.deepEqual(back.spaces.launches(), []);
    assert.deepEqual([back.view.text, back.view.submitting], [NAMES_IT, false]);
    assert.deepEqual(back.host.closedOverlays, []);
  }
});

test("in the dialog: a folder that is gone is said in the footer, and the draft stays (D56)", async () => {
  const dialog = await inDialog({ shell: shellHost({ gone: [KESTREL] }) });
  await dialog.advance(100);
  assert.deepEqual(dialog.spaces.launches(), []);
  assert.match(dialog.textIn("zs-status"), /kestrel is gone\. Not launched\./);
  assert.equal(dialog.view.text, NAMES_IT);
});
