#!/usr/bin/env node
// The command line: node <mod folder>/cli.mjs [options] <prompt> (D106). It makes "herdr" mean
// cli-host.mjs, reads standard input when it is asked to, and leaves the rest to cli-run.js.

import buffer from "node:buffer";
import fs from "node:fs";
import * as nodeModule from "node:module";
import timers from "node:timers";
import { fileURLToPath } from "node:url";

const HOST_URL = new URL("./cli-host.mjs", import.meta.url).href;
const REFUSED = 2;

/** From now on, `import "herdr"` in this process loads the host for the command line. */
export function useCliHost() {
  // register() is all that Node 22.0 to 22.14 have. From 26 on it prints a warning.
  if (typeof nodeModule.registerHooks === "function") {
    nodeModule.registerHooks({
      resolve: (name, context, next) =>
        name === "herdr" ? { url: HOST_URL, shortCircuit: true } : next(name, context),
    });
    return;
  }
  const hook = `export const resolve = (name, context, next) =>
    name === "herdr" ? { url: ${JSON.stringify(HOST_URL)}, shortCircuit: true } : next(name, context);`;
  nodeModule.register(`data:text/javascript,${encodeURIComponent(hook)}`);
}

/** @param {number} ms  a wait that does not keep the command from ending */
const sleep = (ms) => new Promise((resolve) => timers.setTimeout(resolve, ms).unref());

/** All of standard input, or why it is not taken. */
async function readInput(stream, maxBytes, timeoutMs) {
  const parts = [];
  let size = 0;
  const read = (async () => {
    for await (const part of stream) {
      size += part.length;
      if (size > maxBytes) return { error: `Standard input is over ${maxBytes / 1024} KB.` };
      parts.push(part);
    }
    return { text: buffer.Buffer.concat(parts).toString("utf8") };
  })().catch((err) => ({ error: `Standard input could not be read: ${err.message}` }));
  const late = { error: `Standard input did not end within ${timeoutMs / 1000} seconds.` };
  const answer = await Promise.race([read, sleep(timeoutMs).then(() => late)]);
  stream.destroy();
  return answer;
}

/** @param {NodeJS.WriteStream} stream @param {string} text */
const print = (stream, text) => new Promise((done) => (text ? stream.write(text, () => done(null)) : done(null)));

async function main(argv) {
  // sleep() alone would let Node end in the middle of a wait, so this holds it until the answer is out.
  const working = timers.setInterval(() => {}, 1000);
  useCliHost();
  const { CLI_STDIN_MAX_BYTES, CLI_STDIN_TIMEOUT_MS, parseCliArgs } = await import("./cli-core.js");
  const { runCli } = await import("./cli-run.js");
  for (const [signal, number] of Object.entries({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 })) {
    process.once(signal, () => process.exit(128 + number));
  }
  const { opts } = parseCliArgs(argv);
  const wanted = opts && !opts.help && !opts.version && (opts.readStdin || (!opts.prompt && !process.stdin.isTTY));
  // Asked for with "-", the input comes from a program that may need its time. Without it, this may
  // be a pipe that nobody ever writes to.
  const inputMs = opts?.readStdin ? opts.timeoutSec * 1000 : CLI_STDIN_TIMEOUT_MS;
  const input = wanted ? await readInput(process.stdin, CLI_STDIN_MAX_BYTES, inputMs) : {};
  const io = { cwd: process.cwd(), stdinText: input.text ?? null, stdinError: input.error ?? null, sleep };
  const { exitCode, stdout, stderr } = await runCli(argv, io);
  // Whoever reads the output may have stopped reading. That is no error of this command's.
  for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});
  await Promise.all([print(process.stdout, stdout), print(process.stderr, stderr)]);
  timers.clearInterval(working);
  process.exitCode = exitCode;
  // Everything is said. A request nobody waits for any more does not hold the script up.
  sleep(200).then(() => process.exit());
}

const startedAs = process.argv[1] && fs.existsSync(process.argv[1]) ? fs.realpathSync(process.argv[1]) : null;
if (startedAs === fs.realpathSync(fileURLToPath(import.meta.url))) {
  if (Number(process.versions.node.split(".")[0]) >= 22) await main(process.argv.slice(2));
  else {
    console.error(`This needs Node 22 or newer. This is Node ${process.versions.node}.`);
    process.exitCode = REFUSED;
  }
}
