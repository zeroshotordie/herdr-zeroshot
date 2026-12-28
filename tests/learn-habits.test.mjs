// How a habit forms, holds and ends (mods/zeroshot/learn-core.js), one test a rule: the value a
// person picked by hand on three different days running for one kind of job.

import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const {
  activeHabit,
  ageLearned,
  emptyLearned,
  HABIT_PARTS,
  habitStatus,
  LEARN_LIMITS,
  PICK_SOURCES,
  readLearned,
  recordLaunchPicks,
  removeHabit,
  serializeLearned,
} = await importMod("learn-core.js");

const KIND = "fixing/large";
/** One launch: `picks` maps a part to [value, source] or to [value, source, agent]. */
const launch = (picks, more = {}) => ({
  kind: KIND,
  picks: Object.fromEntries(
    Object.entries(picks).map(([part, [value, source, agent]]) => [part, { value, source, agent }]),
  ),
  ...more,
});
/** The store after the launches, each `[day, picks, more?]`. */
function after(launches, store = emptyLearned()) {
  for (const [day, picks, more] of launches) ({ store } = recordLaunchPicks(store, launch(picks, more), day));
  return store;
}
const day = (n) => `2031-03-${String(n).padStart(2, "0")}`;
/** Effort picked by hand on days 1, 2 and 3: a habit of "high". */
const HIGH = after([1, 2, 3].map((n) => [day(n), { effort: ["high", "hand"] }]));
const effortOn = (store, today, kind = KIND) => activeHabit(store, kind, "effort", today);
const stateOf = (store, part = "effort") => store.habits.find((state) => state.part === part);

test("the numbers the habit rules use are the ones the plan names", () => {
  assert.equal(LEARN_LIMITS.habitDaysToForm, 3);
  assert.equal(LEARN_LIMITS.habitPicksToEnd, 2);
  assert.equal(LEARN_LIMITS.habitMaxAgeDays, 180);
  assert.deepEqual(HABIT_PARTS, ["agent", "model", "effort"]);
  assert.deepEqual(PICK_SOURCES, ["hand", "typed", "habit", "pin", "start", "builtin"]);
});

test("a value picked by hand on three different days running becomes the habit, for each part", () => {
  const picks = { agent: ["codex", "hand"], model: ["gpt-5.4", "hand"], effort: ["high", "hand"] };
  const two = after([
    [day(1), picks],
    [day(2), picks],
  ]);
  assert.equal(activeHabit(two, KIND, "agent", day(2)), null);
  assert.equal(activeHabit(two, KIND, "model", day(2), "codex"), null);
  assert.equal(activeHabit(two, KIND, "effort", day(2)), null);
  const three = after([[day(3), picks]], two);
  assert.equal(activeHabit(three, KIND, "agent", day(3)), "codex");
  assert.equal(activeHabit(three, KIND, "model", day(3), "codex"), "gpt-5.4");
  assert.equal(activeHabit(three, KIND, "effort", day(3)), "high");
  // The days need not follow each other on the calendar: they are the days of this kind of job.
  const spread = after([day(1), day(9), day(20)].map((at) => [at, { effort: ["low", "hand"] }]));
  assert.equal(effortOn(spread, day(20)), "low");
});

test("what is kept for a part is the value tried, the days running, two days and the habit: no log", () => {
  assert.deepEqual(HIGH.habits, [
    {
      kind: KIND,
      part: "effort",
      agent: null,
      trying: "high",
      run: 3,
      counted: day(3),
      active: "high",
      confirmed: day(3),
      against: 0,
      agedOn: null,
    },
  ]);
  assert.deepEqual(emptyLearned().habits, []);
});

test("six retries in one afternoon are one day, and form nothing", () => {
  const sameDay = after(Array.from({ length: 6 }, () => [day(1), { effort: ["high", "hand"] }]));
  assert.equal(effortOn(sameDay, day(1)), null);
  assert.equal(stateOf(sameDay).run, 1);
  // The second and third time the same day change nothing at all.
  const once = after([[day(1), { effort: ["high", "hand"] }]]);
  const again = recordLaunchPicks(once, launch({ effort: ["high", "hand"] }), day(1));
  assert.deepEqual([again.changed, again.store], [false, once]);
  // Two days, the second with many launches, are two days.
  const twoDays = after([
    [day(1), { effort: ["high", "hand"] }],
    [day(2), { effort: ["high", "hand"] }],
    [day(2), { effort: ["high", "hand"] }],
    [day(2), { effort: ["high", "hand"] }],
  ]);
  assert.equal(effortOn(twoDays, day(2)), null);
  assert.equal(stateOf(twoDays).run, 2);
});

test("a typed setting word that decided the value is a hand pick", () => {
  const typed = after([
    [day(1), { effort: ["high", "typed"] }],
    [day(2), { effort: ["high", "hand"] }],
    [day(3), { effort: ["high", "typed"] }],
  ]);
  assert.equal(effortOn(typed, day(3)), "high");
});

test("another value by hand starts the count again from one", () => {
  const mixed = after([
    [day(1), { effort: ["high", "hand"] }],
    [day(2), { effort: ["high", "hand"] }],
    [day(3), { effort: ["low", "hand"] }],
    [day(4), { effort: ["high", "hand"] }],
    [day(5), { effort: ["high", "hand"] }],
  ]);
  assert.equal(effortOn(mixed, day(5)), null);
  assert.deepEqual([stateOf(mixed).trying, stateOf(mixed).run], ["high", 2]);
  assert.equal(effortOn(after([[day(6), { effort: ["high", "hand"] }]], mixed), day(6)), "high");
});

test("a value Auto chose and the person left alone clears the count, so scattered overrides form nothing", () => {
  for (const source of ["builtin", "start", "pin"]) {
    const scattered = after([
      [day(1), { effort: ["high", "hand"] }],
      [day(2), { effort: ["high", "hand"] }],
      [day(3), { effort: ["medium", source] }],
      [day(4), { effort: ["high", "hand"] }],
      [day(5), { effort: ["high", source] }],
      [day(6), { effort: ["high", "hand"] }],
      [day(7), { effort: ["medium", source] }],
      [day(8), { effort: ["high", "hand"] }],
    ]);
    assert.equal(effortOn(scattered, day(8)), null, source);
    assert.equal(stateOf(scattered).run, 1, source);
    // Nothing is kept once the count is cleared and there is no habit.
    const cleared = after([
      [day(1), { effort: ["high", "hand"] }],
      [day(2), { effort: ["medium", source] }],
    ]);
    assert.deepEqual(cleared.habits, [], source);
  }
  // A launch nobody touched, with nothing kept, changes nothing.
  const untouched = recordLaunchPicks(emptyLearned(), launch({ effort: ["medium", "builtin"] }), day(1));
  assert.equal(untouched.changed, false);
});

test("two hand picks running against the habit end it, the same day included", () => {
  const one = after([[day(4), { effort: ["low", "hand"] }]], HIGH);
  assert.equal(effortOn(one, day(4)), "high");
  assert.equal(stateOf(one).against, 1);
  const sameDay = after([[day(4), { effort: ["low", "hand"] }]], one);
  assert.equal(effortOn(sameDay, day(4)), null);
  assert.equal(stateOf(sameDay).active, null);
  const nextDay = after([[day(5), { effort: ["medium", "hand"] }]], one);
  assert.equal(effortOn(nextDay, day(5)), null);
  // What ended it is being tried like any value: it takes its own three days.
  assert.deepEqual([stateOf(sameDay).trying, stateOf(sameDay).run], ["low", 1]);
  const formed = after(
    [
      [day(5), { effort: ["low", "hand"] }],
      [day(6), { effort: ["low", "hand"] }],
    ],
    sameDay,
  );
  assert.equal(effortOn(formed, day(6)), "low");
});

test("one pick against the habit, then the habit again, ends nothing", () => {
  for (const back of ["hand", "typed", "habit"]) {
    const store = after(
      [
        [day(4), { effort: ["low", "hand"] }],
        [day(5), { effort: ["high", back] }],
        [day(6), { effort: ["low", "hand"] }],
      ],
      HIGH,
    );
    assert.equal(effortOn(store, day(6)), "high", back);
    assert.equal(stateOf(store).against, 1, back);
  }
});

test("a habit left alone is confirmed that day, so one in regular use never lapses", () => {
  let store = HIGH;
  // Every 170 days for some years, never touched by hand again.
  let at = new Date(Date.UTC(2031, 2, 3));
  for (let step = 0; step < 8; step += 1) {
    at = new Date(at.getTime() + 170 * 86400000);
    const today = at.toISOString().slice(0, 10);
    assert.equal(effortOn(store, today), "high", today);
    store = ageLearned(store, today).store;
    ({ store } = recordLaunchPicks(store, launch({ effort: ["high", "habit"] }), today));
    assert.equal(stateOf(store).confirmed, today);
  }
  // Left alone clears whatever else was being tried, and a pick against it no longer counts.
  const tried = after(
    [
      [day(4), { effort: ["low", "hand"] }],
      [day(5), { effort: ["high", "habit"] }],
    ],
    HIGH,
  );
  assert.deepEqual(
    [stateOf(tried).trying, stateOf(tried).run, stateOf(tried).counted, stateOf(tried).against],
    [null, 0, null, 0],
  );
  // A value the rules chose is no confirmation.
  const byRules = after([[day(9), { effort: ["high", "builtin"] }]], HIGH);
  assert.equal(stateOf(byRules).confirmed, day(3));
  // Picking the habit's value by hand confirms it too.
  assert.equal(stateOf(after([[day(9), { effort: ["high", "hand"] }]], HIGH)).confirmed, day(9));
});

test("a hand pick made while the habit's agent is missing or signed out counts for nothing", () => {
  const forced = recordLaunchPicks(HIGH, launch({ effort: ["low", "hand"] }, { forced: true }), day(4));
  assert.deepEqual([forced.changed, forced.store], [false, HIGH]);
  const twice = after(
    [
      [day(4), { agent: ["claude", "hand"], effort: ["low", "typed"] }, { forced: true }],
      [day(5), { agent: ["claude", "hand"], effort: ["low", "hand"] }, { forced: true }],
      [day(6), { agent: ["claude", "hand"], effort: ["low", "hand"] }, { forced: true }],
    ],
    HIGH,
  );
  assert.equal(twice, HIGH);
  // What the person left alone in that launch still counts as left alone.
  const left = after([[day(4), { effort: ["high", "habit"] }, { forced: true }]], HIGH);
  assert.equal(stateOf(left).confirmed, day(4));
});

test("no habit forms or applies for the general area, or for a kind that is no kind", () => {
  for (const kind of ["general/small", "general/medium", "general/large", "fixing", "fixing/huge", "", null, 7, {}]) {
    let store = emptyLearned();
    for (const n of [1, 2, 3, 4]) {
      const result = recordLaunchPicks(store, { ...launch({ effort: ["high", "hand"] }), kind }, day(n));
      assert.equal(result.changed, false, String(kind));
      store = result.store;
    }
    assert.deepEqual(store.habits, []);
    assert.equal(effortOn(HIGH, day(4), kind), null);
  }
  // A general habit that got into a store is not used.
  const sneaked = { ...HIGH, habits: [{ ...HIGH.habits[0], kind: "general/large" }] };
  assert.equal(effortOn(sneaked, day(4), "general/large"), null);
});

test("each kind of job has its own habits, and the kind may be given as jobKind() returned it", () => {
  const store = after(
    [1, 2, 3].map((n) => [day(n), { effort: ["low", "hand"] }, { kind: "tests/small" }]),
    HIGH,
  );
  assert.equal(effortOn(store, day(3)), "high");
  assert.equal(effortOn(store, day(3), "tests/small"), "low");
  assert.equal(effortOn(store, day(3), "tests/large"), null);
  assert.equal(effortOn(store, day(3), "fixing/small"), null);
  assert.equal(effortOn(store, day(3), { area: "tests", size: "small", id: "tests/small" }), "low");
  const byObject = after(
    [1, 2, 3].map((n) => [day(n), { effort: ["max", "hand"] }, { kind: { id: "writing/medium" } }]),
  );
  assert.equal(effortOn(byObject, day(3), "writing/medium"), "max");
});

test("a model habit is kept per agent and never applies to another agent", () => {
  const picks = { agent: ["codex", "hand"], model: ["gpt-5.4", "hand"] };
  const store = after([1, 2, 3].map((n) => [day(n), picks]));
  assert.equal(activeHabit(store, KIND, "model", day(3), "codex"), "gpt-5.4");
  assert.equal(activeHabit(store, KIND, "model", day(3), "claude"), null);
  assert.equal(activeHabit(store, KIND, "model", day(3)), null);
  assert.equal(activeHabit(store, KIND, "model", day(3), "--codex"), null);
  assert.equal(stateOf(store, "model").agent, "codex");
  // A model picked on another agent is that agent's own count, and leaves this one alone.
  const other = after(
    [4, 5, 6].map((n) => [day(n), { agent: ["claude", "builtin"], model: ["sonnet", "hand"] }]),
    store,
  );
  assert.equal(activeHabit(other, KIND, "model", day(6), "codex"), "gpt-5.4");
  assert.equal(activeHabit(other, KIND, "model", day(6), "claude"), "sonnet");
  // The agent may ride on the model pick itself; with no agent at all a model pick is not kept.
  const own = after([1, 2, 3].map((n) => [day(n), { model: ["sonnet", "hand", "claude"] }]));
  assert.equal(activeHabit(own, KIND, "model", day(3), "claude"), "sonnet");
  const none = after([1, 2, 3].map((n) => [day(n), { model: ["sonnet", "hand"] }]));
  assert.deepEqual(none.habits, []);
});

test("with one agent installed there is no agent habit, only model and effort", () => {
  const picks = { agent: ["codex", "hand"], model: ["gpt-5.4", "hand"], effort: ["high", "hand"] };
  const store = after([1, 2, 3].map((n) => [day(n), picks, { singleAgent: true }]));
  assert.equal(activeHabit(store, KIND, "agent", day(3)), null);
  assert.equal(stateOf(store, "agent"), undefined);
  assert.equal(activeHabit(store, KIND, "model", day(3), "codex"), "gpt-5.4");
  assert.equal(activeHabit(store, KIND, "effort", day(3)), "high");
});

test("a name History would not keep is not kept as a habit either", () => {
  const bad = [
    { agent: ["--dangerous", "hand"] },
    { agent: ["auto", "hand"] },
    { agent: ["co dex", "hand"] },
    { agent: [7, "hand"] },
    { effort: ["extreme", "hand"] },
    { effort: ["", "hand"] },
    { effort: [null, "hand"] },
    { model: ["../../x", "hand", "codex"] },
    { model: ["gpt 5", "hand", "codex"] },
    { model: ["auto", "hand", "codex"] },
    { model: ["gpt-5.4", "hand", "--codex"] },
    { effort: ["high", "clicked"] },
    { effort: ["high", null] },
    { effort: ["high"] },
  ];
  for (const picks of bad) {
    const store = after([1, 2, 3].map((n) => [day(n), picks]));
    assert.deepEqual(store.habits, [], JSON.stringify(picks));
  }
  for (const launched of [
    null,
    7,
    {},
    { kind: KIND },
    { kind: KIND, picks: "high" },
    { kind: KIND, picks: { effort: "high" } },
  ]) {
    const result = recordLaunchPicks(HIGH, launched, day(4));
    assert.deepEqual([result.changed, result.store], [false, HIGH]);
  }
  assert.equal(recordLaunchPicks(HIGH, launch({ effort: ["low", "hand"] }), "2031-02-30").store, HIGH);
  // Names are kept as History spells them.
  const spelled = after([1, 2, 3].map((n) => [day(n), { agent: [" Claude-Code ", "hand"], effort: ["HIGH", "hand"] }]));
  assert.equal(activeHabit(spelled, KIND, "agent", day(3)), "claude");
  assert.equal(effortOn(spelled, day(3)), "high");
});

test("a habit not confirmed for more than 180 days does not apply", () => {
  // Day 3 of March 2031 plus 180 days is 30 August.
  assert.equal(effortOn(HIGH, "2031-08-30"), "high");
  assert.equal(effortOn(HIGH, "2031-08-31"), null);
  assert.equal(effortOn(HIGH, "2033-01-01"), null);
  // A day in the future is read as today: a habit confirmed "next year" is not old, and not stuck.
  const ahead = { ...HIGH, habits: [{ ...HIGH.habits[0], confirmed: "2032-06-01" }] };
  assert.equal(effortOn(ahead, day(4)), "high");
  assert.equal(effortOn(HIGH, "2020-01-01"), "high");
  assert.equal(effortOn(HIGH, "not a day"), null);
  assert.equal(effortOn(HIGH, undefined), null);
  for (const store of [null, undefined, {}, { habits: "high" }]) assert.equal(effortOn(store, day(4)), null);
});

test("the age rule clears an old habit only on the second day it finds it old", () => {
  const first = ageLearned(HIGH, "2031-08-31");
  assert.equal(first.changed, true);
  assert.deepEqual(first.clearedHabits, []);
  assert.equal(stateOf(first.store).agedOn, "2031-08-31");
  assert.equal(HIGH.habits[0].agedOn, null);
  const sameDay = ageLearned(first.store, "2031-08-31");
  assert.deepEqual([sameDay.changed, sameDay.store, sameDay.clearedHabits], [false, first.store, []]);
  const second = ageLearned(first.store, "2031-09-01");
  assert.equal(second.changed, true);
  assert.equal(second.clearedHabits.length, 1);
  assert.equal(second.clearedHabits[0].active, "high");
  assert.deepEqual(second.store.habits, []);
  // On day 180 itself nothing is noted.
  assert.equal(ageLearned(HIGH, "2031-08-30").changed, false);
});

test("one launch with a wrong clock clears no habit, and a launch takes the note back", () => {
  const wrongClock = ageLearned(HIGH, "2040-01-01");
  assert.deepEqual(wrongClock.clearedHabits, []);
  assert.equal(stateOf(wrongClock.store).active, "high");
  assert.equal(stateOf(wrongClock.store).agedOn, "2040-01-01");
  const rightAgain = ageLearned(wrongClock.store, day(5));
  assert.deepEqual(rightAgain.clearedHabits, []);
  assert.deepEqual(rightAgain.store.habits, HIGH.habits);
  // Used on the day it was noted, it is confirmed and the note is gone.
  const used = after([["2040-01-01", { effort: ["high", "habit"] }]], wrongClock.store);
  assert.deepEqual([stateOf(used).agedOn, stateOf(used).confirmed], [null, "2040-01-01"]);
  assert.deepEqual(ageLearned(used, "2040-01-02").clearedHabits, []);
});

test("an old habit goes on the second day even while launches of its kind go ahead without it", () => {
  // As the dialog does it: first the age rule, then what launched.
  const launchOn = (store, today, source) =>
    after([[today, { effort: ["medium", source] }]], ageLearned(store, today).store);
  for (const source of ["builtin", "start", "pin"]) {
    const first = launchOn(HIGH, "2031-09-10", source);
    assert.equal(stateOf(first).agedOn, "2031-09-10", source);
    assert.equal(habitStatus(stateOf(first), "2031-09-10"), "lapsed");
    assert.deepEqual(launchOn(first, "2031-09-11", source).habits, [], source);
  }
  // A pick by hand is about the habit, so it takes the note back.
  const picked = after([["2031-09-10", { effort: ["high", "hand"] }]], ageLearned(HIGH, "2031-09-10").store);
  assert.deepEqual([stateOf(picked).agedOn, habitStatus(stateOf(picked), "2031-09-10")], [null, "active"]);
  assert.equal(habitStatus(stateOf(after([[day(1), { effort: ["low", "hand"] }]])), day(1)), "trying");
});

test("a value tried and then not picked for more than 180 days is cleared the same way", () => {
  const tried = after([
    [day(1), { effort: ["low", "hand"] }],
    [day(2), { effort: ["low", "hand"] }],
  ]);
  assert.equal(ageLearned(tried, "2031-08-29").changed, false);
  const first = ageLearned(tried, "2031-08-30");
  assert.deepEqual([first.changed, first.clearedHabits.length, first.store.habits.length], [true, 0, 1]);
  const second = ageLearned(first.store, "2031-08-31");
  assert.deepEqual([second.clearedHabits.length, second.store.habits.length], [1, 0]);
});

test("Remove in Settings clears the state, so the habit starts again from nothing", () => {
  const picks = { agent: ["codex", "hand"], model: ["gpt-5.4", "hand"], effort: ["high", "hand"] };
  const full = after([
    ...[1, 2, 3].map((n) => [day(n), picks]),
    ...[1, 2, 3].map((n) => [day(n), { model: ["sonnet", "hand", "claude"] }]),
    ...[1, 2, 3].map((n) => [day(n), { effort: ["low", "hand"] }, { kind: "tests/small" }]),
  ]);
  assert.equal(full.habits.length, 5);

  const effort = removeHabit(full, KIND, "effort");
  assert.equal(effort.removed, 1);
  assert.equal(effortOn(effort.store, day(3)), null);
  assert.equal(activeHabit(effort.store, KIND, "agent", day(3)), "codex");
  assert.equal(effortOn(effort.store, day(3), "tests/small"), "low");
  assert.equal(full.habits.length, 5);
  // From nothing: two more days are not enough, three are.
  const twoMore = after(
    [4, 5].map((n) => [day(n), { effort: ["high", "hand"] }]),
    effort.store,
  );
  assert.equal(effortOn(twoMore, day(5)), null);
  assert.equal(effortOn(after([[day(6), { effort: ["high", "hand"] }]], twoMore), day(6)), "high");

  const oneModel = removeHabit(full, KIND, "model", "claude");
  assert.equal(oneModel.removed, 1);
  assert.equal(activeHabit(oneModel.store, KIND, "model", day(3), "claude"), null);
  assert.equal(activeHabit(oneModel.store, KIND, "model", day(3), "codex"), "gpt-5.4");
  assert.equal(removeHabit(full, KIND, "model").removed, 2);
  const kind = removeHabit(full, { id: KIND });
  assert.equal(kind.removed, 4);
  assert.deepEqual(
    kind.store.habits.map((state) => state.kind),
    ["tests/small"],
  );
  for (const [what, part] of [
    ["research/small", null],
    ["general/large", null],
    [null, "effort"],
    [KIND, "speed"],
  ]) {
    const nothing = removeHabit(full, what, part);
    // The very store that was given: there is nothing to write.
    assert.equal(nothing.store, full, String(what));
    assert.equal(nothing.removed, 0);
  }
});

test("the reader drops a habit state the rules could not have written", () => {
  const good = { kind: KIND, part: "effort", trying: "high", run: 2, counted: day(2) };
  const active = { kind: KIND, part: "agent", active: "codex", confirmed: day(3), against: 1 };
  const model = { kind: "tests/small", part: "model", agent: "codex", trying: "gpt-5.4", run: 1, counted: day(1) };
  const bad = [
    { ...good, kind: "general/large" },
    { ...good, kind: "fixing/huge" },
    { ...good, kind: "fixing" },
    { ...good, part: "speed" },
    { ...good, part: null },
    { ...good, trying: "extreme" },
    { ...good, run: "2" },
    { ...good, run: 1.5 },
    { ...good, counted: "2031-02-30" },
    { ...good, counted: null },
    { ...active, active: "--flag" },
    { ...active, confirmed: "yesterday" },
    { ...model, agent: null },
    { ...model, agent: "co dex" },
    { ...model, trying: "../x" },
    { kind: KIND, part: "effort" },
    null,
    "high",
    [],
  ];
  const blank = {
    agent: null,
    trying: null,
    run: 0,
    counted: null,
    active: null,
    confirmed: null,
    against: 0,
    agedOn: null,
  };
  // Each on its own, so that none is dropped only for being the second of its kind and part.
  for (const one of bad) {
    const alone = readLearned(JSON.stringify({ version: 1, habits: [one] }));
    assert.deepEqual([alone.store.habits, alone.dropped], [[], 1], JSON.stringify(one));
  }
  // The same kind and part twice: the first is kept.
  const twice = [good, active, model, { ...good, trying: "low" }, { ...model, trying: "sonnet" }];
  const read = readLearned(JSON.stringify({ version: 1, habits: twice }));
  assert.equal(read.dropped, 2);
  assert.deepEqual(read.store.habits, [
    { ...blank, ...good },
    { ...blank, ...active },
    { ...blank, ...model },
  ]);
  // A model state of another agent is another state.
  const others = readLearned(JSON.stringify({ version: 1, habits: [model, { ...model, agent: "claude" }] }));
  assert.deepEqual([others.store.habits.length, others.dropped], [2, 0]);
});

test("the reader brings a count back inside what the rules allow", () => {
  const habit = (more) => ({ kind: KIND, part: "effort", trying: "high", run: 2, counted: day(2), ...more });
  const read = (more) => readLearned(JSON.stringify({ version: 1, habits: [habit(more)] })).store.habits[0];
  assert.equal(read({ run: 99 }).run, 3);
  assert.equal(read({ run: 0 }).run, 1);
  assert.equal(read({ run: -4 }).run, 1);
  // One pick against is the most a habit that still stands can have.
  assert.equal(read({ active: "low", confirmed: day(2), against: 7 }).against, 1);
  assert.equal(read({ active: "low", confirmed: day(2), against: -1 }).against, 0);
  assert.equal(read({ active: "low", confirmed: day(2), against: "1" }).against, 0);
  assert.equal(read({ against: 1 }).against, 0);
  // A model state's agent is kept only for a model; a day that is none is no day.
  assert.equal(read({ agent: "codex" }).agent, null);
  assert.equal(read({ agedOn: "2031-02-31" }).agedOn, null);
  assert.equal(read({ agedOn: day(4) }).agedOn, day(4));
  // What is kept of a state with no value being tried: no count either.
  const only = read({ trying: null, active: "low", confirmed: day(2) });
  assert.deepEqual([only.trying, only.run, only.counted, only.active], [null, 0, null, "low"]);
});

test("habit states are written and read back the same, and hold no more than 400", () => {
  const picks = { agent: ["codex", "hand"], model: ["gpt-5.4", "hand"], effort: ["high", "hand"] };
  const store = ageLearned(
    after([...[1, 2, 3].map((n) => [day(n), picks]), [day(4), { effort: ["low", "hand"] }]]),
    "2032-06-01",
  ).store;
  const read = readLearned(serializeLearned(store, day(4)));
  assert.deepEqual(read.store.habits, store.habits);
  assert.equal(read.dropped, 0);

  // 400 states being tried, on 400 agents: one more takes the place of the one counted longest ago.
  let full = emptyLearned();
  for (let index = 0; index < 400; index += 1) {
    const at = index === 17 ? "2030-01-01" : day(1);
    ({ store: full } = recordLaunchPicks(full, launch({ model: ["gpt-5.4", "hand", `agent-${index}`] }), at));
  }
  assert.equal(full.habits.length, 400);
  const more = after([[day(2), { effort: ["high", "hand"] }]], full);
  assert.equal(more.habits.length, 400);
  assert.equal(
    more.habits.some((state) => state.agent === "agent-17"),
    false,
  );
  assert.equal(more.habits.at(-1).part, "effort");
  // Habits themselves never make room: when all 400 are habits, a new value is not counted.
  const habits = { ...full, habits: full.habits.map((state) => ({ ...state, active: "gpt-5.4", confirmed: day(1) })) };
  const refused = recordLaunchPicks(habits, launch({ effort: ["high", "hand"] }), day(2));
  assert.deepEqual([refused.changed, refused.store], [false, habits]);
});
