// The replay's runs with a bug planted, tried on a copy of this repository's own seeded bugs. It is
// a file of its own because it runs tests/mutate.test.mjs, which must not start itself.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FIT_TEST, loadMutations, plant, suiteArgs } from "../scripts/mutate.mjs";
import { modDir, REPO_ROOT } from "./helpers.mjs";

// What tests/mutate.test.mjs reads.
const NEEDED = [".github/workflows", "brand.json", "scripts/mutate.mjs", "tests"];

test("mutation replay: a planted bug fails the fit test, so the replay runs without it", (t) => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "mutate-replay-"));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  const modRel = path.relative(REPO_ROOT, modDir());
  for (const rel of [...NEEDED, modRel]) {
    fs.cpSync(path.join(REPO_ROOT, rel), path.join(copy, rel), { recursive: true });
  }
  // The first listed bug that takes its own text out of the code, as nearly all do.
  const m = loadMutations(path.join(REPO_ROOT, "tests", "mutations")).find((bug) => !bug.replace.includes(bug.find));
  const target = path.join(copy, modRel, m.file);
  fs.writeFileSync(target, plant(fs.readFileSync(target, "utf8"), m));

  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "NODE_TEST_CONTEXT"));
  const run = (planted) =>
    spawnSync(process.execPath, suiteArgs({ testConcurrency: 1, files: ["tests/mutate.test.mjs"], planted }), {
      cwd: copy,
      env,
      encoding: "utf8",
    });

  // As any run of the suite would see the copy: the bug's text is gone, and the fit test says so.
  const plain = run(false);
  assert.equal(plain.status, 1, plain.stdout + plain.stderr);
  assert.match(plain.stdout, new RegExp(`^✖ ${FIT_TEST} `, "m"));
  assert.match(plain.stdout, /the text to find occurs 0 times/);
  assert.match(plain.stdout, /^ℹ fail 1$/m);

  // As the replay runs it: that test is left out, and nothing else in the file minds the bug.
  const replay = run(true);
  assert.equal(replay.status, 0, replay.stdout + replay.stderr);
  assert.match(replay.stdout, /^ℹ fail 0$/m);
  assert.match(replay.stdout, /^ℹ skipped 0$/m);
});
