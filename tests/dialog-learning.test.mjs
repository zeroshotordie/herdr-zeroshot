// The line that says learning is on, and the Learning card in Settings, through the real dialog.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog } from "./dialog-harness.mjs";
import {
  CONFIG_FILE,
  filesWith,
  HARBOR,
  HOME,
  habitOf,
  KESTREL,
  LEARNED_FILE,
  learningOn,
  MARIGOLD,
  START,
  shellHost,
  storeWith,
  today,
} from "./fixtures/learning.mjs";
import { importMod } from "./helpers.mjs";

const core = await importMod("learn-core.js");
const { LEARN_CARD, LEARN_PASSIVE_NOTICE } = await importMod("submit-core.js");
const { sharedKey } = await importMod("brand.js");
const sandbox = createDialogSandbox("dialog-learning");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");
const config = await sandbox.importCopy("config.js");

const ACTIVE = { id: "space-1", name: "sandbox", active: true, machine: null, folder: START };
const OPEN = [
  ACTIVE,
  { id: "space-2", name: "birds", machine: null, folder: KESTREL },
  { id: "space-3", name: "flowers", machine: null, folder: MARIGOLD },
  { id: "space-4", name: "far", machine: "made-up-box", folder: HARBOR },
];
/** Both switches turned off by the person, with nothing to look at in the file. */
const OFF = Object.freeze({ learnPlaces: false, learnHabits: false, learnRules: 2 });
/** The learned file by itself, for a test that writes the settings file its own way. */
const filesOf = (store) => ({ [LEARNED_FILE]: filesWith({ store })[LEARNED_FILE] });
const HAND = (value) => ({ value, source: "hand" });
const HABITS = habitOf("fixing/large", { agent: HAND("codex"), effort: HAND("high") });

async function open({
  settings = {},
  store = null,
  files = {},
  shell = shellHost(),
  platform = "macos",
  agents = ["claude", "codex"],
  shared = {},
  host = {},
} = {}) {
  const dialog = await openDialog(sandbox, Dialog, {
    files: { ...filesWith({ settings, store }), ...files },
    agents,
    shared,
    host: { exec: shell.exec, spaces: () => OPEN, window: () => ({ platform }), ...host },
  });
  return { ...dialog, shell };
}
async function openCard(options) {
  const dialog = await open(options);
  await dialog.click("zs-gear-btn");
  return dialog;
}
const settingsOf = (dialog) => JSON.parse(dialog.host.files.get(CONFIG_FILE));
const savedStore = (dialog) => core.readLearned(dialog.host.files.get(LEARNED_FILE) ?? null).store;
const cardText = (dialog) => dialog.textIn("zs-card-learning");

// ---- the line that says learning is on ----

test("the first time, one line says learning is on, asks nothing, and is no strip", async () => {
  const dialog = await open();
  assert.equal(
    LEARN_PASSIVE_NOTICE,
    "ZeroShot remembers folders you use and picks you repeat, on this computer only. Switch off anytime.",
  );
  assert.ok(dialog.textIn("zs-learn-notice").includes(LEARN_PASSIVE_NOTICE));
  assert.deepEqual([dialog.view.learning.places, dialog.view.learning.habits], [true, true]);
  assert.equal(dialog.find("zs-learn-strip"), null);
  assert.equal(settingsOf(dialog).learnNoticeShown, undefined, "looking at it writes nothing");
});

test("typing takes the line away, and it is gone for good after a launch, not after a look", async () => {
  const dialog = await open();
  assert.ok(dialog.find("zs-learn-notice"));
  await dialog.type("fix the typo");
  assert.equal(dialog.find("zs-learn-notice"), null);
  await dialog.close();
  assert.notEqual(settingsOf(dialog).learnNoticeShown, true, "closing the dialog without a launch is no answer");

  const again = await open({ files: Object.fromEntries(dialog.host.files) });
  assert.ok(again.find("zs-learn-notice"), "so it is there once more");
  await again.type("fix the typo");
  again.view.launchMode = "raw";
  await again.pressEnter();
  await again.close();
  assert.equal(settingsOf(again).learnNoticeShown, true);
  assert.deepEqual([settingsOf(again).learnPlaces, settingsOf(again).learnHabits], [true, true], "learning stays on");
  const later = await open({ files: Object.fromEntries(again.host.files), settings: settingsOf(again) });
  assert.equal(later.find("zs-learn-notice"), null);
});

test("Settings in the line opens the card, scrolled to, with or without the note about sign-in checks", async () => {
  for (const settings of [{}, { authBypass: true }]) {
    const dialog = await open({ settings });
    await dialog.click("zs-learn-notice-settings");
    assert.equal(dialog.view.viewMode, "settings");
    const at = dialog.find("zs-settings-scroll").kids.findIndex((kid) => kid.id === "zs-card-learning");
    assert.deepEqual(dialog.view.settingsScroll.shown, [at]);
    assert.deepEqual([dialog.view.learning.places, dialog.view.learning.habits], [true, true], "and switches nothing");
    assert.equal(settingsOf(dialog).learnNoticeShown, true);
    await dialog.click("zs-drawer-back");
    assert.equal(dialog.find("zs-learn-notice"), null, "who has been to Settings is not told again");
  }
});

test("the line stays away from other notices, from work under way, from Windows and from a no", async () => {
  const draft = (text) => ({ [sharedKey("draft.v1")]: { text, attachments: [], at: Date.now() } });
  assert.ok((await open({ shared: draft("half an idea") })).find("zs-learn-notice"), "a kept draft is no obstacle");
  const none = async (options, why) => assert.equal((await open(options)).find("zs-learn-notice"), null, why);
  await none({ platform: "windows" }, "Windows");
  await none({ settings: learningOn({ learnNoticeShown: true }) }, "seen before");
  await none({ settings: { learnAsked: true } }, "No thanks in 1.2.0 still counts");
  await none({ settings: OFF }, "both switches off");
  await none({ shared: draft("word ".repeat(20000)) }, "the long-text line is there");
  const attached = {
    [sharedKey("draft.v1")]: { text: "", attachments: [{ path: "/srv/a.txt", name: "a.txt" }], at: Date.now() },
  };
  await none({ shared: attached }, "files take the room");

  const later = await open();
  later.view.error = "something else to say";
  assert.equal(later.find("zs-learn-notice"), null);

  const signedOut = await open();
  assert.ok(signedOut.find("zs-learn-notice"));
  signedOut.view.authMap = { claude: { status: "signed_out" }, codex: { status: "signed_out" } };
  assert.equal(signedOut.find("zs-learn-notice"), null, "signing in comes first");
});

test("a damaged settings file switches learning off, says so, and is left as it is", async () => {
  const dialog = await open({ files: { [CONFIG_FILE]: "{ damaged", ...filesOf(storeWith([KESTREL])) } });
  assert.equal(dialog.find("zs-learn-notice"), null);
  assert.deepEqual([dialog.view.learning.places, dialog.view.learning.habits], [false, false]);
  await dialog.click("zs-gear-btn");
  assert.match(dialog.textIn("zs-learn-damaged"), /settings file could not be read, so learning is off/);
  assert.equal(dialog.find("zs-learn-places"), null, "no switch that could not be saved");
  await dialog.click("zs-toggle-focus");
  assert.equal(dialog.host.files.get(CONFIG_FILE), "{ damaged");
  await dialog.close();
  assert.equal(dialog.host.files.get(CONFIG_FILE), "{ damaged");
});

// ---- the card ----

test("Settings of someone who never used learning starts no program and reads no learned file", async () => {
  const reads = [];
  const dialog = await open({ settings: { learnAsked: true } });
  const read = dialog.host.readTextFile;
  dialog.host.readTextFile = (file) => {
    reads.push(file);
    return read(file);
  };
  await dialog.click("zs-gear-btn");
  assert.deepEqual([dialog.shell.calls, reads], [[], []]);
  const text = cardText(dialog);
  assert.ok(text.includes("Learning: what ZeroShot remembers") && text.includes("Learning is off"));
  for (const words of [LEARN_CARD.places, LEARN_CARD.habits, "Off: Auto uses ZeroShot's built-in suggestions"]) {
    assert.ok(text.includes(words), words);
  }
  assert.equal(dialog.find("zs-learn-forget"), null, "nothing to forget");
});

test("on Windows the card says so and has no switches", async () => {
  const dialog = await openCard({ platform: "windows", settings: learningOn() });
  assert.match(cardText(dialog), /Not available on Windows yet/);
  assert.deepEqual(
    dialog.ids().filter((id) => id.startsWith("zs-learn-")),
    [],
  );
  assert.deepEqual(dialog.shell.calls, []);
});

test("a switch turned on is stamped with this account, one switch at a time", async () => {
  const dialog = await openCard({ settings: { learnAsked: true } });
  await dialog.click("zs-learn-places");
  assert.deepEqual(settingsOf(dialog).learnStamp, core.consentStamp(HOME));
  assert.deepEqual([settingsOf(dialog).learnPlaces, settingsOf(dialog).learnHabits], [true, false]);
  assert.doesNotMatch(cardText(dialog), /Learning is off/);
  assert.equal(dialog.host.files.has(LEARNED_FILE), false, "nothing learned, no file");
  await dialog.click("zs-learn-habits");
  assert.deepEqual([settingsOf(dialog).learnPlaces, settingsOf(dialog).learnHabits], [true, true]);
});

test("a switch turned on brings back what was learned before, and the folders of the open spaces", async () => {
  const store = storeWith([HARBOR], (had) => core.stampLearnedHome(had, HOME));
  const dialog = await openCard({ settings: { learnAsked: true }, store });
  assert.equal(dialog.find("zs-learn-places-fold"), null, "nothing was looked at while learning was off");
  await dialog.click("zs-learn-places");
  assert.equal(dialog.textIn("zs-learn-places-fold"), "Show 1 place");
  const paths = dialog.view.activePlacesList.map((place) => place.path);
  for (const path of [HARBOR, KESTREL, MARIGOLD]) assert.ok(paths.includes(path), path);
});

test("without a home folder to stamp the yes with, nothing is turned on", async () => {
  const dialog = await openCard({ settings: { learnAsked: true }, shell: shellHost({ slow: ["paths"] }) });
  await dialog.click("zs-learn-places");
  await dialog.advance(5000);
  assert.equal(settingsOf(dialog).learnPlaces, undefined);
  assert.equal(dialog.textIn("zs-learn-message"), LEARN_CARD.noHome);
});

test("a yes that could not be saved is taken back, and the card says so", async () => {
  const dialog = await openCard({ settings: { learnAsked: true } });
  dialog.host.writeTextFile = async () => {
    throw new Error("disk full");
  };
  await dialog.click("zs-learn-places");
  assert.equal(dialog.view.learning.places, false);
  assert.match(dialog.textIn("zs-learn-message"), /Could not save settings: disk full/);
});

test("the default agent: ZeroShot's own choice first and chosen already, then the ready agents", async () => {
  const dialog = await openCard({ settings: { learnAsked: true }, agents: ["claude", "codex", "opencode"] });
  assert.equal(dialog.find("zs-learn-start-builtin"), null, "not there while Habits is off");
  await dialog.click("zs-learn-habits");
  assert.match(cardText(dialog), /Default agent \(before habits form\)\s+Auto \(ZeroShot\)\s+Claude/);
  assert.ok(!settingsOf(dialog).learnStart || settingsOf(dialog).learnStart === "builtin", "nothing was chosen");
  dialog.view.authMap = { codex: { status: "signed_out" } };
  assert.equal(dialog.find("zs-learn-start-codex"), null, "signed out");
  await dialog.click("zs-learn-start-opencode");
  assert.equal(settingsOf(dialog).learnStart, "opencode");
  await dialog.click("zs-learn-start-builtin");
  assert.equal(settingsOf(dialog).learnStart, "builtin");

  const alone = await openCard({ settings: learningOn({ learnStart: null }), agents: ["claude"] });
  assert.equal(alone.find("zs-learn-start-builtin"), null, "one agent: nothing to choose");
});

test("Add folder: the folder picked is a place Auto may use, by its real path, wherever it lies", async () => {
  const asked = [];
  let picked = "/srv/sandbox/link";
  const pickFolder = async (options) => {
    asked.push(options);
    return picked;
  };
  const dialog = await openCard({
    settings: learningOn({ learnHabits: false }),
    store: storeWith([MARIGOLD]),
    shell: shellHost({ links: { "/srv/sandbox/link": HARBOR } }),
    host: { pickFolder },
  });
  await dialog.click("zs-learn-add-folder");
  assert.equal(asked.length, 1);
  const kept = () => savedStore(dialog).places.map((place) => [place.path, place.approved]);
  assert.deepEqual(kept(), [
    [MARIGOLD, true],
    [HARBOR, true],
  ]);
  assert.match(dialog.textIn("zs-learn-message"), /^Added harbor\. Auto may open work there\.$/);
  picked = "/tmp/pebble";
  await dialog.click("zs-learn-add-folder");
  assert.deepEqual(kept()[2], ["/tmp/pebble", true], "picking it is the yes a folder there needs");
  await dialog.click("zs-drawer-back");
  await dialog.type("in the harbor repo, fix the typo");
  assert.equal(dialog.view.target.folder, HARBOR, "and it counts at once");
});

test("Add folder takes a folder off the Never use list, and says so", async () => {
  const dialog = await openCard({
    settings: learningOn(),
    store: storeWith([MARIGOLD], (had) => ({ ...had, blocked: [HARBOR, KESTREL] })),
    host: { pickFolder: async () => HARBOR },
  });
  await dialog.click("zs-learn-add-folder");
  const { places, blocked } = savedStore(dialog);
  assert.deepEqual([places.map((place) => place.path), blocked], [[MARIGOLD, HARBOR], [KESTREL]]);
  assert.match(dialog.textIn("zs-learn-message"), /no longer on the list of folders never to use/);
});

test("Add folder: a folder that cannot be checked, or none picked, changes nothing", async () => {
  const cases = [
    [async () => null, null],
    [async () => HARBOR, /could not be checked, so it was not added/],
    [() => Promise.reject(new Error("no dialog")), /Could not pick a folder: no dialog/],
  ];
  for (const [pickFolder, says] of cases) {
    const shell = shellHost({ gone: [HARBOR] });
    const dialog = await openCard({
      settings: learningOn(),
      store: storeWith([MARIGOLD]),
      shell,
      host: { pickFolder },
    });
    const before = dialog.host.files.get(LEARNED_FILE);
    await dialog.click("zs-learn-add-folder");
    assert.equal(dialog.host.files.get(LEARNED_FILE), before);
    if (says) assert.match(dialog.textIn("zs-learn-message"), says);
    else assert.equal(dialog.find("zs-learn-message"), null);
  }
});

test("Add folder: a full list is named as the reason, and nothing is dropped to make room", async () => {
  const folders = Array.from({ length: 300 }, (_, i) => `${HOME}/work/made-up-${i}`);
  const dialog = await openCard({
    settings: learningOn(),
    store: storeWith(folders),
    host: { pickFolder: async () => HARBOR },
  });
  await dialog.click("zs-learn-add-folder");
  assert.equal(dialog.textIn("zs-learn-message"), "It keeps at most 300 places. Remove one to add another.");
  assert.deepEqual(
    savedStore(dialog).places.map((place) => place.path),
    folders,
  );
});

test("Add folder is there only while Places is on", async () => {
  const dialog = await openCard({ settings: learningOn({ learnPlaces: false }) });
  assert.equal(dialog.find("zs-learn-add-folder"), null);
});

test("lists are folded, show names without paths, and open a row at a time", async () => {
  const twin = `${HOME}/old/kestrel`;
  const store = storeWith([KESTREL, twin, MARIGOLD], (had) => core.addNickname(had, MARIGOLD, "the garden").store);
  const dialog = await openCard({ settings: learningOn(), store, shell: shellHost({ gone: [twin] }) });
  // The card's own words name a made-up kestrel too.
  const listed = () => cardText(dialog).replace(LEARN_CARD.places, "");
  assert.equal(dialog.textIn("zs-learn-places-fold"), "Show 3 places");
  assert.doesNotMatch(listed(), /kestrel/);
  await dialog.click("zs-learn-places-fold");
  const text = cardText(dialog);
  assert.match(text, /kestrel in work/);
  assert.match(text, /kestrel in old.*missing/s);
  assert.match(text, /the garden/);
  assert.doesNotMatch(text, /marigold|~\/work/, "a nickname stands for the name, and no path is shown");
  await dialog.click("zs-learn-place-2");
  assert.match(cardText(dialog), /~\/work\/marigold/);
  await dialog.click("zs-learn-place-0");
  assert.doesNotMatch(cardText(dialog), /~\/work\/marigold/, "one at a time");
  await dialog.click("zs-learn-place-0");
  assert.equal(dialog.find("zs-learn-place-remove"), null, "and a second press closes it");
  await dialog.click("zs-learn-places-fold");
  assert.doesNotMatch(listed(), /kestrel/);
});

test("a long list is drawn 50 rows at a time", async () => {
  const folders = Array.from({ length: 120 }, (_, i) => `${HOME}/work/made-up-${i}`);
  const dialog = await openCard({ settings: learningOn(), store: storeWith(folders) });
  const rows = () => dialog.ids().filter((id) => /^zs-learn-place-\d+$/.test(id)).length;
  await dialog.click("zs-learn-places-fold");
  assert.equal(rows(), 50);
  assert.equal(dialog.textIn("zs-learn-places-fold-more"), "Show 50 more");
  await dialog.click("zs-learn-places-fold-more");
  assert.equal(dialog.textIn("zs-learn-places-fold-more"), "Show 20 more");
  await dialog.click("zs-learn-places-fold-more");
  assert.equal(rows(), 120);
  assert.equal(dialog.find("zs-learn-places-fold-more"), null);
});

test("nicknames: added, refused with a reason, removed", async () => {
  const dialog = await openCard({ settings: learningOn(), store: storeWith([KESTREL, MARIGOLD]) });
  await dialog.click("zs-learn-places-fold");
  await dialog.click("zs-learn-place-0");
  dialog.view.nicknameInput.set_value("web");
  await dialog.click("zs-learn-nickname-add");
  assert.match(cardText(dialog), /That word is too common\. It would move your work/);
  dialog.view.nicknameInput.set_value("marigold");
  await dialog.click("zs-learn-nickname-add");
  assert.match(cardText(dialog), /Another place has that name/);
  assert.equal(dialog.view.nicknameInput.value(), "marigold", "what was typed stays, to be put right");
  assert.deepEqual(savedStore(dialog).places[0].nicknames, []);
  dialog.view.nicknameInput.set_value("the nest");
  dialog.view.nicknameInput.listeners.submit({}, dialog.cx);
  await dialog.settle();
  assert.deepEqual(savedStore(dialog).places[0].nicknames, ["the nest"]);
  assert.equal(dialog.view.nicknameInput.value(), "");
  assert.doesNotMatch(cardText(dialog), /too common|Another place/);
  await dialog.click("zs-learn-nickname-0");
  assert.deepEqual(savedStore(dialog).places[0].nicknames, []);
});

test("Remove, Never use and the tick do what they say", async () => {
  const tmp = "/tmp/pebble";
  const store = core.learnPlaceFromLaunch(
    storeWith([KESTREL, MARIGOLD]),
    { folder: tmp, spaceRoot: tmp, home: HOME, tempDirs: ["/tmp"] },
    core.dayStamp(Date.now()),
  ).store;
  const dialog = await openCard({ settings: learningOn(), store });
  await dialog.click("zs-learn-places-fold");
  assert.match(dialog.textIn("zs-learn-place-2"), /pebble.*needs your tick/);
  await dialog.click("zs-learn-place-0");
  assert.equal(dialog.find("zs-learn-place-tick"), null, "a usable place needs none");
  await dialog.click("zs-learn-place-2");
  await dialog.click("zs-learn-place-tick");
  assert.equal(savedStore(dialog).places[2].approved, true);
  assert.doesNotMatch(dialog.textIn("zs-learn-place-2"), /tick/);

  await dialog.click("zs-learn-place-0");
  await dialog.click("zs-learn-place-remove");
  assert.deepEqual(
    savedStore(dialog).places.map((place) => place.path),
    [MARIGOLD, tmp],
  );
  assert.deepEqual(savedStore(dialog).blocked, []);
  await dialog.click("zs-learn-place-0");
  await dialog.click("zs-learn-place-never");
  assert.deepEqual([savedStore(dialog).places.length, savedStore(dialog).blocked], [1, [MARIGOLD]]);
  assert.ok(
    dialog.view.activePlacesList.every((place) => place.path !== MARIGOLD),
    "not while a space is open there either",
  );
});

test("habits are worded as the person's own picks, and Remove starts them again from nothing", async () => {
  const dialog = await openCard({ settings: learningOn(), store: HABITS });
  assert.equal(dialog.textIn("zs-learn-habits-fold"), "Show 1 habit");
  await dialog.click("zs-learn-habits-fold");
  assert.match(dialog.textIn("zs-learn-habit-0"), /^Large fixes: you picked Codex, high effort, 3 days running/);
  await dialog.click("zs-learn-habit-remove-0");
  assert.deepEqual(savedStore(dialog).habits, []);
});

test("a habit too old to follow is listed as what it is, and not counted as a habit", async () => {
  const old = HABITS.habits.map((state) => ({ ...state, confirmed: "2020-01-03", counted: "2020-01-03" }));
  const dialog = await openCard({ settings: learningOn(), store: { ...HABITS, habits: old } });
  assert.equal(dialog.textIn("zs-learn-habits-fold"), "Show 1 saved pick");
  await dialog.click("zs-learn-habits-fold");
  assert.match(
    dialog.textIn("zs-learn-habit-0"),
    /3 days running\. That was over 180 days ago, so Auto no longer does/,
  );
});

test("a switch is a pause: off and on at once, with no question, and what was learned is kept", async () => {
  const dialog = await openCard({
    settings: learningOn(),
    store: storeWith([KESTREL], (had) => ({ ...had, habits: HABITS.habits, blocked: [HARBOR] })),
  });
  const kept = dialog.host.files.get(LEARNED_FILE);
  const before = Date.now();
  await dialog.click("zs-learn-places");
  assert.equal(settingsOf(dialog).learnPlaces, false);
  assert.ok(settingsOf(dialog).learnForgotAt >= before, "a launch on its way teaches nothing now");
  assert.equal(dialog.view.placeIndex, null, "nothing moves any more");
  assert.equal(dialog.textIn("zs-learn-places-fold"), "Show 1 place", "what is kept is still shown");
  await dialog.click("zs-learn-habits");
  assert.deepEqual([settingsOf(dialog).learnPlaces, settingsOf(dialog).learnHabits], [false, false]);
  const asks = dialog.ids().filter((id) => /^zs-learn-(ask|keep|drop)/.test(id));
  assert.deepEqual(asks, []);
  assert.equal(dialog.host.files.get(LEARNED_FILE), kept);

  await dialog.click("zs-learn-places");
  await dialog.click("zs-learn-habits");
  assert.deepEqual([settingsOf(dialog).learnPlaces, settingsOf(dialog).learnHabits], [true, true]);
  assert.equal(dialog.host.files.get(LEARNED_FILE), kept);
  await dialog.click("zs-drawer-back");
  await dialog.type("in the kestrel repo, fix the typo");
  assert.equal(dialog.view.target.folder, KESTREL, "and it is used again");
});

test("switched off without ever having been asked, Settings still shows what was kept", async () => {
  const store = storeWith([KESTREL], (had) => core.stampLearnedHome(had, HOME));
  const dialog = await openCard({ settings: {}, store });
  await dialog.click("zs-learn-places");
  await dialog.click("zs-learn-habits");
  const later = await openCard({ files: Object.fromEntries(dialog.host.files), settings: settingsOf(dialog) });
  assert.match(cardText(later), /Learning is off/);
  assert.equal(later.textIn("zs-learn-places-fold"), "Show 1 place");
  assert.ok(later.find("zs-learn-forget"));
});

test("a launch on its way teaches nothing after a switch-off or a Forget that could not reach the settings", async () => {
  for (const presses of [["zs-learn-places"], ["zs-learn-forget", "zs-learn-forget-yes"]]) {
    const dialog = await openCard({ settings: learningOn(), store: storeWith([KESTREL]) });
    const write = dialog.host.writeTextFile;
    dialog.host.writeTextFile = async function writeTextFile(file, ...rest) {
      if (file === CONFIG_FILE) throw new Error("disk full");
      return write.call(this, file, ...rest);
    };
    // Later than the forgetting of the case before, which this copy of the mod remembers.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const startedAt = Date.now() - 1;
    for (const id of presses) await dialog.click(id);
    const taught = await config.changeLearned(
      (store) => core.learnPlaceFromTick(store, MARIGOLD, core.dayStamp(Date.now())).store,
      {
        plainFile: async () => "plain",
        today: core.dayStamp(Date.now()),
        launch: { startedAt, realHome: HOME },
      },
    );
    assert.equal(taught.reason, "dropped", presses[0]);
  }
});

test("Forget everything asks in place, then the file is gone and both switches are off", async () => {
  const store = storeWith([KESTREL, MARIGOLD], (had) => ({ ...had, habits: HABITS.habits, blocked: [HARBOR] }));
  const dialog = await openCard({ settings: learningOn({ learnStart: "codex" }), store });
  await dialog.click("zs-learn-forget");
  assert.match(
    dialog.textIn("zs-learn-ask-forget"),
    /This forgets 2 places, 1 habit and 1 folder you said never to use\. It removes the file from this computer, not from backups, and turns both switches off\. Your starting agent setting stays\./,
  );
  assert.ok(dialog.host.files.has(LEARNED_FILE));
  await dialog.click("zs-learn-forget-no");
  assert.ok(dialog.host.files.has(LEARNED_FILE));
  await dialog.click("zs-learn-forget");
  await dialog.click("zs-learn-forget-yes");
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
  const { learnPlaces, learnHabits, learnStamp, learnStart, learnForgotAt } = settingsOf(dialog);
  assert.deepEqual([learnPlaces, learnHabits, learnStamp, learnStart], [false, false, null, "codex"]);
  assert.ok(learnForgotAt > 0);
  assert.equal(
    dialog.textIn("zs-learn-message"),
    "Forgotten. The file is gone from this computer, and learning is off. Your starting agent setting stays.",
  );
  assert.match(cardText(dialog), /Learning is off/);
  assert.equal(dialog.find("zs-learn-places-fold"), null);
  await dialog.click("zs-learn-places");
  assert.equal(settingsOf(dialog).learnPlaces, true, "and learning can be turned on again");
});

test("Forget is the last control in the card, below every list", async () => {
  const store = storeWith([KESTREL], (had) => ({ ...had, habits: HABITS.habits, blocked: [HARBOR] }));
  const dialog = await openCard({ settings: learningOn(), store });
  for (const list of ["places", "habits", "nevers"]) await dialog.click(`zs-learn-${list}-fold`);
  // The text of the card runs in the order it is drawn.
  const lists = /kestrel.*Large fixes.*harbor in work Allow again.*/;
  assert.match(cardText(dialog), new RegExp(`${lists.source}Forget everything$`));
  await dialog.click("zs-learn-forget");
  assert.match(cardText(dialog), new RegExp(`${lists.source}This forgets .* Forget everything Cancel$`));
});

test("after Forget everything, Settings starts no program again and has nothing to forget", async () => {
  const dialog = await openCard({ settings: learningOn(), store: storeWith([KESTREL]) });
  await dialog.click("zs-learn-forget");
  await dialog.click("zs-learn-forget-yes");
  assert.equal(dialog.find("zs-learn-forget"), null);
  const later = await openCard({ settings: settingsOf(dialog) });
  assert.deepEqual(later.shell.calls, []);
  assert.equal(later.find("zs-learn-forget"), null);
});

test("switched off with nothing kept, no program runs and the learned file is not read", async () => {
  const reads = [];
  const store = storeWith([KESTREL]);
  const files = new Map(Object.entries(filesWith({ settings: OFF, store })));
  const readTextFile = async (file) => {
    reads.push(file);
    return files.get(file) ?? null;
  };
  const dialog = await openCard({ settings: OFF, store, host: { readTextFile } });
  assert.ok(reads.includes(CONFIG_FILE), "the reads are seen");
  assert.deepEqual([dialog.shell.calls, reads.includes(LEARNED_FILE)], [[], false]);
  assert.match(cardText(dialog), /Learning is off/);
});

test("a yes to another wording is not acted on, but what it may have left can be forgotten", async () => {
  const settings = { ...OFF, learnStamp: { ...core.consentStamp(HOME), wording: 99 } };
  const dialog = await openCard({ settings, store: storeWith([KESTREL]) });
  assert.deepEqual(dialog.shell.calls, [], "nothing was looked at");
  await dialog.click("zs-learn-forget");
  await dialog.click("zs-learn-forget-yes");
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
});

test("the button to forget stays while a file with nothing in it is still there", async () => {
  const dialog = await openCard({ settings: learningOn({ learnHabits: false }), store: storeWith([KESTREL]) });
  await dialog.click("zs-learn-places-fold");
  await dialog.click("zs-learn-place-0");
  await dialog.click("zs-learn-place-remove");
  await dialog.click("zs-learn-places");
  assert.equal(savedStore(dialog).places.length, 0);
  await dialog.click("zs-learn-forget");
  await dialog.click("zs-learn-forget-yes");
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
});

test("a folder never to use is listed by name and may be allowed again", async () => {
  const store = storeWith([KESTREL], (had) => ({ ...had, blocked: [HARBOR, MARIGOLD] }));
  const dialog = await openCard({ settings: learningOn(), store });
  assert.equal(dialog.textIn("zs-learn-nevers-fold"), "Show 2 folders never used");
  assert.doesNotMatch(cardText(dialog), /harbor/, "folded at first");
  await dialog.click("zs-learn-nevers-fold");
  assert.equal(dialog.textIn("zs-learn-nevers-fold"), "Hide folders never used");
  assert.match(dialog.textIn("zs-learn-never-0"), /harbor in work Allow again/);
  await dialog.click("zs-learn-never-allow-0");
  assert.deepEqual(savedStore(dialog).blocked, [MARIGOLD]);
  await dialog.click("zs-learn-nevers-fold");
  assert.equal(dialog.textIn("zs-learn-nevers-fold"), "Show 1 folder never used");
  await dialog.click("zs-learn-nevers-fold");
  await dialog.click("zs-learn-never-allow-0");
  assert.deepEqual([savedStore(dialog).blocked, dialog.find("zs-learn-nevers-fold")], [[], null]);
});

test("an opened place shows its path without marks that turn the text around", async () => {
  const odd = `${HOME}/work/safe\u202egnp.exe\u009b\u2028x`;
  const file = JSON.stringify({
    version: 1,
    places: [{ path: odd, approved: true, used: today().slice(0, 7) }],
  });
  const dialog = await openCard({ settings: learningOn(), files: { [LEARNED_FILE]: file } });
  await dialog.click("zs-learn-places-fold");
  await dialog.click("zs-learn-place-0");
  assert.match(dialog.textIn("zs-learn-place-open-0"), /~\/work\/safegnp\.exe/);
  assert.doesNotMatch(cardText(dialog), /[\u202a-\u202e\u2066-\u2069\u0080-\u009f\u2028\u2029]/);
});

test("a link in the file's place is left alone, and the card says learning is off", async () => {
  const dialog = await openCard({
    settings: learningOn(),
    store: storeWith([KESTREL]),
    shell: shellHost({ linked: true }),
  });
  assert.match(cardText(dialog), /is a link or a folder, not a plain file/);
  await dialog.click("zs-learn-forget");
  await dialog.click("zs-learn-forget-yes");
  assert.ok(dialog.host.files.has(LEARNED_FILE));
  assert.equal(
    dialog.textIn("zs-learn-message"),
    "Learning is off. The learned file is a link or a folder, not a plain file, so it was left alone.",
  );
  assert.deepEqual([settingsOf(dialog).learnPlaces, settingsOf(dialog).learnHabits], [false, false]);
  // Opened again, the card still has the way to it: the file was not removed.
  const later = await openCard({ files: Object.fromEntries(dialog.host.files), settings: settingsOf(dialog) });
  assert.ok(later.find("zs-learn-forget"));
});

test("a damaged file is left alone until Forget removes it", async () => {
  const files = { [LEARNED_FILE]: "{ damaged" };
  const dialog = await openCard({ settings: learningOn(), files, host: { pickFolder: async () => HARBOR } });
  assert.match(cardText(dialog), /The learned file is damaged, so learning is paused/);
  assert.deepEqual(dialog.view.activePlacesList, [], "nor do open spaces count: who may be used is not known");
  await dialog.click("zs-learn-add-folder");
  assert.match(dialog.textIn("zs-learn-message"), /damaged/);
  assert.equal(dialog.host.files.get(LEARNED_FILE), "{ damaged");
  await dialog.click("zs-learn-forget");
  await dialog.click("zs-learn-forget-yes");
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
});

test("what was learned in another account is said, not used, not changed, and can be forgotten", async () => {
  const store = storeWith([KESTREL], (had) => core.stampLearnedHome(had, "/home/harbor"));
  const dialog = await openCard({ settings: {}, store, host: { pickFolder: async () => MARIGOLD } });
  const before = dialog.host.files.get(LEARNED_FILE);
  assert.match(cardText(dialog), /learned in another account/);
  assert.doesNotMatch(cardText(dialog), /Learning is off/, "the switches are on");
  assert.deepEqual([dialog.view.learning.places, dialog.view.learning.habits], [false, false]);
  assert.equal(dialog.find("zs-learn-places-fold"), null, "and what it holds is not shown");
  await dialog.click("zs-learn-add-folder");
  assert.equal(dialog.host.files.get(LEARNED_FILE), before);
  assert.equal(dialog.view.card.failed, true);
  await dialog.click("zs-learn-forget");
  await dialog.click("zs-learn-forget-yes");
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
});

test("a press on a switch does not take over a learned file that says nobody's name: only Forget lets go of it", async () => {
  for (const settings of [{}, { learnAsked: true }]) {
    const dialog = await openCard({ settings, store: storeWith([KESTREL]) });
    const before = dialog.host.files.get(LEARNED_FILE);
    for (let press = 0; press < 3; press++) await dialog.click("zs-learn-places");
    if (!settingsOf(dialog).learnPlaces) await dialog.click("zs-learn-places");
    assert.equal(settingsOf(dialog).learnPlaces, true, "the switch itself is on");
    assert.equal(settingsOf(dialog).learnStamp ?? null, null);
    assert.equal(dialog.view.learning.places, false);
    assert.match(cardText(dialog), /learned in another account/);
    assert.equal(dialog.host.files.get(LEARNED_FILE), before);

    await dialog.click("zs-learn-forget");
    await dialog.click("zs-learn-forget-yes");
    assert.equal(dialog.host.files.has(LEARNED_FILE), false);
    await dialog.click("zs-learn-places");
    assert.deepEqual(settingsOf(dialog).learnStamp, core.consentStamp(HOME), "and then it starts anew");
    assert.equal(dialog.view.learning.places, true);
  }
});

test("a file from 1.2.0 with this account's yes is used, and marked at the next change", async () => {
  const dialog = await openCard({
    settings: learningOn(),
    store: storeWith([KESTREL]),
    host: { pickFolder: async () => HARBOR },
  });
  assert.equal(savedStore(dialog).home, null, "the setup");
  assert.equal(dialog.textIn("zs-learn-places-fold"), "Show 1 place");
  await dialog.click("zs-learn-add-folder");
  assert.equal(savedStore(dialog).home, HOME);
  assert.equal(savedStore(dialog).places.length, 2);
});

test("all 300 places ticked is said in the card", async () => {
  const folders = Array.from({ length: 300 }, (_, i) => `${HOME}/work/made-up-${i}`);
  const dialog = await openCard({ settings: learningOn(), store: storeWith(folders) });
  assert.match(cardText(dialog), /You ticked 300 places, the most it keeps/);
});

test("a switch turned on in the card counts for the draft already typed, and off puts the target back", async () => {
  const dialog = await open({ settings: learningOn({ learnPlaces: false }), store: storeWith([KESTREL]) });
  await dialog.type("in the kestrel repo, fix the typo");
  assert.equal(dialog.view.targetOrigin, "start");
  await dialog.click("zs-gear-btn");
  await dialog.click("zs-learn-places");
  assert.equal(dialog.view.targetOrigin, "auto");
  await dialog.click("zs-learn-places");
  assert.equal(dialog.view.targetOrigin, "start");
});

test("another setting changed in a window from before a Forget leaves learning off", async () => {
  const dialog = await openCard({ settings: learningOn(), store: storeWith([KESTREL]) });
  dialog.host.files.set(CONFIG_FILE, JSON.stringify({ learnAsked: true, learnForgotAt: Date.now() }));
  await dialog.click("zs-toggle-focus");
  assert.equal(settingsOf(dialog).learnPlaces, false);
  assert.deepEqual([dialog.view.learning.places, dialog.view.learning.habits], [false, false]);
});

test("a switch turned on in a window from before a Forget does not bring the other one back", async () => {
  const dialog = await openCard({ settings: learningOn({ learnPlaces: false }) });
  dialog.host.files.set(CONFIG_FILE, JSON.stringify({ learnAsked: true, learnForgotAt: Date.now() }));
  await dialog.click("zs-learn-places");
  assert.deepEqual([settingsOf(dialog).learnPlaces, settingsOf(dialog).learnHabits], [true, false]);
  assert.deepEqual([dialog.view.learning.places, dialog.view.learning.habits], [true, false]);
});

test("a damaged file can be forgotten with learning off", async () => {
  const settings = learningOn({ learnPlaces: false, learnHabits: false });
  const dialog = await openCard({ settings, files: { [LEARNED_FILE]: "{ damaged" } });
  await dialog.click("zs-learn-forget");
  await dialog.click("zs-learn-forget-yes");
  assert.equal(dialog.host.files.has(LEARNED_FILE), false);
});

test("one press in the card at a time", async () => {
  let asked = 0;
  const pickFolder = () => {
    asked++;
    return new Promise(() => {});
  };
  const dialog = await openCard({ settings: learningOn(), host: { pickFolder } });
  await dialog.click("zs-learn-add-folder");
  await dialog.click("zs-learn-add-folder");
  await dialog.click("zs-learn-places");
  assert.equal(asked, 1);
  assert.equal(settingsOf(dialog).learnPlaces, true, "a press meanwhile is dropped, not kept for later");
});

test("every button and list of learning can be reached with the keyboard, and has an id of its own kind", async () => {
  const dialog = await openCard({
    settings: learningOn(),
    store: storeWith([KESTREL], (had) => ({ ...had, habits: HABITS.habits })),
  });
  await dialog.click("zs-learn-places-fold");
  await dialog.click("zs-learn-habits-fold");
  await dialog.click("zs-learn-place-0");
  const walk = (node, inside, out) => {
    if (!node || typeof node !== "object") return out;
    if (node.handlers.click) out.push(node);
    for (const kid of node.kids) walk(kid, inside, out);
    return out;
  };
  const clickable = walk(dialog.find("zs-card-learning"), true, []);
  assert.ok(clickable.length >= 11);
  for (const node of clickable) {
    assert.match(String(node.id), /^zs-learn-/);
    assert.equal(node.tab, 0, node.id);
  }
});
