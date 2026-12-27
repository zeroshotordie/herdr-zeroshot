// Herdr runs the mod in its own JavaScript engine, and CI has no Herdr. These tests keep the mod
// inside what that engine has, as listed in tests/engine/limits.json: a scan of the mod's source,
// and the lint rule's copy of the list.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkLimits } from "./engine/mod/checks/facts.js";
import { bannedGlobals, regexProblems, scanMod, scanSource, tokenize } from "./engine/scan.mjs";
import { modDir, REPO_ROOT } from "./helpers.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const limits = JSON.parse(fs.readFileSync(path.join(HERE, "engine", "limits.json"), "utf8"));
const uses = (source) => scanSource(source, limits).map((finding) => finding.use);

test("tokenize tells code from comments, strings, templates and regular expressions", () => {
  const kinds = (source) => tokenize(source).map((token) => `${token.type}:${token.text}`);
  assert.deepEqual(kinds("a /* Intl */ = 1 // eval\n"), ["name:a", "punct:=", "number:1"]);
  assert.deepEqual(kinds(`x = "it's // not a comment" + 'a "b" \\' c'`), [
    "name:x",
    "punct:=",
    `string:"it's // not a comment"`,
    "punct:+",
    `string:'a "b" \\' c'`,
  ]);
  assert.deepEqual(kinds("a = b / c / d"), ["name:a", "punct:=", "name:b", "punct:/", "name:c", "punct:/", "name:d"]);
  assert.deepEqual(kinds("a = /[/\\]]+\\//gi.test(b)").slice(2, 3), ["regex:/[/\\]]+\\//gi"]);
  assert.deepEqual(
    kinds("return /x/.test(y) ? (a) / 2 : [1] / 3").filter((kind) => kind.startsWith("regex")),
    ["regex:/x/"],
  );
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the template is the text under test
  assert.deepEqual(kinds("`a ${b ? `c ${d} e` : { f: 1 }.f} // g` + h"), [
    "template:`a ${",
    "name:b",
    "punct:?",
    "template:`c ${",
    "name:d",
    "template:} e`",
    "punct::",
    "punct:{",
    "name:f",
    "punct::",
    "number:1",
    "punct:}",
    "punct:.",
    "name:f",
    "template:} // g`",
    "punct:+",
    "name:h",
  ]);
  assert.deepEqual(kinds("a?.b ?? c ? .5 : [...d]"), [
    "name:a",
    "punct:?.",
    "name:b",
    "punct:?",
    "punct:?",
    "name:c",
    "punct:?",
    "number:.5",
    "punct::",
    "punct:[",
    "punct:...",
    "name:d",
    "punct:]",
  ]);
});

test("tokenize loses no code in the mod's own files", () => {
  // Every character of a file is in a token, in white space or in a comment: joined back together
  // with the gaps, the tokens are the file. A token that swallowed too much would break the count
  // of brackets, which must balance in every file.
  for (const file of fs.readdirSync(modDir()).filter((name) => name.endsWith(".js"))) {
    const source = fs.readFileSync(path.join(modDir(), file), "utf8");
    const tokens = tokenize(source);
    let end = 0;
    for (const token of tokens) {
      assert.equal(source.slice(token.index, token.index + token.text.length), token.text, file);
      assert.match(
        source.slice(end, token.index),
        /^(\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*$/,
        `${file}: skipped code before ${token.index}`,
      );
      end = token.index + token.text.length;
    }
    const count = (text) => tokens.filter((token) => token.type === "punct" && token.text === text).length;
    assert.equal(count("("), count(")"), `${file}: round brackets`);
    assert.equal(count("["), count("]"), `${file}: square brackets`);
    const templateOpens = tokens.filter((token) => token.type === "template" && token.text.endsWith("${")).length;
    const templateCloses = tokens.filter((token) => token.type === "template" && token.text.startsWith("}")).length;
    assert.equal(templateOpens, templateCloses, `${file}: template holes`);
    assert.equal(count("{"), count("}"), `${file}: curly brackets`);
  }
});

test("regexProblems names what the engine's regular expressions reject, and only that", () => {
  assert.deepEqual(regexProblems("[\\p{L}--[a-z]]", "v"), ["vFlag"]);
  assert.deepEqual(regexProblems("(?i:a)b"), ["inlineModifiers"]);
  assert.deepEqual(regexProblems("(?-i:a)b", "i"), ["inlineModifiers"]);
  assert.deepEqual(regexProblems("(?<year>\\d{4})|(?<year>\\d{2})"), ["duplicateGroupNames"]);
  // Probed as working in the engine: lookbehind, named groups, Unicode classes, the d, s, u and y flags.
  for (const [pattern, flags] of [
    ["(?:a)(?=b)(?!c)(?<=d)(?<!e)(?<one>f)(?<two>g)\\k<one>", "dgimsuy"],
    ["\\p{L}\\p{sc=Han}\\p{Extended_Pictographic}", "u"],
    ["[(?i:](?<a>x)\\(?<a>", ""],
  ]) {
    assert.deepEqual(regexProblems(pattern, flags), [], pattern);
  }
});

test("scanSource flags a missing or throwing global however the code reaches it", () => {
  assert.deepEqual(uses("const f = new Intl.DateTimeFormat();"), ["Intl"]);
  assert.deepEqual(uses("if (typeof structuredClone === 'function') structuredClone(x);"), [
    "structuredClone",
    "structuredClone",
  ]);
  assert.deepEqual(uses("const t = setTimeout(() => {}, 5); clearTimeout(t);"), ["setTimeout", "clearTimeout"]);
  assert.deepEqual(uses("if (typeof globalThis.setTimeout === 'function') globalThis.setTimeout(run, 5);"), [
    "setTimeout",
    "setTimeout",
  ]);
  assert.deepEqual(uses("const run = new Function('return 1'); eval('2'); require('node:fs');"), [
    "Function",
    "eval",
    "require",
  ]);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the template is the text under test
  assert.deepEqual(uses("const text = `${new TextDecoder().decode(bytes)}`;"), ["TextDecoder"]);
});

test("scanSource flags every use of a global the engine has in another form than Node", () => {
  assert.deepEqual(
    uses("const n = Buffer.byteLength(text); if (typeof Buffer === 'function') globalThis.Buffer.from(n);"),
    ["Buffer", "Buffer", "Buffer"],
  );
  assert.deepEqual(uses("const found = Buffer.from(text).includes(text.slice(0, 1));"), ["Buffer"]);
  const [finding] = scanSource("const bytes = Buffer.from(text);", limits);
  assert.equal(finding.why, `Buffer in Herdr's engine is not the one Node has: ${limits.differentGlobals.Buffer}.`);
});

test("scanSource flags the methods, object members and regular expressions that differ", () => {
  assert.deepEqual(uses("names.sort((a, b) => a.localeCompare(b));"), ["localeCompare"]);
  assert.deepEqual(uses("const s = n.toLocaleString() + d?.toLocaleDateString('en');"), [
    "toLocaleString",
    "toLocaleDateString",
  ]);
  assert.deepEqual(uses("const home = process.env.HOME; console.table(rows); process.platform; console.warn(1);"), [
    "process.env",
    "console.table",
  ]);
  assert.deepEqual(uses("const here = import.meta.url;"), ["import.meta.url"]);
  assert.deepEqual(uses("const a = /[\\p{L}--[a-z]]/v, b = /(?i:x)y/, c = /(?<n>a)|(?<n>b)/;"), [
    "vFlag",
    "inlineModifiers",
    "duplicateGroupNames",
  ]);
});

test("scanSource reports the line and a reason a person can act on", () => {
  const [finding] = scanSource("const ok = 1;\n\nconst clone = structuredClone(ok);\n", limits);
  assert.deepEqual(finding, {
    use: "structuredClone",
    line: 3,
    why: "Herdr's engine has no structuredClone: copy with spread, or JSON.parse(JSON.stringify(value)) for plain data.",
  });
});

test("scanSource leaves alone text, comments, property names and the file's own names", () => {
  for (const source of [
    "// setTimeout and Intl are not in the engine\n/* eval(x) */",
    "const prompt = 'does this require Intl or eval?' + \"structuredClone\" + `setTimeout`;",
    "const o = { global: 1, eval: 2 }; o.global = o.eval; o.Request = o?.navigator;",
    "import { window, document as page } from 'herdr'; window().visible; page;",
    "const self = this; function Event() {} class Request {} let global; new Event(); new Request(); self; global;",
    "const re = /setTimeout|Intl|(?:a)(?<x>b)/u; a = b / Intl_ / c;",
    "process.platform; process.arch; console.log(1); x.process.env; my.console.table();",
    "a.b.localeCompareTo(c); d.toLocale;",
  ]) {
    assert.deepEqual(uses(source), [], source);
  }
});

test("the mod uses nothing Herdr's engine lacks", () => {
  const found = Object.entries(scanMod(modDir(), limits)).flatMap(([file, findings]) =>
    findings.map((finding) => `${file}:${finding.line}  ${finding.why}`),
  );
  assert.deepEqual(found, []);
});

test("the lint rule bans the same globals as limits.json", () => {
  const jsonc = fs.readFileSync(path.join(REPO_ROOT, "biome.jsonc"), "utf8");
  const config = JSON.parse(jsonc.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*/g, (_, text) => text ?? ""));
  const rules = config.overrides.filter((entry) => entry.linter?.rules?.style?.noRestrictedGlobals);
  assert.equal(rules.length, 1);
  assert.deepEqual(rules[0].includes, ["mods/**"]);
  const rule = rules[0].linter.rules.style.noRestrictedGlobals;
  assert.equal(rule.level, "error");
  const expected = bannedGlobals(limits);
  assert.deepEqual(
    rule.options.deniedGlobals,
    expected,
    `biome.jsonc must carry this block as "deniedGlobals":\n${JSON.stringify(expected, null, 2)}`,
  );
});

test("limits.json lists each global once and records how it was read", () => {
  const listed = ["missingGlobals", "throwingGlobals", "differentGlobals"].flatMap((kind) => Object.keys(limits[kind]));
  assert.deepEqual(
    listed.filter((name, k) => listed.indexOf(name) !== k),
    [],
  );
  assert.deepEqual(listed.sort(), Object.keys(bannedGlobals(limits)).sort());
  assert.match(limits.engine, /\d+\.\d+\.\d+/);
  assert.match(limits.probed, /^\d{4}-\d{2}-\d{2}$/);
});

test("no advice in limits.json sends the reader to a global the same file bans", () => {
  const banned = Object.keys(bannedGlobals(limits));
  const advice = Object.entries(limits).flatMap(([kind, entries]) =>
    typeof entries === "string"
      ? []
      : Object.entries(entries).map(([name, hint]) => ({ where: `${kind}.${name}`, hint: String(hint) })),
  );
  assert.ok(advice.length > banned.length, `only ${advice.length} entries read`);
  const sent = advice.flatMap(({ where, hint }) =>
    banned.filter((name) => new RegExp(`(?<![\\w.])${name}(?!\\w)`).test(hint)).map((name) => `${where} names ${name}`),
  );
  assert.deepEqual(sent, []);
});

test("every entry of limits.json that needs a probe of its own has one", () => {
  // The kinds left out are read by one rule each, and that rule calls setInterval for real in Node.
  // Run here, most of the rest is untrue: only the lines about a probe that is missing count.
  const probedByName = { ...limits, missingGlobals: {}, throwingGlobals: {}, limitedObjects: {}, frozenPrototypes: {} };
  assert.deepEqual(
    checkLimits(probedByName, undefined).filter((line) => line.startsWith("no check is written")),
    [],
  );
});
