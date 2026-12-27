import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadAllFixtures, loadFixture, parseJsonl } from "./fixture-cases.mjs";

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fixture-cases-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("fixtures: a .jsonl file gives one case per line, named by id", () => {
  const cases = parseJsonl('{"id":"a-1","text":"first"}\n\n{"text":"second"}\r\n{"note":"no text"}\n', "demo.jsonl");
  assert.deepEqual(
    cases.map((c) => [c.name, c.text]),
    [
      ["demo.jsonl#a-1", "first"],
      ["demo.jsonl#2", "second"],
      ["demo.jsonl#3", null],
    ],
  );
  assert.deepEqual(cases[0].raw, { id: "a-1", text: "first" });
});

test("fixtures: a broken line names its file and line number", () => {
  assert.throws(() => parseJsonl('{"text":"ok"}\n{not json}\n', "demo.jsonl"), /demo\.jsonl:2 is not valid JSON/);
});

test("fixtures: a .mjs file gives one case per item of every exported array, exports in name order", async (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(
    path.join(dir, "built.mjs"),
    'const join = (...p) => p.join("");\nexport const LINES = ["plain line"];\nexport const ITEMS = [{ id: "b-7", text: join("put ", "together") }];\nexport const NOT_A_LIST = 3;\n',
  );
  const cases = await loadFixture("built.mjs", dir);
  assert.deepEqual(
    cases.map((c) => [c.name, c.text]),
    [
      ["built.mjs#b-7", "put together"],
      ["built.mjs#2", "plain line"],
    ],
  );
});

test("fixtures: every file in a folder is read, other file types are refused by name", async (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, "b.jsonl"), '{"text":"from jsonl"}\n');
  fs.writeFileSync(path.join(dir, "a.mjs"), 'export const A = ["from mjs"];\n');
  fs.writeFileSync(path.join(dir, "notes.txt"), "not a fixture\n");
  assert.deepEqual(
    (await loadAllFixtures(dir)).map((c) => c.text),
    ["from mjs", "from jsonl"],
  );
  await assert.rejects(loadFixture("notes.txt", dir), /a fixture is a \.jsonl or a \.mjs file/);
});

test("fixtures: every file in tests/fixtures loads and no two cases share a name", async () => {
  const cases = await loadAllFixtures();
  const names = cases.map((c) => c.name);
  const repeated = names.filter((name, index) => names.indexOf(name) !== index);
  assert.deepEqual(repeated, []);
});
