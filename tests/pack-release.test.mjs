// The release packer, proven on throwaway repositories in the temp folder.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { changelogSection, notesWithFullLinks, packRelease, zipEntries } from "../scripts/pack-release.mjs";

const PACKER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "pack-release.mjs");

const CHANGELOG = [
  "# Changelog",
  "",
  "## [Unreleased]",
  "",
  "- Not out yet.",
  "",
  "## [1.2.3] - 2026-01-02",
  "",
  "### Fixed",
  "",
  "- A made-up fix.",
  "",
  "## [1.2.2] - 2026-01-01",
  "",
  "- An older made-up fix.",
  "",
  "[1.2.3]: https://example.com/compare/v1.2.2...v1.2.3",
  "",
].join("\n");

const FILES = {
  "package.json": JSON.stringify({ name: "sample", version: "1.2.3" }),
  "brand.json": JSON.stringify({ slug: "sample-mod", repo: "sample-repo" }),
  "CHANGELOG.md": CHANGELOG,
  LICENSE: "Made-up licence text.\n",
  "RECIPE.md": "# Recipe\n",
  "keys.json": "{}\n",
  "README.md": "# Not part of a release\n",
  ".gitignore": "mods/*/ignored.d.ts\n",
  "mods/sample-mod/main.js": "export const answer = 42;\n",
  "mods/sample-mod/icons/dot.svg": "<svg/>\n",
  "mods/other-mod/main.js": "export const other = true;\n",
  "tests/sample.test.mjs": "// not part of a release\n",
};

function makeRepo(t, files = FILES) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pack-release-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const emptyConfig = path.join(dir, "..", `${path.basename(dir)}.gitconfig`);
  fs.writeFileSync(emptyConfig, "");
  t.after(() => fs.rmSync(emptyConfig, { force: true }));
  // No GIT_* variable from the caller and no personal or system git config may reach this repository.
  const base = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const git = (...args) => {
    const run = spawnSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...base,
        GIT_CONFIG_GLOBAL: emptyConfig,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "Sample Publisher",
        GIT_AUTHOR_EMAIL: "publisher@example.com",
        GIT_AUTHOR_DATE: "2026-01-02T00:00:00+00:00",
        GIT_COMMITTER_NAME: "Sample Publisher",
        GIT_COMMITTER_EMAIL: "publisher@example.com",
        GIT_COMMITTER_DATE: "2026-01-02T00:00:00+00:00",
      },
    });
    assert.equal(run.status, 0, `git ${args.join(" ")} failed: ${run.stderr}`);
    return run.stdout.trim();
  };
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  };
  git("init", "--quiet", "--initial-branch=main");
  for (const [name, text] of Object.entries(files)) write(name, text);
  git("add", "--all");
  git("commit", "--quiet", "--message", "first");
  return { dir, git, write, out: path.join(dir, "dist") };
}

test("changelogSection returns one version's notes and nothing from its neighbours", () => {
  assert.equal(changelogSection(CHANGELOG, "1.2.3"), "### Fixed\n\n- A made-up fix.");
  assert.equal(changelogSection(CHANGELOG, "1.2.2"), "- An older made-up fix.");
  assert.equal(changelogSection(CHANGELOG.replaceAll("\n", "\r\n"), "1.2.3"), "### Fixed\n\n- A made-up fix.");
});

// The release page, the mail about a release and its feed show the notes away from the repository,
// where a link like (docs/page.md) leads nowhere.
test("the notes of a release name the repository's files in full, at the tag", (t) => {
  const project = { repositoryUrl: "https://github.com/example-owner/example-mod.git", tag: "v1.2.3" };
  const at = "https://github.com/example-owner/example-mod/blob/v1.2.3";
  const notes = [
    "- See [the page](docs/page.md), [its part](docs/page.md#part) and [the recipe](./RECIPE.md).",
    "- Left alone: [a site](https://example.com/docs/page.md), [mail](mailto:someone@example.com),",
    "  [above](#fixed), [the site's root](/docs/page.md) and text in (brackets) or [square ones].",
  ].join("\n");

  assert.equal(
    notesWithFullLinks(notes, project),
    [
      `- See [the page](${at}/docs/page.md), [its part](${at}/docs/page.md#part) and [the recipe](${at}/RECIPE.md).`,
      "- Left alone: [a site](https://example.com/docs/page.md), [mail](mailto:someone@example.com),",
      "  [above](#fixed), [the site's root](/docs/page.md) and text in (brackets) or [square ones].",
    ].join("\n"),
  );
  // Without a repository to point at, notes with such a link are refused, and others pass as they are.
  assert.throws(
    () => notesWithFullLinks(notes, { tag: "v1.2.3" }),
    /links to docs\/page\.md, and package\.json names no/,
  );
  assert.equal(notesWithFullLinks("- A made-up fix.", { tag: "v1.2.3" }), "- A made-up fix.");

  // And the packer writes them that way.
  const repo = makeRepo(t, {
    ...FILES,
    "package.json": JSON.stringify({ name: "sample", version: "1.2.3", repository: { url: project.repositoryUrl } }),
    "CHANGELOG.md": CHANGELOG.replace("- A made-up fix.", "- A made-up fix, told on [the page](docs/page.md)."),
  });
  const { notes: packed } = packRelease({ root: repo.dir, tag: "v1.2.3", outDir: repo.out });
  assert.equal(packed, `### Fixed\n\n- A made-up fix, told on [the page](${at}/docs/page.md).`);
  assert.equal(fs.readFileSync(path.join(repo.out, "RELEASE-NOTES.md"), "utf8"), `${packed}\n`);
});

test("changelogSection refuses a version that is missing, undated or empty", () => {
  assert.throws(() => changelogSection(CHANGELOG, "9.9.9"), /no section "## \[9\.9\.9\]"/);
  assert.throws(() => changelogSection(CHANGELOG, "Unreleased"), /needs a release date/);
  assert.throws(
    () => changelogSection("## [1.0.0] - 2026-01-01\n\n## [0.9.0] - 2025-12-01\n\n- x\n", "1.0.0"),
    /is empty/,
  );
});

test("packRelease packs the mod folder, keys.json, RECIPE.md and LICENSE, and nothing else", (t) => {
  const { dir, write, out } = makeRepo(t);
  // Three kinds of file that sit in a working folder and must never ship.
  write("mods/sample-mod/ignored.d.ts", "// written by the app, ignored by git\n");
  write("mods/sample-mod/untracked.js", "// never added\n");
  write("mods/sample-mod/main.js", "export const answer = 'edited after the commit';\n");

  const result = packRelease({ root: dir, tag: "v1.2.3", outDir: out });

  assert.deepEqual(result.entries, [
    "sample-repo-v1.2.3/LICENSE",
    "sample-repo-v1.2.3/RECIPE.md",
    "sample-repo-v1.2.3/keys.json",
    "sample-repo-v1.2.3/mods/sample-mod/icons/dot.svg",
    "sample-repo-v1.2.3/mods/sample-mod/main.js",
  ]);
  const zip = fs.readFileSync(path.join(out, "sample-repo-v1.2.3.zip"));
  assert.deepEqual(
    zipEntries(zip).filter((name) => !name.endsWith("/")),
    result.entries,
  );
  assert.ok(zip.includes("export const answer = 42;"), "the committed file is stored as it was committed");
  assert.ok(!zip.includes("edited after the commit"), "an uncommitted edit must not ship");

  const sha256 = createHash("sha256").update(zip).digest("hex");
  assert.equal(result.sha256, sha256);
  assert.equal(fs.readFileSync(path.join(out, "SHA256SUMS"), "utf8"), `${sha256}  sample-repo-v1.2.3.zip\n`);
  assert.equal(fs.readFileSync(path.join(out, "RELEASE-NOTES.md"), "utf8"), "### Fixed\n\n- A made-up fix.\n");
});

test("packRelease gives the same bytes on a second run and in another time zone", (t) => {
  const { dir, out } = makeRepo(t);
  const first = packRelease({ root: dir, tag: "v1.2.3", outDir: out }).sha256;
  assert.equal(packRelease({ root: dir, tag: "v1.2.3", outDir: out }).sha256, first);

  for (const zone of ["Pacific/Kiritimati", "America/Los_Angeles"]) {
    const script = `const { packRelease } = await import(process.argv[1]);
      console.log(packRelease({ root: process.argv[2], tag: "v1.2.3", outDir: process.argv[3] }).sha256);`;
    const run = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        script,
        pathToFileURL(PACKER).href,
        dir,
        path.join(dir, `dist-${zone.replace("/", "-")}`),
      ],
      { encoding: "utf8", env: { ...process.env, TZ: zone } },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trim(), first, `packed under TZ=${zone}`);
  }
});

test("packRelease refuses a tag that is malformed or differs from package.json", (t) => {
  const { dir, out } = makeRepo(t);
  for (const tag of [undefined, "", "1.2.3", "v1.2", "v1.2.3-rc.1", "v1.2.3\n"]) {
    assert.throws(() => packRelease({ root: dir, tag, outDir: out }), /is not a release tag like v1\.2\.3/);
  }
  assert.throws(
    () => packRelease({ root: dir, tag: "v1.2.4", outDir: out }),
    /does not match package\.json, which says 1\.2\.3/,
  );
  assert.ok(!fs.existsSync(out), "a refused release writes nothing");
});

test("packRelease refuses a tag that points at another commit", (t) => {
  const { dir, git, write, out } = makeRepo(t);
  git("tag", "v1.2.3");
  assert.equal(packRelease({ root: dir, tag: "v1.2.3", outDir: out }).entries.length, 5);

  write("RECIPE.md", "# Recipe, changed after the tag\n");
  git("commit", "--quiet", "--all", "--message", "second");
  assert.throws(
    () => packRelease({ root: dir, tag: "v1.2.3", outDir: out }),
    /Tag v1\.2\.3 points at [0-9a-f]{12}, but HEAD is/,
  );
});

test("packRelease refuses a commit that lacks one of the four parts", (t) => {
  for (const missing of ["LICENSE", "RECIPE.md", "keys.json", "mods/sample-mod/main.js"]) {
    const files = Object.fromEntries(
      Object.entries(FILES).filter(([name]) => name !== missing && name !== "mods/sample-mod/icons/dot.svg"),
    );
    const { dir, out } = makeRepo(t, files);
    const part = missing.startsWith("mods/") ? "mods/sample-mod" : missing;
    assert.throws(
      () => packRelease({ root: dir, tag: "v1.2.3", outDir: out }),
      (err) => err.message.includes(part),
      `without ${missing}`,
    );
  }
});

test("pack-release from the command line exits 1 with the reason on a bad tag or bad arguments", () => {
  const bad = spawnSync(process.execPath, [PACKER, "release-one"], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /is not a release tag like v1\.2\.3/);

  const usage = spawnSync(process.execPath, [PACKER, "v1.2.3", "--into", "somewhere"], { encoding: "utf8" });
  assert.equal(usage.status, 1);
  assert.match(usage.stderr, /^Usage: /);
});
