// Decision D29(b): every rule that decides whether a press starts a launch lives in submit-core.js,
// where a test can load it, and the dialog only acts on its answer. The first half of this file
// asks the rules directly. The second half presses the keys of the real dialog against a stand-in
// host, so a rule that is right but no longer wired in is caught too.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog, SANDBOX_HOME } from "./dialog-harness.mjs";
import { importMod } from "./helpers.mjs";
import { memoryHost } from "./mod-sandbox.mjs";

const submitCore = await importMod("submit-core.js");
const { MOD_SLUG } = await importMod("brand.js");
const { decideLaunch, hasLaunchableText, launchStillCurrent } = submitCore;

const sandbox = createDialogSandbox("launch-guards");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");

// A second copy of the mod whose launch step only writes down what the dialog hands it: the job
// and the options. That hand-over is the dialog's whole contract with the launch step.
const DISPATCHED = "__launchGuardsDispatched";
const recorded = createDialogSandbox("launch-guards-recorded", {
  "triage.js": () => `
    export function executeDispatch(job, onStage, options) {
      const call = { job, options };
      const result = new Promise((resolve, reject) => Object.assign(call, { resolve, reject }));
      globalThis.${DISPATCHED}.push(call);
      return result;
    }
  `,
});
test.after(recorded.cleanup);
const { default: RecordedDialog } = await recorded.importCopy("main.js");
const recordedConfig = await recorded.importCopy("config.js");
recorded.setHost(memoryHost());
const DRAFT_FILE = recordedConfig.draftPath();
const SAVED_DRAFT = `${JSON.stringify({ text: "an earlier draft" })}\n`;
/** Opens the dialog of the recording copy; `dispatched` fills with one entry per call into the launch step. */
async function openRecorded(options = {}) {
  const dispatched = [];
  globalThis[DISPATCHED] = dispatched;
  const dialog = await openDialog(recorded, RecordedDialog, options);
  return { dialog, dispatched };
}
const noCornerRunner = {
  openOverlay: () => {
    throw new Error("no window for the corner runner");
  },
};

const NOTHING_TYPED = "Type a task, bug, or idea before launching.";
const READY = {
  text: "fix the typo in the footer",
  noAgentsInstalled: false,
  submitting: false,
  machine: null,
  machineState: null,
  allSignedOut: false,
};
const CRISP = "fix the typo in the footer";
// One long unbroken line, so the dialog asks for a rewrite.
const MESSY =
  "so the coupon box on the checkout page sometimes eats the code and sometimes not and I think it has to do with the cart refresh or maybe the session thing we added last week not sure can you look into it and also the totals look off";
const BRIEF = {
  title: "Coupon box loses the code",
  rewritten_prompt: "Find out why the coupon box on the checkout page drops the code.",
  workstreams: [],
};

// ---- The rules ----

test("a press with text, an agent and nothing in flight starts a launch", () => {
  assert.equal(decideLaunch(READY).go, true);
});

test("with no agent installed a press does nothing and says nothing", () => {
  assert.deepEqual(decideLaunch({ ...READY, noAgentsInstalled: true }), { go: false, error: null });
  assert.deepEqual(decideLaunch({ ...READY, noAgentsInstalled: true }, { forceRaw: true }), { go: false, error: null });
  assert.deepEqual(decideLaunch({ ...READY, noAgentsInstalled: true, text: "" }), { go: false, error: null });
});

test("Enter while a launch is on its way does nothing and says nothing", () => {
  assert.deepEqual(decideLaunch({ ...READY, submitting: true }), { go: false, error: null });
});

test('"Launch Raw Now" goes ahead while a launch is on its way', () => {
  assert.equal(decideLaunch({ ...READY, submitting: true }, { forceRaw: true }).go, true);
});

// Decision D105: the text of a press of Save is being written away.
test("while a draft is being saved no press launches it as well", () => {
  for (const how of [{}, { forceRaw: true }]) {
    assert.deepEqual(decideLaunch({ ...READY, saving: true }, how), { go: false, error: null });
    assert.deepEqual(decideLaunch({ ...READY, saving: true, text: "" }, how), { go: false, error: null });
    assert.equal(decideLaunch({ ...READY, saving: false }, how).go, true);
  }
});

// Decision D25 (RT-26): every launch carries an id made in the dialog, and the launch step opens
// one tab per id.
test('a new launch gets a new id, and "Launch Raw Now" keeps the id of the launch it overtakes', () => {
  let made = 0;
  const newJobId = () => `id-${++made}`;
  assert.deepEqual(decideLaunch(READY, {}, newJobId), { go: true, jobId: "id-1" });
  assert.deepEqual(
    decideLaunch({ ...READY, jobId: "id-1" }, {}, newJobId),
    { go: true, jobId: "id-2" },
    "the launch before this one is over",
  );
  assert.deepEqual(decideLaunch({ ...READY, submitting: true, jobId: "id-2" }, { forceRaw: true }, newJobId), {
    go: true,
    jobId: "id-2",
  });
  assert.equal(made, 2);
});

// Decision D14: one of the two known items, no lock on "Launch Raw Now".
test('"Launch Raw Now" again while its raw launch is on its way does nothing', () => {
  const overtaking = { ...READY, submitting: true, jobId: "id-1", rawInFlight: false };
  assert.equal(decideLaunch(overtaking, { forceRaw: true }).go, true);
  assert.deepEqual(decideLaunch({ ...overtaking, rawInFlight: true }, { forceRaw: true }), { go: false, error: null });
  // Not on its way any more (it failed): the next press is a new launch.
  assert.equal(decideLaunch({ ...overtaking, submitting: false, rawInFlight: true }, { forceRaw: true }).go, true);
});

test("a press with no text is refused with the line to show", () => {
  for (const text of ["", " ", "\n\n", " \t \r\n ", null, undefined]) {
    assert.deepEqual(decideLaunch({ ...READY, text }), { go: false, error: NOTHING_TYPED }, JSON.stringify(text));
  }
});

// Decision D11 (RT-13): a press on text with nothing to act on used to start a paid session.
const ZERO_WIDTH = ["\u200B", "\u200C", "\u200D", "\u2060", "\uFEFF", "\u00AD", "\u180E"];
const NOTHING_TO_ACT_ON = [
  ...ZERO_WIDTH,
  ZERO_WIDTH.join(""),
  ` ${ZERO_WIDTH.join(" ")} `,
  "--",
  "- - -",
  "...",
  "?!",
  "\u2014",
  "\u{1F642}",
  "\u0301",
];
const SOMETHING_TO_ACT_ON = [
  "a",
  "7",
  "\u65E5\u672C\u8A9E",
  "\u00E9",
  "\u0663",
  `x${ZERO_WIDTH[0]}`,
  `${ZERO_WIDTH.join("")}fix it`,
  "fix #12",
  "-p",
  "--help",
];

test("text is something to act on only when it holds a letter or a digit", () => {
  for (const text of ["", " \n\t", null, undefined, ...NOTHING_TO_ACT_ON]) {
    assert.equal(hasLaunchableText(text), false, `launchable: ${JSON.stringify(text)}`);
  }
  for (const text of SOMETHING_TO_ACT_ON)
    assert.equal(hasLaunchableText(text), true, `not launchable: ${JSON.stringify(text)}`);
});

test("a press on text with no letter and no digit is refused like a press on no text", () => {
  for (const text of NOTHING_TO_ACT_ON) {
    assert.deepEqual(decideLaunch({ ...READY, text }), { go: false, error: NOTHING_TYPED }, JSON.stringify(text));
    assert.deepEqual(decideLaunch({ ...READY, text, submitting: true }, { forceRaw: true }), {
      go: false,
      error: NOTHING_TYPED,
    });
  }
  for (const text of SOMETHING_TO_ACT_ON) assert.equal(decideLaunch({ ...READY, text }).go, true, JSON.stringify(text));
});

test("a target machine that cannot be reached is refused, with what to do", () => {
  assert.deepEqual(decideLaunch({ ...READY, machine: "workshop", machineState: "connecting" }), {
    go: false,
    error: "@workshop is still connecting. Wait a moment or switch target.",
  });
  for (const machineState of ["offline", "unavailable"]) {
    assert.deepEqual(decideLaunch({ ...READY, machine: "workshop", machineState }), {
      go: false,
      error: "@workshop is offline. Pick a local space or check Settings > Machines.",
    });
  }
});

test("every agent signed out is refused, with what to do", () => {
  const refusal = decideLaunch({ ...READY, allSignedOut: true });
  assert.equal(refusal.go, false);
  assert.match(refusal.error, /^Sign in to at least one agent/);
});

test("the answer of a launch counts only while it is the newest launch of an open dialog", () => {
  assert.equal(launchStillCurrent(3, { activeSubmitSeq: 3, closed: false }), true);
  assert.equal(launchStillCurrent(2, { activeSubmitSeq: 3, closed: false }), false);
  assert.equal(launchStillCurrent(3, { activeSubmitSeq: 3, closed: true }), false);
});

// ---- The dialog, wired to the rules ----

const tabsOpened = (dialog) => dialog.host.commands.filter((c) => c.name === "tab.new" || c.name === "space.new");

/** A host with no corner runner window, so the rewrite runs inside the dialog, and a rewrite CLI that answers when told to. */
function inlineRewrite() {
  let answer;
  const rewrite = new Promise((resolve) => (answer = resolve));
  return {
    host: {
      openOverlay: () => {
        throw new Error("no window for the corner runner");
      },
      exec: async (bin, args = []) => {
        // The launch step first makes the folder the rewrite CLI starts in, and takes the answer
        // only as a folder inside the account's private base.
        if (bin === "mktemp" || (bin === "sh" && String(args.at(-1)).includes("rewrite."))) {
          return { code: 0, stdout: `${SANDBOX_HOME}/.${MOD_SLUG}-rewrite/rewrite.000000000001\n`, stderr: "" };
        }
        if (bin === "claude" && args[0] === "auth") return { code: 0, stdout: "Logged in", stderr: "" };
        if (bin === "claude" && args.includes("--print")) return rewrite;
        return { code: 1, stdout: "", stderr: "" };
      },
    },
    answerRewrite: () => answer({ code: 0, stdout: JSON.stringify({ structured_output: BRIEF }), stderr: "" }),
  };
}

test("Enter twice in a row launches once", async () => {
  const dialog = await openDialog(sandbox, Dialog, {});
  try {
    await dialog.type(CRISP);
    dialog.view.submit(dialog.cx);
    dialog.view.submit(dialog.cx);
    await dialog.advance(60000);
    assert.equal(tabsOpened(dialog).length, 1);
  } finally {
    await dialog.close();
  }
});

test("Enter on blank text launches nothing and shows why", async () => {
  const dialog = await openDialog(sandbox, Dialog, {});
  try {
    await dialog.type("  \n\t ");
    await dialog.pressEnter();
    await dialog.advance(60000);
    assert.equal(tabsOpened(dialog).length, 0);
    assert.equal(dialog.host.overlays.length, 0);
    assert.ok(dialog.screenText().includes(NOTHING_TYPED));
  } finally {
    await dialog.close();
  }
});

test("Enter on zero-width characters or punctuation alone launches nothing and shows why", async () => {
  for (const text of [ZERO_WIDTH.join(""), `${ZERO_WIDTH[0]} ${ZERO_WIDTH[4]}`, "--", "?!"]) {
    const dialog = await openDialog(sandbox, Dialog, {});
    try {
      await dialog.type(text);
      await dialog.pressEnter();
      await dialog.advance(60000);
      assert.equal(tabsOpened(dialog).length, 0, `launched on ${JSON.stringify(text)}`);
      assert.equal(dialog.host.overlays.length, 0);
      assert.ok(dialog.screenText().includes(NOTHING_TYPED));
    } finally {
      await dialog.close();
    }
  }
});

test("with no agent installed nothing is launched, by Enter or by any other way into the launch code", async () => {
  const dialog = await openDialog(sandbox, Dialog, { agents: [] });
  try {
    assert.equal(dialog.view.noAgentsInstalled, true);
    await dialog.type(CRISP);
    await dialog.pressEnter();
    dialog.view.submit(dialog.cx);
    dialog.view.submit(dialog.cx, { forceRaw: true });
    await dialog.advance(60000);
    assert.equal(tabsOpened(dialog).length, 0);
    assert.equal(dialog.host.overlays.length, 0);
  } finally {
    await dialog.close();
  }
});

test('a rewrite overtaken by "Launch Raw Now" does not, on finishing, clear the draft or close the dialog of the launch that took its place', async () => {
  const { host, answerRewrite } = inlineRewrite();
  let rawLaunchFails = true;
  const dialog = await openDialog(sandbox, Dialog, {
    host: {
      ...host,
      run: (name, args) => {
        if (rawLaunchFails) {
          rawLaunchFails = false;
          throw new Error("the tab could not be opened");
        }
        dialog.host.commands.push({ name, args });
      },
    },
  });
  try {
    await dialog.type(MESSY);
    await dialog.pressEnter();
    assert.ok(dialog.find("zs-launch-raw-now"), "the rewrite is not running inside the dialog");

    await dialog.click("zs-launch-raw-now");
    await dialog.advance(1000);
    assert.ok(dialog.screenText().includes("the tab could not be opened"), "the failed raw launch is not shown");
    assert.equal(dialog.view.text, MESSY);

    answerRewrite();
    await dialog.advance(60000);
    assert.equal(dialog.view.text, MESSY, "the draft of the failed launch was cleared by the overtaken one");
    assert.equal(dialog.host.closedOverlays.length, 0, "the dialog was closed by the overtaken launch");
    assert.ok(dialog.screenText().includes("the tab could not be opened"));
  } finally {
    await dialog.close();
  }
});

// ---- What the dialog hands to the launch step ----

test("every launch is handed over with its own id, a non-empty string", async () => {
  const ids = [];
  for (const text of [CRISP, CRISP, MESSY]) {
    const { dialog, dispatched } = await openRecorded({ host: noCornerRunner });
    try {
      await dialog.type(text);
      await dialog.pressEnter();
      assert.equal(dispatched.length, 1);
      ids.push(dispatched[0].job.id);
    } finally {
      await dialog.close();
    }
  }
  for (const id of ids) assert.ok(typeof id === "string" && id.length >= 8, `not an id: ${JSON.stringify(id)}`);
  assert.equal(new Set(ids).size, 3);
});

test("the corner runner is handed the job with its id, and Enter again before the dialog is gone opens no second runner", async () => {
  const { dialog, dispatched } = await openRecorded();
  try {
    await dialog.type(MESSY);
    dialog.view.submit(dialog.cx);
    dialog.view.submit(dialog.cx);
    await dialog.pressEnter();
    assert.equal(dialog.host.overlays.length, 1, "a second corner runner was opened for the same text");
    assert.equal(dispatched.length, 0, "the dialog launched beside its own corner runner");
    const { job } = dialog.host.overlays[0].props;
    assert.ok(typeof job.id === "string" && job.id.length >= 8);
    assert.equal(job.launchMode, "translate");
  } finally {
    await dialog.close();
  }
});

test('"Launch Raw Now" in the dialog hands over the same id again, as a raw launch', async () => {
  const { dialog, dispatched } = await openRecorded({ host: noCornerRunner });
  try {
    await dialog.type(MESSY);
    await dialog.pressEnter();
    await dialog.click("zs-launch-raw-now");
    assert.deepEqual(
      dispatched.map((call) => call.job.launchMode),
      ["translate", "raw"],
    );
    assert.ok(typeof dispatched[0].job.id === "string" && dispatched[0].job.id.length >= 8);
    assert.equal(dispatched[1].job.id, dispatched[0].job.id);
  } finally {
    await dialog.close();
  }
});

test('"Raw" in the corner runner hands over the same id again, as a raw launch', async () => {
  const job = { id: "job-of-the-corner-runner", rawPrompt: MESSY, launchMode: "translate" };
  const { dialog: runner, dispatched } = await openRecorded({ props: { role: "runner", jobId: "runner-1", job } });
  try {
    assert.deepEqual(
      dispatched.map((call) => [call.job.id, call.job.launchMode]),
      [[job.id, "translate"]],
    );
    await runner.click("zs-runner-raw");
    assert.deepEqual(
      dispatched.map((call) => [call.job.id, call.job.launchMode]),
      [
        [job.id, "translate"],
        [job.id, "raw"],
      ],
    );
  } finally {
    await runner.close();
  }
});

test('"Launch Raw Now" pressed twice hands over one raw launch, and tells the launch it overtook to stop', async () => {
  const { dialog, dispatched } = await openRecorded({ host: noCornerRunner });
  try {
    await dialog.type(MESSY);
    await dialog.pressEnter();
    assert.equal(dispatched[0].options.isCancelled(), false);

    await dialog.click("zs-launch-raw-now");
    await dialog.click("zs-launch-raw-now");
    dialog.view.submit(dialog.cx, { forceRaw: true });
    assert.deepEqual(
      dispatched.map((call) => call.job.launchMode),
      ["translate", "raw"],
    );
    assert.equal(dispatched[0].options.isCancelled(), true, "the overtaken launch may still open its own tab");
    assert.equal(dispatched[1].options.isCancelled(), false);
  } finally {
    await dialog.close();
  }
});

test("a raw launch that is itself on its way cannot be sent again", async () => {
  const { dialog, dispatched } = await openRecorded({ host: noCornerRunner });
  try {
    await dialog.type(CRISP);
    await dialog.click("zs-customize-toggle");
    await dialog.click("zs-pipe-raw");
    await dialog.pressEnter();
    await dialog.click("zs-launch-raw-now");
    assert.deepEqual(
      dispatched.map((call) => call.job.launchMode),
      ["raw"],
    );
  } finally {
    await dialog.close();
  }
});

test("after a raw launch that failed, Enter starts a new launch with a new id, and it can be overtaken again", async () => {
  const { dialog, dispatched } = await openRecorded({ host: noCornerRunner });
  try {
    await dialog.type(MESSY);
    await dialog.pressEnter();
    await dialog.click("zs-launch-raw-now");
    dispatched[1].reject(new Error("the tab could not be opened"));
    await dialog.settle();
    assert.ok(dialog.screenText().includes("the tab could not be opened"));

    await dialog.pressEnter();
    assert.equal(dispatched.length, 3);
    assert.notEqual(dispatched[2].job.id, dispatched[0].job.id);
    await dialog.click("zs-launch-raw-now");
    assert.deepEqual(
      dispatched.slice(2).map((call) => [call.job.id, call.job.launchMode]),
      [
        [dispatched[2].job.id, "translate"],
        [dispatched[2].job.id, "raw"],
      ],
    );
  } finally {
    await dialog.close();
  }
});

// Decision D14: the other known item, the draft clear that was not waited for. Closing a window
// cancels its pending file calls, so a clear still on its way when the window closed could be
// lost, and the text just launched came back the next time the dialog opened.
test("after a launch the saved draft is cleared before the dialog closes", async () => {
  const draftWhenClosed = [];
  const { dialog, dispatched } = await openRecorded({
    files: { [DRAFT_FILE]: SAVED_DRAFT },
    host: { ...noCornerRunner, closeOverlay: () => draftWhenClosed.push(dialog.host.files.get(DRAFT_FILE)) },
  });
  try {
    await dialog.type(CRISP);
    await dialog.advance(1000);
    assert.ok(dialog.host.files.get(DRAFT_FILE).includes(CRISP), "the draft was not saved while typing");
    await dialog.pressEnter();
    dispatched[0].resolve({});
    await dialog.advance(100);
    assert.deepEqual(draftWhenClosed, [""]);
    assert.equal(dialog.view.text, "");
  } finally {
    await dialog.close();
  }
});

for (const [name, press] of [
  ["its own launch", async (_runner, dispatched) => dispatched[0].resolve({})],
  [
    "its raw launch",
    async (runner, dispatched) => {
      await runner.click("zs-runner-raw");
      dispatched[1].resolve({});
    },
  ],
]) {
  test(`the corner runner clears the saved draft before it closes after ${name}`, async () => {
    const draftWhenClosed = [];
    const job = { id: "job-of-the-corner-runner", rawPrompt: MESSY, launchMode: "translate" };
    const { dialog: runner, dispatched } = await openRecorded({
      props: { role: "runner", jobId: "runner-1", job },
      files: { [DRAFT_FILE]: SAVED_DRAFT },
      host: { closeOverlay: () => draftWhenClosed.push(runner.host.files.get(DRAFT_FILE)) },
    });
    try {
      await press(runner, dispatched);
      await runner.advance(100);
      assert.deepEqual(draftWhenClosed, [""]);
    } finally {
      await runner.close();
    }
  });
}

test("a host that never finishes clearing the draft does not keep the dialog or the corner runner open", async () => {
  // Only the first clear after the launch hangs, so closing the window at the end is not held up.
  const stuckHost = (window) => {
    const stuck = {
      hangsNext: false,
      writeTextFile: async (file, text) => {
        if (file === DRAFT_FILE && text === "" && stuck.hangsNext) {
          stuck.hangsNext = false;
          return new Promise(() => {});
        }
        window().host.files.set(file, text);
      },
    };
    return stuck;
  };

  const dialogHost = stuckHost(() => dialog);
  const { dialog, dispatched } = await openRecorded({
    host: { ...noCornerRunner, writeTextFile: dialogHost.writeTextFile },
  });
  try {
    await dialog.type(CRISP);
    await dialog.advance(1000);
    assert.ok(dialog.host.files.get(DRAFT_FILE).includes(CRISP), "the draft was not saved while typing");
    await dialog.pressEnter();
    dialogHost.hangsNext = true;
    dispatched[0].resolve({});
    await dialog.advance(100);
    assert.equal(dialog.host.closedOverlays.length, 0, "the dialog did not wait for the clear at all");
    await dialog.advance(5000);
    assert.equal(dialog.host.closedOverlays.length, 1);
  } finally {
    await dialog.close();
  }

  const runnerHost = stuckHost(() => runner);
  const job = { id: "job-of-the-corner-runner", rawPrompt: MESSY, launchMode: "translate" };
  const { dialog: runner, dispatched: fromRunner } = await openRecorded({
    props: { role: "runner", jobId: "runner-1", job },
    files: { [DRAFT_FILE]: SAVED_DRAFT },
    host: { writeTextFile: runnerHost.writeTextFile },
  });
  try {
    runnerHost.hangsNext = true;
    fromRunner[0].resolve({});
    await runner.advance(100);
    assert.equal(runner.host.closedOverlays.length, 0, "the corner runner did not wait for the clear at all");
    await runner.advance(5000);
    assert.equal(runner.host.closedOverlays.length, 1);
  } finally {
    await runner.close();
  }
});
