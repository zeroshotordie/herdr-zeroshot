#!/usr/bin/env node
// Packs a release from a commit: the mod folder, keys.json, RECIPE.md and LICENSE in one zip,
// plus SHA256SUMS and the release notes cut from CHANGELOG.md, their links written out in full.
//
// Usage: node scripts/pack-release.mjs <tag> [--out <dir>]     (tag like v1.2.3; packs HEAD)
//
// The zip is written by `git archive` from the commit, never from the working folder, so files
// git ignores or does not track cannot get in. It is stored uncompressed with UTC timestamps, so
// the bytes do not depend on the packing machine's time zone or compression library: anyone can
// pack the tagged commit again and compare the checksum.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// A caller's GIT_DIR (a hook, another tool) would point every command at the wrong repository.
const ENV = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY)$/.test(key),
  ),
);

function git(root, args, { binary = false, check = true } = {}) {
  const run = spawnSync("git", args, {
    cwd: root,
    // git archive stamps zip entries with the commit time in the local zone.
    env: { ...ENV, TZ: "UTC" },
    encoding: binary ? "buffer" : "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (check && run.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${String(run.stderr).trim()}`);
  return check ? run.stdout : run;
}

/** The body of one version's section in a Keep a Changelog file; throws when it is not releasable. */
export function changelogSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start === -1) throw new Error(`CHANGELOG.md has no section "## [${version}]".`);
  if (!/^## \[[^\]]+\] - \d{4}-\d{2}-\d{2}$/.test(lines[start])) {
    throw new Error(`CHANGELOG.md: "${lines[start]}" needs a release date, as in "## [${version}] - 2026-01-31".`);
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^## \[/.test(line) || /^\[[^\]]+\]: /.test(line));
  const body = (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
  if (!body) throw new Error(`CHANGELOG.md: the section for ${version} is empty.`);
  return body;
}

/**
 * The notes as they must read away from the repository. On the release page, in the mail about a
 * release and in its feed, a link like (docs/page.md) has no folder to be read against. So each
 * link to a file of the repository is written out in full, at the tag being released.
 */
export function notesWithFullLinks(notes, { repositoryUrl, tag }) {
  const web = /^(?:git\+)?(https:\/\/.+?)(?:\.git)?$/.exec(repositoryUrl ?? "")?.[1];
  // Left as they are: a link with a scheme, one inside the page (#), one from the site's root (/).
  return notes.replace(/\]\((?![a-z][a-z0-9+.-]*:|[#/])(?:\.\/)?([^)\s]+)\)/gi, (_link, target) => {
    if (!web) {
      throw new Error(`CHANGELOG.md links to ${target}, and package.json names no https repository to find it in.`);
    }
    return `](${web}/blob/${tag}/${target})`;
  });
}

/** File names in a zip, read from its central directory. */
export function zipEntries(zip) {
  const names = [];
  for (
    let at = zip.indexOf("PK\u0001\u0002", 0, "latin1");
    at !== -1;
    at = zip.indexOf("PK\u0001\u0002", at + 46, "latin1")
  ) {
    const nameLength = zip.readUInt16LE(at + 28);
    names.push(zip.toString("utf8", at + 46, at + 46 + nameLength));
  }
  return names;
}

/**
 * Packs HEAD of the repository at `root` for release `tag` into `outDir`.
 * @returns {{ archive: string, sha256: string, entries: string[], notes: string }}
 */
export function packRelease({ root = DEFAULT_ROOT, tag, outDir = path.join(root, "dist") }) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? "")) throw new Error(`"${tag}" is not a release tag like v1.2.3.`);
  const version = tag.slice(1);

  const show = (file) => git(root, ["show", `HEAD:${file}`]);
  const pkg = JSON.parse(show("package.json"));
  if (pkg.version !== version) {
    throw new Error(`Tag ${tag} does not match package.json, which says ${pkg.version}.`);
  }
  const notes = notesWithFullLinks(changelogSection(show("CHANGELOG.md"), version), {
    repositoryUrl: pkg.repository?.url,
    tag,
  });

  const head = git(root, ["rev-parse", "HEAD"]).trim();
  const tagged = git(root, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`], { check: false });
  if (tagged.status === 0 && tagged.stdout.trim() !== head) {
    throw new Error(`Tag ${tag} points at ${tagged.stdout.trim().slice(0, 12)}, but HEAD is ${head.slice(0, 12)}.`);
  }

  const brand = JSON.parse(show("brand.json"));
  const name = `${brand.repo}-${tag}`;
  const paths = [`mods/${brand.slug}`, "keys.json", "RECIPE.md", "LICENSE"];
  const zip = git(root, ["archive", "--format=zip", "-0", `--prefix=${name}/`, "HEAD", "--", ...paths], {
    binary: true,
  });

  const entries = zipEntries(zip).filter((entry) => !entry.endsWith("/"));
  const stray = entries.filter(
    (entry) => !paths.some((p) => entry === `${name}/${p}` || entry.startsWith(`${name}/${p}/`)),
  );
  if (stray.length) throw new Error(`Unexpected files in the archive: ${stray.join(", ")}`);
  for (const p of paths) {
    if (!entries.some((entry) => entry === `${name}/${p}` || entry.startsWith(`${name}/${p}/`))) {
      throw new Error(`${p} is missing from the commit, so it is missing from the archive.`);
    }
  }

  const archive = `${name}.zip`;
  const sha256 = createHash("sha256").update(zip).digest("hex");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, archive), zip);
  fs.writeFileSync(path.join(outDir, "SHA256SUMS"), `${sha256}  ${archive}\n`);
  fs.writeFileSync(path.join(outDir, "RELEASE-NOTES.md"), `${notes}\n`);
  return { archive, sha256, entries, notes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tag, flag, out] = process.argv.slice(2);
  try {
    if (flag !== undefined && (flag !== "--out" || !out))
      throw new Error("Usage: node scripts/pack-release.mjs <tag> [--out <dir>]");
    const outDir = out ? path.resolve(out) : undefined;
    const result = packRelease({ tag, ...(outDir ? { outDir } : {}) });
    for (const entry of result.entries) console.log(entry);
    console.log(`\n${result.entries.length} files`);
    console.log(`${result.sha256}  ${result.archive}`);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
