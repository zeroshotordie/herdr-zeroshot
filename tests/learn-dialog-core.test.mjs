// The dialog's own rules for learning, apart from its drawing: which target a named place gives,
// what the header, the button and the footer say, and what the habit rules are told of a launch.
import assert from "node:assert/strict";
import test from "node:test";
import { HARBOR, HOME, habitOf, KESTREL, MARIGOLD, START, storeWith, today } from "./fixtures/learning.mjs";
import { importMod } from "./helpers.mjs";

const core = await importMod("learn-core.js");
const dialog = await importMod("submit-core.js");
const place = (path, more = {}) => ({
  path,
  name: path.slice(path.lastIndexOf("/") + 1),
  nicknames: [],
  approved: true,
  needsTick: false,
  used: "2031-05",
  agedOn: null,
  ...more,
});

test("a place gives its open space, the active one first, or a new space", () => {
  const spaces = [
    { id: "far", folder: KESTREL, machine: "made-up-box" },
    { id: "a", folder: `${KESTREL}/` },
    { id: "b", folder: "/srv/link", realFolder: KESTREL, active: true },
  ];
  const target = dialog.targetForPlace(place(KESTREL), { spaces });
  assert.deepEqual([target.spaceId, target.createNewSpace, target.machine], ["b", false, null]);
  assert.equal(dialog.targetForPlace(place(KESTREL), { spaces: spaces.slice(0, 2) }).spaceId, "a");
  const fresh = dialog.targetForPlace(place(KESTREL), { spaces: spaces.slice(0, 1) });
  assert.deepEqual(fresh, {
    spaceId: null,
    spaceName: "kestrel",
    machine: null,
    folder: KESTREL,
    createNewSpace: true,
    auto: { path: KESTREL, label: "kestrel", parent: null, newSpace: true },
  });
  assert.equal(dialog.targetForPlace(null, { spaces }), null);
  assert.equal(dialog.targetForPlace(place(KESTREL), { spaces, already: [START, KESTREL] }), null);
});

test("two places with one name show the folder that holds each", () => {
  const twin = place(`${HOME}/old/Kestrel`);
  const places = [place(KESTREL), twin, place(MARIGOLD)];
  const parent = (of, more = {}) => dialog.targetForPlace(of, { places, home: HOME, ...more }).auto.parent;
  assert.equal(parent(places[0]), "work");
  assert.equal(parent(twin), "old");
  assert.equal(parent(places[2]), null);
  assert.equal(dialog.parentLabel(`${HOME}/kestrel`, HOME), "~");
  assert.equal(dialog.parentLabel(`${HOME}/kestrel`, null), HOME.split("/").pop());
  assert.equal(dialog.parentLabel("/kestrel", HOME), "/");
});

test("a name of nothing a label keeps still gets words", () => {
  assert.equal(dialog.targetForPlace(place("/srv/\u202e--"), {}).auto.label, "the folder you named");
});

test("Enter takes the target that was drawn, and a hand pick as it is", () => {
  const [start, auto, hand] = [{ spaceId: "start" }, { spaceId: "auto" }, { spaceId: "hand" }];
  const at = (more) =>
    dialog.targetAtEnter({ target: auto, startTarget: start, shownTarget: null, targetOrigin: "auto", ...more });
  assert.equal(at({}), start, "nothing drawn yet");
  assert.equal(at({ shownTarget: start }), start);
  assert.equal(at({ shownTarget: auto }), auto);
  assert.equal(at({ target: hand, shownTarget: start, targetOrigin: "hand" }), hand);
});

test("a long name is shortened in the middle, whole characters only", () => {
  assert.equal(dialog.shortenMiddle("kestrel", 200), "kestrel");
  const long = "harbor-menu-of-the-old-town-with-the-long-name-v2";
  const short = dialog.shortenMiddle(long, 120);
  assert.match(short, /^harbor.*\u2026.*v2$/);
  assert.ok(dialog.textWidth(short) <= 120);
  const birds = "\u{1F426}".repeat(30);
  assert.match(dialog.shortenMiddle(birds, 100), /^\u{1F426}+\u2026\u{1F426}+$/u);
  assert.equal(dialog.shortenMiddle("mmmmmm", 1), "m\u2026");
});

test("the Launch button names the place and stays inside 210", () => {
  assert.equal(dialog.launchButtonText(null), null);
  assert.equal(dialog.launchButtonText({ label: "kestrel" }), "Launch in kestrel \u21b5");
  for (const label of ["W".repeat(80), "harbor-menu-of-the-old-town-v2", "\u6c7a".repeat(40), "i".repeat(200)]) {
    const text = dialog.launchButtonText({ label });
    assert.match(text, /^Launch in .+\u2026.+ \u21b5$/u);
    assert.ok(dialog.textWidth(text) + 22 <= core.LEARN_LIMITS.launchButtonWidth, label);
  }
});

test("the header says auto, new space, and the parent folder of a shared name", () => {
  const text = (more) => dialog.autoTargetText({ label: "kestrel", parent: null, newSpace: false, ...more });
  assert.deepEqual(text({}), { name: "kestrel", marks: ["auto"] });
  assert.deepEqual(text({ newSpace: true }), { name: "kestrel", marks: ["auto", "new space"] });
  assert.equal(text({ parent: "work" }).name, "kestrel in work");
});

test("a failed check says what was not done, short and in full", () => {
  const gone = dialog.placeCheckFailure({ label: "kestrel" }, "gone");
  assert.equal(gone.short, "kestrel is gone. Not launched.");
  assert.match(gone.full, /moved or deleted.*nothing was launched.*draft is kept/);
  const slow = dialog.placeCheckFailure({ label: "kestrel" }, "unknown");
  assert.equal(slow.short, "Could not check kestrel. Not launched.");
  assert.match(slow.full, /two seconds.*draft is kept/);
});

const HAND = (value, more = {}) => ({ value, source: "hand", ...more });

test("routing is told the habits of this kind only, a model for each agent", () => {
  let store = habitOf("fixing/large", { agent: HAND("codex"), effort: HAND("high"), model: HAND("gpt-5.4") });
  store = habitOf("fixing/large", { model: HAND("opus", { agent: "claude" }) }, store);
  store = habitOf("tests/small", { agent: HAND("claude") }, store);
  const on = { habits: true, start: "claude" };
  assert.deepEqual(dialog.learnedForRouting(on, store, "fixing/large", today()), {
    mainAgent: "claude",
    habit: { harness: "codex", effort: "high", models: { codex: "gpt-5.4", claude: "opus" } },
  });
  assert.deepEqual(dialog.learnedForRouting(on, store, "writing/small", today()), { mainAgent: "claude", habit: {} });
  assert.equal(dialog.learnedForRouting({ habits: false, start: "claude" }, store, "fixing/large", today()), null);
});

test("every kind of job has plain words", () => {
  assert.equal(dialog.kindWords("fixing/large"), "large fixes");
  assert.equal(dialog.kindWords("backend/medium"), "mid-size back-end jobs");
  const areas = core.KIND_AREAS.filter((area) => area !== core.GENERAL_AREA);
  const words = areas.map((area) => dialog.kindWords(`${area}/small`));
  assert.equal(new Set(words).size, areas.length);
  assert.ok(!words.includes("small jobs"), "no area falls back to the general word");
});

test("the footer's second line speaks only when learning has something to say", () => {
  const line = dialog.learnFooterLine;
  assert.equal(line(null, null), null);
  assert.equal(line({ habitPicks: {}, unavailableNote: "" }, "fixing/large"), null);
  assert.equal(line({ habitPicks: { harness: "codex" } }, "fixing/large"), "Your usual for large fixes");
  assert.equal(
    line({ habitPicks: {}, unavailableNote: "your usual Codex is not available" }, "fixing/large"),
    "Your usual Codex is not available",
  );
  assert.equal(
    line({ habitPicks: { effort: "high" }, unavailableNote: "your usual Codex is not available" }, "fixing/large"),
    "Your usual for large fixes \u00b7 your usual Codex is not available",
  );
  assert.match(
    dialog.learnFooterTip({ model: { label: "Sonnet" }, effort: "high" }),
    /would have picked Sonnet at high effort\.\nClick/,
  );
  assert.match(dialog.learnFooterTip(null), /^Click to see what/);
});

test("what the habit rules are told of a launch", () => {
  const launched = {
    kind: "fixing/large",
    sources: { harness: "hand", model: "builtin", effort: "hand" },
    launch: { harness: "codex", model: { id: "gpt-5.4" }, effort: "high" },
    handEffort: "max",
    typedEffort: "low",
    usable: ["claude", "codex"],
    installed: 2,
  };
  const told = (more = {}, store = storeWith([HARBOR])) => dialog.habitLaunch({ ...launched, ...more }, store, today());
  assert.deepEqual(told(), {
    kind: "fixing/large",
    picks: {
      agent: { value: "codex", source: "hand" },
      model: { value: "gpt-5.4", source: "builtin", agent: "codex" },
      effort: { value: "max", source: "hand" },
    },
    forced: false,
    singleAgent: false,
  });
  assert.equal(told({ sources: { effort: "typed" } }).picks.effort.value, "low", "the word typed");
  assert.equal(told({ sources: { effort: "habit" } }).picks.effort.value, "high", "what launched");
  assert.equal(told({ installed: 1 }).singleAgent, true);
  const usual = habitOf("fixing/large", { agent: HAND("codex") });
  assert.equal(told({ usable: ["claude"] }, usual).forced, true);
  assert.equal(told({}, usual).forced, false);
  assert.equal(told({ usable: ["claude"], kind: "tests/small" }, usual).forced, false, "another kind of job");
});

// ---- the strip and the card ----

test("the strip is offered once, and only where nothing else is going on", () => {
  const calm = { platform: "macos", otherNotice: false, inUse: false };
  assert.equal(dialog.offersLearning({}, calm), true);
  for (const config of [{ learnAsked: true }, { learnPlaces: true }, { learnHabits: true }]) {
    assert.equal(dialog.offersLearning(config, calm), false, JSON.stringify(config));
  }
  for (const busy of [{ platform: "windows" }, { otherNotice: true }, { inUse: true }]) {
    assert.equal(dialog.offersLearning({}, { ...calm, ...busy }), false, JSON.stringify(busy));
  }
});

test("a pick on its way is listed, after the habits, and not called one", () => {
  const picks = { agent: { value: "codex", source: "hand" } };
  const once = core.recordLaunchPicks(core.emptyLearned(), { kind: "fixing/small", picks }, today()).store;
  assert.deepEqual(dialog.habitRows(once, today()), [
    { kind: "fixing/small", active: false, text: "Small fixes: you picked codex on 1 day so far, not a habit yet" },
  ]);
  const both = dialog.habitRows(habitOf("fixing/large", picks, once), today());
  assert.deepEqual(
    both.map((row) => [row.kind, row.active]),
    [
      ["fixing/large", true],
      ["fixing/small", false],
    ],
  );
  assert.match(both[0].text, /, 3 days running$/);
});

/** Three kinds of habit row in one store: one Auto follows, one too old, one on its way. */
function mixedHabits() {
  const picks = { agent: HAND("codex") };
  const old = habitOf("tests/large", picks);
  old.habits = old.habits.map((state) => ({ ...state, confirmed: "2020-01-03", counted: "2020-01-03" }));
  const once = core.recordLaunchPicks(old, { kind: "fixing/small", picks }, today()).store;
  return habitOf("fixing/large", picks, once);
}

test("only what Auto still follows is called a habit, in the list, its button and both questions", () => {
  const store = mixedHabits();
  const rows = dialog.habitRows(store, today());
  assert.deepEqual(
    rows.map((row) => [row.kind, row.active]),
    [
      ["fixing/large", true],
      ["tests/large", false],
      ["fixing/small", false],
    ],
  );
  for (const row of rows) {
    assert.equal(row.active, core.activeHabit(store, row.kind, "agent", today()) === "codex", row.kind);
  }
  assert.equal(
    rows[1].text,
    "Large test jobs: you picked codex, 3 days running. That was over 180 days ago, so Auto no longer does",
  );
  assert.equal(dialog.habitCountText(rows), "1 habit and 2 saved picks");
  assert.equal(dialog.habitCountText(rows.slice(2)), "1 saved pick");
  assert.equal(dialog.habitCountText(rows.slice(0, 1)), "1 habit");
  assert.equal(dialog.learnSwitchQuestion("habits", false, store, today()).text.includes("1 habit and 2 saved"), true);
  assert.match(dialog.forgetQuestion(store, today(), null), /^This forgets 1 habit and 2 saved picks\. /);
});

test("Forget everything says the starting agent stays, only when one was chosen", () => {
  const store = storeWith([KESTREL], (had) => ({ ...had, blocked: [HARBOR] }));
  const stays = / Your starting agent setting stays\.$/;
  assert.match(dialog.forgetQuestion(store, today(), "codex"), stays);
  assert.match(dialog.forgottenText("codex"), stays);
  for (const none of [null, undefined, "builtin"]) {
    assert.doesNotMatch(dialog.forgetQuestion(store, today(), none), /starting agent/);
    assert.equal(dialog.forgottenText(none), dialog.LEARN_CARD.forgotten);
  }
  assert.match(
    dialog.forgetQuestion(store, today(), null),
    /^This forgets 1 place and 1 folder you said never to use\. /,
  );
});

test("a folder never to use is told by its name and what holds it, cleaned for the screen", () => {
  assert.deepEqual(dialog.neverRows([HARBOR, `${HOME}/kestrel`, "/srv/\u202e--"], HOME), [
    { path: HARBOR, title: "harbor", parent: "in work" },
    { path: `${HOME}/kestrel`, title: "kestrel", parent: "in ~" },
    { path: "/srv/\u202e--", title: "the folder you named", parent: "in srv" },
  ]);
});

test("the start question lists the one chosen before, marked, when it is not there now", () => {
  assert.deepEqual(dialog.startChoices(["claude"], "codex"), [
    { id: "claude", usable: true },
    { id: "codex", usable: false },
  ]);
  assert.deepEqual(dialog.startChoices(["claude"], "builtin"), []);
  assert.equal(dialog.startChoices(["claude", "codex"], "codex").length, 2);
});
