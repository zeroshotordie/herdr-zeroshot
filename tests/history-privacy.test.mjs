import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const historyCore = await importMod("history-core.js");

test("buildHistoryRecord enforces strict 9-key whitelist and strips prompt/path/title data", () => {
  const rec = historyCore.buildHistoryRecord({
    timestamp: "2026-12-23T15:00:00.000Z",
    tier: "jev",
    latencyMs: 142.6,
    answers: {
      scope_size: {
        score: 2.1,
        confidence: 0.85,
        probabilities: { 0: 0.05, 1: 0.15, 2: 0.55, 3: 0.25 },
        legend: "ignored",
      },
      is_technical_task: { noul: 0.96 },
      unknown_extra: { noul: 1.0 },
    },
    mode: "team_lead",
    harness: "antigravity",
    model: "gemini-4-neon-xhigh",
    effort: "xhigh",
    overrides: { harness: "auto", model: "auto", effort: "xhigh" },
    rawPrompt: "SECRET USER PROMPT MUST NEVER BE STORED",
    folder: "/tmp/private/path",
  });

  assert.deepEqual(Object.keys(rec).sort(), [...historyCore.ALLOWED_HISTORY_KEYS].sort());
  assert.equal(rec.latency_ms, 143);
  assert.equal(rec.model, "gemini-4-neon");
  assert.equal(rec.overrides.harness, null);
  assert.equal(rec.overrides.effort, "xhigh");
  assert.equal("unknown_extra" in rec.signals, false);
  assert.equal("legend" in rec.signals.scope_size, false);

  const line = historyCore.serializeHistoryRecord(rec);
  assert.equal(line.includes("SECRET USER PROMPT"), false);
  assert.equal(line.includes("/tmp/private"), false);
});

test("assertNoSecrets rejects API keys, Bearer headers, and embedded newlines", () => {
  for (const bad of [
    '{"token":"ts_abc123456"}',
    '{"x":"sk-1234567890"}',
    '{"h":"Authorization: Bearer xyz"}',
    '{"k":"TYPESAFE_API_KEY=123"}',
    '{"line":"has\\nnewline"}\nextra',
  ]) {
    assert.throws(() => historyCore.assertNoSecrets(bad));
  }
});

test("parseHistoryJsonl tolerates malformed lines and summarizeHistory computes stats", () => {
  const l1 = historyCore.serializeHistoryRecord(
    historyCore.buildHistoryRecord({
      tier: "jev",
      latencyMs: 120,
      mode: "team_lead",
      harness: "claude",
      model: "opus",
      effort: "high",
    }),
  );
  const l2 = historyCore.serializeHistoryRecord(
    historyCore.buildHistoryRecord({
      tier: "local",
      latencyMs: 1,
      mode: "single",
      harness: "codex",
      model: "codex-default",
      effort: "medium",
    }),
  );
  const parsed = historyCore.parseHistoryJsonl(`${l1}\nnot-json\n\n${l2}\n`, 10);
  assert.equal(parsed.total, 2);
  assert.equal(parsed.malformed, 1);
  assert.equal(parsed.entries[0].tier, "local"); // newest first

  const stats = historyCore.summarizeHistory(parsed.entries);
  assert.equal(stats.total, 2);
  assert.equal(stats.jevCount, 1);
  assert.equal(stats.localCount, 1);
  assert.equal(stats.medianJevMs, 120);
  assert.equal(stats.byMode.team_lead, 1);
});

// PRACTICES' scan: the agent name used to accept anything made of letters, digits, dots, dashes and
// underscores, so "--some-flag" was written to the file as if it were an agent.
test("the agent name in a History line is an id that starts with a letter or digit, never a flag", () => {
  const launch = { tier: "local", mode: "single", model: "sonnet", effort: "medium" };
  const refused = [
    "--dangerously-skip-permissions",
    "-p",
    "  --yolo  ",
    "-",
    ".hidden",
    "_agent",
    "two words",
    "claude --flag",
    "tab\tinside",
    "a".repeat(33),
    "",
    "auto",
    42,
    null,
  ];
  for (const harness of refused) {
    const rec = historyCore.buildHistoryRecord({ ...launch, harness, overrides: { harness } });
    assert.equal(rec.harness, null, `kept ${JSON.stringify(harness)}`);
    assert.equal(rec.overrides.harness, null, `kept the override ${JSON.stringify(harness)}`);
  }

  const kept = [
    ["claude", "claude"],
    ["antigravity", "antigravity"],
    ["codex", "codex"],
    ["pi", "pi"],
    ["opencode", "opencode"],
    [" Claude ", "claude"],
    ["gemini", "antigravity"],
    ["my-agent_2.1", "my-agent_2.1"],
    ["9lives", "9lives"],
    ["a".repeat(32), "a".repeat(32)],
  ];
  for (const [harness, written] of kept) {
    const rec = historyCore.buildHistoryRecord({ ...launch, harness, overrides: { harness } });
    assert.equal(rec.harness, written);
    assert.equal(rec.overrides.harness, written);
  }
});
