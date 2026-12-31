// One version number, said in five places. A release is cut from package.json's version, so the
// lockfile, the changelog and the install line a person copies from the README must say the same.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { changelogSection, notesWithFullLinks } from "../scripts/pack-release.mjs";
import { importMod, REPO_ROOT } from "./helpers.mjs";

const read = (name) => fs.readFileSync(path.join(REPO_ROOT, name), "utf8");
const { version, repository } = JSON.parse(read("package.json"));

test("the README's install section names the release tag of package.json's version", () => {
  const install = /^## Install\n([\s\S]*?)(?=^## )/m.exec(read("README.md"))?.[1];
  assert.ok(install, "README.md has no '## Install' section");
  const tags = install.match(/\bv\d+\.\d+\.\d+\b/g) ?? [];
  assert.ok(tags.length > 0, "the install section names no tag like v1.2.3");
  assert.deepEqual([...new Set(tags)], [`v${version}`]);
  assert.match(install, new RegExp(`add this mod at tag v${version.replaceAll(".", "\\.")}: https://`));
});

// Herdr does not tell a mod its version, and package.json is not in the release zip's mod folder.
test("version.js, which --version prints, carries the same version as package.json", async () => {
  const { MOD_VERSION } = await importMod("version.js");
  assert.equal(MOD_VERSION, version);
});

test("package-lock.json carries the same version as package.json", () => {
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[""].version, version);
});

test("CHANGELOG.md has dated notes for this version, and it is the newest entry", () => {
  const changelog = read("CHANGELOG.md");
  assert.ok(changelogSection(changelog, version).length > 0);
  const newest = /^## \[(\d+\.\d+\.\d+)\]/m.exec(changelog)?.[1];
  assert.equal(newest, version, "the first release in CHANGELOG.md is not package.json's version");
});

// The review page says in which release each finding was fixed or narrowed, and the notes of a
// release are what a person reads before upgrading. The two must not drift apart.
test("CHANGELOG.md names every finding the review page ties to this version", () => {
  const notes = changelogSection(read("CHANGELOG.md"), version);
  const rows = [...read("docs/security-review.md").matchAll(/^\| (RT-\d+) \|.*\|([^|]*)\|$/gm)];
  const tied = rows.filter(([, , now]) => now.includes(version)).map(([, finding]) => finding);

  assert.deepEqual(
    tied.filter((finding) => !new RegExp(`${finding}(?!\\d)`).test(notes)),
    [],
  );
});

// The notes are read on the release page, away from the repository's folders.
test("every link in this version's release notes is a full address, and each file it names is in the tree", () => {
  const tag = `v${version}`;
  const notes = notesWithFullLinks(changelogSection(read("CHANGELOG.md"), version), {
    repositoryUrl: repository.url,
    tag,
  });
  const targets = [...notes.matchAll(/\]\(([^)\s]+)\)/g)].map(([, target]) => target);
  const ownFiles = `${repository.url.replace(/\.git$/, "")}/blob/${tag}/`;

  assert.ok(
    targets.some((target) => target.startsWith(ownFiles)),
    "the notes link to no page of this repository",
  );
  for (const target of targets) {
    assert.match(target, /^https:\/\//, `${target} is not a full address`);
    if (!target.startsWith(ownFiles)) continue;
    const file = target.slice(ownFiles.length).split("#")[0];
    assert.equal(fs.existsSync(path.join(REPO_ROOT, file)), true, `${file} is linked from the notes and is not there`);
  }
});
