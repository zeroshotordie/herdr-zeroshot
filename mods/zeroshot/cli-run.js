// The command line's work (D106 to D110): one prompt in, one agent started or one note saved, one
// answer out. cli.mjs starts it. What is decided here is only what the window leaves to the person
// looking at it: settings, sign-in, quota, routing, the rewrite, places, saving and History are
// the window's own modules, run on the host in cli-host.mjs.
//
// Nobody sees a plan before it starts and nobody can press Undo, so a run of this never learns,
// never starts a second agent after a doubtful first answer, and moves to a place that the text
// only mentions when it was told it may.

import {
  absolutePath,
  collectWarnings,
  home,
  knownAgents,
  pathKind,
  realPath,
  refreshSpaces,
  runHerdrDo,
  window as win,
} from "herdr";
import { DISPLAY_NAME } from "./brand.js";
import {
  buildLaunchCommand,
  cleanLabel,
  harnessById,
  modelById,
  normalizeLaunchMode,
  resolveAvailableHarnesses,
} from "./catalog.js";
import {
  buildHerdrDoArgs,
  CLI_EXIT,
  CLI_USAGE,
  expandHome,
  formatCliOutput,
  locateTerminalInSpaces,
  parseCliArgs,
  parseHerdrDoResult,
  resolveCliTarget,
} from "./cli-core.js";
import { appendBuiltInNote, loadConfigWithState, loadLearned, notesFilesDir, notesPath, pastedDir } from "./config.js";
import {
  effectiveRewriteImages,
  learningState,
  quotaAutoSwitchEffective,
  rewriteImagesAllowedFor,
  yesMayCount,
} from "./config-core.js";
import { anySystemOneConfigured, resolveDecisionChain } from "./decision-core.js";
import { filterRoutableHarnesses, probeAgentsAndModels, resolveTranslatorSpec } from "./discovery.js";
import { appendRoutingHistory } from "./history.js";
import {
  decideRouteFromJev,
  detectDecisionProviders,
  queryDecisionInterrogation,
  queryDecisionPlaceDestination,
  queryDecisionRouting,
} from "./jev.js";
import { freezeLearned } from "./jev-core.js";
import {
  checkLearnedHome,
  dayStamp,
  emptyLearned,
  jobKind,
  mergeLiveOpenSpaces,
  placeLabel,
  usablePlaces,
} from "./learn-core.js";
import { confirmPlace, plainFileState, resolveRealPaths } from "./learn-shell.js";
import { decidePlace, extractPlaceCandidates, indexPlaces } from "./place-core.js";
import { freezeQuotaVerdict, probeAgentQuotas, readEvaluatedQuotas } from "./quota.js";
import { checkTranslatorQuotaLimit } from "./quota-core.js";
import { placeSurfacesToSend, rewriteImagePaths, uniqueTabTitle } from "./rewrite-core.js";
import { runLaunchPipeline, shouldTranslatePrompt, toastReason } from "./rewrite-pipeline.js";
import { extractLocalSignals, readTypedSettings, routeLocally } from "./router-local.js";
import { preservePastedAttachments, removePreservedAttachments, runSaveCommand } from "./save.js";
import { buildSaveExecSpec, formatBuiltInNote, hasLaunchableText } from "./save-core.js";
import {
  cloudRoutingAllowed,
  hasLaunchableDraft,
  learnedForRouting,
  matchLaunchedTab,
  targetForPlace,
} from "./submit-core.js";
import { settledWithin } from "./time-core.js";
import { invokeTranslator } from "./triage.js";
import { MOD_VERSION } from "./version.js";

/**
 * @typedef {import("./cli-core.js").CliOptions} CliOptions
 * @typedef {import("./cli-core.js").CliResult} CliResult
 * @typedef {import("./cli-core.js").CliTarget} CliTarget
 * @typedef {import("./cli-core.js").OpenSpace} OpenSpace
 * @typedef {import("./config-core.js").Config} Config
 * @typedef {import("./learn-core.js").LearnedPlace} LearnedPlace
 * @typedef {import("./place-core.js").Place} Place
 * @typedef {import("./place-core.js").PlaceCandidate} PlaceCandidate
 * @typedef {import("./quota-core.js").AgentQuotaState} AgentQuotaState
 * @typedef {import("./time-core.js").HostSleep} HostSleep
 */
/**
 * What a run is given from outside.
 * @typedef {object} CliIo
 * @property {string} cwd
 * @property {string | null} [stdinText] null when standard input was not read
 * @property {string | null} [stdinError] why standard input was not taken
 * @property {HostSleep} sleep
 */
/**
 * What one run carries from step to step.
 * @typedef {object} CliRun
 * @property {CliOptions} opts
 * @property {string} prompt
 * @property {boolean} imageOnly nothing was typed that an agent could act on: the pictures are it (D113)
 * @property {string} cwd
 * @property {HostSleep} sleep
 * @property {Config} config
 * @property {boolean} damaged the settings file could not be read
 * @property {string[]} warnings
 * @property {number} endsAt when --timeout is over
 * @property {boolean} committed the one thing that cannot be taken back has begun
 * @property {boolean} stopped the time was over before that
 * @property {{ saveMode: string, target: string } | null} saving where --save puts the text, once known
 */
/** @typedef {{ path: string, name: string, isImage: boolean }} CliAttachment */

const IMAGE_NAME = /\.(png|jpe?g|webp|gif|heic|heif|svg|bmp|tiff?)$/i;
const REAL_PATH_WAIT_MS = 2000;
const HISTORY_WAIT_MS = 2000;
// What the rewrite leaves of --timeout for opening the tab.
const LAUNCH_RESERVE_MS = 3000;
const LAUNCH_WAIT_MIN_MS = 5000;
const LAUNCH_WAIT_MAX_MS = 30000;
// `herdr-app ls` may answer a moment before the new tab is on its list.
const SESSION_LOOKS = 4;
const SESSION_LOOK_GAP_MS = 150;
const NO_TEXT_FOR_MACHINE =
  "On a paired machine a prompt needs text: from here nobody can see whether the attached file is a picture.";
// Stands in for the text when a save command is only looked at. It is never saved or handed on.
const NO_TEXT = "nothing typed";

/**
 * @param {number} exitCode
 * @param {string} message
 */
const stop = (exitCode, message) => Object.assign(new Error(message), { exitCode });
/** @param {string} message why nothing was done */
const refused = (message) => stop(CLI_EXIT.REFUSED, message);
/** @param {string} message */
const failed = (message) => stop(CLI_EXIT.RUNTIME, message);

/**
 * The window's lines about a save, without what they say of its editor.
 * @param {string | undefined} text
 */
const withoutEditor = (text) =>
  String(text || "The text could not be saved.")
    .replace(" (kept in the editor)", "")
    .replace(" Your draft is kept.", "");

/** @param {string} path */
const quoted = (path) => JSON.stringify(path);

// ---- Files ----

/**
 * The files of --attach, as whole paths: the agent starts in another folder than this command.
 * @param {string[]} given
 * @param {string} cwd
 * @param {string | null} machine the paired machine the agent starts on. Its files are not looked
 *   at from here, so their paths have to be whole already.
 * @returns {Promise<CliAttachment[]>}
 */
async function attachmentsFrom(given, cwd, machine = null) {
  /** @type {CliAttachment[]} */
  const files = [];
  for (const typed of given) {
    if (machine && !/^(?:\/|[a-z]:[\\/])/i.test(typed)) {
      throw refused(`On a paired machine --attach needs the whole path, and ${quoted(typed)} is not one.`);
    }
    const path = machine ? typed : absolutePath(cwd, typed);
    if (!machine && (await pathKind(path)) !== "file") throw refused(`There is no file ${quoted(path)} to attach.`);
    const name = path.split(/[\\/]/).at(-1) || path;
    files.push({ path, name, isImage: IMAGE_NAME.test(name) });
  }
  return files;
}

/** @param {string} folder */
async function mustBeFolder(folder) {
  if ((await pathKind(folder)) !== "folder") throw refused(`There is no folder ${quoted(folder)}.`);
}

// ---- Saving without launching ----

/**
 * --save: the text goes to the notes file or to the person's own save command, and nowhere else.
 * Nothing is sent, rewritten, measured, learned or written to History (D105).
 * @param {CliRun} run
 */
async function saveText(run) {
  const { opts, prompt, imageOnly, cwd, sleep, config, warnings } = run;
  if (run.damaged) {
    throw refused("Your settings file could not be read, so it is not known where to save. Nothing was saved.");
  }
  if (config.saveCommandInvalid) {
    throw refused("The save command in Settings cannot be used: set it again there. Nothing was saved.");
  }
  const machine = { home: home(), platform: win().platform };
  const spec = buildSaveExecSpec(config.saveCommand, imageOnly ? NO_TEXT : prompt, machine);
  if (!spec.ok) throw refused(withoutEditor(spec.error));
  const target = spec.mode === "notes" ? notesPath() : spec.program;
  run.saving = { saveMode: spec.mode, target };
  if (imageOnly && spec.mode === "command") {
    throw refused("The save command is given text only, and there is no text. Nothing was saved.");
  }
  const attachments = await attachmentsFrom(opts.attach, cwd);
  const report = { action: "save", dryRun: opts.dryRun, ...run.saving };
  if (opts.machine) warnings.push("The text is saved on this computer: --machine is for a launch.");

  if (spec.mode === "notes") {
    const draft = noteOf(prompt, attachments);
    if (!draft.ok) throw refused(withoutEditor(draft.error));
  } else if (attachments.length > 0) {
    warnings.push("The save command is given the text only, without the attachments.");
  }
  if (opts.dryRun) return { ...report, saved: false };

  commit(run);
  const problem =
    spec.mode === "notes"
      ? await saveNote(prompt, attachments, sleep)
      : (await runSaveCommand({ bin: spec.bin, args: spec.args, program: spec.program }, { sleep })).error;
  if (problem) throw failed(withoutEditor(problem));
  return { ...report, saved: true, savedTo: target };
}

/**
 * One note as it stands in the notes file. Without text, the list of the files is the note: it looks
 * as it does below a text.
 * @param {string} text
 * @param {{ path: string }[]} attachments
 */
function noteOf(text, attachments) {
  if (hasLaunchableText(text)) return formatBuiltInNote(text, { attachments });
  const files = attachments.map(({ path }) => `- ${path.replace(/[\0\r\n]+/g, " ")}`);
  const list = ["Attachments:", ...files].join("\n");
  return formatBuiltInNote(text ? `${text}\n\n${list}` : list);
}

/**
 * @param {string} text
 * @param {CliAttachment[]} attachments
 * @param {HostSleep} sleep
 * @returns {Promise<string | null>} what went wrong
 */
async function saveNote(text, attachments, sleep) {
  /** @param {string} path */
  const plainFile = (path) => plainFileState(path, sleep);
  const notesFilesDirPath = notesFilesDir();
  const kept = await preservePastedAttachments(attachments, {
    pastedDirPath: pastedDir(),
    notesFilesDirPath,
    plainFile,
  });
  if (!kept.ok) return kept.error;
  const note = noteOf(text, kept.attachments);
  const saved = note.ok ? await appendBuiltInNote(note.block, { plainFile, sleep }) : note;
  if (saved.ok) return null;
  await removePreservedAttachments(kept.copiedFiles, { notesFilesDirPath });
  return saved.error || "The note could not be saved.";
}

/**
 * From here on the run is not cut short: what it does now cannot be taken back.
 * @param {CliRun} run
 */
function commit(run) {
  if (run.stopped) throw failed("The time was over.");
  run.committed = true;
}

// ---- Where it goes ----

/**
 * The open spaces, each with the real path of its folder when it is on this computer.
 * @param {CliRun} run
 * @returns {Promise<OpenSpace[]>}
 */
async function openSpaces({ opts, sleep, warnings }) {
  const open = await refreshSpaces();
  if (!open.ok) {
    const why = toastReason(open.error);
    if (!opts.dryRun) throw failed(`Herdr did not answer, so nothing was launched: ${why}`);
    warnings.push(`Herdr did not answer, so its open spaces are not known: ${why}`);
  }
  return Promise.all(
    open.spaces.map(async (/** @type {OpenSpace} */ space) => ({
      ...space,
      realFolder: space.machine || !space.folder ? null : await realFolderOf(space.folder, sleep),
    })),
  );
}

/**
 * @param {string} folder
 * @param {HostSleep} sleep
 * @returns {Promise<string | null>} null for one on a drive that does not answer, too
 */
async function realFolderOf(folder, sleep) {
  const found = await settledWithin(realPath(folder), REAL_PATH_WAIT_MS, sleep);
  return typeof found === "string" ? found : null;
}

/**
 * @param {CliRun} run
 * @param {OpenSpace[]} open
 * @returns {Promise<CliTarget>}
 */
async function targetFrom({ opts, cwd, sleep }, open) {
  /** @param {Partial<CliOptions>} cliOpts */
  const resolve = (cliOpts) => resolveCliTarget({ cliOpts, cwd, openSpaces: open, home: home() });
  const { ok, error, target } = resolve(opts);
  if (!ok) throw refused(error);
  if (target.machine) return target;
  if (target.folder) await mustBeFolder(target.folder);
  // A folder given through a link belongs to the space that stands at its real path.
  if (target.createNewSpace && !target.newSpaceName && target.folder) {
    const real = await realFolderOf(target.folder, sleep);
    const there = real && real !== target.folder ? resolve({ folder: real }).target : null;
    if (there?.spaceId) return { ...there, folder: target.folder, targetOrigin: target.targetOrigin };
  }
  return target;
}

// ---- Who does it ----

/**
 * The installed agents on the machine the launch goes to, and who is signed in there.
 * @param {CliRun} run
 * @param {string | null} machine
 */
async function agentsOn({ config }, machine) {
  const where = machine ? ` on ${machine}` : "";
  /** @type {import("./catalog.js").KnownAgent[]} */
  let known;
  try {
    known = await knownAgents({ on: machine });
  } catch (err) {
    throw failed(
      `Could not see which agents are installed${where}: ${toastReason(/** @type {any} */ (err)?.message ?? err)}`,
    );
  }
  const availableHarnesses = resolveAvailableHarnesses(known, { allowEmpty: true });
  if (availableHarnesses.length === 0) throw refused(`No agent is installed${where}.`);
  const { authMap, discoveredModels } = await probeAgentsAndModels(availableHarnesses, { machine });
  const { authBypass } = config;
  if (filterRoutableHarnesses(availableHarnesses, authMap, { authBypass }).allConfirmedSignedOut) {
    throw refused(`Every installed agent${where} is signed out. Sign in to one first.`);
  }
  return { availableHarnesses, authMap, discoveredModels };
}

/** @typedef {Awaited<ReturnType<typeof agentsOn>>} Agents */

/**
 * The agent, model and effort named by flags. A model names its agent, as it does in the window.
 * @param {CliRun} run
 * @param {Agents} agents
 * @returns {{ overrideHarness: string, overrideModel: string, overrideEffort: string }}
 */
function picksFrom({ opts, config, warnings }, { availableHarnesses, authMap, discoveredModels }) {
  const model = modelById(opts.model, config.extraModels, discoveredModels);
  if (!model && opts.model && opts.model.toLowerCase() !== "auto") {
    throw refused(`No model is called ${quoted(opts.model)}.`);
  }
  const agent = opts.agent && opts.agent !== "auto" ? opts.agent : (model?.harness ?? "auto");
  if (agent !== "auto") {
    const { label } = harnessById(agent, availableHarnesses);
    if (!availableHarnesses.some((harness) => harness.id === agent)) throw refused(`${label} is not installed.`);
    if (model && model.harness !== agent) throw refused(`${label} has no model called ${quoted(opts.model)}.`);
    if (!config.authBypass && authMap[agent]?.status === "signed_out") warnings.push(`${label} looks signed out.`);
  }
  return { overrideHarness: agent, overrideModel: model?.id ?? "auto", overrideEffort: opts.effort ?? "auto" };
}

/**
 * The System One providers the person said yes to in Settings and that are ready now.
 * @param {CliRun} run
 */
async function decisionProviders({ config, sleep, warnings }) {
  if (!anySystemOneConfigured(config)) return { providerStatus: null, chain: [] };
  const providerStatus = await detectDecisionProviders({
    checkOllama: config.ollamaEnabled === true,
    consentedOllamaOrigin: config.ollamaEnabled ? config.ollamaOrigin : null,
    configuredOllamaModel: config.ollamaModel,
    sleep,
  }).catch(/** @returns {null} */ () => null);
  const chain = resolveDecisionChain(config, providerStatus);
  if (chain.length === 0)
    warnings.push("No System One provider is ready, so this computer's own rules did the routing.");
  return { providerStatus, chain };
}

// ---- What was learned ----

/**
 * What was learned, read and never written (D108).
 * @param {CliRun} run
 * @param {string | null} machine
 */
async function learnedSoFar({ config, damaged, sleep, warnings }, machine) {
  /** @type {{ state: import("./config-core.js").LearningState, store: import("./learn-core.js").LearnedStore,
   *   real: import("./learn-core.js").RealPaths | null }} */
  const nothing = {
    state: { places: false, habits: false, start: null, why: "off" },
    store: emptyLearned(),
    real: null,
  };
  const asked = config.learnPlaces || config.learnHabits;
  if (machine || damaged || !asked || !yesMayCount(config) || win().platform === "windows") return nothing;
  const real = await resolveRealPaths([], sleep);
  const state = learningState(config, real?.home ?? null, win().platform, { damaged });
  if (!state.places && !state.habits) return nothing;
  const read = await loadLearned((path) => plainFileState(path, sleep));
  // The file holds what another account learned, or whose it is cannot be told.
  if (!checkLearnedHome(read.store, config.learnStamp, real?.home).ok) return nothing;
  if (read.ok) return { state, store: read.store, real };
  // The folders never to use are not known then either, so no place counts.
  warnings.push(`What was learned could not be read (${read.reason}), so it was left out.`);
  return { state: { ...state, places: false }, store: emptyLearned(), real };
}

/** @typedef {Awaited<ReturnType<typeof learnedSoFar>>} Learning */

// ---- The place the text names ----

/**
 * @typedef {object} PlaceReading
 * @property {Place | null} move where the text takes the launch
 * @property {Place | null} suggested a place it may mean; the launch stays
 * @property {PlaceCandidate[]} unjudged the places it names, while nobody has said which is meant
 * @property {(place: Place) => import("./submit-core.js").Target | null} targetFor null when
 *   the launch is there already
 */

/**
 * Which place the text asks to work in. A place it starts with moves the launch, as in the window.
 * One it names anywhere else is a judge's guess, and nobody is there to see the guess, so that
 * moves it only with --auto-place (D88, D110).
 * @param {CliRun} run
 * @param {{ target: CliTarget, open: OpenSpace[], learning: Learning,
 *   providers: Awaited<ReturnType<typeof decisionProviders>> }} known
 * @returns {Promise<PlaceReading>}
 */
async function readPlaces({ opts, prompt, config, sleep }, { target, open, learning, providers }) {
  /** @type {PlaceReading} */
  const none = { move: null, suggested: null, unjudged: [], targetFor: () => null };
  const { state, store, real } = learning;
  if (target.targetOrigin === "hand" || target.machine || !state.places || opts.autoPlace === false) return none;

  const here = open.filter((space) => !space.machine);
  const places = mergeLiveOpenSpaces(
    usablePlaces(store, dayStamp(Date.now()) ?? ""),
    here.map(({ id, realFolder }) => ({ id, realPath: realFolder })),
    { blocked: store.blocked, realPaths: real },
  );
  const index = indexPlaces(places);
  const around = here.find((space) => space.id === target.spaceId)?.realFolder;
  const already = [await realFolderOf(target.folder, sleep), around].filter(Boolean);
  /** @param {Place} place */
  const targetFor = (place) =>
    targetForPlace(/** @type {LearnedPlace} */ (place), { already, spaces: open, places, home: real?.home ?? null });

  const candidates = extractPlaceCandidates(prompt, index).candidates.map((named) => ({
    ...named,
    isCurrent: already.includes(named.place.path),
  }));
  const elsewhere = candidates.some((named) => !named.isCurrent);
  // Only TypeSafe's answers about places were measured.
  const jevReady = providers.chain.some(({ provider }) => provider === "typesafe");
  const said =
    elsewhere && jevReady
      ? await queryDecisionPlaceDestination(prompt, candidates, {
          decisionConfig: config,
          providerStatus: providers.providerStatus,
          sleep,
        }).catch(/** @returns {null} */ () => null)
      : null;
  const verdict = said?.ok ? said : null;

  const leads = decidePlace(prompt, index);
  const leading = leads.action === "move" && !already.includes(leads.place.path) ? leads.place : null;
  if (leading) {
    // As in the window, Jev takes a leading place back only when it is sure it is not meant.
    const meant = verdict?.veto !== true;
    return { ...none, targetFor, move: meant ? leading : null, suggested: meant ? null : leading };
  }
  if (verdict?.action === "move") {
    const may = opts.autoPlace === true;
    return { ...none, targetFor, move: may ? verdict.place : null, suggested: may ? null : verdict.place };
  }
  return { ...none, targetFor, unjudged: verdict || !elsewhere ? [] : candidates };
}

/**
 * The last look at a folder nobody confirmed: it is there, and it is the one that was stored (D56).
 * @param {Place} place
 * @param {HostSleep} sleep
 */
async function mustStillBeThere(place, sleep) {
  const found = await confirmPlace(place.path, sleep);
  if (found === "there") return;
  const name = placeLabel(/** @type {LearnedPlace} */ (place)) || "the place named";
  throw refused(
    found === "gone"
      ? `The folder of ${name} was moved, deleted or replaced. Nothing was launched.`
      : `The folder of ${name} did not answer in time. Nothing was launched.`,
  );
}

/**
 * The target fields of a job that goes to a place the text named.
 * @param {import("./submit-core.js").Target} to
 * @param {OpenSpace[]} open
 * @returns {CliTarget}
 */
function targetAt(to, open) {
  const tabs = open.find((space) => space.id === to.spaceId)?.tabs ?? [];
  return {
    spaceId: to.spaceId,
    spaceName: to.spaceName,
    machine: null,
    folder: to.folder,
    createNewSpace: to.createNewSpace,
    newSpaceName: to.createNewSpace ? to.spaceName : null,
    // No flag chose it, and nothing moves it again.
    targetOrigin: "start",
    existingTabNames: tabs.map((tab) => tab.name).filter(Boolean),
  };
}

/**
 * @param {Place | null} place
 * @returns {import("./cli-core.js").CliPlace | null}
 */
const shownPlace = (place) =>
  place ? { name: placeLabel(/** @type {LearnedPlace} */ (place)), folder: place.path } : null;

// ---- Launching ----

/**
 * The agent, the model, the effort, and the quota they were weighed against, settled once: nothing
 * later in the run moves what quota or a habit chose.
 * @param {CliRun} run
 * @param {object} known
 * @param {Agents} known.agents
 * @param {ReturnType<typeof picksFrom>} known.overrides
 * @param {string | null} known.machine
 * @param {Learning} known.learning
 * @param {any} known.cachedJev
 * @param {{ hasImages: boolean, attachmentCount: number }} known.context
 * @param {import("./discovery-core.js").TranslatorSpec} known.translatorSpec
 */
async function settleRoute(run, { agents, overrides, machine, learning, cachedJev, context, translatorSpec }) {
  const { opts, prompt, config, sleep } = run;
  const { availableHarnesses, authMap, discoveredModels } = agents;
  const kind = jobKind(extractLocalSignals(prompt, context)).id;
  const learned = learnedForRouting(learning.state, learning.store, kind, dayStamp(Date.now()) ?? "");
  const { quotaReservePct: reservePct, extraModels, slots, authBypass } = config;

  /** @param {Map<string, AgentQuotaState>} states */
  const quotaFrom = (states) =>
    states.size === 0
      ? null
      : {
          states,
          autoSwitch: quotaAutoSwitchEffective(config),
          paceEffort: config.quotaPaceEffort !== false,
          switchHarness: /** @type {string | null} */ (null),
        };
  const ownModels = /** @type {import("./catalog.js").Model[]} */ (extraModels);
  /** @param {ReturnType<typeof quotaFrom>} quota */
  const route = (quota) => {
    const options = {
      overrides,
      availableHarnesses,
      authMap,
      authBypass,
      extraModels: ownModels,
      discoveredModels,
      slots,
      typed: readTypedSettings(prompt),
      ...(learned ? { learned } : {}),
      ...(quota ? { quota } : {}),
    };
    return cachedJev ? decideRouteFromJev(cachedJev, options) : routeLocally(prompt, { ...context, ...options });
  };

  // With the agent named there is nothing to choose between, so nobody's usage is looked up (D109).
  const measured = !machine && config.quotaEnabled && !opts.noQuota && overrides.overrideHarness === "auto";
  let quota = quotaFrom(
    measured ? (await probeAgentQuotas(availableHarnesses, authMap, { reservePct, sleep })).states : new Map(),
  );
  let plan = route(quota);
  // A weekly limit may hold for one family of models only: read it again for the model chosen.
  if (plan.model?.id && quota?.states.get(plan.harness)?.scopedWindows?.length > 0) {
    const ids = availableHarnesses.map(({ id }) => id);
    const modelByHarness = Object.fromEntries([[plan.harness, plan.model.id]]);
    quota = quotaFrom(readEvaluatedQuotas(ids, { reservePct, modelByHarness }));
    plan = route(quota);
  }

  const translatorLimited = quota
    ? checkTranslatorQuotaLimit({ translatorSpec, slots, quotaStates: quota.states })
    : null;
  return {
    plan,
    learned: learned ? freezeLearned(plan, learned) : null,
    quota: quota ? { ...quota, frozenVerdict: freezeQuotaVerdict(plan, translatorLimited) } : null,
    translatorLimited,
  };
}

/**
 * Plans the launch and, unless it is a dry run, opens the tab.
 * @param {CliRun} run
 */
async function launchText(run) {
  const { opts, prompt, imageOnly, cwd, sleep, config, warnings } = run;
  // What can be refused without asking anybody is refused first.
  if (!opts.space) {
    if (opts.folder && !opts.machine) await mustBeFolder(absolutePath(cwd, expandHome(opts.folder, home())));
    await attachmentsFrom(opts.attach, cwd, opts.machine);
  }
  const open = await openSpaces(run);
  let target = await targetFrom(run, open);
  const { machine } = target;
  // --space can name a space on a paired machine, too.
  if (machine && imageOnly) throw refused(NO_TEXT_FOR_MACHINE);
  const attachments = await attachmentsFrom(opts.attach, cwd, machine);
  if (machine && attachments.length > 0) warnings.push(`The attachments are looked for on ${machine}, not here.`);

  const [agents, providers, learning] = await Promise.all([
    agentsOn(run, machine),
    decisionProviders(run),
    learnedSoFar(run, machine),
  ]);
  const { availableHarnesses, authMap, discoveredModels } = agents;
  const overrides = picksFrom(run, agents);
  const { authBypass, extraModels, slots, translatorEffort } = config;
  const launchMode = normalizeLaunchMode(opts.mode ?? config.defaultLaunchMode);
  const context = { hasImages: attachments.some((file) => file.isImage), attachmentCount: attachments.length };

  // Jev reads the text once, here, and the plan, the rewrite question and the launch all use that.
  const asksJev = providers.chain.length > 0;
  const jevReviews = providers.chain.some(({ provider }) => provider === "typesafe");
  if (launchMode === "jev_qa" && !jevReviews) warnings.push("Jev is not ready, so its review was left out.");
  /** @param {unknown} text @param {any} how */
  const askRouting = (text, how) =>
    queryDecisionRouting(text, {
      ...how,
      decisionConfig: config,
      providerStatus: providers.providerStatus,
      purpose: "launch",
      sleep,
    });
  /** @type {any} */
  let jevProblem = null;
  const [cachedJev, places] = await Promise.all([
    // There is nothing to ask about a draft with no words in it.
    asksJev && !imageOnly
      ? askRouting(prompt, context).catch(
          /** @returns {null} */ (err) => {
            jevProblem = err ?? new Error("no answer");
            return null;
          },
        )
      : null,
    readPlaces(run, { target, open, learning, providers }),
  ]);
  if (jevProblem) warnings.push("System One did not answer, so this computer's own rules did the routing.");

  const translatorSpec = resolveTranslatorSpec({
    availableHarnesses,
    authMap,
    authBypass,
    slots,
    extraModels,
    discoveredModels,
    translatorEffort,
    pickedHarness: overrides.overrideHarness,
  });
  const { plan: planned, ...settled } = await settleRoute(run, {
    agents,
    overrides,
    machine,
    learning,
    cachedJev,
    context,
    translatorSpec,
  });

  let moved = places.move;
  if (moved) {
    await mustStillBeThere(moved, sleep);
    target = targetAt(places.targetFor(moved), open);
  }

  // Whether the pictures go along to the rewrite (D112). The agent is settled by now: nothing read
  // from a picture can change it, so the one asked about here is the one that starts.
  const paths = attachments.map((file) => file.path);
  const imagePaths = rewriteImagePaths(paths);
  const imagesForRewrite =
    imagePaths.length > 0 &&
    rewriteImagesAllowedFor({
      mode: effectiveRewriteImages(config),
      rewriteHarness: translatorSpec.candidates[0] ?? null,
      rewriteModel: translatorSpec.model,
      launchHarness: planned.harness,
      launchModel: planned.model,
      platform: win().platform,
      machine,
    }).allowed;
  if (launchMode === "jev_qa" && jevReviews && imagesForRewrite) {
    warnings.push("The pictures go to the rewrite, so Jev's review was left out.");
  }

  // The rewrite can say which place is meant. Shown pictures it is not asked: those never move a
  // launch. Nor is it paid for a mere suggestion: without --auto-place it is asked only when it
  // runs anyway.
  const rewriter = translatorSpec.candidates.length > 0 && !settled.translatorLimited;
  const gate = { launchMode, cachedJev, ...context, imagesForRewrite };
  const canJudgePlaceWithRewrite =
    rewriter &&
    !imagesForRewrite &&
    (opts.autoPlace === true || shouldTranslatePrompt(prompt, gate).translate) &&
    placeSurfacesToSend(
      prompt,
      places.unjudged.filter((named) => !named.isCurrent),
    ).length > 0;
  const placeCandidates = canJudgePlaceWithRewrite ? places.unjudged : null;
  const rewriteNeeded = shouldTranslatePrompt(prompt, { ...gate, placeCandidates, canJudgePlaceWithRewrite }).translate;
  const rewrites = launchMode !== "raw" && (!opts.dryRun || opts.rewrite);

  const job = {
    ...overrides,
    ...settled,
    rawPrompt: prompt,
    launchMode,
    translatorEffort,
    yolo: config.yolo === true && !opts.noYolo,
    jevEnabled: cloudRoutingAllowed(config),
    jevAvailable: asksJev,
    systemOneOnlyNonJev: asksJev && !jevReviews,
    availableHarnesses,
    authMap,
    authBypass,
    extraModels,
    discoveredModels,
    slots,
    attachments: paths,
    imagesForRewrite,
    imagePaths: imagesForRewrite ? imagePaths : [],
    hasImages: context.hasImages,
    cachedJev,
    machine,
    folder: target.folder,
    existingTabNames: target.existingTabNames,
    targetOrigin: moved ? "auto" : target.targetOrigin,
    placeCandidates,
  };
  const timeLeft = () => run.endsAt - Date.now();
  const isCancelled = () => run.stopped;
  const result = await runLaunchPipeline(job, {
    isCancelled,
    queryRoutingJev: !asksJev ? null : jevProblem ? () => Promise.reject(jevProblem) : askRouting,
    queryInterrogationJev: jevReviews
      ? (/** @type {any} */ payload, /** @type {any} */ { timeoutMs, ...how }) => {
          const ms = Math.min(timeoutMs, timeLeft());
          const asked = queryDecisionInterrogation(payload, {
            ...how,
            decisionConfig: config,
            providerStatus: providers.providerStatus,
            timeoutMs: ms,
            sleep,
          });
          return settledWithin(asked, ms, sleep);
        }
      : null,
    callTranslator: rewrites
      ? (/** @type {any} */ asked) =>
          invokeTranslator(
            { ...asked, timeoutMs: Math.min(asked.timeoutMs, timeLeft() - LAUNCH_RESERVE_MS) },
            { slots, extraModels, discoveredModels, machine, isCancelled, sleep },
          )
      : null,
  });
  if (!result || result.cancelled) throw failed("The time was over.");

  // ---- The place the rewrite chose ----
  let suggested = places.suggested;
  let { tabTitle } = result;
  if (result.judgedPlace && opts.autoPlace === true) {
    const to = places.targetFor(result.judgedPlace);
    if (to) {
      moved = result.judgedPlace;
      target = targetAt(to, open);
      tabTitle = uniqueTabTitle(result.cleanTitle, result.plan.mode, target.existingTabNames);
    }
  } else if (result.judgedPlace) suggested = result.judgedPlace;
  else {
    const judged =
      canJudgePlaceWithRewrite &&
      (result.usedRewrite || result.stages.some(({ stage, status }) => stage === "place_judge" && status === "ok"));
    const named = judged ? [] : places.unjudged.filter((candidate) => !candidate.isCurrent);
    if (named.length === 1) suggested = named[0].place;
  }

  // ---- The command, and what is said of it ----
  const { plan } = result;
  const title = cleanLabel(tabTitle) || DISPLAY_NAME;
  const launch = buildLaunchCommand({
    harness: plan.harness,
    model: plan.model,
    effort: plan.effort,
    title,
    prompt: result.finalPrompt,
    yolo: job.yolo,
    platform: machine ? null : win().platform,
    availableHarnesses,
    extraModels,
    discoveredModels,
  });
  const command = buildHerdrDoArgs({
    job: { ...target, focusOnLaunch: opts.focus },
    tabTitle: title,
    launch,
    platform: win().platform,
  });
  if (!command.ok) throw refused(command.error);

  if (launch.promptTruncated || launch.windowsArgvTruncated) {
    warnings.push("The prompt was too long and its end was cut off. Attach the long part as a file instead.");
  }
  if (opts.effort && opts.effort !== "auto" && launch.effort !== opts.effort) {
    const offered = launch.effort ? `${launch.effort} was used` : "its own setting was used";
    warnings.push(`${launch.model.label} does not take the effort ${opts.effort}: ${offered}.`);
  }
  const unable = translatorSpec.reason ?? settled.translatorLimited?.reason ?? null;
  if (opts.dryRun && rewriteNeeded && !opts.rewrite && !unable) {
    const first = imagesForRewrite ? "sends the attached pictures to the rewrite" : "rewrites this text";
    warnings.push(`A real launch ${first} first. Add --rewrite to see the rewritten prompt.`);
  }
  // The title is made of the prompt's own words, and so is the name of a space nobody named. What a
  // real launch prints ends up in logs, so there both are left out: the ids say where it is.
  const spaceNamedByPrompt = target.createNewSpace && !target.newSpaceName;
  const report = {
    action: opts.dryRun ? "dry-run" : "launch",
    dryRun: opts.dryRun,
    agent: launch.harness,
    model: launch.model.id,
    effort: launch.effort,
    mode: result.launchMode,
    machine,
    folder: target.folder,
    spaceId: target.spaceId,
    spaceName: spaceNamedByPrompt ? (opts.dryRun ? title : null) : target.spaceName,
    tabTitle: opts.dryRun ? title : null,
    place: shownPlace(moved),
    placeSuggestion: shownPlace(suggested),
    rewriteNeeded,
    usedRewrite: result.usedRewrite,
    rewriteFailure: result.rewriteFailure ?? (opts.dryRun && rewriteNeeded ? unable : null),
    quotaSwitchedFrom: plan.quotaSwitchedFrom,
    quotaWarning: plan.quotaWarning,
  };
  if (moved) await mustStillBeThere(moved, sleep);
  if (opts.dryRun) return { ...report, finalPrompt: result.finalPrompt };

  const session = await openSession(run, { command: command.args, target, title });
  const remembered = await settledWithin(
    appendRoutingHistory({
      tier: plan.tier,
      latencyMs: plan.jevMeta?.latencyMs ?? result.totalLatencyMs,
      answers: result.jevResult?.answers ?? null,
      localSignals: plan.signals,
      mode: plan.mode,
      harness: launch.harness,
      model: launch.model.id,
      effort: launch.effort,
      overrides: {
        harness: overrides.overrideHarness,
        model: overrides.overrideModel,
        effort: overrides.overrideEffort,
      },
      extraModels,
    }),
    HISTORY_WAIT_MS,
    sleep,
  );
  if (!(/** @type {any} */ (remembered)?.ok)) warnings.push("This launch was not saved to History.");
  return {
    ...report,
    terminal: session.terminal,
    tabId: session.tabId,
    spaceId: session.spaceId ?? target.spaceId,
    spaceName: spaceNamedByPrompt ? null : session.spaceName || report.spaceName,
  };
}

/**
 * Has Herdr open the tab, once, and finds out which one it is.
 * @param {CliRun} run
 * @param {{ command: string[], target: CliTarget, title: string }} what
 * @returns {Promise<{ terminal: string | null, spaceId: string | null, tabId: string | null, spaceName: string | null }>}
 */
async function openSession(run, { command, target, title }) {
  const before = await refreshSpaces();
  /** @type {OpenSpace[]} */
  const openBefore = before.spaces;
  const beforeSpaces = before.ok ? new Set(openBefore.map((space) => space.id)) : null;
  const beforeTabs = before.ok ? new Set(openBefore.flatMap((space) => (space.tabs ?? []).map((tab) => tab.id))) : null;

  commit(run);
  const timeout = Math.min(LAUNCH_WAIT_MAX_MS, Math.max(LAUNCH_WAIT_MIN_MS, run.endsAt - Date.now()));
  const [, name, payload] = command;
  const ended = await runHerdrDo(name, payload, { timeout });
  // It may have been carried out: asked again, Herdr could start a second agent.
  if (ended.timedOut) throw failed("Timed out waiting for Herdr (the session may have started).");
  const answer = parseHerdrDoResult(ended.stdout, ended.stderr, ended.code);
  if (!answer.ok) throw failed(answer.error);

  for (let look = 0; look < SESSION_LOOKS; look++) {
    if (look > 0) await run.sleep(SESSION_LOOK_GAP_MS);
    const now = await refreshSpaces();
    /** @type {OpenSpace[]} */
    const afterSpaces = now.spaces;
    if (answer.terminal) {
      const at = locateTerminalInSpaces(afterSpaces, answer.terminal);
      if (at) return { ...at, terminal: answer.terminal };
      continue;
    }
    const found = matchLaunchedTab({
      beforeSpaces,
      beforeTabs,
      afterSpaces: afterSpaces.map((space) => ({
        id: space.id,
        tabs: (space.tabs ?? []).map(({ id, name: tabName }) => ({ id, name: tabName })),
      })),
      targetSpaceId: target.spaceId,
      createNewSpace: target.createNewSpace,
      tabTitle: title,
    });
    if (!found) continue;
    const space = afterSpaces.find(({ id }) => id === found.spaceId);
    const terminals = space?.tabs?.find(({ id }) => id === found.tabId)?.terminals ?? [];
    const terminal = terminals.length === 1 ? (terminals[0].terminal ?? null) : null;
    return { terminal, spaceId: found.spaceId, tabId: found.tabId, spaceName: cleanLabel(space?.name) };
  }
  run.warnings.push("The session was opened, and Herdr did not say in which tab.");
  return { terminal: answer.terminal, spaceId: answer.spaceId, tabId: answer.tabId, spaceName: null };
}

// ---- The command ----

/**
 * What was printed by formatCliOutput(), with what only a save has to say.
 * @param {any} result
 * @param {boolean} json
 */
function printed(result, json) {
  const text = formatCliOutput(result, { json });
  if (result.action !== "save") return text;
  const { ok, saved = false, saveMode = null, target = null } = result;
  if (json) {
    const { finalPrompt: _none, ...report } = JSON.parse(text);
    return `${JSON.stringify({ ...report, saved, saveMode, target })}\n`;
  }
  if (saved) return text;
  const shown = text.replace("Dry run: nothing was launched", "Dry run: nothing was saved");
  return ok ? `Would save to: ${target}\n${shown}` : shown;
}

/**
 * Carries out what the options ask for.
 * @param {CliOptions} opts
 * @param {CliIo} io
 * @param {string[]} warnings
 */
async function carryOut(opts, { cwd, stdinText = null, stdinError = null, sleep }, warnings) {
  if (stdinError) throw refused(stdinError);
  // Windows PowerShell puts a mark in front of what it pipes.
  const typed = opts.readStdin || !opts.prompt ? String(stdinText ?? "").replace(/^\ufeff/, "") : opts.prompt;
  const prompt = typed.trim();
  const named = opts.attach.map((path) => ({ path, isImage: IMAGE_NAME.test(path) }));
  if (!hasLaunchableDraft(prompt, named)) {
    const only = named.length > 0 ? " Only a picture can go without text." : "";
    throw refused(`There is no prompt. Give it as text, or pipe it in.${only}`);
  }
  const imageOnly = !hasLaunchableText(prompt);
  if (imageOnly && opts.machine) throw refused(NO_TEXT_FOR_MACHINE);

  const { config, learningBlockedByDamage: damaged } = await loadConfigWithState();
  if (damaged) warnings.push("Your settings file could not be read, so the built-in settings were used.");
  /** @type {CliRun} */
  const run = {
    opts,
    prompt,
    imageOnly,
    cwd,
    sleep,
    config,
    damaged,
    warnings,
    endsAt: Date.now() + opts.timeoutSec * 1000,
    committed: false,
    stopped: false,
    saving: null,
  };
  const timeUp = sleep(opts.timeoutSec * 1000).then(() => {
    if (run.committed) return new Promise(() => {});
    run.stopped = true;
    throw failed(`Not ready within ${opts.timeoutSec} seconds. Nothing was ${opts.save ? "saved" : "launched"}.`);
  });
  return Promise.race([opts.save ? saveText(run) : launchText(run), timeUp]).catch((err) => {
    // A script reads where the text was to go from a save that failed, too.
    throw Object.assign(err, run.saving);
  });
}

/**
 * Runs one command line. Never throws.
 * @param {string[]} argv the arguments after the script's own name
 * @param {CliIo} io
 * @returns {Promise<{ exitCode: number, stdout: string, stderr: string, result: any }>} `result` is
 *   null where only a text was asked for
 */
export async function runCli(argv, io) {
  const parsed = parseCliArgs(argv);
  const { opts } = parsed;
  /** @param {string} stdout @returns {{ exitCode: number, stdout: string, stderr: string, result: any }} */
  const say = (stdout) => ({ exitCode: CLI_EXIT.OK, stdout, stderr: "", result: null });
  if (opts?.help) return say(CLI_USAGE);
  if (opts?.version) return say(`${MOD_VERSION}\n`);

  const end = argv.indexOf("--");
  const head = end === -1 ? argv : argv.slice(0, end);
  // Of a command line that could not be read, this much is still told from a prompt.
  const json = opts?.json ?? head.includes("--json");
  const save = opts?.save ?? head.includes("--save");
  const dryRun = opts?.dryRun ?? head.includes("--dry-run");
  /** @type {string[]} */
  const warnings = [];
  collectWarnings(warnings);
  /** @type {any} */
  let result;
  try {
    if (!parsed.ok) throw refused(parsed.error);
    const done = await carryOut(opts, io, warnings);
    result = { ok: true, exitCode: CLI_EXIT.OK, .../** @type {object} */ (done), warnings };
  } catch (caught) {
    const err = /** @type {any} */ (caught);
    const error = Number.isInteger(err?.exitCode) ? err.message : toastReason(err?.message ?? err);
    const action = save ? "save" : dryRun ? "dry-run" : "launch";
    const { exitCode = CLI_EXIT.RUNTIME, saveMode = null, target = null } = err ?? {};
    result = { ok: false, exitCode, error, action, dryRun, warnings };
    if (save) Object.assign(result, { saved: false, saveMode, target });
  } finally {
    collectWarnings(null);
  }
  const text = printed(result, json);
  const { exitCode } = result;
  // In JSON the answer is always in one place. As plain text an error is kept out of what is piped on.
  return json || result.ok
    ? { exitCode, stdout: text, stderr: "", result }
    : { exitCode, stdout: "", stderr: text, result };
}
