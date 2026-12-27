import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  copyModBesideHost,
  importMod,
  isRewriteFolderStep,
  modDir,
  REWRITE_BASE_NAME,
  rememberedFiles,
  rewriteFolder,
} from "./helpers.mjs";

// RT-01. A coding CLI reads settings from the folder it starts in, and in print mode it asks nobody
// before running the programs those settings name. The rewrite step therefore never starts a CLI in
// the person's project: it starts each one in a fresh empty folder made for that one run.

const HOST_KEY = "__translatorIsolationTestHost";
const { importCopy, remove } = copyModBesideHost(HOST_KEY);
test.after(remove);

const triage = await importCopy("triage.js");
const catalog = await importMod("catalog.js");
const pipeline = await importMod("rewrite-pipeline.js");

const PROJECT = "/srv/sandbox/downloaded-repo";
const HOME = "/srv/sandbox/person";
const MESSY_PROMPT =
  "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";
const REWRITE = {
  title: "Optimize checkout coupons",
  rewritten_prompt: "Profile coupon loading on checkout, fix mobile spacing, and add regression tests.",
  workstreams: [],
};
const TRANSLATOR_BINS = { claude: "claude", pi: "pi" };
// Antigravity and Codex are installed and can be launched, but are never started for the rewrite step.
const NEVER_REWRITES = [
  ["Antigravity", "antigravity", "antigravity:gemini-4-neon", "Gemini (Antigravity)"],
  ["Codex", "codex", "codex:gpt-5.4", "Codex"],
];
const CLI_BINS = { ...TRANSLATOR_BINS, antigravity: "agy", codex: "codex" };
// Two more agents a person can pick, in the tests of who does the rewrite.
const TWO_MORE_BINS = ["opencode", "houseagent"];
const ALL_FOUR_INSTALLED = catalog.resolveAvailableHarnesses(
  Object.entries(CLI_BINS).map(([id, bin]) => ({ key: id, name: id, run: [bin], installed: true })),
);
// On Windows one program makes the folder and removes it: what it is asked to do tells them apart.
const makesFolder = (c) => isRewriteFolderStep(c.bin, c.args);
const removesFolder = (c) =>
  c.bin === "rmdir" || (c.bin === "powershell" && String(c.args.at(-1)).includes("::Delete("));
const NOT_REWRITTEN = pipeline.NOT_REWRITTEN_NOTICE;
const WINDOWS_LOCAL_DATA = "C:\\Users\\person\\AppData\\Local";
const FOLDER_1 = rewriteFolder(HOME, 1);
const FOLDER_2 = rewriteFolder(HOME, 2);

/**
 * Stand-in host that records every program the mod starts. The folder step hands out a new folder
 * name each time, like the real one. `cli` decides how a translator CLI answers; `makeFolder` can
 * replace the folder step to make it fail. The History line of a launch is written through the
 * same host, with programs of its own, so the tests ask for the rewrite's steps by name.
 */
function installHost({ platform = "linux", cli = null, makeFolder = null } = {}) {
  const calls = [];
  const launches = [];
  const toasts = [];
  let made = 0;
  const newFolder = (bin) =>
    bin === "powershell" ? rewriteFolder(WINDOWS_LOCAL_DATA, ++made, "\\") : rewriteFolder(HOME, ++made);

  globalThis[HOST_KEY] = {
    home: HOME,
    appHome: "/srv/sandbox/app",
    platform,
    run: (name, args) => void launches.push({ name, args }),
    notify: (toast) => toasts.push(toast),
    ...rememberedFiles(),
    async exec(bin, args = [], opts = {}) {
      calls.push({ bin, args, opts });
      if (makesFolder({ bin, args })) {
        return makeFolder ? makeFolder() : { code: 0, stdout: `${newFolder(bin)}\n`, stderr: "" };
      }
      if (Object.values(CLI_BINS).includes(bin)) {
        if (cli) return cli(bin);
        return { code: 0, stdout: JSON.stringify({ structured_output: REWRITE }), stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    },
  };

  const of = (bins) => calls.filter((c) => bins.includes(c.bin));
  return {
    calls,
    launches,
    toasts,
    made: () => calls.filter(makesFolder),
    removed: () => calls.filter(removesFolder).map((c) => c.args[c.args.length - 1]),
    cliRuns: () => of(Object.values(CLI_BINS)),
    folderSteps: () => calls.filter((c) => makesFolder(c) || removesFolder(c)),
    /** Everything the rewrite step can start: a folder made or removed, and any agent's CLI. */
    rewriteSteps: () =>
      calls.filter(
        (c) => makesFolder(c) || removesFolder(c) || [...Object.values(CLI_BINS), ...TWO_MORE_BINS].includes(c.bin),
      ),
  };
}

function makeJob(signedIn, extra = {}) {
  return {
    rawPrompt: MESSY_PROMPT,
    launchMode: "translate",
    translatorEffort: "medium",
    jevEnabled: false,
    jevAvailable: false,
    spaceId: "space-1",
    spaceName: "storefront",
    folder: PROJECT,
    createNewSpace: false,
    overrideHarness: "auto",
    overrideModel: "auto",
    overrideEffort: "auto",
    focusOnLaunch: true,
    yolo: false,
    availableHarnesses: ALL_FOUR_INSTALLED,
    authMap: Object.fromEntries(
      Object.keys(CLI_BINS).map((id) => [id, { status: signedIn.includes(id) ? "ready" : "signed_out" }]),
    ),
    attachments: [],
    hasImages: false,
    ...extra,
  };
}

const dispatch = (job) => triage.executeDispatch(job, () => {}, { sleep: () => new Promise(() => {}) });
const insideProject = (dir) => typeof dir === "string" && (dir === PROJECT || dir.startsWith(`${PROJECT}/`));

for (const [id, bin] of Object.entries(TRANSLATOR_BINS)) {
  test(`the ${bin} rewrite starts in a fresh empty folder, never in the person's project`, async () => {
    const host = installHost();

    const res = await dispatch(makeJob([id]));

    const runs = host.cliRuns();
    assert.equal(runs.length, 1);
    assert.equal(runs[0].bin, bin);
    assert.equal(runs[0].opts.cwd, FOLDER_1, "the CLI must start in the folder made for it");
    for (const call of host.calls) {
      assert.equal(insideProject(call.opts.cwd), false, `${call.bin} was started inside the project`);
    }

    assert.equal(res.usedRewrite, true);
    assert.deepEqual(host.removed(), [FOLDER_1]);
    // The session the person asked for still opens in their project. Only the rewrite moved.
    assert.equal(host.launches.length, 1);
    assert.equal(host.launches[0].args.folder, PROJECT);
  });
}

// RT-28, RT-29, RT-33. Started with the flags this mod gave it, Antigravity ran the hooks and tool
// servers of a repository its start folder sat inside, wrote files when the text asked it to, and
// kept the text in a saved conversation. Its CLI has no flag against any of the three. Codex has
// not been run that way while signed in, and an unproven CLI does not get the person's text.
for (const [name, id, slot, label] of NEVER_REWRITES) {
  test(`${name} is skipped for the rewrite: the next signed-in CLI does it`, async () => {
    const host = installHost();

    const res = await dispatch(makeJob([id, "pi"]));

    assert.deepEqual(
      host.cliRuns().map((c) => c.bin),
      ["pi"],
    );
    assert.equal(res.usedRewrite, true);
  });

  test(`with only ${name} signed in there is no rewrite: nothing is started and the text launches as typed`, async () => {
    const host = installHost();

    const res = await dispatch(makeJob([id]));

    assert.deepEqual(host.cliRuns(), []);
    assert.deepEqual(host.made(), []);
    assert.equal(res.usedRewrite, false);
    assert.equal(host.launches.length, 1);
    assert.equal(res.finalPrompt.includes(MESSY_PROMPT), true);
  });

  test(`a Translator slot that names ${name} means no rewrite, not another company's model`, async () => {
    const host = installHost();

    const res = await dispatch(makeJob(Object.keys(CLI_BINS), { slots: { translator: slot } }));

    assert.deepEqual(host.cliRuns(), []);
    assert.equal(res.usedRewrite, false);
    assert.equal(host.launches.length, 1);
    assert.equal(res.finalPrompt.includes(MESSY_PROMPT), true);
    assert.equal(res.finalPrompt.includes(NOT_REWRITTEN), true);
    assert.equal(host.toasts[0].level, "warning");
    assert.equal(
      host.toasts[0].body.includes(
        `Not rewritten (sent as typed): ${label} is not used for the rewrite step: in Settings, choose Claude Code or Pi for the rewrite`,
      ),
      true,
    );
    // RT-35. The advice is for the person. The launched agent reads the prompt and must not find
    // an instruction about settings in it.
    assert.equal(/Settings|is not used for the rewrite/.test(res.finalPrompt), false);
  });
}

// A launch request is data: it travels from the dialog to the corner runner and can have been
// written by an older copy of this mod, in which every one of these CLIs was marked as able to rewrite.
const MARKED_BY_AN_OLDER_VERSION = ALL_FOUR_INSTALLED.map((h) => ({ ...h, supportsPrintRewrite: true }));
for (const [name, id, slot] of NEVER_REWRITES) {
  test(`a request that still marks ${name} as able to rewrite does not get it started`, async () => {
    const host = installHost();

    const res = await dispatch(makeJob([id], { availableHarnesses: MARKED_BY_AN_OLDER_VERSION }));

    assert.deepEqual(host.cliRuns(), []);
    assert.equal(res.usedRewrite, false);
    assert.equal(res.finalPrompt.includes(MESSY_PROMPT), true);
  });

  test(`a request that marks ${name} as able to rewrite and names it in the Translator slot starts no CLI at all`, async () => {
    const host = installHost();

    const res = await dispatch(
      makeJob(Object.keys(CLI_BINS), { availableHarnesses: MARKED_BY_AN_OLDER_VERSION, slots: { translator: slot } }),
    );

    assert.deepEqual(host.cliRuns(), []);
    assert.equal(res.usedRewrite, false);
    assert.equal(res.finalPrompt.includes(MESSY_PROMPT), true);
  });
}

test("with Antigravity and Codex both signed in and nothing else, there is still no rewrite", async () => {
  const host = installHost();

  const res = await dispatch(makeJob(["antigravity", "codex"]));

  assert.deepEqual(host.rewriteSteps(), []);
  assert.equal(res.usedRewrite, false);
  assert.equal(res.finalPrompt.includes(MESSY_PROMPT), true);
});

// RT-04. The rewrite hands the typed text to a company's model. The person picks that company:
// by the agent they picked, or by the CLI they named in Settings. Nothing else stands in.
const WITH_TWO_MORE = catalog.resolveAvailableHarnesses([
  ...Object.entries(CLI_BINS).map(([id, bin]) => ({ key: id, name: id, run: [bin], installed: true })),
  { key: "opencode", name: "OpenCode", run: [TWO_MORE_BINS[0]], installed: true },
  { key: "houseagent", name: "House Agent", run: [TWO_MORE_BINS[1]], installed: true },
]);
const ALL_SIGNED_IN = Object.fromEntries(WITH_TWO_MORE.map((h) => [h.id, { status: "ready" }]));
const pickedJob = (overrideHarness, extra = {}) =>
  makeJob([], { availableHarnesses: WITH_TWO_MORE, authMap: ALL_SIGNED_IN, overrideHarness, ...extra });
const FAILS = () => ({ code: 1, stdout: "", stderr: "the service is having a bad day" });
const launchedProgram = (host) => host.launches[0].args.argv[0];

for (const [picked, bin, other] of [
  ["claude", "claude", "Pi"],
  ["pi", "pi", "Claude Code"],
]) {
  test(`picked agent ${bin}: its own CLI does the rewrite`, async () => {
    const host = installHost();

    const res = await dispatch(pickedJob(picked));

    assert.deepEqual(
      host.cliRuns().map((c) => c.bin),
      [bin],
    );
    assert.equal(res.usedRewrite, true);
  });

  test(`picked agent ${bin} fails at the rewrite: ${other} does not stand in, and the text launches as typed`, async () => {
    const host = installHost({ cli: FAILS });

    const res = await dispatch(pickedJob(picked));

    assert.deepEqual(
      host.cliRuns().map((c) => c.bin),
      [bin],
    );
    assert.equal(res.usedRewrite, false);
    assert.equal(res.finalPrompt.includes(MESSY_PROMPT), true);
    assert.equal(host.toasts[0].level, "warning");
    assert.equal(
      reasonIn(host.toasts[0]),
      "the service is having a bad day",
      "the person named this CLI: nothing to point to",
    );
    assert.equal(launchedProgram(host), bin);
  });
}

test("a picked model names its agent: a Pi model with the agent left on Auto means Pi does the rewrite", async () => {
  const host = installHost({ cli: FAILS });

  await dispatch(pickedJob("auto", { overrideModel: "pi-default" }));

  assert.deepEqual(
    host.cliRuns().map((c) => c.bin),
    ["pi"],
  );
});

// D36. One company per rewrite. On Auto the first signed-in CLI does it, and its failure does not
// hand the same text to a second company: the text launches as typed, and the toast says where
// the person can name the other.
const PICK_PI = 'To use Pi instead, choose it under "Who does the rewrite" in Settings';
const reasonIn = (toast) => toast.body.split("Not rewritten (sent as typed): ")[1];

for (const [how, cli, said] of [
  ["fails", FAILS, "the service is having a bad day"],
  [
    "runs out of time",
    () => Promise.reject(new Error("claude took longer than 75 s and was stopped")),
    "the rewrite ran out of time (claude did not answer)",
  ],
  ["answers with no brief", () => ({ code: 0, stdout: "{}", stderr: "" }), "claude returned no rewrite"],
  ["cannot be started", () => Promise.reject(new Error("spawn claude ENOENT")), "spawn claude ENOENT"],
]) {
  test(`agent on Auto: the first CLI ${how}, no other is started, and the toast says where to pick one`, async () => {
    const host = installHost({ cli });

    const res = await dispatch(pickedJob("auto"));

    assert.deepEqual(
      host.cliRuns().map((c) => c.bin),
      ["claude"],
    );
    assert.equal(res.usedRewrite, false);
    assert.equal(host.launches.length, 1);
    assert.equal(res.finalPrompt.includes(MESSY_PROMPT), true);
    assert.equal(res.finalPrompt.includes(NOT_REWRITTEN), true);
    assert.equal(res.finalPrompt.includes("Settings"), false, "what to do is for the person, not for the agent");
    assert.equal(host.toasts[0].level, "warning");
    assert.equal(reasonIn(host.toasts[0]), `${said}. ${PICK_PI}`);
  });
}

test("agent on Auto: a long reason is cut, and where to pick the other is kept whole", async () => {
  const host = installHost({
    cli: () => ({ code: 1, stdout: "", stderr: "the service is having a bad day ".repeat(40) }),
  });

  await dispatch(pickedJob("auto"));

  const reason = reasonIn(host.toasts[0]);
  assert.equal(reason.length, 200);
  assert.equal(reason.startsWith("the service is having a bad day the service"), true);
  assert.equal(reason.endsWith(`… ${PICK_PI}`), true);
});

test("agent on Auto with one CLI signed in: its failure points nowhere, there is no other to pick", async () => {
  const host = installHost({ cli: FAILS });

  await dispatch(makeJob(["claude"]));

  assert.equal(reasonIn(host.toasts[0]), "the service is having a bad day");
});

test("agent on Auto: the first signed-in CLI on the list is the one, not the first on the list", async () => {
  const host = installHost({ cli: FAILS });

  await dispatch(makeJob(["pi", "codex"]));

  assert.deepEqual(
    host.cliRuns().map((c) => c.bin),
    ["pi"],
  );
  assert.equal(reasonIn(host.toasts[0]), "the service is having a bad day");
});

for (const [picked, label, program] of [
  ["antigravity", "Gemini (Antigravity)", "agy"],
  ["codex", "Codex", "codex"],
  ["opencode", "OpenCode", "opencode"],
  ["houseagent", "House Agent", "houseagent"],
]) {
  test(`picked agent ${label}, nothing chosen in Settings: no CLI is started and the toast says why and what to do`, async () => {
    const host = installHost();

    const res = await dispatch(pickedJob(picked));

    assert.deepEqual(host.rewriteSteps(), []);
    assert.equal(res.usedRewrite, false);
    assert.equal(launchedProgram(host), program);
    assert.equal(res.finalPrompt.includes(MESSY_PROMPT), true);
    assert.equal(res.finalPrompt.includes(NOT_REWRITTEN), true);
    assert.equal(/Settings|cannot do the rewrite/.test(res.finalPrompt), false);
    assert.equal(host.toasts[0].level, "warning");
    assert.equal(
      host.toasts[0].body.includes(
        `Not rewritten (sent as typed): ${label} cannot do the rewrite: in Settings, choose Claude Code or Pi for the rewrite`,
      ),
      true,
    );
  });

  for (const [slot, bin] of [
    ["claude:opus", "claude"],
    ["pi:pi-default", "pi"],
  ]) {
    test(`picked agent ${label}, ${bin} chosen in Settings: ${bin} does the rewrite and ${label} is launched with it`, async () => {
      const host = installHost();

      const res = await dispatch(pickedJob(picked, { slots: { translator: slot } }));

      assert.deepEqual(
        host.cliRuns().map((c) => c.bin),
        [bin],
      );
      assert.equal(res.usedRewrite, true);
      assert.equal(launchedProgram(host), program);
      assert.equal(res.finalPrompt.includes(REWRITE.rewritten_prompt), true);
    });
  }
}

test("the CLI chosen in Settings fails at the rewrite: no other CLI stands in", async () => {
  const host = installHost({ cli: FAILS });

  const res = await dispatch(pickedJob("auto", { slots: { translator: "pi:pi-default" } }));

  assert.deepEqual(
    host.cliRuns().map((c) => c.bin),
    ["pi"],
  );
  assert.equal(res.usedRewrite, false);
});

test("the CLI chosen in Settings is signed out: no CLI is started and the toast says so", async () => {
  const host = installHost();

  const res = await dispatch(
    pickedJob("claude", {
      slots: { translator: "pi:pi-default" },
      authMap: { ...ALL_SIGNED_IN, pi: { status: "signed_out" } },
    }),
  );

  assert.deepEqual(host.rewriteSteps(), []);
  assert.equal(res.usedRewrite, false);
  assert.equal(
    host.toasts[0].body.includes(
      "Not rewritten (sent as typed): Pi is chosen for the rewrite but is not signed in: sign in to it, or choose another in Settings",
    ),
    true,
  );
});

test("the picked agent is signed out: no CLI is started, not even another one that is signed in", async () => {
  const host = installHost();

  const res = await dispatch(pickedJob("claude", { authMap: { ...ALL_SIGNED_IN, claude: { status: "signed_out" } } }));

  assert.deepEqual(host.rewriteSteps(), []);
  assert.equal(res.usedRewrite, false);
  assert.equal(
    host.toasts[0].body.includes(
      "Not rewritten (sent as typed): Claude Code is not signed in: sign in to it to get a rewrite",
    ),
    true,
  );
});

test("every agent is signed out: no CLI is started for a rewrite that cannot work", async () => {
  const host = installHost();

  const res = await dispatch(makeJob([]));

  assert.deepEqual(host.rewriteSteps(), []);
  assert.equal(res.usedRewrite, false);
  assert.equal(host.launches.length, 1);
  assert.equal(
    host.toasts[0].body.includes("Not rewritten (sent as typed): The rewrite needs Claude Code or Pi, signed in"),
    true,
  );
});

// The plan for the rewrite is made in one module and carried out in another. The one that starts
// the CLI checks the list again, so a plan that is wrong still cannot start a CLI that is not on it.
for (const [planned, started, cli = null] of [
  [["antigravity", "codex", "pi"], ["pi"]],
  [["antigravity", "codex"], []],
  // D36: a plan that names two listed CLIs still hands the text to one, whatever becomes of it.
  [["pi", "claude"], ["pi"], FAILS],
  [["antigravity", "pi", "claude"], ["pi"], FAILS],
]) {
  test(`a plan that names ${planned.join(", ")} for the rewrite starts ${started.join(", ") || "no CLI"}${cli ? ", and no other when it fails" : ""}`, async () => {
    const wrongPlan = copyModBesideHost(HOST_KEY, {
      "discovery-core.real.js": fs.readFileSync(path.join(modDir(), "discovery-core.js"), "utf8"),
      "discovery-core.js": [
        'export * from "./discovery-core.real.js";',
        `export const resolveTranslatorSpec = () => (${JSON.stringify({ harness: planned[0], model: null, effort: "medium", pinned: false, candidates: planned })});`,
      ].join("\n"),
    });
    try {
      const host = installHost({ cli });

      const res = await (await wrongPlan.importCopy("triage.js")).executeDispatch(
        makeJob(Object.keys(CLI_BINS)),
        () => {},
        {
          sleep: () => new Promise(() => {}),
        },
      );

      assert.deepEqual(
        host.cliRuns().map((c) => c.bin),
        started,
      );
      assert.equal(res.usedRewrite, started.length > 0 && !cli);
      if (started.length === 0) {
        assert.equal(
          host.toasts[0].body.includes("Not rewritten (sent as typed): The rewrite needs Claude Code or Pi, signed in"),
          true,
        );
      }
    } finally {
      wrongPlan.remove();
    }
  });
}

// RT-34. With nothing installed that may rewrite, the list of installed agents that may is empty,
// and an empty list used to mean "offer every model the mod knows".
for (const installed of [["antigravity"], ["codex"], ["antigravity", "codex"], ["antigravity", "codex", "opencode"]]) {
  test(`with only ${installed.join(" and ")} installed, Settings offers Auto and nothing else for the Translator slot`, async () => {
    const discovery = await importMod("discovery-core.js");
    const availableHarnesses = catalog.resolveAvailableHarnesses(
      installed.map((id) => ({ key: id, name: id, run: [id === "antigravity" ? "agy" : id], installed: true })),
    );

    assert.deepEqual(
      discovery.slotChoices("translator", { availableHarnesses }).map((choice) => choice.value),
      ["auto"],
    );
    // The other slots are about who is launched, and still offer what is installed.
    const deep = discovery.slotChoices("deep", { availableHarnesses }).filter((choice) => choice.value !== "auto");
    assert.equal(deep.length > 0, true);
    assert.equal(
      deep.every((choice) => installed.includes(choice.harness)),
      true,
    );
  });
}

test("before any agent is known to be installed, the Translator slot offers Claude Code and Pi models only", async () => {
  const discovery = await importMod("discovery-core.js");

  const offered = discovery
    .slotChoices("translator", { availableHarnesses: [] })
    .filter((choice) => choice.value !== "auto");

  assert.deepEqual([...new Set(offered.map((choice) => choice.harness))].sort(), ["claude", "pi"]);
});

test("Settings offers only Claude Code and Pi models for the Translator slot", async () => {
  const discovery = await importMod("discovery-core.js");

  const offered = discovery
    .slotChoices("translator", { availableHarnesses: ALL_FOUR_INSTALLED })
    .map((choice) => choice.value);

  for (const [name, id] of NEVER_REWRITES) {
    assert.equal(
      offered.some((value) => value.startsWith(`${id}:`)),
      false,
      `${name} models are offered`,
    );
  }
  for (const id of Object.keys(TRANSLATOR_BINS)) {
    assert.equal(
      offered.some((value) => value.startsWith(`${id}:`)),
      true,
      `${id} models are still offered`,
    );
  }
});

test("on another machine the folder is made, used and removed on that machine", async () => {
  const host = installHost();

  const res = await dispatch(makeJob(["claude"], { machine: "buildbox" }));

  assert.equal(res.usedRewrite, true);
  const [made] = host.made();
  const [run] = host.cliRuns();
  assert.deepEqual([made.bin, made.args, made.opts.on], ["sh", catalog.rewriteFolderCommand().args, "buildbox"]);
  assert.deepEqual([run.opts.on, run.opts.cwd], ["buildbox", FOLDER_1]);
  const removal = host.calls.find((c) => c.bin === "rmdir");
  assert.deepEqual([removal.args, removal.opts.on], [[FOLDER_1], "buildbox"]);
});

test("on Windows the folder comes from PowerShell and is removed by PowerShell, by its name alone", async () => {
  const host = installHost({ platform: "windows" });

  const res = await dispatch(makeJob(["claude"]));

  assert.equal(res.usedRewrite, true);
  assert.deepEqual(
    host.made().map((c) => c.bin),
    ["powershell"],
  );
  const made = rewriteFolder(WINDOWS_LOCAL_DATA, 1, "\\");
  assert.deepEqual(host.made()[0].args, catalog.rewriteFolderCommand({ windows: true }).args);
  assert.equal(host.cliRuns()[0].opts.cwd, made);
  // cmd reads "&" and "%" in an argument as its own, and an account's name may hold either.
  assert.equal(
    host.calls.some((c) => c.bin === "cmd"),
    false,
  );
  assert.deepEqual(host.removed().length, 1);
  const [script] = host.removed();
  assert.deepEqual(host.calls.at(-1).args, catalog.rewriteFolderRemoval(made, { windows: true }).args);
  assert.equal(script.endsWith(`[IO.Directory]::Delete((Join-Path $b '${made.split("\\").at(-1)}'))`), true);
  assert.equal(script.includes("person"), false, "nothing of the account's folder is in the command");
});

for (const [label, makeFolder] of [
  ["the program is missing", () => Promise.reject(new Error("sh: not installed"))],
  ["it exits with an error", () => ({ code: 1, stdout: "", stderr: "mktemp: failed" })],
  ["it exits with an error but still prints a path", () => ({ code: 1, stdout: `${FOLDER_1}\n`, stderr: "" })],
  [
    "it prints something that is not an absolute path",
    () => ({ code: 0, stdout: `${REWRITE_BASE_NAME}/rewrite.000000000001\n`, stderr: "" }),
  ],
  ["it prints more than one line", () => ({ code: 0, stdout: `${FOLDER_1}\n${FOLDER_2}\n`, stderr: "" })],
  ["it prints nothing", () => ({ code: 0, stdout: "", stderr: "" })],
]) {
  test(`no empty folder, no rewrite: when ${label}, no CLI runs and the text launches as typed`, async () => {
    const host = installHost({ makeFolder });

    const res = await dispatch(makeJob(["claude", "pi"]));

    assert.equal(host.cliRuns().length, 0, "a translator CLI ran without its own folder");
    assert.equal(host.made().length, 1, "the next CLI needs the same folder, so one failure ends the attempt");
    assert.equal(res.usedRewrite, false);
    assert.equal(host.launches.length, 1);
    assert.equal(res.finalPrompt.includes(NOT_REWRITTEN), true);
    assert.equal(res.finalPrompt.includes(MESSY_PROMPT), true);
    assert.equal(host.toasts[0].level, "warning");
    assert.equal(
      host.toasts[0].body.includes(
        "Not rewritten (sent as typed): could not make an empty folder to run the rewrite in",
      ),
      true,
      "the person is told the rewrite was skipped, and why",
    );
  });
}

// RT-30, D32. What the folder step prints is believed only if it is exactly one folder of this run
// inside the private base under this computer's home. The check reads the path as text.
const BASE = `${HOME}/${REWRITE_BASE_NAME}`;
const LEAF = "rewrite.000000000001";
const WINDOWS_PROJECT = "C:\\Work\\Downloaded-Repo";
for (const [label, printed, extra] of [
  ["the root", "/"],
  ["the person's home", HOME],
  ["the base itself", BASE],
  ["the picked project", PROJECT],
  ["a temp folder, as before", "/srv/sandbox/tmp/tmp.rewrite"],
  ["a folder of the right name in the shared temp folder", `/tmp/${REWRITE_BASE_NAME}/${LEAF}`],
  ["a folder of the right name inside the picked project", `${PROJECT}/${REWRITE_BASE_NAME}/${LEAF}`],
  ["a folder of the right name in somebody else's home", `/srv/sandbox/somebody-else/${REWRITE_BASE_NAME}/${LEAF}`],
  [
    "a folder of the right name inside a project that sits in the home",
    `${HOME}/downloads/repo/${REWRITE_BASE_NAME}/${LEAF}`,
    { folder: `${HOME}/downloads/repo` },
  ],
  ["a base at the top of the disk", `/${REWRITE_BASE_NAME}/${LEAF}`],
  ["a path that climbs with ..", `${HOME}/x/../${REWRITE_BASE_NAME}/${LEAF}`],
  ["a path that climbs out of the base with ..", `${BASE}/../${REWRITE_BASE_NAME}/${LEAF}`],
  ["a path with a . part", `${HOME}/./${REWRITE_BASE_NAME}/${LEAF}`],
  ["a base under another name", `${HOME}/.cache/${LEAF}`],
  ["a base whose name only starts the same", `${BASE}-old/${LEAF}`],
  ["a folder below the new folder", `${BASE}/${LEAF}/deeper`],
  ["a folder whose name is too short", `${BASE}/rewrite.00000000001`],
  ["a folder whose name is too long", `${BASE}/rewrite.0000000000001`],
  ["a folder whose name has another character in it", `${BASE}/rewrite.00000-000001`],
  ["a folder under another name", `${BASE}/tmp.000000000001`],
  ["the right path with a space after it", `${BASE}/${LEAF} `],
  ["the right path with a space before it", ` ${BASE}/${LEAF}`],
  ["a drive root on Windows", "C:\\", { platform: "windows" }],
  ["a base at the top of a drive on Windows", `C:\\${REWRITE_BASE_NAME}\\${LEAF}`, { platform: "windows" }],
  [
    "a network share on Windows",
    `\\\\fileserver\\homes\\person\\${REWRITE_BASE_NAME}\\${LEAF}`,
    { platform: "windows" },
  ],
  [
    "a path that climbs with .. on Windows",
    `${WINDOWS_LOCAL_DATA}\\..\\${REWRITE_BASE_NAME}\\${LEAF}`,
    { platform: "windows" },
  ],
  [
    "inside the picked project on Windows, as before",
    "c:\\work\\downloaded-repo\\tmp",
    { platform: "windows", folder: WINDOWS_PROJECT },
  ],
]) {
  test(`a folder answer that is ${label} is refused: no CLI runs and nothing is removed`, async () => {
    const host = installHost({
      platform: extra?.platform,
      makeFolder: () => ({ code: 0, stdout: `${printed}\n`, stderr: "" }),
    });

    const res = await dispatch(makeJob(["claude"], extra?.folder ? { folder: extra.folder } : {}));

    assert.equal(host.cliRuns().length, 0);
    assert.deepEqual(host.removed(), [], "rmdir must never be pointed at a folder this run did not make");
    assert.equal(res.usedRewrite, false);
    assert.equal(host.launches.length, 1);
    assert.equal(
      host.toasts[0].body.endsWith(
        "Not rewritten (sent as typed): could not make an empty folder to run the rewrite in",
      ),
      true,
    );
  });
}

for (const [label, home, job] of [
  ["a home with spaces in its path", "/srv/sand box/per son"],
  ["a home with two dots inside a name", "/srv/sandbox/a..b"],
  ["a home the host writes with a slash at the end", `${HOME}/`],
  ["the home folder itself picked as the project", HOME, { folder: HOME }],
  ["a folder above the home picked as the project", HOME, { folder: "/srv" }],
  ["the shared temp folder picked as the project", HOME, { folder: "/tmp" }],
]) {
  test(`with ${label}, the folder in the private base is used`, async () => {
    const made = rewriteFolder(home.replace(/\/$/, ""), 1);
    const host = installHost({ makeFolder: () => ({ code: 0, stdout: `${made}\n`, stderr: "" }) });
    globalThis[HOST_KEY].home = home;

    const res = await dispatch(makeJob(["claude"], job));

    assert.equal(host.cliRuns()[0].opts.cwd, made);
    assert.deepEqual(host.removed(), [made]);
    assert.equal(res.usedRewrite, true);
  });
}

test("a home the account database writes with a slash at the end still gives a folder that is used", async () => {
  const made = `${HOME}//${REWRITE_BASE_NAME}/${LEAF}`;
  const host = installHost({ makeFolder: () => ({ code: 0, stdout: `${made}\n`, stderr: "" }) });

  const res = await dispatch(makeJob(["claude"]));

  assert.equal(host.cliRuns()[0].opts.cwd, made);
  assert.equal(res.usedRewrite, true);
});

// Another machine has its own home, and only that machine knows it.
test("on another machine the folder is believed under that machine's own home", async () => {
  const made = rewriteFolder("/srv/remote/builder", 1);
  const host = installHost({ makeFolder: () => ({ code: 0, stdout: `${made}\n`, stderr: "" }) });

  const res = await dispatch(makeJob(["claude"], { machine: "buildbox" }));

  assert.deepEqual([host.cliRuns()[0].opts.on, host.cliRuns()[0].opts.cwd], ["buildbox", made]);
  assert.equal(res.usedRewrite, true);
});

for (const [label, printed] of [
  ["a base at the top of the disk", `/${REWRITE_BASE_NAME}/${LEAF}`],
  ["a path that climbs with ..", `/srv/remote/builder/../${REWRITE_BASE_NAME}/${LEAF}`],
  ["a temp folder", "/tmp/tmp.rewrite"],
]) {
  test(`on another machine a folder answer that is ${label} is refused`, async () => {
    const host = installHost({ makeFolder: () => ({ code: 0, stdout: `${printed}\n`, stderr: "" }) });

    const res = await dispatch(makeJob(["claude"], { machine: "buildbox" }));

    assert.deepEqual(host.cliRuns(), []);
    assert.deepEqual(host.removed(), []);
    assert.equal(res.usedRewrite, false);
  });
}

// What the folder step found wrong is said in the toast, with what to do about it.
for (const [label, makeFolder, reason] of [
  [
    "the account has no home of its own",
    () => ({ code: catalog.REWRITE_FOLDER_NO_HOME, stdout: "", stderr: "" }),
    "this account's home folder is missing, or other accounts can write to it",
  ],
  [
    "the base is a link or somebody else's",
    () => ({ code: catalog.REWRITE_FOLDER_BASE_NOT_PRIVATE, stdout: "", stderr: "" }),
    `${REWRITE_BASE_NAME} in your home folder is not a private folder of this account: move it away and launch again`,
  ],
  [
    "a slow home does not answer in time",
    () => Promise.reject(new Error("sh took longer than 5 s and was stopped")),
    "making the folder for the rewrite took longer than 5 s",
  ],
]) {
  test(`when ${label}, there is no rewrite and the toast says why`, async () => {
    const host = installHost({ makeFolder });

    const res = await dispatch(makeJob(["claude", "pi"]));

    assert.deepEqual(host.cliRuns(), []);
    assert.equal(host.made().length, 1);
    assert.equal(res.usedRewrite, false);
    assert.equal(res.finalPrompt.includes(NOT_REWRITTEN), true);
    assert.equal(res.finalPrompt.includes(reason), false, "the reason is for the person, not for the launched agent");
    assert.equal(host.toasts[0].level, "warning");
    assert.equal(host.toasts[0].body.endsWith(`Not rewritten (sent as typed): ${reason}`), true, host.toasts[0].body);
  });
}

test("the command that makes the folder is the same fixed text whatever was typed, picked or named", async () => {
  const hostile = '$(touch /srv/sandbox/pwned); `id` "; rm -rf ~ #';
  const host = installHost();

  await dispatch(
    makeJob(["claude"], {
      rawPrompt: `${MESSY_PROMPT} ${hostile}`,
      folder: `/srv/${hostile}`,
      spaceName: hostile,
      newSpaceName: hostile,
    }),
  );

  assert.deepEqual(
    host.made().map((c) => [c.bin, c.args]),
    [["sh", catalog.rewriteFolderCommand().args]],
  );
  assert.equal(host.made()[0].opts.cwd, undefined, "the folder step is not started in the project either");
});

test("from a Windows computer, a rewrite on another machine uses that machine's sh and rmdir", async () => {
  const host = installHost({ platform: "windows" });

  const res = await dispatch(makeJob(["claude"], { machine: "buildbox" }));

  assert.equal(res.usedRewrite, true);
  assert.deepEqual(
    host.folderSteps().map((c) => [c.bin, c.opts.on]),
    [
      ["sh", "buildbox"],
      ["rmdir", "buildbox"],
    ],
  );
});

for (const platform of ["linux", "windows"]) {
  test(`making and removing the folder each give up after 5 seconds (${platform})`, async () => {
    const host = installHost({ platform });

    await dispatch(makeJob(["claude"]));

    const steps = host.folderSteps();
    assert.equal(steps.length, 2);
    for (const step of steps) assert.equal(step.opts.timeout, 5000, `${step.bin} may wait ${step.opts.timeout} ms`);
  });
}

for (const [label, cli] of [
  ["exits with an error", () => ({ code: 1, stdout: "", stderr: "model overloaded" })],
  ["times out", () => Promise.reject(new Error("timed out after 65000 ms"))],
  ["returns nothing usable", () => ({ code: 0, stdout: "{}", stderr: "" })],
]) {
  test(`the folder is removed when the CLI ${label}`, async () => {
    const host = installHost({ cli });

    const res = await dispatch(makeJob(["claude"]));

    assert.equal(res.usedRewrite, false);
    assert.deepEqual(host.removed(), [FOLDER_1]);
    assert.equal(host.launches.length, 1);
  });
}

// Claude Code learned --safe-mode in 2.1.169. An older one rejects the flag and exits before it
// reads anything from any folder.
const TOO_OLD = { code: 1, stdout: "", stderr: "error: unknown option '--safe-mode'" };

test("a Claude Code too old for --safe-mode gets no rewrite: the text launches as typed and says so", async () => {
  const host = installHost({ cli: () => TOO_OLD });

  const res = await dispatch(makeJob(["claude"]));

  assert.equal(res.usedRewrite, false);
  assert.equal(host.launches.length, 1);
  assert.equal(res.finalPrompt.includes(NOT_REWRITTEN), true);
  assert.equal(res.finalPrompt.includes(MESSY_PROMPT), true);
  assert.equal(host.toasts[0].level, "warning");
  // RT-31. The reason says what to do, in words: the CLI's own error line would not.
  assert.equal(
    host.toasts[0].body.endsWith(
      "Not rewritten (sent as typed): Claude Code does not know an option the rewrite step needs: update Claude Code",
    ),
    true,
  );
  assert.deepEqual(host.removed(), [FOLDER_1]);
});

// Programs word a refused option in more than one way, and in either case of letters. Each
// wording gets the same advice.
test("a refused option is recognised in each wording a program gives it", async () => {
  for (const said of [
    "error: unknown argument: --safe-mode",
    "Unrecognized option '--setting-sources'",
    "error: unexpected argument '--safe-mode' found",
  ]) {
    const host = installHost({ cli: () => ({ code: 1, stdout: "", stderr: said }) });

    const res = await dispatch(makeJob(["claude"]));

    assert.equal(res.usedRewrite, false, said);
    assert.equal(
      host.toasts[0].body.endsWith(
        "Not rewritten (sent as typed): Claude Code does not know an option the rewrite step needs: update Claude Code",
      ),
      true,
      said,
    );
  }
});

test("a CLI that fails for any other reason keeps its own words as the reason", async () => {
  const host = installHost({
    cli: () => ({ code: 1, stdout: "", stderr: "Not signed in: run the sign-in command first" }),
  });

  const res = await dispatch(makeJob(["claude"]));

  assert.equal(res.usedRewrite, false);
  assert.equal(
    host.toasts[0].body.endsWith("Not rewritten (sent as typed): Not signed in: run the sign-in command first"),
    true,
  );
});

// RT-31. One more way the rewrite cannot happen. It launches the text as typed and says so in a
// warning toast, never in silence.
test("a host that cannot say where the home folder is means no rewrite, and the toast says so", async () => {
  const host = installHost();
  Object.defineProperty(globalThis[HOST_KEY], "home", {
    get() {
      throw new Error("home folder unknown");
    },
  });

  const res = await dispatch(makeJob(["claude", "pi"]));

  assert.deepEqual(host.cliRuns(), []);
  assert.equal(res.usedRewrite, false);
  assert.equal(host.launches.length, 1);
  assert.equal(res.finalPrompt.includes(MESSY_PROMPT), true);
  assert.equal(host.toasts[0].level, "warning");
  assert.equal(
    host.toasts[0].body.endsWith("Not rewritten (sent as typed): could not make an empty folder to run the rewrite in"),
    true,
  );
});

for (const home of ["", null, undefined]) {
  test(`a host whose home folder is ${JSON.stringify(home) ?? "undefined"} means no rewrite, and no folder is made anywhere`, async () => {
    const host = installHost();
    globalThis[HOST_KEY].home = home;

    const res = await dispatch(makeJob(["claude", "pi"]));

    assert.deepEqual(host.rewriteSteps(), []);
    assert.equal(res.usedRewrite, false);
    assert.equal(
      host.toasts[0].body.endsWith(
        "Not rewritten (sent as typed): could not make an empty folder to run the rewrite in",
      ),
      true,
    );
  });
}

test("when the CLI fails, its one folder is removed and no second folder is made", async () => {
  const host = installHost({ cli: () => TOO_OLD });

  const res = await dispatch(makeJob(["claude", "pi"]));

  assert.equal(res.usedRewrite, false);
  assert.deepEqual(
    host.cliRuns().map((c) => [c.bin, c.opts.cwd]),
    [["claude", FOLDER_1]],
  );
  assert.equal(host.made().length, 1);
  assert.deepEqual(host.removed(), [FOLDER_1]);
});

test("the pipeline hands the translator no folder at all, for the draft and for the revision", async () => {
  const seen = [];
  const res = await pipeline.runLaunchPipeline(
    {
      rawPrompt: "Rethink and implement streaming CSV export with formula-injection protection and unit tests",
      launchMode: "jev_qa",
      jevAvailable: true,
      folder: PROJECT,
      spaceName: "storefront",
    },
    {
      queryRoutingJev: async () => ({
        latencyMs: 1,
        answers: {
          needs_prompt_translation: { noul: 0.88 },
          scope_size: { score: 1.8 },
          reasoning_depth: { score: 1.5 },
          is_technical_task: { noul: 0.95 },
        },
      }),
      // One flagged check is enough to send the draft back for a revision.
      queryInterrogationJev: async () => ({
        latencyMs: 1,
        answers: {
          drops_user_details: { noul: 0.91 },
          contradicts_user_intent: { noul: 0.02 },
          blurs_inferred_with_stated: { noul: 0.1 },
          invents_unverified_facts_or_paths: { noul: 0.04 },
          invents_unasked_requirements: { noul: 0.08 },
          disproportionately_bloated: { noul: 0.1 },
          has_scope_drift: { noul: 0.05 },
          leaves_assumptions_unchallenged: { noul: 0.1 },
          misses_critical_edge_cases: { noul: 0.12 },
          reads_like_rigid_checklist: { noul: 0.1 },
          intent_depth: { score: 2.8 },
          clarity_score: { score: 2.9 },
          verifiability_score: { score: 2.7 },
        },
      }),
      callTranslator: async (args) => {
        seen.push(args);
        return { ok: true, provider: "claude", structured: { ...REWRITE, title: `Draft ${seen.length}` } };
      },
    },
  );

  assert.equal(res.usedRewrite, true);
  assert.deepEqual(
    seen.map((args) => args.stage),
    ["draft", "revision"],
  );
  for (const args of seen) {
    assert.equal("cwd" in args, false);
    assert.equal(JSON.stringify(args).includes(PROJECT), false, "the project folder reached the translator");
  }
});

test("Claude Code is told to leave a folder's settings, hooks and instruction files unread, and keeps the sign-in", () => {
  const { args } = catalog.buildTranslatorCommand("claude", {
    systemPrompt: "sys",
    payload: "--help",
    model: catalog.modelById("opus"),
    effort: "medium",
    schema: '{"type":"object"}',
  });
  const flags = args.slice(0, args.indexOf("--"));

  assert.equal(flags.includes("--safe-mode"), true);
  assert.equal(flags[flags.indexOf("--setting-sources") + 1], "user");
  // --bare would also keep a folder's files out, but it never reads the saved sign-in.
  assert.equal(flags.includes("--bare"), false);
});
