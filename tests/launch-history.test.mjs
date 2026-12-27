import assert from "node:assert/strict";
import test from "node:test";
import { copyModBesideHost, isRewriteFolderStep, rewriteFolder } from "./helpers.mjs";

// The dispatch adapter imports the host module, which exists only inside the app.
const HOST_KEY = "__launchHistoryTestHost";
const { importCopy, remove } = copyModBesideHost(HOST_KEY);
test.after(remove);

const triage = await importCopy("triage.js");
const config = await importCopy("config.js");
const historyCore = await importCopy("history-core.js");

const MESSY_PROMPT =
  "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";
const TRANSLATED = {
  title: "Optimize checkout coupons",
  rewritten_prompt: "Profile coupon loading on checkout, fix mobile spacing, and add regression tests.",
  workstreams: [],
};
const WORK_FOLDER = "/srv/sandbox/storefront-private";

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));
const never = () => new Promise(() => {});

/**
 * In-memory stand-in for the host. Like the real one, file and process calls finish on a later
 * turn of the event loop, and closing the mod copy cancels the calls still pending: their
 * promises then stay pending for ever.
 */
function installHost({ failWrites = false, stallReads = false } = {}) {
  const files = new Map();
  const dirs = new Set();
  const launches = [];
  const toasts = [];
  let closed = false;

  const hostCall = (fn) =>
    new Promise((resolve, reject) => {
      setImmediate(() => {
        if (closed) return;
        try {
          resolve(fn());
        } catch (err) {
          reject(err);
        }
      });
    });

  const host = {
    home: "/srv/sandbox/person",
    appHome: "/srv/sandbox/app",
    platform: "linux",
    files,
    launches,
    toasts,
    closeOverlay() {
      closed = true;
    },
    run(name, args) {
      launches.push({ name, args });
      return null;
    },
    notify(spec) {
      toasts.push(spec);
      return "toast";
    },
    readTextFile(file) {
      if (stallReads) return never();
      return hostCall(() => (files.has(file) ? files.get(file) : null));
    },
    writeTextFile(file, text, expected) {
      return hostCall(() => {
        if (failWrites) throw new Error("disk is full");
        if (!dirs.has(file.slice(0, file.lastIndexOf("/")))) throw new Error("no such directory");
        if ((files.has(file) ? files.get(file) : null) !== expected) throw new Error("stale snapshot");
        files.set(file, text);
        return null;
      });
    },
    exec(bin, args = []) {
      return hostCall(() => {
        if (bin === "mkdir" || bin === "cmd") {
          dirs.add(args[args.length - 1]);
          return { code: 0, stdout: "", stderr: "" };
        }
        if (isRewriteFolderStep(bin, args))
          return { code: 0, stdout: `${rewriteFolder("/srv/sandbox/person")}\n`, stderr: "" };
        if (bin === "rmdir") return { code: 0, stdout: "", stderr: "" };
        // Any translator CLI: answer with a well-formed structured rewrite.
        return { code: 0, stdout: JSON.stringify({ structured_output: TRANSLATED }), stderr: "" };
      });
    },
  };
  globalThis[HOST_KEY] = host;
  return host;
}

function makeJob(launchMode) {
  return {
    rawPrompt: MESSY_PROMPT,
    launchMode,
    translatorEffort: "medium",
    jevEnabled: false,
    jevAvailable: false,
    spaceId: "space-1",
    spaceName: "storefront",
    folder: WORK_FOLDER,
    createNewSpace: false,
    overrideHarness: "auto",
    overrideModel: "auto",
    overrideEffort: "auto",
    focusOnLaunch: true,
    yolo: false,
    authMap: { claude: { status: "ready" } },
    attachments: [],
    hasImages: false,
  };
}

function historyLines(host) {
  const text = host.files.get(config.historyPath());
  return text ? text.split("\n").filter(Boolean) : [];
}

// Both corner-runner paths close their own overlay as soon as executeDispatch() returns: the
// translated launch, and the Raw button that skips translation.
for (const [mode, label, translated] of [
  ["translate", "translated", true],
  ["raw", "raw", false],
]) {
  test(`a ${label} launch has its history line on disk before the runner overlay can close`, async () => {
    const host = installHost();

    const res = await triage.executeDispatch(makeJob(mode), () => {}, { sleep: never });
    host.closeOverlay();
    for (let i = 0; i < 8; i++) await nextTurn();

    assert.equal(res.usedRewrite, translated);
    assert.equal(host.launches.length, 1);
    assert.equal(host.launches[0].name, "tab.new");

    const lines = historyLines(host);
    assert.equal(lines.length, 1, "the launch must be recorded before executeDispatch() returns");

    // Privacy guarantees are untouched: exactly the whitelisted keys, no prompt, title or path.
    const record = JSON.parse(lines[0]);
    assert.deepEqual(Object.keys(record).sort(), [...historyCore.ALLOWED_HISTORY_KEYS].sort());
    for (const secret of ["checkout", "coupon", TRANSLATED.title, WORK_FOLDER, "storefront", host.home]) {
      assert.equal(lines[0].includes(secret), false, `history line leaked "${secret}"`);
    }
  });
}

test("onLaunched fires the moment the tab opens, before the history line is written", async () => {
  const host = installHost();
  let seen = null;

  await triage.executeDispatch(makeJob("raw"), () => {}, {
    sleep: never,
    onLaunched: () => {
      seen = { launches: host.launches.length, recorded: historyLines(host).length };
    },
  });

  assert.deepEqual(seen, { launches: 1, recorded: 0 });
  assert.equal(historyLines(host).length, 1);
});

test("a failing history write or a throwing onLaunched never fails the launch", async () => {
  const host = installHost({ failWrites: true });

  const res = await triage.executeDispatch(makeJob("raw"), () => {}, {
    sleep: never,
    onLaunched: () => {
      throw new Error("caller bug");
    },
  });

  assert.equal(host.launches.length, 1);
  assert.equal(Boolean(res.launch), true);
  assert.equal(historyLines(host).length, 0);
  // The launch toast, then one that says the line was not saved and why.
  assert.deepEqual(
    host.toasts.map((t) => [t.level, t.body.startsWith("This launch was not saved to History")]),
    [
      ["success", false],
      ["warning", true],
    ],
  );
  assert.equal(host.toasts[1].body.includes("disk is full"), true);
});

test("a stalled history write holds the launch for one bounded wait only", async () => {
  const host = installHost({ stallReads: true });
  const waits = [];

  const res = await triage.executeDispatch(makeJob("raw"), () => {}, {
    sleep: (ms) => {
      waits.push(ms);
      return nextTurn();
    },
  });

  assert.equal(waits.length, 1);
  assert.equal(waits[0] > 0 && waits[0] <= 5000, true);
  assert.equal(host.launches.length, 1);
  assert.equal(Boolean(res.launch), true);
  assert.equal(host.toasts.length, 2);
  assert.equal(host.toasts[1].body, "This launch was not saved to History: the write did not finish in time");
});
