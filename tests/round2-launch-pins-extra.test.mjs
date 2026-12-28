// Round 2, LAUNCH owner: pins for three seeded bugs that nothing else catches and no decision changes
// (R10, R12 in rewrite-pipeline.js; C12 in catalog.js). Every test here passed on the code before
// the review's first fix.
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
const HOST_KEY = "__round2LaunchPinsExtraHost";
const HOST_STUB = `const host = () => globalThis.${HOST_KEY};
export const checking = () => false;
export const home = () => host().home;
export const appHome = () => host().appHome;
export const window = () => ({ platform: host().platform });
export const exec = (...args) => host().exec(...args);
export const run = (...args) => host().run(...args);
export const spaces = () => host().spaces?.() ?? [];
export const notify = (...args) => host().notify(...args);
export const readTextFile = (...args) => host().readTextFile(...args);
export const writeTextFile = (...args) => host().writeTextFile(...args);
`;
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-round2LaunchPinsExtra-"));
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
const triage = await importCopy("triage.js");
const catalog = await importCopy("catalog.js");
const pipeline = await importCopy("rewrite-pipeline.js");
const jev = await importCopy("jev.js");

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
      // From v1.0.1 the rewrite step first makes a fresh empty folder and removes it afterwards.
      // Before that these two calls were never made.
      // D32: the folder is now made by one fixed command (sh, or PowerShell on Windows) inside a
      // private base under the account's home, and only a path of that shape is believed.
      const made = () => `rewrite.${String(++host.foldersMade).padStart(12, "0")}`;
      if (bin === "sh" && (args || []).join(" ").includes("mktemp -d"))
        return later(() => ({ code: 0, stdout: `${HOME}/${catalog.REWRITE_BASE_NAME}/${made()}\n`, stderr: "" }));
      if (bin === "powershell" && (args || []).join(" ").includes("New-Item -ItemType Directory"))
        return later(() => ({
          code: 0,
          stdout: `C:\\Users\\sandbox-user\\AppData\\Local\\${catalog.REWRITE_BASE_NAME}\\${made()}\r\n`,
          stderr: "",
        }));
      if (bin === "sh" || bin === "powershell") return later(() => shellProbe);
      if (!TRANSLATORS.has(bin)) return later(() => ({ code: 0, stdout: "", stderr: "" }));
      host.translatorCalls.push({ bin, args, opts });
      return Promise.resolve().then(() => translator(bin, args, opts));
    },
  };
  globalThis[HOST_KEY] = host;
  return host;
}

const HARNESSES = catalog.resolveAvailableHarnesses(
  ["claude", "antigravity:agy", "codex", "pi", "aider"].map((s) => {
    const [key, bin] = s.split(":");
    return { key, name: key, run: [bin || key], installed: true };
  }),
);
const job = (over = {}) => ({
  rawPrompt: MESSY,
  spaceId: "space-1",
  spaceName: "storefront",
  machine: null,
  folder: "/srv/sandbox/storefront",
  createNewSpace: false,
  overrideHarness: "auto",
  overrideModel: "auto",
  overrideEffort: "auto",
  launchMode: "translate",
  translatorEffort: "medium",
  focusOnLaunch: true,
  yolo: false,
  jevEnabled: true,
  jevAvailable: false,
  availableHarnesses: HARNESSES,
  authMap: {},
  authBypass: false,
  extraModels: [],
  discoveredModels: [],
  slots: { translator: "auto", deep: "auto", balanced: "auto", fast: "auto" },
  attachments: [],
  hasImages: false,
  cachedJev: null,
  ...over,
});
const dispatch = (j, opts = {}) => triage.executeDispatch(j, () => {}, { sleep, ...opts });

test("R10: after the cloud router fails once, the same launch does not call it again", async () => {
  jev.clearJevKeyCache();
  const host = installHost({ envFile: KEY_FILE });
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new TypeError("fetch failed");
  };
  try {
    const res = await dispatch(job({ jevAvailable: true }));
    assert.equal(res.usedRewrite, true, "the rewrite ran, so there were two routing steps");
    assert.equal(calls, 1);
    assert.equal(host.toasts.at(-1).level, "warning");
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
});

// Not a catch for seeded bug R11 (the trim at rewrite-pipeline.js:251): every reader of the text trims
// it again, so removing that line changes nothing anyone can observe. This holds the behaviour itself.
test("blank space around the typed text changes nothing that is launched", async () => {
  let host = installHost();
  const plain = await dispatch(job({ launchMode: "raw", rawPrompt: "fix the footer typo" }));
  const plainArgv = host.launches[0].args.argv;
  host = installHost();
  const padded = await dispatch(job({ launchMode: "raw", rawPrompt: "  \n\t fix the footer typo \n\n  " }));
  assert.equal(padded.finalPrompt, plain.finalPrompt);
  assert.deepEqual(host.launches[0].args.argv, plainArgv);
});

test("R12: a launch cancelled before the rewrite starts stops inside the pipeline", async () => {
  let translatorCalls = 0;
  let routerCalls = 0;
  const res = await pipeline.runLaunchPipeline(job(), {
    isCancelled: () => true,
    callTranslator: async () => {
      translatorCalls += 1;
      return { ok: true, structured: GOOD };
    },
    queryRoutingJev: async () => {
      routerCalls += 1;
      throw new Error("offline");
    },
  });
  assert.equal(res.cancelled, true);
  assert.equal(res.plan, undefined, "no route is produced for a cancelled launch");
  assert.equal(translatorCalls, 0);
  assert.equal(routerCalls, 0);
});

test("C12: Pi is never handed an effort word it does not know", () => {
  // Pi's own models stop at xhigh; a model added in zeroshot.json may list "max".
  const extraModels = [
    {
      id: "pi-big",
      harness: "pi",
      label: "Pi Big",
      short: "Pi Big",
      tier: "flagship",
      efforts: ["low", "medium", "high", "xhigh", "max"],
    },
  ];
  const { argv, effort } = catalog.buildLaunchCommand({
    harness: "pi",
    model: "pi-big",
    effort: "max",
    title: "t",
    prompt: "x",
    extraModels,
  });
  assert.equal(effort, "max");
  assert.equal(argv[argv.indexOf("--thinking") + 1], "xhigh");
});
