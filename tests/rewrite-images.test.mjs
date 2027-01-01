// Attached pictures that go to the rewrite (D112). The scripts run here in a real shell, in the
// rewrite's own folder under a made-up home. Claude Code, Pi and, where a test needs it, sips are
// small stand-ins that write down what they were given. No model is ever asked.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { createDialogSandbox, liveSpaces, openDialog, SANDBOX_HOME } from "./dialog-harness.mjs";
import { CONFIG_FILE, filesWith, KESTREL, learningOn, START, shellHost, storeWith } from "./fixtures/learning.mjs";
import {
  copyModBesideHost,
  importMod,
  isRewriteFolderStep,
  REWRITE_BASE_NAME,
  rememberedFiles,
  rewriteFolder,
} from "./helpers.mjs";

const HOST_KEY = "__rewriteImagesTestHost";
const { importCopy, remove } = copyModBesideHost(HOST_KEY);
const triage = await importCopy("triage.js");
const core = await importCopy("rewrite-core.js");
const pipeline = await importCopy("rewrite-pipeline.js");
const quota = await importCopy("quota.js");
const { ACCOUNT_HOME_STEP } = await importCopy("catalog.js");

const POSIX = { skip: process.platform === "win32" };
const MAC = { skip: process.platform !== "darwin" };
const LIMITS = core.REWRITE_IMAGE_LIMITS;
const SYSTEM = "the instructions with the rule about pictures";
const REWRITE = { title: "Fix the total", rewritten_prompt: "Fix the overlapping total.", workstreams: [] };
const ENVELOPE = { type: "result", subtype: "success", is_error: false, structured_output: REWRITE };
const STREAM = `{"type":"system","subtype":"init"}\n${JSON.stringify(ENVELOPE)}\n`;
const PLAIN = JSON.stringify({ structured_output: REWRITE });
const REFUSED = { type: "result", is_error: true, result: "API Error: 400 Could not process image" };
const BUDGET_MS = 60000;

const roots = [];
test.after(() => {
  remove();
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});
test.beforeEach(() => quota.resetQuotaMemory());

// ---- made-up pictures ----

const HEADS = {
  png: Buffer.from("89504e470d0a1a0a0000000d", "hex"),
  jpg: Buffer.from("ffd8ffe000104a4649460001", "hex"),
  gif: Buffer.from("474946383961010001000000", "hex"),
  webp: Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x1a, 0, 0, 0]), Buffer.from("WEBP")]),
};
/** A file that starts like a picture of that kind and is `bytes` long. */
const likeA = (kind, bytes = 64) => Buffer.concat([HEADS[kind], Buffer.alloc(Math.max(0, bytes - 12), 7)]);

/** A real PNG of one color with an alpha channel. */
function realPng(width, height) {
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const size = Buffer.alloc(13);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  size.set([8, 6, 0, 0, 0], 8);
  const pixels = Buffer.alloc((width * 4 + 1) * height);
  const packed = deflateSync(pixels);
  return Buffer.concat([
    HEADS.png.subarray(0, 8),
    chunk("IHDR", size),
    chunk("IDAT", packed),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- a computer with stand-in programs ----

// Notes each run in a folder of its own: arguments one to a file, the folder, and standard input.
const STAND_IN = `#!/bin/sh
n=1; while [ -d "$LOG/$NAME.$n" ]; do n=$((n + 1)); done
at="$LOG/$NAME.$n"; mkdir "$at"
i=0; for a do printf '%s' "$a" > "$at/arg.$i"; i=$((i + 1)); done
ls -ln > "$at/files"
mkdir "$at/copies"; for f in img-* in.jsonl; do [ -f "$f" ] && cp "$f" "$at/copies/"; done
case " $* " in *" stream-json "*) cat > "$at/stdin" ;; esac
[ -f "$LOG/$NAME.answer.$n" ] && cat "$LOG/$NAME.answer.$n"
[ -f "$LOG/$NAME.stderr.$n" ] && cat "$LOG/$NAME.stderr.$n" >&2
[ -f "$LOG/$NAME.code.$n" ] && exit "$(cat "$LOG/$NAME.code.$n")"
exit 0
`;

/**
 * @param {{ platform?: string, answers?: object, sips?: string | null, changeCalls?: Function }} how
 *   `answers` gives each program's runs in order as { out, err, code }; `sips` is the body of a stand-in
 */
function computer({ platform = "linux", answers = {}, sips = null, meddle = null } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-pictures-")));
  roots.push(root);
  const at = (...names) => path.join(root, ...names);
  for (const dir of ["home", "log", "bin", "pictures", "tmp"]) fs.mkdirSync(at(dir));
  for (const name of ["claude", "pi"]) {
    fs.writeFileSync(at("bin", name), STAND_IN.replaceAll("$NAME", name), { mode: 0o755 });
    (answers[name] ?? []).forEach(({ out = "", err = "", code = 0 }, index) => {
      fs.writeFileSync(at("log", `${name}.answer.${index + 1}`), out);
      fs.writeFileSync(at("log", `${name}.stderr.${index + 1}`), err);
      fs.writeFileSync(at("log", `${name}.code.${index + 1}`), String(code));
    });
  }
  if (sips !== null) fs.writeFileSync(at("bin", "sips"), `#!/bin/sh\n${sips}\n`, { mode: 0o755 });
  const calls = [];
  const env = { PATH: `${at("bin")}:/usr/bin:/bin`, HOME: at("home"), TMPDIR: at("tmp"), LOG: at("log") };
  globalThis[HOST_KEY] = {
    home: at("home"),
    appHome: at("home", "app"),
    platform,
    run: () => {},
    notify: () => {},
    ...rememberedFiles(),
    exec: (bin, asked = [], opts = {}) => {
      calls.push({ bin, args: asked, opts });
      // The folder step asks the system for the account's home, whatever $HOME says. Here it gets the
      // made-up one, so a test never makes a folder in the home of the person who runs it.
      const args = asked.map((arg) => String(arg).replace(ACCOUNT_HOME_STEP, 'h="$HOME"'));
      const real = () =>
        new Promise((resolve) => {
          const cwd = opts.cwd ?? at("home");
          execFile(
            bin,
            args,
            { cwd, env, maxBuffer: 1 << 26, ...(opts.timeout ? { timeout: opts.timeout, killSignal: "SIGKILL" } : {}) },
            (err, stdout, stderr) => resolve({ code: err ? (err.code ?? 1) : 0, stdout, stderr }),
          );
        });
      return meddle ? meddle({ bin, args: asked, opts }, real) : real();
    },
  };
  return {
    at,
    calls,
    /** Puts a file in the pictures folder and gives its path. */
    picture: (name, bytes) => {
      fs.writeFileSync(at("pictures", name), bytes);
      return at("pictures", name);
    },
    /** What a program was given in its nth run. */
    ran: (name, n = 1) => {
      const dir = at("log", `${name}.${n}`);
      if (!fs.existsSync(dir)) return null;
      const args = [];
      while (fs.existsSync(path.join(dir, `arg.${args.length}`))) {
        args.push(fs.readFileSync(path.join(dir, `arg.${args.length}`), "utf8"));
      }
      const stdin = path.join(dir, "stdin");
      return {
        args,
        files: fs.readFileSync(path.join(dir, "files"), "utf8"),
        copies: Object.fromEntries(
          fs
            .readdirSync(path.join(dir, "copies"))
            .filter((file) => file !== "in.jsonl")
            .map((file) => [file, fs.readFileSync(path.join(dir, "copies", file))]),
        ),
        stdin: fs.existsSync(stdin) ? fs.readFileSync(stdin, "utf8") : null,
      };
    },
    /** What is left in the private base once the rewrite is over. */
    left: () => fs.readdirSync(at("home", REWRITE_BASE_NAME)),
  };
}

const payloadOf = (text) => core.buildTranslatorUserPayload(text, { attachments: [] });
const PI_SEES = { id: "sees", supportsImages: true };

const ask = (paths, { text = "the total overlaps the coupon", id = "claude", model = null, ...more } = {}, deps = {}) =>
  triage.invokeTranslator(
    {
      systemPrompt: SYSTEM,
      userPayload: payloadOf(text),
      translatorSpec: { candidates: [id], harness: id, model, effort: "medium", ifItFails: "" },
      timeoutMs: BUDGET_MS,
      imagesForRewrite: true,
      imagePaths: paths,
      ...more,
    },
    { slots: {}, ...deps },
  );
const systemOf = (run) => run.args[run.args.indexOf("--system-prompt") + 1];
const textAlone = (run) => {
  assert.equal(run.stdin, null, "nothing on standard input");
  assert.deepEqual(run.copies, {}, "no picture in the folder");
  assert.equal(systemOf(run), core.TRANSLATOR_SYSTEM_PROMPT, "without the rule about pictures");
  assert.ok(!run.args.includes("stream-json"));
};

// ---- what Claude Code and Pi are given ----

test("Claude Code gets the text and each picture as one line, and nothing is left behind", POSIX, async () => {
  const pc = computer({ answers: { claude: [{ out: STREAM }] } });
  const [png, jpg, gif, webp] = ["png", "jpg", "gif", "webp"].map((kind) => likeA(kind, 200));
  const paths = [
    pc.picture("a.png", png),
    pc.picture("b.jpeg", jpg),
    pc.picture("c.gif", gif),
    pc.picture("d.webp", webp),
  ];
  const text = `quotes " and \\ and 'these', $(touch no) \u{1F600}\nsecond line`;
  const res = await ask(paths, { text });
  assert.deepEqual([res.ok, res.usedImages, res.structured.rewritten_prompt], [true, true, REWRITE.rewritten_prompt]);

  const run = pc.ran("claude");
  assert.ok(run.stdin.endsWith("\n") && run.stdin.trim().split("\n").length === 1, "one line");
  const { type, message } = JSON.parse(run.stdin);
  assert.deepEqual([type, message.role], ["user", "user"]);
  const sent = message.content.filter((part) => part.type === "image").map((part) => part.source);
  assert.deepEqual(
    sent.map((source) => source.media_type),
    ["image/png", "image/jpeg", "image/gif", "image/webp"],
  );
  assert.deepEqual(
    sent.map((source) => Buffer.from(source.data, "base64")),
    [png, jpg, gif, webp],
  );
  assert.equal(message.content.at(-1).text, payloadOf(text));
  assert.equal(systemOf(run), SYSTEM);
  for (const flag of ["--safe-mode", "--no-session-persistence", "--verbose"]) assert.ok(run.args.includes(flag), flag);
  assert.ok(!run.args.some((arg) => arg.includes(pc.at("pictures")) || arg.length > 20000), "no path and no base64");
  for (const line of run.files.split("\n").filter((one) => /img-|in\.jsonl/.test(one))) {
    assert.match(line, /^-rw-------/, "only the person can read the copies");
  }
  assert.deepEqual(pc.left(), []);
});

test("a long message arrives whole", POSIX, async () => {
  const pc = computer({ answers: { claude: [{ out: STREAM }] } });
  const text = `${'line with \u{1F600} and "quotes"\n'.repeat(6000)}end`;
  const res = await ask([pc.picture("a.png", likeA("png"))], { text });
  assert.equal(res.usedImages, true);
  assert.equal(JSON.parse(pc.ran("claude").stdin).message.content.at(-1).text, payloadOf(text));
});

test("Pi gets the copies by name, and none when its model cannot see", POSIX, async () => {
  const pc = computer({ answers: { pi: [{ out: PLAIN }] } });
  const shot = pc.picture("a.png", likeA("png"));
  const res = await ask([shot], { id: "pi", model: PI_SEES });
  assert.deepEqual([res.ok, res.usedImages], [true, true]);
  const run = pc.ran("pi");
  assert.deepEqual(run.args.slice(run.args.indexOf("-p"), -1), ["-p", "@img-0.png", "--"]);
  assert.deepEqual(run.copies["img-0.png"], likeA("png"));
  assert.ok(!run.args.some((arg) => arg.includes(shot)));
  assert.deepEqual(pc.left(), []);

  for (const model of [null, { id: "unknown" }, { id: "blind", supportsImages: false }]) {
    const blind = computer({ answers: { pi: [{ out: PLAIN }] } });
    const plain = await ask([blind.picture("a.png", likeA("png"))], { id: "pi", model });
    assert.deepEqual([plain.ok, plain.usedImages], [true, false]);
    const { args, copies } = blind.ran("pi");
    assert.ok(!args.some((arg) => arg.startsWith("@")) && args.at(-1).startsWith(core.TRANSLATOR_SYSTEM_PROMPT));
    assert.deepEqual(copies, {});
  }
});

// ---- what is left out ----

test("links, folders, pipes, missing files and files that are no picture are left out", POSIX, async () => {
  const pc = computer({ answers: { claude: [{ out: STREAM }] } });
  const good = pc.picture("good.png", likeA("png"));
  fs.symlinkSync(good, pc.at("pictures", "link.png"));
  fs.mkdirSync(pc.at("pictures", "folder.png"));
  execFileSync("mkfifo", [pc.at("pictures", "pipe.png")]);
  const bad = [
    pc.at("pictures", "link.png"),
    pc.at("pictures", "folder.png"),
    pc.at("pictures", "pipe.png"),
    pc.at("pictures", "gone.png"),
  ];
  // Four at a time: no more are looked at in one rewrite.
  const res = await ask([...bad.slice(0, 3), good]);
  assert.equal(res.usedImages, true);
  assert.deepEqual(Object.keys(pc.ran("claude").copies), ["img-0.png"]);

  for (const [name, bytes] of [
    ["text.png", Buffer.from("SECRET=not a picture at all")],
    ["empty.png", Buffer.alloc(0)],
    ["riff.webp", Buffer.concat([Buffer.from("RIFF0000WAVE"), Buffer.alloc(20)])],
    ["page.svg", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")],
  ]) {
    const other = computer({ answers: { claude: [{ out: PLAIN }] } });
    const plain = await ask([other.picture(name, bytes), other.at("pictures", "gone.png")]);
    assert.deepEqual([plain.ok, plain.usedImages], [true, false], name);
    textAlone(other.ran("claude"));
    assert.deepEqual(other.left(), []);
  }
});

test("a path that is not absolute or holds a line break or a NUL never reaches a shell", POSIX, async () => {
  const pc = computer({ answers: { claude: [{ out: PLAIN }] } });
  const res = await ask(["a.png", "-rf", "/x\n/y.png", "/x\r.png", "/x\0.png", null, 7]);
  assert.deepEqual([res.ok, res.usedImages], [true, false]);
  assert.deepEqual(
    pc.calls.map((call) => call.bin),
    ["sh", "claude", "sh"],
    "the folder, the rewrite, and the folder's removal",
  );
  textAlone(pc.ran("claude"));
});

test("a name that reads like a command is only a name", POSIX, async () => {
  const pc = computer({ answers: { claude: [{ out: STREAM }] } });
  const names = ["$(touch owned).png", "`touch owned`; rm -rf x.png", 'it\'s "two"  words *.png', "-Z 5.png"];
  const res = await ask(names.map((name) => pc.picture(name, likeA("png"))));
  assert.equal(res.usedImages, true);
  assert.equal(Object.keys(pc.ran("claude").copies).length, 4);
  assert.ok(!pc.ran("claude").files.includes("owned"));
});

test("a picture over the limit is left out, one at the limit goes", POSIX, async () => {
  const pc = computer({ answers: { claude: [{ out: STREAM }] } });
  const res = await ask([
    pc.picture("over.png", likeA("png", LIMITS.maxBytesPerImage + 1)),
    pc.picture("at.jpg", likeA("jpg", LIMITS.maxBytesPerImage)),
  ]);
  assert.equal(res.usedImages, true);
  const { copies } = pc.ran("claude");
  assert.deepEqual(Object.keys(copies), ["img-0.jpg"]);
  assert.equal(copies["img-0.jpg"].length, LIMITS.maxBytesPerImage);
});

test("at most four pictures go, and no more than the total", POSIX, async () => {
  const pc = computer({ answers: { claude: [{ out: STREAM }] } });
  await ask([1, 2, 3, 4, 5, 6].map((n) => pc.picture(`${n}.png`, likeA("png", 64 + n))));
  assert.deepEqual(
    Object.values(pc.ran("claude").copies).map((copy) => copy.length),
    [65, 66, 67, 68],
  );

  const big = computer({ answers: { claude: [{ out: STREAM }] } });
  const bytes = LIMITS.maxBytesPerImage;
  const paths = [1, 2, 3].map((n) => big.picture(`${n}.png`, likeA("png", bytes)));
  await ask([...paths, big.picture("small.gif", likeA("gif", 100))]);
  const { copies } = big.ran("claude");
  assert.deepEqual(
    Object.keys(copies),
    ["img-0.png", "img-1.png", "img-2.gif"],
    "the third is over, the small one fits",
  );
  const total = Object.values(copies).reduce((sum, copy) => sum + copy.length, 0);
  assert.ok(total <= LIMITS.maxTotalBytes);
});

test("the copy is what is checked and sent: a file swapped afterwards changes nothing", POSIX, async () => {
  let steps = 0;
  const original = likeA("png", 300);
  const pc = computer({
    answers: { claude: [{ out: STREAM }] },
    meddle: async (call, real) => {
      const done = await real();
      // The first step with the person's path in it has just copied the file.
      if (call.args.some((arg) => String(arg).endsWith("shot.png"))) {
        steps += 1;
        fs.rmSync(pc.at("pictures", "shot.png"));
        fs.symlinkSync("/etc/passwd", pc.at("pictures", "shot.png"));
      }
      return done;
    },
  });
  const res = await ask([pc.picture("shot.png", original)]);
  assert.equal(res.usedImages, true);
  assert.equal(steps, 1, "the person's path is used once");
  const { content } = JSON.parse(pc.ran("claude").stdin).message;
  assert.deepEqual(Buffer.from(content[0].source.data, "base64"), original);
});

// ---- making a picture smaller, on a Mac ----

// A stand-in sips: says the size in $LOG/size, and "shrinks" into a small JPEG.
const SIPS = `printf '%s\\n' "$*" >> "$LOG/sips"
case "$*" in
  *-g*) printf '/x/img:\\n  pixelWidth: %s\\n  pixelHeight: %s\\n' $(cat "$LOG/size") ;;
  *--out*) for a do out=$a; done; cat "$LOG/small" > "$out" ;;
esac`;
function mac(size, { small = likeA("jpg", 500), ...more } = {}) {
  const pc = computer({ platform: "macos", sips: SIPS, answers: { claude: [{ out: STREAM }] }, ...more });
  fs.writeFileSync(pc.at("log", "size"), size);
  fs.writeFileSync(pc.at("log", "small"), small);
  const asked = () =>
    fs.existsSync(pc.at("log", "sips")) ? fs.readFileSync(pc.at("log", "sips"), "utf8").trim().split("\n") : [];
  return { ...pc, asked };
}

test("a small picture stays as it is: no new size, no new kind", POSIX, async () => {
  const pc = mac("1568 900");
  await ask([pc.picture("a.png", likeA("png", 400))]);
  assert.deepEqual(pc.ran("claude").copies, { "img-0.png": likeA("png", 400) });
  assert.deepEqual(pc.asked(), ["-g pixelWidth -g pixelHeight img-0.raw"], "sips sees our own name only");
});

test("an edge that is too long, or too many bytes, is made smaller, and never larger", POSIX, async () => {
  for (const [size, bytes, call] of [
    ["1569 10", 400, "-Z 1568 -s format jpeg img-0.raw --out img-0.jpg"],
    ["10 4000", 400, "-Z 1568 -s format jpeg img-0.raw --out img-0.jpg"],
    ["900 900", LIMITS.maxBytesPerImage + 1, "-s format jpeg img-0.raw --out img-0.jpg"],
  ]) {
    const pc = mac(size);
    const res = await ask([pc.picture("a.png", likeA("png", bytes))]);
    assert.equal(res.usedImages, true);
    assert.equal(pc.asked().at(-1), call);
    assert.deepEqual(pc.ran("claude").copies, { "img-0.jpg": likeA("jpg", 500) });
    assert.equal(JSON.parse(pc.ran("claude").stdin).message.content[0].source.media_type, "image/jpeg");
  }
});

test("a picture still too large afterwards, or past the copy limit, is left out", POSIX, async () => {
  const still = mac("9000 9000", {
    small: likeA("jpg", LIMITS.maxBytesPerImage + 1),
    answers: { claude: [{ out: PLAIN }] },
  });
  const one = await ask([still.picture("a.png", likeA("png", 400))]);
  assert.equal(one.usedImages, false);
  textAlone(still.ran("claude"));

  const huge = mac("900 900", { answers: { claude: [{ out: PLAIN }] } });
  const two = await ask([huge.picture("a.png", likeA("png", 25 * 1024 * 1024 + 1))]);
  assert.equal(two.usedImages, false);
  assert.deepEqual(huge.asked(), [], "never shown to sips");
  assert.deepEqual(huge.left(), []);
});

test("sips never sees a file that is no picture, and is not used off a Mac", POSIX, async () => {
  const pc = mac("9000 9000", { answers: { claude: [{ out: PLAIN }] } });
  await ask([pc.picture("a.png", Buffer.from("plain text, whatever its name says"))]);
  assert.deepEqual(pc.asked(), []);

  const linux = mac("9000 9000", { platform: "linux" });
  await ask([linux.picture("a.png", likeA("png"))]);
  assert.deepEqual(linux.asked(), []);
});

test("the real sips makes a wide screenshot fit and leaves a small one alone", MAC, async () => {
  const pc = computer({ platform: "macos", answers: { claude: [{ out: STREAM }] } });
  const small = realPng(40, 30);
  const res = await ask([pc.picture("-wide shot.png", realPng(2400, 1500)), pc.picture("small.png", small)]);
  assert.equal(res.usedImages, true);
  const { copies } = pc.ran("claude");
  assert.deepEqual(Object.keys(copies), ["img-0.jpg", "img-1.png"]);
  assert.deepEqual(copies["img-1.png"], small);
  fs.writeFileSync(pc.at("tmp", "out.jpg"), copies["img-0.jpg"]);
  const said = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", pc.at("tmp", "out.jpg")], {
    encoding: "utf8",
  });
  assert.match(said, /pixelWidth: 1568\n\s+pixelHeight: 980/);
});

// ---- no picture, no text, no time ----

test("a draft of pictures alone with none that can be read is not rewritten", POSIX, async () => {
  for (const text of ["", "  \n", "?"]) {
    const pc = computer();
    const res = await ask([pc.at("pictures", "gone.png")], { text });
    assert.deepEqual([res.ok, res.usedImages], [false, false]);
    assert.match(res.error, /no attached picture could be read/);
    assert.equal(pc.ran("claude"), null, "nothing was asked");
    assert.deepEqual(pc.left(), []);
  }
});

test("pictures never go on Windows or on another machine", POSIX, async () => {
  for (const [platform, machine] of [
    ["windows", null],
    ["macos", "studio"],
  ]) {
    const seen = [];
    const pc = computer({
      platform,
      meddle: async ({ bin, args }) => {
        seen.push([bin, ...args].join(" "));
        const made = platform === "windows" ? "C:\\Users\\p\\AppData\\Local\\" : "/srv/person/";
        const folder = `${made}${REWRITE_BASE_NAME}${platform === "windows" ? "\\" : "/"}rewrite.000000000001`;
        return { code: 0, stdout: bin === "claude" ? PLAIN : `${folder}\n`, stderr: "" };
      },
    });
    const res = await ask([pc.picture("a.png", likeA("png"))], {}, { machine });
    assert.deepEqual([res.ok, res.usedImages], [true, false], platform);
    assert.ok(!seen.some((call) => call.includes("a.png") || call.includes("stream-json")));
  }
});

test("a rewrite without pictures makes the same calls as before", POSIX, async () => {
  const shapes = [];
  for (const more of [
    { imagesForRewrite: undefined, imagePaths: undefined },
    { imagesForRewrite: false },
    { imagesForRewrite: true, imagePaths: [] },
  ]) {
    const pc = computer({ answers: { claude: [{ out: PLAIN }] } });
    const res = await ask([pc.picture("a.png", likeA("png"))], more);
    assert.deepEqual([res.ok, res.usedImages], [true, false]);
    const run = pc.ran("claude");
    assert.equal(systemOf(run), SYSTEM, "the instructions as they were handed over");
    assert.deepEqual(
      pc.calls.map((call) => call.bin),
      ["sh", "claude", "rmdir"],
    );
    shapes.push(run.args);
    assert.deepEqual(pc.left(), []);
  }
  assert.deepEqual(shapes[1], shapes[0]);
  assert.deepEqual(shapes[2], shapes[0]);
  assert.deepEqual(shapes[0].slice(-4, -2), ["--json-schema", core.REWRITE_SCHEMA]);
});

// ---- a service that says no ----

test("a picture the service turns down is dropped once, and the same agent gets the text", POSIX, async () => {
  const stream = `${JSON.stringify(REFUSED)}\n`;
  for (const first of [
    { out: stream, code: 1 },
    { out: stream, code: 0 },
  ]) {
    const pc = computer({ answers: { claude: [first, { out: PLAIN }] } });
    const res = await ask([pc.picture("a.png", likeA("png"))]);
    assert.deepEqual([res.ok, res.usedImages, res.provider], [true, false, "claude"]);
    textAlone(pc.ran("claude", 2));
    assert.equal(pc.ran("claude", 3), null);
    assert.equal(pc.ran("pi"), null, "never another company");
    assert.deepEqual(pc.left(), []);
  }

  const twice = computer({
    answers: {
      claude: [
        { out: stream, code: 1 },
        { err: "image again", code: 1 },
      ],
    },
  });
  const failed = await ask([twice.picture("a.png", likeA("png"))]);
  assert.deepEqual([failed.ok, failed.usedImages], [false, false]);
  assert.equal(twice.ran("claude", 3), null, "once, not in a circle");
});

test("Pi that turns a picture down is asked again with the text alone", POSIX, async () => {
  const pc = computer({
    answers: { pi: [{ err: "400 this model does not support image input", code: 1 }, { out: PLAIN }] },
  });
  const res = await ask([pc.picture("a.png", likeA("png"))], { id: "pi", model: PI_SEES });
  assert.deepEqual([res.ok, res.usedImages], [true, false]);
  assert.ok(!pc.ran("pi", 2).args.some((arg) => arg.startsWith("@")));
});

test("no second try without text, without time, after a cancel, or for another kind of failure", POSIX, async () => {
  const refusal = { out: `${JSON.stringify(REFUSED)}\n`, code: 1 };
  const other = { out: `${JSON.stringify({ ...REFUSED, result: "Not logged in" })}\n`, code: 1 };
  let cancelled = false;
  for (const [why, answer, more, deps] of [
    ["no text", refusal, { text: "" }, {}],
    ["no time", refusal, { timeoutMs: pipelineMinimum() + 400 }, {}],
    ["another failure", other, {}, {}],
    ["cancelled", refusal, {}, { isCancelled: () => cancelled }],
  ]) {
    cancelled = false;
    const pc = computer({
      answers: { claude: [answer, { out: PLAIN }] },
      meddle: async (call, real) => {
        const done = await real();
        if (call.args.includes("claude")) {
          cancelled = true;
          if (why === "no time") await new Promise((resolve) => setTimeout(resolve, 450));
        }
        return done;
      },
    });
    const res = await ask([pc.picture("a.png", likeA("png"))], more, deps);
    assert.equal(res.ok, false, why);
    assert.equal(res.usedImages, true, `${why}: the run that failed had a picture`);
    assert.equal(pc.ran("claude", 2), null, why);
    assert.deepEqual(pc.left(), [], why);
  }
});
function pipelineMinimum() {
  return pipeline.REWRITE_MIN_STEP_MS;
}

test("a rate limit in the stream is read as one, and the text is not tried either", POSIX, async () => {
  const limited = {
    type: "result",
    is_error: true,
    api_error_status: 429,
    result: "You've hit your limit for image requests",
  };
  const pc = computer({ answers: { claude: [{ out: `${JSON.stringify(limited)}\n`, code: 1 }, { out: PLAIN }] } });
  const res = await ask([pc.picture("a.png", likeA("png"))]);
  assert.equal(res.ok, false);
  assert.match(res.error, /hit a rate limit/);
  assert.equal(pc.ran("claude", 2), null);
  const next = await ask([pc.picture("a.png", likeA("png"))]);
  assert.match(next.error, /cooling down/);
});

test("an error quotes the service's words and never the rest of the stream", POSIX, async () => {
  const noise = `{"type":"user","message":"the whole private draft"}\n`;
  const pc = computer({ answers: { claude: [{ out: noise, err: "it broke", code: 3 }] } });
  const res = await ask([pc.picture("a.png", likeA("png"))]);
  assert.equal(res.ok, false);
  assert.match(res.error, /it broke/);
  assert.ok(!res.error.includes("private draft"));
});

// ---- being stopped ----

test("stopped halfway, the shell stops the program and takes the copies with it", POSIX, async () => {
  let script = null;
  const pc = computer({
    answers: { claude: [{ out: STREAM }] },
    meddle: (call, real) => {
      if (call.args.includes("claude")) script = call;
      return real();
    },
  });
  await ask([pc.picture("a.png", likeA("png"))]);

  const folder = pc.at("tmp", "run");
  fs.mkdirSync(folder);
  for (const name of ["img-0.png", "in.jsonl", "the person's own.txt"]) fs.writeFileSync(path.join(folder, name), "x");
  // Its end is the shell's own: a program left running would keep the output open for longer.
  const pidFile = pc.at("tmp", "pid");
  const scriptFile = pc.at("tmp", "run.sh");
  fs.writeFileSync(scriptFile, script.args[1]);
  const child = spawn(
    "sh",
    [
      scriptFile,
      process.execPath,
      "-e",
      'require("node:fs").writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 30000);',
      pidFile,
    ],
    {
      cwd: folder,
      stdio: "ignore",
    },
  );
  const ended = new Promise((resolve) => child.once("exit", resolve));
  while (!fs.existsSync(pidFile) || fs.readFileSync(pidFile, "utf8") === "") {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  child.kill("SIGTERM");
  assert.equal(await ended, 143);
  assert.deepEqual(fs.readdirSync(folder), ["the person's own.txt"], "only the mod's own names are removed");
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.throws(() => process.kill(pid, 0), /ESRCH/, "the program itself was stopped");
});

// ---- the dialog ----

const { sharedKey } = await importMod("brand.js");
const { JEV_QUESTIONS } = await importMod("jev-core.js");
const channel = await importMod("channel.js");
const sandbox = createDialogSandbox("rewrite-images-dialog");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");
const jev = await sandbox.importCopy("jev.js");

const SHOT = "/srv/sandbox/shot.png";
const LONG = "the coupon box overlaps the total on small phones, fix the layout and add a test for it please";
const DRAFT_KEY = sharedKey("draft.v1");
const SEEN = { rewriteImagesNoticeShown: true };

const windows = [];
test.afterEach(async () => {
  for (const dialog of windows.splice(0)) await dialog.close();
  for (let k = 0; k < 6; k++) await (await openDialog(sandbox, Dialog, {})).close();
});

/** Opens the dialog on a stand-in Mac whose rewrite answers at once. */
async function open({
  settings = {},
  store = null,
  agents = ["claude"],
  platform = "macos",
  files = {},
  shared = {},
  props = {},
  host = {},
} = {}) {
  const shell = shellHost();
  const spaces = liveSpaces(
    [
      {
        id: "space-1",
        name: "sandbox",
        active: true,
        machine: null,
        folder: START,
        tabs: [{ id: "tab-1", name: "zsh" }],
      },
    ],
    { space: "space-1", tab: "tab-1" },
  );
  const rewrites = [];
  async function exec(bin, args = [], opts = {}) {
    if (isRewriteFolderStep(bin, args)) return { code: 0, stdout: `${rewriteFolder(SANDBOX_HOME)}\n`, stderr: "" };
    if (args.includes("--json-schema")) {
      const pictures = bin === "sh";
      rewrites.push({ bin, args, pictures });
      return { code: 0, stdout: pictures ? STREAM : PLAIN, stderr: "" };
    }
    if (bin === "sh" && opts.cwd) {
      const copied = args[1].includes("sips");
      return { code: 0, stdout: copied ? "img-0.png\n" : "", stderr: "" };
    }
    return shell.exec.call(this, bin, args, opts);
  }
  const dialog = await openDialog(sandbox, Dialog, {
    files: {
      ...filesWith({
        settings: { defaultLaunchMode: "translate", learnNoticeShown: true, ...settings },
        store,
      }),
      ...files,
    },
    agents,
    shared,
    props,
    host: { exec, window: () => ({ platform }), ...spaces.host, ...host },
  });
  windows.push(dialog);
  return {
    ...dialog,
    spaces,
    rewrites,
    saved: () => JSON.parse(dialog.host.files.get(CONFIG_FILE)),
    attach: (...paths) => dialog.view.addAttachments(paths, dialog.cx),
    jobs: () => dialog.host.overlays.filter((one) => one.props.role === "runner").map((one) => one.props.job),
  };
}
/** Presses Enter on what is on screen and lets the corner window do the launch. */
async function launchInCorner(dialog, change = () => {}) {
  dialog.screenText();
  await dialog.pressEnter();
  const spec = dialog.host.overlays.findLast((one) => one.props.role === "runner");
  assert.ok(spec, "the rewrite runs in the corner");
  await dialog.close();
  change(spec);
  const runner = await dialog.openBeside({ ...spec, props: JSON.parse(JSON.stringify(spec.props)) });
  windows.push(runner);
  await dialog.advance(100);
  return spec.props.job;
}

test("the first picture is announced and stays here; the launch after that sends it", async () => {
  const first = await open();
  await first.type(LONG);
  assert.equal(first.find("zs-images-notice"), null, "no picture, nothing to say");
  first.attach(SHOT);
  assert.match(
    first.textIn("zs-images-notice"),
    /sends attached picture files \(including location details\) to your rewrite when it uses the same service as the launch\./,
  );
  await first.type(`${LONG} today`);
  await first.advance(500);
  assert.ok(first.find("zs-images-notice"), "typing does not take it away");
  assert.equal(first.view.config.rewriteImagesNoticeShown, false);
  const job = await launchInCorner(first);
  assert.equal(job.imagesForRewrite, undefined);
  assert.deepEqual(
    first.rewrites.map((one) => one.pictures),
    [false],
  );
  assert.equal(first.saved().rewriteImagesNoticeShown, true);

  const second = await open({ files: { [CONFIG_FILE]: first.host.files.get(CONFIG_FILE) } });
  await second.type(LONG);
  second.attach(SHOT, "/srv/sandbox/plan.pdf");
  assert.equal(second.find("zs-images-notice"), null, "said once");
  const next = await launchInCorner(second);
  assert.deepEqual([next.imagesForRewrite, next.imagePaths], [true, [SHOT]], "the PDF is no picture");
  assert.deepEqual(
    second.rewrites.map((one) => one.pictures),
    [true],
  );
  assert.equal(second.spaces.launches().length, 1);
});

test("closing the window counts the line as read, and a window that never drew it does not", async () => {
  for (const [drawn, shown] of [
    [true, true],
    [false, undefined],
  ]) {
    const dialog = await open();
    await dialog.type(LONG);
    dialog.attach(SHOT);
    if (drawn) assert.ok(dialog.find("zs-images-notice"));
    await dialog.close();
    assert.equal(dialog.saved().rewriteImagesNoticeShown || undefined, shown);
  }
});

test("Turn off beside the line means never, at once and in the file", async () => {
  const dialog = await open();
  await dialog.type(LONG);
  dialog.attach(SHOT);
  await dialog.click("zs-images-notice-off");
  assert.equal(dialog.find("zs-images-notice"), null);
  assert.deepEqual([dialog.saved().rewriteImages, dialog.saved().rewriteImagesNoticeShown], ["never", true]);
  await launchInCorner(dialog);
  assert.deepEqual(
    dialog.rewrites.map((one) => one.pictures),
    [false],
  );
});

test("Settings has the three choices, says what goes, and a choice counts at once", async () => {
  const dialog = await open();
  await dialog.type(LONG);
  dialog.attach(SHOT);
  dialog.view.openDrawer("settings", dialog.cx);
  const row = dialog.textIn("zs-rewrite-images-mode");
  for (const said of [
    "Same service only",
    "Also another company",
    "Never",
    "Picture files go as-is, including hidden details such as a photo's location. They are not blanked like text and are never sent to Jev or Clef.",
  ]) {
    assert.ok(row.includes(said), said);
  }
  for (const mode of ["any", "never", "same"]) {
    await dialog.click(`zs-rewrite-images-${mode}`);
    assert.deepEqual([dialog.saved().rewriteImages, dialog.saved().rewriteImagesNoticeShown], [mode, true]);
  }
  dialog.view.closeDrawer(dialog.cx);
  assert.equal(dialog.find("zs-images-notice"), null, "the choice was the answer");
  await launchInCorner(dialog);
  assert.deepEqual(
    dialog.rewrites.map((one) => one.pictures),
    [true],
  );
});

test("under Same, pictures stay here when the launch goes to another company", async () => {
  const slots = { translator: "claude:claude-sonnet-5-6" };
  for (const [rewriteImages, sent] of [
    ["same", false],
    ["any", true],
  ]) {
    const dialog = await open({ agents: ["claude", "codex"], settings: { ...SEEN, rewriteImages, slots } });
    await dialog.type(LONG);
    dialog.attach(SHOT);
    dialog.view.selectHarness("codex", dialog.cx);
    const job = await launchInCorner(dialog);
    assert.equal(job.imagesForRewrite === true, sent, rewriteImages);
    assert.deepEqual(
      dialog.rewrites.map((one) => one.pictures),
      [sent],
    );
  }
});

test("Raw sends no picture anywhere, and neither does Windows or another machine", async () => {
  const raw = await open({ settings: { ...SEEN, defaultLaunchMode: "raw" } });
  await raw.type(LONG);
  raw.attach(SHOT);
  raw.screenText();
  await raw.pressEnter();
  assert.deepEqual([raw.rewrites, raw.spaces.launches().length], [[], 1]);

  // Nothing would go, so nothing is announced, and the line is still to come for a launch that sends.
  const unseen = await open({ settings: { defaultLaunchMode: "raw" } });
  await unseen.type(LONG);
  unseen.attach(SHOT);
  assert.equal(unseen.find("zs-images-notice"), null);
  await unseen.close();
  assert.notEqual(unseen.saved().rewriteImagesNoticeShown, true);

  const windowsPc = await open({ settings: SEEN, platform: "windows" });
  await windowsPc.type(LONG);
  windowsPc.attach("C:\\shots\\a.png");
  assert.deepEqual(windowsPc.view.picturesNow(), []);

  const remote = await open({ settings: SEEN });
  await remote.type(LONG);
  remote.attach(SHOT);
  remote.view.target = { ...remote.view.target, machine: "studio" };
  assert.deepEqual(remote.view.picturesNow(), []);
});

test("a no in another window after Enter holds: the corner reads the settings file again", async () => {
  const dialog = await open({ settings: SEEN });
  await dialog.type(LONG);
  dialog.attach(SHOT);
  const job = await launchInCorner(dialog, () => {
    const now = { ...dialog.saved(), rewriteImages: "never" };
    dialog.host.files.set(CONFIG_FILE, JSON.stringify(now));
  });
  assert.equal(job.imagesForRewrite, true, "the setup: it was yes at Enter");
  assert.deepEqual(
    dialog.rewrites.map((one) => one.pictures),
    [false],
  );
  assert.equal(dialog.spaces.launches().length, 1);
});

test("the sidebar worker goes by the settings file and the files, never by what the queue says", async () => {
  const queued = (more) => ({
    rawPrompt: LONG,
    launchMode: "translate",
    spaceId: "space-1",
    spaceName: "sandbox",
    folder: START,
    attachments: [SHOT],
    hasImages: true,
    overrideHarness: "claude",
    imagesForRewrite: true,
    imagePaths: ["/srv/sandbox/other.png"],
    shownAgent: { harness: "claude" },
    ...more,
  });
  for (const [settings, more, sent] of [
    [SEEN, {}, true],
    [{}, {}, false],
    [{ ...SEEN, rewriteImages: "never" }, {}, false],
    [SEEN, { attachments: [] }, false],
    [SEEN, { overrideHarness: "auto" }, false],
  ]) {
    const worker = await open({ settings, props: { role: "trigger" } });
    channel.enqueueRequest(worker.host.setShared, queued(more));
    const inFile = JSON.stringify([...worker.host.sharedState]);
    for (const word of ["imagesForRewrite", "imagePaths", "shownAgent", "other.png"]) {
      assert.ok(!inFile.includes(word), `${word} is not in Herdr's state file`);
    }
    worker.view.runWorkerJob({ ...queued(more), ...channel.readRequest(worker.host.shared) }, worker.cx);
    await worker.advance(100);
    assert.deepEqual(
      worker.rewrites.map((one) => one.pictures),
      [sent],
      JSON.stringify([settings, more]),
    );
    assert.ok(!JSON.stringify(worker.rewrites).includes("other.png"));
  }
});

test("a rewrite that sees pictures is not asked which folder is meant", async () => {
  const names = "the importer in kestrel is a mess and has no tests, can you sort it out";
  const settings = learningOn({ ...SEEN, defaultLaunchMode: "translate", learnNoticeShown: true });
  for (const attached of [false, true]) {
    const dialog = await open({ settings, store: storeWith([KESTREL]) });
    await dialog.type(names);
    if (attached) dialog.attach(SHOT);
    assert.equal(dialog.find("zs-place-rewrite-hint") === null, attached);
    const job = await launchInCorner(dialog);
    assert.equal(job.imagesForRewrite === true, attached);
    assert.equal(Boolean(job.placeCandidates), !attached);
    assert.equal(JSON.stringify(dialog.rewrites).includes("destination_place"), !attached);
  }
});

// ---- drafts of pictures alone (D113) ----

const routingAnswers = () =>
  Object.fromEntries(
    Object.entries(JEV_QUESTIONS).map(([key, q]) => {
      const first = q.type === "choice" ? Object.keys(q.criteria)[0] : null;
      if (q.type === "noul") return [key, { noul: 0.1 }];
      if (q.type === "choice") return [key, { choice: first, confidence: 0.9, probabilities: { [first]: 0.9 } }];
      return [key, { score: 0.2, confidence: 0.9, probabilities: {} }];
    }),
  );
/** Counts what Jev is asked while `body` runs. */
async function withJev(body) {
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (_url, init) => {
    asked.push(String(init?.body ?? ""));
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ model: "jev", answers: routingAnswers() }),
    };
  };
  jev.clearJevKeyCache();
  try {
    await body(asked);
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
}
const JEV_ON = {
  settings: { ...SEEN, jevEnabled: true, jevConsent: true },
  files: { [`${SANDBOX_HOME}/.env`]: "TYPESAFE_API_KEY=ts_abc123456\n" },
};

test("a picture alone can be launched, with its rewrite, and Jev is never asked about it", async () => {
  await withJev(async (asked) => {
    const dialog = await open({ ...JEV_ON, settings: learningOn(JEV_ON.settings), store: storeWith([KESTREL]) });
    assert.equal(dialog.find("zs-launch").handlers.click, undefined, "nothing to launch yet");
    dialog.attach("/srv/sandbox/plan.pdf");
    assert.equal(dialog.find("zs-launch").handlers.click, undefined, "a PDF alone says nothing");
    dialog.attach("/srv/kestrel/shot.png");
    assert.ok(dialog.find("zs-launch").handlers.click);
    assert.ok(dialog.view.routePlan, "the agent is on screen");
    await dialog.advance(2000);
    await dialog.type("?!");
    await dialog.advance(2000);
    assert.deepEqual(asked, [], "marks alone say nothing either");
    await dialog.type("");
    const job = await launchInCorner(dialog);
    assert.deepEqual([job.rawPrompt.trim(), job.imagesForRewrite, job.folder], ["", true, START]);
    await dialog.advance(3000);
    assert.deepEqual(asked, []);
    assert.deepEqual(
      dialog.rewrites.map((one) => one.pictures),
      [true],
    );
    const launched = dialog.spaces.launches();
    assert.deepEqual(
      launched.map(({ args }) => args.folder),
      [START],
    );
    assert.ok(JSON.stringify(launched).includes(REWRITE.title), "the tab has the rewrite's title");
  });
});

test("a picture alone that may not be sent launches with the safe request and its name", async () => {
  const dialog = await open({ settings: { ...SEEN, rewriteImages: "never" } });
  dialog.attach("/srv/sandbox/error.png");
  dialog.screenText();
  await dialog.pressEnter();
  await dialog.advance(100);
  for (const spec of dialog.host.overlays.filter((one) => one.props.role === "runner")) await dialog.openBeside(spec);
  await dialog.advance(100);
  assert.deepEqual(dialog.rewrites, [], "there is nothing a rewrite could go by");
  const [launched] = dialog.spaces.launches();
  const said = JSON.stringify(launched);
  assert.ok(said.includes("Inspect the attached picture(s)"), said);
  assert.ok(said.includes("error.png"));
});

test("two words beside a picture are asked about, and the pictures wait for that answer", async () => {
  await withJev(async (asked) => {
    const dialog = await open(JEV_ON);
    await dialog.type("fix this");
    await dialog.advance(2000);
    assert.equal(asked.length, 0, "too short by itself, as before");
    dialog.attach(SHOT);
    assert.deepEqual(dialog.view.picturesNow(), [], "nobody knows yet which agent it will be");
    await dialog.advance(2000);
    assert.ok(asked.length > 0);
    assert.ok(!asked.join().includes("sandbox/shot"), "no path");
    assert.deepEqual(dialog.view.picturesNow(), [SHOT]);
  });
});

test("the same words with other files are another draft after a launch", async () => {
  const dialog = await open({ settings: { ...SEEN, rewriteImages: "never" } });
  await dialog.type(LONG);
  dialog.attach(SHOT);
  const other = {
    text: LONG,
    attachments: [{ path: "/srv/sandbox/new.png", name: "new.png", isImage: true }],
    at: Date.now(),
  };
  await launchInCorner(dialog, () => dialog.host.sharedState.set(DRAFT_KEY, other));
  assert.equal(dialog.spaces.launches().length, 1);
  assert.deepEqual(dialog.host.sharedState.get(DRAFT_KEY), other, "typed since, so it stays");

  const same = await open({ settings: { ...SEEN, rewriteImages: "never" } });
  await same.type(LONG);
  same.attach(SHOT);
  await launchInCorner(same);
  assert.equal(same.host.sharedState.has(DRAFT_KEY), false);
});
