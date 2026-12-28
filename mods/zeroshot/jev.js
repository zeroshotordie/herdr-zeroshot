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

async function resolveKeyInternal({ forceRefresh = false } = {}) {
  if (checking()) return { value: null, source: null };
  if (!forceRefresh && keyCache && isFresh(keyCache.checkedAt, Date.now(), KEY_CACHE_TTL_MS)) {
    return { value: keyCache.value, source: keyCache.source };
  }

  // Strictly user-owned sources only — never read untrusted project/workspace `.env` files.
  const h = home().replace(/[\\/]+$/, "");
  const isWindows = win()?.platform === "windows";
  const candidates = [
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
  if (!question) return { ok: true, action: "stay", place: null, reason: "empty" };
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
