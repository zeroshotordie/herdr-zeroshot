// What a launch carries about learning on its way from the dialog to the background worker. The
// worker route keeps a fixed list of fields; the ones added for learning are plain values, each
// checked for type and held to a size. A value that fails is left out, never cut into another one.
// A job with none of them is queued exactly as it was before there was anything to learn (W7).
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const channel = await importMod("channel.js");
const jevCore = await importMod("jev-core.js");

function queued(job) {
  const map = new Map();
  channel.enqueueRequest((key, value) => map.set(key, value), job, 1000);
  return channel.readRequest((key) => map.get(key));
}

// A made-up job, as the dialog builds one today.
const PLAIN_JOB = {
  rawPrompt: "Tidy the importer",
  spaceId: "sp1",
  spaceName: "harbor",
  folder: "/srv/sandbox/harbor",
  launchMode: "translate",
  overrideHarness: "auto",
  overrideModel: "auto",
  overrideEffort: "auto",
  attachments: [],
};
// The same job once learning is on, every new field filled.
const LEARNING = {
  kind: "code",
  habitPicks: { harness: "codex", model: "gpt-5.4", effort: "high" },
  pickSources: { harness: "habit", model: "habit", effort: "habit" },
  startedAt: 1767225600000,
  targetOrigin: "auto",
  placeRealPath: "/srv/sandbox/harbor",
  existingTabNames: ["Tidy the importer", "Kestrel notes"],
  newSpaceName: "marigold",
  habitNote: "your usual Codex, GPT-5.4, High effort",
  learned: {
    mainAgent: "claude",
    habit: { harness: "codex", models: { codex: "gpt-5.4" }, effort: "high" },
    frozen: true,
    agent: "codex",
    agentSource: "habit",
  },
};
const NEW_FIELDS = Object.keys(LEARNING);

test("a job with no learning fields is queued with exactly the fields it always had", () => {
  const stored = queued(PLAIN_JOB);
  for (const field of NEW_FIELDS) assert.equal(field in stored, false, field);
  // Fields set to nothing are nothing too: no empty value appears in their place.
  const empties = Object.fromEntries(NEW_FIELDS.map((field) => [field, null]));
  const { id: _a, ...withEmpties } = queued({ ...PLAIN_JOB, ...empties, existingTabNames: undefined });
  const { id: _b, ...plain } = stored;
  assert.deepEqual(withEmpties, plain);
  assert.deepEqual(Object.keys(withEmpties), Object.keys(plain));
});

test("every learning field reaches the worker as it was given", () => {
  const stored = queued({ ...PLAIN_JOB, ...LEARNING });
  for (const field of NEW_FIELDS) assert.deepEqual(stored[field], LEARNING[field], field);
  // What routing reads from the queued copy is what it would have read from the job.
  assert.deepEqual(jevCore.normalizeLearned(stored.learned), jevCore.normalizeLearned(LEARNING.learned));
  // An empty learned value still says that learning is on.
  assert.deepEqual(queued({ ...PLAIN_JOB, learned: {} }).learned, { mainAgent: null, habit: {}, frozen: false });
  assert.deepEqual(queued({ ...PLAIN_JOB, existingTabNames: [] }).existingTabNames, []);
});

test("the queued copy is plain data: no part of it is the object the dialog still holds", () => {
  const job = { ...PLAIN_JOB, ...structuredClone(LEARNING) };
  const stored = queued(job);
  job.learned.habit.models.codex = "changed-later";
  job.habitPicks.model = "changed-later";
  job.existingTabNames.push("changed-later");
  assert.equal(JSON.stringify(stored).includes("changed-later"), false);
  assert.deepEqual(JSON.parse(JSON.stringify(stored)), stored);
});

test("a learning field of the wrong type, or too long, is left out", () => {
  const long = (n) => "k".repeat(n);
  const wrong = {
    kind: [7, {}, "", long(65), ["code"]],
    targetOrigin: [7, "", long(65)],
    startedAt: ["1767225600000", Number.NaN, Number.POSITIVE_INFINITY, null, {}],
    placeRealPath: [7, "", long(4097), "/srv/sandbox/har\0bor", ["/srv/sandbox/harbor"]],
    newSpaceName: [7, "", long(81)],
    habitNote: [7, "", long(201)],
    habitPicks: ["codex", 7, ["codex"]],
    pickSources: ["habit", 7, ["habit"]],
    existingTabNames: ["Tidy the importer", 7, { 0: "Tidy the importer", length: 1 }],
    learned: ["codex", 7, ["codex"], true],
  };
  for (const [field, values] of Object.entries(wrong)) {
    for (const value of values) {
      const stored = queued({ ...PLAIN_JOB, ...LEARNING, [field]: value });
      assert.equal(field in stored, false, `${field}: ${JSON.stringify(value)?.slice(0, 40)}`);
    }
  }
  // At the limit a value is kept whole.
  assert.equal(queued({ ...PLAIN_JOB, kind: long(64) }).kind.length, 64);
  assert.equal(queued({ ...PLAIN_JOB, newSpaceName: long(80) }).newSpaceName.length, 80);
  assert.equal(queued({ ...PLAIN_JOB, habitNote: long(200) }).habitNote.length, 200);
  assert.equal(queued({ ...PLAIN_JOB, placeRealPath: `/${long(4095)}` }).placeRealPath.length, 4096);
});

test("inside a learning field, a part that is not a short text is dropped and the rest is kept", () => {
  const stored = queued({
    ...PLAIN_JOB,
    habitPicks: { harness: "codex", model: 7, effort: "k".repeat(97), other: "kestrel" },
    pickSources: { harness: "habit", model: "guess", effort: "start", other: "hand" },
    existingTabNames: ["Harbor", 7, "", null, "k".repeat(81), "Kestrel"],
    learned: {
      mainAgent: 7,
      habit: {
        harness: ["codex"],
        models: { codex: "gpt-5.4", claude: 7, "": "haiku" },
        effort: "high",
        other: "kestrel",
      },
      frozen: "yes",
      agent: { id: "codex" },
      agentSource: "guess",
      other: "kestrel",
    },
  });
  assert.deepEqual(stored.habitPicks, { harness: "codex" });
  // A source is one of the six ways a part can have been chosen.
  assert.deepEqual(stored.pickSources, { harness: "habit", effort: "start" });
  assert.deepEqual(stored.existingTabNames, ["Harbor", "Kestrel"]);
  assert.deepEqual(stored.learned, {
    mainAgent: null,
    habit: { effort: "high", models: { codex: "gpt-5.4" } },
    frozen: false,
  });
  assert.equal(JSON.stringify(stored).includes("kestrel"), false);
  for (const source of jevCore.PICK_SOURCES) {
    assert.equal(queued({ ...PLAIN_JOB, pickSources: { model: source } }).pickSources.model, source);
    assert.equal(queued({ ...PLAIN_JOB, learned: { agentSource: source } }).learned.agentSource, source);
  }
});

test("the lists a job carries are held to a size", () => {
  const names = Array.from({ length: 500 }, (_, i) => `Harbor ${i}`);
  assert.deepEqual(queued({ ...PLAIN_JOB, existingTabNames: names }).existingTabNames, names.slice(0, 200));
  const models = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`agent-${i}`, `model-${i}`]));
  const stored = queued({ ...PLAIN_JOB, learned: { habit: { models } } });
  assert.equal(Object.keys(stored.learned.habit.models).length, 32);
  // The whole queued job stays small enough to pass through shared().
  const most = queued({
    ...PLAIN_JOB,
    ...LEARNING,
    existingTabNames: Array.from({ length: 500 }, () => "k".repeat(80)),
    placeRealPath: `/${"k".repeat(4095)}`,
    learned: {
      habit: {
        models: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`${i}`.padEnd(96, "a"), "m".repeat(96)])),
      },
    },
  });
  assert.ok(JSON.stringify(most).length < 32 * 1024, String(JSON.stringify(most).length));
});

test("a usual model filed under an agent named like a built-in method is carried like any other", () => {
  const models = JSON.parse('{"constructor":"harbor-1","toString":"harbor-2","__proto__":"harbor-3"}');
  const stored = queued({ ...PLAIN_JOB, learned: { mainAgent: "constructor", habit: { models } } });
  assert.deepEqual(Object.entries(stored.learned.habit.models), Object.entries(models));
  assert.equal(stored.learned.mainAgent, "constructor");
});

test("the places a draft names, and their paths, never reach the queue", () => {
  const place = { path: "/srv/sandbox/private-area/kestrel", name: "kestrel", nicknames: ["birdhouse"] };
  const placeCandidates = [{ surface: "kestrel", place, isCurrent: false }];
  const extras = { placeCandidates, judgedPlace: place, canJudgePlaceWithRewrite: true };
  for (const job of [PLAIN_JOB, { ...PLAIN_JOB, ...LEARNING }]) {
    const { id: _a, ...stored } = queued({ ...job, ...extras });
    const { id: _b, ...without } = queued(job);
    assert.deepEqual(stored, without);
    for (const secret of ["placeCandidates", "private-area", "birdhouse"]) {
      assert.equal(JSON.stringify(stored).includes(secret), false, secret);
    }
  }
});

// Decision D104: what the dialog settled about quota at Enter.
test("the agent kept for one launch reaches the worker, and nothing but a short name does", () => {
  assert.equal(queued({ ...PLAIN_JOB, quotaStayHarness: "claude" }).quotaStayHarness, "claude");
  assert.equal(queued({ ...PLAIN_JOB, quotaStayHarness: "k".repeat(96) }).quotaStayHarness.length, 96);
  for (const odd of [undefined, null, "", 7, true, ["claude"], { id: "claude" }, "k".repeat(97)]) {
    assert.equal("quotaStayHarness" in queued({ ...PLAIN_JOB, quotaStayHarness: odd }), false, JSON.stringify(odd));
  }
});

test("a rewrite skipped for quota reaches the worker with its agent and its reason, or not at all", () => {
  const verdict = { frozen: true, harness: "codex", harnessSource: "builtin", status: "available" };
  const limited = (translatorLimited) =>
    queued({ ...PLAIN_JOB, quotaVerdict: { ...verdict, translatorLimited } }).quotaVerdict;
  const good = { harness: "claude", reason: "Claude Code is at its quota limit" };
  assert.deepEqual(limited(good).translatorLimited, good);
  assert.deepEqual(limited({ ...good, other: "kestrel" }).translatorLimited, good);
  for (const odd of [
    undefined,
    null,
    "claude",
    true,
    [good],
    {},
    { harness: "claude" },
    { reason: "x" },
    { ...good, harness: 7 },
    { ...good, harness: "k".repeat(97) },
    { ...good, reason: "k".repeat(201) },
  ]) {
    const read = limited(odd);
    assert.equal("translatorLimited" in read, false, JSON.stringify(odd)?.slice(0, 60));
    assert.equal(read.harness, "codex", "the rest of the verdict is kept");
  }
});
