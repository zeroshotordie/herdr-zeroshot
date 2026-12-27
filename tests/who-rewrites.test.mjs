import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { importMod, modDir, REPO_ROOT } from "./helpers.mjs";

// RT-04. The rewrite step sends the typed text to a company's model, so which company is the
// person's call: the agent they picked, or the CLI they named in Settings. Nothing else stands in.

const catalog = await importMod("catalog.js");
const disc = await importMod("discovery-core.js");
const settings = await importMod("settings-core.js");

const KNOWN = [
  { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
  { key: "antigravity", name: "Antigravity", run: ["agy"], installed: true },
  { key: "codex", name: "Codex", run: ["codex"], installed: true },
  { key: "pi", name: "Pi", run: ["pi"], installed: true },
  { key: "opencode", name: "OpenCode", run: ["opencode"], installed: true },
  { key: "houseagent", name: "House Agent", run: ["houseagent"], installed: true },
];
const installedOnly = (...ids) => catalog.resolveAvailableHarnesses(KNOWN.filter((k) => ids.includes(k.key)));
const EVERYTHING = installedOnly(...KNOWN.map((k) => k.key));
const signedIn = (...ids) =>
  Object.fromEntries(KNOWN.map((k) => [k.key, { status: ids.includes(k.key) ? "ready" : "signed_out" }]));
const EVERYONE = signedIn(...KNOWN.map((k) => k.key));
const labelOf = (id) => (id === "auto" ? "Auto" : EVERYTHING.find((h) => h.id === id).label);

const resolve = (opts = {}) =>
  disc.resolveTranslatorSpec({ availableHarnesses: EVERYTHING, authMap: EVERYONE, ...opts });

const CANNOT_REWRITE = ["antigravity", "codex", "opencode", "houseagent"];
const CHOOSE = "in Settings, choose Claude Code or Pi for the rewrite";

test("the sentence that names who can rewrite is built from the one list", () => {
  assert.deepEqual(catalog.REWRITE_AGENT_IDS, ["claude", "pi"]);
  assert.equal(catalog.REWRITE_AGENT_LABELS, "Claude Code or Pi");
});

// D36. One company per rewrite: on Auto the first listed CLI that is signed in does it, and no
// other is named, so none can be handed the same text when the first one fails.
const PICK_PI = 'To use Pi instead, choose it under "Who does the rewrite" in Settings';

test("agent on Auto, nothing chosen in Settings: the first listed CLI alone, and where to pick the other", () => {
  const spec = resolve();

  assert.deepEqual(spec.candidates, ["claude"]);
  assert.equal(spec.harness, "claude");
  assert.equal(spec.model.harness, "claude");
  assert.equal(spec.pinned, false);
  assert.equal(spec.reason, undefined);
  assert.equal(spec.ifItFails, PICK_PI);
  assert.equal(
    spec.ifItFails.includes(`"${settings.REWRITE_CHOICE_LABEL}"`),
    true,
    "the row is named as Settings shows it",
  );
});

test("agent on Auto with only Pi signed in: Pi, and no other to point to", () => {
  const spec = resolve({ authMap: signedIn("pi", "antigravity", "codex") });

  assert.deepEqual(spec.candidates, ["pi"]);
  assert.equal(spec.harness, "pi");
  assert.equal(spec.model.harness, "pi");
  assert.equal(spec.ifItFails, undefined);
});

test("agent on Auto with only Claude Code installed: no other to point to", () => {
  assert.equal(resolve({ availableHarnesses: installedOnly("claude", "codex") }).ifItFails, undefined);
});

test("a picked agent or a Settings choice has no other to point to: the person named this one", () => {
  assert.equal(resolve({ pickedHarness: "claude" }).ifItFails, undefined);
  assert.equal(resolve({ slots: { translator: "claude:opus" } }).ifItFails, undefined);
});

for (const pickedHarness of [undefined, "auto", "", null]) {
  test(`a picked agent of ${JSON.stringify(pickedHarness)} counts as Auto`, () => {
    assert.deepEqual(resolve({ pickedHarness }).candidates, ["claude"]);
  });
}

for (const [picked, other] of [
  ["claude", "pi"],
  ["pi", "claude"],
]) {
  test(`picked agent ${labelOf(picked)}: its own CLI does the rewrite and ${labelOf(other)} never stands in`, () => {
    const spec = resolve({ pickedHarness: picked });

    assert.deepEqual(spec.candidates, [picked]);
    assert.equal(spec.harness, picked);
    assert.equal(spec.model.harness, picked);
    assert.equal(spec.pinned, false);
  });

  test(`picked agent ${labelOf(picked)}, signed out: no rewrite, though ${labelOf(other)} is signed in`, () => {
    const spec = resolve({ pickedHarness: picked, authMap: signedIn(other) });

    assert.deepEqual(spec.candidates, []);
    assert.equal(spec.reason, `${labelOf(picked)} is not signed in: sign in to it to get a rewrite`);
  });

  test(`picked agent ${labelOf(picked)}, not installed: no rewrite, and the reason says install`, () => {
    const spec = resolve({ pickedHarness: picked, availableHarnesses: installedOnly(other, "opencode") });

    assert.deepEqual(spec.candidates, []);
    assert.equal(spec.reason, `${labelOf(picked)} is not installed: install it to get a rewrite`);
  });
}

for (const picked of CANNOT_REWRITE) {
  test(`picked agent ${labelOf(picked)}, nothing chosen in Settings: no rewrite and no other company's model`, () => {
    const spec = resolve({ pickedHarness: picked });

    assert.deepEqual(spec.candidates, []);
    assert.equal(spec.harness, picked);
    assert.equal(spec.reason, `${labelOf(picked)} cannot do the rewrite: ${CHOOSE}`);
  });

  for (const [chosen, slot] of [
    ["claude", "claude:opus"],
    ["pi", "pi:pi-default"],
  ]) {
    test(`picked agent ${labelOf(picked)}, ${labelOf(chosen)} chosen in Settings: ${labelOf(chosen)} does the rewrite`, () => {
      const spec = resolve({ pickedHarness: picked, slots: { translator: slot } });

      assert.deepEqual(spec.candidates, [chosen]);
      assert.equal(spec.harness, chosen);
      assert.equal(spec.model.harness, chosen);
      assert.equal(spec.pinned, true);
      assert.equal(spec.reason, undefined);
    });
  }
}

for (const picked of ["auto", "claude", "pi"]) {
  test(`Pi chosen in Settings, picked agent ${labelOf(picked)}: Pi alone does the rewrite`, () => {
    const spec = resolve({ pickedHarness: picked, slots: { translator: "pi:pi-default" } });

    assert.deepEqual(spec.candidates, ["pi"]);
    assert.equal(spec.pinned, true);
  });
}

test("the CLI chosen in Settings is signed out: no rewrite, and no other CLI stands in", () => {
  const spec = resolve({ slots: { translator: "pi:pi-default" }, authMap: signedIn("claude") });

  assert.deepEqual(spec.candidates, []);
  assert.equal(
    spec.reason,
    "Pi is chosen for the rewrite but is not signed in: sign in to it, or choose another in Settings",
  );
});

test("the CLI chosen in Settings is not installed: no rewrite, and the reason says install", () => {
  const spec = resolve({
    slots: { translator: "pi:pi-default" },
    availableHarnesses: installedOnly("claude", "codex"),
  });

  assert.deepEqual(spec.candidates, []);
  assert.equal(
    spec.reason,
    "Pi is chosen for the rewrite but is not installed: install it, or choose another in Settings",
  );
});

for (const [slot, id] of [
  ["antigravity:gemini-4-neon", "antigravity"],
  ["codex:gpt-5.4", "codex"],
  ["opencode:opencode-default", "opencode"],
]) {
  for (const picked of ["auto", "claude", id]) {
    test(`a saved Settings choice of ${labelOf(id)} with picked agent ${labelOf(picked)}: no rewrite`, () => {
      const spec = resolve({ pickedHarness: picked, slots: { translator: slot } });

      assert.deepEqual(spec.candidates, []);
      assert.equal(spec.pinned, true);
      assert.equal(spec.reason, `${labelOf(id)} is not used for the rewrite step: ${CHOOSE}`);
    });
  }
}

test("nothing installed may rewrite: no rewrite, and the reason names what is needed", () => {
  const spec = resolve({ availableHarnesses: installedOnly("antigravity", "codex", "opencode", "houseagent") });

  assert.deepEqual(spec.candidates, []);
  assert.equal(spec.harness, null);
  assert.equal(spec.reason, "The rewrite needs Claude Code or Pi, signed in");
});

test("nothing is installed at all: no rewrite", () => {
  const spec = resolve({ availableHarnesses: [] });

  assert.deepEqual(spec.candidates, []);
  assert.equal(spec.reason, "The rewrite needs Claude Code or Pi, signed in");
});

test("every installed agent is signed out: no CLI is named, though the router still has agents to launch", () => {
  const authMap = signedIn();
  assert.equal(disc.filterRoutableHarnesses(EVERYTHING, authMap).routable.length, EVERYTHING.length);

  const spec = resolve({ authMap });

  assert.deepEqual(spec.candidates, []);
  assert.equal(spec.reason, "The rewrite needs Claude Code or Pi, signed in");
});

test("with the sign-in check switched off, a CLI reported as signed out may still rewrite", () => {
  assert.deepEqual(resolve({ authMap: signedIn(), authBypass: true }).candidates, ["claude"]);
});

test("a CLI whose sign-in state is not known yet may rewrite", () => {
  assert.deepEqual(resolve({ authMap: {} }).candidates, ["claude"]);
});

for (const [alias, id] of [
  ["claude-code", "claude"],
  ["gemini", "antigravity"],
  ["agy", "antigravity"],
  ["openai-codex", "codex"],
]) {
  test(`the picked agent may be written as ${alias}`, () => {
    const spec = resolve({ pickedHarness: alias });

    assert.equal(spec.harness, id);
    assert.equal(spec.candidates.length, catalog.REWRITE_AGENT_IDS.includes(id) ? 1 : 0);
  });
}

test("a request that marks every agent as able to rewrite changes nothing", () => {
  const marked = EVERYTHING.map((h) => ({ ...h, supportsPrintRewrite: true }));

  assert.deepEqual(resolve({ availableHarnesses: marked }).candidates, ["claude"]);
  for (const picked of CANNOT_REWRITE) {
    assert.deepEqual(resolve({ availableHarnesses: marked, pickedHarness: picked }).candidates, []);
  }
});

test("whatever is asked, only listed CLIs are named, an answer always comes back, and no rewrite always has a reason", () => {
  const picks = ["auto", ...KNOWN.map((k) => k.key), "unheard-of"];
  const slotValues = [
    undefined,
    "auto",
    "claude:opus",
    "pi:pi-default",
    "codex:gpt-5.4",
    "antigravity:gemini-4-neon",
    "no-such-model",
  ];
  const installs = [EVERYTHING, installedOnly("antigravity"), installedOnly("pi", "houseagent"), [], null];
  const signIns = [EVERYONE, signedIn(), signedIn("pi"), {}];

  for (const pickedHarness of picks) {
    for (const translator of slotValues) {
      for (const availableHarnesses of installs) {
        for (const authMap of signIns) {
          const spec = disc.resolveTranslatorSpec({
            availableHarnesses,
            authMap,
            pickedHarness,
            slots: { translator },
          });
          const asked = JSON.stringify({ pickedHarness, translator });

          assert.equal(Array.isArray(spec.candidates), true, asked);
          assert.equal(spec.candidates.length <= 1, true, `one company per rewrite: ${asked}`);
          for (const id of spec.candidates) assert.equal(catalog.REWRITE_AGENT_IDS.includes(id), true, asked);
          if (spec.candidates.length === 0) {
            assert.equal(typeof spec.reason === "string" && spec.reason.length > 20, true, asked);
            assert.equal(spec.reason.length <= 200, true, "the toast cuts a reason at 200 characters");
          } else {
            assert.equal(spec.reason, undefined, asked);
            assert.equal(spec.candidates[0], spec.harness, asked);
          }
          if (pickedHarness !== "auto" && spec.candidates.length > 0 && !spec.pinned) {
            assert.deepEqual(spec.candidates, [pickedHarness], asked);
          }
        }
      }
    }
  }
});

// D33. "Tool-restricted", "read-only" and "ephemeral" are claims about a CLI. The code and the
// pages may make one only for a CLI a write test proved it for, never for the rewrite programs as
// a group. The last two are also the values of Codex's own flags: the one place they may stand.
test("no page or source line calls the rewrite programs tool-restricted, read-only or ephemeral as a group", () => {
  const inFolder = (dir, ending) =>
    fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(ending))
      .map((name) => path.join(dir, name));
  const files = [
    ...inFolder(modDir(), ".js"),
    ...inFolder(REPO_ROOT, ".md"),
    ...inFolder(path.join(REPO_ROOT, "docs"), ".md"),
  ];
  const found = [];
  for (const file of files) {
    fs.readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        const namesCodexFlags = /--sandbox|--ephemeral/.test(line);
        if (/tool-restricted/i.test(line) || (/read-only|ephemeral/i.test(line) && !namesCodexFlags)) {
          found.push(`${path.relative(REPO_ROOT, file)}:${index + 1}`);
        }
      });
  }
  assert.deepEqual(found, []);
});
