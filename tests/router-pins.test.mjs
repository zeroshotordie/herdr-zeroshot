// Pins for the routing behaviour that the red team's seeded bugs R01, R02, R04 and R05 slipped
// through (R03 is pinned in round2-router-pins.test.mjs). Each test names the bug it catches.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const catalog = await importMod("catalog.js");
const local = await importMod("router-local.js");

const FULL_HARNESSES = catalog.resolveAvailableHarnesses([
  { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
  { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
  { key: "codex", name: "Codex", run: ["codex"], installed: true },
  { key: "pi", name: "Pi", run: ["pi"], installed: true },
]);

const gate = (text) => local.detectNeedsTranslationLocally(text, local.extractLocalSignals(text));

const STACK_TRACE =
  "TypeError: Cannot read properties of undefined (reading 'map')\n" +
  "    at render (src/App.jsx:42:17)\n" +
  "    at processChild (node_modules/react-dom/index.js:1:1)";

test("R01: a long ramble is rewritten even when it mentions a quick word", () => {
  const ramble =
    "so I was looking at the settings page earlier and I think there might be a typo somewhere in the " +
    "long paragraph near the bottom but honestly I cannot remember which word it was can you look";
  const verdict = gate(ramble);
  assert.equal(verdict.needsTranslation, true);
  assert.equal(verdict.reason, "unstructured_brain_dump");
});

test("the same words typed on several lines are a request in parts, not one unbroken dump", () => {
  const lines = [
    "the page loads slowly and the list jumps when new rows come",
    "the filter at the top forgets what was picked after a reload",
    "the export button gives a file with the wrong column order",
    "and the footer covers the last row on a small phone screen",
  ];
  assert.equal(gate(lines.join("\n")).reason, "ambiguous_or_multi_part");
  assert.equal(gate(lines.join(" ")).reason, "unstructured_brain_dump");
});

test("R01: the crisp-and-short bypass ends at 28 words", () => {
  const words = (n) => ["rename", ...Array.from({ length: n - 1 }, () => "alpha")].join(" ");
  assert.deepEqual(
    { needsTranslation: gate(words(28)).needsTranslation, reason: gate(words(28)).reason },
    { needsTranslation: false, reason: "crisp_short" },
  );
  assert.equal(gate(words(29)).needsTranslation, true);
});

test("R02: only a pasted error dump skips the rewrite as a stack trace", () => {
  const dump = gate(STACK_TRACE);
  assert.equal(dump.needsTranslation, false);
  assert.equal(dump.reason, "stack_trace");

  const plainRequest =
    "please go through the invoices screen and tidy up the wording of every label so it reads the same " +
    "way as the labels on the orders screen and then show me a list of what changed";
  const plain = gate(plainRequest);
  assert.equal(plain.needsTranslation, true);
  assert.notEqual(plain.reason, "stack_trace");
});

test("R02: an error dump buried in a vague ask is still rewritten", () => {
  const buried = `not sure what is going on here, maybe we need to rethink how the list is loaded from scratch\n${STACK_TRACE}`;
  const verdict = gate(buried);
  assert.equal(verdict.needsTranslation, true);
  assert.notEqual(verdict.reason, "stack_trace");
});

test("R04: a route made from a rewritten brief says so", () => {
  const raw = "tidy up the settings screen";
  const brief = "Tidy the settings screen: group related switches and align the labels.";
  const opts = { availableHarnesses: FULL_HARNESSES };

  assert.equal(local.routeLocally(raw, opts).postTranslation, false);
  assert.equal(local.routeLocally(raw, { ...opts, rewrittenBrief: brief }).postTranslation, true);
  assert.equal(local.routeLocally(raw, { ...opts, postTranslation: true }).postTranslation, true);
  assert.equal(local.routeLocally(raw, { ...opts, rewrittenBrief: "   " }).postTranslation, false);
});

test("R05: the rewritten brief tells the final route what kind of work it is", () => {
  const raw = "make the panel on the left stop jumping around when the page loads";
  const brief =
    "Stabilise the sidebar layout: reserve its width in the CSS and tune the hover state and animation on narrow screens.";
  const opts = { availableHarnesses: FULL_HARNESSES };

  const rawOnly = local.routeLocally(raw, opts);
  const withBrief = local.routeLocally(raw, { ...opts, rewrittenBrief: brief });

  assert.equal(rawOnly.signals.uiFrontend < 0.3, true);
  assert.equal(withBrief.signals.uiFrontend > 0.7, true);
  assert.equal(rawOnly.harness, "claude");
  assert.equal(withBrief.harness, "antigravity");
});

test("R05: the brief can raise the size of the job only a little above what was typed", () => {
  const raw = "make the panel on the left stop jumping around when the page loads";
  const inflated =
    "## Plan\n1. Redesign the frontend layout system\n2. Migrate the backend API and database schema\n" +
    "3. Build an end-to-end test suite across multiple services in parallel";
  const opts = { availableHarnesses: FULL_HARNESSES };

  const rawOnly = local.routeLocally(raw, opts);
  const withBrief = local.routeLocally(raw, { ...opts, rewrittenBrief: inflated });

  assert.equal(withBrief.signals.scope > rawOnly.signals.scope, true);
  assert.equal(withBrief.signals.scope <= rawOnly.signals.scope + 0.45, true);
  assert.equal(withBrief.mode, "single");
});

test("An effort the chosen model does not offer is lowered to one it does", () => {
  const only = (key, name, run) => catalog.resolveAvailableHarnesses([{ key, name, run: [run], installed: true }]);
  const asked = "say hello, max effort";
  const expected = [
    [only("claude", "Claude Code", "claude"), "claude", "max"],
    [only("antigravity", "Antigravity", "agy"), "antigravity", "xhigh"],
    [only("codex", "Codex", "codex"), "codex", "xhigh"],
    [only("pi", "Pi", "pi"), "pi", "xhigh"],
    [only("opencode", "OpenCode", "opencode"), "opencode", null],
  ];
  for (const [availableHarnesses, harness, effort] of expected) {
    const plan = local.routeLocally(asked, { availableHarnesses });
    assert.equal(plan.harness, harness);
    assert.equal(plan.effort, effort);
    assert.equal(effort === null ? plan.model.efforts.length === 0 : plan.model.efforts.includes(plan.effort), true);
  }
});
