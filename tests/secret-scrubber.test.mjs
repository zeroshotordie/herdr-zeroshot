// What leaves the machine is scrubbed first (finding RT-03). The 27 pasted secrets the red team got
// past the old scrubber are a permanent fixture, next to 40 ordinary lines that must come through
// untouched, and the two properties callers lean on: a second scrub changes nothing, and scrubbing
// never makes text longer.
import assert from "node:assert/strict";
import test from "node:test";
import { INNOCENT_LINES } from "./fixtures/innocent-lines.mjs";
import { PASTED_SECRETS } from "./fixtures/pasted-secrets.mjs";
import { scrubberStallers } from "./fixtures/scrubber-stallers.mjs";
import { importMod } from "./helpers.mjs";

const core = await importMod("rewrite-core.js");
const jevCore = await importMod("jev-core.js");

/** The text each outbound path would send for what the person typed. */
const OUTBOUND = {
  "the rewrite step": (text) => core.buildTranslatorUserPayload(text, {}),
  "the cloud router": (text) => JSON.stringify(jevCore.buildJevRequestPayload(text, {}).state),
};

test("the fixtures are the full sets: 27 pasted secrets, 40 ordinary lines", () => {
  assert.equal(PASTED_SECRETS.length, 27);
  assert.ok(
    PASTED_SECRETS.every((entry) => entry.secrets.length > 0 && entry.secrets.every((s) => entry.text.includes(s))),
  );
  assert.equal(INNOCENT_LINES.length, 40);
  assert.equal(new Set(INNOCENT_LINES).size, 40);
});

for (const [name, build] of Object.entries(OUTBOUND)) {
  test(`none of the 27 pasted secrets reaches ${name}`, () => {
    const leaked = [];
    for (const { id, text, secrets } of PASTED_SECRETS) {
      const sent = build(text);
      for (const secret of secrets) {
        // The router's text travels as JSON, where a secret with a quote or backslash is escaped.
        if (sent.includes(secret) || sent.includes(JSON.stringify(secret).slice(1, -1)))
          leaked.push(`${id}: ${secret}`);
      }
    }
    assert.deepEqual(leaked, []);
  });

  test(`the 40 ordinary lines reach ${name} unchanged`, () => {
    for (const line of INNOCENT_LINES) {
      const sent = build(line);
      assert.ok(
        sent.includes(line) || sent.includes(JSON.stringify(line).slice(1, -1)),
        `damaged: ${line}\nsent: ${sent}`,
      );
    }
  });
}

test("the 40 ordinary lines pass the scrubber unchanged", () => {
  for (const line of INNOCENT_LINES) assert.equal(core.sanitizeForNetwork(line), line);
});

test("what replaces a secret says nothing about it", () => {
  const [short, long] = ["hunter2", "hunter2-EXAMPLE-pw"];
  assert.equal(core.scrubString(`DB_PASS=${long}`), "DB_PASS=[REDACTED]");
  assert.equal(core.scrubString(`DB_PASS=${short}`), "DB_PASS=***");
  assert.equal(core.scrubString("card 4111 1111 1111 1111 exp 12/30 cvc 123"), "card [REDACTED] exp 12/30 cvc ***");
});

// Pieces that secrets, markers, paths and ordinary text are made of, glued in random order: the
// two properties must hold for any text, not only for text that looks sensible.
const glue = (...parts) => parts.join("");
const PIECES = [
  "password",
  "PASSWORD",
  "token",
  "API_KEY",
  "DB_PASS",
  "secret",
  "key",
  "apiKey",
  "pwd",
  "PWD",
  "Authorization",
  "Bearer",
  "Basic",
  "=",
  ":",
  " ",
  "  ",
  "\n",
  "\t",
  "'",
  '"',
  "`",
  ";",
  ",",
  "&",
  "@",
  "/",
  "//",
  "://",
  "https",
  "postgres",
  "-p",
  "mysql",
  "is",
  "was",
  "[REDACTED]",
  "[REDACTED",
  "REDACTED]",
  "***",
  "*",
  "[",
  "]",
  "{",
  "}",
  "<",
  ">",
  "$",
  "%",
  "-",
  "--",
  ".",
  "…",
  "your_",
  "hunter2",
  "abc123def456",
  "x",
  "1",
  "42",
  "4111 1111 1111 1111",
  "4111111111111111",
  "cvc",
  "123",
  "seed phrase",
  "legal winner thank year wave sausage worth useful legal winner thank yellow",
  glue("sk", "-abc12345678"),
  glue("ts", "_abc123456789"),
  glue("gh", "p_abcdefghijkl1234"),
  glue("AKIA", "ABCDEFGHIJKLMNOP"),
  glue("eyJ", "hbGciOiJI.eyJzdWIi.c2ln"),
  glue("-----BEGIN RSA PRIVATE", " KEY-----"),
  glue("-----END RSA PRIVATE", " KEY-----"),
  "QUJDREVGR0hJSktMTU5PUFFSU1RVVldY",
  glue("/Us", "ers/sam"),
  glue("/ho", "me/sam/x"),
  glue("C:\\Us", "ers\\sam\\x"),
  "/root",
  "user",
  "example.com",
  "a",
  "the",
  "é",
  "名前",
];

function generatedTexts(count) {
  let seed = 20261227;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  return Array.from({ length: count }, () =>
    Array.from({ length: 1 + Math.floor(next() * 9) }, () => PIECES[Math.floor(next() * PIECES.length)]).join(""),
  );
}

const PROPERTY_INPUTS = [
  ...PASTED_SECRETS.map((entry) => entry.text),
  ...INNOCENT_LINES,
  // Each of these needed a second pass before the scrubber repeated itself until stable.
  glue("the%password://example.com<4111 1111 1111 1111@\n"),
  "PWD***PASSWORD=$4111 1111 1111 1111",
  glue("AKIA", "ABCDEFGHIJKLMNOP", "C:\\Us", "ers\\sam\\x"),
  ...generatedTexts(30_000),
];

// The same texts lying across the cut of a text longer than the scrubber reads: what is kept there
// is scrubbed once, so it has to be stable as it stands.
const ACROSS_THE_CUT = PROPERTY_INPUTS.slice(0, 700).flatMap((text, i) => {
  const lead = core.SCRUB_MAX_CHARS - ((i * 37) % 700);
  return ["word ", "x"].map(
    (unit) => `${unit.repeat(Math.ceil(lead / unit.length)).slice(0, lead)} ${text} ${unit.repeat(200)}`,
  );
});
PROPERTY_INPUTS.push(...ACROSS_THE_CUT);

for (const fn of ["scrubString", "sanitizeForNetwork"]) {
  test(`${fn}: scrubbing twice equals scrubbing once`, () => {
    for (const text of PROPERTY_INPUTS) {
      const once = core[fn](text);
      assert.equal(core[fn](once), once, `second pass changed the result for ${JSON.stringify(text.slice(-300))}`);
    }
  });

  test(`${fn}: the result is never longer than what went in`, () => {
    for (const text of PROPERTY_INPUTS) {
      assert.ok(core[fn](text).length <= text.length, `grew: ${JSON.stringify(text.slice(-300))}`);
    }
  });
}

// Herdr's engine runs these patterns about eighty times slower than Node and stops a script after
// half a second, so the scrubber reads a bounded amount of text and has a time budget for the
// worst text of that size (engine facts of decision D31).
//
// Measured on the machine this was written on, for the slowest of the fixture's texts at the cap:
//   Node:           3 to 5 ms (the budget below is 25 ms, to stay quiet on a busy machine)
//   Herdr's engine: 85 to 116 ms (ordinary prose 9 to 19 ms; one long line over the cap, which
//                   is scrubbed twice, 122 to 167 ms). `npm run test:engine` times these in the
//                   engine itself wherever Herdr is installed.
// Before: 64 KB of some of these texts took 1 to 3 seconds in Node, and 64 KB of ordinary prose
// took 127 ms in the engine.
const BUDGET_MS = 25;

// A busy machine only ever adds time to a run, so the least of several runs is the nearest to
// the code's own time. Up to `runs` are made, and no more once one comes in under `quiet`.
const fastest = (fn, text, runs, quiet = 0) => {
  let best = Infinity;
  for (let i = 0; i < runs && best >= quiet; i++) {
    const started = performance.now();
    fn(text);
    best = Math.min(best, performance.now() - started);
  }
  return best;
};

for (const fn of ["scrubString", "sanitizeForNetwork"]) {
  test(`${fn}: the slowest text that fits the cap stays inside the time budget`, (t) => {
    const texts = scrubberStallers(core.SCRUB_MAX_CHARS);
    core[fn](texts[0].text);
    let slowest = { ms: 0, label: "" };
    for (const { label, text } of texts) {
      // One slow run can be the machine; twenty slow runs are the pattern.
      const ms = fastest(core[fn], text, 20, BUDGET_MS / 5);
      if (ms > slowest.ms) slowest = { ms, label };
      assert.ok(ms < BUDGET_MS, `${ms.toFixed(1)} ms on ${label}`);
    }
    t.diagnostic(
      `${fn}: slowest of ${texts.length} texts of ${core.SCRUB_MAX_CHARS} characters: ${slowest.ms.toFixed(2)} ms (${slowest.label})`,
    );
  });
}

test("text over the cap with key block lines in it stays inside the time budget", (t) => {
  // Past the cap the cut looks for END lines once more, and may scrub what it keeps a second time.
  const texts = scrubberStallers(2 * core.SCRUB_MAX_CHARS).filter(({ text }) => text.includes("-----BEGIN "));
  assert.ok(texts.length > 400, `${texts.length} texts`);
  let slowest = { ms: 0, label: "" };
  for (const { label, text } of texts) {
    let ms = fastest(core.sanitizeForNetwork, text, 1);
    if (ms > BUDGET_MS / 5) ms = fastest(core.sanitizeForNetwork, text, 3);
    if (ms > slowest.ms) slowest = { ms, label };
    assert.ok(ms < BUDGET_MS, `${ms.toFixed(1)} ms on ${label}`);
  }
  t.diagnostic(
    `slowest of ${texts.length} texts of ${2 * core.SCRUB_MAX_CHARS} characters: ${slowest.ms.toFixed(2)} ms (${slowest.label})`,
  );
});

test("the time grows in line with the length, not with its square", () => {
  const quarter = scrubberStallers(core.SCRUB_MAX_CHARS / 4);
  const full = scrubberStallers(core.SCRUB_MAX_CHARS);
  for (let i = 0; i < full.length; i++) {
    const long = fastest(core.sanitizeForNetwork, full[i].text, 1);
    if (long < 1) continue;
    // Four times the text may take four times as long. Sixteen times is a pattern rereading it.
    // The quarter is timed many times: a quarter that looks slow would let a slow whole pass.
    const short = fastest(core.sanitizeForNetwork, quarter[i].text, 20);
    const limit = 8 * short + 1;
    const again = fastest(core.sanitizeForNetwork, full[i].text, 20, limit);
    assert.ok(
      again < limit,
      `${short.toFixed(2)} ms for a quarter, ${again.toFixed(2)} ms for all of ${full[i].label}`,
    );
  }
});

test("text over the cap is cut at a line break, and no more than the cap is ever read", () => {
  const cap = core.SCRUB_MAX_CHARS;
  const line = "the checkout page is slow on small phones\n";
  const under = line.repeat(Math.floor(cap / line.length));
  assert.equal(core.sanitizeForNetwork(under), under, "text under the cap is not cut");
  assert.equal(
    core.sanitizeForNetwork(under + "x".repeat(cap - under.length)).length,
    cap,
    "text of exactly the cap is not cut",
  );

  const long = line.repeat(Math.ceil((5 * cap) / line.length));
  for (const fn of ["scrubString", "sanitizeForNetwork"]) {
    const sent = core[fn](long);
    assert.ok(sent.length <= cap);
    assert.ok(sent.length > cap - 2 * line.length, "only what does not fit is dropped");
    assert.ok(long.startsWith(sent), "the start is kept, nothing is put in");
    assert.ok(sent.endsWith("small phones"), "the cut is at the end of a line");
    assert.equal(core[fn](sent), sent);
  }
});

test("one very long line over the cap ends on a whole word, a little short of the cap", () => {
  const cap = core.SCRUB_MAX_CHARS;
  const long = "the checkout page is slow on small phones ".repeat(Math.ceil((3 * cap) / 42));
  for (const fn of ["scrubString", "sanitizeForNetwork"]) {
    const sent = core[fn](long);
    assert.ok(sent.length <= cap - 512 && sent.length > cap - 1100, `${sent.length} characters kept`);
    assert.ok(long.startsWith(sent));
    assert.match(sent, /(?:the|checkout|page|is|slow|on|small|phones)$/);
    assert.equal(core[fn](sent), sent);
  }
});

test("a secret lying across the cut is dropped or masked whole, never left half shown", () => {
  const cap = core.SCRUB_MAX_CHARS;
  const key = glue("sk", "-proj-EXAMPLEexampleEXAMPLE1234");
  const jwt = glue("eyJhbGciOiJIUzI1NiJ9", ".eyJzdWIiOiJleGFtcGxlIn0", ".c2lnbmF0dXJlRVhBTVBMRQ");
  const password = "Sup3rS3cretPw-EXAMPLE";
  const phrase = "legal winner thank year wave sausage worth useful legal winner thank yellow";
  const keyLine = "b3BlbnNzaC1rZXktdjEAAAAAEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE";
  const pem = [
    glue("-----BEGIN OPENSSH PRIVATE", " KEY-----"),
    ...Array(40).fill(keyLine),
    glue("-----END OPENSSH PRIVATE", " KEY-----"),
  ].join("\n");
  const SECRETS = {
    "a key": { text: key, pieces: [key.slice(3)] },
    "a web token": { text: `token ${jwt}`, pieces: [jwt.slice(21)] },
    "a password in a web address": { text: `ab://deploy:${password}@db.example.com/app`, pieces: [password] },
    "an env line": { text: `DB_PASSWORD=${password}`, pieces: [password] },
    "a quoted passphrase": {
      text: `DB_PASSPHRASE="correct horse battery ${password} staple"`,
      pieces: [password, "correct horse battery"],
    },
    "a card number": { text: "card 4111 1111 1111 1111 exp 12/29", pieces: ["4111 1111 1111", "1111 1111 1111"] },
    "a recovery phrase": { text: `recovery phrase: ${phrase}`, pieces: [phrase.slice(0, 40), phrase.slice(20, 60)] },
    "a private key block": { text: pem, pieces: [keyLine.slice(0, 24)] },
  };
  const FILLERS = {
    "among short lines": { text: "an ordinary line of text\n", join: "\n" },
    "in one very long line": { text: "word ", join: " " },
    "in one unbroken run": { text: "x", join: "=" },
  };
  for (const [where, filler] of Object.entries(FILLERS)) {
    for (const [name, secret] of Object.entries(SECRETS)) {
      if (where === "in one unbroken run" && /\s/.test(secret.text)) continue;
      const placed = filler.join + secret.text + filler.join;
      const padding = filler.text.repeat(Math.ceil((2 * cap) / filler.text.length));
      // Slide the secret across the cap, and across the point 512 characters before it.
      for (
        let before = cap - placed.length - 600;
        before <= cap + 2;
        before += before > cap - placed.length - 4 ? 1 : 7
      ) {
        const sent = core.sanitizeForNetwork(padding.slice(0, before) + placed + padding);
        assert.ok(sent.length <= cap);
        for (const piece of secret.pieces) {
          assert.ok(
            !sent.includes(piece.slice(0, 12)),
            `${name} ${where}: part of it was sent (it began at ${before})`,
          );
        }
      }
    }
  }
});
