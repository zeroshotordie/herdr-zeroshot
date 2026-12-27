// Turns the files in tests/fixtures into test cases, whatever their shape:
//   *.jsonl  one JSON object per line
//   *.mjs    every exported array of strings or objects, exports taken in name order (for values
//            that must be put together at load time, such as made-up secrets a scanner would flag
//            if written out whole)
// A case is { fixture, name, text, raw }: `text` is the input (the string itself, or an object's
// `text` field, null when it has none) and `raw` is the item as written.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT } from "./helpers.mjs";

export const FIXTURES_DIR = path.join(REPO_ROOT, "tests", "fixtures");

function toCase(fixture, raw, index) {
  const text = typeof raw === "string" ? raw : typeof raw?.text === "string" ? raw.text : null;
  return { fixture, name: `${fixture}#${raw?.id ?? index + 1}`, text, raw };
}

export function parseJsonl(content, fixture) {
  const cases = [];
  content.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    let raw;
    try {
      raw = JSON.parse(line);
    } catch (err) {
      throw new Error(`${fixture}:${index + 1} is not valid JSON: ${err.message}`);
    }
    cases.push(toCase(fixture, raw, cases.length));
  });
  return cases;
}

/** Cases from one fixture file, given by its name inside the fixtures folder. */
export async function loadFixture(fixture, dir = FIXTURES_DIR) {
  const full = path.join(dir, fixture);
  if (fixture.endsWith(".jsonl")) return parseJsonl(fs.readFileSync(full, "utf8"), fixture);
  if (fixture.endsWith(".mjs")) {
    const exported = await import(pathToFileURL(full).href);
    return Object.values(exported)
      .filter(Array.isArray)
      .flat()
      .map((raw, index) => toCase(fixture, raw, index));
  }
  throw new Error(`${fixture}: a fixture is a .jsonl or a .mjs file`);
}

/** Cases from every fixture file in the folder, in file-name order. */
export async function loadAllFixtures(dir = FIXTURES_DIR) {
  if (!fs.existsSync(dir)) return [];
  const names = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".jsonl") || name.endsWith(".mjs"))
    .sort();
  return (await Promise.all(names.map((name) => loadFixture(name, dir)))).flat();
}
