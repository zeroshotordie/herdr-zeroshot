import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const channel = await importMod("channel.js");

function makeStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get: (k) => map.get(k),
    set: (k, v) => map.set(k, v),
  };
}

test("enqueueRequest trims non-essential metadata and consumeRequest clears REQUEST_KEY immediately", () => {
  const { get, set } = makeStore();
  const id = channel.enqueueRequest(
    set,
    {
      rawPrompt: "Fix retry lock",
      spaceId: "sp1",
      spaceName: "core-api",
      folder: "/tmp/core-api",
      authMap: { claude: { status: "ready" } },
      availableHarnesses: [{ id: "claude" }],
      discoveredModels: [{ id: "gemini-4-neon" }],
      cachedJev: { answers: { scope_size: { score: 1 } } },
    },
    1000,
  );

  const stored = channel.readRequest(get);
  assert.equal(stored.id, id);
  assert.equal(stored.rawPrompt, "Fix retry lock");
  assert.equal("authMap" in stored, false);
  assert.equal("availableHarnesses" in stored, false);
  assert.equal("discoveredModels" in stored, false);
  assert.equal("cachedJev" in stored, false);

  const claimed = channel.consumeRequest(get, set);
  assert.equal(claimed.id, id);
  assert.equal(channel.readRequest(get), null, "REQUEST_KEY must be nulled immediately on read");

  // ID-guarded clearRequest clears matching request and ignores newer requests.
  const id2 = channel.enqueueRequest(set, { rawPrompt: "Second" }, 2000);
  channel.clearRequest(set, get, id);
  assert.equal(channel.readRequest(get)?.id, id2);
  channel.clearRequest(set, get, id2);
  assert.equal(channel.readRequest(get), null);
});

test("sweepStaleChannelState clears >10-min stale crash state and scrubs legacy sensitive RUNNER_JOB payloads", () => {
  const now = 1_000_000;
  const elevenMinAgo = now - 11 * 60 * 1000;
  const twoMinAgo = now - 2 * 60 * 1000;

  // 1. Stale >10 min entries are cleared.
  const staleStore = makeStore({
    [channel.REQUEST_KEY]: { id: "r-old", at: elevenMinAgo, rawPrompt: "stale" },
    [channel.RUNNER_JOB_KEY]: { id: "j-old", active: true, at: elevenMinAgo },
  });
  const cleared1 = channel.sweepStaleChannelState(staleStore.get, staleStore.set, now);
  assert.deepEqual(cleared1.sort(), [channel.REQUEST_KEY, channel.RUNNER_JOB_KEY].sort());
  assert.equal(staleStore.get(channel.REQUEST_KEY), null);
  assert.equal(staleStore.get(channel.RUNNER_JOB_KEY), null);

  // 2. Fresh entries stay intact, EXCEPT legacy RUNNER_JOB entries containing rawPrompt/folder are scrubbed immediately.
  const legacyStore = makeStore({
    [channel.REQUEST_KEY]: { id: "r-fresh", at: twoMinAgo, rawPrompt: "fresh" },
    [channel.RUNNER_JOB_KEY]: { id: "j-legacy", at: twoMinAgo, rawPrompt: "should scrub", folder: "/tmp/x" },
  });
  const cleared2 = channel.sweepStaleChannelState(legacyStore.get, legacyStore.set, now);
  assert.deepEqual(cleared2, [channel.RUNNER_JOB_KEY]);
  assert.equal(legacyStore.get(channel.RUNNER_JOB_KEY), null);
  assert.equal(legacyStore.get(channel.REQUEST_KEY)?.id, "r-fresh");

  // 3. Fresh minimal opaque RUNNER_JOB entries stay untouched.
  const cleanStore = makeStore();
  const freshId = channel.stageRunnerJob(cleanStore.set, twoMinAgo);
  const cleared3 = channel.sweepStaleChannelState(cleanStore.get, cleanStore.set, now);
  assert.deepEqual(cleared3, []);
  assert.equal(cleanStore.get(channel.RUNNER_JOB_KEY)?.id, freshId);
});
