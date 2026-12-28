// Herdr execution adapter: connects the ZeroShot v2 flipped pipeline (Flagship Translator ->
// Final Jev/Local Route) to authenticated local CLIs, Herdr's tab.new / space.new commands,
// privacy-safe routing history, and toast notifications.

import { checking, exec, home, notify, run, window as win } from "herdr";
import { DISPLAY_NAME } from "./brand.js";
import {
  acceptRewriteFolder,
  buildLaunchCommand,
  buildTranslatorCommand,
  cleanLabel,
  formatEffortBadge,
  harnessById,
  normalizeLaunchMode,
  REWRITE_AGENT_IDS,
  REWRITE_AGENT_LABELS,
  REWRITE_BASE_NAME,
  REWRITE_FOLDER_BASE_NOT_PRIVATE,
  REWRITE_FOLDER_NO_HOME,
  rewriteFolderCommand,
  rewriteFolderRemoval,
} from "./catalog.js";
import { resolveSlotModelForHarness } from "./discovery-core.js";
import { appendRoutingHistory } from "./history.js";
import { queryJevInterrogation, queryJevRouting } from "./jev.js";
import {
  extractStructured,
  parseJsonLoose,
  REWRITE_SCHEMA,
  registerHomePath,
  sanitizeForNetwork,
} from "./rewrite-core.js";
import { REWRITE_MIN_STEP_MS, runLaunchPipeline, toastReason } from "./rewrite-pipeline.js";

// How a rejected host call reads when the program ran past its limit: the host says "took longer
// than 65 s and was stopped", other layers say "timed out".
const RAN_OUT_OF_TIME = /took longer than|timed out/i;
const REFUSED_AN_OPTION = /unknown option|unknown argument|unrecognized option|unexpected argument/i;
const TRANSLATOR_FOLDER_TIMEOUT_MS = 5000;
const NO_TRANSLATOR_FOLDER = "could not make an empty folder to run the rewrite in";
const FOLDER_STEP_TOO_SLOW = "making the folder for the rewrite took longer than 5 s";
const NO_PRIVATE_HOME = "this account's home folder is missing, or other accounts can write to it";
const BASE_NOT_PRIVATE = `${REWRITE_BASE_NAME} in your home folder is not a private folder of this account: move it away and launch again`;
const OUT_OF_TIME = "the rewrite ran out of time";
// Longest a finished launch waits for its history line. A normal write takes milliseconds; the
// bound only stops a stalled disk from holding the caller's overlay open.
const HISTORY_WRITE_WAIT_MS = 2000;

// Ids of the jobs that have opened their tab. This module is loaded once and shared by the dialog
// and every corner runner, and it outlives them, so one submission that reaches the launch twice
// (a second runner for it, a repeated Enter) still opens one tab. Bounded by count: it needs no
// clock and waits for nothing.
const LAUNCHED_JOBS_REMEMBERED = 200;
const launchedJobIds = new Set();

/** True the first time a job id asks, false after that. A job without an id is always let through. */
function claimLaunch(jobId) {
  if (typeof jobId !== "string" || !jobId) return true;
  if (launchedJobIds.has(jobId)) return false;
  launchedJobIds.add(jobId);
  if (launchedJobIds.size > LAUNCHED_JOBS_REMEMBERED) launchedJobIds.delete(launchedJobIds.values().next().value);
  return true;
}

/**
 * Resolves with what `promise` resolved to, or with null when it rejected or `ms` passed first
 * (the timer needs the host `sleep`). Never rejects.
 */
function settleWithin(promise, ms, sleep) {
  const settled = Promise.resolve(promise).catch(() => null);
  if (typeof sleep !== "function") return settled;
  try {
    const timer = Promise.resolve(sleep(ms)).then(
      () => null,
      () => null,
    );
    return Promise.race([settled, timer]);
  } catch {
    return settled;
  }
}

/** @typedef {(ms: number) => Promise<unknown>} HostSleep  the host's wait: over after `ms` */

/**
 * Settles as `work` does, or rejects as out of time once `ms` have passed on the host `sleep`.
 * Herdr is asked to stop a program at its limit, and this is the clock that does not wait for it
 * to: the mod cannot stop a program, so one that outlives its limit runs on and its answer is
 * dropped. With no `sleep`, or one that fails, only the host's limit is left.
 * @param {Promise<any>} work  a call to the host, whose answers are not typed here
 * @param {number} ms
 * @param {HostSleep | null} sleep
 * @returns {Promise<any>}
 */
function endsWithin(work, ms, sleep) {
  if (typeof sleep !== "function") return work;
  let timer;
  try {
    timer = Promise.resolve(sleep(ms));
  } catch {
    return work;
  }
  const timeUp = timer.then(
    () => Promise.reject(Object.assign(new Error(`timed out after ${ms} ms`), { ranOutOfTime: true })),
    () => new Promise(() => {}),
  );
  return Promise.race([work, timeUp]);
}

const isLocalWindows = (machine) => !machine && win()?.platform === "windows";

/**
 * Makes the fresh empty folder a translator CLI starts in, on the machine the CLI runs on.
 * Resolves with `{ folder }`, or with `{ reason }` when there is none. Never rejects.
 *
 * A coding CLI reads settings from the folder it starts in, and in print mode it asks nobody before
 * running the programs those settings name. Started in the person's project, a downloaded
 * repository could run programs as the person. Started here, there is nothing for it to find.
 * @param {string | null} machine  the paired machine the CLI runs on, or none for this computer
 * @param {HostSleep | null} sleep
 * @returns {Promise<{ folder?: string, reason?: string }>}
 */
async function makeTranslatorFolder(machine, sleep) {
  const windows = isLocalWindows(machine);
  let localHome = null;
  let res;
  try {
    // This computer's home is known, so the answer is held to it. A home that cannot be told
    // leaves nothing to hold the answer to.
    if (!machine && !windows) {
      localHome = home();
      if (!localHome) return { reason: NO_TRANSLATOR_FOLDER };
    }
    const { bin, args } = rewriteFolderCommand({ windows });
    const made = exec(bin, args, { on: machine || null, timeout: TRANSLATOR_FOLDER_TIMEOUT_MS });
    res = await endsWithin(made, TRANSLATOR_FOLDER_TIMEOUT_MS, sleep);
  } catch (err) {
    return { reason: RAN_OUT_OF_TIME.test(String(err?.message ?? err)) ? FOLDER_STEP_TOO_SLOW : NO_TRANSLATOR_FOLDER };
  }
  if (res?.code === REWRITE_FOLDER_NO_HOME) return { reason: NO_PRIVATE_HOME };
  if (res?.code === REWRITE_FOLDER_BASE_NOT_PRIVATE) return { reason: BASE_NOT_PRIVATE };
  const folder = res?.code === 0 ? acceptRewriteFolder(res.stdout, { windows, localHome }) : null;
  return folder ? { folder } : { reason: NO_TRANSLATOR_FOLDER };
}

/** Never rejects. */
async function removeTranslatorFolder(folder, machine) {
  try {
    const removal = rewriteFolderRemoval(folder, { windows: isLocalWindows(machine) });
    if (removal) await exec(removal.bin, removal.args, { on: machine || null, timeout: TRANSLATOR_FOLDER_TIMEOUT_MS });
  } catch {}
}

async function runTranslatorCli(providerId, systemPrompt, payload, folder, model, effort, machine, timeoutMs) {
  const spec = buildTranslatorCommand(providerId, {
    systemPrompt,
    payload,
    model,
    effort,
    schema: REWRITE_SCHEMA,
  });
  if (!spec) throw new Error(`${providerId} cannot do the rewrite`);

  const started = Date.now();
  let res;
  try {
    res = await exec(spec.bin, spec.args, { cwd: folder, on: machine || null, timeout: timeoutMs });
  } catch (err) {
    // The host rejects when a program cannot start and when it ran past its limit. The caller
    // says which of the two it was.
    const message = String(err?.message ?? err);
    const failure = new Error(message);
    failure.ranOutOfTime = Date.now() - started >= timeoutMs || RAN_OUT_OF_TIME.test(message);
    throw failure;
  }
  if (res.code !== 0) {
    const said = (res.stderr || res.stdout || `${spec.bin} exited ${res.code}`).trim();
    // Every option is there to keep the rewrite step shut in, so none is dropped for a CLI that
    // does not know it (an older one). The person is told what to do about it instead.
    if (REFUSED_AN_OPTION.test(said)) {
      const { label } = harnessById(providerId);
      throw new Error(`${label} does not know an option the rewrite step needs: update ${label}`);
    }
    throw new Error(said);
  }
  const env = parseJsonLoose(res.stdout);
  if (providerId === "claude" && env?.is_error) {
    throw new Error(String(env.result || "Claude Code reported an error"));
  }
  const structured = extractStructured(env);
  if (!structured?.rewritten_prompt) {
    throw new Error(`${spec.bin} returned no rewrite`);
  }
  return structured;
}

/**
 * Runs the rewrite on the one CLI that `translatorSpec` names, on `machine` when one is given.
 * The typed text goes to one company per launch: when that CLI fails or runs past `timeoutMs`,
 * no other is tried, and the caller is handed the plan's word on what the person can do.
 *
 * The host gives no handle on a running program, so a cancel cannot stop the CLI already started:
 * it runs to its end or its limit and the reply is thrown away.
 *
 * The folder step, the CLI and the wait for the folder's removal all end inside `timeoutMs`, on
 * the host `sleep` when one is given.
 */
async function invokeTranslator(
  { systemPrompt, userPayload, translatorSpec, timeoutMs },
  { slots, extraModels, discoveredModels, machine = null, isCancelled, sleep = null },
) {
  if (isCancelled?.()) return { ok: false, error: "Cancelled" };
  try {
    registerHomePath(home());
  } catch {}
  // The last gate before a CLI is started: whatever the plan names, only a listed CLI runs, and
  // only one.
  const id = Array.isArray(translatorSpec?.candidates)
    ? translatorSpec.candidates.find((candidate) => REWRITE_AGENT_IDS.includes(candidate))
    : undefined;
  if (!id) {
    return { ok: false, error: translatorSpec?.reason || `The rewrite needs ${REWRITE_AGENT_LABELS}, signed in` };
  }

  const effort = translatorSpec?.effort || "medium";
  const deadline = Date.now() + timeoutMs;
  const model =
    id === translatorSpec?.harness && translatorSpec?.model
      ? translatorSpec.model
      : resolveSlotModelForHarness("translator", id, { slots, extraModels, discoveredModels });

  // No folder, no rewrite: the project folder is never the fallback.
  const { folder, reason } = await makeTranslatorFolder(machine, sleep);
  if (!folder) return { ok: false, error: reason };

  const t0 = Date.now();
  try {
    const left = deadline - t0;
    if (left < REWRITE_MIN_STEP_MS) return { ok: false, error: OUT_OF_TIME };
    const ran = runTranslatorCli(id, systemPrompt, userPayload, folder, model, effort, machine, left);
    const structured = await endsWithin(ran, left, sleep);
    return {
      ok: true,
      provider: id,
      model: model?.id ?? null,
      structured,
      latencyMs: Date.now() - t0,
    };
  } catch (err) {
    // Also the path for a CLI too old to know a flag it is given (Claude Code before 2.1.169
    // rejects --safe-mode). The text launches as typed under a notice that says so.
    const error = err?.ranOutOfTime
      ? `${OUT_OF_TIME} (${id} did not answer)`
      : sanitizeForNetwork(err?.message ?? err ?? `${id} translation failed`);
    return { ok: false, error, whatToDo: translatorSpec.ifItFails };
  } finally {
    // The removal is asked for in every case and waited for only while there is time: an empty
    // folder it leaves is taken by the sweep of a later folder step.
    const wait = Math.min(TRANSLATOR_FOLDER_TIMEOUT_MS, Math.max(0, deadline - Date.now()));
    await settleWithin(removeTranslatorFolder(folder, machine), wait, sleep);
  }
}

/**
 * Execute the full dispatch flow and open a Herdr tab or space.
 * Supports `isCancelled()` so a "Launch Raw" click inside the floating corner runner aborts
 * cleanly before launching a second tab, and optional `sleep` for QuickJS-native fetch timeouts.
 * `onLaunched()` fires synchronously the moment the tab opens. The promise resolves only after the
 * history line is on disk (or the bounded wait is over), so a caller may close its overlay as soon
 * as this returns.
 */
export async function executeDispatch(
  job,
  onStage = () => {},
  { isCancelled = () => false, sleep = null, onLaunched = null } = {},
) {
  if (checking()) return null;
  try {
    registerHomePath(home());
  } catch {}

  const mode = normalizeLaunchMode(job?.launchMode ?? "translate");
  const result = await runLaunchPipeline(
    { ...job, launchMode: mode },
    {
      onStage,
      isCancelled,
      queryRoutingJev:
        job.jevEnabled === true && job.jevAvailable
          ? (prompt, opts) => queryJevRouting(prompt, { ...opts, sleep })
          : null,
      // The review shares the rewrite step's time budget: past it, the draft goes out unreviewed.
      queryInterrogationJev:
        job.jevEnabled === true && job.jevAvailable
          ? (payload, { timeoutMs, ...opts }) =>
              settleWithin(queryJevInterrogation(payload, { ...opts, sleep }), timeoutMs, sleep)
          : null,
      callTranslator:
        mode === "raw"
          ? null
          : (args) =>
              invokeTranslator(args, {
                slots: job.slots,
                extraModels: job.extraModels,
                discoveredModels: job.discoveredModels,
                machine: job.machine || null,
                isCancelled,
                sleep,
              }),
    },
  );

  if (!result || result.cancelled || isCancelled()) {
    return { cancelled: true };
  }

  const { plan, finalPrompt, jevResult } = result;
  const tabTitle = cleanLabel(result.tabTitle) || DISPLAY_NAME;
  const launch = buildLaunchCommand({
    harness: plan.harness,
    model: plan.model,
    effort: plan.effort,
    title: tabTitle,
    prompt: finalPrompt,
    yolo: Boolean(job.yolo),
    platform: job.machine ? null : (win()?.platform ?? null),
    availableHarnesses: job.availableHarnesses,
    extraModels: job.extraModels,
    discoveredModels: job.discoveredModels,
  });

  const focus = job.focusOnLaunch !== false;

  // Claimed here, with nothing awaited before the launch call, and not on arrival: "Launch Raw
  // Now" sends the same job a second time while the first is still being cancelled.
  if (!claimLaunch(job.id)) return { ...result, launch: null, duplicate: true };
  try {
    if (job.createNewSpace || !job.spaceId) {
      const args = {
        name: cleanLabel(job.newSpaceName) || tabTitle,
        tab: tabTitle,
        argv: launch.argv,
        focus,
      };
      if (job.folder) args.folder = job.folder;
      if (job.machine) args.machine = job.machine;
      if (launch.usesTaskField && launch.task) args.task = launch.task;
      run("space.new", args);
    } else {
      const args = {
        space: job.spaceId,
        name: tabTitle,
        argv: launch.argv,
        focus,
      };
      if (job.folder) args.folder = job.folder;
      if (launch.usesTaskField && launch.task) args.task = launch.task;
      run("tab.new", args);
    }
  } catch (err) {
    // No tab opened, so the job may be sent again.
    launchedJobIds.delete(job.id);
    throw err;
  }

  // The tab is open. Tell the caller now, before the awaited write below, so it can lock its own
  // Raw / Cancel controls and never launch the same job twice.
  try {
    onLaunched?.();
  } catch {}

  // Privacy-safe history write. It never fails the launch and never holds it for long (bounded
  // wait); a write that fails or does not finish is said in a toast of its own. It is awaited
  // before returning because closing a mod copy cancels its pending host calls: a caller that
  // closed its overlay right after dispatch used to lose the line.
  const historyWrite = appendRoutingHistory({
    tier: plan.tier,
    latencyMs: plan.jevMeta?.latencyMs ?? result.totalLatencyMs,
    answers: jevResult?.answers ?? null,
    localSignals: plan.signals,
    mode: plan.mode,
    harness: launch.harness,
    model: launch.model?.id ?? null,
    effort: launch.effort ?? null,
    overrides: {
      harness: job.overrideHarness,
      model: job.overrideModel,
      effort: job.overrideEffort,
    },
    extraModels: job.extraModels,
  });

  const harnessName = harnessById(launch.harness, job.availableHarnesses).short;
  const effortStr = launch.effort ? formatEffortBadge(launch.effort) : "Auto";
  const where = job.machine ? `@${job.machine}` : cleanLabel(job.spaceName) || "New space";
  const notRewritten = typeof result.rewriteFailure === "string";
  const polishNote = result.usedRewrite
    ? result.findings
      ? " · Translated + Jev QA"
      : " · Translated"
    : notRewritten
      ? ` · Not rewritten (sent as typed)${result.rewriteFailure ? `: ${result.rewriteFailure}` : ""}`
      : result.translationBypassed
        ? " · Sent as typed: no rewrite needed"
        : "";
  const bgNote = focus ? "" : " (background)";
  const habitNote = plan.habitNote ? ` · ${plan.habitNote}` : "";
  const cutNote = launch.windowsArgvTruncated
    ? " · Cut to fit the Windows command line: the rest of the text was not sent"
    : launch.promptTruncated
      ? " · Cut to 64 KB: the rest of the text was not sent"
      : "";

  notify({
    title: `${DISPLAY_NAME} · ${tabTitle}`,
    body: `${harnessName} (${launch.model.short}, ${effortStr}) in ${where}${habitNote}${polishNote}${bgNote}${cutNote}`,
    level: plan.degradedFromJev || cutNote || notRewritten ? "warning" : "success",
    timeout: 5500,
    ...(job.spaceId && !focus ? { action: { name: "space.select", args: { id: job.spaceId } } } : {}),
  });

  const recorded = await settleWithin(historyWrite, HISTORY_WRITE_WAIT_MS, sleep);
  if (!recorded?.ok) {
    const why = toastReason(recorded?.error ?? "the write did not finish in time");
    notify({
      title: `${DISPLAY_NAME} · History`,
      body: `This launch was not saved to History: ${why}`,
      level: "warning",
      timeout: 5500,
    });
  }
  return { ...result, launch };
}
