// Rules that must hold for any text a person can type or paste, and the answers the pure modules
// give for one text. This file imports nothing and uses plain JavaScript only, because it runs in
// two places unchanged: under node --test (tests/generated-inputs.test.mjs) and inside Herdr's
// engine (tests/engine/in-engine.mjs copies it into a throwaway mod).

/** The mod files whose exports, put together in one object, are the `mods` every rule takes. */
export const RULE_MODULES = [
  "rewrite-core.js",
  "router-local.js",
  "history-core.js",
  "submit-core.js",
  "time-core.js",
  "settings-core.js",
  "learn-core.js",
  "place-core.js",
  "quota-core.js",
  "decision-core.js",
  "save-core.js",
  "cli-core.js",
];

const MODES = ["single", "orchestrator", "team_lead"];
const PICK_SOURCES = ["hand", "typed", "pin", "habit", "start", "builtin"];
const TITLE_LIMIT = 48;

function expect(ok, message) {
  if (!ok) throw new Error(message);
}

function decision(mods, text) {
  const { tier, mode, harness, model, effort, subAgentCount } = mods.routeLocally(text);
  return { tier, mode, harness, model, effort, subAgentCount };
}

function gate(mods, text) {
  const { needsTranslation, p } = mods.detectNeedsTranslationLocally(text, mods.extractLocalSignals(text));
  return { needsTranslation, p };
}

// Every field a history record takes is filled with the text, as a key and as a value.
function historyLine(mods, text) {
  const record = mods.buildHistoryRecord({
    timestamp: text,
    tier: text,
    latencyMs: text,
    answers: { [text]: text },
    localSignals: { [text]: text, note: text },
    mode: text,
    harness: text,
    model: text,
    effort: text,
    overrides: { harness: text, model: text, effort: text, [text]: text },
  });
  return mods.serializeHistoryRecord(record);
}

// One press of Enter with nothing else in the way: no launch on its way, the target reachable.
function press(mods, text) {
  return mods.decideLaunch({ text }, {}, () => "job-1");
}

// Made-up places for the place matcher: plain names, one with a nickname, two that differ by a
// tail, an everyday word, a name with an accent, and names Herdr's engine refuses as keys of {}.
const WORK = "/made-up-home/work";
const PLACES = [
  { path: `${WORK}/harbor`, name: "harbor", nicknames: [] },
  { path: `${WORK}/kestrel`, name: "kestrel", nicknames: [] },
  { path: `${WORK}/marigold`, name: "marigold", nicknames: ["the shop"] },
  { path: `${WORK}/pebble`, name: "pebble", nicknames: [] },
  { path: `${WORK}/pebble-v2`, name: "pebble-v2", nicknames: [] },
  { path: `${WORK}/docs`, name: "docs", nicknames: [] },
  { path: `${WORK}/caf\u00e9`, name: "caf\u00e9", nicknames: [] },
  { path: `${WORK}/constructor`, name: "constructor", nicknames: [] },
  { path: `${WORK}/toString`, name: "toString", nicknames: ["valueOf"] },
];
const DAY = "2026-12-27";

function placeAnswer(mods, text) {
  const { action, place, reason } = mods.decidePlace(text, PLACES, { current: PLACES[0].path });
  return { action, place: place ? place.name : null, reason };
}

function candidatesIn(mods, text) {
  const { candidates, nonCurrent, reason } = mods.extractPlaceCandidates(text, PLACES, { current: PLACES[0].path });
  const shown = ({ place, surface, isCurrent }) => [place.name, surface, isCurrent];
  return { candidates: candidates.map(shown), nonCurrent: nonCurrent.map(shown), reason };
}

// A learned file with the text in every place a file can carry text, as a key too.
function learnedFile(text) {
  return JSON.stringify({
    version: 1,
    written: text,
    [text]: text,
    places: [
      { path: text, name: text, nicknames: [text], approved: true, needsTick: false, used: text },
      {
        path: `${WORK}/${text}`,
        name: text,
        nicknames: [text, "the shop"],
        approved: text,
        used: "2026-12",
        agedOn: text,
      },
      { path: `${WORK}/kestrel`, name: text, nicknames: [text.slice(0, 40)], used: "2026-11", [text]: text },
    ],
    blocked: [text, `${WORK}/${text}/never`],
    habits: [
      { kind: text, part: text, agent: text, trying: text, run: text, counted: text, active: text, confirmed: text },
      { kind: "fixing/large", part: "agent", trying: text, run: 2, counted: DAY, active: text, confirmed: DAY },
      { kind: "tests/small", part: "model", agent: text, trying: "opus", run: 1, counted: DAY },
      { kind: "tests/small", part: "effort", trying: "high", run: 1, counted: DAY, against: text, [text]: text },
    ],
  });
}

function leaves(value) {
  if (typeof value === "string") return [value];
  return value && typeof value === "object" ? Object.values(value).flatMap(leaves) : [];
}

/** name -> rule(mods, text). A rule fails by throwing. */
export const RULES = {
  "the scrubber returns text, and scrubbing twice changes nothing more": (mods, text) => {
    const once = mods.sanitizeForNetwork(text);
    expect(typeof once === "string", `the scrubber returned ${typeof once}`);
    expect(mods.sanitizeForNetwork(once) === once, "scrubbing a second time changed the text again");
  },

  "local routing answers, with a known mode, and gives the same answer twice": (mods, text) => {
    const first = decision(mods, text);
    expect(MODES.includes(first.mode), `unknown mode ${first.mode}`);
    const second = decision(mods, text);
    expect(JSON.stringify(second) === JSON.stringify(first), "the same text was routed two ways");
    const { needsTranslation, p } = gate(mods, text);
    expect(typeof needsTranslation === "boolean", `needsTranslation is ${typeof needsTranslation}`);
    expect(p >= 0 && p <= 1, `p out of range: ${p}`);
  },

  "any text gets a usable decision with habits and a starting agent too": (mods, text) => {
    const learned = { mainAgent: "codex", habit: { harness: "claude", models: { claude: "haiku" }, effort: "max" } };
    const { mode, pickSources } = mods.routeLocally(text, { learned });
    expect(MODES.includes(mode), `unknown mode ${mode}`);
    for (const part of ["harness", "model", "effort"]) {
      expect(PICK_SOURCES.includes(pickSources[part]), `unknown source ${pickSources[part]} for ${part}`);
    }
  },

  "quota parsers and Ollama host parser never throw on arbitrary text": (mods, text) => {
    const claude = mods.parseClaudeUsageOutput(0, text, text, { nowSec: 1798459200 });
    expect(claude && claude.harness === "claude", "parseClaudeUsageOutput did not return a claude reading");
    const agy = mods.parseAgyUsageOutput(0, text, text, { nowSec: 1798459200 });
    expect(agy && agy.harness === "antigravity", "parseAgyUsageOutput did not return an antigravity reading");
    const codex = mods.parseCodexSessionLine(text, 1798459200);
    expect(codex === null || codex.harness === "codex", "parseCodexSessionLine returned bad shape");
    const host = mods.parseOllamaHost(text);
    expect(typeof host.ok === "boolean", "parseOllamaHost returned non-boolean ok");
    if (host.ok && !host.loopback) {
      expect(String(host.origin).startsWith("https://"), "non-loopback Ollama host allowed without https://");
    }
  },

  "a save command that is accepted reads back the same from its own line": (mods, text) => {
    for (const argv of [["jot", text], [text], ["jot", "--", "{text}", text]]) {
      const checked = mods.validateSaveArgv(argv);
      if (!checked.ok) continue;
      const again = mods.parseSaveCommand(mods.formatSaveCommand(argv));
      expect(JSON.stringify(again.argv) === JSON.stringify(argv), `read back as ${JSON.stringify(again)}`);
    }
    const typed = mods.parseSaveCommand(text);
    if (typed.ok) expect(mods.validateSaveArgv(typed.argv).ok, "a typed command was accepted that the check refuses");
    else expect(typeof typed.error === "string" && typed.error.length > 0, "a refused command says nothing");
  },

  "a draft reaches the save command whole, as one argument, or not at all": (mods, text) => {
    for (const platform of ["macos", "windows"]) {
      const spec = mods.buildSaveExecSpec(["jot", "--", "{text}"], text, { platform });
      expect(spec.ok || spec.error.length > 0, "a refused save says nothing");
      const sent = text.split("\0").join("").trim();
      if (spec.ok) expect(spec.args.length === 2 && spec.args[1] === sent, "the draft was changed on its way");
      else expect(!mods.hasLaunchableText(text) || sent.length > 2048, `refused: ${spec.error}`);
    }
  },

  "a note goes into the notes file whole, and Undo leaves the file as it was": (mods, text) => {
    const note = mods.formatBuiltInNote(text, { attachments: [text], now: 1798459200000 });
    expect(note.ok || note.error.length > 0, "a refused note says nothing");
    if (!note.ok) return;
    expect(note.block.includes(text.split("\0").join("").trim()), "the note is not the draft");
    for (const before of ["", text, `${text}\n`, note.block]) {
      const after = mods.appendNoteContent(before, note.block);
      if (!after.ok) continue;
      expect(after.text.startsWith(before) && after.text.endsWith(note.block), "what was there has changed");
      const undone = mods.removeBuiltInNote(after.text, note.block);
      // All that may differ is the line break that ends the file.
      expect(undone.ok && undone.text.replace(/\n+$/, "") === before.replace(/\n+$/, ""), "Undo changed the file");
    }
  },

  "the command line launches the text it was given or refuses, and never throws": (mods, text) => {
    const marked = mods.parseCliArgs(["--json", "--", text]);
    expect(marked.ok && marked.opts.prompt === text && marked.opts.json, "text after -- was read as an option");
    const bare = mods.parseCliArgs([text]);
    expect(bare.ok || (bare.exitCode === 2 && bare.opts === null), "a refusal is not exit code 2");
    if (bare.ok && !text.startsWith("-")) expect(bare.opts.prompt === text, "the prompt was changed");
    for (const flag of ["--agent", "--model", "--folder", "--timeout"]) {
      const { ok, error } = mods.parseCliArgs([flag, text, "x"]);
      expect(ok || !/[\r\n]/.test(error), "an error has a line break");
    }
  },

  "the command line prints one line of JSON, and the prompt only for a dry run": (mods, text) => {
    const result = { ok: true, terminal: text, spaceName: text, tabTitle: text, finalPrompt: `marigold ${text}` };
    const line = mods.formatCliOutput(result, { json: true });
    expect(line.endsWith("\n") && !line.slice(0, -1).includes("\n"), "the JSON is not on one line");
    const printed = JSON.parse(line);
    expect(!("finalPrompt" in printed), "a launch printed its prompt");
    expect(printed.terminal === null || /^[A-Za-z0-9._:-]+$/.test(printed.terminal), "an odd terminal id was printed");
    const dry = JSON.parse(mods.formatCliOutput({ ...result, dryRun: true }, { json: true }));
    expect(dry.finalPrompt === result.finalPrompt, "a dry run does not print the prompt as it is");
    const rows = mods.formatCliOutput(result).split("\n");
    expect(rows.length <= 6, "a name took more than one line");
    const said = mods.parseHerdrDoResult(text, text, 1);
    expect(!said.ok && said.error.length > 0 && !/[\r\n]/.test(said.error), "a failed call says nothing readable");
  },

  "a tab title already taken gets a number, on one line": (mods, text) => {
    for (const mode of MODES) {
      const taken = mods.formatTabTitle(text, mode);
      const title = mods.uniqueTabTitle(text, mode, [taken]);
      expect(!/[\r\n]/.test(title), "a numbered tab title has a line break");
      expect(title !== taken, `the title ${JSON.stringify(taken)} was given twice`);
    }
  },

  "a tab title is one short line": (mods, text) => {
    const fallback = mods.deriveFallbackTitle(text);
    expect(fallback.length > 0 && fallback.length <= TITLE_LIMIT, `fallback title length ${fallback.length}`);
    for (const mode of MODES) {
      for (const title of [mods.formatTabTitle(fallback, mode), mods.formatTabTitle(text, mode)]) {
        expect(!/[\r\n]/.test(title), "a tab title has a line break");
        expect(title.length <= TITLE_LIMIT + "Lead: ".length, `title length ${title.length}`);
      }
    }
  },

  "the quoted original request cannot close its own block": (mods, text) => {
    const lines = mods.buildVerbatimBlock(text).split("\n");
    const fence = lines[1].replace(/text$/, "");
    expect(/^`{3,}$/.test(fence), `the block opens with ${JSON.stringify(lines[1])}`);
    expect(lines.at(-1) === fence, "the block does not end with its own fence");
    const closers = lines.slice(2, -1).filter((line) => line.trim().startsWith(fence));
    expect(closers.length === 0, `the text closes its own block: ${JSON.stringify(closers)}`);
  },

  "a press launches only text with a letter or digit in it, and long text is said to be long": (mods, text) => {
    const pressed = press(mods, text);
    expect(pressed.go === mods.hasLaunchableText(text), `go is ${pressed.go} for this text`);
    if (pressed.go) expect(pressed.jobId === "job-1", `the launch carries the id ${pressed.jobId}`);
    else expect(typeof pressed.error === "string" && pressed.error.length > 0, "a refused press says nothing");
    const notice = mods.longTextNotice(text);
    expect((notice !== null) === text.trim().length > mods.SCRUB_MAX_CHARS, `the long-text line is ${notice}`);
  },

  "a history line keeps the nine allowed fields and no free text": (mods, text) => {
    const line = JSON.parse(historyLine(mods, text));
    const [kept, allowed] = [Object.keys(line).sort(), [...mods.ALLOWED_HISTORY_KEYS].sort()];
    expect(kept.join() === allowed.join(), `a history line has the fields ${kept.join(", ")}`);
    for (const value of leaves(line)) {
      expect(/^[A-Za-z0-9._:-]{1,64}$/.test(value), `free text in a history line: ${JSON.stringify(value)}`);
    }
  },

  "the place matcher answers move, offer or stay, the same twice, and only with a place it was given": (mods, text) => {
    const first = placeAnswer(mods, text);
    expect(["move", "offer", "stay"].includes(first.action), `unknown action ${first.action}`);
    expect(Object.values(mods.PLACE_REASONS).includes(first.reason), `unknown reason ${first.reason}`);
    const known = PLACES.some((place) => place.name === first.place);
    expect(first.action === "stay" ? first.place === null : known, `${first.action} with the place ${first.place}`);
    expect(first.place !== PLACES[0].name, "a move or an offer to the place the target is in already");
    expect(JSON.stringify(placeAnswer(mods, text)) === JSON.stringify(first), "the same draft was read two ways");
    for (const context of [{ pairedMachine: true }, { handPicked: true }]) {
      expect(mods.decidePlace(text, PLACES, context).action === "stay", `a move with ${Object.keys(context)[0]}`);
    }
    // Text after a line break never moves the target. All it can do is keep it where it is: when
    // it names another place, or when it is the first thing said after the place.
    const body = text.replace(/^\s+/, "");
    if (!body) return;
    const [named, plain] = ["in kestrel, in the marigold repo", "and then some more"].map((tail) =>
      placeAnswer(mods, `${body}\n${tail}`),
    );
    if (plain.action === "move") expect(named.action === "stay", "a second place on a later line was not seen");
    else expect(JSON.stringify(named) === JSON.stringify(plain), "text after a line break changed the answer");
    // Whatever stands before the place, it does not move the target.
    const later = placeAnswer(mods, `- ${body}`);
    expect(later.action !== "move", "a draft that starts with a bullet moved the target");
  },

  "the places a draft names are at most five, each by words that stand in the draft, and none is pasted": (
    mods,
    text,
  ) => {
    const { candidates, nonCurrent, reason } = candidatesIn(mods, text);
    const reasons = [...Object.values(mods.PLACE_REASONS), mods.OVERFLOW_REASON];
    expect(reasons.includes(reason), `unknown reason ${reason}`);
    expect(candidates.length <= mods.LEARN_LIMITS.placeJudgeMaxCandidates, `${candidates.length} places`);
    for (const [name, surface, isCurrent] of candidates) {
      const place = PLACES.find((one) => one.name === name);
      expect(text.includes(surface), `${JSON.stringify(surface)} is not in the draft`);
      const keys = [place.name, ...place.nicknames].map(mods.nameKey);
      expect(keys.includes(mods.nameKey(surface)), `${JSON.stringify(surface)} does not name ${name}`);
      expect(isCurrent === (name === PLACES[0].name), `${name} is called the current place: ${isCurrent}`);
    }
    expect(
      nonCurrent.every(([name]) => name !== PLACES[0].name),
      "the current place is one to move to",
    );
    const pasted = [
      `\`\`\`\n${text}`,
      `"${text.replace(/"/g, "")}"`,
      text
        .split(/[\n\r\v\f\u2028\u2029]/)
        .map((line) => `> ${line}`)
        .join("\n"),
    ];
    for (const paste of pasted) expect(candidatesIn(mods, paste).candidates.length === 0, "a pasted name was listed");
  },

  "a name key holds letters and digits only, and a name of one character has no match": (mods, text) => {
    const key = mods.nameKey(text);
    expect(/^[\p{L}\p{N}]*$/u.test(key), `a key with ${JSON.stringify(key)}`);
    expect(key === mods.nameKey(text), "one name, two keys");
    const alone = mods.decidePlace(`in ${text.slice(0, 1)} fix it`, [{ path: `${WORK}/one`, name: text.slice(0, 1) }]);
    expect(alone.action === "stay", "a name of one character matched");
  },

  "the learned file is read without throwing, keeps only safe names and paths, and writes back the same": (
    mods,
    text,
  ) => {
    for (const file of [text, learnedFile(text)]) {
      const read = mods.readLearned(file);
      expect(typeof read.ok === "boolean" && typeof read.reason === "string", "the reader gave no verdict");
      const { places, blocked, habits } = read.store;
      for (const path of [...places.map((place) => place.path), ...blocked]) {
        const plain = [...path].every((char) => char >= " " && char !== "\u007f");
        expect(path.startsWith("/") && !path.includes("..") && plain, `kept path ${JSON.stringify(path)}`);
      }
      for (const place of places) {
        expect(place.path.endsWith(`/${place.name}`), `the name ${JSON.stringify(place.name)} is not the folder's`);
        expect(!blocked.includes(place.path), "a blocked path is a place");
        for (const nickname of place.nicknames) {
          expect(
            mods.nicknameProblem(nickname, place.path, places) === null,
            `kept nickname ${JSON.stringify(nickname)}`,
          );
        }
      }
      for (const state of habits) {
        for (const value of [state.agent, state.trying, state.active].filter((name) => name !== null)) {
          expect(/^[a-z0-9][a-z0-9._/-]{0,72}$/.test(value), `free text in a habit: ${JSON.stringify(value)}`);
        }
      }
      const written = mods.serializeLearned(read.store, DAY);
      const again = mods.readLearned(written);
      expect(again.ok && again.dropped === 0, "what was written does not read back whole");
      expect(mods.serializeLearned(again.store, DAY) === written, "writing twice gives two files");
    }
  },
};

/**
 * What the pure modules answer for one text, as plain data. Node and Herdr's engine must give the
 * same answers for the same text. `p` is rounded: the two engines may differ in the last digit of
 * a floating-point sum. The history line goes without its timestamp, which is the time of the call
 * whenever the text is not a date.
 */
export function answers(mods, text) {
  const { needsTranslation, p } = gate(mods, text);
  const fallback = mods.deriveFallbackTitle(text);
  return {
    scrubbed: mods.sanitizeForNetwork(text),
    signals: mods.extractLocalSignals(text),
    route: decision(mods, text),
    gate: { needsTranslation, p: Math.round(p * 1e6) / 1e6 },
    titles: [fallback, ...MODES.map((mode) => mods.formatTabTitle(text, mode))],
    block: mods.buildVerbatimBlock(text),
    history: { ...JSON.parse(historyLine(mods, text)), timestamp: undefined },
    press: press(mods, text),
    longText: mods.longTextNotice(text),
    place: placeAnswer(mods, text),
    candidates: candidatesIn(mods, text),
    nameKey: mods.nameKey(text),
    commonName: mods.isCommonName(text),
    nickname: mods.nicknameProblem(text.slice(0, 48), PLACES[1].path, PLACES),
    learned: [text, learnedFile(text)].map((file) => {
      const { ok, reason, store, dropped } = mods.readLearned(file);
      return { ok, reason, dropped, written: mods.serializeLearned(store, DAY) };
    }),
    tick: mods.tickNeeded(`${WORK}/${text}`, { home: "/made-up-home", tempDirs: ["/tmp"], downloads: null }),
  };
}

// Three days of hand picks, a day of them left alone, then two picks against: what the habit is
// after each launch, and what the file holds at the end.
function habitStory(mods) {
  const launch = (value, source) => ({
    kind: "fixing/large",
    picks: { agent: { value, source }, model: { value: "gpt-5.4", source }, effort: { value: "high", source } },
  });
  const days = [
    ["2026-12-01", "codex", "hand"],
    ["2026-12-01", "codex", "hand"],
    ["2026-12-02", "codex", "hand"],
    ["2026-12-03", "codex", "typed"],
    ["2026-12-04", "codex", "habit"],
    ["2026-12-05", "claude", "hand"],
    ["2026-12-05", "claude", "hand"],
    ["2026-12-06", "claude", "builtin"],
  ];
  let store = mods.emptyLearned();
  const after = days.map(([day, value, source]) => {
    store = mods.recordLaunchPicks(store, launch(value, source), day).store;
    return [
      mods.activeHabit(store, "fixing/large", "agent", day),
      mods.activeHabit(store, "fixing/large", "model", day, "codex"),
      mods.activeHabit(store, "fixing/large", "effort", day),
    ];
  });
  return { after, file: mods.serializeLearned(store, "2026-12-06") };
}

// Whose learned file it is, and the open spaces that count as places.
function homeStory(mods) {
  const home = "/made-up-home";
  const store = mods.addFolderPlace(mods.emptyLearned(), `${WORK}/kestrel`, DAY).store;
  const stamped = mods.stampLearnedHome(store, home);
  const open = [`${WORK}/marigold`, `${WORK}/kestrel`, `${home}/.cache/pebble`, home, null].map((realPath) => ({
    folder: `${WORK}/lantern`,
    realPath,
  }));
  return {
    checks: [
      mods.checkLearnedHome(mods.emptyLearned(), null, home),
      mods.checkLearnedHome(store, null, home),
      mods.checkLearnedHome(store, mods.consentStamp(home), home),
      mods.checkLearnedHome(stamped, null, home),
      mods.checkLearnedHome(stamped, null, "/another-home"),
      mods.checkLearnedHome(stamped, null, null),
    ],
    file: mods.serializeLearned(stamped, DAY),
    live: mods.mergeLiveOpenSpaces(stamped.places, open, { realPaths: { home } }),
  };
}

// A place from a launch, a tick, a nickname, a year and a half going by on two different days.
function placeStory(mods) {
  const real = { home: "/made-up-home", tempDirs: ["/tmp", "/private/tmp"], downloads: "/made-up-home/Downloads" };
  const launch = (folder, more = {}) => ({ folder, spaceRoot: folder, ...real, ...more });
  let store = mods.emptyLearned();
  const outcomes = [
    launch(`${WORK}/harbor`),
    launch(`${WORK}/harbor/src`, { spaceRoot: `${WORK}/harbor` }),
    launch(`${WORK}/harbor/src`, { spaceRoot: `${WORK}/harbor`, handPicked: true }),
    launch("/made-up-home"),
    launch("/tmp/scratch"),
    launch("/made-up-home/Downloads/unpacked"),
    launch(`${WORK}/.hidden/kestrel`),
    launch(`${WORK}/remote`, { pairedMachine: true }),
    launch(`${WORK}/constructor`),
  ].map((one) => {
    const result = mods.learnPlaceFromLaunch(store, one, "2025-05-10");
    store = result.store;
    return [result.outcome, result.why];
  });
  store = mods.learnPlaceFromTick(store, `${WORK}/marigold`, "2025-05-10").store;
  const nicknames = ["the shop", "docs", "ab", "harbor", "x".repeat(41), "two\nlines"].map(
    (name) => mods.addNickname(store, `${WORK}/marigold`, name).why,
  );
  store = mods.addNickname(store, `${WORK}/marigold`, "the shop").store;
  store = mods.neverUsePlace(store, `${WORK}/constructor`).store;
  const usableThen = mods.usablePlaces(store, "2025-05-10").map((place) => place.name);
  const firstDay = mods.ageLearned(store, "2026-12-27");
  const secondDay = mods.ageLearned(firstDay.store, "2026-12-28");
  return {
    outcomes,
    nicknames,
    usableThen,
    usableLater: mods.usablePlaces(firstDay.store, "2026-12-27").map((place) => place.name),
    droppedFirstDay: firstDay.droppedPlaces.map((place) => place.name),
    droppedSecondDay: secondDay.droppedPlaces.map((place) => place.name),
    file: mods.serializeLearned(secondDay.store, "2026-12-28"),
  };
}

/**
 * What the modules answer where no text is involved: whether a time is still fresh, and what
 * Settings offers and says. Node and Herdr's engine must agree on these too.
 */
export function fixedAnswers(mods) {
  const agents = [
    { id: "claude", label: "Claude Code", run: ["claude"] },
    { id: "codex", label: "Codex", run: ["codex", "--yolo"] },
    { id: "pi", label: "Pi", run: ["pi", "--permission-mode", "bypassPermissions"] },
  ];
  const choices = [
    { value: "auto", label: "Auto" },
    { value: "claude:opus", harness: "claude", label: "Claude Opus" },
    { value: "codex:default", harness: "codex", label: "Default" },
    { value: "pi:default", harness: "pi", label: "Default" },
  ];
  const times = [1000, 1059, 1060, 999];
  const notTimes = [undefined, null, "1000", 0 / 0, 1 / 0];
  return {
    fresh: [...times.map((now) => mods.isFresh(1000, now, 60)), ...notTimes.map((at) => mods.isFresh(at, 1000, 60))],
    rewriteChoices: mods.rewriteChoices(choices, agents),
    rewriteChoiceText: [
      mods.rewriteChoiceText({ pinned: false }, agents),
      mods.rewriteChoiceText({ pinned: true, harness: "pi", pinValue: "pi:default" }, agents),
    ],
    permissionSwitch: [
      mods.permissionSwitchText(true, agents),
      mods.permissionSwitchText(false, agents),
      mods.permissionSwitchText(false, agents.slice(0, 1)),
    ],
    cloudRouting: [
      mods.cloudRoutingOn({ jevEnabled: true, jevConsent: true }, { available: true }),
      mods.cloudRoutingOn({ jevEnabled: true }, { available: true }),
      mods.cloudRoutingPatch(true),
      mods.cloudRoutingPatch(false),
      mods.cloudRoutingLapsed({ jevEnabled: true, jevConsent: true }, { checked: true, available: false }),
      mods.cloudRoutingLapsed({ jevEnabled: true, jevConsent: true }, { checked: false, available: false }),
    ],
    limits: mods.LEARN_LIMITS,
    // Composed and decomposed, look-alike letters, invisible characters, other scripts.
    nameKeys: [
      "my-app",
      "my_app",
      "myApp",
      "HTMLParser",
      "html parser",
      "caf\u00e9",
      "cafe\u0301",
      "l\u0430ntern",
      "\u0130stanbul",
      "d\u0131\u015f",
      "kes\u200btrel",
      "re\u00adport\u202egnp.exe",
      "\uff4b\uff45\uff53\uff54\uff52\uff45\uff4c\uff12",
      "\u685c\u30d7\u30ed\u30b8\u30a7\u30af\u30c8",
      "\ud83c\udf89",
      "---",
      "x",
      "\u1100\u1161",
      "\ud83d",
    ].map((name) => mods.nameKey(name)),
    jobKinds: [
      {},
      { debugging: 0.84, backendSystems: 0.78, scope: 2.1, isTechnical: 0.9 },
      { uiFrontend: 0.88, backendSystems: 0.88, scope: 0.84, isTechnical: 0.9 },
      { testing: 0.84, scope: 0.85, isTechnical: 0.9 },
      { research: 0.69, scope: 1.84, isTechnical: 0.9 },
      { multimodal: 0.92, scope: 1.85, isTechnical: 0.9 },
      { isTechnical: 0.15, scope: 1 },
      { isTechnical: 0.5, scope: 0 / 0 },
    ].map((signals) => mods.jobKind(signals).id),
    habits: habitStory(mods),
    places: placeStory(mods),
    home: homeStory(mods),
    consent: [
      mods.consentStamp("/made-up-home"),
      mods.checkConsent(mods.consentStamp("/made-up-home"), "/made-up-home"),
      mods.checkConsent(mods.consentStamp("/made-up-home"), "/another-home"),
      mods.checkConsent({ home: "/made-up-home", wording: 0 }, "/made-up-home"),
      mods.checkConsent(null, "/made-up-home"),
    ],
    day: [
      mods.dayStamp(new Date(2026, 11, 27, 12)),
      mods.dayStamp(new Date(2027, 0, 1, 0, 0, 1)),
      mods.dayStamp(0 / 0),
    ],
    quota: [
      mods.parseClaudeReset("Jan 1, 2027 at 4pm (UTC)", 1798459200, 86400 * 30, { useLocalDate: false }),
      mods.parseClaudeReset("Jan 2 at 4pm (UTC)", 1798459200, 86400 * 30, { useLocalDate: false }),
      mods.parseClaudeReset("Jan 1, 2027 at 4pm (America/New_York)", 1798459200, 86400 * 30, { useLocalDate: true }),
      mods.parseIsoTimestampSec("2027-01-01T16:00:00-05:00"),
      mods.normalizeReservePct(25),
      mods.normalizeReservePct(99),
      mods.monthMinutes(Date.UTC(2028, 2, 1, 0, 0, 0) / 1000),
    ],
    decision: [
      mods.parseOllamaHost(null),
      mods.parseOllamaHost("0.0.0.0:11434"),
      mods.parseOllamaHost("http://ollama.example.com:11434"),
      mods.parseOllamaHost("https://ollama.example.com:8443"),
      mods.isOllamaVersionTooOld("0.40.0"),
      mods.isOllamaVersionTooOld("0.40.1"),
      mods.recommendedOllamaPullCommand({ platform: "macos" }),
      mods.recommendedOllamaPullCommand({ platform: "linux" }),
      mods.normalizeCloudflareAccountId("0123456789abcdef0123456789abcdef"),
      mods.normalizeCloudflareAccountId("bad"),
    ],
  };
}
