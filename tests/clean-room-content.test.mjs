// Proves the content scan on throwaway repositories in the temp folder: a forbidden word is found
// in a text file of any name, what a file is gets decided by how it starts, a picture passes only
// when it holds nothing but the picture, and a file the scan cannot read is reported instead of
// skipped. The same repositories prove the number rule (a finding or decision number passes only
// with a row on its page) and the rule for addresses inside the project (this release or no
// version at all).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import {
  BINARY_SIGNATURES,
  commitIdViolations,
  contentViolations,
  historyLinkViolations,
  NUMBER_PAGES,
  numberViolations,
} from "./clean-room-checks.mjs";

const WORD = "quokka-harbour";
const DENY = { denylist: [WORD] };
const DENIED = "matched .local-denylist.txt entry";
// Put together here so that this file passes the scan it tests.
const HOME_PATH = ["", "home", "sample-person", "notes", ""].join("/");
const STRAY_ADDRESS = ["someone", "mail.test"].join("@");
const GIF_LIMIT = 5 * 1024 * 1024;
const MORE_THAN_FRAMES = "GIF image holds more than its frames";

const TEXT_NAMES = [
  "notes.jsonl",
  "settings.jsonc",
  "types.d.ts",
  "workflow.yml",
  ".npmrc",
  ".github/CODEOWNERS",
  "Makefile",
  "data.unheard-of",
  "README.MD",
  "old.js",
];

function makeRepo(t, files) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "clean-room-content-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const dir = path.join(scratch, "repo");
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  const emptyConfig = path.join(scratch, "empty-gitconfig");
  fs.writeFileSync(emptyConfig, "");
  // No GIT_* variable from the caller and no personal or system git config may reach this repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const git = (...args) => {
    const run = spawnSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: { ...env, GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: "1" },
    });
    assert.equal(run.status, 0, `git ${args.join(" ")} failed: ${run.stderr}`);
  };
  git("init", "--quiet", "--initial-branch=main");
  return { dir, git };
}

// Tracked on purpose, and forced: an ignore rule in the home folder of whoever runs this must
// not be able to hide a planted file from the scan.
function track({ git }) {
  git("add", "--force", "--all");
}

function chunk(type, data = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const frame = Buffer.alloc(8 + body.length);
  frame.writeUInt32BE(data.length, 0);
  body.copy(frame, 4);
  frame.writeUInt32BE(zlib.crc32(body), 4 + body.length);
  return frame;
}

/** A real one-pixel PNG, with `extra` chunks placed before its end. */
function png(...extra) {
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]);
  const pixel = zlib.deflateSync(Buffer.from([0, 0]));
  const signature = Buffer.from(BINARY_SIGNATURES[0][1]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", pixel), ...extra, chunk("IEND")]);
}

/** Data as a GIF stores it: runs of up to 255 bytes, each led by its length, then a zero. */
function runs(...pieces) {
  const led = pieces.flatMap((piece) => [Buffer.from([piece.length]), Buffer.from(piece, "latin1")]);
  return Buffer.concat([...led, Buffer.from([0])]);
}

/** A one-pixel GIF frame with `dataLength` bytes of data, and four colours of its own when asked. */
function frame(dataLength = 2, { ownColours = false } = {}) {
  const place = Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, ownColours ? 0x81 : 0]);
  const data = Buffer.alloc(dataLength, 0x55);
  const pieces = [];
  for (let at = 0; at < data.length; at += 255) pieces.push(data.subarray(at, at + 255));
  return Buffer.concat([place, Buffer.alloc(ownColours ? 12 : 0), Buffer.from([2]), runs(...pieces)]);
}

/** A GIF block that is not a frame: its label, then its data in runs. */
function block(label, ...pieces) {
  return Buffer.concat([Buffer.from([0x21, label]), runs(...pieces)]);
}

/** A one-pixel GIF with two colours, holding `blocks` before its end mark. */
function gif(...blocks) {
  const start = Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00", "latin1");
  return Buffer.concat([start, Buffer.alloc(6), ...blocks, Buffer.from([0x3b])]);
}

/** A GIF of exactly `total` bytes with nothing extra: full runs of data, and one run for the rest. */
function gifOfSize(total) {
  const room = total - gif(frame(0), frame(0)).length;
  const fullRuns = Math.floor((room - 2) / 256);
  return gif(frame(fullRuns * 255), frame(room - fullRuns * 256 - 1));
}

const LOOP_FOREVER = block(0xff, "NETSCAPE2.0", [1, 0, 0]);
const TIMING = block(0xf9, [4, 10, 0, 0]);

test("clean-room content: a forbidden word is found in a text file of any name", (t) => {
  const files = Object.fromEntries(TEXT_NAMES.map((name) => [name, `made-up line\nsee ${WORD} here\n`]));
  const repo = makeRepo(t, { ...files, "clean.txt": "nothing to see\n" });
  track(repo);

  const expected = TEXT_NAMES.map((name) => `${name}: ${DENIED}`);
  assert.deepEqual(contentViolations(repo.dir, DENY).sort(), expected.sort());
});

test("clean-room content: the old name for the security review is found, the word for a kind of test is not", (t) => {
  // Put together here so that this file passes the scan it tests.
  const oldName = ["adver", "sary"].join("");
  const repo = makeRepo(t, {
    "tests/one.test.mjs": `// table in round 2 of the ${oldName}'s report\n`,
    "tests/fixtures/two.json": `{ "${oldName.toUpperCase()}": [], "note": "two ${oldName.slice(0, -1)}ies" }\n`,
    "mods/sample/words.js":
      'export const QA = "Pre-Done Adversarial QA";\nexport const KEYWORDS = "adversarial|invariant";\n',
  });
  track(repo);

  const found = 'matched forbidden pattern "old name for the security review"';
  assert.deepEqual(contentViolations(repo.dir).sort(), [
    `tests/fixtures/two.json: ${found}`,
    `tests/one.test.mjs: ${found}`,
  ]);
});

test("clean-room content: the path and address rules reach the file kinds the old list skipped", (t) => {
  const repo = makeRepo(t, {
    "cases.jsonl": `{"text":"open ${HOME_PATH}today.md"}\n`,
    Makefile: `# ask ${STRAY_ADDRESS}\n`,
    ".editorconfig": "# write to someone@example.com\n",
  });
  track(repo);

  assert.deepEqual(contentViolations(repo.dir).sort(), [
    'Makefile: unexpected email domain "mail.test"',
    'cases.jsonl: matched forbidden pattern "Linux absolute home path"',
  ]);
});

test("clean-room content: what a file is gets decided by how it starts, not by its name", (t) => {
  // PNG and GIF come first in the list and have rules of their own, proven below.
  const others = BINARY_SIGNATURES.slice(2);
  const disguised = others.map(([, start], index) => [
    `disguised-${index}.md`,
    Buffer.concat([Buffer.from(start), Buffer.from(` ${WORD}\n`)]),
  ]);
  const repo = makeRepo(t, {
    "picture.png": png(),
    "picture-named-as-notes.txt": png(),
    "tagged.png": png(chunk("tEXt", Buffer.from(`Comment\0${WORD}`, "latin1"))),
    "tail.png": Buffer.concat([png(), Buffer.from(WORD)]),
    "cut-short.png": png().subarray(0, -12),
    "text-named-as-picture.png": `${WORD}\n`,
    "unknown.dat": Buffer.concat([Buffer.from([1, 2, 0, 3]), Buffer.from(WORD)]),
    "latin1.txt": Buffer.concat([Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20]), Buffer.from(WORD)]),
    ...Object.fromEntries(disguised),
  });
  track(repo);

  const expected = [
    "tagged.png: PNG image holds more than its picture: chunk tEXt",
    `tail.png: PNG image holds more than its picture: ${WORD.length} byte(s) after its end`,
    "cut-short.png: PNG image holds more than its picture: no end chunk",
    `text-named-as-picture.png: ${DENIED}`,
    "unknown.dat: binary data of an unknown kind, which this scan cannot read",
    "latin1.txt: binary data of an unknown kind, which this scan cannot read",
    ...others.map(([kind], index) => `disguised-${index}.md: ${kind}, which this scan cannot read`),
  ];
  assert.deepEqual(contentViolations(repo.dir, DENY).sort(), expected.sort());
});

test("clean-room content: a GIF passes only when it holds its frames and its loop count, nothing else", (t) => {
  const still = gif(frame());
  const loop = gif(LOOP_FOREVER, TIMING, frame(), TIMING, frame(300, { ownColours: true }));
  const repo = makeRepo(t, {
    "still.gif": still,
    "loop.gif": loop,
    "loop-named-as-notes.txt": loop,
    "comment.gif": gif(block(0xfe, WORD), frame()),
    "caption.gif": gif(block(0x01, Buffer.alloc(12), WORD), frame()),
    "unknown-block.gif": gif(block(0x99, WORD), frame()),
    "other-application.gif": gif(block(0xff, "XMP DataXMP", WORD), frame()),
    "other-application-shaped-as-loop-count.gif": gif(block(0xff, "QUOKKAS-2.0", [1, 0, 0]), frame()),
    "loop-count-with-a-rider.gif": gif(block(0xff, "NETSCAPE2.0", [1, 0, 0], WORD), frame()),
    "loop-name-other-content.gif": gif(block(0xff, "NETSCAPE2.0", [2, 0, 0, 0, 0]), frame()),
    "timing-with-a-rider.gif": gif(block(0xf9, [4, 10, 0, 0], WORD), frame()),
    "two-extras.gif": Buffer.concat([gif(block(0xfe, WORD), frame()), Buffer.from(WORD)]),
    "tail.gif": Buffer.concat([loop, Buffer.from(WORD)]),
    "stray-bytes-between-frames.gif": gif(frame(), Buffer.from(WORD), frame()),
    "no-end-mark.gif": loop.subarray(0, -1),
    "cut-inside-a-frame.gif": loop.subarray(0, -40),
    "cut-inside-the-start.gif": still.subarray(0, 9),
    "unknown-version.gif": Buffer.concat([Buffer.from("GIF88a"), still.subarray(6)]),
    "word-after-a-gif-start.md": `GIF8 ${WORD}\n`,
  });
  track(repo);

  const expected = [
    `comment.gif: ${MORE_THAN_FRAMES}: comment block`,
    `caption.gif: ${MORE_THAN_FRAMES}: text block`,
    `unknown-block.gif: ${MORE_THAN_FRAMES}: block number 153`,
    `other-application.gif: ${MORE_THAN_FRAMES}: application block other than the loop count`,
    `other-application-shaped-as-loop-count.gif: ${MORE_THAN_FRAMES}: application block other than the loop count`,
    `loop-count-with-a-rider.gif: ${MORE_THAN_FRAMES}: application block other than the loop count`,
    `loop-name-other-content.gif: ${MORE_THAN_FRAMES}: application block other than the loop count`,
    `timing-with-a-rider.gif: ${MORE_THAN_FRAMES}: timing block of an unknown shape`,
    `two-extras.gif: ${MORE_THAN_FRAMES}: comment block, ${WORD.length} byte(s) after its end`,
    `tail.gif: ${MORE_THAN_FRAMES}: ${WORD.length} byte(s) after its end`,
    `stray-bytes-between-frames.gif: ${MORE_THAN_FRAMES}: unreadable byte at ${gif(frame()).length - 1}`,
    `no-end-mark.gif: ${MORE_THAN_FRAMES}: no end mark`,
    `cut-inside-a-frame.gif: ${MORE_THAN_FRAMES}: no end mark`,
    `cut-inside-the-start.gif: ${MORE_THAN_FRAMES}: no end mark`,
    `unknown-version.gif: ${MORE_THAN_FRAMES}: no GIF87a or GIF89a start`,
    `word-after-a-gif-start.md: ${MORE_THAN_FRAMES}: no GIF87a or GIF89a start`,
  ];
  assert.deepEqual(contentViolations(repo.dir, DENY).sort(), expected.sort());
});

test("clean-room content: a GIF may be 5 MB and not one byte more", (t) => {
  const atLimit = gifOfSize(GIF_LIMIT);
  const overLimit = gifOfSize(GIF_LIMIT + 1);
  assert.deepEqual([atLimit.length, overLimit.length], [GIF_LIMIT, GIF_LIMIT + 1]);
  const repo = makeRepo(t, { "at-limit.gif": atLimit, "over-limit.gif": overLimit });
  track(repo);

  assert.deepEqual(contentViolations(repo.dir), ["over-limit.gif: GIF image is larger than 5 MB"]);
});

test("clean-room content: a link is judged by the path it points to, even when nothing is there", (t) => {
  const repo = makeRepo(t, { "note.txt": "made-up content\n" });
  try {
    fs.symlinkSync(`${HOME_PATH}missing.txt`, path.join(repo.dir, "shortcut"));
    fs.symlinkSync("note.txt", path.join(repo.dir, "harmless"));
  } catch (err) {
    // Windows lets only some accounts make links.
    if (err.code === "EPERM") return t.skip("this account may not create links");
    throw err;
  }
  track(repo);

  assert.deepEqual(contentViolations(repo.dir), [
    'shortcut (the path it links to): matched forbidden pattern "Linux absolute home path"',
  ]);
});

// On Windows a link's path comes back with backslashes, whoever made the link. A link made here
// with backslashes in its path stands in for that on the other systems.
test("clean-room content: a link's path is judged the same whichever way its slashes lean", (t) => {
  const repo = makeRepo(t, { "note.txt": "made-up content\n" });
  try {
    fs.symlinkSync(`${HOME_PATH.replaceAll("/", "\\")}missing.txt`, path.join(repo.dir, "shortcut"));
  } catch (err) {
    if (err.code === "EPERM") return t.skip("this account may not create links");
    throw err;
  }
  track(repo);

  assert.deepEqual(contentViolations(repo.dir), [
    'shortcut (the path it links to): matched forbidden pattern "Linux absolute home path"',
  ]);
});

// ---- Finding and decision numbers ----

const [REVIEW_PAGE, RULES_PAGE] = NUMBER_PAGES.map(({ page }) => page);
// Numbers without a row are put together here, so that this file passes the rule it tests.
const finding = (digits) => ["RT", digits].join("-");
const rule = (digits) => ["D", digits].join("");
const noRow = (file, number, page) => `${file}: ${number} has no row in ${page}`;
const numberTable = (...numbers) =>
  ["| No. | What | Now |", "|---|---|---|", ...numbers.map((n) => `| ${n} | a made-up row | fixed |`), ""].join("\n");

test("clean-room content: a finding or decision number passes only with a row on its page", (t) => {
  const repo = makeRepo(t, {
    [REVIEW_PAGE]: `${numberTable("RT-01", "RT-37")}\nRT-01 led to a rule (D1), and ${finding("64")} to none.\n`,
    [RULES_PAGE]: numberTable("D1", "D29"),
    "CHANGELOG.md": `- The folder is safe now. (RT-01)\n- Still open: ${finding("52")}.\n`,
    "tests/rt37-one-line.test.mjs": "// RT-37 (decision D29(b)): made-up\n",
    "tests/rt8-short.test.mjs": `// "D1: made-up", D29(c) and ${rule("77")}.\n`,
    "notes/plain.unheard-of": `see ${finding("1")} and ${rule("01")}\n`,
  });
  track(repo);

  assert.deepEqual(numberViolations(repo.dir).sort(), [
    noRow("CHANGELOG.md", finding("52"), REVIEW_PAGE),
    noRow(REVIEW_PAGE, finding("64"), REVIEW_PAGE),
    noRow("notes/plain.unheard-of", rule("01"), RULES_PAGE),
    noRow("notes/plain.unheard-of", finding("1"), REVIEW_PAGE),
    noRow("tests/rt8-short.test.mjs", rule("77"), RULES_PAGE),
    noRow("tests/rt8-short.test.mjs", finding("8"), REVIEW_PAGE),
  ]);
});

test("clean-room content: a number has no row without its page, or with a row on the other page", (t) => {
  const repo = makeRepo(t, { [RULES_PAGE]: numberTable("D1", "RT-01"), "notes.md": "RT-01 and D1\n" });
  track(repo);

  assert.deepEqual(numberViolations(repo.dir).sort(), [
    noRow(RULES_PAGE, "RT-01", REVIEW_PAGE),
    noRow("notes.md", "RT-01", REVIEW_PAGE),
  ]);
});

test("clean-room content: text that only looks like a number is left alone, and so is a picture", (t) => {
  const lookalikes = [
    "START-12",
    "X-RT-12",
    "RT-12b",
    "RT_12",
    "RT12",
    "rt-12",
    "RT-x",
    "0xD2",
    "\\uD83D",
    "D2x",
    "abcD12",
    "x-D5",
    "d12",
  ];
  const repo = makeRepo(t, {
    "notes.md": `${lookalikes.join(" ")}\n`,
    "tests/part12.test.mjs": "// made-up\n",
    "tests/smart-12.md": "made-up\n",
    "shot.png": Buffer.concat([png(), Buffer.from(` ${finding("99")} ${rule("99")} `)]),
  });
  track(repo);

  assert.deepEqual(numberViolations(repo.dir), []);
});

// ---- Addresses inside the project ----

const PROJECT = { repository: "example-owner/example-mod", tag: "v2.3.0" };
const WEB = `https://github.com/${PROJECT.repository}`;
const RAW = `https://raw.githubusercontent.com/${PROJECT.repository}`;
// Put together here: as one piece it reads as a mail address, which the content scan refuses.
const SSH = `${["git", "github.com"].join("@")}:${PROJECT.repository}.git`;
const lost = (file, target, address) => `${file}: links to ${target} of this repository: ${address}`;
const otherRef = (ref) => `"${ref}" where only ${PROJECT.tag} may be named`;

test("clean-room content: an address inside the project may name this release or no version", (t) => {
  const repo = makeRepo(t, {
    "README.md": [
      `Add this mod at tag v2.3.0: ${WEB}`,
      `Notes: ${WEB}/releases/tag/v2.3.0. Download: ${WEB}/releases/download/v2.3.0/example-mod.tgz,`,
      `the source at ${WEB}/blob/v2.3.0/README.md and ${RAW}/v2.3.0/install.sh.`,
      `Report privately at ${WEB}/security/advisories/new. Ask at ${WEB}/issues or ${WEB}/issues/new.`,
      `\`git clone --depth 1 --branch v2.3.0 ${WEB}.git\``,
      `${WEB}/archive/refs/tags/v2.3.0.tar.gz and ${SSH}`,
      "In words only: version 2.2.0 was withdrawn, and --branch v2.2.0 is no address.",
      // Another project, whose name only starts like this one's, keeps its own past.
      `${WEB}-two/commit/0123abc ${WEB}-two/pull/7 https://github.com/example-owner/other/compare/v1...v2`,
    ].join("\n"),
  });
  track(repo);

  assert.deepEqual(historyLinkViolations(repo.dir, PROJECT), []);
});

test("clean-room content: an address at a commit, a comparison, an older tag or a numbered page is found", (t) => {
  const repo = makeRepo(t, {
    "CHANGELOG.md": [
      `[2.3.0]: ${WEB}/compare/v2.2.0...v2.3.0`,
      `[2.2.0]: ${WEB}/releases/tag/v2.2.0`,
      `Fixed in ${WEB}/commit/0123abc (${WEB}/pull/7), reported in ${WEB}/issues/3.`,
    ].join("\n"),
    "docs/install.unheard-of": [
      `curl ${RAW}/main/install.sh ${RAW}/refs/tags/v2.2.0/install.sh`,
      `git clone --branch v2.2.0 ${WEB.toUpperCase()}`,
      `${WEB}/archive/refs/tags/v2.2.0.zip ${WEB}/releases/download/v2.2.0/example-mod.tgz`,
      `${WEB}/actions/runs/12345, ${WEB}/tree/main/docs, ${WEB}/commits/main and ${WEB}/discussions/9`,
    ].join("\n"),
    "shot.png": Buffer.concat([png(), Buffer.from(` ${WEB}/pull/7 `)]),
  });
  track(repo);

  const log = "CHANGELOG.md";
  const install = "docs/install.unheard-of";
  assert.deepEqual(historyLinkViolations(repo.dir, PROJECT), [
    lost(log, "a comparison of two versions", `github.com/${PROJECT.repository}/compare/v2.2.0...v2.3.0`),
    lost(log, otherRef("v2.2.0"), `github.com/${PROJECT.repository}/releases/tag/v2.2.0`),
    lost(log, "a commit", `github.com/${PROJECT.repository}/commit/0123abc`),
    lost(log, "a pull request", `github.com/${PROJECT.repository}/pull/7`),
    lost(log, "an issue", `github.com/${PROJECT.repository}/issues/3`),
    lost(install, otherRef("main"), `raw.githubusercontent.com/${PROJECT.repository}/main/install.sh`),
    lost(install, otherRef("v2.2.0"), `raw.githubusercontent.com/${PROJECT.repository}/refs/tags/v2.2.0/install.sh`),
    `${install}: clones "v2.2.0" where only v2.3.0 may be named`,
    lost(install, otherRef("v2.2.0"), `github.com/${PROJECT.repository}/archive/refs/tags/v2.2.0.zip`),
    lost(install, otherRef("v2.2.0"), `github.com/${PROJECT.repository}/releases/download/v2.2.0/example-mod.tgz`),
    lost(install, "a workflow run", `github.com/${PROJECT.repository}/actions/runs/12345`),
    lost(install, otherRef("main"), `github.com/${PROJECT.repository}/tree/main/docs`),
    lost(install, "a commit", `github.com/${PROJECT.repository}/commits/main`),
    lost(install, "a discussion", `github.com/${PROJECT.repository}/discussions/9`),
  ]);
});

// ---- Commits named by their id ----

const named = (file, id) => `${file}: names a commit by its id: ${id}`;
const SHORT_ID = "4c0ffee";
const LONGER_ID = "0a1b2c3d4e5f";
const FULL_ID = "0123456789abcdef0123456789abcdef01234567";
const ALL_DIGITS = "7654321";

test("clean-room content: a commit's id standing by itself on a page or in a comment is found", (t) => {
  const repo = makeRepo(t, {
    "docs/notes.md": [
      `Fixed in \`${SHORT_ID}\`, broken since (${LONGER_ID}).`,
      `Everything after ${ALL_DIGITS}: see ${FULL_ID}^ and ${SHORT_ID}..HEAD`,
    ].join("\n"),
    "tests/a.test.mjs": [
      `// Every test here passes on ${ALL_DIGITS}.`,
      `const seed = 1664525 * ${ALL_DIGITS}; // as it was at ${SHORT_ID}`,
      `const key = "${LONGER_ID}";`,
      `/* The table comes from ${FULL_ID},`,
      `   the rest from "${LONGER_ID}". */`,
    ].join("\n"),
    "settings.yml": `# copied at ${SHORT_ID}\nretries: 3\n`,
    ".editorconfig": `root = true ; since ${LONGER_ID}\n`,
  });
  track(repo);

  assert.deepEqual(
    commitIdViolations(repo.dir).sort(),
    [
      named(".editorconfig", LONGER_ID),
      named("docs/notes.md", SHORT_ID),
      named("docs/notes.md", LONGER_ID),
      named("docs/notes.md", ALL_DIGITS),
      named("docs/notes.md", FULL_ID),
      named("settings.yml", SHORT_ID),
      named("tests/a.test.mjs", ALL_DIGITS),
      named("tests/a.test.mjs", SHORT_ID),
      named("tests/a.test.mjs", FULL_ID),
      named("tests/a.test.mjs", LONGER_ID),
    ].sort(),
  );
});

test("clean-room content: a number in code, a pinned action, a checksum and an address are no commit named by its id", (t) => {
  const checksum = "0123456789abcdef".repeat(4);
  const repo = makeRepo(t, {
    // Numbers and made-up keys in a program and in data, where no comment holds them.
    "src/seed.mjs": `export const seed = 1664525 * ${ALL_DIGITS};\nexport const key = "${LONGER_ID}";\nconst page = "https://example.com/a";\n`,
    "data.json": JSON.stringify({ reason: `since ${SHORT_ID}`, limit: 3000000 }),
    ".github/workflows/ci.yml": `steps:\n  - uses: example-owner/example-action@${FULL_ID} # v1.2.3\n`,
    "docs/notes.md": [
      `SHA-256 ${checksum}, or labelled: sha1:${FULL_ID} and sha1=${FULL_ID}`,
      `Another project's commit: https://github.com/example-owner/other/commit/${SHORT_ID}`,
      `A session 123e4567-e89b-12d3-a456-426614174000, the colour #1f5bffcc, 5,242,880 bytes, 123456 files.`,
      `Words: defaced, effaced, acceded. An account: ${ALL_DIGITS}+someone, file ${SHORT_ID}.txt, 1234567.5 ms.`,
    ].join("\n"),
  });
  track(repo);

  assert.deepEqual(commitIdViolations(repo.dir), []);
});
