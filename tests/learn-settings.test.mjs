// The settings behind learning, as they are read, counted and changed. The defaults are off, and
// settings from before 1.3.0 count only with a yes from this account to this wording. What a start
// makes of a settings file is in tests/learn-migration.test.mjs.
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
  learnRules: 0,
  learnNoticeShown: false,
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

test("the rules version is a whole number from 1 on, or 0, and the notice is shown only when exactly true", () => {
  const rules = (learnRules) => core.normalizeConfig({ learnRules }).learnRules;
  assert.deepEqual([rules(1), rules(2), rules(3)], [1, 2, 3]);
  for (const odd of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "2", true, null, {}, [2]]) {
    assert.equal(rules(odd), 0, JSON.stringify(odd));
  }
  const shown = (learnNoticeShown) => core.normalizeConfig({ learnNoticeShown }).learnNoticeShown;
  assert.equal(shown(true), true);
  for (const odd of [false, 1, "true", null, {}]) assert.equal(shown(odd), false, JSON.stringify(odd));
  assert.equal(core.LEARN_RULES_VERSION, 2);
});

test("before the rules of 1.3.0 a switch counts only with this account's yes to this wording", () => {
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

test("under the rules of 1.3.0 a switch counts as it is written, stamp or none, home known or not", () => {
  const state = (config, home = HOME, platform = "macos", file = undefined) =>
    core.learningState({ learnRules: 2, ...config }, home, platform, file);
  const on2 = { learnPlaces: true, learnHabits: true };
  const active = { places: true, habits: true, start: null, why: "agreed" };
  for (const learnStamp of [null, STAMP, consentStamp(OTHER), { home: HOME, wording: 99 }]) {
    for (const home of [HOME, null]) assert.deepEqual(state({ ...on2, learnStamp }, home), active);
  }
  assert.deepEqual(state({ ...on2, learnRules: 3 }), active, "a later release's rules");
  assert.deepEqual(state({ learnPlaces: true }), { ...active, habits: false });
  assert.equal(state({ ...on2, learnStart: "codex" }).start, "codex");
  assert.equal(state({ ...on2, learnStart: core.LEARN_START_BUILTIN }).start, null);

  const none = (why) => ({ places: false, habits: false, start: null, why });
  assert.deepEqual(state({}), none("off"));
  assert.deepEqual(state({ learnPlaces: "true", learnHabits: 1 }), none("off"));
  assert.deepEqual(state(on2, HOME, "windows"), none("windows"));
  assert.deepEqual(state(on2, HOME, "macos", { damaged: true }), none("damaged"));
  assert.deepEqual(state(on2, HOME, "windows", { damaged: true }), none("windows"));
  assert.deepEqual(state({}, HOME, "macos", { damaged: true }), none("damaged"), "why it is off comes first");
  assert.deepEqual(state(on2, HOME, "macos", { damaged: false }), active);
  // The version before does not do it, and the older refusals stand.
  assert.deepEqual(state({ ...on2, learnRules: 1 }), none("no-stamp"));
  assert.deepEqual(state({ ...on2, learnRules: 0, learnStamp: consentStamp(OTHER) }), none("other-home"));
});

test("a yes to another wording, or none, needs nobody asked whose home this is", () => {
  assert.equal(core.yesMayCount(on()), true);
  assert.equal(core.yesMayCount(on({ learnStamp: consentStamp(OTHER) })), true, "whose it is comes next");
  for (const learnStamp of [null, undefined, { home: HOME, wording: CONSENT_WORDING_VERSION + 1 }]) {
    assert.equal(core.yesMayCount(on({ learnStamp })), false);
  }
  const older = { home: HOME, wording: CONSENT_WORDING_VERSION + 1 };
  assert.equal(core.learningState(on({ learnStamp: older }), null, "macos").why, "other-wording");
  // Under the rules of 1.3.0 a switch that is on is enough, and with both off there is nothing to look up.
  const rules = { learnRules: 2, learnStamp: null };
  assert.equal(core.yesMayCount({ ...rules, learnPlaces: true, learnHabits: false }), true);
  assert.equal(core.yesMayCount({ ...rules, learnPlaces: false, learnHabits: true }), true);
  assert.equal(core.yesMayCount({ ...rules, learnPlaces: false, learnHabits: false }), false);
});

test("the start is used only while Habits counts, and ZeroShot's suggestions are the built-in rules", () => {
  const start = (more) => core.learningState(on(more), HOME, "linux").start;
  assert.equal(start({ learnStart: "codex" }), "codex");
  assert.equal(start({ learnStart: core.LEARN_START_BUILTIN }), null);
  assert.equal(start({ learnStart: "codex", learnHabits: false }), null);
  assert.equal(core.learningState(on({ learnStart: "codex" }), OTHER, "linux").start, null);
});

test("turning a switch on is a yes under the rules of 1.3.0, stamped with this account", () => {
  const pressed = { learnRules: 2, learnAsked: true, learnNoticeShown: true };
  assert.deepEqual(core.learnOnPatch({ learnRules: 2 }, "places", HOME), {
    ...pressed,
    learnPlaces: true,
    learnStamp: STAMP,
  });
  assert.deepEqual(core.learnOnPatch({ learnRules: 2, learnPlaces: true }, "habits", HOME), {
    ...pressed,
    learnHabits: true,
    learnStamp: STAMP,
  });
  // A foreign account's stamp is never silently overwritten until Forget (protects unstamped v1.2.0 files),
  // and a foreign start is cleared. A home folder that is not known holds nothing up. No guess is stamped.
  const from = { learnRules: 2, learnStart: "codex", learnStamp: consentStamp(OTHER) };
  const fromPatch = core.learnOnPatch(from, "habits", HOME);
  assert.equal(fromPatch.learnStart, null);
  assert.equal("learnStamp" in fromPatch, false);
  const sameAccount = { learnRules: 2, learnStart: "codex", learnStamp: STAMP };
  assert.equal("learnStart" in core.learnOnPatch(sameAccount, "habits", HOME), false);
  for (const home of [null, "", "harbor", `${HOME}/../kestrel`]) {
    assert.deepEqual(core.learnOnPatch({ learnRules: 2 }, "places", home), { ...pressed, learnPlaces: true });
  }
});

test("a switch turned on in older settings carries no older yes along that no longer counts", () => {
  const first = core.learnOnPatch(core.DEFAULT_CONFIG, "places", HOME);
  assert.deepEqual([first.learnPlaces, first.learnHabits, first.learnStamp], [true, false, STAMP]);
  const second = core.learnOnPatch(on({ learnHabits: false }), "habits", HOME);
  assert.deepEqual([second.learnHabits, "learnPlaces" in second], [true, false], "its yes still counts: left as it is");
  const foreign = core.learnOnPatch(on({ learnStamp: consentStamp(OTHER), learnStart: "codex" }), "habits", HOME);
  assert.deepEqual([foreign.learnPlaces, foreign.learnHabits, foreign.learnStart], [false, true, null]);
  const older = core.learnOnPatch(on({ learnStamp: { home: HOME, wording: 99 } }), "places", HOME);
  assert.deepEqual([older.learnPlaces, older.learnHabits, "learnStart" in older], [true, false, false]);
});

test("turning a switch off and Forget keep the moment and the rules version, and Forget keeps the start", () => {
  assert.deepEqual(core.learnOffPatch("places", 50), { learnRules: 2, learnPlaces: false, learnForgotAt: 50 });
  assert.deepEqual(core.learnOffPatch("habits", 50), { learnRules: 2, learnHabits: false, learnForgotAt: 50 });
  assert.deepEqual(core.forgetPatch(50), {
    learnRules: 2,
    learnPlaces: false,
    learnHabits: false,
    learnStamp: null,
    learnForgotAt: 50,
    learnNoticeShown: true,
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
