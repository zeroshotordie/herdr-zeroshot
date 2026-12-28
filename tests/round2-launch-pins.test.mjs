// Round 2, LAUNCH owner (triage.js, catalog.js, rewrite-pipeline.js): behaviour that seeded bugs
// slipped through. Every test here passed on the code before the review's first fix. The ids in the
// test names are the seeded bugs each one catches (table in section 4 of round 2 of the review).
// D15: no assertion in this file depends on it (nothing here reads what the translator is sent).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { modDir, readBrand, fastSleep as sleep } from "./helpers.mjs";

// The mod imports the host module, which exists only inside the app. Load a private copy of the mod
// beside a stand-in host package so the real code runs under plain Node.
const HOST_KEY = "__round2LaunchPinsHost";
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
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-round2LaunchPins-"));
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

const hasSkipFlag = (argv) => argv.some((a) => /dangerously/.test(a));

test("L09 L20: a new space gets the remote machine and honours a background launch", async () => {
  const host = installHost();
  await dispatch(job({ launchMode: "raw", createNewSpace: true, machine: "buildbox", focusOnLaunch: false }));
  assert.equal(host.launches[0].name, "space.new");
  assert.equal(host.launches[0].args.machine, "buildbox");
  assert.equal(host.launches[0].args.focus, false);
});

test("L08: choosing a new space wins over an existing space id", async () => {
  const host = installHost();
  await dispatch(job({ launchMode: "raw", createNewSpace: true }));
  assert.equal(host.launches[0].name, "space.new");
});

test("L10 L11: a new tab goes to the chosen space and folder", async () => {
  const host = installHost();
  await dispatch(job({ launchMode: "raw" }));
  assert.deepEqual(
    [host.launches[0].name, host.launches[0].args.space, host.launches[0].args.folder],
    ["tab.new", "space-1", "/srv/sandbox/storefront"],
  );
});

test("L17: an agent without prompt flags still receives the prompt in a new space", async () => {
  const host = installHost();
  await dispatch(job({ launchMode: "raw", createNewSpace: true, overrideHarness: "aider" }));
  assert.ok(String(host.launches[0].args.task ?? "").includes("checkout page"));
});

test("L07: skip-permissions flags appear only when the job asks for them", async () => {
  let host = installHost();
  await dispatch(job({ launchMode: "raw", overrideHarness: "claude" }));
  assert.equal(hasSkipFlag(host.launches[0].args.argv), false);
  host = installHost();
  await dispatch(job({ launchMode: "raw", overrideHarness: "claude", yolo: true }));
  assert.equal(hasSkipFlag(host.launches[0].args.argv), true);
});

test("L15: raw mode never calls the translator", async () => {
  const host = installHost();
  await dispatch(job({ launchMode: "raw" }));
  assert.equal(host.translatorCalls.length, 0);
});

test("L14: the cloud router is never called while it is paused, even with a key present", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return routerReply(honestAnswers());
  };
  try {
    jev.clearJevKeyCache();
    installHost({ envFile: KEY_FILE });
    await dispatch(job({ launchMode: "raw", jevEnabled: false, jevAvailable: true }));
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
});

test("L01 L02: a failed, flagged, empty or shapeless translator reply is never used as the brief", async () => {
  const bad = [
    () => ({ ...okReply(), code: 1 }),
    () => ({ code: 0, stdout: JSON.stringify({ is_error: true, structured_output: GOOD }), stderr: "" }),
    () => okReply({ title: "x", rewritten_prompt: "", workstreams: [] }),
    () => ({ code: 0, stdout: JSON.stringify({ result: JSON.stringify({ note: "no brief here" }) }), stderr: "" }),
  ];
  for (const reply of bad) {
    // Only the first program answers; the fallbacks are down, so the bad reply is the only candidate.
    const host = installHost({
      translator: (bin) => {
        if (bin !== "claude") throw new Error("not installed");
        return reply();
      },
    });
    const res = await dispatch(job());
    assert.equal(res.usedRewrite, false);
    // D21: the prompt carries the mod's one fixed sentence, and the toast warns.
    assert.ok(
      res.finalPrompt.includes("This prompt was not rewritten: it is the text as typed."),
      "the fallback is stated (seeded bug R09)",
    );
    assert.equal(host.toasts.at(-1).level, "warning");
    assert.match(host.toasts.at(-1).body, /Not rewritten \(sent as typed\)/);
  }
});

test("L03: an empty brief from the first program is not handed on to the next one", async () => {
  const host = installHost({
    translator: (bin) =>
      bin === "claude" ? okReply({ title: "x", rewritten_prompt: "", workstreams: [] }) : okReply(),
  });
  const res = await dispatch(job());
  // D36: one company per rewrite. On Auto too there is no second program now: usedRewrite false,
  // one translator call, and the "sent as typed" toast. (Was D16 with D2: moved on, on Auto only.)
  assert.equal(res.usedRewrite, false);
  assert.equal(host.translatorCalls.length, 1);
  assert.equal(host.toasts.at(-1).level, "warning");
  assert.match(host.toasts.at(-1).body, /Not rewritten \(sent as typed\)/);
});

test("L06: a cancel that lands during the last routing step stops the launch", async () => {
  jev.clearJevKeyCache();
  const host = installHost({ envFile: KEY_FILE });
  const realFetch = globalThis.fetch;
  let cancelled = false;
  globalThis.fetch = async () => {
    cancelled = true;
    return routerReply(honestAnswers());
  };
  try {
    const res = await dispatch(job({ launchMode: "raw", jevAvailable: true }), { isCancelled: () => cancelled });
    assert.equal(res.cancelled, true);
    assert.equal(host.launches.length, 0);
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
});

test("L06: after such a cancel the folder the rewrite chose is not even looked at", async () => {
  jev.clearJevKeyCache();
  const host = installHost({
    envFile: KEY_FILE,
    translator: () => okReply({ ...GOOD, destination_place: "kestrel" }),
  });
  const realFetch = globalThis.fetch;
  let cancelled = false;
  globalThis.fetch = async () => {
    if (host.translatorCalls.length > 0) cancelled = true;
    return routerReply({ ...honestAnswers(), needs_prompt_translation: { noul: 0.95 } });
  };
  const checked = [];
  const place = { path: "/srv/sandbox/kestrel", name: "kestrel", nicknames: [] };
  try {
    const res = await dispatch(
      job({
        rawPrompt: `${MESSY}, the one in kestrel`,
        jevAvailable: true,
        targetOrigin: "start",
        placeCandidates: [{ surface: "kestrel", place, isCurrent: false }],
      }),
      {
        isCancelled: () => cancelled,
        confirmPlace: async (path) => {
          checked.push(path);
          return "gone";
        },
      },
    );
    assert.equal(cancelled, true, "the setup: the cancel came after the rewrite");
    assert.deepEqual([res, checked, host.launches.length], [{ cancelled: true }, [], 0]);
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
});

test("L04: every translator call carries a real time limit", async () => {
  const host = installHost();
  await dispatch(job());
  assert.ok(host.translatorCalls.length > 0);
  // D23: each call's limit must also fit inside the one 75 s budget (10 s to 75 s, not 120 s).
  for (const call of host.translatorCalls) assert.ok(call.opts.timeout >= 10_000 && call.opts.timeout <= 75_000);
});

test("L19: a cancel that lands while the translator runs stops the fallback chain and the launch", async () => {
  let cancelled = false;
  const host = installHost({
    translator: () => {
      cancelled = true;
      throw new Error("boom");
    },
  });
  const res = await dispatch(job(), { isCancelled: () => cancelled });
  assert.equal(res.cancelled, true);
  assert.equal(host.translatorCalls.length, 1);
  assert.equal(host.launches.length, 0);
});

test("L13 L18: on Windows an oversized prompt is clamped and the toast warns", async () => {
  const host = installHost({ platform: "windows" });
  await dispatch(
    job({ launchMode: "raw", overrideHarness: "claude", rawPrompt: "fix the bug in the parser ".repeat(4000) }),
  );
  // D27: the 64 KB cap now applies on every platform; Windows must still stay under its own 32,767 limit.
  // If the prompt moves off the argument list (standard input), measure that instead of argv.at(-1).
  assert.ok(host.launches[0].args.argv.at(-1).length < 32_767);
  assert.equal(host.toasts.at(-1).level, "warning");
});

test("L16: a key or a home path inside a translator error never reaches the prompt", async () => {
  const host = installHost({
    translator: () => ({
      code: 1,
      stdout: "",
      stderr: `auth failed for ts_supersecret123456, see ${HOME}/.config/agent/log.txt`,
    }),
  });
  const res = await dispatch(job());
  // D21: stronger after the change (no error text at all in the prompt); these two stay true.
  assert.ok(!res.finalPrompt.includes("ts_supersecret123456"));
  assert.ok(!res.finalPrompt.includes(HOME), "home path left in the prompt");
  // D21: the toast's reason carries neither.
  assert.match(host.toasts.at(-1).body, /Not rewritten \(sent as typed\): auth failed/);
  assert.ok(!host.toasts.at(-1).body.includes("ts_supersecret123456"));
  assert.ok(!host.toasts.at(-1).body.includes(HOME), "home path left in the toast");
});

test("C09: the session name passed to the agent has no line break", () => {
  const { argv } = catalog.buildLaunchCommand({ harness: "claude", title: "first\nsecond", prompt: "x" });
  // D10: the name is one `--name=<title>` token now.
  assert.equal(argv.includes("--name=first second"), true);
});
