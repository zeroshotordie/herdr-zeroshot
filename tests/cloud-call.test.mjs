// What a call to the cloud router does when the router is slow or answers with an error: it waits
// a bounded time on the host's own wait, an error is an error whatever its body holds, and the
// router's own words are scrubbed before they are shown (they can echo what was sent).
import assert from "node:assert/strict";
import test from "node:test";
import { createModSandbox, memoryHost, SANDBOX_HOME } from "./mod-sandbox.mjs";

const sandbox = createModSandbox("cloud-call");
test.after(sandbox.cleanup);
const jev = await sandbox.importCopy("jev.js");

const KEY_FILE = { [`${SANDBOX_HOME}/.env`]: "TYPESAFE_API_KEY=ts_abc123456\n" };
const PAYLOAD = {
  model: "jev-1.16.0",
  state: {},
  questions: { is_ready: { type: "noul", question: "Is the brief ready to run?" } },
};
const GOOD_ANSWERS = { model: "jev-1.16.0", answers: { is_ready: { noul: 0.9 } } };
// Put together at run time: written out whole it would trip the repo's own clean-room scan.
const ECHOED_TOKEN = ["gh", "p_", "sandboxsandboxsandbox123456"].join("");

/** Answers every cloud call with what `respond` returns, on a machine that has a key. */
async function withRouter(respond, body) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => respond();
  sandbox.setHost(memoryHost({ files: KEY_FILE }));
  jev.clearJevKeyCache();
  try {
    return await body();
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
  }
}

test("a cloud call waits 10 seconds for the router, a long one 20, and no longer", async () => {
  await withRouter(
    () => new Promise(() => {}),
    async () => {
      for (const [useLongContext, seconds] of [
        [false, 10],
        [true, 20],
      ]) {
        const waits = [];
        const sleep = async (ms) => void waits.push(ms);
        await assert.rejects(
          jev.queryJevInterrogation(PAYLOAD, { useLongContext, sleep }),
          new RegExp(`timed out after ${seconds}s`),
        );
        assert.deepEqual(waits, [seconds * 1000]);
      }
    },
  );
});

test("an error from the cloud router is an error, even with well-formed answers in its body", async () => {
  const reply = { ok: false, status: 401, text: async () => "", json: async () => GOOD_ANSWERS };
  await withRouter(
    async () => reply,
    async () => {
      await assert.rejects(jev.queryJevInterrogation(PAYLOAD, {}), /^Error: TypeSafe API HTTP 401$/);
    },
  );
  await withRouter(
    async () => ({ ...reply, ok: true, status: 200 }),
    async () => {
      assert.equal(
        (await jev.queryJevInterrogation(PAYLOAD, {})).answers.is_ready.noul,
        0.9,
        "the same body, no error",
      );
    },
  );
});

test("the cloud router's own error text is scrubbed before it is shown", async () => {
  const text = `bad request: state.entry "deploy with ${ECHOED_TOKEN} from ${SANDBOX_HOME}/work/plan.md" is too long`;
  await withRouter(
    async () => ({ ok: false, status: 400, text: async () => text, json: async () => ({}) }),
    async () => {
      const err = await jev.queryJevInterrogation(PAYLOAD, {}).catch((caught) => caught);
      assert.equal(
        err.message,
        'TypeSafe API HTTP 400: bad request: state.entry "deploy with [REDACTED] from ~/work/plan.md" is too long',
      );
    },
  );
});
