// The rules for saving a thought without launching anything (D105): what the save command may be,
// how the text is handed to it, and how the built-in notes file is written and undone.
// Pure ES module (zero "herdr" or UI imports): config.js writes the files, save.js runs the command.

import { cleanLabel, utf8Bytes } from "./catalog.js";

export const NOTES_FILENAME = "notes.md";
export const NOTES_FILES_DIRNAME = "notes-files";
export const SAVE_TIMEOUT_MS = 15000;
/** Herdr reads a text file of up to 1 MiB. Past that the notes could not be read back. */
export const NOTES_MAX_BYTES = 960 * 1024;
export const NOTE_MAX_BYTES = 64 * 1024;
export const WINDOWS_CMD_MAX_BYTES = 8 * 1024;
export const SAVE_CMD_MAX_ARGS = 32;
export const SAVE_CMD_MAX_ARG_CHARS = 1024;

/** Stands for the draft in a save command. Only an argument that is exactly this is replaced. */
const TEXT_TOKEN = "{text}";
const NO_SHELL = "Enter a program and its arguments without shell pipes or redirects.";
const NOTHING_TO_SAVE = "Type something to save first.";

/**
 * There is something to act on: at least one letter or digit. Blanks, zero-width characters and
 * punctuation alone used to start a session with nothing to do (RT-13).
 * @param {unknown} text what is in the box; anything but a string counts as its text form
 * @returns {boolean}
 */
export function hasLaunchableText(text) {
  return /[\p{L}\p{N}]/u.test(String(text ?? ""));
}

/**
 * The draft as it is saved. No program can be started with a NUL byte in an argument.
 * @param {unknown} text
 * @returns {string}
 */
const savedText = (text) =>
  String(text ?? "")
    .replaceAll("\0", "")
    .trim();

// ---- The save command ----

/**
 * One shape for both answers, because this project's checker cannot tell them apart by `ok`.
 * @typedef {object} SaveArgv
 * @property {boolean} ok
 * @property {string[]} [argv] the program and its arguments; empty for the built-in notes file
 * @property {string} [error] given when `ok` is false: the line to show
 */

/**
 * @param {string} error
 * @returns {{ ok: boolean, error: string }}
 */
const refused = (error) => ({ ok: false, error });

/**
 * The one check of a save command, for what is typed in Settings and for what the settings file
 * holds. No shell ever runs, so a `|` that is an argument of its own is harmless here.
 * @param {unknown} raw free-form: of any type
 * @returns {SaveArgv}
 */
export function validateSaveArgv(raw) {
  if (raw === null || raw === undefined || raw === "") return { ok: true, argv: [] };
  if (!Array.isArray(raw)) return refused("The save command must be a list: a program, then its arguments.");
  if (raw.length === 0) return { ok: true, argv: [] };
  if (raw.length > SAVE_CMD_MAX_ARGS) return refused(`The save command can have ${SAVE_CMD_MAX_ARGS} parts at most.`);
  // Array.from reads a hole in the list as undefined, which every() would pass over.
  const parts = Array.from(raw);
  if (!parts.every((part) => typeof part === "string" && part.length > 0)) {
    return refused("Every part of the save command must be text, and none may be empty.");
  }
  if (parts.some((part) => part.length > SAVE_CMD_MAX_ARG_CHARS)) {
    return refused(`Each part of the save command can have ${SAVE_CMD_MAX_ARG_CHARS} characters at most.`);
  }
  if (parts.some((part) => /[\0\r\n]/.test(part))) return refused("The save command must be on one line.");
  // The draft is never the program that is started.
  if (!parts[0].trim() || parts[0] === TEXT_TOKEN) return refused("Start the save command with a program.");
  return { ok: true, argv: parts };
}

const QUOTES = ["'", '"'];
const SHELL_OPERATORS = ["|", "&", ";", "<", ">", "`"];

/**
 * Whether a backslash stands for the character after it. Elsewhere it is an ordinary character, so
 * that a Windows path can be typed as it is. Inside single quotes it always is one.
 * @param {string} next
 * @param {string} quote the quote that is open, or ""
 * @returns {boolean}
 */
function isEscaped(next, quote) {
  if (quote) return quote === '"' && (next === '"' || next === "\\");
  return /\s/.test(next) || next === "\\" || QUOTES.includes(next) || SHELL_OPERATORS.includes(next);
}

/**
 * Reads the line typed in Settings into a program and its arguments. Nothing is ever handed to a
 * shell, so a pipe or a redirect outside quotes cannot do what it says and is turned down.
 * @param {unknown} rawText
 * @returns {SaveArgv}
 */
export function parseSaveCommand(rawText) {
  if (rawText !== null && rawText !== undefined && typeof rawText !== "string") {
    return refused("The save command must be text.");
  }
  const text = typeof rawText === "string" ? rawText : "";
  if (!text.trim()) return { ok: true, argv: [] };
  if (/[\0\r\n]/.test(text)) return refused("The save command must be on one line.");
  /** @type {string[]} */
  const argv = [];
  let quote = "";
  let part = "";
  // Apart from `part`, since "" is a part as well: an empty one, which the check below refuses.
  let started = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "\\" && quote !== "'") {
      if (i + 1 === text.length) return refused("The save command ends in a backslash.");
      const escaped = isEscaped(text[i + 1], quote);
      part += escaped ? text[i + 1] : char;
      started = true;
      if (escaped) i += 1;
    } else if (quote) {
      if (char === quote) quote = "";
      else part += char;
    } else if (QUOTES.includes(char)) {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) argv.push(part);
      part = "";
      started = false;
    } else if (SHELL_OPERATORS.includes(char)) {
      return refused(NO_SHELL);
    } else {
      part += char;
      started = true;
    }
  }
  if (quote) return refused("A quote in the save command is not closed.");
  if (started) argv.push(part);
  return validateSaveArgv(argv);
}

/**
 * A save command as one line to edit. parseSaveCommand() reads it back into the same parts.
 * @param {unknown} argv
 * @returns {string} "" for the built-in notes file, and for anything that is no save command
 */
export function formatSaveCommand(argv) {
  const parts = validateSaveArgv(argv).argv ?? [];
  return parts
    .map((part) => {
      if (/^[^\s'"\\|&;<>`]+$/.test(part)) return part;
      return part.includes("'") ? `"${part.replace(/["\\]/g, "\\$&")}"` : `'${part}'`;
    })
    .join(" ");
}

/**
 * Whether Windows would run this through cmd.exe, which reads the arguments a second time as
 * commands. Windows ignores dots and spaces at the end of a file name.
 * @param {unknown} bin
 * @returns {boolean}
 */
export function isWindowsBatchTarget(bin) {
  return /\.(?:bat|cmd)[.\s]*$/i.test(String(bin ?? ""));
}

/**
 * Why Windows must not be given this program as a save command: both read the text a second time,
 * as commands. cmd.exe does so whatever the arguments before the text are.
 * @param {unknown} bin
 * @returns {string | null} the line to show, or null when nothing speaks against it
 */
export function windowsProgramProblem(bin) {
  if (isWindowsBatchTarget(bin)) return "Batch files (.bat/.cmd) are not allowed as save commands on Windows.";
  const name = String(bin ?? "")
    .split(/[\\/:]/)
    .at(-1);
  return /^\s*cmd(?:\.exe)?[.\s]*$/i.test(name) ? "cmd.exe is not allowed as a save command on Windows." : null;
}

/**
 * Whether the save command says that its options end where the draft begins.
 * @param {unknown} argv
 * @returns {boolean}
 */
export function hasDashSeparatorBeforeText(argv) {
  if (!Array.isArray(argv)) return false;
  const at = argv.indexOf(TEXT_TOKEN);
  return argv[(at === -1 ? argv.length : at) - 1] === "--";
}

/**
 * What a press of Save does.
 * @typedef {object} SaveSpec
 * @property {boolean} ok
 * @property {"notes" | "command"} [mode] "notes" for the built-in file, "command" for the person's own
 * @property {string} [bin]
 * @property {string[]} [args]
 * @property {string} [program] the program's name without its folder, to show
 * @property {string} [error] given when `ok` is false: the line to show. Nothing was saved.
 */

/**
 * @param {unknown} argv the save command from the settings
 * @param {unknown} text the draft
 * @param {{ home?: string | null, platform?: string | null }} [machine] `platform` is "macos",
 *   "linux" or "windows"
 * @returns {SaveSpec}
 */
export function buildSaveExecSpec(argv, text, { home = null, platform = null } = {}) {
  const command = validateSaveArgv(argv);
  if (!command.ok) return refused(command.error);
  const cleaned = savedText(text);
  if (!hasLaunchableText(cleaned)) return refused(NOTHING_TO_SAVE);
  if (command.argv.length === 0) return { ok: true, mode: "notes" };

  const windows = platform === "windows";
  const [program, ...rest] = command.argv;
  if (utf8Bytes(cleaned) > (windows ? WINDOWS_CMD_MAX_BYTES : NOTE_MAX_BYTES)) {
    return refused("Note is too long for the save command (kept in the editor).");
  }
  const problem = windows ? windowsProgramProblem(program) : null;
  if (problem) return refused(problem);
  if (cleaned.startsWith("-") && !hasDashSeparatorBeforeText(command.argv)) {
    return refused(
      "Draft starts with '-'. Add '--' before {text} in Settings > Save without launching so it is not read as a flag.",
    );
  }
  const bin = !windows && home && program.startsWith("~/") ? `${home.replace(/\/+$/, "")}${program.slice(1)}` : program;
  const args = rest.includes(TEXT_TOKEN)
    ? rest.map((part) => (part === TEXT_TOKEN ? cleaned : part))
    : [...rest, cleaned];
  const name = program.split(windows ? /[\\/]/ : "/").at(-1);
  return { ok: true, mode: "command", bin, args, program: cleanLabel(name, 48) || "your save command" };
}

// ---- The built-in notes file ----

/** @param {number} n */
const twoDigits = (n) => String(n).padStart(2, "0");

/**
 * @param {number} now in milliseconds
 * @returns {string} this computer's own date and time, to the second
 */
function localStamp(now) {
  const at = new Date(now);
  const day = [String(at.getFullYear()).padStart(4, "0"), twoDigits(at.getMonth() + 1), twoDigits(at.getDate())];
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()].map(twoDigits);
  return `${day.join("-")} ${time.join(":")}`;
}

/** @param {unknown} attachments */
const hasPicture = (attachments) =>
  Array.isArray(attachments) &&
  attachments.some((file) => file?.isImage === true && typeof file.path === "string" && file.path.trim() !== "");

/**
 * One note as it stands in the notes file. Text that does not fit is refused and never cut: the
 * draft is cleared after a save, and the rest would be lost with it. A picture is a note without
 * any text too (D113): the file can list it, which a save command cannot be asked to do.
 * @param {unknown} text
 * @param {{ attachments?: (string | { path?: string, isImage?: boolean })[], now?: number }} [note]
 * @returns {{ ok: boolean, block?: string, error?: string }}
 */
export function formatBuiltInNote(text, { attachments = [], now = Date.now() } = {}) {
  const trimmed = savedText(text);
  if (!hasLaunchableText(trimmed) && !hasPicture(attachments)) return refused(NOTHING_TO_SAVE);
  if (utf8Bytes(trimmed) > NOTE_MAX_BYTES) return refused("Note is over 64 KB (kept in the editor).");
  const paths = (Array.isArray(attachments) ? attachments : [])
    .map((file) => String((typeof file === "string" ? file : file?.path) ?? "").replace(/[\0\r\n]+/g, " "))
    .filter((path) => path.trim());
  const list = paths.length > 0 ? `Attachments:\n${paths.map((path) => `- ${path}\n`).join("")}` : "";
  const parts = [`## ${localStamp(now)}\n`, trimmed && `${trimmed}\n`, list].filter(Boolean);
  return { ok: true, block: parts.join("\n") };
}

/**
 * The notes file with one more note at its end. What is in it already stays byte for byte.
 * @param {unknown} existingText null when there is no file
 * @param {string} block
 * @returns {{ ok: boolean, text?: string, error?: string }}
 */
export function appendNoteContent(existingText, block) {
  const existing = String(existingText ?? "");
  const gap = !existing || existing.endsWith("\n\n") ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
  const text = `${existing}${gap}${block}`;
  if (utf8Bytes(text) > NOTES_MAX_BYTES) {
    return refused("notes.md is full (960 KB limit). Move or archive it before saving more.");
  }
  return { ok: true, text };
}

/**
 * The notes file without the note that was just saved. It goes only as it was written: from the
 * end of the file, or from where it stands exactly once. Anything else is the person's own edit.
 * @param {unknown} fileText
 * @param {unknown} block
 * @returns {{ ok: boolean, text?: string }}
 */
export function removeBuiltInNote(fileText, block) {
  if (typeof fileText !== "string" || typeof block !== "string" || !block) return { ok: false };
  /** @type {number[]} */
  const found = [];
  for (let at = fileText.indexOf(block); at !== -1; at = fileText.indexOf(block, at + 1)) {
    if (at === 0 || fileText[at - 1] === "\n") found.push(at);
  }
  const last = found.at(-1);
  if (last === undefined || (found.length > 1 && last + block.length !== fileText.length)) return { ok: false };
  const before = fileText.slice(0, last);
  const after = fileText.slice(last + block.length);
  // The empty line that set the note apart goes with it.
  if (before.endsWith("\n\n")) return { ok: true, text: before.slice(0, -1) + after };
  return { ok: true, text: before + (before ? after : after.replace(/^\n/, "")) };
}
