// Decision D104: who gets the quota auto-switch turned on by a start, and when it may act. Beside
// it, what the settings file may say about the save command (D105).
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const core = await importMod("config-core.js");
const { DEFAULT_CONFIG, normalizeConfig, QUOTA_RULES_VERSION, quotaAutoSwitchEffective, resolveConfigOnLoad } = core;
const UNIX = ["macos", "linux"];

/** A start with this settings file, as it comes back from disk. */
const start = (raw, platform = "macos") =>
  resolveConfigOnLoad(typeof raw === "string" ? JSON.parse(raw) : JSON.parse(JSON.stringify(raw)), "parsed", platform)
    .config;
const quota = (config) => [config.quotaAutoSwitch, config.quotaRules, config.quotaNoticeShown];
const ON_AND_TOLD = [true, 2, true];
const ON_NOT_TOLD = [true, 2, false];
const OFF = [false, 2, true];

test("the defaults themselves stay off: only a start turns the switch on", () => {
  assert.equal(QUOTA_RULES_VERSION, 2);
  assert.deepEqual(quota(DEFAULT_CONFIG), [false, 0, false]);
  assert.deepEqual(quota(normalizeConfig(null)), [false, 0, false]);
});

test("a new install, and a file from before the switch: on, with nothing to announce", () => {
  for (const platform of UNIX) {
    assert.deepEqual(quota(resolveConfigOnLoad(null, "absent", platform).config), ON_AND_TOLD);
    assert.deepEqual(quota(start({}, platform)), ON_AND_TOLD);
    assert.deepEqual(quota(start({ yolo: true, quotaReservePct: 30 }, platform)), ON_AND_TOLD);
  }
});

test("a 1.4.0 file with the switch off: on, but it acts only once the line was shown", () => {
  for (const platform of UNIX) {
    const config = start({ quotaAutoSwitch: false, quotaReservePct: 30 }, platform);
    assert.deepEqual(quota(config), ON_NOT_TOLD);
    assert.equal(config.quotaReservePct, 30);
    assert.equal(quotaAutoSwitchEffective(config), false);
    assert.equal(quotaAutoSwitchEffective({ ...config, quotaNoticeShown: true }), true);
  }
  for (const quotaRules of [0, 1]) assert.deepEqual(quota(start({ quotaAutoSwitch: false, quotaRules })), ON_NOT_TOLD);
  assert.deepEqual(quota(start({ quotaRules: 1 })), ON_NOT_TOLD);
});

test("a 1.4.0 file with the switch on: that person chose it and is told nothing", () => {
  assert.deepEqual(quota(start({ quotaAutoSwitch: true })), ON_AND_TOLD);
  assert.deepEqual(quota(start({ quotaAutoSwitch: true, quotaNoticeShown: false })), ON_AND_TOLD);
});

test("an off given under the new rules stays off", () => {
  for (const more of [{}, { quotaNoticeShown: true }, { quotaNoticeShown: false }]) {
    const config = start({ quotaAutoSwitch: false, quotaRules: 2, ...more });
    assert.deepEqual(quota(config), OFF);
    assert.deepEqual(quota(start(config)), OFF, "and at every start after that");
  }
  assert.deepEqual(quota(start({ quotaRules: 2 })), OFF, "no switch is no yes");
  assert.deepEqual(quota(start({ quotaAutoSwitch: true, quotaRules: 3 })), [true, 3, true], "later rules are kept");
});

test("another setting saved before the line was shown does not let the switch act unannounced", () => {
  const first = start({ quotaAutoSwitch: false });
  const saved = normalizeConfig({ ...first, quotaReservePct: 35 });
  const next = start(saved);
  assert.deepEqual(quota(next), ON_NOT_TOLD);
  assert.equal(quotaAutoSwitchEffective(next), false);
  assert.deepEqual(quota(start({ ...saved, quotaNoticeShown: true })), ON_AND_TOLD);
  // Without that entry there is nothing that waits to be shown.
  assert.deepEqual(quota(start({ quotaAutoSwitch: true, quotaRules: 2 })), ON_AND_TOLD);
});

test("an entry of the wrong type leaves the switch off", () => {
  for (const odd of ['"false"', '"true"', "0", "1", "null", "[]", "{}"]) {
    assert.deepEqual(quota(start(`{"quotaAutoSwitch":${odd}}`)), OFF, odd);
    assert.deepEqual(quota(start(`{"quotaRules":2,"quotaAutoSwitch":${odd}}`)), OFF, odd);
  }
  for (const odd of ['"2"', "null", "true", "-1", "1.5", "1e999", "[]"]) {
    assert.deepEqual(quota(start(`{"quotaAutoSwitch":true,"quotaRules":${odd}}`)), OFF, odd);
  }
});

test("a damaged file, or Windows: the switch is off and nothing is marked as settled", () => {
  for (const platform of UNIX) {
    for (const state of ["damaged", "parsed"]) {
      const { config } = resolveConfigOnLoad([1], state, platform);
      assert.equal(config.quotaAutoSwitch, false);
      assert.equal(quotaAutoSwitchEffective(config), false);
    }
  }
  for (const raw of [{}, { quotaAutoSwitch: true }, { quotaAutoSwitch: true, quotaRules: 2, quotaNoticeShown: true }]) {
    assert.equal(start(raw, "windows").quotaAutoSwitch, false);
  }
  assert.equal(resolveConfigOnLoad(null, "absent", "windows").config.quotaAutoSwitch, false);
});

test("the quota switch and the learning switches are settled apart from each other", () => {
  const noLearning = start({ learnRules: 2, learnPlaces: false, learnHabits: false, quotaAutoSwitch: false });
  assert.deepEqual([noLearning.learnPlaces, ...quota(noLearning)], [false, ...ON_NOT_TOLD]);
  const oddLearning = start('{"learnPlaces":"yes"}');
  assert.deepEqual([oddLearning.learnPlaces, ...quota(oddLearning)], [false, ...ON_AND_TOLD]);
  const oddQuota = start('{"quotaAutoSwitch":"yes"}');
  assert.deepEqual([oddQuota.learnPlaces, ...quota(oddQuota)], [true, ...OFF]);
});

test("the switch acts only when it is on and the person was told", () => {
  for (const [quotaAutoSwitch, quotaNoticeShown, acts] of [
    [true, true, true],
    [true, false, false],
    [false, true, false],
    ["true", true, false],
    [true, 1, false],
  ]) {
    assert.equal(quotaAutoSwitchEffective({ quotaAutoSwitch, quotaNoticeShown }), acts);
  }
  for (const nothing of [null, undefined, {}]) assert.equal(quotaAutoSwitchEffective(nothing), false);
});

test("a malformed quotaNoticeShown value fails closed instead of switching on", () => {
  for (const bad of ["yes", 1, null, {}]) {
    const config = start({ quotaAutoSwitch: true, quotaRules: 2, quotaNoticeShown: bad });
    assert.deepEqual(quota(config), OFF);
    assert.equal(quotaAutoSwitchEffective(config), false);
  }
});

// ---- The save command ----

const save = (config) => [config.saveCommand, config.saveCommandInvalid];

test("a save command in the file is kept when it can be used", () => {
  assert.deepEqual(save(normalizeConfig(null)), [[], false]);
  for (const nothing of [null, "", []]) assert.deepEqual(save(normalizeConfig({ saveCommand: nothing })), [[], false]);
  const saveCommand = ["jot", "--", "{text}"];
  assert.deepEqual(save(normalizeConfig({ saveCommand })), [saveCommand, false]);
  assert.deepEqual(save(normalizeConfig({ saveCommand, saveCommandInvalid: true })), [saveCommand, false]);
});

test("one that cannot be used is marked, and stays marked until the person settles it", () => {
  for (const saveCommand of ["jot", 7, [7], ["jot", ""], ["jot", "a\nb"], {}]) {
    const config = normalizeConfig({ saveCommand });
    assert.deepEqual(save(config), [[], true], JSON.stringify(saveCommand));
    // Another setting is saved, which writes the emptied command to the file.
    const later = normalizeConfig({ ...config, quotaReservePct: 35 });
    assert.deepEqual(save(later), [[], true], "it has not become the notes file");
    assert.deepEqual(save(normalizeConfig({ ...later, ...core.saveCommandPatch([]) })), [[], false]);
    assert.deepEqual(save(normalizeConfig({ ...later, ...core.saveCommandPatch(["jot"]) })), [["jot"], false]);
  }
});
