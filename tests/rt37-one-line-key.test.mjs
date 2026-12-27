// RT-37, the red team's ready-made failing test (round 4). Made-up key material only.
// A private key written on ONE line with literal "\n" marks (the form inside a service-account JSON
// file) that straddles the 16,384-character cut must not leave long runs of key text in what is sent.
// Taken as written, but for three things this repo's own checks ask for: the module is loaded the
// way every test here loads it, the BEGIN and END lines are put together from pieces, and the
// made-up address ends in example.com (the clean-room scan reads test files too).
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const core = await importMod("rewrite-core.js");
const edge = (word) => ["-----", word, " PRIVATE", " KEY-----"].join("");

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function madeUpKeyBody(lines) {
  let seed = 7;
  const out = [];
  for (let l = 0; l < lines; l += 1) {
    let line = "";
    for (let i = 0; i < 64; i += 1) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      line += B64[seed % 64];
    }
    out.push(line);
  }
  return out;
}
const body = madeUpKeyBody(26);
const oneLineKey = `${edge("BEGIN")}\\n${body.join("\\n")}\\n${edge("END")}\\n`;
const field = `{"type":"service_account","project_id":"made-up-project","private_key":"${oneLineKey}","client_email":"robot@example.com"}`;

for (const keyStartsBeforeCut of [1700, 1200, 700, 300]) {
  test(`one-line key that starts ${keyStartsBeforeCut} characters before the cut`, () => {
    // One long line (a minified log or JSON dump): no line break near the cut.
    const filler = `{"event":"request","ok":true,"ms":12} `.repeat(600);
    const before = filler.slice(0, 16384 - keyStartsBeforeCut - field.indexOf("-----BEGIN"));
    const text = `${before}${field} ${filler}`;
    const sent = core.sanitizeForNetwork(text);
    const leaked = body.filter((line) => sent.includes(line));
    assert.equal(
      leaked.length,
      0,
      `${leaked.length} of ${body.length} lines of the key were sent (${leaked.length * 64} characters)`,
    );
  });
}

test("control: the same key well inside the cut is blanked", () => {
  const sent = core.sanitizeForNetwork(`please look at this config ${field} thanks`);
  assert.equal(body.filter((line) => sent.includes(line)).length, 0);
});
