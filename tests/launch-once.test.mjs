import assert from "node:assert/strict";
import test from "node:test";
import { copyModBesideHost, importMod, isRewriteFolderStep, rememberedFiles, rewriteFolder } from "./helpers.mjs";

// RT-26 (decision D25), the launch half. Every submission carries an id made in the dialog, and
// one id opens one tab however many times it reaches the dispatch code. The id is claimed at the
// launch call and nowhere earlier, because "Launch Raw Now" sends the same job a second time.

const HOST_KEY = "__launchOnceTestHost";
const { importCopy, remove } = copyModBesideHost(HOST_KEY);
test.after(remove);

const triage = await importCopy("triage.js");
const catalog = await importMod("catalog.js");

const MESSY_PROMPT =
  "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";
const BRIEF = {
  title: "Optimize checkout coupons",
  rewritten_prompt: "Profile coupon loading on checkout.",
  workstreams: [],
};
const never = () => new Promise(() => {});

/** `translator` answers for the rewrite CLI; `launch` can make the launch call itself fail. */
function installHost({ translator = null, launch = null } = {}) {
  const { files, ...fileCalls } = rememberedFiles();
  // The History file is the only one a launch writes, one line for each launch.
  const historyLines = () => [...files.values()].join("\n").split("\n").filter(Boolean).length;
  const host = { launches: [], toasts: [], historyLines };
  globalThis[HOST_KEY] = {
    home: "/srv/sandbox/person",
    appHome: "/srv/sandbox/app",
    platform: "linux",
    run: (name, args) => {
      if (launch) launch();
      host.launches.push({ name, args });
    },
    notify: (toast) => host.toasts.push(toast),
    ...fileCalls,
    async exec(bin, args) {
      if (isRewriteFolderStep(bin, args))
        return { code: 0, stdout: `${rewriteFolder("/srv/sandbox/person")}\n`, stderr: "" };
      if (bin === "claude")
        return translator
          ? translator()
          : { code: 0, stdout: JSON.stringify({ structured_output: BRIEF }), stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
  };
  return host;
}

let made = 0;
const freshId = () => `job-${++made}-of-launch-once`;
const job = (extra = {}) => ({
  rawPrompt: MESSY_PROMPT,
  launchMode: "raw",
  spaceId: "space-1",
  folder: "/srv/sandbox/storefront",
  jevEnabled: false,
  jevAvailable: false,
  availableHarnesses: catalog.resolveAvailableHarnesses([
    { key: "claude", name: "claude", run: ["claude"], installed: true },
  ]),
  authMap: { claude: { status: "ready" } },
  ...extra,
});
const dispatch = (j, opts = {}) => triage.executeDispatch(j, () => {}, { sleep: never, ...opts });
/** Waits for the rewrite CLI to be asked. A launch that never asks it fails here, where it would wait for ever. */
async function untilAsked(isAsked) {
  for (let turn = 0; !isAsked(); turn += 1) {
    assert.equal(turn < 1000, true, "the rewrite CLI was never asked");
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("one job sent twice at the same moment opens one tab, with one toast and one History line", async () => {
  const host = installHost();
  const same = job({ id: freshId() });

  const results = await Promise.all([dispatch(same), dispatch(same)]);

  assert.equal(host.launches.length, 1);
  assert.equal(host.toasts.length, 1);
  assert.equal(host.historyLines(), 1);
  assert.deepEqual(results.map((r) => Boolean(r.launch)).sort(), [false, true]);
  assert.equal(results.find((r) => !r.launch).duplicate, true);
});

test("one job sent again later still opens no second tab", async () => {
  const host = installHost();
  const same = job({ id: freshId() });

  await dispatch(same);
  const again = await dispatch({ ...same });

  assert.equal(host.launches.length, 1);
  assert.equal(again.duplicate, true);
  assert.equal(again.launch, null);
});

test("two submissions with different ids open two tabs, and so do two without any id", async () => {
  const host = installHost();

  await Promise.all([dispatch(job({ id: freshId() })), dispatch(job({ id: freshId() }))]);
  assert.equal(host.launches.length, 2);

  await Promise.all([
    dispatch(job()),
    dispatch(job()),
    dispatch(job({ id: "" })),
    dispatch(job({ id: 7 })),
    dispatch(job({ id: 7 })),
  ]);
  assert.equal(host.launches.length, 7);
});

test("Launch Raw Now: the same job sent as raw while its rewrite is being cancelled opens exactly one tab", async () => {
  let answerRewrite;
  const host = installHost({ translator: () => new Promise((resolve) => (answerRewrite = resolve)) });
  const same = job({ id: freshId(), launchMode: "translate" });
  let cancelled = false;

  const rewriting = dispatch(same, { isCancelled: () => cancelled });
  await untilAsked(() => answerRewrite);
  // The person presses "Launch Raw Now": the runner cancels the rewrite and sends the job as raw.
  cancelled = true;
  const raw = await dispatch({ ...same, launchMode: "raw" });
  answerRewrite({ code: 0, stdout: JSON.stringify({ structured_output: BRIEF }), stderr: "" });
  const first = await rewriting;

  assert.equal(Boolean(raw.launch), true);
  assert.equal(first.cancelled, true);
  assert.equal(host.launches.length, 1);
});

test("a rewrite that finishes after the raw launch of the same job opens no second tab, even uncancelled", async () => {
  let answerRewrite;
  const host = installHost({ translator: () => new Promise((resolve) => (answerRewrite = resolve)) });
  const same = job({ id: freshId(), launchMode: "translate" });

  const rewriting = dispatch(same);
  await untilAsked(() => answerRewrite);
  await dispatch({ ...same, launchMode: "raw" });
  answerRewrite({ code: 0, stdout: JSON.stringify({ structured_output: BRIEF }), stderr: "" });
  const late = await rewriting;

  assert.equal(host.launches.length, 1);
  assert.equal(late.duplicate, true);
  assert.equal(host.toasts.length, 1);
});

test("a launch call that fails does not use up the id: the same job can be sent again", async () => {
  let fail = true;
  const host = installHost({
    launch: () => {
      if (fail) throw new Error("no such space");
    },
  });
  const same = job({ id: freshId() });

  // D8. The host's launch call returns nothing to check, so a throw is the one sign of failure the
  // mod gets: the caller hears of it (and keeps the draft), and nothing claims a launch happened.
  await assert.rejects(dispatch(same), /no such space/);
  assert.equal(host.launches.length, 0);
  assert.deepEqual(host.toasts, []);
  assert.equal(host.historyLines(), 0);
  fail = false;
  const retry = await dispatch(same);

  assert.equal(Boolean(retry.launch), true);
  assert.equal(host.launches.length, 1);
});

test("the last 200 launched ids are remembered, and no more", async () => {
  const host = installHost();
  const oldest = job({ id: freshId() });

  await dispatch(oldest);
  for (let i = 0; i < 199; i++) await dispatch(job({ id: freshId() }));
  assert.equal(host.launches.length, 200);
  assert.equal((await dispatch(oldest)).duplicate, true, "the oldest of 200 is still remembered");

  await dispatch(job({ id: freshId() }));
  assert.equal(host.launches.length, 201);
  assert.equal(Boolean((await dispatch(oldest)).launch), true, "the 201st id pushed the oldest out");
  assert.equal(host.launches.length, 202);
});
