import assert from "node:assert/strict";
import test from "node:test";
import { copyModBesideHost, importMod, isRewriteFolderStep, rememberedFiles, rewriteFolder } from "./helpers.mjs";

// RT-11 (decision D9), the launch half. TypeSafe routing is off until the person turns it on, and a
// key lying on the machine never turns it on. A launch request says so with an explicit true; a
// request that does not say (an older copy of the mod, a request built by hand) means off.

const HOST_KEY = "__jevSwitchTestHost";
const { importCopy, remove } = copyModBesideHost(HOST_KEY);
test.after(remove);

const triage = await importCopy("triage.js");
const jev = await importCopy("jev.js");
const catalog = await importMod("catalog.js");
const jevCore = await importMod("jev-core.js");

const MESSY_PROMPT =
  "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";
const BRIEF = {
  title: "Optimize checkout coupons",
  rewritten_prompt: "Profile coupon loading on checkout.",
  workstreams: [],
};
// An answer to every question, so a reply would be believed if one were ever asked for.
const ANSWERS = Object.fromEntries(
  Object.entries(jevCore.JEV_QUESTIONS).map(([key, q]) => {
    const first = Object.keys(q.criteria ?? {})[0];
    if (q.type === "noul") return [key, { noul: key === "needs_prompt_translation" ? 0.9 : 0.1 }];
    if (q.type === "choice") return [key, { choice: first, confidence: 0.9, probabilities: { [first]: 0.9 } }];
    return [key, { score: 0.2, confidence: 0.9, probabilities: {} }];
  }),
);

/** A machine with a TypeSafe key in the person's own env file and Claude Code ready to rewrite. */
function installMachine(t) {
  const seen = { requests: 0, translatorInputs: [], launches: [] };
  globalThis[HOST_KEY] = {
    home: "/srv/sandbox/person",
    appHome: "/srv/sandbox/app",
    platform: "linux",
    run: (name, args) => void seen.launches.push({ name, args }),
    notify: () => "toast",
    ...rememberedFiles({ "/srv/sandbox/person/.env": "TYPESAFE_API_KEY=ts_abc123456\n" }),
    async exec(bin, args = []) {
      if (isRewriteFolderStep(bin, args))
        return { code: 0, stdout: `${rewriteFolder("/srv/sandbox/person")}\n`, stderr: "" };
      if (bin !== "claude") return { code: 0, stdout: "", stderr: "" };
      seen.translatorInputs.push(args[args.length - 1]);
      return { code: 0, stdout: JSON.stringify({ structured_output: BRIEF }), stderr: "" };
    },
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    seen.requests += 1;
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ model: "jev-1.16.0", answers: ANSWERS }),
    };
  };
  jev.clearJevKeyCache();
  t.after(() => {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  });
  return seen;
}

const job = (extra) => ({
  rawPrompt: MESSY_PROMPT,
  spaceId: "space-1",
  folder: "/srv/sandbox/storefront",
  jevAvailable: true,
  availableHarnesses: catalog.resolveAvailableHarnesses([
    { key: "claude", name: "claude", run: ["claude"], installed: true },
  ]),
  authMap: { claude: { status: "ready" } },
  ...extra,
});
const dispatch = (extra) => triage.executeDispatch(job(extra), () => {}, { sleep: () => new Promise(() => {}) });

for (const launchMode of ["translate", "jev_qa"]) {
  for (const [label, switchValue] of [
    ["missing", {}],
    ["empty", { jevEnabled: null }],
    ["off", { jevEnabled: false }],
    ["the word 'true', not a yes", { jevEnabled: "true" }],
    ["a number, not a yes", { jevEnabled: 1 }],
  ]) {
    test(`${launchMode}: with the Jev switch ${label}, nothing is sent to TypeSafe, key or no key`, async (t) => {
      const seen = installMachine(t);

      const res = await dispatch({ launchMode, ...switchValue });

      assert.equal(seen.requests, 0);
      assert.equal(res.plan.tier, "local");
      // The rewrite still happens, and the translator is not told a cloud check is at hand.
      assert.equal(res.usedRewrite, true);
      assert.equal(seen.translatorInputs.length, 1);
      assert.equal(seen.translatorInputs[0].includes("TypeSafe Jev Decision Model: not configured"), true);
      assert.equal(seen.launches.length, 1);
    });
  }

  test(`${launchMode}: with the Jev switch on, TypeSafe is asked`, async (t) => {
    const seen = installMachine(t);

    const res = await dispatch({ launchMode, jevEnabled: true });

    assert.equal(seen.requests > 0, true);
    assert.equal(res.plan.tier, "jev");
    assert.equal(seen.translatorInputs[0].includes("TypeSafe Jev Decision Model: available"), true);
  });
}
