import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { compare, countByFile, parseBiome, parseTsc } from "../scripts/ratchet.mjs";
import { modDir, REPO_ROOT } from "./helpers.mjs";

test("ratchet reads one finding per type error and keeps project-wide errors", () => {
  const findings = parseTsc(
    [
      "mods/demo/a.js(3,9): error TS7006: Parameter 'x' implicitly has an 'any' type.",
      "mods\\demo\\b.js(1,1): error TS2304: Cannot find name 'y'.",
      "  a continuation line that is not a finding",
      "error TS5083: Cannot read file 'jsconfig.json'.",
      "",
    ].join("\r\n"),
  );
  assert.deepEqual(
    findings.map((f) => f.file),
    ["mods/demo/a.js", "mods/demo/b.js", "(project)"],
  );
});

test("ratchet reads linter annotations and makes their paths relative", () => {
  const root = path.resolve("made-up-root");
  const inside = path.join(root, "mods", "demo", "a.js");
  const findings = parseBiome(
    [
      `::error title=format,file=${inside},line=1,endLine=1,col=1,endColumn=1::Formatter would have printed other content.`,
      `::notice title=lint/style/useTemplate,file=${inside},line=4,endLine=4,col=2,endColumn=9::Use a template literal.`,
      "ci ━━━━ a summary line, not a finding",
    ].join("\n"),
    root,
  );
  assert.deepEqual(countByFile(findings), { "mods/demo/a.js": 2 });
});

test("ratchet flags a file that got worse, a file that got better and a new file", () => {
  const baseline = { "a.js": 2, "b.js": 1, "gone.js": 3 };
  const current = { "a.js": 3, "b.js": 1, "new.js": 1 };
  assert.deepEqual(compare(current, baseline), {
    worse: ["a.js: 2 -> 3", "new.js: 0 -> 1"],
    better: ["gone.js: 3 -> 0"],
  });
  assert.deepEqual(compare(baseline, baseline), { worse: [], better: [] });
});

// The modules that hold the mod's rules and talk to nothing are fully typed. `--update` records
// whatever the checker says, so this is what keeps a finding in one of them from being recorded.
test("the recorded list holds no type finding for a module that holds the mod's rules", () => {
  const holdsRules = (file) => /(?:-core|^catalog|^router-local)\.js$/.test(path.basename(file));
  const { types } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "scripts", "ratchet-baseline.json"), "utf8"));

  assert.equal(fs.readdirSync(modDir()).filter(holdsRules).length >= 10, true);
  assert.deepEqual(Object.keys(types).filter(holdsRules), []);
});
