// Herdr's mod engine is not Node. Its Object.prototype and Array.prototype are frozen, so
// `obj[key] = value` on a plain {} throws when the key names an inherited method ("constructor",
// "toString", "valueOf"). Its setTimeout, clearTimeout and setInterval exist but throw when
// called, and Intl, TextEncoder, structuredClone and AbortController are missing (decision D31).
// Plain Node accepts all of it. These cases are the places where that bit, and they earn their
// keep in the second run of the suite, `npm run test:parity`, where tests/engine/parity.mjs makes
// Node behave like the engine for the mod's code. The cases about timers also refuse them here,
// so they hold in the plain run too.
import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog, SANDBOX_HOME } from "./dialog-harness.mjs";
import { PASTED_SECRETS } from "./fixtures/pasted-secrets.mjs";
import { importMod } from "./helpers.mjs";

const BUILT_IN_NAMES = ["constructor", "toString", "valueOf", "hasOwnProperty", "toLocaleString", "__proto__"];
const KEY_FILE = { [`${SANDBOX_HOME}/.env`]: "TYPESAFE_API_KEY=ts_abc123456\n" };

const rewriteCore = await importMod("rewrite-core.js");
const historyCore = await importMod("history-core.js");
const jevCore = await importMod("jev-core.js");
const configCore = await importMod("config-core.js");
const sandbox = createDialogSandbox("engine-like");
const { default: Dialog } = await sandbox.importCopy("main.js");
const jev = await sandbox.importCopy("jev.js");
const history = await sandbox.importCopy("history.js");
const config = await sandbox.importCopy("config.js");
const { memoryHost } = await import("./mod-sandbox.mjs");

/** An object whose own keys are the built-in method names, as JSON from outside would carry them. */
const namedLikeBuiltIns = (value) =>
  JSON.parse(`{${BUILT_IN_NAMES.map((name) => `${JSON.stringify(name)}:${JSON.stringify(value)}`).join(",")}}`);
const ownKeys = (obj) => Object.keys(obj).sort();

const refused = (name) => () => {
  throw new Error(`${name} cannot be called in Herdr's engine`);
};
const TIMERS = ["setTimeout", "clearTimeout", "setInterval", "clearInterval"];

/** Runs the body with timers that throw, as in the engine, and puts Node's own back afterwards. */
async function withRefusedTimers(body) {
  const real = TIMERS.map((name) => [name, globalThis[name]]);
  for (const name of TIMERS) globalThis[name] = refused(name);
  try {
    return await body();
  } finally {
    for (const [name, fn] of real) globalThis[name] = fn;
  }
}

/** Answers every cloud call with `reply`, or never when reply is null, and records what was sent. */
async function withRouter(reply, body) {
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = (_url, init) => {
    sent.push(JSON.parse(String(init.body)));
    if (reply === null) return new Promise(() => {});
    return Promise.resolve({ ok: true, status: 200, text: async () => "", json: async () => reply });
  };
  sandbox.setHost(memoryHost({ files: KEY_FILE }));
  jev.clearJevKeyCache();
  try {
    return await body(sent);
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
}

const QUESTIONS = { is_ready: { type: "noul", question: "Is the brief ready to run?" } };

const CASES = {
  "History counts agents and modes whose names are built-in method names": () => {
    const entries = BUILT_IN_NAMES.flatMap((name) => [
      { timestamp: "2026-06-01T00:00:00Z", tier: "local", mode: name, harness: name },
      { timestamp: "2026-06-01T00:00:01Z", tier: "local", mode: "single", harness: name },
    ]);
    const summary = historyCore.summarizeHistory(entries);
    assert.deepEqual(ownKeys(summary.byHarness), [...BUILT_IN_NAMES].sort());
    for (const name of BUILT_IN_NAMES) assert.equal(Object.getOwnPropertyDescriptor(summary.byHarness, name).value, 2);
    assert.deepEqual({ ...summary.byMode }, { single: BUILT_IN_NAMES.length, orchestrator: 0, team_lead: 0 });
    assert.equal(summary.total, entries.length);
  },

  "the trace scrubber keeps keys that are built-in method names and still scrubs under them": () => {
    const pasted = PASTED_SECRETS[0];
    const out = rewriteCore.scrubTraceSecrets({
      note: namedLikeBuiltIns(pasted.text),
      password: "made-up",
      list: [namedLikeBuiltIns("plain")],
    });
    assert.deepEqual(ownKeys(out.note), [...BUILT_IN_NAMES].sort());
    for (const name of BUILT_IN_NAMES) {
      const kept = Object.getOwnPropertyDescriptor(out.note, name).value;
      assert.ok(
        pasted.secrets.every((secret) => !kept.includes(secret)),
        `${name}: the secret is still there`,
      );
      assert.equal(Object.getOwnPropertyDescriptor(out.list[0], name).value, "plain");
    }
    assert.equal(out.password, "[REDACTED]");
    assert.equal(
      Object.getPrototypeOf(out.note),
      Object.prototype,
      "a key named __proto__ must not swap the prototype",
    );
  },

  "what is sent to the cloud router keeps keys that are built-in method names": async () => {
    await withRouter({ model: "jev-1.16.0", answers: { is_ready: { noul: 0.9 } } }, async (sent) => {
      const state = { entry: namedLikeBuiltIns(`see ${SANDBOX_HOME}/notes/plan.md`) };
      const result = await jev.queryJevInterrogation({ model: "jev-1.16.0", state, questions: QUESTIONS }, {});
      assert.equal(result.answers.is_ready.noul, 0.9);
      assert.deepEqual(ownKeys(sent[0].state.entry), [...BUILT_IN_NAMES].sort());
      for (const name of BUILT_IN_NAMES) {
        assert.equal(Object.getOwnPropertyDescriptor(sent[0].state.entry, name).value, "see ~/notes/plan.md");
      }
    });
  },

  "a cloud call works when setTimeout throws, and still times out on the host's own wait": () =>
    withRefusedTimers(async () => {
      await withRouter({ model: "jev-1.16.0", answers: { is_ready: { noul: 0.9 } } }, async () => {
        const payload = { model: "jev-1.16.0", state: {}, questions: QUESTIONS };
        assert.equal((await jev.queryJevInterrogation(payload, {})).answers.is_ready.noul, 0.9, "no host wait passed");
        assert.equal(
          (await jev.queryJevInterrogation(payload, { sleep: () => new Promise(() => {}) })).answers.is_ready.noul,
          0.9,
        );
      });
      await withRouter(null, async () => {
        const waits = [];
        const sleep = async (ms) => void waits.push(ms);
        await assert.rejects(
          jev.queryJevInterrogation({ model: "jev-1.16.0", state: {}, questions: QUESTIONS }, { sleep }),
          /timed out after 10s/,
        );
        assert.deepEqual(waits, [10000]);
      });
    }),

  "a router reply and a settings file carrying built-in method names are read without harm": () => {
    const asked = jevCore.JEV_QUESTIONS;
    const reply = (extra) =>
      Object.fromEntries(
        Object.entries(asked).map(([key, q]) => {
          if (q.type === "noul") return [key, { noul: 0.25, ...namedLikeBuiltIns(1) }];
          const options = q.type === "choice" ? Object.keys(q.criteria) : q.criteria.map((_, level) => String(level));
          const probabilities = { [options[0]]: 0.9, ...extra };
          if (q.type === "choice") return [key, { choice: options[0], confidence: 0.9, probabilities }];
          return [key, { score: 0, confidence: 0.9, probabilities }];
        }),
      );
    const checked = jevCore.checkJevAnswers({ ...reply({}), ...namedLikeBuiltIns({ noul: 1 }) }, asked);
    assert.deepEqual(ownKeys(checked), ownKeys(asked));
    assert.throws(() => jevCore.checkJevAnswers(reply(namedLikeBuiltIns(0.5)), asked), /out of range or malformed/);

    const kept = historyCore.normalizeJevSignals({
      ...reply(namedLikeBuiltIns(0.5)),
      ...namedLikeBuiltIns({ noul: 1 }),
    });
    assert.ok(ownKeys(kept).length > 0 && ownKeys(kept).every((key) => Object.hasOwn(asked, key)));
    for (const entry of Object.values(kept)) {
      if (entry.probabilities) assert.ok(!ownKeys(entry.probabilities).some((key) => BUILT_IN_NAMES.includes(key)));
    }

    const settings = configCore.normalizeConfig({
      ...namedLikeBuiltIns("x"),
      slots: { ...namedLikeBuiltIns("claude:opus") },
    });
    assert.deepEqual(ownKeys(settings), ownKeys(configCore.DEFAULT_CONFIG));
    assert.ok(!ownKeys(settings.slots).some((key) => BUILT_IN_NAMES.includes(key)));
  },

  "every pasted secret is still scrubbed": () => {
    for (const { id, text, secrets } of PASTED_SECRETS) {
      const sent = rewriteCore.sanitizeForNetwork(text);
      assert.ok(secrets.length > 0 && secrets.every((secret) => !sent.includes(secret)), id);
    }
  },

  "ten launches at once leave ten History lines": async () => {
    const host = sandbox.setHost(memoryHost());
    const launch = (n) => ({
      tier: "local",
      latencyMs: n,
      mode: "single",
      harness: "claude",
      model: "sonnet",
      effort: "medium",
    });
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => history.appendRoutingHistory(launch(i + 1))),
    );
    assert.ok(
      results.every((r) => r.ok === true),
      JSON.stringify(results.find((r) => !r.ok)),
    );
    assert.equal(host.files.get(config.historyPath()).split("\n").filter(Boolean).length, 10);
    const shown = await history.readRoutingHistory(30);
    assert.equal(shown.total, 10);
    assert.equal(shown.summary.byHarness.claude, 10);
  },

  "the dialog opens, takes typed text and starts one agent": () =>
    withRefusedTimers(async () => {
      const dialog = await openDialog(sandbox, Dialog, {});
      try {
        await dialog.type("the checkout page is slow and the coupon box overlaps the total on small phones");
        await dialog.advance(2000);
        await dialog.pressEnter();
        await dialog.advance(60000);
        await dialog.settle();
        assert.equal(dialog.host.commands.filter((c) => c.name === "tab.new").length, 1);
      } finally {
        await dialog.close();
      }
    }),
};

test.after(sandbox.cleanup);

for (const [name, run] of Object.entries(CASES)) test(name, run);
