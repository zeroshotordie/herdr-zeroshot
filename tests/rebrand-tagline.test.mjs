// A rebrand must not leave the old name behind in the one-line description, which names the product.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { renameMod } from "../scripts/rebrand.mjs";
import { REPO_ROOT, readBrand } from "./helpers.mjs";

function copyOfRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rebrand-tagline-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(REPO_ROOT, dir, {
    recursive: true,
    filter: (from) => ![".git", "node_modules", "dist"].includes(path.basename(from)),
  });
  return dir;
}

test("the description names the product, so a rebrand has something to carry over", () => {
  const brand = readBrand();
  assert.ok(brand.tagline.includes(brand.name), `"${brand.tagline}" does not name ${brand.name}`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")).description, brand.tagline);
});

test("a rebrand without --tagline puts the new name into the description everywhere", (t) => {
  const dir = copyOfRepo(t);
  const before = readBrand(dir);
  renameMod({ root: dir, slug: "quickdraw", name: "Quickdraw" });

  const expected = before.tagline.replaceAll(before.name, "Quickdraw");
  assert.notEqual(expected, before.tagline);
  assert.equal(readBrand(dir).tagline, expected);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).description, expected);
  const brandJs = fs.readFileSync(path.join(dir, "mods", "quickdraw", "brand.js"), "utf8");
  assert.ok(brandJs.includes(JSON.stringify(expected)), "brand.js carries the new description");
  assert.ok(!brandJs.includes(before.name), `brand.js still says ${before.name}`);
});

test("a rebrand with --tagline uses that text as given", (t) => {
  const dir = copyOfRepo(t);
  renameMod({ root: dir, slug: "quickdraw", name: "Quickdraw", tagline: "Made-up words about ZeroShot." });
  assert.equal(readBrand(dir).tagline, "Made-up words about ZeroShot.");
});
