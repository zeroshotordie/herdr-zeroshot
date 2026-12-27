// The bounded wait is for work a window wants finished before it moves on (clearing the draft as
// the box closes) but must neither hang on nor fail on: it ends when the work ends, when the work
// fails, or when the caller's own wait is over, whichever comes first, and it never throws.
import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const { settledWithin } = await importMod("time-core.js");
const never = () => new Promise(() => {});

test("the bounded wait ends quietly when the work fails", async () => {
  assert.equal(await settledWithin(Promise.reject(new Error("the disk is full")), 250, never), null);
  assert.equal(await settledWithin(Promise.resolve("saved"), 250, never), "saved");
  assert.equal(await settledWithin("not a promise", 250, never), "not a promise");
});

test("the bounded wait is over after the time it was given, on the caller's own wait", async () => {
  const waits = [];
  const sleep = async (ms) => void waits.push(ms);
  assert.equal(await settledWithin(never(), 250, sleep), undefined);
  assert.deepEqual(waits, [250]);
});
