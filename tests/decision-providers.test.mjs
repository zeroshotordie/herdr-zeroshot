import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";
import { createModSandbox, memoryHost, SANDBOX_HOME } from "./mod-sandbox.mjs";

const decisionCore = await importMod("decision-core.js");
const configCore = await importMod("config-core.js");
const historyCore = await importMod("history-core.js");
const jevCore = await importMod("jev-core.js");
const submitCore = await importMod("submit-core.js");
const rewritePipeline = await importMod("rewrite-pipeline.js");
const catalog = await importMod("catalog.js");
const { DISPLAY_NAME } = await importMod("brand.js");

const sandbox = createModSandbox("decision-providers");
test.after(sandbox.cleanup);
const jevMod = await sandbox.importCopy("jev.js");
const configMod = await sandbox.importCopy("config.js");

const honestAnswers = (questions = jevCore.JEV_QUESTIONS, { includeConfidence = true } = {}) =>
  Object.fromEntries(
    Object.entries(questions).map(([key, q]) => {
      if (q.type === "noul") return [key, { noul: 0.25 }];
      if (q.type === "choice") {
        const first = Object.keys(q.criteria)[0];
        const probs = Object.fromEntries(
          Object.keys(q.criteria).map((k, i) => [
            k,
            i === 0 ? 0.8 : 0.2 / Math.max(1, Object.keys(q.criteria).length - 1),
          ]),
        );
        return [
          key,
          includeConfidence
            ? { choice: first, confidence: 0.8, probabilities: probs }
            : { choice: first, probabilities: probs },
        ];
      }
      const probs = { 0: 0.1, 1: 0.7, 2: 0.15, 3: 0.05 };
      return [
        key,
        includeConfidence
          ? { score: 1.1, confidence: 0.75, probabilities: probs }
          : { score: 1.1, probabilities: probs },
      ];
    }),
  );

test("decision-core: parseOllamaHost enforces loopback mapping, https-only remote, and rejects SSRF tricks", () => {
  // Default -> 127.0.0.1:11434
  const def = decisionCore.parseOllamaHost(null);
  assert.equal(def.ok, true);
  assert.equal(def.origin, "http://127.0.0.1:11434");
  assert.equal(def.loopback, true);

  // 0.0.0.0 and [::] map cleanly to 127.0.0.1 (P0-2!)
  assert.equal(decisionCore.parseOllamaHost("0.0.0.0:11434").origin, "http://127.0.0.1:11434");
  assert.equal(decisionCore.parseOllamaHost("http://0.0.0.0:11434").origin, "http://127.0.0.1:11434");
  assert.equal(decisionCore.parseOllamaHost("[::]:11434").origin, "http://127.0.0.1:11434");
  assert.equal(decisionCore.parseOllamaHost("localhost:11434").loopback, true);

  // Non-loopback https allowed with loopback: false; non-loopback http REFUSED!
  const remoteHttps = decisionCore.parseOllamaHost("https://ollama.example.com:8443");
  assert.equal(remoteHttps.ok, true);
  assert.equal(remoteHttps.loopback, false);
  assert.equal(remoteHttps.origin, "https://ollama.example.com:8443");

  const remoteHttp = decisionCore.parseOllamaHost("http://ollama.example.com:11434");
  assert.equal(remoteHttp.ok, false);
  assert.equal(remoteHttp.errorCode, "insecure_host");

  // Subdomain spoofing localhost.example, userinfo, path traversal, or control chars REFUSED
  assert.equal(decisionCore.parseOllamaHost("http://localhost.example:11434").ok, false);
  assert.equal(decisionCore.parseOllamaHost("http://user:pass@127.0.0.1:11434").ok, false);
  assert.equal(decisionCore.parseOllamaHost("http://127.0.0.1:11434/../evil").ok, false);
  assert.equal(decisionCore.parseOllamaHost("http://127.0.0.1:11434\r\nX-Evil: 1").ok, false);
  // Reverse-proxy base path on HTTPS allowed
  const proxied = decisionCore.parseOllamaHost("https://ollama.example.com/ollama");
  assert.equal(proxied.ok, true);
  assert.equal(proxied.origin, "https://ollama.example.com");
  assert.equal(proxied.baseUrl, "https://ollama.example.com/ollama");
});

test("decision-core: Ollama version floor, platform-aware model picking, and Cloudflare validation", () => {
  assert.equal(decisionCore.isOllamaVersionTooOld("0.40.0"), true);
  assert.equal(decisionCore.isOllamaVersionTooOld("0.40.1-rc1"), true);
  assert.equal(decisionCore.isOllamaVersionTooOld("0.40.1"), false);
  assert.equal(decisionCore.isOllamaVersionTooOld("0.40.19"), false);
  assert.equal(decisionCore.isOllamaVersionTooOld("1.0.0"), false);

  const tags = {
    models: [{ name: "llama3.2:latest" }, { name: "clef-flash:9b-q8_0" }, { name: "clef-flash:9b-mxfp8" }],
  };
  const macArm = decisionCore.pickOllamaModel(tags, "auto", { platform: "macos", arch: "arm64" });
  assert.equal(macArm.ready, true);
  assert.equal(macArm.model, "clef-flash:9b-mxfp8");
  // Inside Herdr's engine `arch` is unavailable: `macos` defaults to Apple Silicon (`mxfp8`), while Intel Mac & Linux/Windows use `q8_0`
  assert.equal(decisionCore.preferredOllamaModels({ platform: "macos" })[0], "clef-flash:9b-mxfp8");
  assert.equal(decisionCore.preferredOllamaModels({ platform: "macos", arch: "x64" })[0], "clef-flash:9b-q8_0");
  assert.equal(decisionCore.preferredOllamaModels({ platform: "linux" })[0], "clef-flash:9b-q8_0");
  assert.equal(decisionCore.preferredOllamaModels({ platform: "windows" })[0], "clef-flash:9b-q8_0");
  assert.equal(decisionCore.recommendedOllamaPullCommand({ platform: "macos" }), "ollama pull clef-flash:9b-mxfp8");
  assert.equal(decisionCore.recommendedOllamaPullCommand({ platform: "linux" }), "ollama pull clef-flash:9b-q8_0");
  assert.equal(decisionCore.recommendedOllamaPullCommand({ platform: "windows" }), "ollama pull clef-flash:9b-q8_0");
  assert.equal(
    decisionCore.recommendedOllamaPullCommand({ platform: "macos", configuredModel: "clef-flash:9b" }),
    "ollama pull clef-flash:9b",
  );
  const linuxX64 = decisionCore.pickOllamaModel(tags, "auto", { platform: "linux", arch: "x64" });
  assert.equal(linuxX64.ready, true);
  assert.equal(linuxX64.model, "clef-flash:9b-q8_0");

  // Non-clef model ignored
  const none = decisionCore.pickOllamaModel({ models: [{ name: "qwen3:8b" }] }, "auto");
  assert.equal(none.ready, false);
  assert.equal(none.model, null);

  // Account ID strictly 32 hex chars
  assert.equal(
    decisionCore.normalizeCloudflareAccountId("0123456789abcdef0123456789ABCDEF"),
    "0123456789abcdef0123456789abcdef",
  );
  assert.equal(decisionCore.normalizeCloudflareAccountId("too-short"), null);
  assert.equal(decisionCore.normalizeCloudflareAccountId("0123456789abcdef0123456789abcde/evil"), null);
});

test("decision-core: buildProviderRequest never sends TypeSafe long-context header to Cloudflare or Ollama", () => {
  const payload = { state: { entry: { prompt: "fix bug" } }, questions: jevCore.JEV_QUESTIONS };

  const tsReq = decisionCore.buildProviderRequest("typesafe", {
    model: jevCore.JEV_MODEL,
    payload,
    secrets: { typesafeKey: "ts_fake" },
    useLongContext: true,
  });
  assert.equal(tsReq.ok, true);
  assert.equal(tsReq.headers["TypeSafe-Danger-Zone-Long-Context"], "true");

  const cfReq = decisionCore.buildProviderRequest("cloudflare", {
    model: "clef",
    payload,
    secrets: { cloudflareToken: "cf_fake", cloudflareAccountId: "0123456789abcdef0123456789abcdef" },
    useLongContext: true,
  });
  assert.equal(cfReq.ok, true);
  assert.equal(cfReq.headers["TypeSafe-Danger-Zone-Long-Context"], undefined);
  assert.ok(cfReq.url.includes("/accounts/0123456789abcdef0123456789abcdef/ai/run/@cf/cloudflare/clef"));

  const olReq = decisionCore.buildProviderRequest("ollama", {
    model: "clef-flash:9b-mxfp8",
    payload,
    ollamaBaseUrl: "http://127.0.0.1:11434",
    useLongContext: true,
  });
  assert.equal(olReq.ok, true);
  assert.equal(olReq.headers["TypeSafe-Danger-Zone-Long-Context"], undefined);
  assert.equal(olReq.url, "http://127.0.0.1:11434/v1/systemone");
});

test("decision-core: error classification, confidence normalization, consent chain, and lapse checks", () => {
  assert.equal(
    decisionCore.classifyProviderHttpFailure("cloudflare", 429, "", { errors: [{ code: 3036 }] }),
    "daily_allowance",
  );
  assert.equal(
    decisionCore.classifyProviderHttpFailure("cloudflare", 429, "", { errors: [{ code: 3040 }] }),
    "rate_limited",
  );
  assert.equal(decisionCore.classifyProviderHttpFailure("ollama", 404, "model not found"), "model_missing");
  assert.equal(decisionCore.classifyProviderHttpFailure("ollama", 500, "non-finite logit"), "model_unsupported");

  // Recorded real Ollama 0.40.19 clef-flash:9b-mxfp8 reply shape (includes prompt_eval_cached_count, type, legend, entropy confidence)
  const liveOllamaShape = {
    model: "clef-flash:9b-mxfp8",
    prompt_eval_cached_count: 1800,
    usage: { input_tokens: 1950 },
    answers: {
      ...honestAnswers(jevCore.JEV_QUESTIONS, { includeConfidence: false }),
      is_technical_task: { type: "noul", noul: 0.9635 },
      task_archetype: {
        type: "choice",
        choice: "quick_fix_or_lookup",
        probabilities: {
          quick_fix_or_lookup: 0.5758,
          targeted_code_change: 0.3575,
          ui_ux_or_frontend_build: 0.06,
          deep_debugging_or_systems: 0.004,
          architecture_or_fullstack_build: 0.0027,
        },
        confidence: 0.4455,
      },
      scope_size: {
        type: "score",
        score: 1.7315,
        legend: { 0: "Tiny", 1: "Focused", 2: "Substantial", 3: "Major" },
        probabilities: { 0: 0.0097, 1: 0.3854, 2: 0.4685, 3: 0.1363 },
        confidence: 0.4588,
      },
    },
  };
  const liveUnwrapped = decisionCore.unwrapAndValidateProviderReply(
    "ollama",
    liveOllamaShape,
    jevCore.JEV_QUESTIONS,
    "clef-flash:9b-mxfp8",
  );
  assert.equal(liveUnwrapped.ok, true);
  assert.ok(
    Math.abs(liveUnwrapped.answers.task_archetype.confidence - (0.5758 - 0.2) / 0.8) < 0.01,
    "recomputes entropy confidence onto TypeSafe linear scale",
  );

  // Normalized confidence on Clef choice/score answers without native confidence
  const cfWrapped = {
    success: true,
    result: { answers: honestAnswers(jevCore.JEV_QUESTIONS, { includeConfidence: false }) },
  };
  const unwrapped = decisionCore.unwrapAndValidateProviderReply("cloudflare", cfWrapped, jevCore.JEV_QUESTIONS, "clef");
  assert.equal(unwrapped.ok, true);
  assert.equal(typeof unwrapped.answers.task_archetype.confidence, "number");
  assert.ok(unwrapped.answers.task_archetype.confidence > 0 && unwrapped.answers.task_archetype.confidence <= 1);

  // resolveDecisionChain enforces consent + pinned ollamaOrigin (P0-2!)
  const status = {
    typesafe: { checked: true, available: true, source: "~/.env" },
    cloudflare: { checked: true, available: true, source: "~/.env" },
    ollama: {
      checked: true,
      available: true,
      origin: "http://127.0.0.1:11434",
      baseUrl: "http://127.0.0.1:11434",
      loopback: true,
      model: "clef-flash:9b-mxfp8",
      pulledModels: ["clef-flash:9b-mxfp8"],
      version: "0.40.19",
      tooOld: false,
      error: null,
    },
  };
  assert.equal(configCore.DEFAULT_CONFIG.cloudflareEnabled, false);
  assert.equal(configCore.DEFAULT_CONFIG.cloudflareConsent, false);
  assert.equal(configCore.DEFAULT_CONFIG.ollamaEnabled, false);
  assert.deepEqual(decisionCore.resolveDecisionChain(configCore.DEFAULT_CONFIG, status), []);
  // Cloudflare enabled without recorded consent MUST NOT run
  assert.deepEqual(
    decisionCore.resolveDecisionChain(
      { ...configCore.DEFAULT_CONFIG, cloudflareEnabled: true, cloudflareConsent: false },
      status,
    ),
    [],
  );

  // Ollama with mismatched origin is rejected AND detected as lapsed
  const mismatchedCfg = {
    ...configCore.DEFAULT_CONFIG,
    ollamaEnabled: true,
    ollamaOrigin: "https://other.example.com",
  };
  assert.deepEqual(decisionCore.resolveDecisionChain(mismatchedCfg, status), []);
  assert.equal(decisionCore.ollamaOriginLapsed(mismatchedCfg, status.ollama), true);

  // Ordered chain with all 3 enabled respects decisionOrder
  const allOnCfg = {
    ...configCore.DEFAULT_CONFIG,
    jevEnabled: true,
    jevConsent: true,
    cloudflareEnabled: true,
    cloudflareConsent: true,
    ollamaEnabled: true,
    ollamaOrigin: "http://127.0.0.1:11434",
    decisionOrder: ["ollama", "cloudflare", "typesafe"],
  };
  assert.deepEqual(
    decisionCore.resolveDecisionChain(allOnCfg, status).map((t) => t.provider),
    ["ollama", "cloudflare", "typesafe"],
  );
});

test("history-core & config: multi-tier history keeps jevCount TypeSafe-only; configPatch merges without clobbering", async () => {
  const entries = [
    historyCore.buildHistoryRecord({
      tier: "jev",
      latencyMs: 400,
      mode: "single",
      harness: "claude",
      model: "sonnet",
      effort: "low",
    }),
    historyCore.buildHistoryRecord({
      tier: "clef",
      latencyMs: 250,
      mode: "single",
      harness: "codex",
      model: "gpt",
      effort: "medium",
    }),
    historyCore.buildHistoryRecord({
      tier: "ollama",
      latencyMs: 1200,
      mode: "team_lead",
      harness: "claude",
      model: "opus",
      effort: "high",
    }),
    historyCore.buildHistoryRecord({
      tier: "local",
      latencyMs: 1,
      mode: "single",
      harness: "claude",
      model: "sonnet",
      effort: "low",
    }),
  ];
  const summary = historyCore.summarizeHistory(entries);
  assert.equal(summary.total, 4);
  assert.equal(summary.jevCount, 1);
  assert.equal(summary.medianJevMs, 400);
  assert.equal(summary.clefCount, 1);
  assert.equal(summary.ollamaCount, 1);
  assert.equal(summary.systemOneCount, 3);

  // configPatch preserves another window's setting on disk
  const host = memoryHost({
    files: {
      [`${SANDBOX_HOME}/.config/herdr-app/zeroshot.json`]: JSON.stringify({
        ...configCore.DEFAULT_CONFIG,
        quotaReservePct: 35,
      }),
    },
  });
  sandbox.setHost(host);
  const res = await configMod.saveConfig(
    { ...configCore.DEFAULT_CONFIG, quotaReservePct: 25, ollamaEnabled: true, ollamaOrigin: "http://127.0.0.1:11434" },
    { configPatch: { ollamaEnabled: true, ollamaOrigin: "http://127.0.0.1:11434" } },
  );
  assert.equal(res.ok, true);
  assert.equal(res.config.quotaReservePct, 35, "other window's reserve preserved");
  assert.equal(res.config.ollamaEnabled, true);
});

test("jev.js adapter: zero unsolicited Ollama fetch, ordered failover, secret scrubbing on Ollama, place & QA", async () => {
  const host = memoryHost({
    files: {
      [`${SANDBOX_HOME}/.env`]: [
        `TYPESAFE_API_KEY=${["ts", "secret_1234567890"].join("_")}`,
        `CLOUDFLARE_API_TOKEN=${["cf", "secret_1234567890"].join("_")}`,
        "CLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef",
      ].join("\n"),
    },
  });
  sandbox.setHost(host);
  jevMod.clearJevKeyCache();

  const fetchCalls = [];
  const fakeFetch = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), body: init.body ? String(init.body) : "" });
    if (String(url).endsWith("/api/tags")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ models: [{ name: "clef-flash:9b-mxfp8" }] }),
        text: async () => "",
      };
    }
    if (String(url).endsWith("/api/version")) {
      return { ok: true, status: 200, json: async () => ({ version: "0.40.19" }), text: async () => "" };
    }
    // Simulate TypeSafe failing with 500 -> failover to Cloudflare or Ollama
    if (String(url).includes("typesafe.ai")) {
      return { ok: false, status: 500, json: async () => ({}), text: async () => "upstream error" };
    }
    if (String(url).includes("cloudflare.com")) {
      const parsed = JSON.parse(String(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          result: { answers: honestAnswers(parsed.questions, { includeConfidence: false }) },
        }),
        text: async () => "",
      };
    }
    if (String(url).endsWith("/v1/systemone")) {
      const parsed = JSON.parse(String(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: "clef-flash:9b-mxfp8",
          answers: honestAnswers(parsed.questions, { includeConfidence: false }),
        }),
        text: async () => "",
      };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
  };

  // 1. checkOllama: false performs ZERO fetch calls
  const passive = await jevMod.detectDecisionProviders({ checkOllama: false, fetchFn: fakeFetch });
  assert.equal(fetchCalls.length, 0);
  assert.equal(passive.typesafe.available, true);
  assert.equal(passive.cloudflare.available, true);
  assert.equal(passive.ollama.checked, false);

  // 2. checkOllama: true probes /api/tags and /api/version
  const active = await jevMod.detectDecisionProviders({ checkOllama: true, fetchFn: fakeFetch });
  assert.equal(active.ollama.available, true);
  assert.equal(active.ollama.model, "clef-flash:9b-mxfp8");

  // 3. Ordered failover: TypeSafe 500 -> Cloudflare succeeds!
  const decisionConfig = {
    ...configCore.DEFAULT_CONFIG,
    jevEnabled: true,
    jevConsent: true,
    cloudflareEnabled: true,
    cloudflareConsent: true,
    ollamaEnabled: true,
    ollamaOrigin: "http://127.0.0.1:11434",
    decisionOrder: ["typesafe", "cloudflare", "ollama"],
  };
  const routed = await jevMod.queryDecisionRouting("fix the checkout coupon alignment on mobile", {
    decisionConfig,
    providerStatus: active,
    fetchFn: fakeFetch,
  });
  assert.equal(routed.provider, "cloudflare");
  assert.equal(routed.historyTier, "clef");

  // 4. Ollama receives deeply scrubbed prompts (never raw secret!)
  const ollamaOnly = {
    ...configCore.DEFAULT_CONFIG,
    ollamaEnabled: true,
    ollamaOrigin: "http://127.0.0.1:11434",
    decisionOrder: ["ollama", "typesafe", "cloudflare"],
  };
  fetchCalls.length = 0;
  const fakeSecret = ["sk-ant-api03", "SECRETVALUE12345678901234567890"].join("-");
  const olRouted = await jevMod.queryDecisionRouting(`rotate key ${fakeSecret} in auth.ts`, {
    decisionConfig: ollamaOnly,
    providerStatus: active,
    fetchFn: fakeFetch,
  });
  assert.equal(olRouted.provider, "ollama");
  assert.equal(olRouted.historyTier, "ollama");
  assert.ok(!fetchCalls.at(-1).body.includes("SECRETVALUE1234567890"), "secret must be scrubbed even for local Ollama");

  // 5. P1-8: Place judging & QA stay strictly on TypeSafe Jev until Clef thresholds are measured!
  fetchCalls.length = 0;
  await assert.rejects(
    () =>
      jevMod.queryDecisionPlaceDestination(
        "fix the checkout header in kestrel",
        [{ place: { path: "/work/kestrel", name: "kestrel", nicknames: [] }, surface: "kestrel", isCurrent: false }],
        { decisionConfig: ollamaOnly, providerStatus: active, fetchFn: fakeFetch },
      ),
    /No System One provider/,
  );
  assert.equal(fetchCalls.length, 0);

  await assert.rejects(
    () =>
      jevMod.queryDecisionInterrogation(
        {
          state: { raw: "fix auth", brief: "fix auth" },
          questions: { ok: { type: "noul", instructions: "ok?", criteria: { true: "yes", false: "no" } } },
        },
        { decisionConfig: ollamaOnly, providerStatus: active, fetchFn: fakeFetch },
      ),
    /No System One provider/,
  );

  // When TypeSafe IS in the chain, QA runs on TypeSafe, scrubs secrets, and keeps full 12s QA budget (P2-4)
  const qaSecret = ["sk-ant-api03", "QASECRETVALUE98765432109876543210"].join("-");
  const sleepLimits = [];
  const qaFetch = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), body: init.body ? String(init.body) : "" });
    const parsed = JSON.parse(String(init.body));
    return {
      ok: true,
      status: 200,
      json: async () => ({ model: jevCore.JEV_MODEL, answers: honestAnswers(parsed.questions) }),
      text: async () => "",
    };
  };
  fetchCalls.length = 0;
  const qaRes = await jevMod.queryDecisionInterrogation(
    {
      state: { raw: `fix auth with ${qaSecret}`, brief: "fix auth" },
      questions: { ok: { type: "noul", instructions: "ok?", criteria: { true: "yes", false: "no" } } },
    },
    {
      decisionConfig,
      providerStatus: active,
      sleep: (ms) => {
        sleepLimits.push(ms);
        return new Promise(() => {});
      },
      fetchFn: qaFetch,
    },
  );
  assert.equal(qaRes.provider, "typesafe");
  assert.ok(
    sleepLimits.some((ms) => ms >= 11500),
    `QA must retain D86 12s deadline instead of clipping at 10s (got ${sleepLimits})`,
  );
  assert.ok(
    !fetchCalls.at(-1).body.includes("QASECRETVALUE9876543210"),
    "postDecisionChain scrubs secrets in QA state too",
  );

  // 6. P2-1: When consentedOllamaOrigin mismatches current OLLAMA_HOST, detectDecisionProviders makes ZERO HTTP GETs
  host.files.set(
    `${SANDBOX_HOME}/.env`,
    [`TYPESAFE_API_KEY=${["ts", "secret_1234567890"].join("_")}`, "OLLAMA_HOST=https://other-ollama.example.com"].join(
      "\n",
    ),
  );
  fetchCalls.length = 0;
  const mismatchedProbe = await jevMod.detectDecisionProviders({
    forceRefresh: true,
    checkOllama: true,
    consentedOllamaOrigin: "http://127.0.0.1:11434",
    fetchFn: fakeFetch,
  });
  assert.equal(fetchCalls.length, 0, "mismatched OLLAMA_HOST must skip HTTP GET entirely");
  assert.equal(mismatchedProbe.ollama.checked, true);
  assert.equal(mismatchedProbe.ollama.available, false);
  assert.equal(mismatchedProbe.ollama.origin, "https://other-ollama.example.com");

  // Restore ~/.env for testDecisionProvider checks
  host.files.set(
    `${SANDBOX_HOME}/.env`,
    [
      `TYPESAFE_API_KEY=${["ts", "secret_1234567890"].join("_")}`,
      `CLOUDFLARE_API_TOKEN=${["cf", "secret_1234567890"].join("_")}`,
      "CLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef",
    ].join("\n"),
  );

  // 7. testDecisionProvider works for Cloudflare and Ollama
  const olTest = await jevMod.testDecisionProvider("ollama", { fetchFn: fakeFetch });
  assert.equal(olTest.ok, true);
  assert.equal(olTest.model, "clef-flash:9b-mxfp8");
  const cfTest = await jevMod.testDecisionProvider("cloudflare", { fetchFn: fakeFetch });
  assert.equal(cfTest.ok, true);
});

test("rewrite-pipeline P1-7: Ollama-only launch routes via Ollama while keeping rewrite & Team Lead identical to Jev-off", async () => {
  const harnesses = catalog.resolveAvailableHarnesses([
    { key: "claude", name: "Claude Code", run: ["claude"], installed: true },
    { key: "codex", name: "Codex", run: ["codex"], installed: true },
  ]);
  const draft =
    "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";
  const baseJob = {
    rawPrompt: draft,
    launchMode: "translate",
    jevEnabled: false,
    jevAvailable: false,
    availableHarnesses: harnesses,
    authMap: { claude: { status: "ready" }, codex: { status: "ready" } },
  };
  const runPipe = async (job, queryRoutingJev) => {
    let sentUserPayload = null;
    const res = await rewritePipeline.runLaunchPipeline(job, {
      callTranslator: async ({ userPayload }) => {
        sentUserPayload = userPayload;
        return {
          ok: true,
          structured: {
            title: "Speed up checkout",
            rewritten_prompt: "Profile coupon loading, fix mobile spacing, and add tests.",
            workstreams: [],
          },
        };
      },
      queryRoutingJev,
    });
    return { sentUserPayload, res };
  };

  const off = await runPipe(baseJob, undefined);
  const ollamaOnly = await runPipe(
    {
      ...baseJob,
      jevAvailable: true,
      systemOneOnlyNonJev: true,
      decisionConfig: { ...configCore.DEFAULT_CONFIG, ollamaEnabled: true, ollamaOrigin: "http://127.0.0.1:11434" },
      providerStatus: {
        typesafe: { checked: true, available: false, source: null },
        cloudflare: { checked: true, available: false, source: null },
        ollama: {
          checked: true,
          available: true,
          origin: "http://127.0.0.1:11434",
          baseUrl: "http://127.0.0.1:11434",
          loopback: true,
          model: "clef-flash:9b-mxfp8",
          pulledModels: ["clef-flash:9b-mxfp8"],
          version: "0.40.19",
          tooOld: false,
          error: null,
        },
      },
    },
    async () => ({
      provider: "ollama",
      historyTier: "ollama",
      model: "clef-flash:9b-mxfp8",
      answers: { ...honestAnswers(jevCore.JEV_QUESTIONS), needs_prompt_translation: { noul: 0.85 } },
      latencyMs: 320,
    }),
  );
  assert.ok(off.sentUserPayload.includes("TypeSafe Jev Decision Model: not configured"));
  assert.ok(
    ollamaOnly.sentUserPayload.includes("TypeSafe Jev Decision Model: not configured"),
    "Ollama-only must not claim TypeSafe Jev is configured in translator payload",
  );
  assert.ok(
    !ollamaOnly.res.finalPrompt.includes("TypeSafe Jev"),
    "Ollama-only must not inject TypeSafe Jev instructions into launched prompt",
  );
  assert.equal(ollamaOnly.res.plan.tier, "ollama");
});

test("submit-core: consent notices for Cloudflare, Ollama (local vs remote + hardware requirements), and quota auto-switch", () => {
  assert.match(submitCore.CLOUDFLARE_ROUTING_NOTICE, /Cloudflare Workers AI/);
  assert.match(submitCore.CLOUDFLARE_ROUTING_NOTICE, /free daily allowance/i);
  assert.ok(
    !submitCore.CLOUDFLARE_ROUTING_NOTICE.includes("for QA checks"),
    "Cloudflare notice must not claim QA checks run on Clef",
  );
  assert.match(submitCore.OLLAMA_REQUIREMENTS_NOTE, /11-12 GB/);
  assert.match(submitCore.OLLAMA_REQUIREMENTS_NOTE, /Apple Silicon/);
  assert.match(submitCore.OLLAMA_REQUIREMENTS_NOTE, /CPU-only/);
  assert.match(submitCore.OLLAMA_REQUIREMENTS_NOTE, /Cloudflare Workers AI/);
  assert.match(submitCore.ollamaRoutingNotice("http://127.0.0.1:11434", true), /Drafts stay local/);
  assert.match(submitCore.ollamaRoutingNotice("https://ollama.example.com", false), /https:\/\/ollama\.example\.com/);
  assert.match(submitCore.ollamaRoutingNotice("https://ollama.example.com", false), /sends scrubbed drafts there/i);
  assert.match(submitCore.QUOTA_AUTOSWITCH_NOTICE, /^On by default when Agent is Auto/);
  assert.match(submitCore.QUOTA_AUTOSWITCH_NOTICE, /never overridden/);
  assert.match(submitCore.QUOTA_AUTOSWITCH_NOTICE, /Turn off to show a switch button instead/);
  assert.match(submitCore.QUOTA_MIGRATION_NOTICE, /now switches agents automatically/);
  assert.ok(submitCore.QUOTA_MIGRATION_NOTICE.startsWith(DISPLAY_NAME), "the line is from the mod, by its name");
});
