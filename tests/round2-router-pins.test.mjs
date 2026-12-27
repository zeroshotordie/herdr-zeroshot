// Round 2, ROUTER owner (router-local.js only): behaviour that a seeded bug slipped through.
// It passed on the code before the review's first fix. The four routing survivors that are still
// open (R01, R02, R04, R05) are the ROUTER worker's to pin: the decisions (D5, D13, D28) change the
// very lines they sit on.
// D15, D16, D21, D23, D27: no assertion in this file depends on them.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const local = await importMod("router-local.js");

test("R03: empty text is never sent for translation", () => {
  for (const empty of ["", "   ", "\n\t"]) {
    const verdict = local.detectNeedsTranslationLocally(empty, {});
    assert.equal(verdict.needsTranslation, false);
    assert.equal(verdict.reason, "empty");
  }
});
