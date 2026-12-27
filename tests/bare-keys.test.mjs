// Every kind of key the scrubber knows by its prefix is blanked on the strength of that prefix
// alone (round 4 of the red team: the rows for Stripe, npm and Hugging Face keys could be deleted
// with every test green). One key to a text, so no other key of the same maker is there to switch
// its row on, and nothing before it that another rule knows a secret by.
import assert from "node:assert/strict";
import test from "node:test";
import { BARE_FRAMES, BARE_KEYS } from "./fixtures/bare-keys.mjs";
import { importMod } from "./helpers.mjs";

const core = await importMod("rewrite-core.js");

test("the fixture has a key for every prefix, and each is a text of its own", () => {
  assert.equal(BARE_KEYS.length, 29);
  assert.equal(new Set(BARE_KEYS.map(({ key }) => key)).size, BARE_KEYS.length);
  for (const { kind, key } of BARE_KEYS) assert.match(key, /^[A-Za-z0-9_.-]{20,}$/, kind);
});

for (const fn of ["sanitizeForNetwork", "scrubString"]) {
  for (const [how, frame] of Object.entries(BARE_FRAMES)) {
    test(`${fn}: a key standing alone ${how} is blanked whole, whoever made it`, () => {
      for (const { kind, key } of BARE_KEYS) {
        assert.equal(core[fn](frame(key)), frame("[REDACTED]"), `${kind} key`);
      }
    });
  }
}
