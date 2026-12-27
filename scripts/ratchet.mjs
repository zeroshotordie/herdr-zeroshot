#!/usr/bin/env node
// Holds the type checker and the linter to "exactly what is recorded" while the findings that
// predate them are being fixed: a file may never gain a finding, and a fix must be recorded so
// it cannot quietly come back. When scripts/ratchet-baseline.json holds no files, delete this
// script and call the two tools directly.
//
// Usage:
//   node scripts/ratchet.mjs types [--update]
//   node scripts/ratchet.mjs lint [--update]

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_PATH = path.join(ROOT, "scripts", "ratchet-baseline.json");

const toPosix = (file) => file.split(path.sep).join("/");

/** @returns {{ file: string, line: string }[]} one entry per type error */
export function parseTsc(output) {
  const findings = [];
  for (const line of output.split(/\r?\n/)) {
    const located = /^(.+?)\(\d+,\d+\): error TS\d+:/.exec(line);
    if (located) findings.push({ file: located[1].replaceAll("\\", "/"), line });
    else if (/^error TS\d+:/.test(line)) findings.push({ file: "(project)", line });
  }
  return findings;
}

/** @returns {{ file: string, line: string }[]} one entry per Biome annotation */
export function parseBiome(output, root = ROOT) {
  const findings = [];
  for (const line of output.split(/\r?\n/)) {
    const m = /^::(?:error|warning|notice) title=[^,]*,file=([^,]+),/.exec(line);
    if (m) findings.push({ file: toPosix(path.relative(root, path.resolve(root, m[1]))), line });
  }
  return findings;
}

/** @returns {Record<string, number>} findings per file, keys sorted */
export function countByFile(findings) {
  const counts = {};
  for (const { file } of findings) counts[file] = (counts[file] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** @returns {{ worse: string[], better: string[] }} files whose count moved, each as "file: was -> now" */
export function compare(current, baseline) {
  const worse = [];
  const better = [];
  for (const file of new Set([...Object.keys(current), ...Object.keys(baseline)])) {
    const now = current[file] ?? 0;
    const was = baseline[file] ?? 0;
    if (now > was) worse.push(`${file}: ${was} -> ${now}`);
    if (now < was) better.push(`${file}: ${was} -> ${now}`);
  }
  return { worse: worse.sort(), better: better.sort() };
}

const TOOLS = {
  types: {
    bin: "node_modules/typescript/bin/tsc",
    args: ["-p", "jsconfig.json", "--pretty", "false"],
    parse: parseTsc,
  },
  lint: {
    bin: "node_modules/@biomejs/biome/bin/biome",
    args: ["ci", "--reporter=github", "--max-diagnostics=none", "--colors=off", "."],
    parse: parseBiome,
  },
};

function main(argv) {
  const [name, ...flags] = argv;
  const tool = TOOLS[name];
  if (!tool || flags.some((f) => f !== "--update")) {
    console.error("Usage: node scripts/ratchet.mjs <types|lint> [--update]");
    return 2;
  }
  if (!fs.existsSync(path.join(ROOT, tool.bin))) {
    console.error(`${tool.bin} is missing. Run "npm ci" first.`);
    return 2;
  }

  const run = spawnSync(process.execPath, [tool.bin, ...tool.args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  const findings = tool.parse(run.stdout ?? "");
  // A tool that failed without one finding this script can read has broken, not passed.
  if (run.error || (run.status !== 0 && findings.length === 0)) {
    console.error(output || String(run.error));
    console.error(`${name}: the tool failed before reporting any finding.`);
    return 2;
  }

  const current = countByFile(findings);
  const all = fs.existsSync(BASELINE_PATH) ? JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8")) : {};
  const total = findings.length;

  if (flags.includes("--update")) {
    all[name] = current;
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(all, null, 2)}\n`);
    console.log(`${name}: recorded ${total} finding(s) in ${Object.keys(current).length} file(s).`);
    return 0;
  }

  const { worse, better } = compare(current, all[name] ?? {});
  if (worse.length) {
    const files = new Set(worse.map((row) => row.slice(0, row.lastIndexOf(": "))));
    for (const { file, line } of findings) if (files.has(file)) console.error(line);
    console.error(`\n${name}: new findings (recorded -> now):\n  ${worse.join("\n  ")}`);
    return 1;
  }
  if (better.length) {
    console.error(`${name}: fewer findings than recorded (recorded -> now):\n  ${better.join("\n  ")}`);
    console.error(`Record the improvement: npm run ${name === "types" ? "typecheck" : "lint"} -- --update`);
    return 1;
  }
  console.log(`${name}: ${total} recorded finding(s), nothing new.`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
