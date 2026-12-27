import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  commitIdViolations,
  contentViolations,
  dateViolations,
  fileKind,
  fsckProblems,
  historyLinkViolations,
  identityViolations,
  NUMBER_PAGES,
  numberViolations,
  PUBLISHER_EMAIL,
  pngExtras,
  publishedFiles,
} from "./clean-room-checks.mjs";
import { REPO_ROOT } from "./helpers.mjs";

function loadOptionalLocalDenylist() {
  const denyPath = path.join(REPO_ROOT, ".local-denylist.txt");
  if (!fs.existsSync(denyPath)) return [];
  return fs
    .readFileSync(denyPath, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

test("Zero-PII & Zero-Secrets scan across ALL repository files (including this test file)", () => {
  const violations = contentViolations(REPO_ROOT, { denylist: loadOptionalLocalDenylist() });
  assert.deepEqual(violations, [], `Clean-room violations found:\n${violations.join("\n")}`);
});

// Finding numbers (RT-07) and decision numbers (D31) are cited in the tests and in the change
// log. Whoever meets one must be able to look it up.
test("Every finding and decision number in a published file has a row on its public page", () => {
  const violations = numberViolations(REPO_ROOT);
  assert.deepEqual(violations, [], `Numbers nobody can look up:\n${violations.join("\n")}`);
});

test("The change log says, before its first release, where its numbers are explained", () => {
  const opening = fs.readFileSync(path.join(REPO_ROOT, "CHANGELOG.md"), "utf8").split("\n## ")[0];
  for (const { page } of NUMBER_PAGES) {
    assert.equal(opening.includes(`](${page})`), true, `the change log's opening does not link to ${page}`);
  }
});

// The project is published from one commit, so its older tags, commits, pull requests and runs
// are not there to link to. The older versions stay in the change log as words.
test("No published file links into this project's past: an address names this release or no version", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  const repository = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/.exec(pkg.repository.url)[1];
  const violations = historyLinkViolations(REPO_ROOT, { repository, tag: `v${pkg.version}` });
  assert.deepEqual(violations, [], `Addresses that a start from one commit loses:\n${violations.join("\n")}`);
});

// The same past, named without an address: "passes on" followed by a commit's id.
test("No published comment or page names a commit by its id", () => {
  const violations = commitIdViolations(REPO_ROOT);
  assert.deepEqual(violations, [], `Say the version, or what changed:\n${violations.join("\n")}`);
});

test("No .DS_Store file is tracked or about to be added", () => {
  const ds = publishedFiles(REPO_ROOT).filter((rel) => path.basename(rel) === ".DS_Store");
  assert.deepEqual(ds, [], `Found .DS_Store files: ${ds.join(", ")}`);
});

// Both names start with "Published history": CI skips them by that prefix for pull requests from
// outside, whose commits are re-made under the publisher identity and date when they are landed.
test("Published history: every commit reachable from HEAD has the publisher identity", () => {
  const violations = identityViolations(REPO_ROOT, { name: "Zero Shot or Die", email: PUBLISHER_EMAIL });
  assert.deepEqual(violations, [], `Clean-room identity violations:\n${violations.join("\n")}`);
});

test("Published history: every commit reachable from HEAD is dated midnight UTC", () => {
  const violations = dateViolations(REPO_ROOT);
  assert.deepEqual(violations, [], `Clean-room date violations:\n${violations.join("\n")}`);
});

test("Local git identity and remotes point at the publisher when they are set", () => {
  // If repo-local git user.name/email are set (e.g. on publisher's machine), verify they match ZSOD too;
  // fresh contributor or CI clones legitimately omit local overrides.
  const readLocalConfig = (key) => {
    try {
      return execFileSync("git", ["config", "--local", key], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return "";
    }
  };
  const localName = readLocalConfig("user.name");
  const localEmail = readLocalConfig("user.email");
  if (localName) assert.equal(localName, "Zero Shot or Die");
  if (localEmail) assert.equal(localEmail, PUBLISHER_EMAIL);

  const remoteLines = execFileSync("git", ["remote", "-v"], { cwd: REPO_ROOT, encoding: "utf8" })
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  for (const line of remoteLines) {
    assert.match(
      line,
      /(?:git@github(?:-zeroshotordie)?:|https:\/\/github\.com\/)zeroshotordie\//i,
      `Unexpected non-zeroshotordie git remote: ${line}`,
    );
  }
});

test("git fsck --strict finds no damaged or missing objects", () => {
  const problems = fsckProblems(REPO_ROOT);
  assert.deepEqual(problems, [], `git fsck reported problems:\n${problems.join("\n")}`);
});

test("preview.png contains zero text, EXIF, ICC profile, or timestamp metadata chunks", () => {
  const previewPath = path.join(REPO_ROOT, "preview.png");
  assert.equal(fs.existsSync(previewPath), true, "preview.png is required");
  const bytes = fs.readFileSync(previewPath);
  assert.equal(fileKind(bytes), "PNG image", "preview.png is not a valid PNG");
  assert.deepEqual(pngExtras(bytes), [], "preview.png holds more than its picture");
});
