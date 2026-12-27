// The clean-room rules, kept apart from the test so they can be pointed at a throwaway
// repository. They judge only what a push would publish: files git would add and commits
// reachable from HEAD. Stashes, abandoned commits and other branches stay private.

import { isUtf8 } from "node:buffer";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// Only the publisher's GitHub noreply address and example.com fixtures may appear; any other
// address, a personal noreply one included, is a violation.
export const PUBLISHER_EMAIL = "325787040+zeroshotordie@users.noreply.github.com";
const ALLOWED_EMAIL_DOMAINS = new Set(["example.com"]);
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;

// Assembled from parts so that the file holding these rules passes them itself.
const SLASH = "/";
const FORBIDDEN_PATTERNS = [
  {
    name: "macOS absolute user path",
    re: new RegExp(`${SLASH}(?:private${SLASH})?Users${SLASH}[A-Za-z0-9._-]+${SLASH}`),
  },
  { name: "Linux absolute home path", re: new RegExp(`${SLASH}home${SLASH}[A-Za-z0-9._-]+${SLASH}`) },
  { name: "Windows absolute user path", re: /[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\/ },
  { name: "Homebrew absolute path", re: new RegExp(`${SLASH}opt${SLASH}homebrew${SLASH}`) },
  { name: "macOS Library absolute path", re: new RegExp(`(?<!~)${SLASH}Library${SLASH}`) },
  {
    name: "TypeSafe API key token",
    re: /(?<![A-Za-z0-9])ts_(?!your_key_here\b|abc123456\b|supersecret123456\b|leak123456789\b)[A-Za-z0-9_-]{12,}/,
  },
  {
    name: "OpenAI/Anthropic API key token",
    re: /(?<![A-Za-z0-9])sk-(?!1234567890\b|leak123456789\b)[A-Za-z0-9_-]{12,}/,
  },
  { name: "GitHub PAT token", re: /\bgh[pousr]_[A-Za-z0-9_]{16,}/ },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{20,}/ },
  { name: "AWS access key ID", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Private key block", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  // One name for one thing: the security review is "the review" and its people "the red team".
  { name: "old name for the security review", re: new RegExp(`\\b${["adver", "sar"].join("")}(?:y|ies)\\b`, "i") },
];

const TEXT = "text";
const PNG = "PNG image";
const GIF = "GIF image";
const UNKNOWN_BINARY = "binary data of an unknown kind";
// How a file starts says what it is; its name does not. PNG and GIF, first in the list, are the
// two kinds with a rule of their own. The others are listed so the report can name what it
// found, and because a PDF or ZIP can be built from bytes that would otherwise pass for text.
export const BINARY_SIGNATURES = [
  [PNG, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  [GIF, [0x47, 0x49, 0x46, 0x38]],
  ["JPEG image", [0xff, 0xd8, 0xff]],
  ["PDF document", [0x25, 0x50, 0x44, 0x46, 0x2d]],
  ["ZIP archive", [0x50, 0x4b, 0x03, 0x04]],
  ["gzip archive", [0x1f, 0x8b]],
];
// The picture and nothing else: no text, EXIF, colour profile or timestamp chunk.
const PNG_PICTURE_CHUNKS = new Set(["IHDR", "PLTE", "tRNS", "sRGB", "IDAT", "IEND"]);
const GIF_VERSIONS = ["GIF87a", "GIF89a"];
// A short loop for the README fits in this; a screen recording does not.
const GIF_MAX_BYTES = 5 * 1024 * 1024;
// Named for the report. A timing or application block in its one allowed shape never gets here.
const GIF_OTHER_BLOCKS = new Map([
  [0x01, "text block"],
  [0xf9, "timing block of an unknown shape"],
  [0xfe, "comment block"],
  [0xff, "application block other than the loop count"],
]);

// A git hook exports these, and they would point every call below at the hook's repository
// instead of `root`.
const REDIRECTS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"];

function git(root, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !REDIRECTS.includes(key)));
  const run = spawnSync("git", args, { cwd: root, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (run.error) throw run.error;
  return run;
}

/** Tracked files plus new files that are not ignored: exactly what `git add -A` would publish. */
export function publishedFiles(root) {
  const run = git(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]);
  if (run.status !== 0) throw new Error(`git ls-files failed: ${run.stderr}`);
  // lstat, not exists: a link whose target is missing here is still published, as a path.
  return [...new Set(run.stdout.split("\0").filter(Boolean))].filter((rel) =>
    fs.lstatSync(path.join(root, rel), { throwIfNoEntry: false }),
  );
}

/** "text", or the kind of binary file these bytes are. The content decides, never the name. */
export function fileKind(bytes) {
  for (const [kind, start] of BINARY_SIGNATURES) {
    if (bytes.subarray(0, start.length).equals(Buffer.from(start))) return kind;
  }
  // A NUL byte is the sign git itself reads as binary; anything that is not UTF-8 cannot be read as text.
  return bytes.includes(0) || !isUtf8(bytes) ? UNKNOWN_BINARY : TEXT;
}

/** What a PNG holds beyond its picture: chunks outside the allowed few, and bytes after its end. */
export function pngExtras(bytes) {
  const extras = [];
  let offset = 8;
  let ended = false;
  while (!ended && offset + 12 <= bytes.length) {
    const type = bytes.subarray(offset + 4, offset + 8).toString("latin1");
    if (!PNG_PICTURE_CHUNKS.has(type)) extras.push(`chunk ${type}`);
    offset += 12 + bytes.readUInt32BE(offset);
    ended = type === "IEND";
  }
  if (!ended) extras.push("no end chunk");
  else if (offset !== bytes.length) extras.push(`${bytes.length - offset} byte(s) after its end`);
  return extras;
}

/**
 * What a GIF holds beyond its frames and how often they repeat: any other block, and bytes after
 * its end. Like the PNG rule this reads the file's parts, not what its colours and pixels spell.
 */
export function gifExtras(bytes) {
  if (!GIF_VERSIONS.includes(bytes.subarray(0, 6).toString("latin1"))) return ["no GIF87a or GIF89a start"];
  const colourTable = (flags) => (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);
  // Data comes in runs of up to 255 bytes, each led by its length; a zero length ends them.
  const runsAt = (at) => {
    const runs = [];
    for (; bytes[at] > 0; at += bytes[at] + 1) runs.push(bytes.subarray(at + 1, at + 1 + bytes[at]));
    return { runs, next: at + 1 };
  };
  const extras = [];
  let offset = 13 + colourTable(bytes[10]);
  // A file cut short runs off the end here and is reported below as having no end mark.
  while (offset < bytes.length) {
    const mark = bytes[offset];
    if (mark === 0x3b) {
      const after = bytes.length - offset - 1;
      return after ? [...extras, `${after} byte(s) after its end`] : extras;
    }
    if (mark === 0x2c) {
      // A frame: ten bytes of place and size, its own colours, one more byte, then its data.
      offset = runsAt(offset + 11 + colourTable(bytes[offset + 9])).next;
    } else if (mark === 0x21) {
      const label = bytes[offset + 1];
      const { runs, next } = runsAt(offset + 2);
      const timing = label === 0xf9 && runs.length === 1 && runs[0].length === 4;
      // The loop count is the one application block allowed, and only in its exact shape: a
      // block of that name could otherwise carry anything.
      const loop =
        label === 0xff &&
        runs.length === 2 &&
        runs[0].toString("latin1") === "NETSCAPE2.0" &&
        runs[1].length === 3 &&
        runs[1][0] === 1;
      if (!timing && !loop) extras.push(GIF_OTHER_BLOCKS.get(label) ?? `block number ${label}`);
      offset = next;
    } else {
      return [...extras, `unreadable byte at ${offset}`];
    }
  }
  return [...extras, "no end mark"];
}

function textViolations(label, text, denylist) {
  const violations = [];
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.re.test(text)) violations.push(`${label}: matched forbidden pattern "${rule.name}"`);
  }
  for (const match of text.matchAll(EMAIL_RE)) {
    const domain = match[1].toLowerCase();
    if (match[0].toLowerCase() !== PUBLISHER_EMAIL && !ALLOWED_EMAIL_DOMAINS.has(domain)) {
      violations.push(`${label}: unexpected email domain "${domain}"`);
    }
  }
  const lower = text.toLowerCase();
  for (const term of denylist) {
    // The entry itself stays out of the message: the list is private.
    if (lower.includes(term.toLowerCase())) violations.push(`${label}: matched .local-denylist.txt entry`);
  }
  return violations;
}

/**
 * One line per rule broken by the content of a file a push would publish. Every file is read:
 * text of any name against the patterns and the deny list, a PNG for anything beyond its
 * picture, a GIF for anything beyond its frames and for its size, and a file this scan cannot
 * read is reported instead of skipped.
 */
export function contentViolations(root, { denylist = [] } = {}) {
  const violations = [];
  for (const rel of publishedFiles(root)) {
    const full = path.join(root, rel);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      // Git stores a link as the path it points to, so that path is what gets published. Windows
      // hands the path back with backslashes, and a home folder spelt that way got past the
      // patterns above, so the path is judged as it was read and with forward slashes.
      const target = fs.readlinkSync(full);
      const found = [target, target.replaceAll("\\", "/")].flatMap((spelling) =>
        textViolations(`${rel} (the path it links to)`, spelling, denylist),
      );
      violations.push(...new Set(found));
    } else if (!stat.isFile()) {
      violations.push(`${rel}: not a regular file, which this scan cannot read`);
    } else {
      const bytes = fs.readFileSync(full);
      const kind = fileKind(bytes);
      if (kind === TEXT) {
        violations.push(...textViolations(rel, bytes.toString("utf8"), denylist));
      } else if (kind === PNG) {
        const extras = pngExtras(bytes);
        if (extras.length) violations.push(`${rel}: ${PNG} holds more than its picture: ${extras.join(", ")}`);
      } else if (kind === GIF) {
        const extras = gifExtras(bytes);
        if (extras.length) violations.push(`${rel}: ${GIF} holds more than its frames: ${extras.join(", ")}`);
        if (bytes.length > GIF_MAX_BYTES) violations.push(`${rel}: ${GIF} is larger than 5 MB`);
      } else {
        violations.push(`${rel}: ${kind}, which this scan cannot read`);
      }
    }
  }
  return violations;
}

// The security review's findings (RT-07) and the rules made from them (D31) are cited in the
// tests and in the change log. Each number has a row on its page, so whoever meets one can look
// it up. A number counts where it stands as a word.
export const NUMBER_PAGES = [
  { page: "docs/security-review.md", cited: /(?<![A-Za-z0-9_-])RT-\d+(?![A-Za-z0-9_])/g },
  { page: "docs/decisions.md", cited: /(?<![A-Za-z0-9_-])D\d+(?![A-Za-z0-9_])/g },
];
// A file's name spells a finding in small letters and without the dash, as in rt07-thing.
const FINDING_IN_NAME = /(?<![A-Za-z0-9])rt-?(\d+)(?![A-Za-z0-9])/gi;
const FIRST_CELL = /^\| *([^| ]+) *\|/gm;

/**
 * One line per finding or decision number that a published text file cites, in its content or
 * its name, without a row for it on the number's page. The number must be written as its row has
 * it: RT-07 without its zero does not find the row.
 */
export function numberViolations(root) {
  const texts = new Map();
  for (const rel of publishedFiles(root)) {
    const full = path.join(root, rel);
    const bytes = fs.lstatSync(full).isFile() ? fs.readFileSync(full) : Buffer.alloc(0);
    texts.set(rel, fileKind(bytes) === TEXT ? bytes.toString("utf8") : "");
  }
  const violations = [];
  for (const { page, cited } of NUMBER_PAGES) {
    const rows = new Set([...(texts.get(page) ?? "").matchAll(FIRST_CELL)].map((row) => row[1]));
    for (const [rel, text] of texts) {
      const words = `${rel.replace(FINDING_IN_NAME, " RT-$1 ")}\n${text}`;
      for (const number of new Set(words.match(cited))) {
        if (!rows.has(number)) violations.push(`${rel}: ${number} has no row in ${page}`);
      }
    }
  }
  return violations;
}

// The project is published from one commit. Older tags, commits, pull requests, issues and
// workflow runs are not there to link to, and a branch moves. So an address inside this
// repository names the release being published, or no version at all.
const NUMBERED = new Map([
  ["pull", "a pull request"],
  ["issues", "an issue"],
  ["discussions", "a discussion"],
]);
const REF_COMES_NEXT = ["tree", "blob", "raw", "blame"];
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What the path after the repository's address points at, when a new start would lose it. */
function lostTarget(parts, tag) {
  const [first, second, third] = parts;
  if (first === "commit" || first === "commits") return "a commit";
  if (first === "compare") return "a comparison of two versions";
  if (NUMBERED.has(first) && /^\d+$/.test(second ?? "")) return NUMBERED.get(first);
  if (first === "actions" && second === "runs") return "a workflow run";
  let ref = null;
  if (first === "releases" && (second === "tag" || second === "download")) ref = third;
  else if (REF_COMES_NEXT.includes(first)) ref = second;
  else if (first === "archive" && second) ref = parts.at(-1).replace(/\.(?:zip|tar\.gz)$/, "");
  return ref != null && ref !== tag ? `"${ref}" where only ${tag} may be named` : null;
}

/**
 * One line per address in a published text file that points into `repository` ("owner/name") at
 * anything a start from one commit loses: a commit, a comparison, a numbered pull request, issue
 * or discussion, a workflow run, and a tag or branch other than `tag`. A `--branch` on a line
 * with the repository's address is held to the same.
 */
export function historyLinkViolations(root, { repository, tag }) {
  // A full stop or comma after an address belongs to the sentence around it, so no part of the
  // path ends in one.
  const address = new RegExp(
    `(raw\\.githubusercontent|github)\\.com[/:]${escapeRegExp(repository)}(?![A-Za-z0-9_-])((?:/[A-Za-z0-9._~%@+-]*[A-Za-z0-9_~%@+-])*)`,
    "gi",
  );
  const violations = [];
  for (const rel of publishedFiles(root)) {
    const full = path.join(root, rel);
    const bytes = fs.lstatSync(full).isFile() ? fs.readFileSync(full) : Buffer.alloc(0);
    if (fileKind(bytes) !== TEXT) continue;
    for (const line of bytes.toString("utf8").split(/\r?\n/)) {
      const links = [...line.matchAll(address)];
      for (const [whole, host, tail] of links) {
        const parts = tail.split("/").filter(Boolean);
        // The raw host has the tag or branch first, alone or after "refs/tags".
        const asWeb = host.toLowerCase() === "github" ? parts : ["raw", ...parts.slice(parts[0] === "refs" ? 2 : 0)];
        const target = lostTarget(asWeb, tag);
        if (target) violations.push(`${rel}: links to ${target} of this repository: ${whole}`);
      }
      const branch = links.length ? /(?:^|\s)--branch[ =]([^\s`"']+)/.exec(line)?.[1] : null;
      if (branch && branch !== tag) violations.push(`${rel}: clones "${branch}" where only ${tag} may be named`);
    }
  }
  return violations;
}

// A commit named by its id alone, the way git prints one: 7 to 40 characters, each 0-9 or a-f
// with a digit among them (so "defaced" stays a word), standing by itself in a sentence. An id
// that is part of something else is not judged here: in an address, after the @ of a pinned
// action, behind the label of a checksum, in front of a file's ending. A checksum of 64
// characters is too long to be one.
const BARE_COMMIT_ID = /(?<![^\s([{"'`<,;])(?=[a-f]*\d)[0-9a-f]{7,40}(?![^\s)\]}"'`>,;.:!?^~]|\.\w)/g;
// Program files and JSON data are full of numbers and made-up keys of that shape, so in those
// only the comments are read, which is where people write about the code.
const COMMENTS_ONLY = /\.(?:[cm]?js|ts|jsonc?|jsonl)$/i;
const COMMENT = /\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm;

/**
 * One line per commit that a published text file names by its id: on a page or in any other
 * text in full, in a program file or JSON data in its comments. An id says nothing to a reader,
 * and it points at nothing once the project is published again from one commit.
 */
export function commitIdViolations(root) {
  const violations = [];
  for (const rel of publishedFiles(root)) {
    const full = path.join(root, rel);
    const bytes = fs.lstatSync(full).isFile() ? fs.readFileSync(full) : Buffer.alloc(0);
    if (fileKind(bytes) !== TEXT) continue;
    const text = bytes.toString("utf8");
    const read = COMMENTS_ONLY.test(rel) ? (text.match(COMMENT) ?? []).join("\n") : text;
    for (const id of new Set(read.match(BARE_COMMIT_ID))) violations.push(`${rel}: names a commit by its id: ${id}`);
  }
  return violations;
}

function reachableCommits(root) {
  const run = git(root, ["log", "HEAD", "--format=%h%x09%an|%ae%x09%cn|%ce%x09%ai%x09%ci"]);
  if (run.status !== 0) throw new Error(`git log failed: ${run.stderr}`);
  return run.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((row) => row.split("\t"));
}

/** One line per commit reachable from HEAD whose author or committer is not the publisher. */
export function identityViolations(root, { name, email }) {
  const expected = `${name}|${email}`;
  const violations = [];
  for (const [hash, author, committer] of reachableCommits(root)) {
    for (const who of new Set([author, committer])) {
      if (who !== expected) violations.push(`${hash}: unexpected commit identity ${who}`);
    }
  }
  return violations;
}

/** One line per commit reachable from HEAD whose author or commit date is not midnight UTC. */
export function dateViolations(root) {
  const violations = [];
  for (const [hash, , , authorDate, commitDate] of reachableCommits(root)) {
    for (const date of new Set([authorDate, commitDate])) {
      if (!/ 00:00:00 \+0000$/.test(date)) violations.push(`${hash}: date is not midnight UTC: ${date}`);
    }
  }
  return violations;
}

/** Real damage only: unreachable objects are normal in a working repository. */
export function fsckProblems(root) {
  const run = git(root, ["fsck", "--strict", "--no-dangling"]);
  const output = `${run.stdout}${run.stderr}`;
  const errors = output.split(/\r?\n/).filter((line) => /^(error|fatal|missing|broken)\b/i.test(line));
  if (run.status === 0 && errors.length === 0) return [];
  return errors.length ? errors : [`git fsck exited with ${run.status}: ${output.trim()}`];
}
