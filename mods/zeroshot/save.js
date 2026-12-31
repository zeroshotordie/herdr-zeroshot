// Herdr adapter for Save without launching (D105): external save command execution and preserving
// pasted screenshots beside notes.md outside the 7-day pasted/ cleanup.
// All note file writes live in config.js; this module only runs external save commands and copies attachments.

import { checking, exec, home, window as win } from "herdr";
import { psLiteral } from "./catalog.js";
import { toastReason } from "./rewrite-pipeline.js";
import { SAVE_TIMEOUT_MS, windowsProgramProblem } from "./save-core.js";

const RAN_OUT_OF_TIME = /took longer than|timed out/i;
const FILE_OP_TIMEOUT_MS = 5000;
const WHERE_TIMEOUT_MS = 3000;

/**
 * @template T
 * @param {Promise<T>} work
 * @param {number} ms
 * @param {((ms: number) => Promise<unknown>) | null} sleep
 * @returns {Promise<T>}
 */
function endsWithin(work, ms, sleep) {
  if (typeof sleep !== "function") return work;
  let timer;
  try {
    timer = Promise.resolve(sleep(ms));
  } catch {
    return work;
  }
  const timeUp = timer.then(
    () => Promise.reject(Object.assign(new Error(`timed out after ${ms} ms`), { ranOutOfTime: true })),
    () => new Promise(() => {}),
  );
  return Promise.race([work, timeUp]);
}

/** @param {string} rawPath */
const normalizeSlashes = (rawPath) => String(rawPath ?? "").replace(/\\/g, "/");

/**
 * Whether `filePath` is one of this mod's auto-pruned `pasted/clip-*.png` screenshots.
 * @param {string} filePath
 * @param {string} pastedDirPath
 * @returns {boolean}
 */
function isPastedScreenshot(filePath, pastedDirPath) {
  const norm = normalizeSlashes(filePath);
  const base = normalizeSlashes(pastedDirPath).replace(/\/+$/, "");
  return norm.startsWith(`${base}/`) && /\/clip-[^/]*\.png$/i.test(norm);
}

/**
 * Copies pasted screenshots from `pasted/` into `notes-files/` (mode 0600 inside 0700 dir on POSIX)
 * so saved notes never point at screenshots that expire after 7 days (D105, M4).
 * Non-pasted user files keep their original paths untouched.
 * @param {{ path: string, name?: string, isImage?: boolean }[]} attachments
 * @param {{ pastedDirPath: string, notesFilesDirPath: string, plainFile?: ((p: string) => Promise<string>) | null, now?: number }} opts
 * @returns {Promise<{ ok: boolean, attachments?: { path: string, name?: string, isImage?: boolean }[], copiedFiles?: string[], error?: string }>}
 */
export async function preservePastedAttachments(
  attachments,
  { pastedDirPath, notesFilesDirPath, plainFile = null, now = Date.now() },
) {
  const list = Array.isArray(attachments) ? attachments : [];
  if (list.length === 0) return { ok: true, attachments: [], copiedFiles: [] };
  if (checking()) return { ok: false, error: "Skipped during check" };

  const hasPasted = list.some((a) => typeof a?.path === "string" && isPastedScreenshot(a.path, pastedDirPath));
  if (!hasPasted) return { ok: true, attachments: list, copiedFiles: [] };

  const isWindows = win()?.platform === "windows";
  const dir = String(notesFilesDirPath).replace(/[\\/]+$/, "");
  if (!isWindows && typeof plainFile === "function") {
    const dirProbe = await plainFile(`${dir}/probe`);
    if (dirProbe !== "absent" && dirProbe !== "plain") {
      return { ok: false, error: "notes-files folder is a link or cannot be verified." };
    }
  }

  try {
    if (isWindows) {
      await exec("cmd", ["/c", "mkdir", dir], { timeout: FILE_OP_TIMEOUT_MS }).catch(/** @returns {null} */ () => null);
    } else {
      const mk = await exec("mkdir", ["-p", dir], { timeout: FILE_OP_TIMEOUT_MS });
      if (mk?.code !== 0) return { ok: false, error: "Could not create notes-files folder." };
      await exec("chmod", ["700", dir], { timeout: FILE_OP_TIMEOUT_MS }).catch(/** @returns {null} */ () => null);
    }
  } catch {
    return { ok: false, error: "Could not prepare notes-files folder." };
  }

  /** @type {{ path: string, name?: string, isImage?: boolean }[]} */
  const mapped = [];
  /** @type {string[]} */
  const copiedFiles = [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item.path !== "string" || !isPastedScreenshot(item.path, pastedDirPath)) {
      mapped.push(item);
      continue;
    }
    const baseName = normalizeSlashes(item.path).split("/").at(-1) || `clip-${now}-${i}.png`;
    const safeName = baseName.replace(/[^A-Za-z0-9._-]/g, "_");
    const dst = isWindows ? `${dir}\\note-${now}-${i}-${safeName}` : `${dir}/note-${now}-${i}-${safeName}`;
    try {
      const res = isWindows
        ? await exec(
            "powershell",
            [
              "-NoProfile",
              "-Command",
              `Copy-Item -LiteralPath ${psLiteral(item.path)} -Destination ${psLiteral(dst)} -Force`,
            ],
            { timeout: FILE_OP_TIMEOUT_MS },
          )
        : await exec("cp", ["--", item.path, dst], { timeout: FILE_OP_TIMEOUT_MS });
      if (res?.code !== 0) {
        await removePreservedAttachments(copiedFiles, { notesFilesDirPath: dir });
        return { ok: false, error: "Could not copy pasted screenshot beside notes.md." };
      }
      if (!isWindows)
        await exec("chmod", ["600", dst], { timeout: FILE_OP_TIMEOUT_MS }).catch(/** @returns {null} */ () => null);
      copiedFiles.push(dst);
      mapped.push({ ...item, path: dst });
    } catch {
      await removePreservedAttachments(copiedFiles, { notesFilesDirPath: dir });
      return { ok: false, error: "Could not copy pasted screenshot beside notes.md." };
    }
  }
  return { ok: true, attachments: mapped, copiedFiles };
}

/**
 * Deletes ONLY the exact files created by preservePastedAttachments() inside `notesFilesDirPath`
 * when Save Undo runs (M4). Never removes anything outside `notesFilesDirPath`.
 * @param {string[]} copiedFiles
 * @param {{ notesFilesDirPath: string }} opts
 */
export async function removePreservedAttachments(copiedFiles, { notesFilesDirPath }) {
  if (checking() || !Array.isArray(copiedFiles) || copiedFiles.length === 0) return;
  const base = `${normalizeSlashes(notesFilesDirPath).replace(/\/+$/, "")}/`;
  const safe = copiedFiles.filter((file) => {
    if (typeof file !== "string" || !file) return false;
    const norm = normalizeSlashes(file);
    return norm.startsWith(base) && !norm.slice(base.length).includes("/") && !norm.includes("..");
  });
  if (safe.length === 0) return;
  const isWindows = win()?.platform === "windows";
  try {
    if (isWindows) {
      await exec(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          `${safe.map(psLiteral).join(", ")} | ForEach-Object { Remove-Item -LiteralPath $_ -Force -ErrorAction SilentlyContinue }`,
        ],
        { timeout: FILE_OP_TIMEOUT_MS },
      );
    } else {
      await exec("rm", ["-f", "--", ...safe], { timeout: FILE_OP_TIMEOUT_MS });
    }
  } catch {}
}

/**
 * On Windows, resolve a non-absolute command strictly through PATH (ignoring cwd / home) to a
 * program Windows starts by itself. where.exe also lists what it cannot start: npm puts a script
 * for other systems and a `.cmd` under one name. A `.bat` or `.cmd` is refused (M7, BatBadBut).
 * @param {string} bin
 * @param {string} homeDir
 * @param {((ms: number) => Promise<unknown>) | null} sleep
 * @returns {Promise<{ ok: boolean, bin?: string, error?: string }>}
 */
async function resolveWindowsSaveBin(bin, homeDir, sleep) {
  const problem = windowsProgramProblem(bin);
  if (problem) return { ok: false, error: problem };
  const hasPathSep = /[\\/]/.test(bin) || /^[A-Za-z]:/.test(bin);
  if (hasPathSep) return { ok: true, bin };
  try {
    const res = await endsWithin(
      exec("where.exe", [bin], { cwd: homeDir, on: null, timeout: WHERE_TIMEOUT_MS }),
      WHERE_TIMEOUT_MS,
      sleep,
    );
    if (res?.code !== 0) return { ok: false, error: `Could not find "${bin}" on PATH.` };
    const homeNorm = normalizeSlashes(homeDir).replace(/\/+$/, "").toLowerCase();
    const lines = String(res.stdout ?? "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const onPath = lines.filter((candidate) => {
      const norm = normalizeSlashes(candidate).toLowerCase();
      const parent = norm.slice(0, Math.max(0, norm.lastIndexOf("/")));
      return parent !== homeNorm;
    });
    if (onPath.length === 0) {
      return { ok: false, error: `"${bin}" was found only in your home folder, not on PATH. Use its full path.` };
    }
    const chosen = onPath.find((candidate) => /\.(?:exe|com)$/i.test(candidate));
    const why = chosen ? windowsProgramProblem(chosen) : onPath.map(windowsProgramProblem).find(Boolean);
    if (why) return { ok: false, error: why };
    if (!chosen) return { ok: false, error: `"${bin}" on PATH is not a program Windows can start. Use an .exe.` };
    return { ok: true, bin: chosen };
  } catch {
    return { ok: false, error: `Could not look up "${bin}" on PATH.` };
  }
}

/**
 * Runs a validated external save command directly via exec() with zero shell interpolation,
 * `cwd: home()`, local machine only (`on: null`), bounded to SAVE_TIMEOUT_MS (D105, M6, M7).
 * @param {{ bin: string, args: string[], program: string }} spec from buildSaveExecSpec()
 * @param {{ sleep?: ((ms: number) => Promise<unknown>) | null }} [opts]
 * @returns {Promise<{ ok: boolean, program: string, timedOut?: boolean, error?: string }>}
 */
export async function runSaveCommand(spec, { sleep = null } = {}) {
  const program = spec?.program || "your save command";
  if (checking()) return { ok: false, program, error: "Skipped during check" };
  const homeDir = String(home?.() ?? "").trim();
  if (!homeDir) return { ok: false, program, error: "Could not locate your home folder." };

  let bin = spec.bin;
  if (win()?.platform === "windows") {
    const resolved = await resolveWindowsSaveBin(bin, homeDir, sleep);
    if (!resolved.ok || !resolved.bin) return { ok: false, program, error: resolved.error };
    bin = resolved.bin;
  }

  const started = Date.now();
  try {
    const res = await endsWithin(
      exec(bin, spec.args, { cwd: homeDir, on: null, timeout: SAVE_TIMEOUT_MS }),
      SAVE_TIMEOUT_MS,
      sleep,
    );
    if (res?.code === 0) return { ok: true, program };
    const detail = (res?.stderr || res?.stdout || `${program} exited ${res?.code ?? "with an error"}`).trim();
    return { ok: false, program, error: toastReason(detail) };
  } catch (err) {
    const message = String(/** @type {Error} */ (err)?.message ?? err ?? "");
    const timedOut =
      Boolean(/** @type {any} */ (err)?.ranOutOfTime) ||
      Date.now() - started >= SAVE_TIMEOUT_MS ||
      RAN_OUT_OF_TIME.test(message);
    if (timedOut) {
      return {
        ok: false,
        program,
        timedOut: true,
        error: `${program} timed out after ${Math.round(SAVE_TIMEOUT_MS / 1000)} s (it may still have saved). Your draft is kept.`,
      };
    }
    return { ok: false, program, error: toastReason(message || `Could not run ${program}`) };
  }
}
