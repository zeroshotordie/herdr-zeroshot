// The three `sh` uses of learning, run through a real shell against made-up folders in a temporary
// one: real paths, the last check at Enter, and the plain-file test with its removal.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { modDir } from "./helpers.mjs";
import { createModSandbox, memoryHost } from "./mod-sandbox.mjs";

const sandbox = createModSandbox("learn-shell");
test.after(sandbox.cleanup);
const shell = await sandbox.importCopy("learn-shell.js");
const NO_SH = { skip: process.platform === "win32" };
const never = () => new Promise(() => {});

const roots = [];
test.after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/** A made-up home with a few folders, and a host whose `exec` starts the real program. */
function madeUpHome({ platform = "macos", env = {}, files = {} } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-learn-")));
  roots.push(root);
  const home = path.join(root, "harbor");
  for (const dir of ["work/kestrel", "work/two words", "Downloads", "tmp"]) {
    fs.mkdirSync(path.join(home, dir), { recursive: true });
  }
  const host = sandbox.setHost({
    ...memoryHost({ platform, files }),
    home: () => home,
    exec: (bin, args, opts) => {
      host.execs.push({ bin, args, opts });
      return new Promise((resolve) => {
        execFile(
          bin,
          args,
          { env: { ...process.env, TMPDIR: path.join(home, "tmp"), ...env } },
          (err, stdout, stderr) => resolve({ code: err ? (err.code ?? 1) : 0, stdout, stderr }),
        );
      });
    },
  });
  return { host, home, at: (name) => path.join(home, name) };
}

test("real paths: links are followed, a file or a missing folder has none", NO_SH, async () => {
  const { host, home, at } = madeUpHome();
  fs.symlinkSync(at("work/kestrel"), at("work/link"));
  fs.writeFileSync(at("work/file.txt"), "");
  const real = await shell.resolveRealPaths(
    [at("work/link"), `${at("work/two words")}/`, at("work/gone"), at("work/file.txt"), "work/kestrel", null, "-P"],
    never,
  );
  assert.deepEqual(real.paths, [at("work/kestrel"), at("work/two words"), null, null, null, null, null]);
  assert.equal(real.home, home);
  assert.ok(real.tempDirs.includes(at("tmp")) && real.tempDirs.includes(fs.realpathSync("/tmp")));
  assert.equal(real.downloads, at("Downloads"));
  assert.equal(host.execs.length, 1, "one call, however many folders");
});

test("a path is an argument and never part of the script", NO_SH, async () => {
  const { host, at } = madeUpHome();
  const nasty = at('work/$(touch pwned) "; touch pwned; #');
  fs.mkdirSync(nasty);
  assert.deepEqual((await shell.resolveRealPaths([nasty], never)).paths, [nasty]);
  assert.equal(await shell.confirmPlace(nasty, never), "there");
  const scripts = new Set(host.execs.map((call) => call.args[1]));
  for (const script of scripts) assert.ok(!script.includes("pwned") && !script.includes("harbor"));
  for (const call of host.execs) assert.deepEqual([call.bin, call.args[0], call.args[2]], ["sh", "-c", "sh"]);
  assert.ok(!fs.existsSync(path.join(process.cwd(), "pwned")) && !fs.existsSync(at("work/pwned")));
});

test("a folder name with a line break makes the whole answer void, not another folder's path", NO_SH, async () => {
  const { at } = madeUpHome();
  const broken = at("work/a\n/srv/marigold");
  fs.mkdirSync(broken, { recursive: true });
  assert.equal(await shell.resolveRealPaths([broken, at("work/kestrel")], never), null);
  assert.equal(await shell.confirmPlace(broken, never), "there", "compared whole");
});

test("the downloads folder: a link is followed, and Linux settings may name another", NO_SH, async () => {
  const linked = madeUpHome();
  fs.rmdirSync(linked.at("Downloads"));
  fs.symlinkSync(linked.at("work/kestrel"), linked.at("Downloads"));
  assert.equal((await shell.resolveRealPaths([], never)).downloads, linked.at("work/kestrel"));

  const downloadsWith = async (text) => {
    const { host, home, at } = madeUpHome({ platform: "linux" });
    host.files.set(`${home}/.config/user-dirs.dirs`, text);
    fs.mkdirSync(at("Fetched"));
    return path.relative(home, (await shell.resolveRealPaths([], never)).downloads);
  };
  assert.equal(await downloadsWith('XDG_DOWNLOAD_DIR="$HOME/Fetched"\n'), "Fetched");
  assert.equal(await downloadsWith('# XDG_DOWNLOAD_DIR="$HOME/Fetched"\n'), "Downloads");
  assert.equal(await downloadsWith('XDG_DOWNLOAD_DIR="Fetched"\n'), "Downloads", "not an absolute path");
  assert.equal(await downloadsWith(""), "Downloads");
});

test("the last check: there, gone, moved behind a link, or not known in time", NO_SH, async () => {
  const { host, at } = madeUpHome();
  const place = at("work/kestrel");
  assert.equal(await shell.confirmPlace(place, never), "there");
  assert.equal(host.execs[0].opts.timeout, 2000);
  fs.renameSync(place, at("work/moved"));
  assert.equal(await shell.confirmPlace(place, never), "gone");
  fs.symlinkSync(at("work/moved"), place);
  assert.equal(await shell.confirmPlace(place, never), "gone", "a link in its place is another folder");
  assert.equal(await shell.confirmPlace("", never), "gone");
  host.exec = () => Promise.reject(new Error("timed out after 2000ms"));
  assert.equal(await shell.confirmPlace(at("work/moved"), never), "unknown");
  host.exec = never;
  assert.equal(await shell.confirmPlace(at("work/moved"), async () => {}), "unknown", "a program that hangs");
});

test("only a plain file is plain, and only a plain file is removed", NO_SH, async () => {
  const { at } = madeUpHome();
  const file = at("learned.json");
  const states = async () => [await shell.plainFileState(file, never), await shell.removePlainFile(file, never)];
  assert.deepEqual(await states(), ["absent", "absent"]);
  fs.writeFileSync(file, "{}");
  assert.deepEqual(await states(), ["plain", "removed"]);
  assert.equal(fs.existsSync(file), false);

  fs.writeFileSync(at("precious.json"), "keep me");
  fs.symlinkSync(at("precious.json"), file);
  assert.deepEqual(await states(), ["other", "other"]);
  assert.equal(fs.readFileSync(at("precious.json"), "utf8"), "keep me");
  assert.ok(fs.lstatSync(file).isSymbolicLink(), "the link itself is left alone too");
  fs.unlinkSync(file);
  fs.symlinkSync(at("nowhere"), file);
  assert.deepEqual(await states(), ["other", "other"], "a link that leads nowhere is still a link");
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assert.deepEqual(await states(), ["other", "other"]);
  fs.rmdirSync(file);

  // A link in place of the folder that holds the file leads somewhere else just the same.
  fs.mkdirSync(at("elsewhere"));
  fs.writeFileSync(at("elsewhere/learned.json"), "keep me");
  fs.symlinkSync(at("elsewhere"), at("data"));
  const through = at("data/learned.json");
  assert.equal(await shell.plainFileState(through, never), "other");
  assert.equal(await shell.removePlainFile(through, never), "other");
  assert.equal(fs.readFileSync(at("elsewhere/learned.json"), "utf8"), "keep me");

  if (process.getuid?.() !== 0) {
    fs.mkdirSync(at("closed"));
    fs.writeFileSync(at("closed/learned.json"), "{}");
    fs.chmodSync(at("closed"), 0o500);
    assert.equal(await shell.removePlainFile(at("closed/learned.json"), never), "failed");
    fs.chmodSync(at("closed"), 0o700);
  }
});

test("a call that fails or hangs is not known, never a yes", async () => {
  const host = sandbox.setHost(memoryHost());
  for (const exec of [
    async () => ({ code: 1, stdout: "plain\n" }),
    async () => ({ code: 0, stdout: "something else\n" }),
    async () => {
      throw new Error("no such program");
    },
    never,
  ]) {
    host.exec = exec;
    const soon = async () => new Promise((resolve) => setImmediate(resolve));
    assert.equal(await shell.plainFileState("/srv/harbor/learned.json", soon), "unknown");
    assert.equal(await shell.removePlainFile("/srv/harbor/learned.json", soon), "unknown");
    assert.equal(await shell.resolveRealPaths(["/srv/harbor"], soon), null);
  }
});

test("nothing is run on Windows", async () => {
  const host = sandbox.setHost(memoryHost({ platform: "windows" }));
  assert.equal(await shell.resolveRealPaths(["/srv/harbor"], never), null);
  assert.equal(await shell.confirmPlace("/srv/harbor", never), "unknown");
  assert.equal(await shell.plainFileState("/srv/harbor/learned.json", never), "unknown");
  assert.equal(await shell.removePlainFile("/srv/harbor/learned.json", never), "unknown");
  assert.deepEqual(host.execs, []);
});

test("only the dialog and command line import the shell calls", () => {
  const importers = fs
    .readdirSync(modDir())
    .filter((name) => name.endsWith(".js"))
    .filter((name) => fs.readFileSync(path.join(modDir(), name), "utf8").includes('"./learn-shell.js"'))
    .sort();
  assert.deepEqual(importers, ["cli-run.js", "main.js"]);
});
