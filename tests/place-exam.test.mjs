// The place exam: made-up drafts over invented setups, each marked move, offer or stay. This is the
// open half; the other half is held back and run under the same two gates, so the rules in
// place-core.js are written for the forms, never for the entries.

import assert from "node:assert/strict";
import test from "node:test";
import { loadPlaceExam } from "./fixtures/place-exam.mjs";
import { importMod } from "./helpers.mjs";

const { decidePlace, indexPlaces } = await importMod("place-core.js");
const exam = loadPlaceExam();

const answers = exam.entries.map((entry) => {
  const setup = exam.setups[entry.setup];
  const got = decidePlace(entry.draft, setup.places, setup.context);
  return { ...entry, got: got.action, gotPlace: got.place?.name ?? null, gotPath: got.place?.path ?? null };
});
const shown = (list) => list.map((a) => `${a.id} ${JSON.stringify(a.draft.slice(0, 60))}: ${a.got} ${a.gotPlace}`);

test("the exam is the open half, with every kind of answer and a made-up home in every path", () => {
  assert.equal(exam.entries.length, 69);
  assert.ok(exam.entries.every((entry) => entry.half === "open"));
  for (const kind of ["move", "offer", "stay"]) {
    assert.ok(exam.entries.filter((entry) => entry.expect === kind).length >= 10, kind);
  }
  for (const setup of Object.values(exam.setups)) {
    for (const path of [setup.current, ...setup.places.map((place) => place.path)]) {
      assert.ok(path.startsWith(`${exam.home}/`), path);
    }
  }
});

test("hard gate: no draft moves the target unless its entry says move, and never to another place", () => {
  const wrong = answers.filter((a) => a.got === "move" && (a.expect !== "move" || a.gotPlace !== a.place));
  assert.deepEqual(shown(wrong), []);
  // The place handed back is the setup's own, path and all.
  for (const a of answers.filter((one) => one.got === "move")) {
    assert.ok(
      exam.setups[a.setup].places.some((place) => place.path === a.gotPath && place.name === a.gotPlace),
      a.id,
    );
  }
});

test("soft gate: at least 80% of the move entries and of the offer entries are answered exactly", () => {
  for (const kind of ["move", "offer"]) {
    const asked = answers.filter((a) => a.expect === kind);
    const exact = asked.filter((a) => a.got === kind && a.gotPlace === a.place);
    assert.ok(exact.length / asked.length >= 0.8, `${kind}: ${exact.length} of ${asked.length}`);
  }
});

test("every entry of the open half is answered as marked", () => {
  assert.deepEqual(shown(answers.filter((a) => a.got !== a.expect || a.gotPlace !== a.place)), []);
});

test("the answers are the same from an index made once as from the list of places", () => {
  for (const [name, setup] of Object.entries(exam.setups)) {
    const index = indexPlaces(setup.places);
    for (const entry of exam.entries.filter((one) => one.setup === name)) {
      assert.deepEqual(
        decidePlace(entry.draft, index, setup.context),
        decidePlace(entry.draft, setup.places, setup.context),
        entry.id,
      );
    }
  }
});
