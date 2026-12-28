// A launch the rewrite step moves after Enter, through the whole dispatch step on a stand-in host.
// The folder is checked first and a doubt ends the launch (D56). Then the person is shown where the
// work is going and can stop it or stay. What launches is one consistent job: space, folder, title.
// Every launch also reports what was open just before, which is all Undo has to go by.
import assert from "node:assert/strict";
import test from "node:test";
import { copyModBesideHost, importMod, isRewriteFolderStep, rememberedFiles, rewriteFolder } from "./helpers.mjs";

const HOST_KEY = "__placeMoveLaunchTestHost";
const { importCopy, remove } = copyModBesideHost(HOST_KEY);
test.after(remove);

const triage = await importCopy("triage.js");
const catalog = await importMod("catalog.js");
const core = await importMod("rewrite-core.js");
const { matchLaunchedTab, targetForPlace } = await importMod("submit-core.js");

const HOME = "/srv/sandbox/person";
const HARBOR = { path: "/srv/sandbox/harbor", name: "harbor", nicknames: [] };
const KESTREL = { path: "/srv/sandbox/kestrel", name: "kestrel", nicknames: [] };
const TITLE = "Split the importer";
const MESSY =
  "hey so the importer in kestrel is kind of a mess and i think we should maybe split it up somehow and also there are no tests at all which worries me a bit, can you sort it out";
const AGENTS = catalog.resolveAvailableHarnesses([{ key: "claude", name: "claude", run: ["claude"], installed: true }]);
const openNow = () => [
  { id: "space-harbor", name: "harbor", folder: HARBOR.path, active: true, tabs: [{ id: "t1", name: TITLE }] },
  { id: "space-kestrel", name: "kestrel", folder: KESTREL.path, tabs: [{ id: "t2", name: TITLE }] },
];

/** Dispatches one job. `log` is the order of everything the launch did that a person could notice. */
async function dispatch({ job = {}, opts = {}, open = openNow(), judged = "kestrel", onRun = () => {} } = {}) {
  const seen = { log: [], launches: [], toasts: [], launched: [], commands: [] };
  globalThis[HOST_KEY] = {
    home: HOME,
    appHome: "/srv/sandbox/app",
    platform: "linux",
    spaces: () => open,
    run: (name, args) => {
      seen.log.push(name);
      seen.launches.push({ name, args });
      onRun(name, args);
    },
    notify: (toast) => void seen.toasts.push(toast),
    ...rememberedFiles(),
    async exec(bin, args = []) {
      if (isRewriteFolderStep(bin, args)) return { code: 0, stdout: `${rewriteFolder(HOME)}\n`, stderr: "" };
      if (bin !== "claude") return { code: 0, stdout: "", stderr: "" };
      seen.commands.push(args);
      const brief = { title: TITLE, rewritten_prompt: "Split it.", workstreams: [], destination_place: judged };
      return { code: 0, stdout: JSON.stringify({ structured_output: brief }), stderr: "" };
    },
  };
  const res = await triage.executeDispatch(
    {
      id: `job-${Math.random()}`,
      rawPrompt: MESSY,
      launchMode: "translate",
      spaceId: "space-harbor",
      spaceName: "harbor",
      folder: HARBOR.path,
      createNewSpace: false,
      targetOrigin: "start",
      existingTabNames: [TITLE],
      placeCandidates: [{ surface: "kestrel", place: KESTREL, isCurrent: false }],
      availableHarnesses: AGENTS,
      authMap: { claude: { status: "ready" } },
      ...job,
    },
    () => {},
    {
      confirmPlace: async (path) => {
        seen.log.push(`check ${path}`);
        return "there";
      },
      onPreviewPostEnterMove: async (shown) => {
        seen.log.push("preview");
        seen.shown = shown;
        return "proceed";
      },
      resolveTargetForPlace: (place) => targetForPlace(place, { spaces: open }),
      onLaunched: (launched) => {
        seen.log.push("launched");
        seen.launched.push(launched);
      },
      ...opts,
    },
  );
  return { res, seen };
}

const AT_KESTREL = { space: "space-kestrel", folder: KESTREL.path, name: `${TITLE} (2)` };
const AT_HARBOR = { space: "space-harbor", folder: HARBOR.path, name: `${TITLE} (2)` };
const where = ({ args }) => ({ space: args.space, folder: args.folder, name: args.name });

test("the folder is checked, then shown for two seconds, then the work opens there", async () => {
  const { res, seen } = await dispatch();
  assert.deepEqual(seen.log, [`check ${KESTREL.path}`, "preview", "tab.new", "launched"]);
  assert.deepEqual(seen.shown, { place: KESTREL, fromName: "harbor", ms: 2000 });
  assert.deepEqual(where(seen.launches[0]), AT_KESTREL);
  assert.match(seen.toasts[0].body, / in kestrel /);
  const { finalJob } = res;
  assert.deepEqual(
    [finalJob.spaceId, finalJob.spaceName, finalJob.folder, finalJob.createNewSpace, finalJob.targetOrigin],
    ["space-kestrel", "kestrel", KESTREL.path, false, "auto"],
  );
  assert.deepEqual([finalJob.placeRealPath, finalJob.newSpaceName], [KESTREL.path, undefined]);
  assert.equal(res.tabTitle, `${TITLE} (2)`);
  assert.equal(seen.commands[0][seen.commands[0].indexOf("--json-schema") + 1], core.REWRITE_SCHEMA_WITH_PLACE);
  assert.ok(!JSON.stringify(seen.commands).includes(KESTREL.path), "the rewriting agent is told no path");
});

test("the title is made for the space the work opens in, not for the one it left", async () => {
  const open = openNow();
  open[1].tabs = [{ id: "t2", name: "Something else" }];
  const { res, seen } = await dispatch({ open });
  assert.deepEqual([seen.launches[0].args.name, res.tabTitle], [TITLE, TITLE]);
});

test("a place with no open space gets a new one, under its own name", async () => {
  const { res, seen } = await dispatch({ open: openNow().slice(0, 1) });
  const [{ name, args }] = seen.launches;
  assert.deepEqual([name, args.name, args.tab, args.folder], ["space.new", "kestrel", TITLE, KESTREL.path]);
  assert.deepEqual(
    [res.finalJob.createNewSpace, res.finalJob.spaceId, res.finalJob.newSpaceName, res.finalJob.existingTabNames],
    [true, null, "kestrel", []],
  );
});

test("a folder that is gone, or cannot be checked, ends the launch: nothing opens anywhere (D56)", async () => {
  for (const [confirmPlace, found] of [
    [async () => "gone", "gone"],
    [async () => "unknown", "unknown"],
    [async () => undefined, undefined],
    [() => Promise.reject(new Error("the shell failed")), "unknown"],
  ]) {
    const { res, seen } = await dispatch({ opts: { confirmPlace } });
    assert.deepEqual(res, { cancelled: true, placeMissing: true, place: KESTREL, found });
    assert.deepEqual([seen.log, seen.toasts], [[], []]);
  }
});

test("Stay launches where the person was, with the title made for that space", async () => {
  // An answer that is none of the three is no yes to a folder the person may not have seen.
  const unclear = [
    async () => undefined,
    () => {
      throw new Error("no window for the preview");
    },
  ];
  for (const onPreviewPostEnterMove of [async () => "stay", ...unclear]) {
    const { res, seen } = await dispatch({ opts: { onPreviewPostEnterMove } });
    assert.deepEqual(where(seen.launches[0]), AT_HARBOR);
    assert.deepEqual([res.finalJob.targetOrigin, res.finalJob.spaceId], ["start", "space-harbor"]);
    assert.equal(seen.launched[0].finalJob, res.finalJob);
  }
});

test("a move that cannot be shown is not made: the work opens where the person saw it (D88)", async () => {
  const { seen } = await dispatch({ opts: { onPreviewPostEnterMove: undefined } });
  assert.equal(seen.launches.length, 1);
  assert.deepEqual(where(seen.launches[0]), AT_HARBOR);
});

test("Cancel in the preview launches nothing", async () => {
  const { res, seen } = await dispatch({ opts: { onPreviewPostEnterMove: async () => "cancel" } });
  assert.deepEqual([res, seen.launches, seen.toasts], [{ cancelled: true }, [], []]);
});

test("a launch overtaken while the folder is checked or shown opens nothing", async () => {
  for (const step of ["confirmPlace", "onPreviewPostEnterMove"]) {
    let overtaken = false;
    const previews = [];
    const opts = {
      isCancelled: () => overtaken,
      onPreviewPostEnterMove: async () => {
        previews.push(1);
        return "proceed";
      },
    };
    const settled = { confirmPlace: "there", onPreviewPostEnterMove: "proceed" };
    opts[step] = async () => {
      overtaken = true;
      return settled[step];
    };
    const { res, seen } = await dispatch({ opts });
    assert.deepEqual([res, seen.launches, previews], [{ cancelled: true }, [], []], step);
  }
});

test("a target picked by hand, or settled before Enter, is never moved", async () => {
  for (const targetOrigin of ["hand", "auto"]) {
    const { res, seen } = await dispatch({ job: { targetOrigin } });
    assert.deepEqual(seen.log, ["tab.new", "launched"], targetOrigin);
    assert.deepEqual(where(seen.launches[0]), AT_HARBOR);
    assert.equal(res.judgedPlace, null);
  }
});

test("a place the target is in already is no move, and neither is one with no target", async () => {
  for (const resolveTargetForPlace of [() => null, null]) {
    const { seen } = await dispatch({ opts: { resolveTargetForPlace } });
    assert.ok(!seen.log.includes("preview"));
    assert.deepEqual(where(seen.launches[0]), AT_HARBOR);
  }
});

test("a judge that names no candidate changes nothing", async () => {
  for (const judged of [null, "marigold", KESTREL.path]) {
    const { seen } = await dispatch({ judged });
    assert.deepEqual(seen.log, ["tab.new", "launched"]);
    assert.deepEqual(where(seen.launches[0]), AT_HARBOR);
  }
});

// ---- What a launch reports, for Undo ----

test("a launch reports the job as it launched and what was open just before", async () => {
  const open = openNow();
  // The tab is open the moment the host call returns: it must not be among those from before.
  const onRun = (_name, args) => open[1].tabs.push({ id: "t3", name: args.name });
  const { res, seen } = await dispatch({ open, onRun });
  const [launched] = seen.launched;
  assert.deepEqual(Object.keys(launched).sort(), [
    "beforeSpaces",
    "beforeTabs",
    "finalJob",
    "launch",
    "plan",
    "tabTitle",
  ]);
  assert.deepEqual([...launched.beforeSpaces], ["space-harbor", "space-kestrel"]);
  assert.deepEqual([...launched.beforeTabs], ["t1", "t2"]);
  assert.deepEqual([launched.finalJob, launched.tabTitle], [res.finalJob, res.tabTitle]);
  assert.deepEqual([launched.launch, launched.plan], [res.launch, res.plan]);
  const { finalJob, tabTitle, beforeSpaces, beforeTabs } = launched;
  const found = matchLaunchedTab({
    beforeSpaces,
    beforeTabs,
    afterSpaces: open,
    targetSpaceId: finalJob.spaceId,
    createNewSpace: finalJob.createNewSpace,
    tabTitle,
  });
  assert.deepEqual(found, { tabId: "t3", spaceId: "space-kestrel", wasNewSpace: false });
});

test("a plain launch reports the job it was given", async () => {
  const { res, seen } = await dispatch({ job: { placeCandidates: undefined, launchMode: "raw" } });
  assert.deepEqual(seen.log, ["tab.new", "launched"]);
  assert.equal(seen.launched[0].finalJob, res.finalJob);
  assert.equal(res.finalJob.folder, HARBOR.path);
  assert.ok(seen.launched[0].beforeTabs instanceof Set);
});

test("when Herdr cannot say what is open the launch goes ahead, and nothing counts as new", async () => {
  const fails = () => {
    throw new Error("not connected");
  };
  for (const getSpaces of [fails, () => null, null]) {
    const { seen } = await dispatch({ job: { launchMode: "raw" }, opts: { getSpaces } });
    assert.equal(seen.launches.length, 1);
    const { beforeSpaces, beforeTabs, tabTitle } = seen.launched[0];
    assert.deepEqual([beforeSpaces, beforeTabs], [null, null]);
    const afterSpaces = [{ id: "space-harbor", tabs: [{ id: "t1", name: tabTitle }] }];
    const asked = { beforeSpaces, beforeTabs, afterSpaces, targetSpaceId: "space-harbor", tabTitle };
    assert.equal(matchLaunchedTab({ ...asked, createNewSpace: false }), null);
  }
});
