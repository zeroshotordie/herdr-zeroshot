// Two tabs with one name in one space cannot be told apart. When a launch's title equals, ignoring
// case, a tab already open where it will open, " (2)" is added, then " (3)" and so on, and the
// title is shortened first so that title and number stay inside the title's 48 characters.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod, readBrand } from "./helpers.mjs";
import { forAll, hostileText } from "./property.mjs";

const core = await importMod("rewrite-core.js");
const catalog = await importMod("catalog.js");
const displayName = readBrand().name;

const MODES = ["single", "orchestrator", "team_lead"];
const LONG = "Move the harbor ledger import to the new queue and keep the old one";

test("with no open tab of that name the title is the one there always was", () => {
  const titles = ["Tidy the importer", LONG, "", null, undefined, "  two\nlines  ", "Tidy (2)"];
  const lists = [
    undefined,
    null,
    [],
    "Tidy the importer",
    { 0: "Tidy the importer", length: 1 },
    ["Harbor notes"],
    [7, null, {}],
  ];
  for (const title of titles) {
    for (const mode of [...MODES, undefined]) {
      for (const open of lists) {
        assert.equal(core.uniqueTabTitle(title, mode, open), core.formatTabTitle(title, mode));
      }
    }
  }
});

test("a title that is already open gets (2), then (3), and the first number that is free", () => {
  assert.equal(core.uniqueTabTitle("Tidy the importer", "single", ["Tidy the importer"]), "Tidy the importer (2)");
  assert.equal(
    core.uniqueTabTitle("Tidy the importer", "single", ["Tidy the importer", "Tidy the importer (2)"]),
    "Tidy the importer (3)",
  );
  // A number someone closed is used again; a number alone does not count as the title.
  assert.equal(
    core.uniqueTabTitle("Tidy the importer", "single", ["Tidy the importer", "Tidy the importer (3)"]),
    "Tidy the importer (2)",
  );
  assert.equal(core.uniqueTabTitle("Tidy the importer", "single", ["Tidy the importer (2)"]), "Tidy the importer");
  // Many open: the count goes on past nine.
  const open = ["Notes", ...Array.from({ length: 11 }, (_, i) => `Notes (${i + 2})`)];
  assert.equal(core.uniqueTabTitle("Notes", "single", open), "Notes (13)");
});

test("names are compared ignoring case, and as the launch step shows them", () => {
  for (const open of [
    "tidy the importer",
    "TIDY THE IMPORTER",
    "  Tidy   the importer ",
    "Tidy the\timporter",
    "--Tidy the importer",
  ]) {
    assert.equal(
      core.uniqueTabTitle("Tidy the importer", "single", [open]),
      "Tidy the importer (2)",
      JSON.stringify(open),
    );
  }
  assert.equal(core.uniqueTabTitle("Tidy the importer", "single", ["Tidy the importers"]), "Tidy the importer");
});

test("the mode's prefix is part of the name: a lead's tab and a plain tab of one title are two names", () => {
  assert.equal(core.uniqueTabTitle("Billing", "team_lead", ["Billing"]), "Lead: Billing");
  assert.equal(core.uniqueTabTitle("Billing", "team_lead", ["lead: billing"]), "Lead: Billing (2)");
  assert.equal(
    core.uniqueTabTitle("Billing", "orchestrator", ["Orch: Billing", "Orch: Billing (2)"]),
    "Orch: Billing (3)",
  );
  assert.equal(core.uniqueTabTitle("Billing", "single", ["Lead: Billing"]), "Billing");
});

test("the title is shortened first, so title and number together stay inside 48 characters", () => {
  const full = core.formatTabTitle(LONG, "single");
  assert.equal(full.length, 48);
  const second = core.uniqueTabTitle(LONG, "single", [full]);
  assert.equal(second, `${LONG.slice(0, 44)} (2)`);
  assert.equal(second.length, 48);

  // Two digits take one more character from the title.
  const open = [full, ...Array.from({ length: 8 }, (_, i) => `${LONG.slice(0, 44)} (${i + 2})`)];
  const tenth = core.uniqueTabTitle(LONG, "single", open);
  assert.equal(tenth, `${LONG.slice(0, 43)} (10)`);
  assert.equal(tenth.length, 48);

  // With a prefix the numbered title is no longer than the plain one.
  const lead = core.formatTabTitle(LONG, "team_lead");
  const leadSecond = core.uniqueTabTitle(LONG, "team_lead", [lead]);
  assert.equal(leadSecond, `Lead: ${LONG.slice(0, 44)} (2)`);
  assert.equal(leadSecond.length, lead.length);
});

test("a launch with no title of its own is numbered under the mod's name", () => {
  assert.equal(core.uniqueTabTitle("", "single", [displayName]), `${displayName} (2)`);
  assert.equal(core.uniqueTabTitle(null, "team_lead", [`Lead: ${displayName}`]), `Lead: ${displayName} (2)`);
});

test("only the first 200 open tabs are compared, however many there are", () => {
  const filler = Array.from({ length: 200 }, (_, i) => `Harbor ${i}`);
  assert.equal(core.uniqueTabTitle("Notes", "single", [...filler, "Notes"]), "Notes");
  assert.equal(core.uniqueTabTitle("Notes", "single", [...filler.slice(1), "Notes"]), "Notes (2)");
  const started = Date.now();
  core.uniqueTabTitle(
    "Notes",
    "single",
    Array.from({ length: 200000 }, (_, i) => `Notes (${i})`),
  );
  assert.ok(Date.now() - started < 1000);
});

test("for any title and any open tabs: the result is not open, and is the plain title when that is free", () => {
  const text = hostileText([LONG, "Notes"]);
  const among = (random, list) => list[Math.floor(random() * list.length)];
  forAll(
    (random) => {
      const title = among(random, ["Notes", LONG, text(random), text(random).slice(0, 60), ""]);
      const mode = among(random, MODES);
      const plain = core.formatTabTitle(title, mode);
      const open = [];
      for (let i = Math.floor(random() * 7); i > 0; i -= 1) {
        // Mostly the names this very title would be given, so that the numbers do run on.
        const next = core.uniqueTabTitle(title, mode, [plain, ...open]);
        open.push(among(random, [plain, next, next, next.toUpperCase(), text(random).slice(0, 30), "Harbor notes"]));
      }
      return { title, mode, open };
    },
    ({ title, mode, open }) => {
      const result = core.uniqueTabTitle(title, mode, open);
      const shown = (name) => catalog.cleanLabel(name).toLowerCase();
      const taken = new Set(open.map(shown));
      const plain = core.formatTabTitle(title, mode);
      if (!taken.has(shown(plain))) {
        assert.equal(result, plain);
        return;
      }
      assert.equal(taken.has(shown(result)), false, `${JSON.stringify(result)} is already open`);
      assert.match(result, / \(\d+\)$/);
      assert.ok(result.length <= 48 + (mode === "single" ? 0 : 6), `${result.length} characters`);
      // The same call gives the same name.
      assert.equal(core.uniqueTabTitle(title, mode, open), result);
    },
  );
});
