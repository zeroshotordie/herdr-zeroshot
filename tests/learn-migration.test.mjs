// What a start makes of the settings file: who gets learning switched on, and who never does. One
// test a row of the table the rule was written from, then the shapes that fall between the rows.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const core = await importMod("config-core.js");
const { consentStamp } = await importMod("learn-core.js");

const { LEARN_START_BUILTIN, normalizeConfig, resolveConfigOnLoad } = core;
const STAMP = consentStamp("/home/harbor");
const UNIX = ["macos", "linux"];
/** What 1.2.0 wrote for someone who never touched learning. */
const UNTOUCHED = {
  yolo: true,
  learnPlaces: false,
  learnHabits: false,
  learnStart: null,
  learnStamp: null,
  learnAsked: false,
  learnForgotAt: 0,
};
/** A file as it comes back from disk: what JSON cannot hold is not in it. */
const parsed = (raw, platform = "macos") =>
  resolveConfigOnLoad(typeof raw === "string" ? JSON.parse(raw) : JSON.parse(JSON.stringify(raw)), "parsed", platform);
const switches = ({ config }) => [config.learnPlaces, config.learnHabits];

test("no settings file: learning and the quota switch are on, and nothing else differs from the defaults", () => {
  for (const platform of UNIX) {
    const { config, learningBlockedByDamage } = resolveConfigOnLoad(null, "absent", platform);
    assert.equal(learningBlockedByDamage, false);
    assert.deepEqual(config, {
      ...normalizeConfig(null),
      learnPlaces: true,
      learnHabits: true,
      learnRules: 2,
      learnStart: LEARN_START_BUILTIN,
      quotaAutoSwitch: true,
      quotaRules: 2,
      quotaNoticeShown: true,
    });
    assert.equal(config.learnNoticeShown, false, "the notice is still to be shown");
    // Whatever is passed beside "absent" is not a file.
    assert.deepEqual(resolveConfigOnLoad({ learnPlaces: false, yolo: true }, "absent", platform).config, config);
  }
  assert.deepEqual(
    [core.DEFAULT_CONFIG.learnPlaces, core.DEFAULT_CONFIG.learnHabits, core.DEFAULT_CONFIG.learnStart],
    [false, false, null],
    "the defaults themselves stay off",
  );
});

test("a file from before learning existed: on, and the person's other settings are kept", () => {
  for (const platform of UNIX) {
    const { config, learningBlockedByDamage } = parsed({ yolo: true, translatorEffort: "high" }, platform);
    assert.equal(learningBlockedByDamage, false);
    assert.deepEqual([config.learnPlaces, config.learnHabits, config.learnRules], [true, true, 2]);
    assert.equal(config.learnStart, LEARN_START_BUILTIN);
    assert.deepEqual([config.yolo, config.translatorEffort], [true, "high"]);
  }
  assert.deepEqual(switches(parsed({})), [true, true]);
});

test("a 1.2.0 file nobody ever answered in: on", () => {
  for (const platform of UNIX) {
    const { config } = parsed(UNTOUCHED, platform);
    assert.deepEqual([config.learnPlaces, config.learnHabits, config.learnRules], [true, true, 2]);
    assert.deepEqual([config.yolo, config.learnNoticeShown], [true, false]);
  }
  // The later entries may be missing. The two switches may not.
  assert.deepEqual(switches(parsed({ learnPlaces: false, learnHabits: false })), [true, true]);
  for (const part of [{ learnPlaces: false }, { learnHabits: false }, { learnAsked: false }, { learnStart: null }]) {
    assert.deepEqual(switches(parsed(part)), [false, false], JSON.stringify(part));
  }
});

test("a no given in 1.2.0, and a Forget, stand", () => {
  for (const more of [
    { learnAsked: true },
    { learnForgotAt: 1700000000000 },
    { learnAsked: true, learnForgotAt: 1700000000000 },
    { learnStamp: STAMP },
    { learnStamp: "anything at all" },
    { learnForgotAt: -1 },
  ]) {
    for (const platform of UNIX) {
      const read = parsed({ ...UNTOUCHED, ...more }, platform);
      assert.deepEqual(switches(read), [false, false], JSON.stringify(more));
      assert.equal(read.config.learnRules, 2);
      assert.equal(read.learningBlockedByDamage, false);
    }
  }
});

test("under the rules of 1.3.0 a file is read as it is written", () => {
  const written = { ...UNTOUCHED, learnRules: 2 };
  assert.deepEqual(switches(parsed(written)), [false, false]);
  assert.deepEqual(switches(parsed({ ...written, learnPlaces: true })), [true, false]);
  assert.deepEqual(switches(parsed({ learnRules: 2 })), [false, false], "no switch is no yes");
  assert.equal(parsed({ ...written, learnRules: 3 }).config.learnRules, 3, "a later version is not lowered");
  // An entry that is there but says nothing is not a file from before it.
  for (const learnRules of [0, 1, "2", null, {}]) {
    const read = parsed({ ...UNTOUCHED, learnRules });
    assert.deepEqual([...switches(read), read.config.learnRules], [false, false, 2], JSON.stringify(learnRules));
  }
  // The notice waits until it was shown, also with learning on.
  const fresh = { ...written, learnPlaces: true, learnHabits: true };
  assert.equal(parsed(fresh).config.learnNoticeShown, false);
  assert.equal(parsed({ ...fresh, learnNoticeShown: true }).config.learnNoticeShown, true);
});

test("one switch on: each stays exactly as it was written, and that person is not told again", () => {
  for (const [learnPlaces, learnHabits] of [
    [true, false],
    [false, true],
    [true, true],
  ]) {
    for (const learnStamp of [STAMP, null]) {
      const file = { ...UNTOUCHED, learnPlaces, learnHabits, learnStamp, learnAsked: true, learnStart: "codex" };
      const read = parsed(file, "linux");
      assert.deepEqual(switches(read), [learnPlaces, learnHabits]);
      const { learnRules, learnStart, learnNoticeShown } = read.config;
      assert.deepEqual([learnRules, learnStart, learnNoticeShown], [2, "codex", true]);
      assert.deepEqual(read.config.learnStamp, learnStamp);
    }
  }
  assert.deepEqual(switches(parsed({ learnPlaces: true })), [true, false], "the missing one is off");
});

test("a learning entry of the wrong type turns nothing on, and leaves nothing on", () => {
  for (const odd of ['"false"', "0", "1", "null", "[]", "{}", '"true"']) {
    for (const key of ["learnPlaces", "learnHabits", "learnAsked"]) {
      const text = JSON.stringify(UNTOUCHED).replace(`"${key}":false`, `"${key}":${odd}`);
      assert.ok(text.includes(`"${key}":${odd}`));
      const read = parsed(text);
      assert.deepEqual([...switches(read), read.config.learnRules], [false, false, 2], `${key} ${odd}`);
      assert.equal(read.learningBlockedByDamage, false, "the rest of the file is good");
      assert.equal(read.config.yolo, true);
      assert.deepEqual(switches(parsed(`{"${key}":${odd}}`)), [false, false], `${key} ${odd} alone`);
    }
  }
  // 1e999 is a number to the file's format and infinity to the reader.
  for (const odd of ['"0"', "null", "true", "[]", "1e999", "-1e999"]) {
    const text = JSON.stringify(UNTOUCHED).replace('"learnForgotAt":0', `"learnForgotAt":${odd}`);
    assert.deepEqual(switches(parsed(text)), [false, false], odd);
  }
  assert.deepEqual(switches(parsed('{"learnRules":2,"learnPlaces":true,"learnForgotAt":1e999}')), [false, false]);
  // The other switch, on and well written, does not carry it.
  assert.deepEqual(switches(parsed({ ...UNTOUCHED, learnPlaces: true, learnHabits: "yes" })), [false, false]);
  assert.deepEqual(switches(parsed({ learnRules: 2, learnPlaces: true, learnForgotAt: "1" })), [false, false]);
});

test("a damaged file: off, said to be damaged, and nothing of it is used", () => {
  // What was never agreed to in a readable file stays off too: no picture to a rewrite.
  const config = { ...normalizeConfig(null), rewriteImages: "never" };
  const nothing = { config, learningBlockedByDamage: true };
  const good = { yolo: true, learnPlaces: true, learnHabits: true, learnRules: 2 };
  for (const platform of [...UNIX, "windows"]) {
    for (const raw of [null, undefined, good]) {
      assert.deepEqual(resolveConfigOnLoad(raw, "damaged", platform), nothing);
    }
    // Valid text that holds no settings: a list, a word, a number.
    for (const raw of [null, undefined, [], [good], "text", 7, true]) {
      assert.deepEqual(resolveConfigOnLoad(raw, "parsed", platform), nothing, JSON.stringify(raw));
    }
    // A state nobody told this function about is not a good file.
    assert.deepEqual(resolveConfigOnLoad(good, "somehow", platform), nothing);
  }
  assert.deepEqual([nothing.config.learnPlaces, nothing.config.learnHabits], [false, false]);
});

test("on Windows nothing is ever on, whatever the file says", () => {
  assert.deepEqual(switches(resolveConfigOnLoad(null, "absent", "windows")), [false, false]);
  for (const raw of [
    {},
    UNTOUCHED,
    { ...UNTOUCHED, learnAsked: true },
    { ...UNTOUCHED, learnPlaces: true, learnStamp: STAMP },
    { learnRules: 2, learnPlaces: true, learnHabits: true },
    { learnPlaces: "true" },
  ]) {
    const read = parsed(raw, "windows");
    assert.deepEqual(switches(read), [false, false], JSON.stringify(raw));
    assert.equal(read.learningBlockedByDamage, false);
  }
  assert.equal(parsed({ yolo: true }, "windows").config.yolo, true);
});

test("an inherited entry counts for nothing, and the file handed in is not changed", () => {
  const inherited = Object.create({ learnPlaces: false, learnAsked: true });
  assert.deepEqual(switches(resolveConfigOnLoad(inherited, "parsed", "macos")), [true, true], "an empty file");
  const raw = Object.freeze({ ...UNTOUCHED });
  resolveConfigOnLoad(raw, "parsed", "macos");
  assert.deepEqual(raw, UNTOUCHED);
});

test("what a start settles on is settled: read again, it says the same", () => {
  for (const raw of [{}, UNTOUCHED, { ...UNTOUCHED, learnAsked: true }, { ...UNTOUCHED, learnHabits: true }]) {
    const { config } = parsed(raw);
    assert.deepEqual(parsed(config).config, config, JSON.stringify(raw));
  }
});

test("a switch turned off, and Forget, survive the next start", () => {
  const { config } = resolveConfigOnLoad(null, "absent", "macos");
  const forgotten = parsed({ ...config, ...core.forgetPatch(50) });
  assert.deepEqual(switches(forgotten), [false, false]);
  assert.equal(forgotten.config.learnNoticeShown, true);
  assert.deepEqual(switches(parsed({ ...config, ...core.learnOffPatch("places", 50) })), [false, true]);
  // Also when the press is all that was written over a file from before.
  assert.deepEqual(switches(parsed({ ...UNTOUCHED, ...core.learnOffPatch("places", 50) })), [false, false]);
});
