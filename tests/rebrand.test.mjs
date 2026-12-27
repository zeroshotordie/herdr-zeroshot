import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { checkConsistency, renameMod, validateSlug } from "../scripts/rebrand.mjs";
import { REPO_ROOT, readBrand } from "./helpers.mjs";

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else fs.copyFileSync(from, to);
  }
}

test("current repo passes brand consistency check with zero drift", () => {
  const errors = checkConsistency(REPO_ROOT);
  assert.deepEqual(errors, []);
});

test("validateSlug rejects invalid slugs and Herdr shipped mod collisions", () => {
  assert.throws(() => validateSlug("files"));
  assert.throws(() => validateSlug("tabs"));
  assert.throws(() => validateSlug("menu"));
  assert.throws(() => validateSlug("Bad_Slug"));
  assert.throws(() => validateSlug("1invalid"));
  assert.doesNotThrow(() => validateSlug("quickdraw"));
  assert.doesNotThrow(() => validateSlug("zeroshot"));
});

test("scripts/rebrand.mjs swaps entire mod namespace cleanly in one atomic step", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-rename-test-"));
  try {
    copyTree(REPO_ROOT, tmp);
    const beforeBrand = readBrand(tmp);
    const targetSlug = beforeBrand.slug === "quickdraw" ? "primer" : "quickdraw";
    const targetName = targetSlug === "quickdraw" ? "Quickdraw" : "Primer";

    const res = renameMod({
      root: tmp,
      slug: targetSlug,
      name: targetName,
      tagline: "Draw the right coding agent in one shot.",
    });

    assert.equal(res.dryRun, false);
    assert.equal(fs.existsSync(path.join(tmp, "mods", beforeBrand.slug)), false);
    assert.equal(fs.existsSync(path.join(tmp, "mods", targetSlug, "main.js")), true);
    assert.deepEqual(checkConsistency(tmp), []);

    // Verify zero stale slug or name tokens in manifests and docs (while keeping publisher domain intact).
    const oldSlugRe = new RegExp(
      `(?<![A-Za-z0-9_-])${beforeBrand.slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_-])`,
    );
    const oldNameRe = new RegExp(
      `(?<![A-Za-z0-9])${beforeBrand.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`,
    );
    for (const rel of [
      "brand.json",
      "keys.json",
      "package.json",
      "README.md",
      "RECIPE.md",
      "SECURITY.md",
      "docs/reference.md",
      `mods/${targetSlug}/mod.json`,
      `mods/${targetSlug}/brand.js`,
    ]) {
      const text = fs.readFileSync(path.join(tmp, rel), "utf8");
      assert.equal(oldSlugRe.test(text), false, `${rel} still contains old slug token "${beforeBrand.slug}"`);
      assert.equal(oldNameRe.test(text), false, `${rel} still contains old name token "${beforeBrand.name}"`);
    }
    // Publisher domain must never be corrupted during a mod rebrand.
    assert.equal(
      fs.readFileSync(path.join(tmp, "README.md"), "utf8").includes("325787040+zeroshotordie@users.noreply.github.com"),
      true,
    );

    // Dynamically import renamed brand.js + channel.js to prove runtime keys swapped cleanly.
    const brandMod = await import(pathToFileURL(path.join(tmp, "mods", targetSlug, "brand.js")).href);
    const chanMod = await import(pathToFileURL(path.join(tmp, "mods", targetSlug, "channel.js")).href);
    assert.equal(brandMod.MOD_SLUG, targetSlug);
    assert.equal(brandMod.DISPLAY_NAME, targetName);
    assert.equal(brandMod.OPEN_ACTION, `mod.open:${targetSlug}`);
    assert.equal(brandMod.modIcon("spark"), `mods/${targetSlug}/icons/spark.svg`);
    assert.equal(chanMod.REQUEST_KEY, `${targetSlug}.request.v1`);

    // If herdr-app is available locally, prove the renamed mod passes `herdr-app check` too!
    try {
      const out = execFileSync("herdr-app", ["check", path.join(tmp, "mods", targetSlug)], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      assert.match(out, /check passed/i);
    } catch (err) {
      if (err?.code !== "ENOENT") throw err;
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
