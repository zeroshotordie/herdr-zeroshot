// The review page opens with its totals in one sentence, above the table they were counted from.
// A row that is added, or moved from open to fixed, without the sentence would leave the page
// saying two things. This counts every number in the sentence from the rows.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { REPO_ROOT } from "./helpers.mjs";

const TOTALS =
  /^(\d+) findings: ([^.]+)\. (\d+) (?:are|is) fixed\. (\d+) (?:are|is) open(?:: ([^.]+))?\. (\d+) (?:are|is) kept[^:.]*(?:: ([^.]+))?\.$/m;
const ROW = /^\| RT-\d+ \|.*\| (P\d) \| (\w+)[^|]*\|$/gm;
const IN_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** "1 P0, 5 P1", "one P2 and three P3" or "a P2", as a count for each grade. */
function byGrade(words = "") {
  const counts = {};
  for (const [, amount, grade] of words.matchAll(/(\d+|[a-z]+) (P\d)/g)) {
    counts[grade] = /^\d/.test(amount) ? Number(amount) : amount === "a" ? 1 : IN_WORDS.indexOf(amount);
  }
  return counts;
}

/** What the sentence above the table says. */
function stated(page) {
  const said = TOTALS.exec(page);
  assert.ok(said, "the page has no totals line of the shape this test reads");
  const [, findings, grades, fixed, open, openGrades, kept, keptGrades] = said;
  return {
    findings: Number(findings),
    grades: byGrade(grades),
    fixed: Number(fixed),
    open: Number(open),
    openGrades: byGrade(openGrades),
    kept: Number(kept),
    keptGrades: byGrade(keptGrades),
  };
}

/** The same numbers, counted from the table's rows. */
function counted(page) {
  const rows = [...page.matchAll(ROW)].map(([, grade, now]) => ({ grade, now: now.toLowerCase() }));
  assert.equal(rows.length, page.match(/^\| RT-/gm)?.length ?? 0, "a row is not in the shape this test reads");
  const strays = rows.filter(({ now }) => !["fixed", "open", "kept"].includes(now));
  assert.deepEqual(strays, [], "a row's last cell starts with something other than Fixed, Open or Kept");
  const tally = (list) => {
    const counts = {};
    for (const { grade } of list) counts[grade] = (counts[grade] ?? 0) + 1;
    return counts;
  };
  const of = (state) => rows.filter(({ now }) => now === state);
  return {
    findings: rows.length,
    grades: tally(rows),
    fixed: of("fixed").length,
    open: of("open").length,
    openGrades: tally(of("open")),
    kept: of("kept").length,
    keptGrades: tally(of("kept")),
  };
}

test("the review page's totals are the ones its table adds up to", () => {
  const page = fs.readFileSync(path.join(REPO_ROOT, "docs", "security-review.md"), "utf8");

  assert.equal(counted(page).findings > 0, true);
  assert.deepEqual(stated(page), counted(page));
});

test("totals that have drifted from the table are noticed", () => {
  const totals = "5 findings: 1 P1, 2 P2, 2 P3. 3 are fixed. 1 is open: one P3. 1 is kept as it was: a P2.";
  const rows = [
    "| RT-01 | A made-up fault. | P1 | Fixed in 2.3.0 |",
    "| RT-02 | Another one. | P2 | Fixed: switched on. |",
    "| RT-03 | A third. | P2 | Kept. A link says why. |",
    "| RT-04 | A fourth. | P3 | Open, narrower since 2.3.0. |",
    "| RT-05 | A fifth. | P3 | Fixed in 2.3.0, before release. |",
  ];
  const page = (line, table) =>
    ["# Made-up review", "", line, "", "| No. | What | How bad | Now |", "|---|---|---|---|", ...table, ""].join("\n");
  const drifted = (line, table) => {
    const text = page(line, table);
    assert.notDeepEqual(stated(text), counted(text), line);
  };

  assert.deepEqual(stated(page(totals, rows)), counted(page(totals, rows)));

  drifted(totals.replace("5 findings", "6 findings"), rows);
  drifted(totals.replace("2 P2", "3 P2"), rows);
  drifted(totals.replace("3 are fixed", "4 are fixed"), rows);
  drifted(totals.replace("one P3", "one P2"), rows);
  drifted(totals.replace("a P2", "a P3"), rows);
  // A finding is fixed and the sentence still calls it open.
  drifted(totals, [...rows.slice(0, 3), rows[3].replace("Open, narrower", "Fixed"), rows[4]]);
  // A row is added and the sentence is not.
  drifted(totals, [...rows, "| RT-06 | A sixth. | P3 | Fixed in 2.3.0 |"]);
  // A row whose last cell says neither fixed, open nor kept is refused outright.
  assert.throws(() => counted(page(totals, [...rows, "| RT-06 | A sixth. | P3 | Later |"])), /Fixed, Open or Kept/);
});
