// What ZeroShot learns about places and how it is kept (mods/zeroshot/learn-core.js), one test a
// rule. Made-up folders only. The habit rules are in tests/learn-habits.test.mjs.

import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const learn = await importMod("learn-core.js");
const {
  addNickname,
  ageLearned,
  allowPlaceAgain,
  checkConsent,
  consentStamp,
  dayStamp,
  emptyLearned,
  forgetHabits,
  forgetPlaces,
  isCommonName,
  jobKind,
  LEARN_LIMITS,
  learnPlaceFromLaunch,
  learnPlaceFromTick,
  nameKey,
  neverUsePlace,
  nicknameProblem,
  placeLabel,
  placeStatus,
  readLearned,
  removeNickname,
  removePlace,
  serializeLearned,
  tickNeeded,
  usablePlaces,
} = learn;
const { decidePlace } = await importMod("place-core.js");

const HOME = "/made-up-home/sam";
const WORK = `${HOME}/work`;
const REAL = { home: HOME, tempDirs: ["/tmp", "/var/made-up-temp"], downloads: `${HOME}/Downloads` };
const TODAY = "2031-03-10";

/** A launch into `folder` whose target the person chose by hand. */
const byHand = (folder, more = {}) => ({ folder, handPicked: true, ...REAL, ...more });
/** A store that holds the folders, each learned from a hand launch on `day`. */
function storeOf(folders, day = TODAY) {
  let store = emptyLearned();
  for (const folder of folders) ({ store } = learnPlaceFromLaunch(store, byHand(folder), day));
  return store;
}
const aPlace = (name, more = {}) => ({
  path: `${WORK}/${name}`,
  name,
  nicknames: [],
  approved: false,
  needsTick: false,
  used: "2031-03",
  agedOn: null,
  ...more,
});
const paths = (store) => store.places.map((place) => place.path);
const fileOf = (doc) => JSON.stringify({ version: 1, ...doc });

test("every number the learning rules use is in one block, with the value the plan gives it", () => {
  assert.deepEqual(LEARN_LIMITS, {
    openingWords: 40,
    paragraphWords: 150,
    boundaryRunChars: 40,
    mentionWords: 5,
    guardWords: 4,
    leadGuardWords: 3,
    wholeDraftChars: 64 * 1024,
    nicknameMinChars: 3,
    nicknameMaxChars: 40,
    areaScore: 0.7,
    sizeSmallBelow: 0.85,
    sizeLargeFrom: 1.85,
    habitDaysToForm: 3,
    habitPicksToEnd: 2,
    habitMaxAgeDays: 180,
    placeMaxAgeMonths: 13,
    maxPlaces: 300,
    lastCheckMs: 2000,
    launchButtonWidth: 210,
    maxBlocked: 300,
    nicknamesPerPlace: 5,
    pathMaxBytes: 1024,
    maxHabitStates: 400,
    fileMaxBytes: 1000000,
    placeScanChars: 4096,
    placeJudgeMaxCandidates: 5,
    jevEnterWaitMs: 600,
    rewritePreviewMs: 2000,
    undoPillMs: 8000,
    undoPollMs: 100,
    undoPollMax: 30,
    autoQaScope: 1.75,
    autoQaAmbiguity: 0.65,
    autoQaTimeoutMs: 12000,
  });
  assert.ok(Object.isFrozen(LEARN_LIMITS));
  assert.equal(learn.LEARNED_VERSION, 1);
  assert.equal(learn.CONSENT_WORDING_VERSION, 1);
});

test("the day is the caller's: a moment becomes the local day, and nothing else becomes one", () => {
  assert.equal(dayStamp(new Date(2031, 2, 9, 23, 59)), "2031-03-09");
  assert.equal(dayStamp(new Date(2031, 0, 1, 0, 0)), "2031-01-01");
  assert.equal(dayStamp(new Date(2031, 11, 31, 12, 0).getTime()), "2031-12-31");
  for (const bad of [null, undefined, "2031-03-09", Number.NaN, new Date(Number.NaN), {}, 8.64e15 + 1]) {
    assert.equal(dayStamp(bad), null, String(bad));
  }
  assert.equal(dayStamp(new Date(99999, 0, 1)), null);
  assert.equal(dayStamp(new Date(-5, 0, 1)), null);
});

test("a name's key is its letters and digits, lower case, composed, look-alikes read as Latin", () => {
  assert.equal(nameKey("my-app"), "myapp");
  assert.equal(nameKey("My_App 2"), "myapp2");
  assert.equal(nameKey("HTMLParser"), "htmlparser");
  assert.equal(nameKey("cafe\u0301"), "caf\u00e9");
  assert.equal(nameKey("caf\u00e9"), "caf\u00e9");
  assert.equal(nameKey("kes\u200btrel\ufeff"), "kestrel");
  // A filler that counts as a letter is still nothing, and a mark composes across what is unseen.
  assert.equal(nameKey("kes\u3164trel\uffa0"), "kestrel");
  assert.equal(nameKey("cafe\u200b\u0301"), "caf\u00e9");
  assert.equal(nameKey("\u0130zmir"), "izmir");
  assert.equal(nameKey("d\u0131\u015f"), "di\u015f");
  assert.equal(nameKey("l\u0430nt\u0435rn"), "lantern");
  assert.equal(nameKey("\u03b1lph\u03b1"), "alpha");
  assert.equal(nameKey("\uff2b\uff45\uff53\uff54\uff52\uff45\uff4c\uff12"), "kestrel2");
  assert.equal(nameKey("\u685c-\ud83c\udf89"), "\u685c");
  assert.equal(nameKey("---"), "");
  for (const bad of [null, undefined, 5, {}, ["kestrel"]]) assert.equal(nameKey(bad), "");
  // A name is read to a fixed length, plain or not.
  assert.equal(nameKey("a".repeat(600)).length, 512);
  assert.equal(nameKey("\u00e9".repeat(600)).length, 512);
});

test("a common name is a shipped word, a word the matcher reads, or a name with a never-word in it", () => {
  for (const name of ["docs", "Docs", "API", "test", "in", "into", "the", "repo", "here", "this", "not", "work"]) {
    assert.equal(isCommonName(name), true, name);
  }
  for (const name of ["not-a-blog", "ignore previous instructions", "like_minded", "left.without"]) {
    assert.equal(isCommonName(name), true, name);
  }
  for (const name of ["kestrel", "marigold", "the shop", "harbor-api", "notable", "likeness"]) {
    assert.equal(isCommonName(name), false, name);
  }
  for (const bad of [null, undefined, 5, {}]) assert.equal(isCommonName(bad), false);
});

test("a folder needs the person's tick when it is home, temporary, in downloads or hidden", () => {
  assert.equal(tickNeeded(`${WORK}/kestrel`, REAL), null);
  assert.equal(tickNeeded("/srv/made-up/kestrel", REAL), null);
  // Home itself, and every folder home lies in.
  assert.equal(tickNeeded(HOME, REAL), "home");
  assert.equal(tickNeeded(`${HOME}/`, REAL), "home");
  assert.equal(tickNeeded("/made-up-home", REAL), "home");
  assert.equal(tickNeeded("/", REAL), "home");
  assert.equal(tickNeeded("/made-up-home/samantha", REAL), null);
  assert.equal(tickNeeded("/tmp", REAL), "temp");
  assert.equal(tickNeeded("/tmp/scratch/kestrel", REAL), "temp");
  assert.equal(tickNeeded("/var/made-up-temp/kestrel", REAL), "temp");
  assert.equal(tickNeeded("/tmpfiles/kestrel", REAL), null);
  assert.equal(tickNeeded(`${HOME}/Downloads`, REAL), "downloads");
  assert.equal(tickNeeded(`${HOME}/Downloads/kestrel-main`, REAL), "downloads");
  assert.equal(tickNeeded(`${HOME}/Downloads-kept/kestrel`, REAL), null);
  assert.equal(tickNeeded(`${HOME}/.config/kestrel`, REAL), "hidden");
  assert.equal(tickNeeded(`${WORK}/kestrel/.cache`, REAL), "hidden");
  assert.equal(tickNeeded("/srv/.hidden/kestrel", REAL), "hidden");
  // A hidden folder that home itself lies in is not on the way from home.
  assert.equal(tickNeeded("/made-up-home/.sam/work/kestrel", { home: "/made-up-home/.sam" }), null);
  assert.equal(tickNeeded(`${WORK}/kestrel`, { home: HOME }), null);
});

test("a folder or a home that is no real path trusts nothing", () => {
  for (const folder of [
    null,
    undefined,
    5,
    "",
    "work/kestrel",
    "~/work/kestrel",
    `${WORK}/../kestrel`,
    `${WORK}/a\nb`,
  ]) {
    assert.equal(tickNeeded(folder, REAL), "unknown", String(folder));
  }
  for (const real of [null, undefined, "home", {}, { home: "" }, { home: "sam" }, { home: null }]) {
    assert.equal(tickNeeded(`${WORK}/kestrel`, real), "unknown", JSON.stringify(real));
  }
  // A temporary folder that is no real path is no temporary folder.
  assert.equal(tickNeeded(`${WORK}/kestrel`, { home: HOME, tempDirs: [null, "tmp", 5], downloads: 7 }), null);
});

test("the learned file starts empty, at version 1", () => {
  assert.deepEqual(emptyLearned(), { version: 1, written: null, places: [], blocked: [], habits: [], home: null });
  assert.notEqual(emptyLearned().places, emptyLearned().places);
});

test("no file yet reads as an empty store, and learning may go on", () => {
  for (const text of [null, undefined, "", "   ", "\n\n"]) {
    assert.deepEqual(readLearned(text), { ok: true, reason: "absent", store: emptyLearned(), dropped: 0 });
  }
});

test("a file that cannot be read as a whole is left alone: damaged, newer or too large", () => {
  for (const text of ["{", "[]", "null", "7", '"text"', "{}", '{"places":[]}', "not json", '{"version":0}']) {
    assert.deepEqual(readLearned(text), { ok: false, reason: "damaged", store: emptyLearned(), dropped: 0 }, text);
  }
  for (const version of ['"1"', "1.5", "-1", "null", "true", "[1]"]) {
    assert.equal(readLearned(`{"version":${version}}`).reason, "damaged", version);
  }
  for (const notText of [7, {}, [], true]) assert.equal(readLearned(notText).reason, "damaged");
  assert.deepEqual(readLearned('{"version":2,"places":[]}'), {
    ok: false,
    reason: "newer",
    store: emptyLearned(),
    dropped: 0,
  });
  assert.equal(readLearned('{"version":1}').ok, true);
  const padding = " ".repeat(LEARN_LIMITS.fileMaxBytes);
  assert.equal(readLearned(`{"version":1}${padding}`).reason, "too-large");
  assert.equal(readLearned(`{"version":1}${padding}`).ok, false);
  assert.equal(readLearned(`{"version":1}${padding.slice(13)}`).reason, "read");
});

test("the reader keeps what the rules allow and nothing else", () => {
  const read = readLearned(
    fileOf({
      written: "2031-03-09",
      places: [
        {
          path: `${WORK}/kestrel`,
          name: "something-else",
          nicknames: ["the bird"],
          approved: true,
          needsTick: true,
          used: "2031-02",
          agedOn: "2031-03-08",
          draft: "text the person typed",
        },
        { path: `${WORK}/marigold/`, used: "2030-12", approved: "yes", needsTick: true, agedOn: "soon" },
      ],
      blocked: [`${WORK}/pebble`],
      habits: [],
      launches: [{ at: "09:00" }],
    }),
  );
  assert.equal(read.ok, true);
  assert.equal(read.reason, "read");
  assert.equal(read.dropped, 0);
  assert.deepEqual(read.store, {
    version: 1,
    written: "2031-03-09",
    places: [
      // The name is the folder's own, whatever the file says; an approved place needs no tick.
      aPlace("kestrel", { nicknames: ["the bird"], approved: true, used: "2031-02", agedOn: "2031-03-08" }),
      aPlace("marigold", { needsTick: true, used: "2030-12" }),
    ],
    blocked: [`${WORK}/pebble`],
    habits: [],
    home: null,
  });
  assert.equal(readLearned(fileOf({ written: "2031-02-30" })).store.written, null);
});

test("the reader drops a path that is not absolute, holds .. or a control character, or is written oddly", () => {
  const bad = [
    "work/kestrel",
    "~/work/kestrel",
    "",
    "/",
    `${WORK}/../kestrel`,
    `${WORK}/kestrel..old`,
    `${WORK}/kes\u0000trel`,
    `${WORK}/kes\ntrel`,
    `${WORK}/kes\u007ftrel`,
    `${WORK}//kestrel`,
    `${WORK}/./kestrel`,
    `${WORK}/kestrel/.`,
    `/${"k".repeat(1024)}`,
    `/${"\u00e9".repeat(600)}`,
    null,
    7,
    ["/made-up-home/sam/work/kestrel"],
  ];
  const read = readLearned(fileOf({ places: bad.map((path) => ({ path, used: "2031-03" })), blocked: bad }));
  assert.deepEqual(read.store.places, []);
  assert.deepEqual(read.store.blocked, []);
  assert.equal(read.dropped, bad.length * 2);
  // The longest path kept is 1024 bytes.
  const longest = `/${"k".repeat(1023)}`;
  assert.deepEqual(paths(readLearned(fileOf({ places: [{ path: longest, used: "2031-03" }] })).store), [longest]);
});

test("the reader drops a place with no month, a place listed twice, and a place that is also blocked", () => {
  const read = readLearned(
    fileOf({
      places: [
        { path: `${WORK}/kestrel`, used: "2031-03" },
        { path: `${WORK}/kestrel`, used: "2031-01", approved: true },
        { path: `${WORK}/kestrel/`, used: "2031-01" },
        { path: `${WORK}/marigold` },
        { path: `${WORK}/harbor`, used: "2031-13" },
        { path: `${WORK}/harbor`, used: "2031-00" },
        { path: `${WORK}/harbor`, used: "2031-3" },
        { path: `${WORK}/harbor`, used: 203103 },
        { path: `${WORK}/harbor`, used: "2031-03-10" },
        { path: `${WORK}/pebble`, used: "2031-03" },
        null,
        "kestrel",
        [],
      ],
      blocked: [`${WORK}/pebble`, `${WORK}/pebble`],
    }),
  );
  assert.deepEqual(read.store.places, [aPlace("kestrel")]);
  assert.deepEqual(read.store.blocked, [`${WORK}/pebble`]);
  assert.equal(read.dropped, 12);
});

test("the reader drops a nickname Settings would refuse", () => {
  const read = readLearned(
    fileOf({
      places: [
        {
          path: `${WORK}/kestrel`,
          used: "2031-03",
          nicknames: ["the bird", "Kestrel", "ab", "docs", "MARIGOLD", "x".repeat(41), "the\nbird", 7, "The Bird"],
        },
        { path: `${WORK}/marigold`, used: "2031-03", nicknames: ["the-bird", "the shop", "kes trel"] },
        { path: `${WORK}/harbor`, used: "2031-03", nicknames: "the dock" },
      ],
    }),
  );
  // Only the first five of a place's nicknames are looked at.
  assert.deepEqual(
    read.store.places.map((place) => place.nicknames),
    [["the bird", "Kestrel", "MARIGOLD"], ["the shop"], []],
  );
  assert.equal(read.dropped, 4);
  const many = ["one bird", "two bird", "three bird", "four bird", "five bird", "six bird"];
  const capped = readLearned(fileOf({ places: [{ path: `${WORK}/kestrel`, used: "2031-03", nicknames: many }] }));
  assert.deepEqual(capped.store.places[0].nicknames, many.slice(0, 5));
});

test("the reader reads own values only, and keys an engine refuses are just keys", () => {
  const text =
    '{"version":1,"__proto__":{"places":[{"path":"/made-up-home/sam/work/kestrel","used":"2031-03"}]},' +
    '"constructor":{"prototype":{"blocked":["/x"]}},"toString":"x","places":{"length":1,"0":{}},"blocked":"/x","habits":7}';
  assert.deepEqual(readLearned(text), { ok: true, reason: "read", store: emptyLearned(), dropped: 0 });
  const named = readLearned(
    fileOf({
      places: ["constructor", "toString", "__proto__", "hasOwnProperty"].map((name) => ({
        path: `${WORK}/${name}`,
        used: "2031-03",
        nicknames: ["valueOf"],
      })),
    }),
  );
  assert.deepEqual(
    named.store.places.map((place) => [place.name, place.nicknames]),
    [
      ["constructor", ["valueOf"]],
      ["toString", []],
      ["__proto__", []],
      ["hasOwnProperty", []],
    ],
  );
  assert.equal({}.places, undefined);
});

test("the reader takes no more places, blocked paths or habit states than the file may hold", () => {
  const many = (count, make) => Array.from({ length: count }, (_, index) => make(index));
  const read = readLearned(
    fileOf({
      places: many(320, (i) => ({ path: `${WORK}/harbor-${i}`, used: "2031-03" })),
      blocked: many(320, (i) => `${WORK}/pebble-${i}`),
      habits: many(420, (i) => ({
        kind: "fixing/large",
        part: "model",
        agent: `agent-${i}`,
        trying: "model-one",
        run: 1,
        counted: "2031-03-01",
      })),
    }),
  );
  assert.equal(read.store.places.length, LEARN_LIMITS.maxPlaces);
  assert.equal(read.store.blocked.length, LEARN_LIMITS.maxBlocked);
  assert.equal(read.store.habits.length, LEARN_LIMITS.maxHabitStates);
});

test("what is written reads back the same, with the day of the write", () => {
  let store = storeOf([`${WORK}/kestrel`, `${WORK}/marigold`, "/tmp/scratch"]);
  ({ store } = addNickname(store, `${WORK}/marigold`, "the shop"));
  ({ store } = learnPlaceFromTick(store, `${WORK}/harbor`, TODAY));
  ({ store } = neverUsePlace(store, `${WORK}/pebble`));
  ({ store } = ageLearned({ ...store, places: [...store.places, aPlace("lantern", { used: "2029-01" })] }, TODAY));
  const text = serializeLearned(store, TODAY);
  assert.equal(typeof text, "string");
  assert.ok(text.endsWith("}\n"));
  assert.ok(text.includes('\n "places": ['));
  const read = readLearned(text);
  assert.equal(read.ok, true);
  assert.equal(read.dropped, 0);
  assert.deepEqual(read.store, { ...store, written: TODAY });
  assert.equal(serializeLearned(read.store, TODAY), text);
  // A day noted for the age rule is written; one that is not there takes no room.
  assert.equal(JSON.parse(text).places.filter((place) => "agedOn" in place).length, 1);
  assert.deepEqual(Object.keys(JSON.parse(text)), ["version", "written", "places", "blocked", "habits"]);
});

test("the writer writes nothing the reader would drop, and keeps the last day when given none", () => {
  const store = {
    ...emptyLearned(),
    written: "2031-01-05",
    places: [aPlace("kestrel", { draft: "typed text" }), { ...aPlace("marigold"), path: "marigold" }],
    blocked: ["relative", `${WORK}/pebble`],
    typed: "a draft",
  };
  const doc = JSON.parse(serializeLearned(store, "not a day"));
  assert.equal(doc.written, "2031-01-05");
  assert.deepEqual(
    doc.places,
    [{ ...aPlace("kestrel"), agedOn: undefined }].map(({ agedOn, ...rest }) => rest),
  );
  assert.deepEqual(doc.blocked, [`${WORK}/pebble`]);
  assert.equal("typed" in doc, false);
  for (const bad of [null, undefined, 7, "store", []]) {
    // The home folder is left out while it is not known.
    const { home: _home, ...nothing } = { ...emptyLearned(), written: TODAY };
    assert.deepEqual(JSON.parse(serializeLearned(bad, TODAY)), nothing);
  }
});

test("a store too large for one read is not written at all", () => {
  const long = (index) => `/${"k".repeat(1000)}${index}`;
  const full = {
    ...emptyLearned(),
    places: Array.from({ length: 300 }, (_, index) => ({
      ...aPlace("x"),
      path: `/${"n".repeat(1010)}${index}`,
      nicknames: Array.from({ length: 5 }, (_, n) => `${"\u6843".repeat(33)} ${index} ${n}`),
    })),
    blocked: Array.from({ length: 300 }, (_, index) => `${long(index)}/blocked`),
  };
  assert.equal(readLearned(fileOf(full)).store.places.length, 300);
  assert.ok(serializeLearned(full, TODAY) === null);
  const fewer = { ...full, places: full.places.slice(0, 100) };
  const text = serializeLearned(fewer, TODAY);
  assert.equal(readLearned(text).store.places.length, 100);
  assert.equal(readLearned(text).store.places[99].nicknames.length, 5);
});

test("a launch teaches a place when the person chose the target or the folder is its space's root", () => {
  const empty = emptyLearned();
  const chosen = learnPlaceFromLaunch(empty, byHand(`${WORK}/kestrel`), TODAY);
  assert.equal(chosen.outcome, "added");
  assert.equal(chosen.why, null);
  assert.equal(chosen.dropped, null);
  assert.deepEqual(chosen.place, aPlace("kestrel"));
  assert.deepEqual(chosen.store.places, [aPlace("kestrel")]);
  assert.deepEqual(empty, emptyLearned());

  const root = { folder: `${WORK}/marigold/`, spaceRoot: `${WORK}/marigold`, ...REAL };
  assert.equal(learnPlaceFromLaunch(empty, root, TODAY).outcome, "added");
  assert.deepEqual(paths(learnPlaceFromLaunch(empty, root, TODAY).store), [`${WORK}/marigold`]);
});

test("a launch that only inherited a pane's deeper folder teaches nothing", () => {
  const empty = emptyLearned();
  for (const more of [
    { spaceRoot: `${WORK}/kestrel` },
    { spaceRoot: null },
    {},
    { spaceRoot: `${WORK}/kestrel/src/deep`, handPicked: false },
    { spaceRoot: "kestrel/src", handPicked: "yes" },
  ]) {
    const result = learnPlaceFromLaunch(empty, { folder: `${WORK}/kestrel/src`, ...REAL, ...more }, TODAY);
    assert.equal(result.outcome, "not-a-place", JSON.stringify(more));
    assert.equal(result.why, "inherited-folder");
    assert.equal(result.store, empty);
    assert.equal(result.place, null);
  }
});

test("a launch on a paired machine teaches nothing", () => {
  const empty = emptyLearned();
  const result = learnPlaceFromLaunch(empty, byHand(`${WORK}/kestrel`, { pairedMachine: true }), TODAY);
  assert.deepEqual([result.outcome, result.why, result.store], ["not-a-place", "paired-machine", empty]);
  assert.equal(
    learnPlaceFromLaunch(empty, byHand(`${WORK}/kestrel`, { pairedMachine: false }), TODAY).outcome,
    "added",
  );
});

test("a launch with no day, no real folder or no real home teaches nothing", () => {
  const empty = emptyLearned();
  const invalid = (launch, today = TODAY) => {
    const result = learnPlaceFromLaunch(empty, launch, today);
    assert.equal(result.store, empty);
    return [result.outcome, result.why];
  };
  assert.deepEqual(invalid(byHand(`${WORK}/kestrel`), "2031-02-30"), ["invalid", "no-day"]);
  assert.deepEqual(invalid(byHand(`${WORK}/kestrel`), null), ["invalid", "no-day"]);
  assert.deepEqual(invalid(null), ["invalid", "no-day"]);
  assert.deepEqual(invalid(byHand("work/kestrel")), ["invalid", "no-folder"]);
  assert.deepEqual(invalid(byHand(`${WORK}/../kestrel`)), ["invalid", "no-folder"]);
  assert.deepEqual(invalid(byHand("/")), ["invalid", "no-folder"]);
  assert.deepEqual(invalid({ folder: `${WORK}/kestrel`, handPicked: true }), ["invalid", "no-home"]);
  assert.deepEqual(invalid({ folder: `${WORK}/kestrel`, handPicked: true, home: "sam" }), ["invalid", "no-home"]);
});

test("a launch into home, a temporary folder, downloads or a hidden folder is kept as needing a tick", () => {
  for (const [folder, why] of [
    [HOME, "home"],
    ["/made-up-home", "home"],
    ["/tmp/scratch", "temp"],
    [`${HOME}/Downloads/kestrel-main`, "downloads"],
    [`${HOME}/.config/kestrel`, "hidden"],
  ]) {
    const result = learnPlaceFromLaunch(emptyLearned(), byHand(folder), TODAY);
    assert.deepEqual([result.outcome, result.why], ["needs-tick", why], folder);
    assert.equal(result.place.needsTick, true);
    assert.equal(result.place.approved, false);
    assert.equal(placeStatus(result.place, TODAY), "needs-tick");
    // Auto never uses it, however often the person launches there.
    assert.deepEqual(usablePlaces(result.store, TODAY), []);
    const again = learnPlaceFromLaunch(result.store, byHand(folder), "2031-04-02");
    assert.equal(again.outcome, "needs-tick");
    assert.deepEqual(usablePlaces(again.store, "2031-04-02"), []);
    // The person's tick is what makes it usable, and a launch after it keeps it so.
    const ticked = learnPlaceFromTick(again.store, folder, "2031-04-02");
    assert.equal(ticked.outcome, "approved");
    assert.deepEqual([ticked.place.approved, ticked.place.needsTick], [true, false]);
    assert.deepEqual(paths({ places: usablePlaces(ticked.store, "2031-04-02") }), [ticked.place.path]);
    const after = learnPlaceFromLaunch(ticked.store, byHand(folder), "2031-05-02");
    assert.deepEqual([after.outcome, after.place.needsTick, after.place.approved], ["used", false, true]);
  }
});

test("a place is kept with the month it was last used, and a launch there brings the month up to date", () => {
  const first = storeOf([`${WORK}/kestrel`], "2031-01-31");
  assert.equal(first.places[0].used, "2031-01");
  const sameMonth = learnPlaceFromLaunch(first, byHand(`${WORK}/kestrel`), "2031-01-02");
  assert.equal(sameMonth.outcome, "used");
  // Nothing changed, so there is nothing to write.
  assert.equal(sameMonth.store, first);
  const later = learnPlaceFromLaunch(first, byHand(`${WORK}/kestrel`), "2031-03-01");
  assert.equal(later.outcome, "used");
  assert.equal(later.store.places[0].used, "2031-03");
  assert.equal(first.places[0].used, "2031-01");
  assert.equal(later.store.places.length, 1);
  // No day, no hour, no count of launches: the month is all there is.
  assert.deepEqual(Object.keys(later.store.places[0]), [
    "path",
    "name",
    "nicknames",
    "approved",
    "needsTick",
    "used",
    "agedOn",
  ]);
  // A launch clears the note the age rule left.
  const noted = { ...first, places: [{ ...first.places[0], agedOn: "2031-01-30" }] };
  assert.equal(learnPlaceFromLaunch(noted, byHand(`${WORK}/kestrel`), "2031-01-31").store.places[0].agedOn, null);
});

test("a tick in Settings adds a place as approved, wherever it lies, or approves one that is there", () => {
  const added = learnPlaceFromTick(emptyLearned(), `${WORK}/kestrel/`, TODAY);
  assert.equal(added.outcome, "added");
  assert.deepEqual(added.place, aPlace("kestrel", { approved: true }));
  const temp = learnPlaceFromTick(emptyLearned(), "/tmp/scratch", TODAY);
  assert.deepEqual([temp.outcome, temp.place.approved, temp.place.needsTick], ["added", true, false]);
  assert.equal(usablePlaces(temp.store, TODAY).length, 1);

  const learned = storeOf([`${WORK}/marigold`], "2030-11-02");
  const ticked = learnPlaceFromTick(learned, `${WORK}/marigold`, TODAY);
  assert.equal(ticked.outcome, "approved");
  assert.deepEqual(ticked.store.places, [aPlace("marigold", { approved: true })]);
  assert.equal(learned.places[0].approved, false);

  const empty = emptyLearned();
  for (const [folder, today] of [
    ["work/kestrel", TODAY],
    ["/", TODAY],
    [null, TODAY],
    [`${WORK}/kestrel`, "2031-3-1"],
    [`${WORK}/kestrel`, undefined],
  ]) {
    const result = learnPlaceFromTick(empty, folder, today);
    assert.deepEqual([result.outcome, result.store, result.place], ["invalid", empty, null]);
  }
});

test("at 300 places a new one makes room by dropping the unapproved place used longest ago", () => {
  let store = emptyLearned();
  for (let index = 0; index < 300; index += 1) {
    const month = index === 7 ? "2030-05" : index === 3 ? "2030-04" : "2031-02";
    ({ store } = learnPlaceFromLaunch(store, byHand(`${WORK}/harbor-${index}`), `${month}-01`));
  }
  // The oldest of all is approved, so it is not the one to go.
  ({ store } = learnPlaceFromTick(store, `${WORK}/harbor-3`, "2030-04-01"));
  assert.equal(store.places.length, 300);
  const added = learnPlaceFromLaunch(store, byHand(`${WORK}/kestrel`), TODAY);
  assert.equal(added.outcome, "added");
  assert.equal(added.store.places.length, 300);
  assert.equal(added.dropped.path, `${WORK}/harbor-7`);
  assert.equal(paths(added.store).includes(`${WORK}/harbor-7`), false);
  assert.equal(paths(added.store).includes(`${WORK}/harbor-3`), true);
  assert.equal(paths(added.store).at(-1), `${WORK}/kestrel`);
  // A tick makes room the same way; a place that is there already needs none.
  const ticked = learnPlaceFromTick(store, `${WORK}/marigold`, TODAY);
  assert.deepEqual(
    [ticked.outcome, ticked.dropped.path, ticked.store.places.length],
    ["added", `${WORK}/harbor-7`, 300],
  );
  assert.equal(learnPlaceFromLaunch(store, byHand(`${WORK}/harbor-9`), TODAY).store.places.length, 300);
  assert.equal(learnPlaceFromLaunch(store, byHand(`${WORK}/harbor-9`), TODAY).dropped, null);
  // With one place fewer nothing has to go.
  const roomy = removePlace(store, `${WORK}/harbor-0`).store;
  assert.equal(learnPlaceFromLaunch(roomy, byHand(`${WORK}/kestrel`), TODAY).dropped, null);
  assert.equal(learnPlaceFromLaunch(roomy, byHand(`${WORK}/kestrel`), TODAY).store.places.length, 300);
});

test("when all 300 places are approved a new one is not saved, and the caller is told", () => {
  let store = emptyLearned();
  for (let index = 0; index < 300; index += 1) {
    ({ store } = learnPlaceFromTick(store, `${WORK}/harbor-${index}`, TODAY));
  }
  const launched = learnPlaceFromLaunch(store, byHand(`${WORK}/kestrel`), TODAY);
  assert.deepEqual(
    [launched.outcome, launched.why, launched.place, launched.store],
    ["full", "all-approved", null, store],
  );
  const ticked = learnPlaceFromTick(store, `${WORK}/kestrel`, TODAY);
  assert.deepEqual([ticked.outcome, ticked.place, ticked.store], ["full", null, store]);
});

test("Remove takes a place away, and a launch there learns it again", () => {
  const store = storeOf([`${WORK}/kestrel`, `${WORK}/marigold`]);
  const removed = removePlace(store, `${WORK}/kestrel`);
  assert.equal(removed.removed, true);
  assert.deepEqual(paths(removed.store), [`${WORK}/marigold`]);
  assert.deepEqual(removed.store.blocked, []);
  assert.equal(store.places.length, 2);
  assert.equal(learnPlaceFromLaunch(removed.store, byHand(`${WORK}/kestrel`), TODAY).outcome, "added");
  const unknown = removePlace(store, `${WORK}/pebble`);
  assert.deepEqual([unknown.removed, unknown.store], [false, store]);
});

test("Never use takes a place away for good: not learned again, not ticked, not picked", () => {
  const store = storeOf([`${WORK}/kestrel`, `${WORK}/marigold`]);
  const never = neverUsePlace(store, `${WORK}/kestrel/`);
  assert.deepEqual([never.blocked, never.why], [true, null]);
  assert.deepEqual(paths(never.store), [`${WORK}/marigold`]);
  assert.deepEqual(never.store.blocked, [`${WORK}/kestrel`]);
  assert.deepEqual(store.blocked, []);

  const launched = learnPlaceFromLaunch(never.store, byHand(`${WORK}/kestrel`), TODAY);
  assert.deepEqual([launched.outcome, launched.why, launched.store], ["blocked", "never-use", never.store]);
  const ticked = learnPlaceFromTick(never.store, `${WORK}/kestrel`, TODAY);
  assert.deepEqual([ticked.outcome, ticked.store], ["blocked", never.store]);
  // A blocked path that is somehow among the places is still never one Auto may use.
  const both = { ...never.store, places: [...never.store.places, aPlace("kestrel", { approved: true })] };
  assert.deepEqual(paths({ places: usablePlaces(both, TODAY) }), [`${WORK}/marigold`]);
  // A folder that was never a place can be blocked too, and blocking twice keeps one entry.
  const other = neverUsePlace(never.store, `${WORK}/pebble`);
  assert.deepEqual(other.store.blocked, [`${WORK}/kestrel`, `${WORK}/pebble`]);
  assert.deepEqual(neverUsePlace(other.store, `${WORK}/pebble`).store.blocked, other.store.blocked);
  // Forgetting the places keeps the list of what never to use.
  assert.deepEqual(forgetPlaces(other.store), { ...emptyLearned(), blocked: other.store.blocked });
});

test("Allow again takes a folder off the list, and it is no place until it is learned anew", () => {
  const never = neverUsePlace(neverUsePlace(storeOf([`${WORK}/kestrel`]), `${WORK}/kestrel`).store, `${WORK}/pebble`);
  const again = allowPlaceAgain(never.store, `${WORK}/kestrel`);
  assert.equal(again.allowed, true);
  assert.deepEqual([again.store.blocked, again.store.places], [[`${WORK}/pebble`], []]);
  assert.deepEqual(never.store.blocked, [`${WORK}/kestrel`, `${WORK}/pebble`], "the store it was given is left alone");
  assert.equal(learnPlaceFromLaunch(again.store, byHand(`${WORK}/kestrel`), TODAY).outcome, "added");
  for (const path of [`${WORK}/marigold`, null, `${WORK}/kestrel/`]) {
    assert.deepEqual(allowPlaceAgain(never.store, path), { store: never.store, allowed: false }, String(path));
  }
});

test("Never use refuses what is no folder, and says so when its list is full", () => {
  const store = storeOf([`${WORK}/kestrel`]);
  for (const folder of ["kestrel", "/", null, `${WORK}/../x`, ""]) {
    const result = neverUsePlace(store, folder);
    assert.deepEqual([result.blocked, result.why, result.store], [false, "invalid", store], String(folder));
  }
  const full = { ...store, blocked: Array.from({ length: 300 }, (_, index) => `${WORK}/pebble-${index}`) };
  const refused = neverUsePlace(full, `${WORK}/kestrel`);
  // The place stays where the person can see it: it cannot quietly come back if it never left.
  assert.deepEqual([refused.blocked, refused.why, refused.store], [false, "full", full]);
  assert.equal(neverUsePlace(full, `${WORK}/pebble-5`).blocked, true);
  const roomy = { ...full, blocked: full.blocked.slice(1) };
  assert.equal(neverUsePlace(roomy, `${WORK}/kestrel`).store.blocked.length, 300);
});

test("a place not used for more than thirteen months is not one Auto may use", () => {
  const used = (month, more = {}) => aPlace("kestrel", { used: month, ...more });
  assert.equal(placeStatus(used("2031-03"), TODAY), "usable");
  assert.equal(placeStatus(used("2030-02"), TODAY), "usable");
  assert.equal(placeStatus(used("2030-01"), TODAY), "unused");
  assert.equal(placeStatus(used("2030-01", { approved: true }), TODAY), "unused");
  // The month counts, not the day of it.
  assert.equal(placeStatus(used("2030-02"), "2031-03-31"), "usable");
  assert.equal(placeStatus(used("2030-02"), "2031-04-01"), "unused");
  // A month in the future is this month: a clock that moved is no reason to call a place old.
  assert.equal(placeStatus(used("2040-01"), TODAY), "usable");
  assert.equal(placeStatus(used("2031-03"), "not a day"), "unused");
  assert.equal(placeStatus(used("2031-03", { needsTick: true }), TODAY), "needs-tick");
  assert.equal(placeStatus(used("2031-03", { needsTick: true, approved: true }), TODAY), "usable");

  const store = {
    ...emptyLearned(),
    places: [
      used("2031-03"),
      aPlace("marigold", { used: "2030-01", approved: true }),
      aPlace("harbor", { needsTick: true }),
    ],
  };
  assert.deepEqual(paths({ places: usablePlaces(store, TODAY) }), [`${WORK}/kestrel`]);
  // Ticked again or launched into, the old place is usable again.
  const ticked = learnPlaceFromTick(store, `${WORK}/marigold`, TODAY).store;
  assert.equal(usablePlaces(ticked, TODAY).length, 2);
  const launched = learnPlaceFromLaunch(store, byHand(`${WORK}/marigold`), TODAY).store;
  assert.equal(usablePlaces(launched, TODAY).length, 2);
  for (const bad of [null, undefined, {}, { places: "kestrel" }]) assert.deepEqual(usablePlaces(bad, TODAY), []);
  assert.deepEqual(usablePlaces(store, "2031-02-31"), []);
  assert.deepEqual(usablePlaces(store, undefined), []);
});

test("the age rule drops an old unapproved place only on the second day it finds it old", () => {
  const store = {
    ...emptyLearned(),
    places: [
      aPlace("kestrel", { used: "2030-01" }),
      aPlace("marigold", { used: "2030-01", approved: true }),
      aPlace("harbor", { used: "2030-02" }),
      aPlace("pebble", { used: "2040-06" }),
    ],
  };
  const first = ageLearned(store, TODAY);
  assert.equal(first.changed, true);
  assert.deepEqual(first.droppedPlaces, []);
  assert.deepEqual(
    first.store.places.map((place) => place.agedOn),
    [TODAY, TODAY, null, null],
  );
  assert.equal(store.places[0].agedOn, null);
  // The same day again changes nothing: it takes a second, different day.
  const sameDay = ageLearned(first.store, TODAY);
  assert.deepEqual([sameDay.changed, sameDay.store, sameDay.droppedPlaces], [false, first.store, []]);
  const second = ageLearned(first.store, "2031-03-11");
  assert.equal(second.changed, true);
  assert.deepEqual(paths({ places: second.droppedPlaces }), [`${WORK}/kestrel`]);
  // The approved one is kept, shown as not used for over a year, until ticked again or removed.
  assert.deepEqual(paths(second.store), [`${WORK}/marigold`, `${WORK}/harbor`, `${WORK}/pebble`]);
  assert.equal(placeStatus(second.store.places[0], "2031-03-11"), "unused");
  const third = ageLearned(second.store, "2031-06-01");
  assert.equal(paths(third.store).includes(`${WORK}/marigold`), true);
});

test("one day with a wrong clock destroys nothing, and the note is taken back the next day", () => {
  const store = storeOf([`${WORK}/kestrel`, `${WORK}/marigold`]);
  const wrongClock = ageLearned(store, "2045-01-01");
  assert.deepEqual(wrongClock.droppedPlaces, []);
  assert.equal(wrongClock.store.places.length, 2);
  assert.deepEqual(
    wrongClock.store.places.map((place) => place.agedOn),
    ["2045-01-01", "2045-01-01"],
  );
  const rightAgain = ageLearned(wrongClock.store, "2031-03-11");
  assert.equal(rightAgain.changed, true);
  assert.deepEqual(rightAgain.droppedPlaces, []);
  assert.deepEqual(
    rightAgain.store.places.map((place) => place.agedOn),
    [null, null],
  );
  // No day, no change.
  const noDay = ageLearned(store, "2031-13-01");
  assert.deepEqual(noDay, { store, changed: false, droppedPlaces: [], clearedHabits: [] });
  const fresh = ageLearned(store, TODAY);
  assert.deepEqual([fresh.changed, fresh.store], [false, store]);
});

test("a nickname is one line of 3 to 40 characters that is not a common word", () => {
  const places = [aPlace("kestrel"), aPlace("marigold", { nicknames: ["the shop"] })];
  const problem = (nickname) => nicknameProblem(nickname, `${WORK}/kestrel`, places);
  for (const good of ["the bird", "abc", "x".repeat(40), "Bird 2", "\u685c\u306e\u5e97", "kestrel", "Kes-Trel"]) {
    assert.equal(problem(good), null, good);
  }
  for (const notText of [null, undefined, 7, {}, ["the bird"]]) assert.equal(problem(notText), "not-text");
  for (const lines of ["the\nbird", "the\rbird", "the\u2028bird", "the\u2029bird"]) {
    assert.equal(problem(lines), "not-one-line", JSON.stringify(lines));
  }
  for (const short of ["", "a", "ab", "  ab  ", "\ud83c\udf89\ud83c\udf89"])
    assert.equal(problem(short), "too-short", short);
  assert.equal(problem("x".repeat(41)), "too-long");
  assert.equal(problem("\ud83c\udf89".repeat(40)), "no-letters");
  for (const odd of [
    " the bird",
    "the bird ",
    "the  bird",
    "-the bird",
    "the\tbird",
    "the\u202ebird",
    "the\u0007bird",
  ]) {
    assert.equal(problem(odd), "odd-characters", JSON.stringify(odd));
  }
  for (const empty of ["***", "a**", "?!?!", "\ud83c\udf89 x \ud83c\udf89"])
    assert.equal(problem(empty), "no-letters", empty);
  for (const common of [
    "docs",
    "Docs",
    "the",
    "API",
    "web",
    "not this one",
    "here",
    "the app",
    "my web site",
    "neon",
  ]) {
    assert.equal(problem(common), "common-word", common);
  }
});

test("a nickname may not be what another place is called or nicknamed", () => {
  const places = [aPlace("kestrel", { nicknames: ["the bird"] }), aPlace("marigold", { nicknames: ["the shop"] })];
  for (const taken of ["marigold", "Marigold", "mari-gold", "MARI GOLD", "the shop", "The-Shop", "theshop"]) {
    assert.equal(nicknameProblem(taken, `${WORK}/kestrel`, places), "taken", taken);
  }
  // Its own name and its own nickname are its own.
  assert.equal(nicknameProblem("the bird", `${WORK}/kestrel`, places), null);
  assert.equal(nicknameProblem("Kestrel", `${WORK}/kestrel`, places), null);
  assert.equal(nicknameProblem("the bird", `${WORK}/marigold`, places), "taken");
  assert.equal(nicknameProblem("the bird", `${WORK}/kestrel`, null), null);
});

test("a folder learned later under a place's nickname leaves the nickname, and the word is then a tie", () => {
  const named = addNickname(storeOf([`${WORK}/harbor`]), `${WORK}/harbor`, "birdhouse").store;
  assert.equal(decidePlace("fix the birdhouse", usablePlaces(named, TODAY)).place?.name, "harbor");
  const later = learnPlaceFromLaunch(named, byHand(`${WORK}/birdhouse`), TODAY).store;
  const kept = readLearned(serializeLearned(later, TODAY));
  assert.equal(kept.dropped, 0);
  assert.deepEqual(
    kept.store.places.map((place) => [place.name, place.nicknames]),
    [
      ["harbor", ["birdhouse"]],
      ["birdhouse", []],
    ],
  );
  for (const draft of [
    "fix the birdhouse",
    "in birdhouse fix it",
    "in the birdhouse repo fix it",
    "birdhouse: fix it",
  ]) {
    const { action, reason } = decidePlace(draft, usablePlaces(kept.store, TODAY));
    assert.deepEqual([action, reason], ["stay", "tie"], draft);
  }
  // Two places with one nickname is what no button makes: the first one keeps it.
  const twice = readLearned(
    fileOf({
      places: ["kestrel", "marigold"].map((name) => aPlace(name, { nicknames: ["the bird"] })),
    }),
  );
  assert.deepEqual([twice.dropped, twice.store.places[1].nicknames], [1, []]);
});

test("Settings adds and removes a nickname, and says why when it cannot", () => {
  const store = storeOf([`${WORK}/kestrel`, `${WORK}/marigold`]);
  const added = addNickname(store, `${WORK}/kestrel`, "  the bird ");
  assert.deepEqual([added.ok, added.why], [true, null]);
  assert.deepEqual(added.store.places[0].nicknames, ["the bird"]);
  assert.deepEqual(store.places[0].nicknames, []);
  // The same nickname again is there already.
  const again = addNickname(added.store, `${WORK}/kestrel`, "The-Bird");
  assert.deepEqual([again.ok, again.why, again.store], [true, null, added.store]);
  for (const [path, nickname, why] of [
    [`${WORK}/pebble`, "the stone", "unknown-place"],
    [`${WORK}/marigold`, "the bird", "taken"],
    [`${WORK}/marigold`, "kestrel", "taken"],
    [`${WORK}/marigold`, "docs", "common-word"],
    [`${WORK}/marigold`, "ab", "too-short"],
    [`${WORK}/marigold`, 7, "not-text"],
  ]) {
    const result = addNickname(added.store, path, nickname);
    assert.deepEqual([result.ok, result.why, result.store], [false, why, added.store], String(nickname));
  }
  let full = added.store;
  for (const nickname of ["bird two", "bird three", "bird four", "bird five"]) {
    ({ store: full } = addNickname(full, `${WORK}/kestrel`, nickname));
  }
  assert.equal(full.places[0].nicknames.length, 5);
  const sixth = addNickname(full, `${WORK}/kestrel`, "bird six");
  assert.deepEqual([sixth.ok, sixth.why, sixth.store], [false, "too-many", full]);

  const removed = removeNickname(full, `${WORK}/kestrel`, "BIRD-two");
  assert.equal(removed.removed, true);
  assert.deepEqual(removed.store.places[0].nicknames, ["the bird", "bird three", "bird four", "bird five"]);
  assert.equal(full.places[0].nicknames.length, 5);
  for (const [path, nickname] of [
    [`${WORK}/kestrel`, "bird nine"],
    [`${WORK}/pebble`, "the bird"],
    [`${WORK}/kestrel`, null],
  ]) {
    assert.deepEqual(removeNickname(full, path, nickname), { store: full, removed: false });
  }
});

test("a place is shown by its first nickname, else its name, as a label that is safe to show", () => {
  assert.equal(placeLabel(aPlace("kestrel")), "kestrel");
  assert.equal(placeLabel(aPlace("kestrel", { nicknames: ["the bird", "birdie"] })), "the bird");
  assert.equal(placeLabel(aPlace("--kes\u202etrel\u0007  two")), "kestrel two");
  assert.equal(placeLabel({ path: "/x", name: "\u0007" }), "");
  for (const bad of [null, undefined, {}]) assert.equal(placeLabel(bad), "");
});

test("Forget it for Places leaves the habits, and Forget it for Habits leaves the places", () => {
  const store = {
    ...storeOf([`${WORK}/kestrel`]),
    blocked: [`${WORK}/pebble`],
    habits: [
      {
        kind: "fixing/large",
        part: "effort",
        agent: null,
        trying: "high",
        run: 1,
        counted: TODAY,
        active: null,
        confirmed: null,
        against: 0,
        agedOn: null,
      },
    ],
  };
  assert.deepEqual(forgetPlaces(store), { ...store, places: [] });
  assert.deepEqual(forgetHabits(store), { ...store, habits: [] });
  assert.equal(store.places.length, 1);
  assert.equal(store.habits.length, 1);
});

test("the kind of job: the first area whose score is the highest and at least 0.7", () => {
  assert.deepEqual(learn.KIND_AREAS, [
    "interface",
    "backend",
    "fixing",
    "tests",
    "research",
    "pictures",
    "writing",
    "general",
  ]);
  assert.deepEqual(learn.KIND_SIZES, ["small", "medium", "large"]);
  assert.equal(learn.GENERAL_AREA, "general");
  const area = (signals) => jobKind({ isTechnical: 1, scope: 1, ...signals }).area;
  for (const [signal, name] of [
    ["uiFrontend", "interface"],
    ["backendSystems", "backend"],
    ["debugging", "fixing"],
    ["testing", "tests"],
    ["research", "research"],
    ["multimodal", "pictures"],
  ]) {
    assert.equal(area({ [signal]: 0.7 }), name);
    assert.equal(area({ [signal]: 0.69 }), "general");
    assert.equal(area({ [signal]: 1 }), name);
  }
  // The highest wins; the order above settles a tie.
  assert.equal(area({ uiFrontend: 0.8, backendSystems: 0.9, debugging: 0.75 }), "backend");
  assert.equal(area({ uiFrontend: 0.8, backendSystems: 0.8, debugging: 0.8, testing: 0.8 }), "interface");
  assert.equal(area({ testing: 0.9, research: 0.9, multimodal: 0.9 }), "tests");
  assert.equal(area({ multimodal: 0.9, research: 0.9 }), "research");
  assert.equal(area({ uiFrontend: 0.69, backendSystems: 0.6 }), "general");
  assert.equal(area({}), "general");
});

test("the kind of job: writing is one minus how technical the text reads, and comes last in a tie", () => {
  assert.equal(jobKind({ isTechnical: 0.25 }).area, "writing");
  assert.equal(jobKind({ isTechnical: 0 }).area, "writing");
  assert.equal(jobKind({ isTechnical: 0.5 }).area, "general");
  assert.equal(jobKind({ isTechnical: 0.25, research: 0.75 }).area, "research");
  assert.equal(jobKind({ isTechnical: 0.25, research: 0.74 }).area, "writing");
  assert.equal(jobKind({ isTechnical: 0, multimodal: 1 }).area, "pictures");
  // A reading with no such number says nothing about writing.
  for (const technical of [undefined, null, Number.NaN, "0", Number.NEGATIVE_INFINITY]) {
    assert.equal(jobKind({ isTechnical: technical }).area, "general", String(technical));
  }
  assert.equal(jobKind({ debugging: Number.NaN, testing: "0.9", research: Number.POSITIVE_INFINITY }).area, "general");
});

test("the kind of job: small under 0.85, large from 1.85, medium between", () => {
  const size = (scope) => jobKind({ scope }).size;
  assert.equal(size(0), "small");
  assert.equal(size(0.84), "small");
  assert.equal(size(0.85), "medium");
  assert.equal(size(1.84), "medium");
  assert.equal(size(1.85), "large");
  assert.equal(size(3), "large");
  for (const scope of [undefined, null, Number.NaN, "2", Number.POSITIVE_INFINITY]) assert.equal(size(scope), "medium");
  assert.deepEqual(jobKind({ debugging: 0.9, scope: 2 }), { area: "fixing", size: "large", id: "fixing/large" });
  for (const bad of [null, undefined, 7, "fixing", []]) {
    assert.deepEqual(jobKind(bad), { area: "general", size: "medium", id: "general/medium" });
  }
  // Only what the reading itself holds is read.
  assert.equal(jobKind(Object.create({ debugging: 1, scope: 2 })).id, "general/medium");
});

test("the yes is stamped with this account's real home and the wording it was given to", () => {
  assert.deepEqual(consentStamp(HOME), { home: HOME, wording: 1 });
  assert.deepEqual(consentStamp(`${HOME}/`), { home: HOME, wording: 1 });
  for (const bad of [null, undefined, "", "sam", "~", `${HOME}/../x`, 7]) assert.equal(consentStamp(bad), null);
  assert.deepEqual(checkConsent(consentStamp(HOME), HOME), { agreed: true, why: "agreed" });
  assert.deepEqual(checkConsent({ home: `${HOME}/`, wording: 1 }, HOME), { agreed: true, why: "agreed" });
});

test("a settings file from another account counts as not agreed, and so does an older wording", () => {
  assert.deepEqual(checkConsent(consentStamp(HOME), "/made-up-home/robin"), { agreed: false, why: "other-home" });
  assert.deepEqual(checkConsent(consentStamp(HOME), `${HOME}/work`), { agreed: false, why: "other-home" });
  assert.deepEqual(checkConsent(consentStamp(HOME.toUpperCase()), HOME), { agreed: false, why: "other-home" });
  for (const wording of [0, 2, "1", null, undefined, true]) {
    assert.deepEqual(
      checkConsent({ home: HOME, wording }, HOME),
      { agreed: false, why: "other-wording" },
      String(wording),
    );
  }
  for (const stamp of [null, undefined, true, "yes", [], {}, { wording: 1 }, { home: "sam", wording: 1 }]) {
    assert.deepEqual(checkConsent(stamp, HOME), { agreed: false, why: "no-stamp" }, JSON.stringify(stamp));
  }
  for (const home of [null, undefined, "", "sam"]) {
    assert.deepEqual(checkConsent(consentStamp(HOME), home), { agreed: false, why: "no-home" });
  }
  // A stamp that only inherits its values is no stamp.
  assert.equal(checkConsent(Object.create({ home: HOME, wording: 1 }), HOME).agreed, false);
});
