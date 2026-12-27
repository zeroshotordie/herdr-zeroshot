// A text longer than the scrubber reads is cut, and the cut must never be what lets a secret out
// (round 4: a private key written on one line, lying across the cut, went out with most of its
// key lines). Every secret in the fixture is slid across the cut, in text with and without line
// breaks and white space, and no 12 characters of it may be in what is sent.
import assert from "node:assert/strict";
import test from "node:test";
import { LONG_PASTED_SECRETS, PASTED_SECRETS } from "./fixtures/pasted-secrets.mjs";
import { importMod } from "./helpers.mjs";

const core = await importMod("rewrite-core.js");
const CAP = core.SCRUB_MAX_CHARS;
const RUN = 12;
// The second place a cut is made: where no line break is near, what was scrubbed loses this much.
const MARGIN = 512;
const KEY_MARK = "[REDACTED_PRIVATE_KEY]";

const words = (length) => "word ".repeat(Math.ceil(length / 5)).slice(0, length);
const lines = (length) => "an ordinary line of text\n".repeat(Math.ceil(length / 25)).slice(0, length);
const unbroken = (length) => "x".repeat(length);
/** Lines up to 5,000 characters before the cap, beyond the reach of the line-break cut. */
const farLineBreak = (rest) => (length) => {
  const breakAt = CAP - 5000;
  return length <= breakAt ? lines(length) : `${lines(breakAt - 1)}\n${rest(length - breakAt)}`;
};

// name -> [what stands before the secret (exactly `length` characters), what joins it on, what follows]
const LAYOUTS = {
  "among short lines": [lines, "\n", lines(CAP)],
  "in one long line of words": [words, " ", words(CAP)],
  "in one unbroken run": [unbroken, "=", unbroken(CAP)],
  "in an unbroken run, the last line break 5,000 characters back": [farLineBreak(unbroken), "=", unbroken(CAP)],
};

function runsOf(secret) {
  const runs = new Set();
  for (let i = 0; i + RUN <= secret.length; i++) runs.add(secret.slice(i, i + RUN));
  return runs;
}

/** The first 12 characters of a secret found in `sent` at or after `from`, or null. */
function runSent(sent, runs, from) {
  for (let i = Math.max(0, from); i + RUN <= sent.length; i++) {
    if (runs.has(sent.slice(i, i + RUN))) return sent.slice(i, i + RUN);
  }
  return null;
}

test("the long secrets are caught in a short text, before any cut comes into it", () => {
  assert.equal(LONG_PASTED_SECRETS.length, 8);
  for (const { id, text, secrets } of LONG_PASTED_SECRETS) {
    assert.ok(text.length > MARGIN && text.length < CAP && secrets.every((secret) => text.includes(secret)), id);
    const sent = core.sanitizeForNetwork(`please look at this\n${text}\nthanks`);
    for (const secret of secrets) assert.equal(runSent(sent, runsOf(secret), 0), null, `${id}: part of it was sent`);
  }
});

/**
 * Where the secret's text may start. The cap falls at every place in it; in the long ones, at
 * every place in the first and last 100 characters and every 17th between (a key line with its
 * line break is 65 or 66 characters, so each place in a line still comes up). Then every 8th
 * start further back, until the second cut, 512 characters before the cap, has passed over it.
 */
function startsAcrossTheCuts(length) {
  const starts = [];
  for (let start = CAP + 2; start >= CAP - length - 2; ) {
    starts.push(start);
    const into = CAP - start;
    start -= length <= 400 || into < 100 || into > length - 100 ? 1 : 17;
  }
  for (let start = CAP - length - 10; start >= CAP - MARGIN - length - 8; start -= 8) starts.push(start);
  return starts;
}

for (const [where, [before, join, after]] of Object.entries(LAYOUTS)) {
  test(`no 12 characters of a secret are sent, wherever the cut falls in it: ${where}`, () => {
    let tried = 0;
    for (const { id, text, secrets } of [...PASTED_SECRETS, ...LONG_PASTED_SECRETS]) {
      const placed = join + text + join;
      const runs = secrets.map(runsOf);
      for (const start of startsAcrossTheCuts(placed.length)) {
        const sent = core.sanitizeForNetwork(before(start) + placed + after);
        tried += 1;
        assert.ok(sent.length <= CAP, `${id}: ${sent.length} characters sent`);
        for (const secretRuns of runs) {
          // What stands before the secret holds none of it, so only what follows is read.
          const found = runSent(sent, secretRuns, start - RUN);
          if (found)
            assert.fail(
              `${id} ${where}: "${found}" was sent (the secret's text began at ${start}, ${sent.length} characters sent)`,
            );
        }
      }
    }
    assert.ok(tried > 7000, `${tried} placings tried`);
  });
}

test("a run with no white space in it that the cut falls in is not sent, however long it is", () => {
  const request = "why is the import slow? here is the whole file as the tool wrote it:";
  // [how long the run is, how far into it the cap falls]: past the 512 characters that go anyway,
  // and in the longer ones past the reach of the line-break cut.
  for (const [runLength, into] of [
    [600, 550],
    [5000, 4500],
    [2 * CAP, 6000],
  ]) {
    for (const [name, whiteSpace] of Object.entries({ blank: " ", tab: "\t", "line break": "\n" })) {
      const typedFirst = `${request} ${unbroken(CAP - into - request.length - 2)}`;
      const sent = core.sanitizeForNetwork(`${typedFirst}${whiteSpace}${unbroken(runLength)} and more words`);
      assert.equal(sent, typedFirst, `a run of ${runLength} after a ${name}`);
    }
  }
});

test("a text over the cap with no blank and no line break in what is read sends nothing", () => {
  for (const fn of ["scrubString", "sanitizeForNetwork"]) {
    assert.equal(core[fn](unbroken(3 * CAP)), "");
    assert.equal(core[fn](`${unbroken(CAP + 1)} then words`), "");
    assert.equal(core[fn](unbroken(CAP)), unbroken(CAP), "text of exactly the cap is not cut");
    const sent = core[fn](`${unbroken(CAP - 600)} ${words(2 * CAP)}`);
    assert.ok(
      sent.startsWith(`${unbroken(CAP - 600)} word`) && sent.endsWith(" word"),
      "a run that ends well before the cut is whole",
    );
  }
});

test("a key block whose END line is not in what is read goes from its BEGIN line on", () => {
  const [, , plain, , encrypted, pgp] = LONG_PASTED_SECRETS;
  for (const { id, text } of [plain, encrypted, pgp]) {
    const begin = text.indexOf("-----BEGIN ");
    const typedFirst = `${lines(CAP - 900)}${text.slice(0, begin)}`;
    const sent = core.sanitizeForNetwork(typedFirst + text.slice(begin) + lines(CAP));
    assert.equal(sent, typedFirst + KEY_MARK, `${id}: header lines, key lines and all`);
    assert.equal(core.sanitizeForNetwork(sent), sent, "a second scrub changes nothing");
  }
});

test("key blocks that end before the cut are blanked alone, and what follows them still goes", () => {
  const [, , { text }] = LONG_PASTED_SECRETS;
  const begin = text.indexOf("-----BEGIN ");
  const end = text.indexOf("\n", text.indexOf("-----END "));
  const block = text.slice(begin, end);
  for (const [name, filler] of Object.entries({ "short lines": lines, "one long line of words": words })) {
    const sent = core.sanitizeForNetwork(`${filler(3000)}\n${block}\nand the second one\n${block}\n${filler(2 * CAP)}`);
    const expected = `${filler(3000)}\n${KEY_MARK}\nand the second one\n${KEY_MARK}\n${filler(9000)}`;
    assert.ok(sent.startsWith(expected), `${name}: the text after both blocks is kept`);
    assert.ok(sent.length > CAP - 2 * block.length - 1200, `${name}: ${sent.length} characters sent`);
  }
});

test("a key block on one line with no END line at all still loses its key lines", () => {
  const [, { text, secrets }] = LONG_PASTED_SECRETS;
  const keyLines = secrets[0].split("\\n").map(runsOf);
  // The line breaks as a file made on Windows writes them out, too.
  for (const lineBreak of ["\\n", "\\r\\n"]) {
    const cutShort = text.slice(0, text.indexOf("-----END ")).replaceAll("\\n", lineBreak);
    const sent = core.sanitizeForNetwork(`this is all I have of the file: ${cutShort}`);
    for (const runs of keyLines) assert.equal(runSent(sent, runs, 0), null, `with ${lineBreak} between the lines`);
    assert.ok(sent.startsWith("this is all I have of the file: "));
  }
});

test("a line break is where the text is cut only when it is near the cut: one far back does not cost the rest", () => {
  const REACH = 4096;
  const oneLineBreakAt = (at) => `${words(at)}\n${words(CAP + 4000 - at - 1)}`;
  for (const fn of ["sanitizeForNetwork", "scrubString"]) {
    const near = oneLineBreakAt(CAP - REACH);
    assert.equal(core[fn](near), core[fn](near.slice(0, CAP - REACH)), `${fn}: the last line break in reach`);
    for (const at of [100, CAP - REACH - 1]) {
      const sent = core[fn](oneLineBreakAt(at));
      assert.ok(sent.includes("\n"), `${fn}: the text goes on past the line break at ${at}`);
      assert.ok(sent.length > CAP - MARGIN - 8 && sent.length <= CAP - MARGIN, `${fn}: ${sent.length} characters`);
    }
  }
});
