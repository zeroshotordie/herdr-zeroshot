#!/usr/bin/env node
// Lints .github/workflows with actionlint, the same way on a laptop and in CI: downloads one
// pinned release, checks it against the checksum below, and runs it. Dependabot cannot see this
// pin: to update, change VERSION and copy the new lines from the release's checksums file
// (https://github.com/rhysd/actionlint/releases).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const VERSION = "1.7.12";
const SHA256 = {
  darwin_amd64: "5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644",
  darwin_arm64: "aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f",
  linux_amd64: "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8",
  linux_arm64: "325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6",
};
// This actionlint release (March 2026) predates two things GitHub added later: `uses: $/...` for a
// workflow in the same repository (July 2026) and the `cache-mode` key (September 2026).
const IGNORE = ['unexpected key "cache-mode"', 'reusable workflow call "\\$/'];

const target = `${os.platform()}_${os.arch() === "x64" ? "amd64" : os.arch()}`;
if (!SHA256[target]) {
  console.error(`No pinned actionlint build for ${target}. Run this on Linux or macOS.`);
  process.exit(2);
}

const dir = path.join(os.tmpdir(), `actionlint-${VERSION}-${target}`);
const bin = path.join(dir, "actionlint");
if (!fs.existsSync(bin)) {
  const asset = `actionlint_${VERSION}_${target}.tar.gz`;
  const url = `https://github.com/rhysd/actionlint/releases/download/v${VERSION}/${asset}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  const archive = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(archive).digest("hex");
  if (digest !== SHA256[target]) {
    throw new Error(`Checksum mismatch for ${asset}: expected ${SHA256[target]}, got ${digest}`);
  }
  fs.mkdirSync(dir, { recursive: true });
  const tarball = path.join(dir, asset);
  fs.writeFileSync(tarball, archive);
  const untar = spawnSync("tar", ["-xzf", tarball, "-C", dir, "actionlint"], { stdio: "inherit" });
  if (untar.status !== 0) throw new Error("Could not unpack actionlint.");
}

const run = spawnSync(bin, [...IGNORE.flatMap((pattern) => ["-ignore", pattern]), ...process.argv.slice(2)], {
  stdio: "inherit",
});
process.exit(run.status ?? 2);
