// Round 2, DATA owner (rewrite-core.js, jev*.js, history*.js, config*.js): behaviour that seeded
// bugs slipped through. Every test here passed on the code before the review's first fix. The ids in
// the test names are the seeded bugs each one catches (table in section 4 of round 2 of the review).
// D15, D16, D21, D23, D27: no assertion in this file depends on them.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { modDir, readBrand, fastSleep as sleep } from "./helpers.mjs";

// The mod imports the host module, which exists only inside the app. Load a private copy of the mod
// beside a stand-in host package so the real code runs under plain Node.
const HOST_KEY = "__round2DataPinsHost";
const HOST_STUB = `const host = () => globalThis.${HOST_KEY};
export const checking = () => false;
export const home = () => host().home;
export const appHome = () => host().appHome;
export const window = () => ({ platform: host().platform });
export const exec = (...args) => host().exec(...args);
export const run = (...args) => host().run(...args);
export const notify = (...args) => host().notify(...args);
export const readTextFile = (...args) => host().readTextFile(...args);
export const writeTextFile = (...args) => host().writeTextFile(...args);
`;
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-round2DataPins-"));
test.after(() => fs.rmSync(sandbox, { recursive: true, force: true }));
const modCopy = path.join(sandbox, "mods", readBrand().slug);
fs.mkdirSync(modCopy, { recursive: true });
for (const name of fs.readdirSync(modDir())) {
  if (name.endsWith(".js")) fs.copyFileSync(path.join(modDir(), name), path.join(modCopy, name));
}
const hostPkg = path.join(sandbox, "node_modules", "herdr");
fs.mkdirSync(hostPkg, { recursive: true });
fs.writeFileSync(
  path.join(hostPkg, "package.json"),
  JSON.stringify({ name: "herdr", type: "module", exports: "./index.js" }),
);
fs.writeFileSync(path.join(hostPkg, "index.js"), HOST_STUB);
const importCopy = (name) => import(pathToFileURL(path.join(modCopy, name)).href);
const config = await importCopy("config.js");
const history = await importCopy("history.js");
const historyCore = await importCopy("history-core.js");
const jev = await importCopy("jev.js");
const jevCore = await importCopy("jev-core.js");
const core = await importCopy("rewrite-core.js");

const HOME = "/home/sandbox-user";
const KEY_FILE = "TYPESAFE_API_KEY=ts_abc123456\n";
const MESSY =
  "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesn't break again";
const GOOD = {
  title: "Optimize checkout coupons",
  rewritten_prompt: "Profile coupon loading, fix mobile spacing, add tests.",
  workstreams: [],
};
const okReply = (structured = GOOD) => ({
  code: 0,
  stdout: JSON.stringify({ is_error: false, structured_output: structured }),
  stderr: "",
});
const TRANSLATORS = new Set(["claude", "agy", "codex", "pi"]);
const later = (fn) =>
  new Promise((resolve, reject) =>
    setImmediate(() => {
      try {
        resolve(fn());
      } catch (err) {
        reject(err);
      }
    }),
  );

/** In-memory host. A write is refused when the file changed since the caller read it, as on the real host. */
function installHost({
  translator = () => okReply(),
  envFile = null,
  shellProbe = { code: 1, stdout: "", stderr: "" },
  platform = "macos",
} = {}) {
  const files = new Map();
  if (envFile !== null) files.set(`${HOME}/.env`, envFile);
  const host = {
    home: HOME,
    appHome: `${HOME}/.config/herdr-app`,
    platform,
    files,
    launches: [],
    toasts: [],
    translatorCalls: [],
    reads: [],
    foldersMade: 0,
    notify: (n) => host.toasts.push(n),
    run: (name, args) => {
      host.launches.push({ name, args });
    },
    readTextFile: (p) => {
      host.reads.push(p);
      return later(() => {
        if (!files.has(p)) throw new Error("ENOENT");
        return files.get(p);
      });
    },
    writeTextFile: (p, text, expected) =>
      later(() => {
        const current = files.has(p) ? files.get(p) : null;
        if (expected !== undefined && current !== expected) throw new Error("conflict");
        files.set(p, text);
      }),
    exec: (bin, args, opts) => {
      // From v1.0.1 the rewrite step first makes a fresh empty folder (mktemp, or PowerShell on
      // Windows) and removes it afterwards. Before that these two calls were never made.
      if (bin === "mktemp")
        return later(() => ({ code: 0, stdout: `/srv/sandbox/tmp/tmp.rewrite${++host.foldersMade}`, stderr: "" }));
      if (bin === "powershell" && (args || []).join(" ").includes("New-Item -ItemType Directory"))
        return later(() => ({ code: 0, stdout: `C:/Temp/rewrite${++host.foldersMade}.tmp`, stderr: "" }));
      if (bin === "sh" || bin === "powershell") return later(() => shellProbe);
      if (!TRANSLATORS.has(bin)) return later(() => ({ code: 0, stdout: "", stderr: "" }));
      host.translatorCalls.push({ bin, args, opts });
      return Promise.resolve().then(() => translator(bin, args, opts));
    },
  };
  globalThis[HOST_KEY] = host;
  return host;
}

/** A reply shaped like the cloud router's own: one answer per question, right type, in range. */
const honestAnswers = () =>
  Object.fromEntries(
    Object.entries(jevCore.JEV_QUESTIONS).map(([key, q]) => [
      key,
      q.type === "noul"
        ? { noul: 0.1 }
        : q.type === "choice"
          ? {
              choice: Object.keys(q.criteria)[0],
              confidence: 0.9,
              probabilities: { [Object.keys(q.criteria)[0]]: 0.9 },
            }
          : { score: 0.2, confidence: 0.9, probabilities: {} },
    ]),
  );
const routerReply = (answers) => ({
  ok: true,
  status: 200,
  text: async () => "",
  json: async () => ({ model: "jev-1.16.0", answers }),
});

// Token-shaped fixtures are assembled at run time so the repo's clean-room scan stays green.
const GITHUB_TOKEN = ["gh", "p_", "sandboxsandboxsandbox123456"].join("");
const GOOGLE_KEY = ["AI", "za", "SandboxSandboxSandboxSandbox123456"].join("");

// ───────────── key handling and the cloud router call (jev.js, jev-core.js) ─────────────
test("K08: with no key nothing is sent to the cloud router", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return routerReply(honestAnswers());
  };
  try {
    jev.clearJevKeyCache();
    installHost();
    await assert.rejects(jev.queryJevRouting("fix the typo", {}), /configured/);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
});

// Twin of the D22 break tests: the check must not refuse a good reply.
test("an honest reply from the cloud router is accepted", async () => {
  jev.clearJevKeyCache();
  installHost({ envFile: KEY_FILE });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => routerReply(honestAnswers());
  try {
    const res = await jev.queryJevRouting(MESSY, { sleep });
    assert.deepEqual(Object.keys(res.answers).sort(), Object.keys(jevCore.JEV_QUESTIONS).sort());
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
});

test("a commented-out key line is not a key", () => {
  assert.equal(jevCore.parseEnvForKeys("# TYPESAFE_API_KEY=ts_abc123456\n"), null);
});

test("K05 K06 K09 K17: key lookup reads user-owned files only, caches, ignores a failed shell probe and never returns the key", async () => {
  jev.clearJevKeyCache();
  let host = installHost({ shellProbe: { code: 127, stdout: "sh: command not found", stderr: "" } });
  const none = await jev.detectJevKey("/srv/sandbox/storefront");
  assert.equal(none.available, false, "K06");
  for (const p of host.reads) assert.ok(p.startsWith(`${HOME}/`), `K17: read outside the home folder: ${p}`);
  jev.clearJevKeyCache();
  host = installHost({ envFile: KEY_FILE });
  const found = await jev.detectJevKey(null);
  assert.deepEqual(Object.keys(found).sort(), ["available", "source"], "K09");
  const readsAfterFirst = host.reads.length;
  await jev.detectJevKey(null);
  assert.equal(host.reads.length, readsAfterFirst, "K05: a second lookup inside a minute comes from the cache");
  jev.clearJevKeyCache();
});

test("K16: text sent to the cloud router is scrubbed and the wait is bounded", async () => {
  jev.clearJevKeyCache();
  installHost({ envFile: KEY_FILE });
  const realFetch = globalThis.fetch;
  let body = "";
  const waits = [];
  globalThis.fetch = (_url, init) => {
    body = String(init.body);
    return new Promise(() => {});
  };
  try {
    await assert.rejects(
      jev.queryJevRouting(`deploy with ${GITHUB_TOKEN} please`, {
        sleep: (ms) => {
          waits.push(ms);
          return Promise.resolve();
        },
      }),
      /timed out/,
    );
    assert.ok(!body.includes(GITHUB_TOKEN), "scrubbed");
    assert.ok(
      waits.every((ms) => ms <= 30_000),
      `K16: waited ${Math.max(...waits)} ms`,
    );
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
});

// ───────────── scrubbing and titles (rewrite-core.js) ─────────────
test("K12 K13: GitHub and Google keys are redacted", () => {
  const out = core.scrubString(`a ${GITHUB_TOKEN} b ${GOOGLE_KEY} c`);
  assert.ok(!out.includes(GITHUB_TOKEN) && !out.includes(GOOGLE_KEY), out);
});

test("R14 R15: tab titles lose line breaks and carry the right mode prefix", () => {
  assert.equal(core.formatTabTitle("first\r\nsecond", "single"), "first second");
  assert.match(core.formatTabTitle("t", "team_lead"), /^Lead: /);
  assert.match(core.formatTabTitle("t", "orchestrator"), /^Orch: /);
});

// ───────────── history (history.js, history-core.js) ─────────────
const REC = { tier: "local", mode: "single", harness: "claude", model: "sonnet", effort: "medium" };

test("H01: once the file is full the newest launch is the one kept", async () => {
  const host = installHost();
  const old = historyCore.serializeHistoryRecord(
    historyCore.buildHistoryRecord({ ...REC, timestamp: "2026-01-01T00:00:00Z" }),
  );
  host.files.set(config.historyPath(), `${Array.from({ length: 500 }, () => old).join("\n")}\n`);
  await history.appendRoutingHistory({ ...REC, timestamp: "2026-06-01T00:00:00Z" });
  const lines = host.files.get(config.historyPath()).trim().split("\n");
  assert.equal(lines.length, 500);
  assert.match(lines.at(-1), /2026-06-01/);
});

test("H06 H07: a history line with an extra key or a secret word is refused", () => {
  const rec = historyCore.buildHistoryRecord(REC);
  assert.throws(() => historyCore.serializeHistoryRecord({ ...rec, prompt: "x" }));
  assert.throws(() => historyCore.serializeHistoryRecord({ ...rec, harness: "password" }));
});

test("H08 H09 H14 H16 H17: odd values are normalised, never stored as given", () => {
  const rec = historyCore.buildHistoryRecord({
    ...REC,
    latencyMs: -5,
    harness: "h".repeat(40),
    tier: "made-up",
    mode: "made-up",
    timestamp: "not a date",
  });
  assert.equal(rec.latency_ms, null);
  assert.equal(rec.harness, null);
  assert.equal(rec.tier, "local");
  assert.equal(rec.mode, null);
  assert.ok(!Number.isNaN(Date.parse(rec.timestamp)));
});

test("H12 H15: lines without a timestamp are malformed and totals cover the whole file", async () => {
  assert.equal(historyCore.parseHistoryJsonl('{"tier":"local"}\n').malformed, 1);
  const host = installHost();
  const line = historyCore.serializeHistoryRecord(historyCore.buildHistoryRecord(REC));
  host.files.set(config.historyPath(), `${Array.from({ length: 40 }, () => line).join("\n")}\n`);
  const read = await history.readRoutingHistory(30);
  assert.equal(read.entries.length, 30);
  assert.equal(read.summary.total, 40);
});
