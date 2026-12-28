// The question to Jev about which place a draft asks to work in: what is sent, how the answer is
// read, and that nothing but the person's own words for a place ever goes along. Made-up data only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { importMod } from "./helpers.mjs";
import { createModSandbox, memoryHost, SANDBOX_HOME } from "./mod-sandbox.mjs";

const core = await importMod("jev-core.js");
const { extractPlaceCandidates } = await importMod("place-core.js");
const { sanitizeForNetwork } = await importMod("rewrite-core.js");
const sandbox = createModSandbox("jev-place");
test.after(sandbox.cleanup);
const jev = await sandbox.importCopy("jev.js");

const { buildJevPlacePayload, cutAtWhitespace, interpretJevPlaceReply } = core;
const WORK = "/made-up-home/clients/zq-mark";
const place = (name, nicknames = []) => ({ path: `${WORK}/${name}`, name, nicknames });
const PLACES = [
  place("harbor"),
  place("kestrel", ["zq-the-nest"]),
  place("marigold"),
  place("pebble"),
  place("cedar"),
  place("alder"),
];
const [HARBOR, KESTREL, MARIGOLD] = PLACES;
const found = (draft, current = HARBOR.path) => extractPlaceCandidates(draft, PLACES, { current }).candidates;
const candidate = (one, surface = one.name, isCurrent = false) => ({ place: one, surface, isCurrent });
const build = (draft, current) => buildJevPlacePayload(draft, found(draft, current));

// ---- what is asked ----

// The thresholds were measured against these exact words. When this fails, a word was changed:
// measure again, then record the new sums.
test("the two question sets and their thresholds are the ones that were measured", () => {
  const sum = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
  assert.equal(sum(core.JEV_PLACE_SINGLE_QUESTIONS), "ae6f05d337e3afad");
  assert.equal(sum(core.JEV_PLACE_MULTI_QUESTIONS), "3effa4c88491f0d9");
  assert.deepEqual([core.JEV_PLACE_DEST_THRESHOLD, core.JEV_PLACE_CHOICE_THRESHOLD], [0.75, 0.55]);
  assert.deepEqual(Object.keys(core.JEV_PLACE_SINGLE_QUESTIONS), ["is_destination"]);
  assert.deepEqual(Object.keys(core.JEV_PLACE_MULTI_QUESTIONS), ["has_single_destination", "which_destination"]);
  assert.equal(Object.keys(core.JEV_QUESTIONS).length, 18, "the routing questions are as they were");
});

test("one place: the draft and the word for it, and nothing else", () => {
  const { payload, keptCandidates } = build("fix the header in Kestrel please");
  assert.deepEqual(payload.state.item, { draft: "fix the header in Kestrel please", candidate: "Kestrel" });
  assert.equal(typeof payload.state.context?.what, "string");
  assert.deepEqual(Object.keys(payload.state).sort(), ["context", "item"]);
  assert.equal(payload.model, core.JEV_MODEL);
  assert.equal(payload.questions, core.JEV_PLACE_SINGLE_QUESTIONS);
  assert.deepEqual(keptCandidates, [candidate(KESTREL, "Kestrel")]);
});

test("two to five places: a list, and a slot for each, the empty ones marked", () => {
  const draft = "copy the nav from harbor into kestrel";
  const { payload, keptCandidates } = build(draft);
  assert.deepEqual(payload.state.item, {
    ...{ draft, candidates: ["harbor", "kestrel"], c0: "harbor", c1: "kestrel" },
    ...{ c2: "(none)", c3: "(none)", c4: "(none)" },
  });
  assert.equal(typeof payload.state.context?.what, "string");
  assert.deepEqual(Object.keys(payload.state).sort(), ["context", "item"]);
  assert.equal(payload.questions, core.JEV_PLACE_MULTI_QUESTIONS);
  assert.deepEqual(keptCandidates, [candidate(HARBOR, "harbor", true), candidate(KESTREL)]);
  const five = build("sync kestrel, marigold, pebble, cedar and alder").payload.state.item;
  assert.deepEqual([five.c0, five.c4, five.candidates.length], ["kestrel", "alder", 5]);
});

test("no path, no other name and no place the draft does not name goes along", () => {
  for (const draft of ["fix the header in kestrel", "copy the nav from harbor into kestrel"]) {
    const sent = JSON.stringify(build(draft).payload);
    for (const kept of ["zq-", "/", "marigold"].filter((part) => part !== "/")) assert.ok(!sent.includes(kept), kept);
    assert.ok(!JSON.stringify(build(draft).payload.state).includes("/"), "a path");
  }
});

test("with nothing to ask, there is no question", () => {
  const asked = [candidate(KESTREL)];
  for (const empty of ["", "  \n", null, undefined]) assert.equal(buildJevPlacePayload(empty, asked), null);
  for (const none of [[], null, undefined, "kestrel", [null], [{ place: KESTREL }], [candidate(KESTREL, "")]]) {
    assert.equal(buildJevPlacePayload("fix kestrel", none), null, JSON.stringify(none));
  }
  assert.equal(buildJevPlacePayload("fix harbor", [candidate(HARBOR, "harbor", true)]), null, "only the current one");
  assert.equal(buildJevPlacePayload("fix marigold", asked), null, "a word the draft does not have");
  assert.equal(buildJevPlacePayload("fix kestrelwood", asked), null, "nor as part of a longer one");
  assert.ok(buildJevPlacePayload("fix kestrelwood and KESTREL's nav", asked), "in capitals or not");
  const six = PLACES.map((one) => candidate(one));
  assert.equal(buildJevPlacePayload(PLACES.map((one) => one.name).join(" "), six), null, "more than five");
});

test("the key of a question changes with the draft, the places and which of them is current", () => {
  const key = (draft, current) => build(draft, current).cacheKey;
  const draft = "copy the nav from harbor into kestrel";
  assert.equal(key(draft), key(draft));
  assert.equal(key(draft), key(`  ${draft}\n`), "what is sent is the same");
  assert.notEqual(key(draft), key(`${draft}!`));
  assert.notEqual(key(draft, HARBOR.path), key(draft, KESTREL.path));
  assert.notEqual(key(draft, HARBOR.path), key(draft, null));
  const one = buildJevPlacePayload("kestrel marigold", [candidate(KESTREL)]).cacheKey;
  assert.notEqual(one, buildJevPlacePayload("kestrel marigold", [candidate(MARIGOLD)]).cacheKey);
  assert.ok(!key(draft).includes(WORK), "no path in it");
});

// ---- scrubbed first, cut after ----

// Put together at load time, so that the repository's own scan finds no key in this file.
const KEY_EDGE = (word) => ["-----", word, " OPENSSH PRIVATE", " KEY-----"].join("");
const KEY_LINE = "b3BlbnNzaC1rZXktdjEAAAAAEXAMPLEEXAMPLEEXAMPLE";
const TOKEN = ["gh", "p_", "sandboxsandboxsandbox123456"].join("");

test("a secret the cut would go through is scrubbed all the same", () => {
  const start = `fix the login in kestrel ${"and so on ".repeat(391)}the recovery phrase is `;
  const phrase = "legal winner thank year wave sausage worth useful legal winner thank yellow";
  const text = `${start}${phrase} thanks`;
  const cut = core.JEV_PLACE_DRAFT_CHARS;
  assert.ok(start.length < cut && start.length + phrase.length > cut);
  // Cut first, the scrubber no longer sees twelve words, and lets the ones before the cut through.
  assert.match(sanitizeForNetwork(text.slice(0, cut)), /wave sausage/);
  const { draft } = build(text).payload.state.item;
  assert.doesNotMatch(draft, /legal|winner|sausage/);
  assert.ok(draft.startsWith("fix the login in kestrel"));
  assert.ok(draft.length <= cut);
});

test("tokens, key blocks and home folders are gone from the draft that is sent", () => {
  const home = ["", "home", "sam"].join("/");
  const text = `in kestrel use ${TOKEN}\n${KEY_EDGE("BEGIN")}\n${KEY_LINE}\n${KEY_EDGE("END")}\nsee ${home}/notes`;
  const { draft } = build(text).payload.state.item;
  for (const secret of [TOKEN, KEY_LINE, "sam"]) assert.ok(!draft.includes(secret), secret);
  assert.match(draft, /^in kestrel use /);
});

test("a place whose words the scrubber or the cut took away is not asked about", () => {
  const far = `fix marigold ${"so ".repeat(1400)}kestrel`;
  const kept = buildJevPlacePayload(far, [candidate(MARIGOLD), candidate(KESTREL)]);
  assert.deepEqual(kept.keptCandidates, [candidate(MARIGOLD)]);
  assert.equal(kept.payload.questions, core.JEV_PLACE_SINGLE_QUESTIONS, "one place left, so the question for one");
  assert.ok(!JSON.stringify(kept.payload.state).includes("kestrel"));
  assert.equal(buildJevPlacePayload(far, [candidate(KESTREL)]), null);
  assert.equal(buildJevPlacePayload(`token=${TOKEN}`, [candidate(KESTREL, TOKEN)]), null, "never the secret itself");
  assert.equal(buildJevPlacePayload("x".repeat(20000), [candidate(KESTREL, "x")]), null, "nothing can be sent");
});

test("the cut falls between words, or leaves nothing", () => {
  assert.equal(cutAtWhitespace("one two three", 13), "one two three");
  assert.equal(cutAtWhitespace("one two three", 12), "one two");
  assert.equal(cutAtWhitespace("one two three", 7), "one two", "a word that just fits is kept");
  assert.equal(cutAtWhitespace("one two three", 6), "one");
  assert.equal(cutAtWhitespace("one\n\n two", 5), "one");
  assert.equal(cutAtWhitespace("onetwothree", 5), "");
  assert.equal(core.JEV_PLACE_DRAFT_CHARS, 4000);
});

// ---- what the answer means ----

const ONE = [candidate(KESTREL)];
const TWO = [candidate(HARBOR, "harbor", true), candidate(KESTREL), candidate(MARIGOLD)];
const both = (noul, choice, p) => ({
  has_single_destination: { noul },
  which_destination: { choice, probabilities: { c0: 0.1, c1: 0.1, c2: 0.1, c3: 0.1, c4: 0.1, [choice]: p } },
});
const move = (one) => ({ ok: true, action: "move", place: one, reason: "jev-place" });
const stay = (reason, ok = true) => ({ ok, action: "stay", place: null, reason });

test("one place: moved to from 0.75 on", () => {
  const said = (noul, asked = ONE) => interpretJevPlaceReply({ is_destination: { noul } }, asked);
  for (const noul of [0.75, 0.9, 1]) assert.deepEqual(said(noul), move(KESTREL));
  for (const noul of [0.31, 0.5, 0.7499]) assert.deepEqual(said(noul), stay("jev-stay"));
  for (const noul of [0, 0.1, 0.3]) assert.deepEqual(said(noul), { ...stay("jev-stay"), veto: true });
  assert.equal(said(0.9).place, KESTREL, "the caller's own object");
  assert.deepEqual(said(0.9, [candidate(KESTREL, "kestrel", true)]), stay("already-there"));
});

test("several places: moved to when there is one from 0.75 on and the pick is 0.55 or more", () => {
  const said = (...args) => interpretJevPlaceReply(both(...args), TWO);
  assert.deepEqual(said(0.75, "c1", 0.55), move(KESTREL));
  assert.deepEqual(said(0.95, "c2", 0.98), move(MARIGOLD));
  assert.deepEqual(said(0.7499, "c1", 0.99), stay("jev-stay"));
  assert.deepEqual(said(0.99, "c1", 0.5499), stay("jev-stay"));
  assert.deepEqual(said(0.95, "c0", 0.98), stay("already-there"), "the place the target is in");
});

test("an answer that is not exactly what was asked for decides nothing", () => {
  const refused = stay("invalid", false);
  for (const noul of [undefined, null, "0.9", Number.NaN, Number.POSITIVE_INFINITY, -0.1, 1.01, true, [0.9]]) {
    assert.deepEqual(interpretJevPlaceReply({ is_destination: { noul } }, ONE), refused, String(noul));
    assert.deepEqual(interpretJevPlaceReply(both(noul, "c1", 0.9), TWO), refused, String(noul));
    assert.deepEqual(interpretJevPlaceReply(both(0.9, "c1", noul), TWO), refused, String(noul));
  }
  // c3 and c4 are slots of the question that no place fills here.
  for (const choice of ["c3", "c4", "c5", "c-1", "c01", "1", 1, "", null, undefined, "kestrel", "constructor"]) {
    assert.deepEqual(interpretJevPlaceReply(both(0.9, choice, 0.9), TWO), refused, String(choice));
  }
  for (const answers of [
    null,
    undefined,
    [],
    "yes",
    {},
    { is_destination: 0.9 },
    { is_destination: [0.9] },
    { has_single_destination: { noul: 0.9 } },
    { ...both(0.9, "c1", 0.9), which_destination: { choice: "c1" } },
    { ...both(0.9, "c1", 0.9), which_destination: { choice: "c1", probabilities: null } },
    { ...both(0.9, "c1", 0.9), which_destination: { choice: "c1", probabilities: { c2: 0.9 } } },
    Object.create({ is_destination: { noul: 0.9 }, ...both(0.9, "c1", 0.9) }),
  ]) {
    assert.deepEqual(interpretJevPlaceReply(answers, ONE), refused, JSON.stringify(answers));
    assert.deepEqual(interpretJevPlaceReply(answers, TWO), refused, JSON.stringify(answers));
  }
  // The answer to the other question set is no answer.
  assert.deepEqual(interpretJevPlaceReply({ is_destination: { noul: 0.9 } }, TWO), refused);
  for (const asked of [[], null, undefined, PLACES.map((one) => candidate(one))]) {
    assert.deepEqual(
      interpretJevPlaceReply({ is_destination: { noul: 0.9 }, ...both(0.9, "c1", 0.9) }, asked),
      refused,
    );
  }
});

// ---- the call ----

/** Runs `work` with a key at hand and `reply` for an answer; gives what it returned and what was sent. */
async function withJev(reply, work) {
  sandbox.setHost(memoryHost({ files: { [`${SANDBOX_HOME}/.env`]: "TYPESAFE_API_KEY=ts_abc123456\n" } }));
  const realFetch = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    return { ok: true, status: 200, text: async () => "", json: async () => ({ answers: reply }), ...reply?.http };
  };
  try {
    jev.clearJevKeyCache();
    return { result: await work().catch((error) => ({ error })), bodies };
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
}
const ask = (draft, options) => jev.queryJevPlaceDestination(draft, found(draft), options);

test("the call sends the question once and gives the verdict", async () => {
  const draft = "fix the header in kestrel";
  const { result, bodies } = await withJev({ is_destination: { noul: 0.9 } }, () => ask(draft));
  assert.deepEqual(result, move(KESTREL));
  assert.deepEqual(bodies, [JSON.parse(JSON.stringify(build(draft).payload))]);
  const several = await withJev(both(0.9, "c1", 0.9), () => ask("copy the nav from harbor into kestrel"));
  assert.deepEqual(several.result, move(KESTREL));
  assert.equal(JSON.stringify([bodies, several.bodies]).includes("zq-"), false, "no path and no nickname");
});

test("with nothing to ask nothing is sent", async () => {
  for (const draft of ["fix the header", "fix harbor", ""]) {
    const { result, bodies } = await withJev({}, () => ask(draft));
    assert.deepEqual([result, bodies], [stay("empty"), []], draft);
  }
});

test("a home folder with a blank in its name does not leave, cut or whole", async () => {
  const draft = `fix kestrel, notes are in ${SANDBOX_HOME}/notes`;
  const { bodies } = await withJev({ is_destination: { noul: 0.9 } }, () => ask(draft));
  assert.equal(bodies.length, 1);
  assert.ok(!JSON.stringify(bodies).includes(SANDBOX_HOME));
});

test("a reply out of shape, a refusal and a wait that runs out are no answer", async () => {
  for (const reply of [{}, { is_destination: { noul: 7 } }, { is_destination: "yes" }, null]) {
    const { result } = await withJev(reply, () => ask("fix kestrel"));
    assert.ok(result.error instanceof Error, JSON.stringify(reply));
  }
  const refused = await withJev({ http: { ok: false, status: 500 } }, () => ask("fix kestrel"));
  assert.match(refused.result.error.message, /HTTP 500/);
  // A choice the question offers and no place fills gets past the general check, and not past this one.
  const { result } = await withJev(both(0.9, "c4", 0.9), () => ask("copy harbor into kestrel"));
  assert.deepEqual(result, stay("invalid", false));
  const slow = await withJev({}, () => {
    globalThis.fetch = () => new Promise(() => {});
    return ask("fix kestrel", { sleep: () => Promise.resolve() });
  });
  assert.match(slow.result.error.message, /timed out/);
});
