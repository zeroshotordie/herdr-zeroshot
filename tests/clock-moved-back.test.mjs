// A record whose time lies in the future means the clock moved back (or the record was edited).
// Its age cannot be known, so it is expired, never fresh (finding RT-27, decision D26). One
// function answers every "is this still fresh?" question in these modules.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { importMod, modDir } from "./helpers.mjs";
import { createModSandbox } from "./mod-sandbox.mjs";

const { isFresh } = await importMod("time-core.js");
const channel = await importMod("channel.js");

const store = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return { get: (key) => map.get(key) ?? null, set: (key, value) => map.set(key, value) };
};

test("fresh means an age from zero up to, not including, the limit", () => {
  assert.equal(isFresh(1_000, 1_000, 60), true);
  assert.equal(isFresh(1_000, 1_059, 60), true);
  assert.equal(isFresh(1_000, 1_060, 60), false);
  assert.equal(isFresh(1_000, 999, 60), false, "one millisecond in the future");
  assert.equal(isFresh(1_000, 1_000 - 2 * 60 * 60 * 1000, 60), false, "the clock went back two hours");
  for (const at of [undefined, null, "1000", Number.NaN, Infinity, {}]) assert.equal(isFresh(at, 1_000, 60), false);
});

test("a sidebar worker whose heartbeat is in the future is not taken for alive", () => {
  const realNow = Date.now;
  try {
    Date.now = () => 50_000;
    assert.equal(channel.workerAlive(store({ [channel.HEARTBEAT_KEY]: 49_000 }).get), true);
    assert.equal(channel.workerAlive(store({ [channel.HEARTBEAT_KEY]: 50_001 }).get), false);
    assert.equal(channel.workerAlive(store({ [channel.HEARTBEAT_KEY]: 50_000 + 2 * 60 * 60 * 1000 }).get), false);
  } finally {
    Date.now = realNow;
  }
});

test("a queued launch or runner record dated in the future is swept, not kept for ever", () => {
  const now = 1_000_000;
  const future = now + 2 * 60 * 60 * 1000;
  const state = store({
    [channel.REQUEST_KEY]: { id: "r-future", at: future, rawPrompt: "text" },
    [channel.RUNNER_JOB_KEY]: { id: "j-future", active: true, at: future },
  });
  assert.deepEqual(
    channel.sweepStaleChannelState(state.get, state.set, now).sort(),
    [channel.REQUEST_KEY, channel.RUNNER_JOB_KEY].sort(),
  );
  assert.equal(state.get(channel.REQUEST_KEY), null);
  assert.equal(state.get(channel.RUNNER_JOB_KEY), null);
});

test("what the CLIs answered is asked again when its time lies in the future", async (t) => {
  const sandbox = createModSandbox("clock-discovery");
  t.after(sandbox.cleanup);
  const state = new Map();
  const asked = [];
  sandbox.setHost({
    shared: (key) => state.get(key) ?? null,
    setShared: (key, value) => state.set(key, value),
    exec: async (bin, args) => {
      asked.push([bin, ...args].join(" "));
      return { code: 0, stdout: JSON.stringify({ loggedIn: true }), stderr: "" };
    },
  });
  const discovery = await sandbox.importCopy("discovery.js");
  const { sharedKey } = await importMod("brand.js");
  const installed = [{ id: "claude", installed: true }];
  const answerDated = (at) =>
    state.set(sharedKey("discovery.v2"), {
      __local__: { authMap: {}, discoveredModels: [], checkedAt: at, modelsAt: at },
    });
  const realNow = Date.now;
  t.after(() => {
    Date.now = realNow;
  });
  const now = 1_800_000_000_000;
  Date.now = () => now;

  answerDated(now - 1_000);
  assert.equal((await discovery.probeAgentsAndModels(installed)).fromCache, true, "a second old: still good");
  assert.deepEqual(asked, []);

  answerDated(now + 2 * 60 * 60 * 1000);
  assert.equal((await discovery.probeAgentsAndModels(installed)).fromCache, false, "the clock went back two hours");
  assert.deepEqual(asked, ["claude auth status"]);
  assert.equal(discovery.readCachedDiscovery().checkedAt, now, "and the answer is dated again");

  // A second ahead is the future too: nearer to now than the answer's lifetime, and still not fresh.
  asked.length = 0;
  answerDated(now + 1_000);
  assert.equal((await discovery.probeAgentsAndModels(installed)).fromCache, false, "the clock went back a second");
  assert.deepEqual(asked, ["claude auth status"]);
});

test("no module that keeps a dated record compares times on its own", () => {
  // A bare "now minus then" comparison in one of these skips the rule.
  const dated = [
    "channel.js",
    "clipboard.js",
    "config-core.js",
    "config.js",
    "discovery.js",
    "history-core.js",
    "history.js",
    "jev-core.js",
    "jev.js",
    "main.js",
    "rewrite-core.js",
    "submit-core.js",
  ];
  for (const name of dated) {
    const source = fs.readFileSync(path.join(modDir(), name), "utf8");
    assert.doesNotMatch(source, /(?:Date\.now\(\)|\bnow)\s*-\s*[\w.?]+\s*[<>]/, name);
  }
});
