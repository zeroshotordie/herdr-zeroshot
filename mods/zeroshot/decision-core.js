// Multi-provider System One specification (TypeSafe Jev, Cloudflare Workers AI Clef, local Ollama Clef Flash).
// Pure ES module (zero "herdr" or UI imports): runs identically in Node and Herdr's engine
// (no Intl, no URL dependency, no AbortController, no Buffer; external keys checked strictly).

import { checkJevAnswers, JEV_API_URL, JEV_MODEL, parseEnvForKeys } from "./jev-core.js";

/** @typedef {"typesafe" | "cloudflare" | "ollama"} DecisionProviderId */

export const DECISION_PROVIDER_IDS = Object.freeze(
  /** @type {DecisionProviderId[]} */ (["typesafe", "cloudflare", "ollama"]),
);
export const CLOUDFLARE_MODELS = Object.freeze(["clef", "clef-flash"]);
export const OLLAMA_KNOWN_MODELS = Object.freeze(["clef-flash:9b-mxfp8", "clef-flash:9b-q8_0", "clef-flash:9b"]);
export const OLLAMA_MIN_VERSION = "0.40.1";
export const DEFAULT_OLLAMA_ORIGIN = "http://127.0.0.1:11434";

export const CLOUDFLARE_KEY_NAMES = Object.freeze(["CLOUDFLARE_API_TOKEN"]);
export const CLOUDFLARE_ACCOUNT_KEY_NAMES = Object.freeze(["CLOUDFLARE_ACCOUNT_ID"]);
export const OLLAMA_HOST_KEY_NAMES = Object.freeze(["OLLAMA_HOST"]);

/**
 * Every timeout and budget constant for the System One provider chain, in one place (D75, D100-D102).
 */
export const DECISION_LIMITS = Object.freeze({
  launchChainBudgetMs: 10000,
  launchLocalOnlyBudgetMs: 15000,
  previewCloudBudgetMs: 10000,
  previewLocalBudgetMs: 15000,
  qaBudgetMs: 12000,
  ollamaProbeTimeoutMs: 2500,
  previewDebounceCloudMs: 350,
  previewDebounceLocalMs: 750,
  retry429WaitMs: 1000,
  maxStandardChars: 32000,
});

/**
 * Provider metadata registry.
 * @typedef {object} DecisionProviderDef
 * @property {DecisionProviderId} id
 * @property {string} label
 * @property {string} short
 * @property {"jev" | "clef" | "ollama"} historyTier
 * @property {boolean} local
 * @property {boolean} nativeConfidence
 * @property {boolean} supportsLongContext
 * @property {string} defaultModel
 * @property {readonly string[]} models
 * @property {number} deadlineMs
 */

/** @type {Readonly<Record<DecisionProviderId, DecisionProviderDef>>} */
export const DECISION_PROVIDERS = Object.freeze({
  typesafe: Object.freeze({
    id: "typesafe",
    label: "TypeSafe Jev",
    short: "Jev",
    historyTier: "jev",
    local: false,
    nativeConfidence: true,
    supportsLongContext: true,
    defaultModel: JEV_MODEL,
    models: Object.freeze([JEV_MODEL]),
    deadlineMs: 10000,
  }),
  cloudflare: Object.freeze({
    id: "cloudflare",
    label: "Cloudflare Workers AI",
    short: "Clef (CF)",
    historyTier: "clef",
    local: false,
    nativeConfidence: false,
    supportsLongContext: false,
    defaultModel: "clef",
    models: CLOUDFLARE_MODELS,
    deadlineMs: 10000,
  }),
  ollama: Object.freeze({
    id: "ollama",
    label: "Ollama (Local Clef)",
    short: "Clef (Local)",
    historyTier: "ollama",
    local: true,
    nativeConfidence: false,
    supportsLongContext: false,
    defaultModel: "clef-flash:9b-mxfp8",
    models: OLLAMA_KNOWN_MODELS,
    deadlineMs: 15000,
  }),
});

/** Fixed failure codes crossing the decision-provider boundary (zero untrusted body prose). */
export const DECISION_FAILURE_MESSAGES = Object.freeze({
  no_key: "Credentials are missing",
  key_refused: "API key or token was refused",
  daily_allowance: "Cloudflare free daily allowance is used up",
  rate_limited: "Provider rate limit reached",
  model_missing: "Clef model is not pulled in Ollama yet",
  model_unsupported: `Ollama is too old or model is not a System One model (needs Ollama ${OLLAMA_MIN_VERSION}+)`,
  timeout: "Decision provider timed out",
  unreachable: "Decision provider could not be reached",
  provider_error: "Decision provider returned an HTTP error",
  invalid_response: "Decision provider returned an unreadable reply",
  origin_changed: "Ollama host changed since you turned it on",
  insecure_host: "Non-local Ollama host must use https://",
});

/** @typedef {keyof typeof DECISION_FAILURE_MESSAGES} DecisionFailureCode */

/**
 * @param {unknown} v
 * @returns {v is Record<string, unknown>}
 */
function isPlainObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * @param {unknown} id
 * @returns {id is DecisionProviderId}
 */
export function isDecisionProviderId(id) {
  return typeof id === "string" && Object.hasOwn(DECISION_PROVIDERS, id);
}

/**
 * Normalize an ordered decision provider list into a deduplicated permutation of all 3 known providers.
 * @param {unknown} raw
 * @returns {DecisionProviderId[]}
 */
export function normalizeDecisionOrder(raw) {
  /** @type {DecisionProviderId[]} */
  const out = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isDecisionProviderId(item) && !out.includes(item)) out.push(item);
    }
  }
  for (const id of DECISION_PROVIDER_IDS) {
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * Validate a Cloudflare model id strictly against the two measured names (interpolated into URL path).
 * @param {unknown} raw
 * @returns {"clef" | "clef-flash"}
 */
export function normalizeCloudflareModel(raw) {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return s === "clef-flash" ? "clef-flash" : "clef";
}

const SAFE_OLLAMA_CLEF_TAG_RE = /^clef(?:-flash)?(?::[a-z0-9][a-z0-9._-]{0,31})?$/i;

/**
 * Validate a saved Ollama model preference ("auto" or a safe Clef tag).
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeOllamaModel(raw) {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || s.toLowerCase() === "auto") return "auto";
  if (s.includes("..") || !SAFE_OLLAMA_CLEF_TAG_RE.test(s)) return "auto";
  return s;
}

/**
 * Strictly validate a Cloudflare 32-hex account ID (prevents URL path injection).
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeCloudflareAccountId(raw) {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return /^[0-9a-f]{32}$/.test(s) ? s : null;
}

/**
 * Whether an extracted hostname is strictly loopback (`localhost`, `127.0.0.0/8`, or `[::1]`).
 * Rejects `localhost.example` and every non-loopback name or IP (P0-2).
 * @param {string} host
 * @returns {boolean}
 */
export function isLoopbackHostname(host) {
  const h = String(host ?? "")
    .trim()
    .toLowerCase();
  if (h === "localhost" || h === "[::1]" || h === "::1") return true;
  const ipv4 = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!ipv4) return false;
  return Number(ipv4[1]) <= 255 && Number(ipv4[2]) <= 255 && Number(ipv4[3]) <= 255;
}

/**
 * Parse `OLLAMA_HOST` purely in JS (no `URL` constructor dependency).
 * Maps wildcard bind addresses `0.0.0.0` and `[::]` to `127.0.0.1` (P0-2).
 * Rejects userinfo (`@`), control chars, spaces, non-http(s) schemes, and plain `http:` on non-loopback hosts.
 *
 * @param {unknown} raw
 * @returns {{ ok: boolean, origin: string | null, baseUrl: string | null, loopback: boolean, errorCode: DecisionFailureCode | null }}
 */
export function parseOllamaHost(raw) {
  const input = typeof raw === "string" ? raw.trim() : "";
  if (!input) {
    return {
      ok: true,
      origin: DEFAULT_OLLAMA_ORIGIN,
      baseUrl: DEFAULT_OLLAMA_ORIGIN,
      loopback: true,
      errorCode: null,
    };
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejects control characters in host input
  if (/[\s\u0000-\u001f\u007f@?#\\]/.test(input)) {
    return { ok: false, origin: null, baseUrl: null, loopback: false, errorCode: "unreachable" };
  }

  let scheme = "http";
  let rest = input;
  let explicitScheme = false;
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(input);
  if (schemeMatch) {
    scheme = schemeMatch[1].toLowerCase();
    rest = schemeMatch[2];
    explicitScheme = true;
    if (scheme !== "http" && scheme !== "https") {
      return { ok: false, origin: null, baseUrl: null, loopback: false, errorCode: "unreachable" };
    }
  } else if (input.includes("://")) {
    return { ok: false, origin: null, baseUrl: null, loopback: false, errorCode: "unreachable" };
  }

  const slash = rest.indexOf("/");
  const hostPort = slash < 0 ? rest : rest.slice(0, slash);
  const pathPart = slash < 0 ? "" : rest.slice(slash).replace(/\/+$/, "");
  if (pathPart.includes("..")) {
    return { ok: false, origin: null, baseUrl: null, loopback: false, errorCode: "unreachable" };
  }

  const hpMatch = /^(\[[0-9a-f:]+\]|[a-z0-9.-]*)(?::(\d{1,5}))?$/i.exec(hostPort);
  if (!hpMatch) {
    return { ok: false, origin: null, baseUrl: null, loopback: false, errorCode: "unreachable" };
  }

  let host = (hpMatch[1] || "127.0.0.1").toLowerCase();
  // Map standard Ollama wildcard server-bind addresses to loopback client address.
  if (host === "0.0.0.0" || host === "[::]" || host === "[0:0:0:0:0:0:0:0]") {
    host = "127.0.0.1";
  }
  if (!host || host.startsWith(".") || host.endsWith(".") || host.includes("..")) {
    return { ok: false, origin: null, baseUrl: null, loopback: false, errorCode: "unreachable" };
  }

  const portStr = hpMatch[2] ?? (!explicitScheme ? "11434" : scheme === "https" ? "443" : "80");
  const portNum = Number(portStr);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return { ok: false, origin: null, baseUrl: null, loopback: false, errorCode: "unreachable" };
  }

  const loopback = isLoopbackHostname(host);
  if (!loopback && scheme !== "https") {
    return { ok: false, origin: null, baseUrl: null, loopback: false, errorCode: "insecure_host" };
  }

  const defaultPort = (scheme === "http" && portNum === 80) || (scheme === "https" && portNum === 443);
  const origin = defaultPort ? `${scheme}://${host}` : `${scheme}://${host}:${portNum}`;
  return { ok: true, origin, baseUrl: `${origin}${pathPart}`, loopback, errorCode: null };
}

/**
 * Normalize a saved consented Ollama origin from settings.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeOllamaOrigin(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const parsed = parseOllamaHost(raw);
  return parsed.ok ? parsed.origin : null;
}

/**
 * Compare semver string `v` against `min`. Pre-releases come before their release (`0.40.1-rc1 < 0.40.1`).
 * Source builds reporting `0.0.0` return false (not treated as too old).
 * @param {unknown} version
 * @param {string} [min]
 * @returns {boolean}
 */
export function isOllamaVersionTooOld(version, min = OLLAMA_MIN_VERSION) {
  if (typeof version !== "string") return false;
  const trimmed = version.trim();
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/.test(trimmed) || trimmed.startsWith("0.0.0")) return false;
  const dash = trimmed.indexOf("-");
  const core = (dash < 0 ? trimmed : trimmed.slice(0, dash)).split(".").map((n) => Number.parseInt(n, 10));
  const pre = dash >= 0 ? trimmed.slice(dash + 1) : "";
  const floor = min.split(".").map((n) => Number.parseInt(n, 10));
  for (let i = 0; i < floor.length; i++) {
    const a = Number.isNaN(core[i]) ? 0 : (core[i] ?? 0);
    const b = floor[i] ?? 0;
    if (a !== b) return a < b;
  }
  return Boolean(pre);
}

/**
 * Preferred Ollama Clef Flash tags for this machine's platform/architecture.
 * Inside Herdr's engine `arch` is unavailable, so `macos` defaults to Apple Silicon (`mxfp8`)
 * unless an Intel architecture (`x64`/`x86_64`/`ia32`) is explicitly known; Linux and Windows
 * always prefer the portable GGUF build (`q8_0`).
 * @param {{ platform?: string, arch?: string }} [machine]
 * @returns {string[]}
 */
export function preferredOllamaModels({ platform = "", arch = "" } = {}) {
  const isMac = platform === "darwin" || platform === "macos";
  const isIntel = arch === "x64" || arch === "x86_64" || arch === "ia32";
  const isAppleSilicon = isMac && !isIntel;
  return isAppleSilicon
    ? ["clef-flash:9b-mxfp8", "clef-flash:9b-q8_0", "clef-flash:9b"]
    : ["clef-flash:9b-q8_0", "clef-flash:9b", "clef-flash:9b-mxfp8"];
}

/**
 * Platform-appropriate `ollama pull` command for Settings and error hints.
 * @param {{ platform?: string, arch?: string, configuredModel?: string }} [opts]
 * @returns {string}
 */
export function recommendedOllamaPullCommand({ platform = "", arch = "", configuredModel = "auto" } = {}) {
  const want = normalizeOllamaModel(configuredModel);
  const tag = want !== "auto" ? want : preferredOllamaModels({ platform, arch })[0];
  return `ollama pull ${tag}`;
}

/**
 * Select the ready Ollama Clef Flash model from `/api/tags` JSON.
 * @param {unknown} tagsJson
 * @param {string} [configuredModel]
 * @param {{ platform?: string, arch?: string }} [machine]
 * @returns {{ ready: boolean, model: string | null, pulledModels: string[], recommendedPull: string }}
 */
export function pickOllamaModel(tagsJson, configuredModel = "auto", machine = {}) {
  const preferred = preferredOllamaModels(machine);
  const want = normalizeOllamaModel(configuredModel);
  const recommendedPull = want !== "auto" ? want : preferred[0];
  const rawModels = isPlainObj(tagsJson) && Array.isArray(tagsJson.models) ? tagsJson.models : [];
  /** @type {string[]} */
  const pulled = [];
  for (const entry of rawModels) {
    if (!isPlainObj(entry)) continue;
    const name =
      typeof entry.name === "string" ? entry.name.trim() : typeof entry.model === "string" ? entry.model.trim() : "";
    if (name && SAFE_OLLAMA_CLEF_TAG_RE.test(name) && !pulled.includes(name)) pulled.push(name);
  }
  if (want !== "auto") {
    const exact = pulled.find((m) => m.toLowerCase() === want.toLowerCase()) ?? null;
    return { ready: Boolean(exact), model: exact, pulledModels: pulled, recommendedPull };
  }
  for (const tag of preferred) {
    const match = pulled.find((m) => m.toLowerCase() === tag.toLowerCase());
    if (match) return { ready: true, model: match, pulledModels: pulled, recommendedPull };
  }
  if (pulled.length > 0) return { ready: true, model: pulled[0], pulledModels: pulled, recommendedPull };
  return { ready: false, model: null, pulledModels: [], recommendedPull };
}

/**
 * Extract named credentials from user-owned env/rc file content (delegates parsing to parseEnvForKeys).
 * @param {unknown} content
 * @param {readonly string[]} keyNames
 * @returns {{ keyName: string, value: string } | null}
 */
export function parseEnvKey(content, keyNames) {
  return parseEnvForKeys(content, [...keyNames]);
}

/**
 * TypeSafe's linear confidence formula (from routr/src/advice/systemone.ts), used to normalize
 * Clef's entropy-based confidence onto TypeSafe's scale for consistent diagnostics and History.
 * @param {string} type "choice" or "score"
 * @param {Record<string, number> | null | undefined} probabilities
 * @returns {number | undefined}
 */
export function computeNormalizedConfidence(type, probabilities) {
  if (!isPlainObj(probabilities)) return undefined;
  const entries = Object.entries(probabilities).filter(([, v]) => typeof v === "number" && Number.isFinite(v));
  const n = entries.length;
  if (n === 0) return undefined;
  if (type === "choice") {
    if (n < 2) return 1;
    const maxP = Math.max(...entries.map(([, v]) => v));
    return Math.max(0, Math.min(1, (maxP - 1 / n) / (1 - 1 / n)));
  }
  if (type === "score") {
    if (n < 2) return 1;
    const sorted = entries.sort(([a], [b]) => Number(a) - Number(b)).map(([, v]) => v);
    let bestIdx = 0;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] > sorted[bestIdx]) bestIdx = i;
    }
    let mad = 0;
    let madEven = 0;
    const mid = (n - 1) / 2;
    for (let i = 0; i < n; i++) {
      mad += sorted[i] * Math.abs(i - bestIdx);
      madEven += Math.abs(i - mid) / n;
    }
    if (madEven <= 0) return 1;
    return Math.max(0, Math.min(1, 1 - mad / madEven));
  }
  return undefined;
}

/**
 * Normalize validated answers from any System One provider onto TypeSafe's confidence scale.
 * @param {import("./jev-core.js").JevAnswers} answers
 * @param {{ nativeConfidence?: boolean }} [opts]
 * @returns {import("./jev-core.js").JevAnswers}
 */
export function normalizeProviderAnswers(answers, { nativeConfidence = false } = {}) {
  if (nativeConfidence || !isPlainObj(answers)) return answers;
  /** @type {[string, import("./jev-core.js").JevAnswer][]} */
  const out = [];
  for (const [key, ans] of Object.entries(answers)) {
    if (!isPlainObj(ans)) continue;
    const type = typeof ans.choice === "string" ? "choice" : typeof ans.score === "number" ? "score" : "noul";
    const normConf = computeNormalizedConfidence(type, ans.probabilities);
    out.push([key, normConf === undefined ? ans : { ...ans, confidence: Math.round(normConf * 10000) / 10000 }]);
  }
  return Object.fromEntries(out);
}

/**
 * Build the HTTP request spec for a System One provider. Never sends TypeSafe-only headers to
 * Cloudflare or Ollama (D102).
 * @param {DecisionProviderId} providerId
 * @param {object} params
 * @param {string} params.model
 * @param {{ state: unknown, questions: Record<string, import("./jev-core.js").JevQuestion> }} params.payload
 * @param {{ typesafeKey?: string | null, cloudflareToken?: string | null, cloudflareAccountId?: string | null }} [params.secrets]
 * @param {string | null} [params.ollamaBaseUrl]
 * @param {boolean} [params.useLongContext]
 * @returns {{ ok: true, url: string, headers: Record<string, string>, body: Record<string, unknown> } | { ok: false, code: DecisionFailureCode }}
 */
export function buildProviderRequest(
  providerId,
  { model, payload, secrets = {}, ollamaBaseUrl = DEFAULT_OLLAMA_ORIGIN, useLongContext = false },
) {
  if (providerId === "typesafe") {
    if (!secrets.typesafeKey) return { ok: false, code: "no_key" };
    /** @type {Record<string, string>} */
    const headers = {
      Authorization: `Bearer ${secrets.typesafeKey}`,
      "Content-Type": "application/json",
    };
    if (useLongContext) headers["TypeSafe-Danger-Zone-Long-Context"] = "true";
    return {
      ok: true,
      url: JEV_API_URL,
      headers,
      body: { model: model || JEV_MODEL, state: payload.state, questions: payload.questions },
    };
  }

  if (providerId === "cloudflare") {
    const accountId = normalizeCloudflareAccountId(secrets.cloudflareAccountId);
    if (!secrets.cloudflareToken || !accountId) return { ok: false, code: "no_key" };
    const cfModel = normalizeCloudflareModel(model);
    return {
      ok: true,
      url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/cloudflare/${cfModel}`,
      headers: {
        Authorization: `Bearer ${secrets.cloudflareToken}`,
        "Content-Type": "application/json",
      },
      body: { state: payload.state, questions: payload.questions },
    };
  }

  if (providerId === "ollama") {
    const host = parseOllamaHost(ollamaBaseUrl);
    if (!host.ok || !host.baseUrl) return { ok: false, code: host.errorCode ?? "unreachable" };
    const tag = normalizeOllamaModel(model);
    if (tag === "auto") return { ok: false, code: "model_missing" };
    return {
      ok: true,
      url: `${host.baseUrl}/v1/systemone`,
      headers: { "Content-Type": "application/json" },
      body: { model: tag, state: payload.state, questions: payload.questions, keep_alive: "15m" },
    };
  }

  return { ok: false, code: "provider_error" };
}

/**
 * Map a non-2xx HTTP reply to a fixed failure code (zero raw body prose crosses the boundary).
 * @param {DecisionProviderId} providerId
 * @param {number} status
 * @param {string} [bodyText]
 * @param {unknown} [bodyJson]
 * @returns {DecisionFailureCode}
 */
export function classifyProviderHttpFailure(providerId, status, bodyText = "", bodyJson = null) {
  if (status === 401 || status === 403) return "key_refused";
  if (providerId === "cloudflare" && isPlainObj(bodyJson) && Array.isArray(bodyJson.errors)) {
    const codes = bodyJson.errors.map((e) => (isPlainObj(e) ? e.code : null));
    if (codes.includes(3036) || codes.includes(4006)) return "daily_allowance";
    if (codes.includes(3040)) return "rate_limited";
    if (codes.includes(5007)) return "model_missing";
  }
  if (providerId === "ollama") {
    if (status === 404) return "model_missing";
    if (/does not support decision|non-finite logit/i.test(String(bodyText ?? ""))) return "model_unsupported";
  }
  if (status === 429 || status === 529) return "rate_limited";
  return "provider_error";
}

/**
 * Unwrap and validate a 2xx JSON response from any System One provider (D22, D101).
 * @param {DecisionProviderId} providerId
 * @param {unknown} rawJson
 * @param {Record<string, import("./jev-core.js").JevQuestion>} questions
 * @param {string} requestedModel
 * @returns {{ ok: true, model: string, answers: import("./jev-core.js").JevAnswers, usage: Record<string, unknown> } | { ok: false, code: DecisionFailureCode }}
 */
export function unwrapAndValidateProviderReply(providerId, rawJson, questions, requestedModel) {
  if (!isPlainObj(rawJson)) return { ok: false, code: "invalid_response" };

  /** @type {Record<string, unknown> | null} */
  let inner = rawJson;
  if (providerId === "cloudflare") {
    if (rawJson.success === false) {
      return { ok: false, code: classifyProviderHttpFailure("cloudflare", 200, "", rawJson) };
    }
    inner = isPlainObj(rawJson.result) ? rawJson.result : null;
    if (!inner) return { ok: false, code: "invalid_response" };
  }

  let checked;
  try {
    checked = checkJevAnswers(/** @type {import("./jev-core.js").JevAnswers} */ (inner.answers), questions);
  } catch {
    return { ok: false, code: "invalid_response" };
  }

  const def = DECISION_PROVIDERS[providerId];
  const answers = normalizeProviderAnswers(checked, { nativeConfidence: def.nativeConfidence });
  const model = typeof inner.model === "string" && inner.model.trim() ? inner.model.trim() : requestedModel;
  const usage = isPlainObj(inner.usage) ? inner.usage : {};
  return { ok: true, model, answers, usage };
}

/**
 * Status snapshot for each System One provider (never holds raw API keys or tokens).
 * @typedef {object} DecisionProviderStatus
 * @property {{ checked?: boolean, available: boolean, source: string | null }} typesafe
 * @property {{ checked?: boolean, available: boolean, source: string | null }} cloudflare
 * @property {{ checked?: boolean, available: boolean, origin: string | null, baseUrl: string | null, loopback: boolean, model: string | null, pulledModels: string[], version: string | null, tooOld: boolean, error: string | null }} ollama
 */

/**
 * One resolved provider target in the active ordered chain.
 * @typedef {object} ActiveDecisionTarget
 * @property {DecisionProviderId} provider
 * @property {string} model
 * @property {DecisionProviderDef} def
 */

/**
 * Resolve the ordered list of enabled, consented, and ready System One providers (D9, D100).
 *   - TypeSafe requires `jevEnabled && jevConsent && status.typesafe.available`.
 *   - Cloudflare requires `cloudflareEnabled && cloudflareConsent && status.cloudflare.available`.
 *   - Ollama requires `ollamaEnabled && ollamaOrigin === status.ollama.origin && status.ollama.available && !tooOld`.
 *
 * @param {Partial<import("./config-core.js").Config> | null} config
 * @param {Partial<DecisionProviderStatus> | null} status
 * @returns {ActiveDecisionTarget[]}
 */
export function resolveDecisionChain(config, status) {
  if (!config || !status) return [];
  const order = normalizeDecisionOrder(config.decisionOrder);
  /** @type {ActiveDecisionTarget[]} */
  const active = [];
  for (const id of order) {
    if (id === "typesafe") {
      if (config.jevEnabled === true && config.jevConsent === true && status.typesafe?.available === true) {
        active.push({ provider: "typesafe", model: JEV_MODEL, def: DECISION_PROVIDERS.typesafe });
      }
    } else if (id === "cloudflare") {
      if (
        config.cloudflareEnabled === true &&
        config.cloudflareConsent === true &&
        status.cloudflare?.available === true
      ) {
        active.push({
          provider: "cloudflare",
          model: normalizeCloudflareModel(config.cloudflareModel),
          def: DECISION_PROVIDERS.cloudflare,
        });
      }
    } else if (id === "ollama") {
      const st = status.ollama;
      const consented = normalizeOllamaOrigin(config.ollamaOrigin);
      if (
        config.ollamaEnabled === true &&
        consented !== null &&
        st?.available === true &&
        !st.tooOld &&
        st.origin === consented &&
        typeof st.model === "string" &&
        st.model.length > 0
      ) {
        active.push({ provider: "ollama", model: st.model, def: DECISION_PROVIDERS.ollama });
      }
    }
  }
  return active;
}

/**
 * Whether any System One provider (TypeSafe, Cloudflare, or Ollama) is currently consented and enabled in config.
 * @param {Partial<import("./config-core.js").Config> | null} config
 * @returns {boolean}
 */
export function anySystemOneConfigured(config) {
  if (!config) return false;
  return Boolean(
    (config.jevEnabled === true && config.jevConsent === true) ||
      (config.cloudflareEnabled === true && config.cloudflareConsent === true) ||
      (config.ollamaEnabled === true && normalizeOllamaOrigin(config.ollamaOrigin) !== null),
  );
}

/**
 * Whether Cloudflare Workers AI consent has lapsed because credentials disappeared (mirrors cloudRoutingLapsed).
 * @param {Partial<import("./config-core.js").Config> | null} config
 * @param {{ checked?: boolean, available?: boolean } | null | undefined} status
 * @returns {boolean}
 */
export function cloudflareRoutingLapsed(config, status) {
  return (
    config?.cloudflareEnabled === true &&
    config?.cloudflareConsent === true &&
    status?.checked === true &&
    status.available !== true
  );
}

/**
 * Whether Ollama opt-in has lapsed because the resolved OLLAMA_HOST origin changed from the consented origin (P0-2).
 * @param {Partial<import("./config-core.js").Config> | null} config
 * @param {{ checked?: boolean, origin?: string | null } | null | undefined} status
 * @returns {boolean}
 */
export function ollamaOriginLapsed(config, status) {
  if (config?.ollamaEnabled !== true) return false;
  const consented = normalizeOllamaOrigin(config.ollamaOrigin);
  if (!consented) return true;
  if (status?.checked !== true) return false;
  return !status.origin || status.origin !== consented;
}

/**
 * Format a concise human engine label for the Compose footer and rationale.
 * @param {string} tier "jev" | "clef" | "ollama" | "local"
 * @param {number} [latencyMs]
 * @param {{ degraded?: boolean, degradedLabel?: string | null }} [opts]
 * @returns {string}
 */
export function formatEngineTag(tier, latencyMs = 0, { degraded = false, degradedLabel = null } = {}) {
  const time =
    latencyMs >= 1000 ? ` ${(latencyMs / 1000).toFixed(1)}s` : latencyMs > 0 ? ` ${Math.round(latencyMs)}ms` : "";
  if (tier === "jev") return `⚡ Jev${time}`;
  if (tier === "clef") return `⚡ Clef (CF)${time}`;
  if (tier === "ollama") return `⚡ Clef (Local)${time}`;
  if (degraded) return degradedLabel ? `Local (${degradedLabel})` : "Local (Jev offline)";
  return "Local";
}
