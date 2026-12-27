// Round 2, DATA owner: pins for two seeded bugs that nothing else catches and no decision changes
// (R13 in rewrite-core.js, K07 in jev.js). Every test here passed on the code before the review's
// first fix.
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
const HOST_KEY = "__round2DataPinsExtraHost";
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
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-round2DataPinsExtra-"));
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
const jev = await importCopy("jev.js");
const core = await importCopy("rewrite-core.js");

const HOME = "/home/sandbox-user";
const KEY_FILE = "TYPESAFE_API_KEY=ts_abc123456\n";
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

// Assembled at run time so the repo's clean-room scan stays green.
const GITHUB_TOKEN = ["gh", "p_", "sandboxsandboxsandbox123456"].join("");

test("R13: JSON in a translator reply is a brief only when it carries one", () => {
  for (const field of ["result", "response"]) {
    assert.equal(core.extractStructured({ [field]: JSON.stringify({ note: "no brief here" }) }), null);
    assert.equal(core.extractStructured({ [field]: JSON.stringify({ rewritten_prompt: 42 }) }), null);
    assert.equal(core.extractStructured({ [field]: JSON.stringify(GOOD) }).rewritten_prompt, GOOD.rewritten_prompt);
  }
});

test("K07: every text field sent to the cloud service is scrubbed at the last step, whatever built the payload", async () => {
  jev.clearJevKeyCache();
  installHost({ envFile: KEY_FILE });
  const realFetch = globalThis.fetch;
  let body = "";
  globalThis.fetch = async (_url, init) => {
    body = String(init.body);
    return { ok: true, status: 200, text: async () => "", json: async () => ({ answers: {} }) };
  };
  try {
    // The QA call hands jev.js a payload built elsewhere; jev.js must not trust it to be clean.
    await jev
      .queryJevInterrogation(
        {
          model: "jev-1.16.0",
          state: {
            draft: `deploy with ${GITHUB_TOKEN}`,
            nested: { list: [`again ${GITHUB_TOKEN}`], path: `${HOME}/notes.txt` },
          },
          questions: {},
        },
        { sleep },
      )
      .catch(() => null); // D22 may refuse the empty reply; what was sent is what this test reads.
    assert.ok(body.length > 0, "nothing was sent");
    assert.ok(!body.includes(GITHUB_TOKEN), "a token left the machine");
    assert.ok(!body.includes(HOME), "a home path left the machine");
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
});
