// TypeSafe System One (Jev) Herdr network & API key adapter.
//
// Security guarantees:
//   - Discovers TYPESAFE_API_KEY or JEV_TYPESAFE_API_KEY ONLY from user-owned locations
//     (appHome()/.env, ~/.env, user shell rc files, and login shell env) — NEVER reads untrusted workspace/repo .env files.
//   - NEVER returns raw key values to UI components, NEVER logs or persists keys.
//   - Sanitizes outbound payloads (redacts secret tokens and collapses OS home paths) before fetch().
//   - Enforces a bounded network timeout so a stalled socket never hangs preview or launch.
//   - Guarded by checking() so `herdr-app check` makes zero network or shell calls.

import { checking, exec, home, readTextFile, window as win } from "herdr";
import { appBaseDir } from "./config.js";
import {
  buildProviderRequest,
  CLOUDFLARE_ACCOUNT_KEY_NAMES,
  CLOUDFLARE_KEY_NAMES,
  classifyProviderHttpFailure,
  DECISION_FAILURE_MESSAGES,
  DECISION_LIMITS,
  isOllamaVersionTooOld,
  normalizeCloudflareAccountId,
  normalizeCloudflareModel,
  OLLAMA_HOST_KEY_NAMES,
  parseEnvKey,
  parseOllamaHost,
  pickOllamaModel,
  resolveDecisionChain,
  unwrapAndValidateProviderReply,
} from "./decision-core.js";
import {
  buildJevPlacePayload,
  buildJevRequestPayload,
  checkJevAnswers,
  interpretJevPlaceReply,
  JEV_API_URL,
  JEV_MODEL,
  parseEnvForKeys,
} from "./jev-core.js";
import { registerHomePath, sanitizeForNetwork } from "./rewrite-core.js";
import { isFresh } from "./time-core.js";

export {
  AFFINITY_MARGIN,
  buildJevPlacePayload,
  buildJevRequestPayload,
  decideRouteFromJev,
  decideRouteFromSignals,
  formatRouteDiagnostics,
  interpretJevPlaceReply,
  JEV_API_URL,
  JEV_KEY_NAMES,
  JEV_MODEL,
  JEV_PLACE_CHOICE_THRESHOLD,
  JEV_PLACE_DEST_THRESHOLD,
  JEV_QUESTIONS,
  JEV_SIGNAL_KEYS,
  NOUL_NO,
  NOUL_YES,
  parseEnvForKeys,
  TRANSLATION_GATE_THRESHOLD,
} from "./jev-core.js";

const DEFAULT_FETCH_TIMEOUT_MS = 10000;
const LONG_CONTEXT_TIMEOUT_MS = 20000;

let keyCache = null; // { value: string | null, source: string | null, checkedAt: number }
const KEY_CACHE_TTL_MS = 60000;

/**
 * Rejects when `promise` has not settled after `timeoutMs`. The clock is the caller's host wait:
 * Herdr's engine has a setTimeout, but calling it throws. With no wait passed, nothing bounds
 * the call.
 */
function withTimeout(promise, timeoutMs, sleep = null) {
  if (typeof sleep !== "function") return promise;
  const ms = Math.max(1000, Number(timeoutMs) || DEFAULT_FETCH_TIMEOUT_MS);
  let settled = false;
  return new Promise((resolve, reject) => {
    promise.then(
      (v) => {
        if (!settled) {
          settled = true;
          resolve(v);
        }
      },
      (e) => {
        if (!settled) {
          settled = true;
          reject(e);
        }
      },
    );
    Promise.resolve(sleep(ms)).then(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`TypeSafe API timed out after ${Math.round(ms / 1000)}s`));
      }
    });
  });
}

function sanitizePayloadDeep(value) {
  if (typeof value === "string") return sanitizeForNetwork(value);
  if (Array.isArray(value)) return value.map(sanitizePayloadDeep);
  if (value && typeof value === "object") {
    // Built in one step: in Herdr's engine, assigning a key such as "constructor" to {} throws.
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitizePayloadDeep(v)]));
  }
  return value;
}

/**
 * Strictly user-owned env/rc candidate paths (never project `.env`).
 * @param {string} h
 * @param {boolean} isWindows
 */
function userEnvCandidates(h, isWindows) {
  return [
    { path: `${appBaseDir()}/.env`, label: "herdr-app .env" },
    { path: `${h}/.env`, label: "~/.env" },
    ...(isWindows
      ? []
      : [
          { path: `${h}/.zshrc`, label: "~/.zshrc" },
          { path: `${h}/.zprofile`, label: "~/.zprofile" },
          { path: `${h}/.bashrc`, label: "~/.bashrc" },
          { path: `${h}/.config/fish/config.fish`, label: "fish config" },
        ]),
  ];
}

async function resolveKeyInternal({ forceRefresh = false } = {}) {
  if (checking()) return { value: null, source: null };
  if (!forceRefresh && keyCache && isFresh(keyCache.checkedAt, Date.now(), KEY_CACHE_TTL_MS)) {
    return { value: keyCache.value, source: keyCache.source };
  }

  // Strictly user-owned sources only — never read untrusted project/workspace `.env` files.
  const h = home().replace(/[\\/]+$/, "");
  const isWindows = win()?.platform === "windows";
  const candidates = userEnvCandidates(h, isWindows);

  const seenPaths = new Set();
  for (const c of candidates) {
    if (seenPaths.has(c.path)) continue;
    seenPaths.add(c.path);
    try {
      const text = await readTextFile(c.path);
      const found = parseEnvForKeys(text);
      if (found) {
        keyCache = { value: found.value, source: `${found.keyName} (${c.label})`, checkedAt: Date.now() };
        return { value: found.value, source: keyCache.source };
      }
    } catch {}
  }

  // Fallback to login shell environment (macOS / Linux / Windows).
  try {
    let res;
    if (win()?.platform === "windows") {
      res = await exec(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          "if ($env:TYPESAFE_API_KEY) { $env:TYPESAFE_API_KEY } elseif ($env:JEV_TYPESAFE_API_KEY) { $env:JEV_TYPESAFE_API_KEY }",
        ],
        { timeout: 3000 },
      );
    } else {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the braces are the shell's, for the shell to read
      res = await exec("sh", ["-lc", 'printf %s "${TYPESAFE_API_KEY:-$JEV_TYPESAFE_API_KEY}"'], { timeout: 3000 });
    }
    const val = String(res?.stdout ?? "").trim();
    if (res?.code === 0 && val) {
      keyCache = { value: val, source: "shell environment", checkedAt: Date.now() };
      return { value: val, source: keyCache.source };
    }
  } catch {}

  keyCache = { value: null, source: null, checkedAt: Date.now() };
  return { value: null, source: null };
}

/**
 * Safe public probe for UI & router: never reveals the raw key value.
 */
export async function detectJevKey(_unusedFolder, { forceRefresh = false } = {}) {
  const { value, source } = await resolveKeyInternal({ forceRefresh });
  return { available: Boolean(value), source };
}

export function clearJevKeyCache() {
  keyCache = null;
  decisionSecretsCache = null;
}

// ---- Multi-Provider System One (TypeSafe Jev, Cloudflare Workers AI Clef, Local Ollama Clef) ----

/**
 * @typedef {{
 *   typesafeKey: string | null,
 *   typesafeSource: string | null,
 *   cloudflareToken: string | null,
 *   cloudflareAccountId: string | null,
 *   cloudflareSource: string | null,
 *   ollamaHostRaw: string | null,
 *   checkedAt: number
 * }} DecisionSecretsCache
 */

/** @type {DecisionSecretsCache | null} */
let decisionSecretsCache = null;

/**
 * Resolve TypeSafe, Cloudflare, and OLLAMA_HOST values strictly from user-owned files & login shell.
 * Never reads project `.env` files and never exposes raw credentials to callers outside this module.
 * @param {{ forceRefresh?: boolean }} [opts]
 * @returns {Promise<DecisionSecretsCache>}
 */
async function resolveDecisionSecretsInternal({ forceRefresh = false } = {}) {
  /** @type {DecisionSecretsCache} */
  const empty = {
    typesafeKey: null,
    typesafeSource: null,
    cloudflareToken: null,
    cloudflareAccountId: null,
    cloudflareSource: null,
    ollamaHostRaw: null,
    checkedAt: Date.now(),
  };
  if (checking()) return empty;
  if (!forceRefresh && decisionSecretsCache && isFresh(decisionSecretsCache.checkedAt, Date.now(), KEY_CACHE_TTL_MS)) {
    return decisionSecretsCache;
  }

  const h = home().replace(/[\\/]+$/, "");
  const isWindows = win()?.platform === "windows";
  const candidates = userEnvCandidates(h, isWindows);

  const found = { ...empty };
  const seenPaths = new Set();
  for (const c of candidates) {
    if (seenPaths.has(c.path)) continue;
    seenPaths.add(c.path);
    try {
      const text = await readTextFile(c.path);
      if (!text) continue;
      if (!found.typesafeKey) {
        const ts = parseEnvForKeys(text);
        if (ts) {
          found.typesafeKey = ts.value;
          found.typesafeSource = `${ts.keyName} (${c.label})`;
        }
      }
      if (!found.cloudflareToken) {
        const tok = parseEnvKey(text, CLOUDFLARE_KEY_NAMES);
        if (tok) {
          found.cloudflareToken = tok.value;
          found.cloudflareSource = c.label;
        }
      }
      if (!found.cloudflareAccountId) {
        const acc = parseEnvKey(text, CLOUDFLARE_ACCOUNT_KEY_NAMES);
        const validAcc = acc ? normalizeCloudflareAccountId(acc.value) : null;
        if (validAcc) found.cloudflareAccountId = validAcc;
      }
      if (found.ollamaHostRaw === null) {
        const host = parseEnvKey(text, OLLAMA_HOST_KEY_NAMES);
        if (host) found.ollamaHostRaw = host.value;
      }
    } catch {}
  }

  // Fallback to login shell environment for any credential or OLLAMA_HOST not found in rc files.
  if (!found.typesafeKey || !found.cloudflareToken || !found.cloudflareAccountId || found.ollamaHostRaw === null) {
    try {
      let res;
      if (isWindows) {
        res = await exec(
          "powershell",
          [
            "-NoProfile",
            "-Command",
            '$t = if ($env:TYPESAFE_API_KEY) { $env:TYPESAFE_API_KEY } else { $env:JEV_TYPESAFE_API_KEY }; Write-Output ("TS=" + $t); Write-Output ("CFT=" + $env:CLOUDFLARE_API_TOKEN); Write-Output ("CFA=" + $env:CLOUDFLARE_ACCOUNT_ID); Write-Output ("OH=" + $env:OLLAMA_HOST)',
          ],
          { timeout: 3000 },
        );
      } else {
        res = await exec(
          "sh",
          [
            "-lc",
            // biome-ignore lint/suspicious/noTemplateCurlyInString: shell variable expansion for login shell
            'printf "TS=%s\\nCFT=%s\\nCFA=%s\\nOH=%s\\n" "${TYPESAFE_API_KEY:-$JEV_TYPESAFE_API_KEY}" "$CLOUDFLARE_API_TOKEN" "$CLOUDFLARE_ACCOUNT_ID" "$OLLAMA_HOST"',
          ],
          { timeout: 3000 },
        );
      }
      if (res?.code === 0 && typeof res.stdout === "string") {
        for (const line of res.stdout.split(/\r?\n/)) {
          const eq = line.indexOf("=");
          if (eq <= 0) continue;
          const k = line.slice(0, eq);
          const v = line.slice(eq + 1).trim();
          if (!v) continue;
          if (k === "TS" && !found.typesafeKey) {
            found.typesafeKey = v;
            found.typesafeSource = "shell environment";
          } else if (k === "CFT" && !found.cloudflareToken) {
            found.cloudflareToken = v;
            found.cloudflareSource = "shell environment";
          } else if (k === "CFA" && !found.cloudflareAccountId) {
            const validAcc = normalizeCloudflareAccountId(v);
            if (validAcc) found.cloudflareAccountId = validAcc;
          } else if (k === "OH" && found.ollamaHostRaw === null) {
            found.ollamaHostRaw = v;
          }
        }
      }
    } catch {}
  }

  found.checkedAt = Date.now();
  decisionSecretsCache = found;
  keyCache = { value: found.typesafeKey, source: found.typesafeSource, checkedAt: found.checkedAt };
  return found;
}

/**
 * Probe local or configured Ollama server for `/api/tags` and `/api/version`.
 * Called ONLY when Ollama is enabled or the user clicks Check/Test in Settings (zero unsolicited probes).
 * @param {string | null} ollamaHostRaw
 * @param {{ configuredModel?: string, sleep?: ((ms: number) => Promise<unknown>) | null, fetchFn?: typeof fetch }} [opts]
 */
async function probeOllamaStatus(ollamaHostRaw, { configuredModel = "auto", sleep = null, fetchFn = fetch } = {}) {
  const host = parseOllamaHost(ollamaHostRaw);
  if (!host.ok || !host.baseUrl) {
    return {
      checked: true,
      available: false,
      origin: null,
      baseUrl: null,
      loopback: false,
      model: null,
      pulledModels: /** @type {string[]} */ ([]),
      version: null,
      tooOld: false,
      error: host.errorCode ? DECISION_FAILURE_MESSAGES[host.errorCode] : "Invalid Ollama host",
    };
  }
  try {
    const [tagsRes, verRes] = await Promise.all([
      withTimeout(fetchFn(`${host.baseUrl}/api/tags`, { method: "GET" }), DECISION_LIMITS.ollamaProbeTimeoutMs, sleep)
        .then(/** @param {any} r */ (r) => (r.ok ? withTimeout(r.json(), 2000, sleep) : null))
        .catch(/** @returns {null} */ () => null),
      withTimeout(
        fetchFn(`${host.baseUrl}/api/version`, { method: "GET" }),
        DECISION_LIMITS.ollamaProbeTimeoutMs,
        sleep,
      )
        .then(/** @param {any} r */ (r) => (r.ok ? withTimeout(r.json(), 2000, sleep) : null))
        .catch(/** @returns {null} */ () => null),
    ]);
    if (!tagsRes) {
      return {
        checked: true,
        available: false,
        origin: host.origin,
        baseUrl: host.baseUrl,
        loopback: host.loopback,
        model: null,
        pulledModels: /** @type {string[]} */ ([]),
        version: null,
        tooOld: false,
        error: `Ollama is not running at ${host.origin}`,
      };
    }
    const version =
      verRes &&
      typeof verRes === "object" &&
      typeof (/** @type {Record<string, unknown>} */ (verRes).version) === "string"
        ? /** @type {string} */ (/** @type {Record<string, unknown>} */ (verRes).version)
        : null;
    const tooOld = isOllamaVersionTooOld(version);
    const proc = /** @type {{ platform?: string, arch?: string } | undefined} */ (
      /** @type {any} */ (globalThis).process
    );
    const plat = win()?.platform ?? proc?.platform ?? "";
    const arch = proc?.arch ?? "";
    const picked = pickOllamaModel(tagsRes, configuredModel, { platform: plat, arch });
    return {
      checked: true,
      available: !tooOld && picked.ready,
      origin: host.origin,
      baseUrl: host.baseUrl,
      loopback: host.loopback,
      model: picked.model,
      pulledModels: picked.pulledModels,
      version,
      tooOld,
      error: tooOld
        ? DECISION_FAILURE_MESSAGES.model_unsupported
        : !picked.ready
          ? `Run: ollama pull ${picked.recommendedPull}`
          : null,
    };
  } catch {
    return {
      checked: true,
      available: false,
      origin: host.origin,
      baseUrl: host.baseUrl,
      loopback: host.loopback,
      model: null,
      pulledModels: /** @type {string[]} */ ([]),
      version: null,
      tooOld: false,
      error: `Ollama could not be reached at ${host.origin}`,
    };
  }
}

/**
 * Safe public probe for all 3 System One providers (TypeSafe, Cloudflare Workers AI, Ollama).
 * Never reveals raw API keys or tokens; never calls Ollama over HTTP unless `checkOllama` is true
 * and (when `consentedOllamaOrigin` is supplied) the resolved origin still matches consent (P2-1).
 * @param {{ forceRefresh?: boolean, checkOllama?: boolean, consentedOllamaOrigin?: string | null,
 *   configuredOllamaModel?: string, sleep?: ((ms: number) => Promise<unknown>) | null, fetchFn?: typeof fetch }} [opts]
 * @returns {Promise<import("./decision-core.js").DecisionProviderStatus>}
 */
export async function detectDecisionProviders({
  forceRefresh = false,
  checkOllama = false,
  consentedOllamaOrigin = null,
  configuredOllamaModel = "auto",
  sleep = null,
  fetchFn = fetch,
} = {}) {
  const sec = await resolveDecisionSecretsInternal({ forceRefresh });
  const host = parseOllamaHost(sec.ollamaHostRaw);
  const pinned = consentedOllamaOrigin ? parseOllamaHost(consentedOllamaOrigin) : null;
  const originMismatch = Boolean(pinned?.ok && (!host.ok || host.origin !== pinned.origin));
  const ollama =
    checkOllama && !originMismatch
      ? await probeOllamaStatus(sec.ollamaHostRaw, { configuredModel: configuredOllamaModel, sleep, fetchFn })
      : {
          checked: originMismatch,
          available: false,
          origin: host.ok ? host.origin : null,
          baseUrl: host.ok ? host.baseUrl : null,
          loopback: host.loopback,
          model: null,
          pulledModels: /** @type {string[]} */ ([]),
          version: null,
          tooOld: false,
          error: host.ok ? null : host.errorCode ? DECISION_FAILURE_MESSAGES[host.errorCode] : null,
        };
  const cfReady = Boolean(sec.cloudflareToken && sec.cloudflareAccountId);
  return {
    typesafe: { checked: true, available: Boolean(sec.typesafeKey), source: sec.typesafeSource },
    cloudflare: {
      checked: true,
      available: cfReady,
      source: cfReady ? `CLOUDFLARE_API_TOKEN + ACCOUNT_ID (${sec.cloudflareSource || "env"})` : null,
    },
    ollama,
  };
}

/**
 * Query the ordered enabled System One provider chain under ONE bounded deadline (D100-D102).
 * Every outbound state payload is deep-sanitized before fetch (including local Ollama).
 * @param {{ model?: string, state: unknown, questions: Record<string, import("./jev-core.js").JevQuestion> }} payload
 * @param {{ decisionConfig: Partial<import("./config-core.js").Config>, providerStatus: import("./decision-core.js").DecisionProviderStatus,
 *   purpose?: "preview" | "launch" | "qa" | "place", useLongContext?: boolean, timeoutMs?: number,
 *   sleep?: ((ms: number) => Promise<unknown>) | null, fetchFn?: typeof fetch }} opts
 */
export async function postDecisionChain(
  payload,
  {
    decisionConfig,
    providerStatus,
    purpose = "launch",
    useLongContext = false,
    timeoutMs,
    sleep = null,
    fetchFn = fetch,
  },
) {
  if (checking()) throw new Error("Network disabled during check.");
  try {
    registerHomePath(home());
  } catch {}

  const rawChain = resolveDecisionChain(decisionConfig, providerStatus);
  // P1-8: Place judging and Auto-QA thresholds were measured on jev-1.16.0 only; keep both on TypeSafe until Clef is measured.
  const chain =
    purpose === "place" || purpose === "qa" ? rawChain.filter((entry) => entry.provider === "typesafe") : rawChain;
  if (chain.length === 0) throw new Error("No System One provider is enabled and ready.");

  const sec = await resolveDecisionSecretsInternal();
  const safeState = sanitizePayloadDeep(payload?.state ?? {});
  const onlyLocal = chain.length === 1 && chain[0].provider === "ollama";
  const defaultBudget =
    purpose === "qa"
      ? DECISION_LIMITS.qaBudgetMs
      : purpose === "preview"
        ? chain.some((c) => c.provider === "ollama")
          ? DECISION_LIMITS.previewLocalBudgetMs
          : DECISION_LIMITS.previewCloudBudgetMs
        : onlyLocal
          ? DECISION_LIMITS.launchLocalOnlyBudgetMs
          : DECISION_LIMITS.launchChainBudgetMs;
  const totalBudgetMs = Math.max(1000, Number(timeoutMs) || defaultBudget);
  const stopAt = Date.now() + totalBudgetMs;

  /** @type {{ provider: string, model: string, code: string, message: string }[]} */
  const failures = [];

  for (let i = 0; i < chain.length; i++) {
    const target = chain[i];
    const hasBackup = i < chain.length - 1;
    const remaining = stopAt - Date.now();
    if (remaining < 500) {
      failures.push({
        provider: target.provider,
        model: target.model,
        code: "timeout",
        message: DECISION_FAILURE_MESSAGES.timeout,
      });
      break;
    }

    if (useLongContext && !target.def.supportsLongContext) {
      failures.push({
        provider: target.provider,
        model: target.model,
        code: "provider_error",
        message: `${target.def.label} does not accept long-context QA payloads`,
      });
      continue;
    }

    const req = buildProviderRequest(target.provider, {
      model: target.model,
      payload: { state: safeState, questions: payload.questions },
      secrets: {
        typesafeKey: sec.typesafeKey,
        cloudflareToken: sec.cloudflareToken,
        cloudflareAccountId: sec.cloudflareAccountId,
      },
      ollamaBaseUrl: providerStatus?.ollama?.baseUrl ?? null,
      useLongContext,
    });
    if (req.ok === false) {
      const failCode = /** @type {import("./decision-core.js").DecisionFailureCode} */ (/** @type {any} */ (req).code);
      failures.push({
        provider: target.provider,
        model: target.model,
        code: failCode,
        message: DECISION_FAILURE_MESSAGES[failCode],
      });
      continue;
    }
    const builtReq =
      /** @type {{ ok: true, url: string, headers: Record<string, string>, body: Record<string, unknown> }} */ (req);

    const perCallLimit = Math.min(
      remaining,
      purpose === "qa" ? Math.max(target.def.deadlineMs, DECISION_LIMITS.qaBudgetMs) : target.def.deadlineMs,
    );
    const maxAttempts = !hasBackup && purpose === "launch" ? 2 : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const t0 = Date.now();
      const leftNow = Math.min(perCallLimit, stopAt - t0);
      if (leftNow < 500) {
        failures.push({
          provider: target.provider,
          model: target.model,
          code: "timeout",
          message: DECISION_FAILURE_MESSAGES.timeout,
        });
        break;
      }
      try {
        const resp = await withTimeout(
          fetchFn(builtReq.url, {
            method: "POST",
            headers: builtReq.headers,
            body: JSON.stringify(builtReq.body),
          }),
          leftNow,
          sleep,
        );
        const latencyMs = Math.max(1, Date.now() - t0);
        if (resp.ok !== true) {
          let bodyText = "";
          /** @type {unknown} */
          let bodyJson = null;
          try {
            bodyText = (
              await withTimeout(resp.text(), Math.min(2000, Math.max(500, stopAt - Date.now())), sleep)
            ).slice(0, 512);
            try {
              bodyJson = JSON.parse(bodyText);
            } catch {}
          } catch {}
          const code = classifyProviderHttpFailure(target.provider, resp.status, bodyText, bodyJson);
          if (
            code === "rate_limited" &&
            attempt === 0 &&
            maxAttempts > 1 &&
            typeof sleep === "function" &&
            stopAt - Date.now() > DECISION_LIMITS.retry429WaitMs + 1500
          ) {
            await sleep(DECISION_LIMITS.retry429WaitMs);
            continue;
          }
          failures.push({
            provider: target.provider,
            model: target.model,
            code,
            message: `${target.def.label}: ${DECISION_FAILURE_MESSAGES[code]}`,
          });
          break;
        }

        const rawJson = await withTimeout(resp.json(), Math.min(4000, Math.max(500, stopAt - Date.now())), sleep);
        const unwrapped = unwrapAndValidateProviderReply(target.provider, rawJson, payload.questions, target.model);
        if (unwrapped.ok === false) {
          const unwrapCode = /** @type {import("./decision-core.js").DecisionFailureCode} */ (
            /** @type {any} */ (unwrapped).code
          );
          failures.push({
            provider: target.provider,
            model: target.model,
            code: unwrapCode,
            message: `${target.def.label}: ${DECISION_FAILURE_MESSAGES[unwrapCode]}`,
          });
          break;
        }
        const okReply =
          /** @type {{ ok: true, model: string, answers: import("./jev-core.js").JevAnswers, usage: Record<string, unknown> }} */ (
            unwrapped
          );

        return {
          provider: target.provider,
          providerLabel: target.def.label,
          historyTier: target.def.historyTier,
          model: okReply.model,
          answers: okReply.answers,
          usage: okReply.usage,
          latencyMs,
          failures,
        };
      } catch (err) {
        const msg = String(/** @type {Error} */ (err)?.message ?? err ?? "");
        const code = /timed out/i.test(msg) ? "timeout" : "unreachable";
        failures.push({
          provider: target.provider,
          model: target.model,
          code,
          message: `${target.def.label}: ${DECISION_FAILURE_MESSAGES[code]}`,
        });
        break;
      }
    }
  }

  const last = failures[failures.length - 1];
  const err = new Error(last ? last.message : "All enabled System One providers failed.");
  /** @type {any} */ (err).failures = failures;
  throw err;
}

/**
 * Route via the ordered enabled System One chain.
 * @param {unknown} rawPrompt
 * @param {{ rewrittenBrief?: string, hasImages?: boolean, attachmentCount?: number,
 *   decisionConfig: Partial<import("./config-core.js").Config>, providerStatus: import("./decision-core.js").DecisionProviderStatus,
 *   purpose?: "preview" | "launch", timeoutMs?: number, sleep?: ((ms: number) => Promise<unknown>) | null, fetchFn?: typeof fetch }} opts
 */
export async function queryDecisionRouting(
  rawPrompt,
  {
    rewrittenBrief = "",
    hasImages = false,
    attachmentCount = 0,
    decisionConfig,
    providerStatus,
    purpose = "launch",
    timeoutMs,
    sleep = null,
    fetchFn = fetch,
  },
) {
  const payload = buildJevRequestPayload(rawPrompt, { rewrittenBrief, hasImages, attachmentCount });
  if (payload.state.entry.prompt === "") throw new Error("none of this text can be sent safely to System One");
  return await postDecisionChain(payload, { decisionConfig, providerStatus, purpose, timeoutMs, sleep, fetchFn });
}

/**
 * Judge place destination via the ordered enabled System One chain (D87, D91, D102).
 * @param {unknown} rawPrompt
 * @param {import("./place-core.js").PlaceCandidate[]} candidates
 * @param {{ decisionConfig: Partial<import("./config-core.js").Config>, providerStatus: import("./decision-core.js").DecisionProviderStatus,
 *   sleep?: ((ms: number) => Promise<unknown>) | null, fetchFn?: typeof fetch }} opts
 */
export async function queryDecisionPlaceDestination(
  rawPrompt,
  candidates,
  { decisionConfig, providerStatus, sleep = null, fetchFn = fetch },
) {
  try {
    registerHomePath(home());
  } catch {}
  const question = buildJevPlacePayload(rawPrompt, candidates);
  if (!question) {
    /** @type {import("./jev-core.js").JevPlaceVerdict} */
    const emptyVerdict = { ok: true, action: "stay", place: null, reason: "empty" };
    return emptyVerdict;
  }
  const { answers } = await postDecisionChain(question.payload, {
    decisionConfig,
    providerStatus,
    purpose: "place",
    sleep,
    fetchFn,
  });
  return interpretJevPlaceReply(answers, question.keptCandidates);
}

/**
 * Run 13-question QA interrogation via the ordered enabled System One chain (capped at D86's 12s).
 * @param {{ model?: string, state: unknown, questions: Record<string, import("./jev-core.js").JevQuestion> }} payload
 * @param {{ decisionConfig: Partial<import("./config-core.js").Config>, providerStatus: import("./decision-core.js").DecisionProviderStatus,
 *   useLongContext?: boolean, timeoutMs?: number, sleep?: ((ms: number) => Promise<unknown>) | null, fetchFn?: typeof fetch }} opts
 */
export async function queryDecisionInterrogation(
  payload,
  { decisionConfig, providerStatus, useLongContext = false, timeoutMs, sleep = null, fetchFn = fetch },
) {
  return await postDecisionChain(payload, {
    decisionConfig,
    providerStatus,
    purpose: "qa",
    useLongContext,
    timeoutMs: Math.min(DECISION_LIMITS.qaBudgetMs, Number(timeoutMs) || DECISION_LIMITS.qaBudgetMs),
    sleep,
    fetchFn,
  });
}

/**
 * Live 1-question connectivity test for any single provider ("typesafe" | "cloudflare" | "ollama").
 * @param {import("./decision-core.js").DecisionProviderId} providerId
 * @param {{ cloudflareModel?: string, ollamaModel?: string, sleep?: ((ms: number) => Promise<unknown>) | null, fetchFn?: typeof fetch }} [opts]
 */
export async function testDecisionProvider(
  providerId,
  { cloudflareModel = "clef", ollamaModel = "auto", sleep = null, fetchFn = fetch } = {},
) {
  const status = await detectDecisionProviders({
    forceRefresh: true,
    checkOllama: providerId === "ollama",
    configuredOllamaModel: ollamaModel,
    sleep,
    fetchFn,
  });
  if (providerId === "typesafe" && !status.typesafe.available) {
    return { ok: false, error: "No TYPESAFE_API_KEY or JEV_TYPESAFE_API_KEY found.", status };
  }
  if (providerId === "cloudflare" && !status.cloudflare.available) {
    return { ok: false, error: "Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (32 hex chars).", status };
  }
  if (providerId === "ollama" && !status.ollama.available) {
    return { ok: false, error: status.ollama.error || "Ollama is not ready.", status };
  }
  const singleConfig = {
    jevEnabled: providerId === "typesafe",
    jevConsent: providerId === "typesafe",
    cloudflareEnabled: providerId === "cloudflare",
    cloudflareConsent: providerId === "cloudflare",
    cloudflareModel: normalizeCloudflareModel(cloudflareModel),
    ollamaEnabled: providerId === "ollama",
    ollamaOrigin: status.ollama.origin,
    ollamaModel,
    decisionOrder: /** @type {import("./decision-core.js").DecisionProviderId[]} */ ([providerId]),
  };
  try {
    const res = await postDecisionChain(
      {
        state: { ping: "hello" },
        questions: {
          ok: {
            type: "noul",
            instructions: "Is `ping` equal to 'hello'?",
            criteria: { true: "It says hello.", false: "It does not." },
          },
        },
      },
      {
        decisionConfig: singleConfig,
        providerStatus: status,
        purpose: providerId === "ollama" ? "preview" : "launch",
        sleep,
        fetchFn,
      },
    );
    return {
      ok: true,
      provider: providerId,
      model: res.model,
      latencyMs: res.latencyMs,
      source:
        providerId === "typesafe"
          ? status.typesafe.source
          : providerId === "cloudflare"
            ? status.cloudflare.source
            : status.ollama.origin,
      status,
    };
  } catch (err) {
    return {
      ok: false,
      provider: providerId,
      error: sanitizeForNetwork(/** @type {Error} */ (err)?.message ?? err ?? "Connection test failed"),
      status,
    };
  }
}

async function postSystemOne(payload, { useLongContext = false, sleep = null } = {}) {
  if (checking()) throw new Error("Network disabled during check.");
  try {
    registerHomePath(home());
  } catch {}
  const { value: apiKey } = await resolveKeyInternal();
  if (!apiKey) {
    throw new Error("No TYPESAFE_API_KEY or JEV_TYPESAFE_API_KEY configured.");
  }

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (useLongContext) {
    headers["TypeSafe-Danger-Zone-Long-Context"] = "true";
  }

  const safePayload = {
    ...payload,
    state: sanitizePayloadDeep(payload?.state ?? {}),
  };

  const limit = useLongContext ? LONG_CONTEXT_TIMEOUT_MS : DEFAULT_FETCH_TIMEOUT_MS;
  const t0 = Date.now();
  const resp = await withTimeout(
    fetch(JEV_API_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(safePayload),
    }),
    limit,
    sleep,
  );
  const latencyMs = Math.max(1, Date.now() - t0);

  if (!resp.ok) {
    let detail = "";
    try {
      detail = sanitizeForNetwork((await withTimeout(resp.text(), 3000, sleep)).slice(0, 180));
    } catch {}
    throw new Error(`TypeSafe API HTTP ${resp.status}${detail ? `: ${detail}` : ""}`);
  }

  const data = await withTimeout(resp.json(), 4000, sleep);
  const answers = checkJevAnswers(data?.answers, payload?.questions);

  return {
    model: typeof data.model === "string" ? data.model : (payload?.model ?? JEV_MODEL),
    answers,
    usage: data.usage ?? {},
    latencyMs,
  };
}

export async function queryJevRouting(
  rawPrompt,
  { rewrittenBrief = "", folder, hasImages = false, attachmentCount = 0, sleep = null } = {},
) {
  const payload = buildJevRequestPayload(rawPrompt, {
    rewrittenBrief,
    hasImages,
    attachmentCount,
  });
  // The scrubber sends none of a long text that opens with one unbroken run. Asked about nothing,
  // Jev still answers, and that answer would plan the launch as if it had read the request. Both
  // callers plan locally when this throws.
  if (payload.state.entry.prompt === "") throw new Error("none of this text can be sent safely to Jev");
  return await postSystemOne(payload, { folder, sleep });
}

/**
 * Asks Jev which of the places a draft names, if any, it asks to work in. A request of its own:
 * the routing questions and their answers have no part in it. Like the other queries it throws
 * when Jev cannot be reached or answers out of shape; that counts as no answer.
 * @param {unknown} rawPrompt
 * @param {import("./place-core.js").PlaceCandidate[]} candidates what extractPlaceCandidates() found
 * @param {{ sleep?: ((ms: number) => Promise<unknown>) | null }} [how] the host's wait, for the timeout
 * @returns {Promise<import("./jev-core.js").JevPlaceVerdict>}
 */
export async function queryJevPlaceDestination(rawPrompt, candidates, { sleep = null } = {}) {
  // The home folder has to be known before the first scrub, or a name with a blank in it is cut in two.
  try {
    registerHomePath(home());
  } catch {}
  const question = buildJevPlacePayload(rawPrompt, candidates);
  if (!question) {
    /** @type {import("./jev-core.js").JevPlaceVerdict} */
    const emptyVerdict = { ok: true, action: "stay", place: null, reason: "empty" };
    return emptyVerdict;
  }
  const { answers } = await postSystemOne(question.payload, { sleep });
  return interpretJevPlaceReply(answers, question.keptCandidates);
}

export async function queryJevInterrogation(payload, { folder, useLongContext = false, sleep = null } = {}) {
  return await postSystemOne(payload, { folder, useLongContext, sleep });
}

/**
 * Lightweight 1-question live connectivity check for the in-mod Settings view.
 */
export async function testJevConnection(folder, { sleep = null } = {}) {
  const probe = await detectJevKey(folder, { forceRefresh: true });
  if (!probe.available) {
    return { ok: false, error: "No TYPESAFE_API_KEY or JEV_TYPESAFE_API_KEY found." };
  }
  try {
    const res = await postSystemOne(
      {
        model: JEV_MODEL,
        state: { ping: "hello" },
        questions: {
          ok: {
            type: "noul",
            instructions: "Is `ping` equal to 'hello'?",
            criteria: { true: "It says hello.", false: "It does not." },
          },
        },
      },
      { folder, sleep },
    );
    return {
      ok: true,
      latencyMs: res.latencyMs,
      model: res.model,
      source: probe.source,
    };
  } catch (err) {
    return {
      ok: false,
      error: sanitizeForNetwork(err?.message ?? err ?? "Connection test failed"),
      source: probe.source,
    };
  }
}
