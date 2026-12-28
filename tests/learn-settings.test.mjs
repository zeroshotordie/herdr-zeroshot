// The settings behind learning: off until the person says yes, and a yes counts only for the
// account and the wording it was given to (PLAN rules in docs/decisions.md, learning rows).
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const core = await importMod("config-core.js");
const { CONSENT_WORDING_VERSION, consentStamp } = await importMod("learn-core.js");

const HOME = "/home/harbor";
const OTHER = "/home/kestrel";
const STAMP = consentStamp(HOME);
const on = (more = {}) => ({ learnPlaces: true, learnHabits: true, learnStamp: STAMP, ...more });
const learnKeys = (config) => Object.fromEntries(core.LEARN_KEYS.map((key) => [key, config[key]]));
const OFF = {
  learnPlaces: false,
  learnHabits: false,
  learnStart: null,
  learnStamp: null,
  learnAsked: false,
  learnForgotAt: 0,
};

test("learning is off until it is turned on, whatever a settings file leaves out", () => {
  for (const raw of [null, {}, [], "text", { yolo: true }]) {
    assert.deepEqual(learnKeys(core.normalizeConfig(raw)), OFF);
  }
  assert.deepEqual(learnKeys(core.DEFAULT_CONFIG), OFF);
  assert.deepEqual(core.LEARN_KEYS, Object.keys(OFF));
});

test("only exactly true turns a switch on, and nothing inherited counts", () => {
  for (const value of [1, "true", "yes", {}, [true], null]) {
    const read = core.normalizeConfig({ learnPlaces: value, learnHabits: value, learnAsked: value });
    assert.deepEqual([read.learnPlaces, read.learnHabits, read.learnAsked], [false, false, false]);
  }
  const read = core.normalizeConfig(Object.create({ learnPlaces: true, learnStart: "codex", learnStamp: STAMP }));
  assert.deepEqual(learnKeys(read), OFF);
  const yes = core.normalizeConfig({ learnPlaces: true, learnHabits: true, learnAsked: true });
  assert.deepEqual([yes.learnPlaces, yes.learnHabits, yes.learnAsked], [true, true, true]);
});

test("the start is an agent name, ZeroShot's suggestions, or no answer", () => {
  const start = (learnStart) => core.normalizeConfig({ learnStart }).learnStart;
  assert.equal(start("codex"), "codex");
  assert.equal(start("made-up-agent"), "made-up-agent", "any agent ZeroShot can launch, whatever its name");
  assert.equal(start(core.LEARN_START_BUILTIN), "builtin");
  for (const odd of ["auto", "", "--flag", "/srv/harbor", "two words", 5, null, ["codex"], { id: "codex" }]) {
    assert.equal(start(odd), null, JSON.stringify(odd));
  }
});

test("a stamp is a home folder and a wording number, or nothing", () => {
  const stamp = (learnStamp) => core.normalizeConfig({ learnStamp }).learnStamp;
  assert.deepEqual(stamp({ ...STAMP, more: "text" }), { home: HOME, wording: CONSENT_WORDING_VERSION });
  assert.deepEqual(stamp({ home: HOME, wording: 9 }), { home: HOME, wording: 9 });
  for (const odd of [
    "text",
    [HOME, 1],
    { home: HOME },
    { wording: 1 },
    { home: "harbor", wording: 1 },
    { home: `${HOME}/../kestrel`, wording: 1 },
    { home: HOME, wording: 0 },
    { home: HOME, wording: 1.5 },
    { home: HOME, wording: "1" },
    Object.create(STAMP),
  ]) {
    assert.equal(stamp(odd), null, JSON.stringify(odd));
  }
});

test("the time of the last Forget is a moment or 0", () => {
  const at = (learnForgotAt) => core.normalizeConfig({ learnForgotAt }).learnForgotAt;
  assert.equal(at(1234), 1234);
  for (const odd of [-1, Number.NaN, Number.POSITIVE_INFINITY, "1234", null, {}]) assert.equal(at(odd), 0);
});

test("a switch counts only with this account's yes to this wording", () => {
  const state = (config, home = HOME, platform = "macos") => core.learningState(config, home, platform);
  assert.deepEqual(state(on()), { places: true, habits: true, start: null, why: "agreed" });
  assert.deepEqual(state(on({ learnHabits: false })), { places: true, habits: false, start: null, why: "agreed" });
  const none = (why) => ({ places: false, habits: false, start: null, why });
  assert.deepEqual(state(core.DEFAULT_CONFIG), none("off"));
  assert.deepEqual(state(null), none("off"));
  assert.deepEqual(state(on({ learnPlaces: "true", learnHabits: 1 })), none("off"));
  assert.deepEqual(state(on({ learnStamp: null })), none("no-stamp"));
  assert.deepEqual(state(on(), OTHER), none("other-home"));
  assert.deepEqual(state(on(), null), none("no-home"), "the real home is not known yet");
  const older = { home: HOME, wording: CONSENT_WORDING_VERSION + 1 };
  assert.deepEqual(state(on({ learnStamp: older })), none("other-wording"));
  assert.deepEqual(state(on(), HOME, "windows"), none("windows"));
});

test("a yes to another wording, or none, needs nobody asked whose home this is", () => {
  assert.equal(core.yesMayCount(on()), true);
  assert.equal(core.yesMayCount(on({ learnStamp: consentStamp(OTHER) })), true, "whose it is comes next");
  for (const learnStamp of [null, undefined, { home: HOME, wording: CONSENT_WORDING_VERSION + 1 }]) {
    assert.equal(core.yesMayCount(on({ learnStamp })), false);
  }
  const older = { home: HOME, wording: CONSENT_WORDING_VERSION + 1 };
  assert.equal(core.learningState(on({ learnStamp: older }), null, "macos").why, "other-wording");
});

test("the start is used only while Habits counts, and ZeroShot's suggestions are the built-in rules", () => {
  const start = (more) => core.learningState(on(more), HOME, "linux").start;
  assert.equal(start({ learnStart: "codex" }), "codex");
  assert.equal(start({ learnStart: core.LEARN_START_BUILTIN }), null);
  assert.equal(start({ learnStart: "codex", learnHabits: false }), null);
  assert.equal(core.learningState(on({ learnStart: "codex" }), OTHER, "linux").start, null);
});

test("turning a switch on stamps the yes and carries no older yes along", () => {
  assert.deepEqual(core.learnOnPatch(core.DEFAULT_CONFIG, "places", HOME), {
    learnPlaces: true,
    learnHabits: false,
    learnStamp: STAMP,
    learnAsked: true,
  });
  const second = core.learnOnPatch(on({ learnHabits: false }), "habits", HOME);
  assert.deepEqual([second.learnHabits, "learnPlaces" in second], [true, false], "its yes still counts: left as it is");
  const foreign = core.learnOnPatch(on({ learnStamp: consentStamp(OTHER), learnStart: "codex" }), "habits", HOME);
  assert.deepEqual([foreign.learnPlaces, foreign.learnHabits, foreign.learnStart], [false, true, null]);
  const older = core.learnOnPatch(on({ learnStamp: { home: HOME, wording: 99 } }), "places", HOME);
  assert.deepEqual([older.learnPlaces, older.learnHabits, "learnStart" in older], [true, false, false]);
  for (const home of [null, "", "harbor"]) assert.equal(core.learnOnPatch(core.DEFAULT_CONFIG, "places", home), null);
});

test("turning a switch off and Forget keep the moment, and Forget keeps the start", () => {
  assert.deepEqual(core.learnOffPatch("places", 50), { learnPlaces: false, learnForgotAt: 50 });
  assert.deepEqual(core.learnOffPatch("habits", 50), { learnHabits: false, learnForgotAt: 50 });
  assert.deepEqual(core.forgetPatch(50), {
    learnPlaces: false,
    learnHabits: false,
    learnStamp: null,
    learnForgotAt: 50,
  });
});

test("a launch that started before the last Forget saves nothing", () => {
  assert.equal(core.launchMayLearn(100, [0, 0], 200), true);
  assert.equal(core.launchMayLearn(100, [99, 0], 200), true);
  assert.equal(core.launchMayLearn(100, [100], 200), false, "the same moment counts as before");
  assert.equal(core.launchMayLearn(100, [0, 150], 200), false, "either time is enough");
  assert.equal(core.launchMayLearn(100, [900], 200), true, "a time in the future says nothing");
  for (const odd of [undefined, null, "100", Number.NaN]) assert.equal(core.launchMayLearn(odd, [0], 200), false);
});
