// The `sh` calls that learning needs, because Herdr's file calls follow links and cannot tell what
// a path really is. Three uses: real paths of folders, the last check before a launch into a place
// Auto picked, and whether the learned file is a plain file (with its removal for Forget).
// Only the dialog (main.js) imports this. Each script is fixed; every path travels as an argument,
// never inside the script, and nothing the person typed goes with it. Never run on Windows.

import { exec, home, readTextFile, window as win } from "herdr";
import { LEARN_LIMITS } from "./learn-core.js";
import { settledWithin } from "./time-core.js";

/** @typedef {import("./time-core.js").HostSleep} HostSleep */

/**
 * The real paths a launch or a tick needs.
 * @typedef {object} ResolvedPaths
 * @property {(string | null)[]} paths one for each path asked about; null when it is no folder
 * @property {string | null} home
 * @property {string[]} tempDirs
 * @property {string | null} downloads
 */

const SHELL_TIMEOUT_MS = 4000;
// Looked up in the background while the dialog is open. A folder on a drive that does not answer
// must not keep the others waiting for long.
export const REAL_PATHS_TIMEOUT_MS = 2000;

// One line for each path: the real path of a folder, or an empty line. The first argument is the
// downloads folder. It is not entered unless it is a link: only the folder that holds it is.
const REAL_PATHS_SCRIPT = `real() {
  case $1 in
    /*) (cd -P -- "$1" 2>/dev/null && pwd -P) || echo ;;
    *) echo ;;
  esac
}
down=$1
shift
case $down in
  /*/*)
    if [ -h "$down" ]; then real "$down"
    else
      up=$(real "\${down%/*}")
      if [ -n "$up" ]; then printf '%s/%s\\n' "\${up%/}" "\${down##*/}"; else echo; fi
    fi ;;
  *) echo ;;
esac
real "\${TMPDIR:-/tmp}"
real /tmp
real /var/tmp
for path do real "$path"; done
exit 0`;
const FIXED_LINES = 4;

const LAST_CHECK_SCRIPT = 'cd -P -- "$1" 2>/dev/null && pwd -P; exit 0';

// The folder that holds the file counts too: through a link there, the plain file is another one.
const FILE_KIND = `kind() {
  if [ -h "$1" ] || [ -h "\${1%/*}" ]; then echo other
  elif [ -f "$1" ]; then echo plain
  elif [ -e "$1" ]; then echo other
  else echo absent
  fi
}`;
const PLAIN_FILE_SCRIPT = `${FILE_KIND}\nkind "$1"\nexit 0`;
const REMOVE_FILE_SCRIPT = `${FILE_KIND}
was=$(kind "$1")
if [ "$was" = plain ]; then
  rm -f -- "$1" 2>/dev/null
  if [ "$(kind "$1")" = absent ]; then echo removed; else echo failed; fi
else echo "$was"
fi
exit 0`;

/**
 * Runs one of the scripts above.
 * @param {string} script
 * @param {string[]} args
 * @param {number} timeout
 * @param {HostSleep} sleep the host's wait, so a program that hangs holds nothing up
 * @returns {Promise<string | null>} what it printed; null when it did not run to its end in time
 */
async function runScript(script, args, timeout, sleep) {
  if (win()?.platform === "windows") return null;
  const answer = await settledWithin(
    Promise.resolve().then(() => exec("sh", ["-c", script, "sh", ...args], { timeout })),
    timeout,
    sleep,
  );
  const ended = /** @type {{ code?: number, stdout?: unknown } | null | undefined} */ (answer);
  return ended?.code === 0 ? String(ended.stdout ?? "") : null;
}

/** @param {unknown} path */
const absoluteOrBlank = (path) => (typeof path === "string" && /^\/[^\0]*$/.test(path) ? path : "");

/**
 * The downloads folder as this account has it: on Linux the one its desktop settings name, else
 * the one in the home folder.
 * @param {string} accountHome
 * @returns {Promise<string>}
 */
async function downloadsFolder(accountHome) {
  const usual = `${accountHome}/Downloads`;
  if (win()?.platform !== "linux") return usual;
  const text = await Promise.resolve(readTextFile(`${accountHome}/.config/user-dirs.dirs`)).catch(
    /** @returns {null} */ () => null,
  );
  const named = /^[ \t]*XDG_DOWNLOAD_DIR="([^"\n]+)"/m.exec(typeof text === "string" ? text : "")?.[1];
  if (!named) return usual;
  const path = named.replace(/^(?:\$HOME|\$\{HOME\})(?=\/|$)/, () => accountHome).replace(/\/+$/, "");
  return absoluteOrBlank(path) || usual;
}

/**
 * Resolves the real paths of `paths`, and of the folders the tick rule compares them with.
 * @param {unknown[]} paths
 * @param {HostSleep} sleep
 * @returns {Promise<ResolvedPaths | null>} null when the call did not end in time or its answer
 *   cannot be matched to the paths (a folder name with a line break in it)
 */
export async function resolveRealPaths(paths, sleep) {
  if (win()?.platform === "windows") return null;
  const accountHome = absoluteOrBlank(home()).replace(/\/+$/, "");
  if (!accountHome) return null;
  const downloads = await downloadsFolder(accountHome);
  const asked = [accountHome, ...paths.map(absoluteOrBlank)];
  const said = await runScript(REAL_PATHS_SCRIPT, [downloads, ...asked], REAL_PATHS_TIMEOUT_MS, sleep);
  const lines = said?.split("\n") ?? [];
  if (lines.length !== FIXED_LINES + asked.length + 1 || lines.at(-1) !== "") return null;
  const found = lines.slice(0, -1).map((line) => (line.startsWith("/") ? line : null));
  return {
    paths: found.slice(FIXED_LINES + 1),
    home: found[FIXED_LINES],
    tempDirs: [...new Set(found.slice(1, FIXED_LINES).filter((path) => path !== null))],
    downloads: found[0],
  };
}

/**
 * The last check before a launch into a place Auto picked: the folder is there, and its real path
 * is the one that was stored.
 * @param {string} path the stored real path
 * @param {HostSleep} sleep
 * @returns {Promise<"there" | "gone" | "unknown">} "unknown" when the check did not end in time
 */
export async function confirmPlace(path, sleep) {
  if (!absoluteOrBlank(path)) return "gone";
  const said = await runScript(LAST_CHECK_SCRIPT, [path], LEARN_LIMITS.lastCheckMs, sleep);
  if (said === null) return "unknown";
  return said === `${path}\n` ? "there" : "gone";
}

/**
 * @param {string} script
 * @param {string} path
 * @param {string[]} answers
 * @param {HostSleep} sleep
 * @returns {Promise<string>} one of `answers`, or "unknown"
 */
async function oneWord(script, path, answers, sleep) {
  if (!absoluteOrBlank(path)) return "unknown";
  const said = (await runScript(script, [path], SHELL_TIMEOUT_MS, sleep))?.trim() ?? "";
  return answers.includes(said) ? said : "unknown";
}

/**
 * Whether the learned file is a plain file. Herdr's file calls cannot tell: they follow a link.
 * @param {string} path
 * @param {HostSleep} sleep
 * @returns {Promise<string>} "plain", "absent", "other" (a link, a folder, anything else) or "unknown"
 */
export function plainFileState(path, sleep) {
  return oneWord(PLAIN_FILE_SCRIPT, path, ["plain", "absent", "other"], sleep);
}

/**
 * Forget: removes the learned file, and only when it is a plain file.
 * @param {string} path
 * @param {HostSleep} sleep
 * @returns {Promise<string>} "removed", "absent", "other" (left alone), "failed" or "unknown"
 */
export function removePlainFile(path, sleep) {
  return oneWord(REMOVE_FILE_SCRIPT, path, ["removed", "absent", "other", "failed"], sleep);
}
