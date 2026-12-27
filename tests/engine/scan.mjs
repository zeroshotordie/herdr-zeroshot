// Finds uses of JavaScript that Node accepts and Herdr's engine does not, by reading the source.
// What counts is listed in limits.json. No parser is installed for the test suite, so this file
// carries a small tokenizer: enough to tell code from comments, strings and regular expressions.

import fs from "node:fs";
import path from "node:path";

// A "/" after one of these words starts a regular expression, not a division.
const WORDS_BEFORE_REGEX = new Set(
  "return typeof instanceof in of new delete void throw case do else yield await".split(" "),
);
const DECLARING_WORDS = new Set(["const", "let", "var", "function", "class"]);
const GLOBAL_OBJECTS = new Set(["globalThis", "window"]);

/**
 * Splits JavaScript source into tokens. Comments are dropped; a string or a template's text is
 * one token, and the code inside a template's ${...} is tokenized like any other code.
 * @returns {{ type: "name" | "number" | "string" | "template" | "regex" | "punct", text: string, index: number }[]}
 */
export function tokenize(source) {
  const tokens = [];
  const templateDepths = [];
  let depth = 0;
  let i = 0;
  const push = (type, start) => tokens.push({ type, text: source.slice(start, i), index: start });

  const regexMayStart = () => {
    const last = tokens.at(-1);
    if (!last) return true;
    if (last.type === "name") return WORDS_BEFORE_REGEX.has(last.text);
    if (last.type !== "punct") return false;
    return last.text !== ")" && last.text !== "]" && last.text !== "}";
  };
  // Reads template text from i up to the closing backtick or the next "${".
  const templateText = (start) => {
    while (i < source.length) {
      if (source[i] === "\\") i += 2;
      else if (source[i] === "`") {
        i += 1;
        push("template", start);
        return;
      } else if (source.startsWith("${", i)) {
        i += 2;
        push("template", start);
        templateDepths.push(depth);
        return;
      } else i += 1;
    }
    push("template", start);
  };
  const regexEnd = () => {
    let j = i + 1;
    let inClass = false;
    for (; j < source.length; j += 1) {
      const c = source[j];
      if (c === "\n") return -1;
      if (c === "\\") j += 1;
      else if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) break;
    }
    if (j >= source.length) return -1;
    j += 1;
    while (/[a-z]/i.test(source[j] ?? "")) j += 1;
    return j;
  };

  while (i < source.length) {
    const c = source[i];
    const start = i;
    if (/\s/.test(c)) i += 1;
    else if (source.startsWith("//", i)) {
      const end = source.indexOf("\n", i);
      i = end === -1 ? source.length : end;
    } else if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
    } else if (c === '"' || c === "'") {
      i += 1;
      while (i < source.length && source[i] !== c && source[i] !== "\n") i += source[i] === "\\" ? 2 : 1;
      i += 1;
      push("string", start);
    } else if (c === "`") {
      i += 1;
      templateText(start);
    } else if (c === "}" && templateDepths.at(-1) === depth) {
      templateDepths.pop();
      i += 1;
      templateText(start);
    } else if (c === "/" && regexMayStart() && regexEnd() !== -1) {
      i = regexEnd();
      push("regex", start);
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(source[i + 1] ?? ""))) {
      while (/[\w.]/.test(source[i] ?? "")) i += 1;
      push("number", start);
    } else if (/[\p{ID_Start}$_#]/u.test(c)) {
      i += 1;
      while (/[\p{ID_Continue}$\u200c\u200d]/u.test(source[i] ?? "")) i += 1;
      push("name", start);
    } else {
      if (c === "{") depth += 1;
      if (c === "}") depth -= 1;
      if (source.startsWith("...", i)) i += 3;
      else if (source.startsWith("?.", i) && !/[0-9]/.test(source[i + 2] ?? "")) i += 2;
      else i += 1;
      push("punct", start);
    }
  }
  return tokens;
}

/** What the engine rejects in one regular expression, as keys of limits.unsupportedRegex. */
export function regexProblems(pattern, flags = "") {
  const problems = [];
  if (flags.includes("v")) problems.push("vFlag");
  // Escapes and character classes go first, so a "(" inside either is not read as a group.
  const bare = pattern.replace(/\\.|\[(?:\\.|[^\]\\])*\]/gs, "_");
  if ([...bare.matchAll(/\(\?([a-z]*(?:-[a-z]*)?):/gi)].some((group) => group[1] !== "")) {
    problems.push("inlineModifiers");
  }
  const names = [...bare.matchAll(/\(\?<([^=!>][^>]*)>/g)].map((group) => group[1]);
  if (new Set(names).size !== names.length) problems.push("duplicateGroupNames");
  return problems;
}

/** Each global name mod code may not use, with the reason: { name: why }. The lint rule gets the same list. */
export function bannedGlobals(limits) {
  const why = {};
  for (const [name, hint] of Object.entries(limits.missingGlobals)) {
    why[name] = `Herdr's engine has no ${name}${hint && `: ${hint}`}.`;
  }
  for (const [name, hint] of Object.entries(limits.throwingGlobals)) {
    why[name] = `${name} throws in Herdr's engine: ${hint}.`;
  }
  // Present, and wrong in ways no test in Node shows: the whole global is off limits, not a list of its parts.
  for (const [name, hint] of Object.entries(limits.differentGlobals)) {
    why[name] = `${name} in Herdr's engine is not the one Node has: ${hint}.`;
  }
  return why;
}

/**
 * Every use in `source` of something limits.json lists.
 * @returns {{ use: string, line: number, why: string }[]}
 */
export function scanSource(source, limits) {
  const tokens = tokenize(source);
  const findings = [];
  const lineOf = (index) => source.slice(0, index).split("\n").length;
  const add = (token, use, why) => findings.push({ use, line: lineOf(token.index), why });
  const isName = (token, text) => token?.type === "name" && (text === undefined || token.text === text);
  const isDot = (token) => token?.type === "punct" && (token.text === "." || token.text === "?.");

  // A name this file declares or imports is its own, whatever the engine calls its globals.
  const own = new Set();
  const inImportList = new Set();
  tokens.forEach((token, k) => {
    if (isName(token) && DECLARING_WORDS.has(token.text) && isName(tokens[k + 1])) own.add(tokens[k + 1].text);
    if (isName(token, "import") && !isDot(tokens[k + 1])) {
      for (let j = k + 1; j < tokens.length && !isName(tokens[j], "from") && tokens[j].type !== "string"; j += 1) {
        inImportList.add(tokens[j]);
        if (isName(tokens[j]) && !isName(tokens[j + 1], "as")) own.add(tokens[j].text);
      }
    }
  });
  const globals = bannedGlobals(limits);
  const banned = (name) => (Object.hasOwn(globals, name) ? globals[name] : undefined);

  tokens.forEach((token, k) => {
    if (token.type === "regex") {
      const [, pattern, flags] = /^\/(.*)\/([a-z]*)$/i.exec(token.text);
      for (const problem of regexProblems(pattern, flags)) add(token, problem, limits.unsupportedRegex[problem]);
      return;
    }
    if (token.type !== "name" || inImportList.has(token)) return;
    const [before, owner, beforeOwner] = [tokens[k - 1], tokens[k - 2], tokens[k - 3]];
    if (isDot(before)) {
      const ownerIsGlobal = isName(owner) && !isDot(beforeOwner) && !own.has(owner.text);
      if (Object.hasOwn(limits.differentMethods, token.text)) {
        add(token, token.text, `${token.text} ${limits.differentMethods[token.text]}`);
      } else if (ownerIsGlobal && GLOBAL_OBJECTS.has(owner.text) && banned(token.text)) {
        add(token, token.text, banned(token.text));
      } else if (ownerIsGlobal && Object.hasOwn(limits.limitedObjects, owner.text)) {
        const has = limits.limitedObjects[owner.text];
        if (!has.includes(token.text)) {
          add(token, `${owner.text}.${token.text}`, `the engine's ${owner.text} has only ${has.join(", ")}`);
        }
      } else if (isName(owner, "meta") && isDot(beforeOwner) && isName(tokens[k - 4], "import")) {
        const use = `import.meta.${token.text}`;
        if (Object.hasOwn(limits.undefinedValues, use)) {
          add(token, use, `${use} is undefined in the engine: ${limits.undefinedValues[use]}`);
        }
      }
      return;
    }
    const isKey = tokens[k + 1]?.text === ":" && (before?.text === "{" || before?.text === ",");
    if (!isKey && !own.has(token.text) && banned(token.text)) add(token, token.text, banned(token.text));
  });
  return findings;
}

/** Scans every .js file of a mod folder: { "file.js": findings } for the files that have any. */
export function scanMod(dir, limits) {
  const report = {};
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith(".js")) continue;
    const findings = scanSource(fs.readFileSync(path.join(dir, file), "utf8"), limits);
    if (findings.length) report[file] = findings;
  }
  return report;
}
