// Proves both halves of the history rules on throwaway repositories in the temp folder:
// private leftovers never fail them, and anything a push would publish does.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { dateViolations, fsckProblems, identityViolations } from "./clean-room-checks.mjs";

const PUBLISHER = { name: "Clean Room Publisher", email: "publisher@example.com" };
const STRANGER = { name: "Someone Else", email: "someone@example.com" };
const MIDNIGHT_UTC = "2026-01-02T00:00:00+00:00";
const LOCAL_AFTERNOON = "2026-01-02T14:23:11+10:00";

function makeRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clean-room-history-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const emptyConfig = path.join(dir, "empty-gitconfig");
  fs.writeFileSync(emptyConfig, "");
  // No GIT_* variable from the caller and no personal or system git config may reach this repository.
  const base = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const git = (args, { author = PUBLISHER, committer = PUBLISHER, date = MIDNIGHT_UTC } = {}) => {
    const run = spawnSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...base,
        GIT_CONFIG_GLOBAL: emptyConfig,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: author.name,
        GIT_AUTHOR_EMAIL: author.email,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_NAME: committer.name,
        GIT_COMMITTER_EMAIL: committer.email,
        GIT_COMMITTER_DATE: date,
      },
    });
    assert.equal(run.status, 0, `git ${args.join(" ")} failed: ${run.stderr}`);
    return run.stdout.trim();
  };
  git(["init", "--quiet", "--initial-branch=main"]);
  fs.writeFileSync(path.join(dir, "note.txt"), "made-up content\n");
  git(["add", "note.txt"]);
  git(["commit", "--quiet", "--message", "first"]);
  return { dir, git };
}

test("clean-room history ignores a dangling commit, a stash and another branch", (t) => {
  const { dir, git } = makeRepo(t);
  const leftover = { author: STRANGER, committer: STRANGER, date: LOCAL_AFTERNOON };
  git(["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "amended away"], leftover);
  const stashed = git(["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "set aside"], leftover);
  git(["update-ref", "refs/stash", stashed]);
  const branched = git(["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "other branch"], leftover);
  git(["update-ref", "refs/heads/scratch", branched]);

  assert.match(git(["fsck", "--strict"]), /dangling commit/, "the leftover commit must really be dangling");
  assert.match(git(["log", "--all", "--format=%ae"]), /someone@example\.com/, "the leftovers must be visible to --all");

  assert.deepEqual(fsckProblems(dir), []);
  assert.deepEqual(identityViolations(dir, PUBLISHER), []);
  assert.deepEqual(dateViolations(dir), []);
});

test("clean-room history fails on a reachable commit whose date is not midnight UTC", (t) => {
  for (const date of ["2026-01-02T14:23:11+00:00", "2026-01-02T00:00:00+10:00", LOCAL_AFTERNOON]) {
    const { dir, git } = makeRepo(t);
    git(["commit", "--quiet", "--allow-empty", "--message", "second"], { date });
    const violations = dateViolations(dir);
    assert.equal(violations.length, 1, `expected one violation for ${date}, got: ${violations.join("; ")}`);
    assert.match(violations[0], /date is not midnight UTC/);
    assert.deepEqual(identityViolations(dir, PUBLISHER), []);
  }
});

test("clean-room history fails on a reachable commit with a foreign author or committer", (t) => {
  for (const who of [{ author: STRANGER }, { committer: STRANGER }]) {
    const { dir, git } = makeRepo(t);
    git(["commit", "--quiet", "--allow-empty", "--message", "second"], who);
    const violations = identityViolations(dir, PUBLISHER);
    assert.equal(violations.length, 1, `expected one violation, got: ${violations.join("; ")}`);
    assert.match(violations[0], /unexpected commit identity Someone Else\|someone@example\.com/);
    assert.deepEqual(dateViolations(dir), []);
  }
});

test("clean-room fsck fails when an object the history needs is missing", (t) => {
  const { dir, git } = makeRepo(t);
  const blob = git(["rev-parse", "HEAD:note.txt"]);
  fs.rmSync(path.join(dir, ".git", "objects", blob.slice(0, 2), blob.slice(2)), { force: true });
  const problems = fsckProblems(dir);
  assert.notDeepEqual(problems, []);
  assert.match(problems.join("\n"), /missing|broken/i);
});
