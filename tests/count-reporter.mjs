// A second reporter for every script that runs the suite. It does two things node's own
// reporters do not.
//
// It fails a run of the whole suite in which fewer tests ran than tests/count-floor.json records.
// A run can lose tests without one of them failing. Node's forced exit did exactly that here: it
// ended a test file as soon as the tests registered so far were done, so the tests a file
// registers after an await never ran, more of them on a slow machine, and every run was green.
// No script uses the forced exit any more, and the count is what keeps any other way of losing
// tests from passing. When tests are added the recorded count is raised by hand; a run with more
// tests than recorded passes and says so.
//
// It names a test that ran out of time the moment it does. From Node 24 the file of such a test
// may run on, and node's own report of that file waits for it: without this line a run that
// never ends would name nothing.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FLOOR_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "count-floor.json");
// Options that leave tests out on purpose. A run with one of them, or with a file named, is not
// a run of the whole suite and is not counted. CI uses one for pull requests from outside.
const NARROWING = ["--test-name-pattern", "--test-skip-pattern", "--test-only", "--test-shard"];

/**
 * @param {string[]} files what follows the options on the command line: the test files named
 * @param {string[]} options node's own options for this run
 * @returns {boolean} whether this run is the whole suite
 */
export function isWholeSuite(files, options) {
  return files.length === 0 && !options.some((option) => NARROWING.includes(option.split("=")[0]));
}

/**
 * @param {number} ran tests that ran, skipped ones included
 * @param {number} recorded the count in tests/count-floor.json
 * @returns {{ fails: boolean, line: string }} `line` is empty when there is nothing to say
 */
export function countVerdict(ran, recorded) {
  if (ran < recorded) {
    const line = `✖ ${ran} tests ran, and tests/count-floor.json records ${recorded}. A run that loses tests does not pass: find the ones that did not run. Only when tests were removed on purpose, lower the count.`;
    return { fails: true, line };
  }
  if (ran > recorded) {
    return {
      fails: false,
      line: `ℹ ${ran} tests ran, more than the ${recorded} recorded: raise the count in tests/count-floor.json.`,
    };
  }
  return { fails: false, line: "" };
}

/** A reporter for `node --test`: counts what ran and, for a whole-suite run, holds it to the record. */
export default async function* countReporter(source) {
  let ran = 0;
  for await (const event of source) {
    const finished = event.type === "test:pass" || event.type === "test:fail";
    // A suite groups tests and is not one itself: node's own total leaves suites out as well.
    if (finished && event.data.details?.type !== "suite") ran += 1;
    if (event.type === "test:fail" && event.data.details?.error?.failureType === "testTimeoutFailure") {
      yield `✖ ran out of time: ${event.data.name}. If this run does not end by itself, stop it: the file of that test is still running.\n`;
    }
  }
  if (!isWholeSuite(process.argv.slice(1), process.execArgv)) return;
  const { minimumTests } = JSON.parse(fs.readFileSync(FLOOR_FILE, "utf8"));
  const { fails, line } = countVerdict(ran, minimumTests);
  if (fails) process.exitCode = 1;
  if (line) yield `${line}\n`;
}
