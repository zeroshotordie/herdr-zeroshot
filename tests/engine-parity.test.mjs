// The preload that makes Node behave like Herdr's engine (tests/engine/parity.mjs), proven on a
// throwaway mod folder: the same code is asked the same questions from inside a mods/<name>/ folder
// and from outside it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const limits = JSON.parse(fs.readFileSync(path.join(HERE, "engine", "limits.json"), "utf8"));
const NOT_NODES_BUFFER = `THROWS Error: \`Buffer\` in Herdr's engine is not the one Node has: ${limits.differentGlobals.Buffer}`;

test("the parity preload makes Node fail a mod file where the engine would, and nobody else", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "engine-parity-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const probes = `
    const attempt = (run) => { try { return run(); } catch (err) { return "THROWS " + err.constructor.name + ": " + err.message; } };
    export const answers = () => ({
      typeofIntl: typeof Intl,
      typeofTextEncoder: typeof TextEncoder,
      typeofStructuredClone: typeof globalThis.structuredClone,
      typeofSetTimeout: typeof setTimeout,
      callSetTimeout: attempt(() => { clearTimeout(setTimeout(() => {}, 1)); return "ran"; }),
      callGlobalThisSetInterval: attempt(() => { clearInterval(globalThis.setInterval(() => {}, 1000)); return "ran"; }),
      newFunction: attempt(() => new Function("return 3")()),
      functionIsStillAFunction: (() => {}) instanceof Function,
      regexpVFlag: attempt(() => new RegExp("[a]", "v").flags),
      regexpModifier: attempt(() => RegExp("(?i:a)").source),
      regexpPlain: attempt(() => new RegExp("(?<x>a)", "u").exec("a").groups.x),
      regexpIsStillRegExp: /a/ instanceof RegExp,
      inheritedKeyOnPlainObject: attempt(() => { const o = {}; o.constructor = 1; return "set"; }),
      inheritedKeyFromOutside: attempt(() => { const o = {}; for (const key of ["a", "toString"]) o[key] = 1; return "set"; }),
      inheritedKeyOnNullObject: attempt(() => { const o = Object.create(null); o.toString = 1; return "set"; }),
      inheritedKeyInMap: attempt(() => new Map([["constructor", 1]]).get("constructor")),
      arrayPrototype: attempt(() => { Array.prototype.last = 1; return "set"; }),
      typeofBuffer: typeof Buffer,
      bufferFrom: attempt(() => Buffer.from("abc").includes("c")),
      bufferByteLength: attempt(() => globalThis.Buffer.byteLength("\u00e9")),
      bufferIsBuffer: attempt(() => Buffer.isBuffer(new Uint8Array(1))),
    });`;
  fs.mkdirSync(path.join(dir, "mods", "sample"), { recursive: true });
  fs.writeFileSync(path.join(dir, "mods", "sample", "probe.js"), probes);
  fs.writeFileSync(path.join(dir, "outside.mjs"), probes);
  fs.writeFileSync(
    path.join(dir, "run.mjs"),
    `import { answers as mod } from "./mods/sample/probe.js";
     import { answers as outside } from "./outside.mjs";
     console.log(JSON.stringify({ mod: mod(), outside: outside() }));`,
  );
  const parity = pathToFileURL(path.join(HERE, "engine", "parity.mjs")).href;
  const run = spawnSync(process.execPath, ["--import", parity, path.join(dir, "run.mjs")], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const { mod, outside } = JSON.parse(run.stdout);

  assert.deepEqual(mod, {
    typeofIntl: "undefined",
    typeofTextEncoder: "undefined",
    typeofStructuredClone: "undefined",
    typeofSetTimeout: "function",
    callSetTimeout: "THROWS Error: `setTimeout` is not available in Herdr's engine: use cx.timer.after(ms, callback)",
    callGlobalThisSetInterval:
      "THROWS Error: `setInterval` is not available in Herdr's engine: use cx.timer.every(ms, callback)",
    newFunction: "THROWS Error: `Function` is not available in Herdr's engine: the engine runs no code from text",
    functionIsStillAFunction: true,
    regexpVFlag:
      "THROWS SyntaxError: Invalid regular expression in Herdr's engine: the v flag is a syntax error: use the u flag",
    regexpModifier:
      "THROWS SyntaxError: Invalid regular expression in Herdr's engine: groups like (?i:x) are a syntax error: put the flag on the whole pattern",
    regexpPlain: "a",
    regexpIsStillRegExp: true,
    inheritedKeyOnPlainObject:
      "THROWS TypeError: Cannot assign to read only property 'constructor' of object '#<Object>'",
    inheritedKeyFromOutside: "THROWS TypeError: Cannot assign to read only property 'toString' of object '#<Object>'",
    inheritedKeyOnNullObject: "set",
    inheritedKeyInMap: 1,
    arrayPrototype: "THROWS TypeError: Cannot add property last, object is not extensible",
    typeofBuffer: "function",
    bufferFrom: NOT_NODES_BUFFER,
    bufferByteLength: NOT_NODES_BUFFER,
    bufferIsBuffer: NOT_NODES_BUFFER,
  });
  // Tests and Node keep every global. The frozen prototypes are the one thing no caller escapes.
  // Node 22 has no inline modifiers of its own, so there the answer is Node's error, not the engine's.
  assert.doesNotMatch(outside.regexpModifier, /Herdr's engine/);
  assert.deepEqual(outside, {
    ...mod,
    typeofIntl: "object",
    typeofTextEncoder: "function",
    typeofStructuredClone: "function",
    callSetTimeout: "ran",
    callGlobalThisSetInterval: "ran",
    newFunction: 3,
    regexpVFlag: "v",
    regexpModifier: outside.regexpModifier,
    bufferFrom: true,
    bufferByteLength: 2,
    bufferIsBuffer: false,
  });
});
