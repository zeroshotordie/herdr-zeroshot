// The file that holds what was learned: when it is made, who can read it, what stops a write, and
// how Forget and other windows get along with a launch that is still on its way.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { importMod } from "./helpers.mjs";
import { createModSandbox, memoryHost } from "./mod-sandbox.mjs";

const core = await importMod("learn-core.js");
const { normalizeConfig } = await importMod("config-core.js");
const sandboxes = [];
test.after(() => {
  for (const sandbox of sandboxes) sandbox.cleanup();
});

const HOME = "/home/harbor";
const TODAY = "2031-05-10";
const PLACE = `${HOME}/work/kestrel`;
const OTHER = `${HOME}/work/marigold`;
const tick = (folder) => (store) => core.learnPlaceFromTick(store, folder, TODAY).store;
const ON = { learnPlaces: true, learnHabits: true, learnStamp: core.consentStamp(HOME) };
const STARTED = 1_000;

// Each test gets its own copy of the module, because the queue and the time of the last Forget
// live as long as the module does.
async function fresh({ files = {}, settings = null, platform = "macos" } = {}) {
  const sandbox = createModSandbox(`learned-file-${sandboxes.length}`);
  sandboxes.push(sandbox);
  const config = await sandbox.importCopy("config.js");
  const host = sandbox.setHost(memoryHost({ files, platform }));
  const file = config.learnedPath();
  if (settings) host.files.set(config.configPath(), JSON.stringify(settings));
  const plainFile = async () => (host.files.has(file) ? "plain" : "absent");
  const change = (work, more = {}) => config.changeLearned(work, { plainFile, today: TODAY, ...more });
  const launch = { startedAt: STARTED, realHome: HOME };
  const read = () => core.readLearned(host.files.get(file) ?? null).store;
  return { config, host, file, plainFile, change, launch, read };
}
const paths = (store) => store.places.map((place) => place.path);

test("the file is in the mod's own data folder and on the list of written places", async () => {
  const { config, file } = await fresh();
  assert.equal(file, path.posix.join(config.dataDir(), "learned.json"));
  assert.ok(config.writtenPlaces().some((entry) => entry.place === file && /never what you typed/i.test(entry.holds)));
});

test("the folder is closed to others before the file is first there, and the file after", async () => {
  const { config, host, file, change, read } = await fresh();
  const order = [];
  const { exec, writeTextFile } = host;
  host.exec = (bin, args, opts) => {
    order.push([bin, ...args].join(" "));
    return exec(bin, args, opts);
  };
  host.writeTextFile = (target, text, expected) => {
    order.push(`write ${target}`);
    return writeTextFile(target, text, expected);
  };
  const saved = await change(tick(PLACE));
  assert.deepEqual([saved.ok, saved.reason, saved.changed], [true, "saved", true]);
  assert.deepEqual(paths(read()), [PLACE]);
  const written = order.indexOf(`write ${file}`);
  assert.equal(order[0], `mkdir -p ${config.dataDir()}`);
  assert.ok(order.slice(0, written).includes(`chmod 700 ${config.dataDir()}`));
  assert.ok(order.slice(written).some((call) => call.startsWith("chmod 600 ") && call.split(" ").includes(file)));

  order.length = 0;
  await change(tick(OTHER));
  assert.deepEqual(order, [`write ${file}`], "once it is there, a change is one write");
});

test("nothing learned means nothing written", async () => {
  const { host, file, change } = await fresh();
  const outcome = await change((store) => store);
  assert.deepEqual([outcome.ok, outcome.reason, outcome.changed], [true, "same", false]);
  assert.equal(host.files.has(file), false);
  assert.deepEqual(host.execs, []);
});

test("a file that must be left alone is: a link, a damaged, newer, too large or unreadable one", async () => {
  const cases = [
    ["not-plain", "{}", { plainFile: async () => "other" }],
    ["unchecked", "{}", { plainFile: async () => "unknown" }],
    ["damaged", "{ not json", {}],
    ["newer", JSON.stringify({ version: core.LEARNED_VERSION + 1 }), {}],
    ["too-large", " ".repeat(core.LEARN_LIMITS.fileMaxBytes + 1), {}],
  ];
  for (const [reason, text, how] of cases) {
    const { config, host, file, plainFile, change } = await fresh();
    host.files.set(file, text);
    const loaded = await config.loadLearned(how.plainFile ?? plainFile);
    assert.deepEqual([loaded.ok, loaded.reason], [false, reason]);
    assert.deepEqual(loaded.store, core.emptyLearned());
    const outcome = await change(tick(PLACE), how);
    assert.deepEqual([outcome.ok, outcome.reason, outcome.changed], [false, reason, false]);
    assert.equal(host.files.get(file), text, `${reason}: untouched`);
  }
  const { config, host, plainFile, change, file } = await fresh();
  host.files.set(file, "{}");
  host.readTextFile = async () => {
    throw new Error("the file is over the read limit");
  };
  assert.equal((await config.loadLearned(plainFile)).reason, "unreadable");
  assert.equal((await change(tick(PLACE))).reason, "unreadable");
});

test("a store too large for one read is not written", async () => {
  const { host, file, change } = await fresh();
  // Every backslash in a path takes two characters in the file.
  const longPaths = (base) => Array.from({ length: 300 }, (_, i) => `/${base}/${i}${"\\".repeat(1000)}`);
  const places = longPaths("srv").map((at) => ({ path: at, approved: true, used: "2031-05" }));
  const full = { ...core.emptyLearned(), places, blocked: longPaths("mnt") };
  assert.equal(core.serializeLearned(full, TODAY), null, "the setup");
  const outcome = await change(() => full);
  assert.deepEqual([outcome.ok, outcome.reason], [false, "too-large"]);
  assert.equal(host.files.has(file), false);
});

test("changes asked for together, and one from another program, all land", async () => {
  const { host, file, change, read } = await fresh();
  const third = `${HOME}/work/pebble`;
  const { writeTextFile } = host;
  let once = true;
  host.writeTextFile = (target, text, expected) => {
    if (target === file && once) {
      once = false;
      // Another program writes first: this write is refused and has to go round again.
      host.files.set(file, core.serializeLearned(tick(third)(core.emptyLearned()), TODAY));
    }
    return writeTextFile(target, text, expected);
  };
  const outcomes = await Promise.all([change(tick(PLACE)), change(tick(OTHER))]);
  assert.ok(outcomes.every((outcome) => outcome.changed));
  assert.deepEqual(paths(read()).sort(), [PLACE, OTHER, third].sort());
});

test("a file replaced while it was being made is read again, and the change added to it", async () => {
  const { host, file, change, read } = await fresh();
  const { writeTextFile } = host;
  let once = true;
  host.writeTextFile = async (target, text, expected) => {
    await writeTextFile(target, text, expected);
    if (target === file && once) {
      once = false;
      host.files.set(file, core.serializeLearned(tick(OTHER)(core.emptyLearned()), TODAY));
    }
  };
  assert.equal((await change(tick(PLACE))).ok, true);
  assert.deepEqual(paths(read()).sort(), [PLACE, OTHER].sort());
});

test("a disk that refuses every write ends in a reason, not in a loop or a throw", async () => {
  const { host, change } = await fresh();
  host.writeTextFile = async () => {
    throw new Error("disk full");
  };
  const outcome = await change(tick(PLACE));
  assert.deepEqual([outcome.ok, outcome.reason, outcome.error], [false, "failed", "disk full"]);
  const thrown = await change(() => {
    throw new Error("a rule broke");
  });
  assert.deepEqual([thrown.ok, thrown.reason], [false, "failed"]);
  assert.equal((await change((store) => store)).ok, true, "the queue goes on after both");
});

test("a write cut off by a closed window does not hold back the next one", async () => {
  const { host, file, change, read } = await fresh();
  const { readTextFile } = host;
  host.files.set(file, "");
  host.readTextFile = () => new Promise(() => {});
  change(tick(PLACE));
  await new Promise((resolve) => setImmediate(resolve));
  host.readTextFile = readTextFile;
  const realNow = Date.now;
  Date.now = () => realNow() + 3001;
  try {
    assert.equal((await change(tick(OTHER))).changed, true);
  } finally {
    Date.now = realNow;
  }
  assert.deepEqual(paths(read()), [OTHER]);
});

// ---- a launch writing after a Forget or a switch-off ----

test("a launch saves only what is switched on now", async () => {
  const saves = async (settings, launchMore = {}) => {
    const { host, change, launch, file } = await fresh({ settings });
    let seen = null;
    const outcome = await change(
      (store, may) => {
        seen = [may.places, may.habits];
        return tick(PLACE)(store);
      },
      { launch: { ...launch, ...launchMore } },
    );
    return { seen, reason: outcome.reason, written: host.files.has(file) };
  };
  assert.deepEqual(await saves(ON), { seen: [true, true], reason: "saved", written: true });
  assert.deepEqual((await saves({ ...ON, learnHabits: false })).seen, [true, false]);
  const dropped = { seen: null, reason: "dropped", written: false };
  const off = { learnPlaces: false, learnHabits: false, learnRules: 2 };
  assert.deepEqual(await saves(off), dropped, "both switches off");
  assert.deepEqual((await saves({})).seen, [true, true], "on until it is switched off");
  const noHome = { ...dropped, reason: "no-home" };
  assert.deepEqual(await saves(ON, { realHome: null }), noHome, "no known home");
  assert.deepEqual(await saves({ ...ON, learnForgotAt: STARTED }), dropped, "Forget came after the start");
  assert.deepEqual(await saves({ ...ON, learnForgotAt: STARTED - 1 }), {
    ...dropped,
    seen: [true, true],
    reason: "saved",
    written: true,
  });
  assert.deepEqual(await saves(ON, { startedAt: undefined }), dropped);
});

test("Forget wins over a launch on its way: before its turn, and while it reads", async () => {
  const early = await fresh({ settings: ON });
  early.config.markForgotten(STARTED + 1);
  assert.equal((await early.change(tick(PLACE), { launch: early.launch })).reason, "dropped");
  assert.equal(early.host.files.has(early.file), false);
  const later = { ...early.launch, startedAt: STARTED + 2 };
  assert.equal((await early.change(tick(PLACE), { launch: later })).reason, "saved", "a launch after it learns again");

  const during = await fresh({ settings: ON });
  const outcome = await during.change(
    (store) => {
      during.config.markForgotten(STARTED + 1);
      return tick(PLACE)(store);
    },
    { launch: during.launch },
  );
  assert.equal(outcome.reason, "dropped");
  assert.equal(during.host.files.has(during.file), false, "the file does not come back");
});

test("an earlier time of forgetting never takes the place of a later one", async () => {
  const { config, change, launch } = await fresh({ settings: ON });
  config.markForgotten(STARTED + 5);
  config.markForgotten(STARTED - 5);
  assert.equal((await change(tick(PLACE), { launch })).reason, "dropped");
});

test("Forget waits for a write on its way, then removes the file", async () => {
  const { config, host, file, change } = await fresh();
  const removeFile = async (target) => {
    if (!host.files.has(target)) return "absent";
    host.files.delete(target);
    return "removed";
  };
  const writing = change(tick(PLACE));
  const forgotten = config.forgetLearned(removeFile);
  assert.equal((await writing).changed, true);
  assert.deepEqual(await forgotten, { ok: true, reason: "removed", changed: true });
  assert.equal(host.files.has(file), false);
  assert.deepEqual(await config.forgetLearned(removeFile), { ok: true, reason: "absent", changed: false });
  for (const reason of ["other", "failed", "unknown"]) {
    assert.deepEqual(await config.forgetLearned(async () => reason), { ok: false, reason, changed: false });
  }
  assert.equal((await config.forgetLearned(async () => Promise.reject(new Error("no")))).ok, false);
});

// ---- the settings beside it ----

test("a window opened before a Forget cannot switch learning back on", async () => {
  const { config, host } = await fresh({ settings: ON });
  const stale = normalizeConfig(ON);
  host.files.set(config.configPath(), JSON.stringify({ learnForgotAt: 77, learnAsked: true }));
  const saved = await config.saveConfig({ ...stale, yolo: true }, { learnPatch: {} });
  assert.equal(saved.ok, true);
  const onDisk = JSON.parse(host.files.get(config.configPath()));
  assert.equal(onDisk.yolo, true);
  assert.deepEqual([onDisk.learnPlaces, onDisk.learnHabits, onDisk.learnStamp], [false, false, null]);
  assert.deepEqual([onDisk.learnForgotAt, onDisk.learnAsked], [77, true]);

  const habits = await config.saveConfig(stale, { learnPatch: { learnHabits: true, learnStamp: ON.learnStamp } });
  assert.deepEqual([habits.config.learnPlaces, habits.config.learnHabits], [false, true], "one switch is one switch");
  assert.equal(habits.config.learnForgotAt, 77);
});

test("without a learning change to make, what the file says of learning stays", async () => {
  const { config, host } = await fresh();
  const onDisk = () => JSON.parse(host.files.get(config.configPath()));
  await config.saveConfig(ON);
  assert.equal(onDisk().learnPlaces, true);
  await config.saveConfig({ ...ON, yolo: true }, { learnPatch: { learnPlaces: false } });
  assert.equal(onDisk().learnPlaces, false);
  const { learnPlaces: _places, learnHabits: _habits, ...unaware } = normalizeConfig({});
  await config.saveConfig({ ...unaware, showFocus: false });
  assert.equal(onDisk().learnPlaces, false, "a save that says nothing of learning does not switch it on");
});

test("saving something else leaves learning on for someone who never touched it", async () => {
  const { config, host } = await fresh();
  const { config: opened } = await config.loadConfigWithState();
  assert.deepEqual([opened.learnPlaces, opened.learnHabits], [true, true]);
  await config.saveConfig({ ...opened, yolo: true }, { learnPatch: {} });
  const onDisk = JSON.parse(host.files.get(config.configPath()));
  assert.deepEqual([onDisk.yolo, onDisk.learnPlaces, onDisk.learnHabits], [true, true, true]);
  const again = await config.loadConfig();
  assert.deepEqual([again.learnPlaces, again.learnHabits], [true, true]);
});

test("a damaged settings file blocks learning and is never written over", async () => {
  const { config, host } = await fresh();
  const file = config.configPath();
  host.files.set(file, "{ damaged");
  const loaded = await config.loadConfigWithState();
  assert.equal(loaded.learningBlockedByDamage, true);
  assert.deepEqual(
    [loaded.config.learnPlaces, loaded.config.learnHabits],
    [false, false],
    "a damaged file holds no yes",
  );
  for (const more of [undefined, { learnPatch: {} }, { learnPatch: { learnPlaces: true } }]) {
    const saved = await config.saveConfig({ ...loaded.config, yolo: true }, more);
    assert.deepEqual([saved.ok, saved.error], [false, config.SETTINGS_DAMAGED_ERROR]);
    assert.equal(host.files.get(file), "{ damaged");
  }
  // Put right on disk while the window was still open: what the window holds is not what the file says.
  host.files.set(file, JSON.stringify({ yolo: false }));
  const stale = await config.saveConfig(loaded.config, { learningBlockedByDamage: true });
  assert.equal(stale.ok, false);
  assert.deepEqual(JSON.parse(host.files.get(file)), { yolo: false });
});

test("an empty settings file is a damaged one: only a file that is not there is a fresh start", async () => {
  for (const empty of ["", " \n\t"]) {
    const { config, host } = await fresh();
    const file = config.configPath();
    assert.equal((await config.loadConfigWithState()).learningBlockedByDamage, false, "no file yet");
    host.files.set(file, empty);
    const loaded = await config.loadConfigWithState();
    assert.equal(loaded.learningBlockedByDamage, true);
    assert.deepEqual([loaded.config.learnPlaces, loaded.config.learnHabits], [false, false]);
    const saved = await config.saveConfig(normalizeConfig({}), { learnPatch: { learnPlaces: true } });
    assert.deepEqual([saved.ok, saved.error], [false, config.SETTINGS_DAMAGED_ERROR]);
    assert.equal(host.files.get(file), empty);
  }
});

test("a settings file that cannot be read is not written over either", async () => {
  const { config, host } = await fresh();
  host.files.set(config.configPath(), JSON.stringify({ yolo: true }));
  host.readTextFile = async () => {
    throw new Error("permission denied");
  };
  assert.equal((await config.loadConfigWithState()).learningBlockedByDamage, true);
  assert.equal((await config.saveConfig(normalizeConfig({}))).ok, false);
  assert.deepEqual(JSON.parse(host.files.get(config.configPath())), { yolo: true });
});

// ---- whose file it is ----

test("the file is marked with the home folder it was made in, and one with none is taken over on this account's yes", async () => {
  const { host, file, change, launch } = await fresh({ settings: {} });
  await change(tick(PLACE), { launch });
  assert.equal(JSON.parse(host.files.get(file)).home, HOME);

  const { home: _none, ...unmarked } = JSON.parse(core.serializeLearned(tick(OTHER)(core.emptyLearned()), TODAY));
  const nobodys = await fresh({ settings: {} });
  nobodys.host.files.set(nobodys.file, JSON.stringify(unmarked));
  assert.equal((await nobodys.change(tick(PLACE), { launch: nobodys.launch })).reason, "other-home");
  assert.deepEqual(JSON.parse(nobodys.host.files.get(nobodys.file)), unmarked);

  const older = await fresh({ settings: ON });
  older.host.files.set(older.file, JSON.stringify(unmarked));
  await older.change(tick(PLACE), { launch: older.launch });
  const now = JSON.parse(older.host.files.get(older.file));
  assert.equal(now.home, HOME);
  assert.equal(now.places.length, 2);
});

test("another account's file is neither changed nor taken over", async () => {
  const { host, file, change, launch } = await fresh({ settings: {} });
  await change(tick(PLACE), { launch });
  const before = host.files.get(file);
  const elsewhere = { realHome: "/home/kestrel" };
  assert.equal((await change(tick(OTHER), { launch: { ...launch, ...elsewhere } })).reason, "other-home");
  assert.equal((await change(tick(OTHER), elsewhere)).reason, "other-home", "a press in Settings");
  assert.equal(host.files.get(file), before);
});

test("the list of written places says learning is on, and how to be rid of it", async () => {
  const { config, file } = await fresh();
  const { holds } = config.writtenPlaces().find((entry) => entry.place === file);
  assert.match(holds, /on until you switch it off in Settings/);
  assert.match(holds, /Forget everything in Settings removes it/);
});
