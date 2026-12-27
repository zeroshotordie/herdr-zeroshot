import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const catalog = await importMod("catalog.js");
const disc = await importMod("discovery-core.js");
const channel = await importMod("channel.js");
const historyCore = await importMod("history-core.js");

test("parseClaudeAuthStatus extracts signed-in boolean without leaking emails or org IDs", () => {
  const ready = disc.parseClaudeAuthStatus(
    0,
    JSON.stringify({
      loggedIn: true,
      authMethod: "claude.ai-custom-plan-leak",
      email: "user@example.com",
      orgId: "org_secret_123",
    }),
  );
  assert.equal(ready.status, "ready");
  assert.equal(ready.detail, "signed in");
  assert.equal(JSON.stringify(ready).includes("claude.ai-custom-plan-leak"), false);
  assert.equal(JSON.stringify(ready).includes("user@example.com"), false);
  assert.equal(JSON.stringify(ready).includes("org_secret_123"), false);

  const out = disc.parseClaudeAuthStatus(1, JSON.stringify({ loggedIn: false }));
  assert.equal(out.status, "signed_out");

  // Unparseable output never falsely locks out Bedrock/Vertex/custom env users.
  const unknown = disc.parseClaudeAuthStatus(1, "some custom enterprise error");
  assert.equal(unknown.status, "unknown");
});

test("parseCodexAuthStatus distinguishes signed_out, ready, and unknown cleanly", () => {
  assert.equal(disc.parseCodexAuthStatus(1, "Not logged in\n").status, "signed_out");
  assert.equal(disc.parseCodexAuthStatus(0, "Logged in using ChatGPT\n").status, "ready");
  assert.equal(disc.parseCodexAuthStatus(-1, "", "timed out").status, "unknown");
});

test("parseAgyModelsOutput parses real tab-separated output into deduplicated base models with sorted efforts", () => {
  const sample = [
    "Fetching available models...",
    "gemini-4-neon-high\tGemini Neon (High)",
    "gemini-4-neon-xhigh\tGemini Neon (XHigh)",
    "gemini-4-neon-medium\tGemini Neon (Medium)",
    "gemini-4-neon-low\tGemini Neon (Low)",
    "gemini-4-hydrogen-medium\tGemini Hydrogen (Medium)",
    "gemini-4-hydrogen-low\tGemini Hydrogen (Low)",
    "gemini-pro-orchestrator-neon\tOrchestrator (Neon)",
  ].join("\n");

  const res = disc.parseAgyModelsOutput(0, sample);
  assert.equal(res.status, "ready");
  assert.equal(res.models.length, 3);

  const neon = res.models.find((m) => m.id === "gemini-4-neon");
  assert.equal(neon.label, "Gemini Neon");
  assert.equal(neon.tier, "flagship");
  assert.deepEqual(neon.efforts, ["low", "medium", "high", "xhigh"]);

  const orch = res.models.find((m) => m.id === "gemini-pro-orchestrator-neon");
  assert.equal(orch.tier, "orchestrator");
  assert.deepEqual(orch.efforts, []);

  const signedOut = disc.parseAgyModelsOutput(1, "", "Not logged in. Run agy login.");
  assert.equal(signedOut.status, "signed_out");
  assert.deepEqual(signedOut.models, []);
});

test("parsePiModelsOutput parses tabular pi --list-models output and maps thinking column to efforts", () => {
  const sample = [
    "provider    model               context  max-out  thinking  images",
    "google      gemini-2.5-pro      1.0M     65.5K    yes       yes",
    "deepseek    deepseek-chat       128K     16K      no        no",
  ].join("\n");
  const models = disc.parsePiModelsOutput(0, sample);
  assert.equal(models.length, 2);
  assert.equal(models[0].id, "google/gemini-2.5-pro");
  assert.equal(models[0].efforts.length > 0, true);
  assert.equal(models[1].id, "deepseek/deepseek-chat");
  assert.deepEqual(models[1].efforts, []);
});

test("filterRoutableHarnesses skips confirmed signed-out CLIs, avoids false lockouts, and supports authBypass", () => {
  const installed = catalog.resolveAvailableHarnesses([
    { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
    { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
    { key: "codex", name: "Codex", run: ["codex"], installed: true },
  ]);

  const partial = disc.filterRoutableHarnesses(installed, {
    claude: { status: "ready" },
    antigravity: { status: "unknown" },
    codex: { status: "signed_out" },
  });
  assert.deepEqual(
    partial.routable.map((h) => h.id),
    ["claude", "antigravity"],
  );
  assert.deepEqual(
    partial.signedOut.map((h) => h.id),
    ["codex"],
  );
  assert.equal(partial.allConfirmedSignedOut, false);

  const allOut = disc.filterRoutableHarnesses(installed, {
    claude: { status: "signed_out" },
    antigravity: { status: "signed_out" },
    codex: { status: "signed_out" },
  });
  assert.equal(allOut.allConfirmedSignedOut, true);

  const bypassed = disc.filterRoutableHarnesses(
    installed,
    {
      claude: { status: "signed_out" },
      antigravity: { status: "signed_out" },
      codex: { status: "signed_out" },
    },
    { authBypass: true },
  );
  assert.equal(bypassed.allConfirmedSignedOut, false);
  assert.equal(bypassed.routable.length, 3);
});

test("4 Capability Slots & Flagship Translator resolve auto tiers, live models, and day-0 custom pins", () => {
  const installed = catalog.resolveAvailableHarnesses([
    { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
    { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
  ]);

  const autoTranslator = disc.resolveTranslatorSpec({
    availableHarnesses: installed,
    authMap: { claude: { status: "ready" }, antigravity: { status: "ready" } },
    translatorEffort: "medium",
  });
  assert.equal(autoTranslator.harness, "claude");
  assert.equal(autoTranslator.model.id, "opus");
  assert.equal(autoTranslator.effort, "medium");

  // Day-0 custom model pin in zeroshot.json (not in built-in catalog!) works out of the box.
  const customTranslator = disc.resolveTranslatorSpec({
    availableHarnesses: installed,
    authMap: { claude: { status: "ready" }, antigravity: { status: "ready" } },
    slots: { translator: "claude:custom-flagship-preview" },
    translatorEffort: "high",
  });
  assert.equal(customTranslator.harness, "claude");
  assert.equal(customTranslator.model.id, "custom-flagship-preview");
  assert.equal(customTranslator.effort, "high");
  assert.equal(customTranslator.pinned, true);

  const all4 = disc.resolveAllCapabilitySlots({ availableHarnesses: installed });
  assert.deepEqual(
    all4.map((s) => s.id),
    ["translator", "deep", "balanced", "fast"],
  );
});

test("channel.js corner runner staging stores only opaque ID/timestamp (never prompts/paths) with ID-guarded clearing", () => {
  const store = new Map();
  const get = (k) => store.get(k);
  const set = (k, v) => store.set(k, v);

  const id1 = channel.stageRunnerJob(set);
  const rec1 = channel.readRunnerJob(get);
  assert.equal(rec1.id, id1);
  assert.equal(rec1.active, true);
  assert.deepEqual(Object.keys(rec1).sort(), ["active", "at", "id"]);

  const id2 = channel.stageRunnerJob(set);
  channel.clearRunnerJob(set, get, id1); // Stale ID must NOT clear newer job!
  assert.equal(channel.readRunnerJob(get).id, id2);

  channel.clearRunnerJob(set, get, id2);
  assert.equal(channel.readRunnerJob(get), null);
});

test("history-core accepts Pi provider/model IDs while rejecting filesystem paths", () => {
  const piRec = historyCore.buildHistoryRecord({
    tier: "local",
    harness: "pi",
    model: "google/gemini-2.5-pro",
    effort: "medium",
  });
  assert.equal(piRec.model, "google/gemini-2.5-pro");
  assert.doesNotThrow(() => historyCore.serializeHistoryRecord(piRec));

  const fakeUserPath = ["", "Users", "alice", "secret.txt"].join("/");
  const pathAttempt = historyCore.buildHistoryRecord({
    tier: "local",
    harness: "pi",
    model: fakeUserPath,
  });
  assert.equal(pathAttempt.model, null);

  const dotDotAttempt = historyCore.buildHistoryRecord({
    tier: "local",
    harness: "pi",
    model: "../etc/passwd",
  });
  assert.equal(dotDotAttempt.model, null);
});

test("agy and pi model parsers ignore banner lines with emails, paths, or org names", () => {
  const H = ["", "Users", "someone", ".agy", "config.json"].join("/");
  const agyOut = [
    "Fetching available models...",
    "Account:\tuser@example.com",
    `config\t${H}`,
    "Org Name\tSecret Org",
    "gemini-4-neon-high\tGemini Neon (High)",
    "gemini-4-neon-low\tGemini Neon (Low)",
    "weird-label-model\tSee user@example.com for access",
  ].join("\n");
  const agy = disc.parseAgyModelsOutput(0, agyOut, "");
  const ids = agy.models.map((m) => m.id).sort();
  assert.deepEqual(ids, ["gemini-4-neon"]);
  const blob = JSON.stringify(agy);
  assert.equal(blob.includes("example.com"), false);
  assert.equal(blob.includes(H), false);
  assert.equal(blob.includes("Secret Org"), false);
  assert.equal(disc.safeModelLabel("See user@example.com", "fallback-id"), "fallback-id");

  const piOut = [
    "provider    model                 context  max-out  thinking  images",
    "anthropic   claude-sonnet@2025-05-14  200K  64K  yes  yes",
    "google      gemini-2.5-pro        1.0M     65.5K    yes       yes",
    `warning     ${H}  could not read`,
    "account     user@example.com      -        -        -         -",
  ].join("\n");
  const pi = disc.parsePiModelsOutput(0, piOut);
  assert.deepEqual(
    pi.map((m) => m.id),
    ["anthropic/claude-sonnet@2025-05-14", "google/gemini-2.5-pro"],
  );
  assert.equal(JSON.stringify(pi).includes("example.com"), false);
  assert.equal(JSON.stringify(pi).includes(H), false);
});
