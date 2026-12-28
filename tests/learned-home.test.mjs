// Whose learned file it is, the open spaces that count as places without being learned, and the
// folder a person adds in Settings (mods/zeroshot/learn-core.js). Made-up folders only.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const learn = await importMod("learn-core.js");
const { addFolderPlace, checkLearnedHome, consentStamp, emptyLearned, mergeLiveOpenSpaces, stampLearnedHome } = learn;
const { extractPlaceCandidates } = await importMod("place-core.js");

const HOME = "/made-up-home/sam";
const OTHER = "/made-up-home/kim";
const WORK = `${HOME}/work`;
const REAL = { home: HOME, tempDirs: ["/tmp", "/var/made-up-temp"], downloads: `${HOME}/Downloads` };
const TODAY = "2031-03-10";
const withPlace = (home = null) => ({ ...addFolderPlace(emptyLearned(), `${WORK}/kestrel`, TODAY).store, home });
const read = (text) => learn.readLearned(text);

// ---- whose file it is ----

test("the file carries the account's home folder, at the version 1.2.0 reads", () => {
  const text = learn.serializeLearned(withPlace(HOME), TODAY);
  const doc = JSON.parse(text);
  assert.deepEqual([doc.version, doc.home], [1, HOME]);
  assert.equal(read(text).store.home, HOME);
  assert.equal(learn.serializeLearned(read(text).store, TODAY), text);
  // A file from before 1.3.0 has none, and none is written while it is not known.
  const before = learn.serializeLearned(withPlace(), TODAY);
  assert.equal("home" in JSON.parse(before), false);
  assert.deepEqual([read(before).store.home, read(before).dropped], [null, 0]);
});

test("a home folder in the file that is no real path is dropped, and the rest is kept", () => {
  const doc = JSON.parse(learn.serializeLearned(withPlace(), TODAY));
  for (const home of [
    5,
    "",
    "sam",
    "~",
    `${HOME}/../kim`,
    `${HOME}\u0000`,
    `${HOME}\n`,
    [HOME],
    { home: HOME },
    true,
  ]) {
    const { ok, store, dropped } = read(JSON.stringify({ ...doc, home }));
    assert.deepEqual([ok, store.home, dropped, store.places.length], [true, null, 1, 1], JSON.stringify(home));
  }
  assert.deepEqual([read(JSON.stringify({ ...doc, home: null })).dropped], [0]);
  assert.equal(read(JSON.stringify({ ...doc, home: `${HOME}/` })).store.home, HOME, "written the one way");
});

test("every change to the store keeps whose it is", () => {
  const store = withPlace(HOME);
  const path = store.places[0].path;
  const picks = { agent: { value: "codex", source: "hand" } };
  const launch = { folder: `${WORK}/marigold`, handPicked: true, ...REAL };
  const changed = {
    launch: learn.learnPlaceFromLaunch(store, launch, TODAY).store,
    tick: learn.learnPlaceFromTick(store, `${WORK}/marigold`, TODAY).store,
    add: addFolderPlace(store, `${WORK}/marigold`, TODAY).store,
    remove: learn.removePlace(store, path).store,
    never: learn.neverUsePlace(store, path).store,
    nickname: learn.addNickname(store, path, "the nest").store,
    picks: learn.recordLaunchPicks(store, { kind: "fixing/large", picks }, TODAY).store,
    age: learn.ageLearned(store, "2033-01-01").store,
    forgetPlaces: learn.forgetPlaces(store),
    forgetHabits: learn.forgetHabits(store),
  };
  for (const [name, next] of Object.entries(changed)) {
    assert.notEqual(next, store, name);
    assert.equal(next.home, HOME, name);
  }
});

test("a file with nothing in it belongs to whoever writes first", () => {
  assert.deepEqual(checkLearnedHome(emptyLearned(), null, HOME), { ok: true, adopt: true });
  assert.deepEqual(checkLearnedHome({ ...emptyLearned(), home: OTHER }, null, HOME), { ok: true, adopt: true });
  assert.deepEqual(checkLearnedHome(emptyLearned(), consentStamp(OTHER), HOME), { ok: true, adopt: true });
});

test("a file with entries has to carry this account's home folder", () => {
  for (const stamp of [null, consentStamp(HOME), consentStamp(OTHER)]) {
    assert.deepEqual(checkLearnedHome(withPlace(HOME), stamp, HOME), { ok: true, adopt: false });
    assert.deepEqual(checkLearnedHome(withPlace(OTHER), stamp, HOME), { ok: false, reason: "other-home" });
  }
});

test("a 1.2.0 file is taken over only with this account's own yes in the settings", () => {
  assert.deepEqual(checkLearnedHome(withPlace(), consentStamp(HOME), HOME), { ok: true, adopt: true });
  for (const stamp of [null, undefined, consentStamp(OTHER), {}, { home: 5 }, "text", Object.create({ home: HOME })]) {
    assert.deepEqual(checkLearnedHome(withPlace(), stamp, HOME), { ok: false, reason: "other-home" });
  }
  // One entry of any kind is enough to make it somebody's.
  const habit = {
    ...{ kind: "fixing/large", part: "agent", agent: null, trying: "codex", run: 1, counted: TODAY },
    ...{ active: null, confirmed: null, against: 0, agedOn: null },
  };
  for (const more of [{ blocked: [`${WORK}/pebble`] }, { habits: [habit] }]) {
    assert.deepEqual(checkLearnedHome({ ...emptyLearned(), ...more }, null, HOME), { ok: false, reason: "other-home" });
  }
});

test("while the home folder is not known, nothing is anybody's", () => {
  for (const home of [null, undefined, "", "sam", `${HOME}/..`, 5]) {
    for (const store of [emptyLearned(), withPlace(HOME), withPlace()]) {
      assert.deepEqual(checkLearnedHome(store, consentStamp(HOME), home), { ok: false, reason: "no-home" });
    }
  }
});

test("the stamp is put on a copy, and never a guess", () => {
  const store = withPlace();
  const stamped = stampLearnedHome(store, HOME);
  assert.deepEqual(stamped, { ...store, home: HOME });
  assert.equal(store.home, null);
  assert.notEqual(stamped.places, store.places);
  assert.equal(stampLearnedHome(stamped, HOME), stamped, "nothing to write");
  for (const home of [null, "", "sam"]) assert.equal(stampLearnedHome(store, home), store);
  assert.deepEqual(checkLearnedHome(stamped, null, HOME), { ok: true, adopt: false });
});

// ---- open spaces ----

const open = (realPath, more = {}) => ({ folder: realPath, realPath, name: "a space", machine: null, ...more });
const merged = (spaces, more = {}, places = []) => mergeLiveOpenSpaces(places, spaces, { realPaths: REAL, ...more });
const pathsOf = (places) => places.map((place) => place.path);

test("an open space is a place under its folder's own name, not one that was learned", () => {
  const learned = withPlace().places;
  const all = merged([open(`${WORK}/marigold`, { name: "My space" })], {}, learned);
  assert.equal(all[0], learned[0]);
  assert.deepEqual(all[1], {
    path: `${WORK}/marigold`,
    name: "marigold",
    nicknames: [],
    approved: false,
    needsTick: false,
    used: "",
    agedOn: null,
    liveSpace: true,
  });
  assert.equal(learned.length, 1, "the list handed in is not changed");
  const { candidates } = extractPlaceCandidates("fix the footer in marigold", all);
  assert.deepEqual(pathsOf(candidates.map((one) => one.place)), [`${WORK}/marigold`]);
  // Written to the file it would be nothing.
  const text = learn.serializeLearned({ ...emptyLearned(), places: all }, TODAY);
  assert.deepEqual(pathsOf(JSON.parse(text).places), [`${WORK}/kestrel`]);
});

test("only a real path counts: an unresolved folder is never used in its place", () => {
  for (const realPath of [null, undefined, "", "marigold", "~/work/marigold", `${WORK}/../marigold`, 5, "/"]) {
    assert.deepEqual(merged([{ folder: `${WORK}/marigold`, realPath, name: "marigold" }]), [], String(realPath));
  }
  // A link: the place is what it leads to, by that folder's name.
  const linked = merged([open(`${WORK}/kestrel`, { folder: `${WORK}/bird` })]);
  assert.deepEqual([linked[0].path, linked[0].name], [`${WORK}/kestrel`, "kestrel"]);
  // A harmless name that leads somewhere that takes a tick.
  assert.deepEqual(merged([open("/tmp/unpacked", { folder: `${WORK}/unpacked` })]), []);
});

test("a folder that takes a tick to trust is no place for being open", () => {
  for (const path of [
    HOME,
    "/made-up-home",
    "/tmp",
    "/tmp/unpacked",
    "/var/made-up-temp/x",
    `${HOME}/Downloads`,
    `${HOME}/Downloads/marigold`,
    `${HOME}/.config/marigold`,
    `${WORK}/.hidden`,
  ]) {
    assert.deepEqual(merged([open(path)]), [], path);
  }
  // Without the home folder nothing can be told apart, so nothing counts.
  for (const realPaths of [null, undefined, {}, { home: null }, { home: "sam" }]) {
    assert.deepEqual(mergeLiveOpenSpaces([], [open(`${WORK}/marigold`)], { realPaths }), []);
  }
  assert.deepEqual(mergeLiveOpenSpaces([], [open(`${WORK}/marigold`)]), []);
});

test("a space on a paired machine, a folder never to use, and one that is there already add nothing", () => {
  for (const machine of ["studio", { id: "studio" }]) {
    assert.deepEqual(merged([open(`${WORK}/marigold`, { machine })]), []);
  }
  assert.equal(merged([open(`${WORK}/marigold`, { machine: undefined })]).length, 1);
  assert.deepEqual(merged([open(`${WORK}/marigold`)], { blocked: [`${WORK}/marigold`] }), []);
  const learned = withPlace().places;
  assert.equal(merged([open(`${WORK}/kestrel`)], {}, learned), learned, "the same list, with its keys worked out");
  const twice = merged([open(`${WORK}/marigold`), open(`${WORK}/marigold/`), open(`${WORK}/pebble`)]);
  assert.deepEqual(pathsOf(twice), [`${WORK}/marigold`, `${WORK}/pebble`]);
});

test("odd input adds nothing and does not throw", () => {
  for (const spaces of [null, undefined, "x", {}, [null, 5, "x", []]]) assert.deepEqual(merged(spaces), []);
  assert.deepEqual(mergeLiveOpenSpaces(null, [open(`${WORK}/marigold`)], { realPaths: REAL, blocked: null }).length, 1);
});

// ---- Add folder ----

test("a folder picked in Settings is an approved place, wherever it lies", () => {
  for (const path of [`${WORK}/kestrel`, `${HOME}/Downloads/kestrel`, HOME, "/tmp/kestrel", `${HOME}/.kestrel`]) {
    const { store, ...said } = addFolderPlace(emptyLearned(), `${path}/`, TODAY);
    assert.deepEqual(said, { added: true, unblocked: false, why: null }, path);
    assert.deepEqual(store.places, [
      {
        ...{ path, name: path.split("/").at(-1), nicknames: [], approved: true, needsTick: false },
        ...{ used: "2031-03", agedOn: null },
      },
    ]);
    assert.equal(learn.usablePlaces(store, TODAY).length, 1);
  }
});

test("picking a folder takes it off the Never use list", () => {
  const before = learn.neverUsePlace(withPlace(), `${WORK}/kestrel`).store;
  assert.deepEqual([before.places.length, before.blocked.length], [0, 1]);
  const { store, ...said } = addFolderPlace(before, `${WORK}/kestrel/`, TODAY);
  assert.deepEqual(said, { added: true, unblocked: true, why: null });
  assert.deepEqual([pathsOf(store.places), store.blocked], [[`${WORK}/kestrel`], []]);
  assert.equal(before.blocked.length, 1, "the store handed in is not changed");
});

test("picking a folder that is a place already approves it and keeps its nicknames", () => {
  const launch = { folder: "/tmp/kestrel", handPicked: true, ...REAL };
  let { store } = learn.learnPlaceFromLaunch(emptyLearned(), launch, "2030-01-10");
  ({ store } = learn.addNickname(store, "/tmp/kestrel", "the nest"));
  assert.equal(store.places[0].needsTick, true);
  store.places[0].agedOn = "2031-03-01";
  const after = addFolderPlace(store, "/tmp/kestrel", TODAY);
  assert.deepEqual([after.added, after.unblocked, after.why, after.store.places.length], [true, false, null, 1]);
  const { approved, needsTick, used, agedOn, nicknames } = after.store.places[0];
  assert.deepEqual([approved, needsTick, used, agedOn, nicknames], [true, false, "2031-03", null, ["the nest"]]);
});

test("the list's limit holds, and a folder that cannot be added stays on the Never use list", () => {
  const many = (approved) => ({
    ...emptyLearned(),
    blocked: [`${WORK}/kestrel`],
    places: Array.from({ length: learn.LEARN_LIMITS.maxPlaces }, (_, k) => ({
      ...{ path: `${WORK}/one-${k}`, name: `one-${k}`, nicknames: [], approved, needsTick: false },
      ...{ used: k === 7 ? "2030-01" : "2031-03", agedOn: null },
    })),
  });
  const full = many(true);
  const refused = addFolderPlace(full, `${WORK}/kestrel`, TODAY);
  assert.deepEqual([refused.added, refused.unblocked, refused.why], [false, false, "full"]);
  assert.equal(refused.store, full);
  // A place nobody ticked makes room: the one used longest ago.
  const { store, added } = addFolderPlace(many(false), `${WORK}/kestrel`, TODAY);
  assert.deepEqual([added, store.places.length], [true, learn.LEARN_LIMITS.maxPlaces]);
  assert.equal(pathsOf(store.places).includes(`${WORK}/one-7`), false);
});

test("what is no real path, or no day, adds nothing", () => {
  const store = withPlace();
  for (const [path, day] of [
    [null, TODAY],
    ["kestrel", TODAY],
    ["/", TODAY],
    [`${WORK}/../kestrel`, TODAY],
    [`${WORK}/a\u0000b`, TODAY],
    [`${WORK}/marigold`, "today"],
  ]) {
    const result = addFolderPlace(store, path, day);
    assert.deepEqual([result.added, result.unblocked, result.why], [false, false, "invalid"], String(path));
    assert.equal(result.store, store);
  }
});
