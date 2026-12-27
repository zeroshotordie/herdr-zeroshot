// Herdr async adapter for live CLI auth readiness probes, live model discovery
// (`agy models`, `pi --list-models`), and 1-click native Herdr OAuth login tabs.
// Strictly guarded by checking() so `herdr-app check` executes zero subprocesses.

import { checking, exec, run, setShared, shared } from "herdr";
import { sharedKey } from "./brand.js";
import {
  FRONTIER_LOGIN_COMMANDS,
  parseAgyModelsOutput,
  parseClaudeAuthStatus,
  parseCodexAuthStatus,
  parsePiModelsOutput,
} from "./discovery-core.js";
import { isFresh } from "./time-core.js";

export {
  CAPABILITY_SLOTS,
  DEFAULT_SLOTS,
  FRONTIER_HARNESSES,
  FRONTIER_LOGIN_COMMANDS,
  filterRoutableHarnesses,
  parseAgyModelsOutput,
  parseClaudeAuthStatus,
  parseCodexAuthStatus,
  parsePiModelsOutput,
  parseSlotPin,
  resolveAllCapabilitySlots,
  resolveSlotModelForHarness,
  resolveTranslatorSpec,
  slotChoices,
} from "./discovery-core.js";

const DISCOVERY_CACHE_KEY = sharedKey("discovery.v2");
const AUTH_TTL_MS = 60 * 1000;
const MODELS_TTL_MS = 5 * 60 * 1000;
const PROBE_TIMEOUT_MS = 4500;
const AGY_TIMEOUT_MS = 5500;
const inFlightProbes = new Map();

function machineCacheKey(machine) {
  return machine ? String(machine) : "__local__";
}

export function readCachedDiscovery(machine = null) {
  const all = shared(DISCOVERY_CACHE_KEY);
  const key = machineCacheKey(machine);
  const entry = all && typeof all === "object" ? all[key] : null;
  if (!entry || typeof entry !== "object") {
    return { authMap: {}, discoveredModels: [], checkedAt: 0, modelsAt: 0 };
  }
  return {
    authMap: entry.authMap && typeof entry.authMap === "object" ? entry.authMap : {},
    discoveredModels: Array.isArray(entry.discoveredModels) ? entry.discoveredModels : [],
    checkedAt: Number(entry.checkedAt || 0),
    modelsAt: Number(entry.modelsAt || 0),
  };
}

function writeCachedDiscovery(machine, data) {
  const prev = shared(DISCOVERY_CACHE_KEY);
  const key = machineCacheKey(machine);
  setShared(DISCOVERY_CACHE_KEY, {
    ...(prev && typeof prev === "object" ? prev : {}),
    [key]: data,
  });
}

async function safeExec(cmd, args, { machine = null, timeout = PROBE_TIMEOUT_MS } = {}) {
  try {
    const res = await exec(cmd, args, { on: machine || null, timeout });
    return { code: Number(res?.code ?? -1), stdout: String(res?.stdout ?? ""), stderr: String(res?.stderr ?? "") };
  } catch (err) {
    return { code: -1, stdout: "", stderr: String(err?.message ?? err ?? "") };
  }
}

/**
 * Probes installed CLIs asynchronously in parallel:
 *   - `claude auth status`
 *   - `codex login status`
 *   - `agy models` (returns both auth readiness and live account model tiers)
 *   - `pi --list-models` (returns live configured Pi models)
 *
 * Never spawns uninstalled binaries and never runs during `herdr-app check`.
 */
export async function probeAgentsAndModels(availableHarnesses, { machine = null, force = false } = {}) {
  if (checking()) {
    return { authMap: {}, discoveredModels: [], checkedAt: 0, modelsAt: 0, fromCache: true };
  }

  const cached = readCachedDiscovery(machine);
  const now = Date.now();
  const authFresh = !force && cached.checkedAt > 0 && isFresh(cached.checkedAt, now, AUTH_TTL_MS);
  const modelsFresh = !force && cached.modelsAt > 0 && isFresh(cached.modelsAt, now, MODELS_TTL_MS);
  if (authFresh && modelsFresh) {
    return { ...cached, fromCache: true };
  }

  // Deduplicate concurrent in-flight probes for the same machine so rapid reopen/machine toggles
  // never spawn duplicate parallel CLI subprocesses.
  const inflightKey = `${machineCacheKey(machine)}:${force ? "force" : "normal"}`;
  const existing = inFlightProbes.get(inflightKey);
  if (existing) return await existing;

  const runPromise = (async () => {
    const installedIds = new Set(
      (Array.isArray(availableHarnesses) ? availableHarnesses : [])
        .filter((h) => h?.installed && !h.assumed)
        .map((h) => h.id),
    );

    const authMap = { ...cached.authMap };
    let agyModels = cached.discoveredModels.filter((m) => m.harness === "antigravity");
    let piModels = cached.discoveredModels.filter((m) => m.harness === "pi");
    let updatedModels = false;

    const tasks = [];

    if (installedIds.has("claude") && (force || !authFresh)) {
      tasks.push(
        safeExec("claude", ["auth", "status"], { machine, timeout: PROBE_TIMEOUT_MS }).then((res) => {
          authMap.claude = { ...parseClaudeAuthStatus(res.code, res.stdout, res.stderr), checkedAt: Date.now() };
        }),
      );
    }

    if (installedIds.has("codex") && (force || !authFresh)) {
      tasks.push(
        safeExec("codex", ["login", "status"], { machine, timeout: PROBE_TIMEOUT_MS }).then((res) => {
          authMap.codex = { ...parseCodexAuthStatus(res.code, res.stdout, res.stderr), checkedAt: Date.now() };
        }),
      );
    }

    if (installedIds.has("antigravity") && (force || !authFresh || !modelsFresh)) {
      tasks.push(
        safeExec("agy", ["models"], { machine, timeout: AGY_TIMEOUT_MS }).then((res) => {
          const parsed = parseAgyModelsOutput(res.code, res.stdout, res.stderr);
          authMap.antigravity = { status: parsed.status, detail: parsed.detail, checkedAt: Date.now() };
          if (parsed.models.length > 0) {
            agyModels = parsed.models;
            updatedModels = true;
          }
        }),
      );
    }

    if (installedIds.has("pi") && (force || !modelsFresh)) {
      tasks.push(
        safeExec("pi", ["--list-models"], { machine, timeout: PROBE_TIMEOUT_MS }).then((res) => {
          const parsed = parsePiModelsOutput(res.code, res.stdout);
          if (parsed.length > 0) {
            piModels = parsed;
            updatedModels = true;
          }
        }),
      );
    }

    if (tasks.length > 0) {
      await Promise.all(tasks);
    }

    const next = {
      authMap,
      discoveredModels: [...agyModels, ...piModels],
      checkedAt: Date.now(),
      modelsAt: updatedModels ? Date.now() : cached.modelsAt || Date.now(),
    };

    writeCachedDiscovery(machine, next);
    return { ...next, fromCache: false };
  })().finally(() => {
    inFlightProbes.delete(inflightKey);
  });

  inFlightProbes.set(inflightKey, runPromise);
  return await runPromise;
}

/**
 * Opens a native Herdr terminal tab running the CLI's own OAuth login command.
 */
export function openFrontierLogin(harnessId, { spaceId = null, folder = "", machine = null } = {}) {
  if (checking()) return false;
  const spec = FRONTIER_LOGIN_COMMANDS[harnessId];
  if (!spec) return false;

  if (spaceId) {
    const args = {
      space: spaceId,
      name: spec.shortLabel,
      argv: [...spec.argv],
      focus: true,
    };
    if (folder) args.folder = folder;
    run("tab.new", args);
    return true;
  }

  const args = {
    name: spec.shortLabel,
    tab: spec.shortLabel,
    argv: [...spec.argv],
    focus: true,
  };
  if (folder) args.folder = folder;
  if (machine) args.machine = machine;
  run("space.new", args);
  return true;
}
