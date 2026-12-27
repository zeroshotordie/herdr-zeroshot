// Round 2, DATA owner (jev*.js, history*.js, config*.js, rewrite-core.js): what broke under torture.
// Every test here failed on the code before the review's first fix, and passes once the decision
// named in its comment is built.
// D15, D16, D21, D23, D27: no assertion in this file depends on them. These wait on D22, D24, D26.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { modDir, readBrand, fastSleep as sleep } from "./helpers.mjs";

// The mod imports the host module, which exists only inside the app. Load a private copy of the mod
// beside a stand-in host package so the real code runs under plain Node.
const HOST_KEY = "__round2DataBreaksHost";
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
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-round2DataBreaks-"));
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
const jev = await importCopy("jev.js");
const jevCore = await importCopy("jev-core.js");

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

const routerReply = (answers) => ({
  ok: true,
  status: 200,
  text: async () => "",
  json: async () => ({ model: "jev-1.16.0", answers }),
});

async function askRouter(answers) {
  jev.clearJevKeyCache();
  installHost({ envFile: KEY_FILE });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => routerReply(answers);
  try {
    return await jev.queryJevRouting(MESSY, { sleep });
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
}

// D22: the reply is checked before it is believed. These two ask jev.js to refuse (reject), which the
// launch code already turns into the local route with a warning toast (it does so today for a 500).
// If the check lands somewhere other than jev.js, keep the contract: a reply the router cannot use
// must never come back from queryJevRouting as a result. The twin in round2-data-pins keeps an
// honest reply accepted, so this cannot be passed by refusing everything.
test("a reply with no answers from the cloud router is refused", async () => {
  await assert.rejects(askRouter({}), "an empty answers object was accepted as a routing decision");
});

test("impossible numbers and unknown options from the cloud router are refused", async () => {
  const answers = Object.fromEntries(
    Object.entries(jevCore.JEV_QUESTIONS).map(([key, q]) => [
      key,
      q.type === "noul"
        ? { noul: 5 }
        : q.type === "choice"
          ? { choice: "no-such-option", confidence: "high" }
          : { score: 1e308 },
    ]),
  );
  await assert.rejects(
    askRouter(answers),
    "out-of-range answers were accepted (they route as a team lead at top effort)",
  );
});

test("a reply whose answers are a list is refused", async () => {
  await assert.rejects(askRouter([1, 2, 3]));
});

// D24: history writes run one at a time with spaced retries. Ten launches at once = ten lines.
test("ten launches that finish together all reach the history file", async () => {
  const host = installHost();
  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      history.appendRoutingHistory({
        tier: "local",
        mode: "single",
        harness: "claude",
        model: "sonnet",
        effort: "medium",
      }),
    ),
  );
  const lines = (host.files.get(config.historyPath()) ?? "").trim().split("\n").filter(Boolean);
  assert.equal(lines.length, 10);
  assert.ok(results.every((r) => r.ok));
});

// D26: a cache entry with a negative age is expired.
test("the key cache is not trusted after the clock moves backwards", async () => {
  jev.clearJevKeyCache();
  const host = installHost({ envFile: KEY_FILE });
  const realNow = Date.now;
  try {
    assert.equal((await jev.detectJevKey(null)).available, true);
    host.files.delete(`${HOME}/.env`);
    Date.now = () => realNow() - 2 * 60 * 60 * 1000;
    assert.equal(
      (await jev.detectJevKey(null)).available,
      false,
      "a deleted key is still reported while the clock is behind",
    );
  } finally {
    Date.now = realNow;
    jev.clearJevKeyCache();
  }
});
