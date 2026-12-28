// What the folded dialog says of itself: how many settings are off Auto, the one line under the
// route, and the words about what is remembered and what is sent.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const compose = await importMod("submit-core.js");
const settings = await importMod("settings-core.js");
const catalog = await importMod("catalog.js");

const AUTO = {
  harness: "auto",
  model: "auto",
  effort: "auto",
  launchMode: "translate",
  defaultLaunchMode: "translate",
  focusOnLaunch: true,
  defaultFocusOnLaunch: true,
  targetOrigin: "start",
  placesOn: true,
};

test("the count on Customize is the number of settings held by hand", () => {
  const count = (more) => compose.countActiveOverrides({ ...AUTO, ...more });
  assert.equal(count({}), 0);
  for (const one of [
    { harness: "codex" },
    { model: "opus" },
    { effort: "high" },
    { launchMode: "raw" },
    { focusOnLaunch: false },
    { targetOrigin: "hand" },
  ]) {
    assert.equal(count(one), 1, JSON.stringify(one));
  }
  const all = { harness: "codex", model: "opus", effort: "max", launchMode: "raw", focusOnLaunch: false };
  assert.equal(count({ ...all, targetOrigin: "hand" }), 6);
});

test("what follows the defaults, or was never set, is not counted", () => {
  const count = (more) => compose.countActiveOverrides({ ...AUTO, ...more });
  assert.equal(count({ launchMode: "raw", defaultLaunchMode: "raw" }), 0);
  assert.equal(count({ launchMode: "polish" }), 0, "an older name of the same mode");
  assert.equal(count({ focusOnLaunch: false, defaultFocusOnLaunch: false }), 0);
  assert.equal(count({ focusOnLaunch: true, defaultFocusOnLaunch: false }), 1);
  assert.equal(count({ targetOrigin: "auto" }), 0);
  assert.equal(count({ targetOrigin: "hand", placesOn: false }), 0, "Auto moves nothing, so nothing is held");
  assert.equal(count({ harness: null, model: undefined, effort: "" }), 0);
  assert.equal(compose.countActiveOverrides({}), 0);
});

const named = (name, nicknames = []) => ({
  surface: name,
  place: { path: `/srv/sandbox/${name}`, name, nicknames },
});
const hint = (more) => compose.footerPlaceHint({ mode: "translate", ...more });

test("the footer's second line: the chip first, then the rewrite, then the habit, else nothing", () => {
  const kestrel = named("kestrel");
  const chip = { kind: "chip", place: kestrel.place, text: "Open in kestrel?" };
  const rewrite = { kind: "rewrite-hint", text: "May open in kestrel, checked during rewrite" };
  const habit = { kind: "habit", text: "Your usual for large fixes" };
  const all = { rawNoJudgeCandidate: kestrel, rewriteJudgeCandidate: kestrel, habitLine: habit.text };
  assert.deepEqual(hint(all), chip);
  assert.deepEqual(hint({ ...all, mode: "raw" }), chip);
  assert.deepEqual(hint({ ...all, rawNoJudgeCandidate: null }), rewrite);
  assert.deepEqual(hint({ ...all, rawNoJudgeCandidate: null, rewriteJudgeCandidate: null }), habit);
  for (const nothing of [{}, { habitLine: "" }, { habitLine: null }]) assert.equal(hint(nothing), null);
  assert.deepEqual(hint({ ...all, mode: "raw", rawNoJudgeCandidate: null }), habit, "Raw promises no rewrite");
});

test("the place is called what the person calls it, shortened in the middle when long", () => {
  assert.equal(hint({ rawNoJudgeCandidate: named("kestrel", ["birdhouse"]) }).text, "Open in birdhouse?");
  const long = hint({ rawNoJudgeCandidate: named("harbor-menu-of-the-old-town-with-the-long-name-v2") });
  assert.match(long.text, /^Open in harbor.*\u2026.*v2\?$/);
  assert.equal(hint({ rawNoJudgeCandidate: named("\u202e--") }).text, "Open in the folder you named?");
});

test("the words about privacy say what leaves, and never that nothing does", () => {
  assert.equal(
    compose.LEARN_PASSIVE_NOTICE,
    "ZeroShot remembers folders you use and picks you repeat, on this computer only. Switch off anytime.",
  );
  const { CLOUD_ROUTING_NOTICE, LEARN_CARD } = compose;
  assert.match(CLOUD_ROUTING_NOTICE, /sent to TypeSafe as you type/);
  assert.match(CLOUD_ROUTING_NOTICE, /stays off until you turn it on/);
  assert.match(CLOUD_ROUTING_NOTICE, /checks the rewrite of a large or unclear task/);
  assert.match(CLOUD_ROUTING_NOTICE, /the word you typed, never the folder's path or your other folders/);
  assert.match(LEARN_CARD.privacy, /one file on this computer/);
  assert.match(LEARN_CARD.privacy, /told the word you typed, and never the folder's path, your other folders/);
  assert.equal(LEARN_CARD.addFolder, "Add folder\u2026");
  assert.doesNotMatch(Object.values(LEARN_CARD).join(" "), /nothing (?:learned )?leaves|sends none/);
});

test("Settings names every launch mode; the dialog offers two of them", () => {
  const { COMPOSE_MODE_IDS, SETTINGS_MODE_LABELS, settingsModeNote } = settings;
  assert.deepEqual(
    Object.keys(SETTINGS_MODE_LABELS),
    catalog.LAUNCH_MODES.map((mode) => mode.id),
  );
  assert.deepEqual(Object.values(SETTINGS_MODE_LABELS), ["Translate", "Raw", "Always QA (needs Jev)"]);
  assert.deepEqual(COMPOSE_MODE_IDS, ["translate", "raw"]);
  const notes = Object.keys(SETTINGS_MODE_LABELS).map(settingsModeNote);
  assert.equal(new Set(notes).size, 3);
  assert.match(settingsModeNote("jev_qa"), /With Jev off this works as Translate/);
  assert.equal(settingsModeNote("jev_deep"), settingsModeNote("jev_qa"));
  assert.equal(settingsModeNote(undefined), settingsModeNote("translate"));
});
