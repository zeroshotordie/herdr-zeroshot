// Local preferences and persistent draft storage.
// Uses Herdr's native readTextFile / writeTextFile (cross-platform: macOS, Linux, Windows).
// Strictly guarded by checking() so `herdr-app check` performs zero disk or process side effects.

import { appHome, checking, exec, home, readTextFile, window as win, writeTextFile } from "herdr";
import { CONFIG_FILENAME, DATA_SUBDIR, SHARED_PREFIX } from "./brand.js";
import { REWRITE_BASE_NAME } from "./catalog.js";
import { DEFAULT_CONFIG, draftRecord, normalizeConfig, readDraftRecord, SHARED_ENTRY_NAMES } from "./config-core.js";
import { DEFAULT_SLOTS } from "./discovery-core.js";
import { registerHomePath, sanitizeForNetwork } from "./rewrite-core.js";

export { DEFAULT_CONFIG, normalizeConfig, normalizeSlots } from "./config-core.js";

export function appBaseDir() {
  const base = appHome?.() || `${home()}/.config/herdr-app`;
  return String(base).replace(/[\\/]+$/, "");
}

export function configPath() {
  return `${appBaseDir()}/${CONFIG_FILENAME}`;
}

export function dataDir() {
  return `${appBaseDir()}/${DATA_SUBDIR}`;
}

export function draftPath() {
  return `${dataDir()}/draft.json`;
}

export function pastedDir() {
  return `${dataDir()}/pasted`;
}

export function historyPath() {
  return `${dataDir()}/history.jsonl`;
}

/**
 * The private folder the launch step starts the rewrite CLI in. The launch step names it, so the
 * uninstall list can never point at another folder than the one that is made. On Windows it sits
 * in the account's local app-data folder, whose path only the system knows, so it is given the
 * way a person can type it.
 */
function rewriteFolderPlace() {
  return win()?.platform === "windows"
    ? `%LOCALAPPDATA%\\${REWRITE_BASE_NAME}\\`
    : `${String(home()).replace(/\/+$/, "")}/${REWRITE_BASE_NAME}/`;
}

/**
 * Every place this mod writes, for the uninstall steps. Removing these (and the mod folder itself)
 * leaves nothing of the mod behind.
 */
export function writtenPlaces() {
  return [
    { place: configPath(), holds: "Your settings." },
    {
      place: draftPath(),
      holds:
        "The draft you have not sent yet. Emptied on launch and when the box is closed blank; dropped after 24 hours.",
    },
    {
      place: historyPath(),
      holds:
        "The last 500 launches: when, which router and how long it took, its scores, and the agent, model, effort and mode chosen. Never what you typed, a folder or a file name.",
    },
    { place: `${pastedDir()}/`, holds: "Screenshots pasted into the box. Removed after 7 days." },
    {
      place: `${appBaseDir()}/shared.json`,
      holds: `Herdr's own state file. This mod's entries are the ones named ${SHARED_ENTRY_NAMES.map((name) => `${SHARED_PREFIX}${name}`).join(", ")}: the unsent draft (same rules as above), which agents and models were found, and short-lived launch bookkeeping.`,
    },
    {
      place: rewriteFolderPlace(),
      holds:
        "The rewrite step's own folder. Each rewrite gets a new empty folder inside it to start its CLI in, removed when the rewrite ends if it is still empty. A rewrite on another machine uses the same folder in that machine's home.",
    },
  ];
}

export async function ensureDir(dir) {
  if (checking()) return;
  try {
    if (win()?.platform === "windows") {
      await exec("cmd", ["/c", "mkdir", dir], { timeout: 5000 }).catch(() => null);
    } else {
      await exec("mkdir", ["-p", dir], { timeout: 5000 }).catch(() => null);
    }
  } catch {}
  await restrictToOwner();
}

/**
 * Makes the mod's files readable by their owner only, where the platform has file modes. The data
 * folder goes first: once it is closed, nothing in it can be reached from another account,
 * whatever mode a file inside was created with. Called when the dialog opens and after any write
 * that creates a file.
 */
export async function restrictToOwner() {
  if (checking() || win()?.platform === "windows") return;
  await exec("chmod", ["700", dataDir()], { timeout: 5000 }).catch(() => null);
  await exec("chmod", ["600", configPath(), draftPath(), historyPath()], { timeout: 5000 }).catch(() => null);
}

export async function loadConfig() {
  if (checking()) return { ...DEFAULT_CONFIG, slots: { ...DEFAULT_SLOTS } };
  // Teach the outbound sanitizer this user's exact home folder (catches names with spaces).
  try {
    registerHomePath(home());
  } catch {}
  try {
    const raw = await readTextFile(configPath());
    if (!raw?.trim()) return { ...DEFAULT_CONFIG, slots: { ...DEFAULT_SLOTS } };
    return normalizeConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CONFIG, slots: { ...DEFAULT_SLOTS } };
  }
}

export async function saveConfig(nextConfig) {
  if (checking()) return { ok: false, error: "Skipped during check" };
  const clean = normalizeConfig(nextConfig);
  const target = configPath();
  const text = `${JSON.stringify(clean, null, 2)}\n`;
  for (let tries = 3; tries > 0; tries--) {
    const before = await readTextFile(target).catch(() => null);
    if ((before ?? "") === text) return { ok: true, config: clean };
    try {
      await writeTextFile(target, text, before);
      if (before === null) await restrictToOwner();
      return { ok: true, config: clean };
    } catch (err) {
      if (tries === 1) return { ok: false, error: sanitizeForNetwork(err?.message ?? err) };
    }
  }
  return { ok: false, error: "Could not save config" };
}

export async function loadDraft() {
  if (checking()) return null;
  try {
    const raw = await readTextFile(draftPath());
    if (!raw?.trim()) return null;
    const draft = readDraftRecord(JSON.parse(raw), Date.now());
    if (!draft) {
      // Blank, malformed or past its day: it must not stay on disk either.
      await saveDraft(null);
      return null;
    }
    const attachments = await dropMissingPastedImages(draft.attachments);
    if (!draft.text && attachments.length === 0) return null;
    return { text: draft.text, attachments };
  } catch {
    return null;
  }
}

// Pasted screenshots are auto-pruned after a few days; a restored draft must not point at files
// that are gone. Only our own pasted/clip-*.png files are checked (one exec, no shell interpolation).
async function dropMissingPastedImages(attachments) {
  const dir = pastedDir();
  const isOurs = (p) => {
    const norm = p.replace(/\\/g, "/");
    return norm.startsWith(`${dir.replace(/\\/g, "/")}/`) && /\/clip-[^/]*\.png$/i.test(norm);
  };
  const ours = attachments.filter((a) => isOurs(a.path));
  if (ours.length === 0) return attachments;
  let present = null;
  try {
    const res =
      win()?.platform === "windows"
        ? await exec(
            "powershell",
            [
              "-NoProfile",
              "-Command",
              "$args | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }",
              ...ours.map((a) => a.path),
            ],
            { timeout: 4000 },
          )
        : await exec(
            "sh",
            ["-c", 'for f do [ -f "$f" ] && printf "%s\\n" "$f"; done; exit 0', "sh", ...ours.map((a) => a.path)],
            { timeout: 4000 },
          );
    if (res?.code === 0) {
      present = new Set(
        String(res.stdout ?? "")
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean),
      );
    }
  } catch {}
  if (!present) return attachments; // Could not check: keep the draft as it was.
  return attachments.filter((a) => !isOurs(a.path) || present.has(a.path));
}

export async function saveDraft(draft) {
  if (checking()) return;
  const target = draftPath();
  const record = draftRecord(draft, Date.now());
  const payload = record ? `${JSON.stringify(record)}\n` : "";
  for (let tries = 3; tries > 0; tries--) {
    const before = await readTextFile(target).catch(() => null);
    if ((before ?? "") === payload) return;
    try {
      await writeTextFile(target, payload, before);
      if (before === null) await restrictToOwner();
      return;
    } catch {
      if (before === null && payload) await ensureDir(dataDir());
    }
  }
}
