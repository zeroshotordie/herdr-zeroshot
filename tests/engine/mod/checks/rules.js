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
];

const MODES = ["single", "orchestrator", "team_lead"];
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
  };
}
