// Every launch adds one line to History. Launches that finish together used to read the same file,
// try three times without waiting and drop the rest in silence (finding RT-25, decision D24).
// Now they write one at a time, keep trying against another program for about a second, and a
// line that cannot be written is reported to the caller.
import assert from "node:assert/strict";
import test from "node:test";
import { createModSandbox, memoryHost } from "./mod-sandbox.mjs";

const sandbox = createModSandbox("historyWrites");
test.after(() => sandbox.cleanup());
const history = await sandbox.importCopy("history.js");
const config = await sandbox.importCopy("config.js");

const launch = (n) => ({
  tier: "local",
  latencyMs: n,
  mode: "single",
  harness: "claude",
  model: "sonnet",
  effort: "medium",
});
const stored = (host) =>
  (host.files.get(config.historyPath()) ?? "")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line).latency_ms);
const numbers = (count) => Array.from({ length: count }, (_, i) => i + 1);

test("thirty launches that finish together leave thirty lines, in the order they finished", async () => {
  const host = sandbox.setHost(memoryHost());
  const results = await Promise.all(numbers(30).map((n) => history.appendRoutingHistory(launch(n))));
  assert.deepEqual(stored(host), numbers(30));
  assert.ok(results.every((r) => r.ok === true));
});

test("a line still lands when another program changes the file twelve times in a row", async () => {
  const host = sandbox.setHost(memoryHost({ files: { [config.historyPath()]: "" } }));
  let rivalWrites = 0;
  const read = host.readTextFile;
  host.readTextFile = async (file) => {
    const text = await read(file);
    // The other program writes between this read and the write that follows it.
    if (file === config.historyPath() && rivalWrites < 12)
      host.files.set(file, `${text ?? ""}{"rival":${++rivalWrites}}\n`);
    return text;
  };
  const result = await history.appendRoutingHistory(launch(7));
  assert.equal(result.ok, true);
  const lines = host.files.get(config.historyPath()).split("\n").filter(Boolean);
  assert.equal(lines.length, 13, "the rival's twelve lines and ours");
  assert.equal(JSON.parse(lines.at(-1)).latency_ms, 7);
});

// A wait belongs to the window that asked for it, and Herdr never finishes the pending calls of a
// window that has closed. The corner runner closes right after its launch, so a line whose next try
// stood behind such a wait was lost and held the queue. The launch code still passes its wait.
test("a try that lost to another program goes again without a wait from the caller", async () => {
  const host = sandbox.setHost(memoryHost({ files: { [config.historyPath()]: "" } }));
  let rivalWrites = 0;
  const read = host.readTextFile;
  host.readTextFile = async (file) => {
    const text = await read(file);
    if (file === config.historyPath() && rivalWrites < 3)
      host.files.set(file, `${text ?? ""}{"rival":${++rivalWrites}}\n`);
    return text;
  };
  let waitsAskedFor = 0;
  const neverReturns = () => {
    waitsAskedFor += 1;
    return new Promise(() => {});
  };
  const stuck = new Promise((resolve) => setTimeout(() => resolve("stuck"), 500));
  const result = await Promise.race([history.appendRoutingHistory(launch(9), { sleep: neverReturns }), stuck]);
  assert.notEqual(result, "stuck", "the line waited on a wait that never returns");
  assert.equal(result.ok, true);
  assert.equal(waitsAskedFor, 0);
  assert.deepEqual(stored(host).filter(Boolean), [9]);
});

test("a line that cannot be written is reported after twenty tries, with the reason", async () => {
  const host = sandbox.setHost(memoryHost({ files: { [config.historyPath()]: "" } }));
  let writes = 0;
  host.writeTextFile = async () => {
    writes += 1;
    throw new Error("the disk is full");
  };
  const result = await history.appendRoutingHistory(launch(1));
  assert.deepEqual(result, { ok: false, error: "the disk is full" });
  assert.equal(writes, 20);
});

test("the first line creates the file when the host throws on reading a file that is not there", async () => {
  const host = sandbox.setHost(memoryHost());
  const read = host.readTextFile;
  host.readTextFile = async (file) => {
    if (!host.files.has(file)) throw new Error("no such file");
    return read(file);
  };
  assert.equal((await history.appendRoutingHistory(launch(3))).ok, true);
  assert.deepEqual(stored(host), [3]);
});

test("two programs creating the file at the same moment both keep their line", async () => {
  const host = sandbox.setHost(memoryHost());
  let rivalCreated = false;
  // A host that creates without checking, and a rival whose own new file lands just after ours.
  host.writeTextFile = async (file, text, expected) => {
    const current = host.files.has(file) ? host.files.get(file) : null;
    if (expected !== null && current !== expected) throw new Error("the file changed since it was read");
    host.files.set(file, text);
    if (file === config.historyPath() && !rivalCreated) {
      rivalCreated = true;
      host.files.set(file, '{"rival":1}\n');
    }
  };
  const result = await history.appendRoutingHistory(launch(5));
  assert.equal(result.ok, true);
  const lines = host.files.get(config.historyPath()).split("\n").filter(Boolean);
  assert.equal(lines.length, 2);
  assert.equal(lines[0], '{"rival":1}');
  assert.equal(JSON.parse(lines[1]).latency_ms, 5);
});

test("a line that another program wrote over is added again, and never twice", async () => {
  const path = config.historyPath();
  const host = sandbox.setHost(memoryHost({ files: { [path]: '{"old":1}\n' } }));
  const write = host.writeTextFile;
  let writes = 0;
  // Both had read the same file, and the other program's write lands just after ours.
  host.writeTextFile = async (...args) => {
    await write(...args);
    writes += 1;
    if (writes === 1) host.files.set(path, '{"old":1}\n{"rival":1}\n');
  };
  assert.equal((await history.appendRoutingHistory(launch(5))).ok, true);
  const lines = host.files.get(path).split("\n").filter(Boolean);
  assert.deepEqual([writes, lines.length, lines[1]], [2, 3, '{"rival":1}']);
  assert.equal(JSON.parse(lines[2]).latency_ms, 5);

  // The look at it fails once, although the line is there.
  const read = host.readTextFile;
  let reads = 0;
  host.readTextFile = async (file) => {
    reads += 1;
    if (reads === 2) throw new Error("busy");
    return read(file);
  };
  assert.equal((await history.appendRoutingHistory(launch(6))).ok, true);
  assert.equal(host.files.get(path).split("\n").filter(Boolean).length, 4);
});

test("a window closed in the middle of its write does not hold back later lines for ever", async () => {
  // Herdr shares this module between every copy of the mod and keeps it after they close, and a
  // closed copy's pending file calls never finish. A fresh copy of the mod stands in for that here.
  const own = createModSandbox("historyWritesClosedWindow");
  try {
    const ownHistory = await own.importCopy("history.js");
    const ownConfig = await own.importCopy("config.js");
    const host = own.setHost(memoryHost());
    const read = host.readTextFile;
    host.readTextFile = () => new Promise(() => {});
    const realNow = Date.now;
    const start = realNow();
    try {
      let settled = 0;
      ownHistory.appendRoutingHistory(launch(1)).then(() => (settled += 1));
      await new Promise((resolve) => setImmediate(resolve));
      host.readTextFile = read;

      // A launch soon after waits behind it. Arriving must not make the stuck queue look alive.
      Date.now = () => start + 2000;
      ownHistory.appendRoutingHistory(launch(2)).then(() => (settled += 1));
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(settled, 0, "nothing behind the closed window's append has finished");

      Date.now = () => start + 4000;
      const result = await ownHistory.appendRoutingHistory(launch(3));
      assert.equal(result.ok, true);
      assert.deepEqual(
        host.files
          .get(ownConfig.historyPath())
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line).latency_ms),
        [3],
      );
    } finally {
      Date.now = realNow;
    }
  } finally {
    own.cleanup();
  }
});
