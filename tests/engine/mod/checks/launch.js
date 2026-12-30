// A handful of launches, each run from the dialog's hand-over to the toast against the stand-in
// host beside this file, and what to keep of each so that two runs can be compared: one in Node,
// one inside Herdr's engine. The pure modules are checked text by text elsewhere; this is the one
// place where the code that talks to Herdr (the launch, the rewrite's programs, the History file,
// the key lookup) runs in that engine at all. Imports nothing but the stand-in; plain JavaScript only.

import { scene, setScene } from "./host.js";

const TYPED =
  "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";
const BRIEF = {
  title: "Speed up checkout",
  rewritten_prompt: "Profile coupon loading on checkout, fix the spacing on small screens, and add tests for both.",
  workstreams: [],
};
// More promise turns than any launch here takes, by a wide margin. A launch still open after them
// waits for something that never comes: the engine would report that as a dead lock, with no name.
const TURNS = 2000;
const KEPT_WHOLE = 300;

const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const isFolderStep = (bin, args) =>
  (bin === "sh" && String(args.at(-1)).includes("rewrite.")) ||
  (bin === "powershell" && String(args.at(-1)).includes("New-Item"));

/**
 * One launch each: the job as the dialog hands it over, the computer it runs on, and what the
 * rewrite program answers. `catalog` is the mod's catalog.js.
 */
function launches(catalog) {
  const installed = (...keys) =>
    catalog.resolveAvailableHarnesses(keys.map((key) => ({ key, name: key, run: [key], installed: true })));
  const job = (extra) => ({
    rawPrompt: TYPED,
    launchMode: "translate",
    spaceId: "space-1",
    spaceName: "storefront",
    folder: "/srv/sandbox/storefront",
    jevEnabled: false,
    jevAvailable: false,
    availableHarnesses: installed("claude", "codex", "pi"),
    authMap: {},
    ...extra,
  });
  const folderOn = (platform) =>
    platform === "windows"
      ? `C:\\Users\\sandbox-user\\AppData\\Local\\${catalog.REWRITE_BASE_NAME}\\rewrite.0a1b2c3d4e5f\r\n`
      : `/srv/sandbox/person/${catalog.REWRITE_BASE_NAME}/rewrite.000000000001\n`;
  const rewriteSays = (answer, platform = "linux") => ({
    platform,
    program: (bin, args) => (isFolderStep(bin, args) ? ok(folderOn(platform)) : (answer[bin] ?? ok())),
  });
  const brief = ok(JSON.stringify({ structured_output: BRIEF }));

  return [
    { name: "a rewrite by Claude Code, into a tab of the space", job: job(), ...rewriteSays({ claude: brief }) },
    {
      name: "a rewrite by Pi, whose answer is JSON inside prose",
      job: job({ availableHarnesses: installed("pi") }),
      ...rewriteSays({ pi: ok(`Here is the brief.\n\`\`\`json\n${JSON.stringify(BRIEF, null, 2)}\n\`\`\`\n`) }),
    },
    {
      name: "the rewrite program fails: sent as typed, with the reason",
      job: job(),
      ...rewriteSays({ claude: { code: 1, stdout: "", stderr: "Not signed in.\nRun the sign-in command.\n" } }),
    },
    {
      name: "raw, into a new space",
      job: job({ launchMode: "raw", spaceId: null, spaceName: "", newSpaceName: "Checkout", yolo: true }),
      ...rewriteSays({}),
    },
    {
      name: "a rewrite on Windows, with quotes and other alphabets in the text",
      job: job({ rawPrompt: `${TYPED} "keep the 50% rule" für die Kasse 日本語 😀 ^& | <done>` }),
      ...rewriteSays({ claude: brief }, "windows"),
    },
    {
      name: "a rewrite on a paired machine, into a new space there",
      job: job({ machine: "studio-2", spaceId: null, createNewSpace: true }),
      ...rewriteSays({ claude: brief }),
    },
    {
      name: "Jev turned on with no key to be found: planned on this computer",
      job: job({ launchMode: "raw", jevEnabled: true, jevAvailable: true }),
      ...rewriteSays({}),
    },
    {
      name: "a text the scrubber sends none of: no program, sent as typed",
      job: job({ rawPrompt: `${"a".repeat(16 * 1024)} ${TYPED}` }),
      ...rewriteSays({ claude: brief }),
    },
    {
      name: "a launch with opt-in quota auto-switch picks the agent with headroom",
      job: job({
        launchMode: "raw",
        quota: {
          states: {
            claude: {
              harness: "claude",
              status: "exhausted",
              paymentClass: "included",
              headroom: 0,
              usable: 0,
              tightestUsedPct: 100,
              roomAtMs: 1798462800000,
              resetsInMin: 60,
              ageSec: 5,
              coolingDown: false,
              failureCode: null,
              note: null,
              windows: [],
              scopedWindows: [],
              badge: "At limit",
            },
            codex: {
              harness: "codex",
              status: "available",
              paymentClass: "included",
              headroom: 0.9,
              usable: 0.85,
              tightestUsedPct: 10,
              roomAtMs: null,
              resetsInMin: 120,
              ageSec: 5,
              coolingDown: false,
              failureCode: null,
              note: null,
              windows: [],
              scopedWindows: [],
              badge: "5h 10%",
            },
          },
          autoSwitch: true,
          paceEffort: true,
        },
      }),
      ...rewriteSays({}),
    },
    {
      name: "the rewrite program hits a structured rate limit: sent as typed without retrying",
      job: job(),
      ...rewriteSays({
        claude: {
          code: 1,
          stdout: JSON.stringify({
            is_error: true,
            api_error_status: 429,
            result: "You've hit your session limit · resets 3pm",
          }),
          stderr: "",
        },
      }),
    },
  ];
}

/** A short text whole; of a long one its start, its length and a sum over every character. */
function short(text) {
  if (text.length <= KEPT_WHOLE) return text;
  let sum = 0;
  for (let k = 0; k < text.length; k += 1) sum = (sum * 31 + text.charCodeAt(k)) % 4294967296;
  return `${text.slice(0, 120)}… (${text.length} characters, sum ${sum})`;
}

/** `value` as plain data, with every long text shortened. Times are taken out by the callers. */
function plain(value) {
  if (typeof value === "string") return short(value);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, plain(inner)]));
  }
  return value === undefined ? null : value;
}

// A History line carries the time of the launch and how long the routing took.
function historyLines(text) {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const record = JSON.parse(line);
      return { ...record, timestamp: typeof record.timestamp, latency_ms: typeof record.latency_ms };
    });
}

function asked(entry) {
  if (entry.call === "exec") {
    // What is left of the rewrite's 75 seconds depends on the clock: whole seconds do not.
    const { timeout, ...options } = entry.options;
    return plain({ exec: entry.bin, args: entry.args, ...options, seconds: Math.ceil(timeout / 1000) });
  }
  if (entry.call === "writeTextFile") {
    const lines = entry.file.endsWith(".jsonl") ? historyLines(entry.text) : entry.text;
    return plain({ writeTextFile: entry.file, lines });
  }
  if (entry.call === "run") return plain({ run: entry.name, ...entry.args });
  return plain({ notify: entry.toast });
}

function kept(result) {
  if (!result) return null;
  const { plan, launch } = result;
  return plain({
    usedRewrite: result.usedRewrite,
    rewriteFailure: result.rewriteFailure,
    translationBypassed: result.translationBypassed,
    tabTitle: result.tabTitle,
    plan: plan && {
      tier: plan.tier,
      mode: plan.mode,
      harness: plan.harness,
      model: plan.model?.id,
      effort: plan.effort,
    },
    launched: launch && { harness: launch.harness, model: launch.model?.id, effort: launch.effort },
    stages: (result.stages ?? []).map(({ latency_ms, ...stage }) => stage),
  });
}

/**
 * Runs every launch through `executeDispatch` (the mod's triage.js, loaded with the stand-in host).
 * @returns {Promise<{ name: string, ended: string, result: unknown, shown: string[], asked: unknown[] }[]>}
 */
export async function runLaunches(executeDispatch, catalog) {
  const outcomes = [];
  for (const { name, job, platform, program } of launches(catalog)) {
    setScene({ platform, program });
    const shown = [];
    let end = null;
    // The host's wait never ends here, so no time limit of the mod's fires: what a launch does
    // must not depend on how fast the engine is.
    executeDispatch(job, (label) => shown.push(label), { sleep: () => new Promise(() => {}) }).then(
      (result) => {
        end = { ended: result?.launch ? "launched" : "returned without a launch", result: kept(result) };
      },
      (err) => {
        end = { ended: `threw: ${String(err?.message ?? err)}`, result: null };
      },
    );
    for (let turn = 0; turn < TURNS && !end; turn += 1) await null;
    outcomes.push({
      name,
      ...(end ?? { ended: `still waiting after ${TURNS} turns`, result: null }),
      shown,
      asked: scene.asked.map(asked),
    });
  }
  return outcomes;
}
