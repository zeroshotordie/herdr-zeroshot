// The dialog's decisions, kept apart from its drawing code so tests can load them (zero "herdr"
// imports). main.js asks these questions and acts on the answers; it holds no rule of its own.

import { DISPLAY_NAME } from "./brand.js";
import { cleanLabel, normalizeLaunchMode } from "./catalog.js";
import { LEARN_START_BUILTIN } from "./config-core.js";
import { activeHabit, HABIT_PARTS, habitStatus, LEARN_LIMITS, nameKey, placeLabel, placeStatus } from "./learn-core.js";
import { SCRUB_MAX_CHARS } from "./rewrite-core.js";
import { hasLaunchableText } from "./save-core.js";

// Whether there is something to act on is one rule, for a launch and for a save.
export { hasLaunchableText };

/**
 * There is something to launch: text to act on, or a picture to look at (D113). Saving and a save
 * command go by the text alone, so this is a rule of its own.
 * @param {unknown} text
 * @param {unknown} [attachments] as the dialog keeps them
 * @returns {boolean}
 */
export function hasLaunchableDraft(text, attachments) {
  if (hasLaunchableText(text)) return true;
  return (
    Array.isArray(attachments) &&
    attachments.some((file) => file?.isImage === true && typeof file.path === "string" && file.path.trim() !== "")
  );
}

/** @param {any} draft */
const draftPaths = (draft) =>
  (Array.isArray(draft?.attachments) ? draft.attachments : []).map((/** @type {any} */ file) =>
    String((typeof file === "string" ? file : file?.path) ?? ""),
  );

/**
 * Two drafts are the same one: the same text, blanks around it aside, and the same files in the
 * same order. By the text alone, any two drafts that are only pictures would pass for one.
 * @param {{ text?: unknown, attachments?: unknown } | null | undefined} a files as paths or as the
 *   dialog keeps them; no draft counts as an empty one
 * @param {{ text?: unknown, attachments?: unknown } | null | undefined} b
 * @returns {boolean}
 */
export function sameDraft(a, b) {
  if (String(a?.text ?? "").trim() !== String(b?.text ?? "").trim()) return false;
  const [one, other] = [draftPaths(a), draftPaths(b)];
  return (
    one.length === other.length &&
    one.every((/** @type {string} */ path, /** @type {number} */ at) => path === other[at])
  );
}

// ---- Cloud routing consent ----
//
// With cloud routing on, the draft goes to TypeSafe on every typing pause, before the person has
// chosen to launch anything. So it runs only after the person turned it on themselves, with the
// line below in front of them. A key found on the machine is never taken as that yes.

export const CLOUD_ROUTING_NOTICE =
  "With Jev on, your draft is sent to TypeSafe as you type, before you launch. Jev also checks the rewrite of a large or unclear task. When your draft names one of your folders, Jev is asked whether you mean to work there: it sees the word you typed, never the folder's path or your other folders. It stays off until you turn it on here.";

export const CLOUDFLARE_ROUTING_NOTICE =
  "With Cloudflare Clef on, your scrubbed draft is sent to Cloudflare Workers AI as you type and on launch for calibrated routing (folder checks and rewrite QA stay on TypeSafe Jev). Workers AI's free daily allowance needs no local memory or GPU. If multiple providers are on, failover may send the same draft to the next enabled provider. Stays off until you turn it on here.";

export const OLLAMA_REQUIREMENTS_NOTE =
  "Minimum hardware: Ollama 0.40.1+, ~11-12 GB disk, and Apple Silicon (16 GB+ memory, 24 GB+ comfortable) or a 12+ GB GPU. CPU-only laptops will time out at 15s (use Cloudflare Workers AI's free daily tier instead). Local Clef Flash handles routing only (folder checks and rewrite QA stay on TypeSafe Jev), takes several seconds per prompt, and may under-rate complex tasks compared to TypeSafe Jev.";

export const QUOTA_AUTOSWITCH_NOTICE =
  "On by default when Agent is Auto: switches to another signed-in agent with measured headroom when the chosen agent hits reserve or limit, shown before launch and undoable after. Locked picks, typed agent words and your rewrite choice are never overridden. Turn off to show a switch button instead.";

/** Said once to someone whose settings come from 1.4.0, beside a "Turn off" link (D104). */
export const QUOTA_MIGRATION_NOTICE = `${DISPLAY_NAME} now switches agents automatically when one hits its quota reserve.`;

/**
 * Plain-English disclosure for Ollama Clef, naming the exact host when non-loopback (P0-2, D100).
 * @param {string | null | undefined} origin
 * @param {boolean} loopback
 * @returns {string}
 */
export function ollamaRoutingNotice(origin, loopback) {
  if (origin && !loopback) {
    return `Your OLLAMA_HOST points off this computer (${origin}). Turning it on sends scrubbed drafts there as you type for calibrated routing. If OLLAMA_HOST later changes, Ollama switches itself off.`;
  }
  return "Runs free on this computer via Ollama (Clef Flash). Drafts stay local (secrets are still blanked) and ZeroShot only calls the exact origin you turn on here. First call may take ~9s while Ollama loads the model.";
}

/**
 * Settings patch for toggling Cloudflare Workers AI Clef.
 * @param {boolean} on
 * @returns {Partial<import("./config-core.js").Config>}
 */
export function cloudflareRoutingPatch(on) {
  return on ? { cloudflareEnabled: true, cloudflareConsent: true } : { cloudflareEnabled: false };
}

/**
 * Settings patch for toggling Ollama Clef Flash, pinning the consented origin (P0-2).
 * @param {boolean} on
 * @param {string | null} origin
 * @returns {Partial<import("./config-core.js").Config>}
 */
export function ollamaRoutingPatch(on, origin) {
  return on && origin ? { ollamaEnabled: true, ollamaOrigin: origin } : { ollamaEnabled: false };
}

/**
 * The two settings behind cloud routing. Callers hand over whatever was read from the settings
 * file, so a field may be missing or of any type: only exactly `true` counts.
 * @typedef {Partial<Pick<import("./config-core.js").Config, "jevEnabled" | "jevConsent">>} CloudRoutingSettings
 */

/**
 * What is known about a TypeSafe key on this machine.
 * @typedef {object} KeyStatus
 * @property {boolean} [checked] true once a key has been looked for
 * @property {boolean} [available] true when one was found
 */

/**
 * The person said yes once and has not paused it since.
 * @param {CloudRoutingSettings | null} config
 * @returns {boolean}
 */
export function cloudRoutingAllowed(config) {
  return config?.jevEnabled === true && config?.jevConsent === true;
}

/**
 * @param {CloudRoutingSettings | null} config
 * @param {KeyStatus | null} keyStatus
 * @returns {boolean}
 */
export function cloudRoutingOn(config, keyStatus) {
  return cloudRoutingAllowed(config) && keyStatus?.available === true;
}

/**
 * The settings change behind the switch: turning it on is the yes, pausing keeps the yes on record.
 * @param {boolean} on
 * @returns {CloudRoutingSettings}
 */
export function cloudRoutingPatch(on) {
  return on ? { jevEnabled: true, jevConsent: true } : { jevEnabled: false };
}

/**
 * A yes with no key behind it has lapsed: the dialog takes it back as soon as it has looked for a
 * key and found none. Left standing, it would send drafts again the day a key turns up, put there
 * for some other tool, with nobody having been asked since.
 * @param {CloudRoutingSettings | null} config
 * @param {KeyStatus | null} keyStatus
 * @returns {boolean}
 */
export function cloudRoutingLapsed(config, keyStatus) {
  return cloudRoutingAllowed(config) && keyStatus?.checked === true && keyStatus.available !== true;
}

// ---- Long text ----
//
// What leaves the machine is scrubbed first, and the scrubber reads a bounded amount of text.
// The person is told before launching, because a request typed under a long paste sits in the
// part that is not read.

/**
 * The line shown under the text once it is longer than what the scrubber reads, else null. It
 * says where the rest goes, not that all of it arrives: the launch step has a limit of its own for
 * what fits in one launch, and says so itself when it cuts.
 * @param {unknown} text what is in the box; anything but a string counts as its text form
 * @returns {string | null}
 */
export function longTextNotice(text) {
  if (String(text ?? "").trim().length <= SCRUB_MAX_CHARS) return null;
  const thousands = Math.floor(SCRUB_MAX_CHARS / 1000);
  return `Long text: only about the first ${thousands},000 characters go to the rewrite step and cloud routing, so put your request first. The rest is sent nowhere but to the agent you start.`;
}

// ---- Launching ----
//
// Every rule that decides whether a press of Enter, the launch button or "Launch Raw Now" starts
// a launch, and whether the answer of an earlier launch still counts.

/**
 * What the dialog knows at a press of Enter or a launch button.
 * @typedef {object} DialogAtPress
 * @property {unknown} text what is in the box
 * @property {unknown} [attachments] the files added to it; left out, only text can be launched
 * @property {boolean} [noAgentsInstalled]
 * @property {boolean} [submitting] a launch is on its way
 * @property {boolean} [saving] the draft is being saved without a launch
 * @property {string | null} [jobId] that launch's id
 * @property {boolean} [rawInFlight] that launch is a raw one
 * @property {string | null} [machine] the machine the launch is for; null for this one
 * @property {string | null} [machineState] null when the target can be reached, else "connecting"
 *   or another word for not reachable
 * @property {boolean} [allSignedOut] no agent is signed in
 */

/**
 * The answer to a press. With `go` true the launch goes ahead under `jobId`. With `go` false it
 * does not: `error` is then the line to show, and null means the press is dropped without a word.
 * One shape for both answers, because this project's checker cannot tell them apart by `go`.
 * @typedef {object} LaunchDecision
 * @property {boolean} go
 * @property {string | null} [jobId]
 * @property {string | null} [error]
 */

/** @type {LaunchDecision} */
const DROPPED = Object.freeze({ go: false, error: null });
/**
 * @param {string} error
 * @returns {LaunchDecision}
 */
const refused = (error) => ({ go: false, error });

/**
 * @param {DialogAtPress} dialog what the dialog knows at the press: `text`, `noAgentsInstalled`, `submitting` (a
 *   launch is on its way), `saving` (a save without a launch is), that launch's `jobId` and whether it is a raw one (`rawInFlight`), `machine` and `machineState` (null when the
 *   target can be reached, else "connecting" or another word for not reachable), `allSignedOut`
 * @param {{ forceRaw?: boolean }} [how] `forceRaw` for "Launch Raw Now"
 * @param {() => string | null} [newJobId] makes the id of a new launch
 * @returns {LaunchDecision} `{ go: true, jobId }`, or `{ go: false, error }` where `error` is the line to show and
 *   null means the press is dropped without a word
 */
export function decideLaunch(dialog, { forceRaw = false } = {}, newJobId = () => null) {
  if (dialog.noAgentsInstalled) return DROPPED;
  // One press does one thing: text that is being saved is not launched as well.
  if (dialog.saving) return DROPPED;
  // One launch per press: Enter again while a launch is on its way does nothing, and neither does
  // "Launch Raw Now" while a raw launch is on its way.
  if (dialog.submitting && (!forceRaw || dialog.rawInFlight)) return DROPPED;
  if (!hasLaunchableDraft(dialog.text, dialog.attachments))
    return refused("Type a task, bug, or idea before launching.");
  if (dialog.machineState) {
    return refused(
      dialog.machineState === "connecting"
        ? `@${dialog.machine} is still connecting. Wait a moment or switch target.`
        : `@${dialog.machine} is offline. Pick a local space or check Settings > Machines.`,
    );
  }
  if (dialog.allSignedOut) {
    return refused("Sign in to at least one agent above, or click Test & Continue for API-key/custom auth.");
  }
  // The launch step opens one tab per id (RT-26). "Launch Raw Now" sends the launch that is on its
  // way again, so it keeps that launch's id and the two can never both open a tab.
  return { go: true, jobId: dialog.submitting && dialog.jobId ? dialog.jobId : newJobId() };
}

/**
 * The answer of launch number `seq` still counts: no later launch took its place and the dialog is
 * open. Without this a rewrite that was overtaken by "Launch Raw Now" would, on finishing, clear a
 * draft and close a dialog that now belong to the later launch.
 * @param {number} seq
 * @param {{ activeSubmitSeq: number, closed?: boolean }} dialog the number of the newest launch,
 *   and whether the dialog was closed
 * @returns {boolean}
 */
export function launchStillCurrent(seq, { activeSubmitSeq, closed }) {
  return seq === activeSubmitSeq && !closed;
}

// ---- Where Auto opens the work ----
//
// The target starts where the dialog was opened. With the Places switch on it follows the draft:
// a draft that starts with a place moves it, and it goes back when the words are gone. A target
// chosen by hand stays until Reset.

/** @typedef {import("./learn-core.js").LearnedPlace} LearnedPlace */
/** @typedef {import("./learn-core.js").LearnedStore} LearnedStore */

/**
 * Where a launch goes.
 * @typedef {object} Target
 * @property {string | null} spaceId
 * @property {string} spaceName
 * @property {string | null} machine
 * @property {string} folder
 * @property {boolean} createNewSpace
 * @property {AutoPlace} [auto] only when Auto moved the target here
 */
/**
 * The place Auto moved the target to.
 * @typedef {object} AutoPlace
 * @property {string} path its stored real path
 * @property {string} label what it is called on screen: its nickname if it has one
 * @property {string | null} parent the folder that holds it, when another place has the same name
 * @property {boolean} newSpace no open space has this folder, so a new one is opened
 */
/**
 * An open space, with the real path of its folder where that is known.
 * @typedef {object} OpenSpace
 * @property {string} id
 * @property {string | null} [machine]
 * @property {string | null} [folder]
 * @property {string | null} [realFolder]
 * @property {boolean} [active]
 */

/** Shown when a folder's name holds nothing a label keeps. */
const NAMELESS_PLACE = "the folder you named";

/** @param {string} path an absolute path */
const withoutSlash = (path) => (path.length > 1 ? path.replace(/\/+$/, "") : path);

/**
 * The folder that holds a place, for telling two places with the same name apart.
 * @param {string} path
 * @param {string | null} home
 * @returns {string}
 */
export function parentLabel(path, home) {
  const parent = path.slice(0, Math.max(1, path.lastIndexOf("/")));
  if (home && parent === withoutSlash(home)) return "~";
  return cleanLabel(parent.slice(parent.lastIndexOf("/") + 1)) || "/";
}

/**
 * The target for the place the draft starts with.
 * @param {LearnedPlace | null | undefined} place what decidePlace() said to move to
 * @param {object} known
 * @param {string[]} [known.already] real paths the target is in as it is: the folder the dialog
 *   opened on and the root of its space. Naming one of them is no move.
 * @param {OpenSpace[]} [known.spaces]
 * @param {LearnedPlace[]} [known.places] every place, for a name two of them share
 * @param {string | null} [known.home]
 * @returns {Target | null} null when the target stays where it started
 */
export function targetForPlace(place, { already = [], spaces = [], places = [], home = null } = {}) {
  if (!place || already.includes(place.path)) return null;
  const here = spaces.filter(
    (space) => !space.machine && withoutSlash(String(space.realFolder ?? space.folder ?? "")) === place.path,
  );
  const open = here.find((space) => space.active) ?? here[0] ?? null;
  const label = placeLabel(place) || NAMELESS_PLACE;
  const shared = places.some((other) => other.path !== place.path && nameKey(placeLabel(other)) === nameKey(label));
  return {
    spaceId: open?.id ?? null,
    spaceName: label,
    machine: null,
    folder: place.path,
    createNewSpace: !open,
    auto: { path: place.path, label, parent: shared ? parentLabel(place.path, home) : null, newSpace: !open },
  };
}

/**
 * The target a press of Enter launches into: the one that was drawn. A match worked out after the
 * last drawing does not count, and a target chosen by hand is always the one.
 * @param {{ target: Target, startTarget: Target, shownTarget: Target | null, targetOrigin: string }} dialog
 * @returns {Target}
 */
export function targetAtEnter({ target, startTarget, shownTarget, targetOrigin }) {
  return targetOrigin === "hand" ? target : (shownTarget ?? startTarget);
}

// Widths of the system font at 12 pixels, rounded up: the host cannot measure text before it is
// drawn, and a button cut off by the window's edge would hide the one name that matters.
const NARROW_CHARS = /[ijltfrI.,:;'|!()[\]\s-]/;
const WIDE_CHARS = /[mwMW@%\u2026]/;

/**
 * @param {string} text
 * @returns {number} about how wide it is drawn at 12 pixels, never less than it is
 */
export function textWidth(text) {
  let width = 0;
  for (const char of text) {
    if ((char.codePointAt(0) ?? 0) > 0x2fff) width += 13;
    else if (WIDE_CHARS.test(char)) width += 11.5;
    else if (NARROW_CHARS.test(char)) width += 5;
    else width += char >= "A" && char <= "Z" ? 9 : 7.5;
  }
  return width;
}

/**
 * Shortens a name in the middle, so that both ends stay readable.
 * @param {string} text
 * @param {number} room in pixels, at 12 pixels a letter
 * @returns {string}
 */
export function shortenMiddle(text, room) {
  if (textWidth(text) <= room) return text;
  const chars = [...text];
  for (let keep = chars.length - 1; keep > 1; keep -= 1) {
    const head = Math.ceil(keep / 2);
    const short = `${chars.slice(0, head).join("").trimEnd()}\u2026${chars
      .slice(chars.length - (keep - head))
      .join("")
      .trimStart()}`;
    if (textWidth(short) <= room) return short;
  }
  return `${chars[0]}\u2026`;
}

// The space inside the button left and right of its text, its border included.
const LAUNCH_BUTTON_PADDING = 22;

/**
 * What the Launch button says when Auto moved the target.
 * @param {AutoPlace | null | undefined} auto
 * @returns {string | null} null for the plain button
 */
export function launchButtonText(auto) {
  if (!auto) return null;
  const around = textWidth("Launch in  \u21b5");
  const name = shortenMiddle(auto.label, LEARN_LIMITS.launchButtonWidth - LAUNCH_BUTTON_PADDING - around);
  return `Launch in ${name} \u21b5`;
}

/**
 * What the header says of a place Auto moved the target to.
 * @param {AutoPlace} auto
 * @returns {{ name: string, marks: string[] }} the name, with the folder that holds it when two
 *   places share it, and the small marks after it
 */
export function autoTargetText(auto) {
  const room = auto.newSpace ? 125 : 185;
  const name = auto.parent
    ? `${shortenMiddle(auto.label, room - 65)} in ${shortenMiddle(auto.parent, 50)}`
    : shortenMiddle(auto.label, room);
  return { name, marks: auto.newSpace ? ["auto", "new space"] : ["auto"] };
}

/** Shown while the last check runs. */
export const PLACE_CHECK_TEXT = "Checking the folder\u2026";

/**
 * Why Enter did not launch into the place Auto picked.
 * @param {AutoPlace} auto
 * @param {string} found what confirmPlace() said: "gone" or "unknown"
 * @returns {{ short: string, full: string }} for the footer and for its tooltip
 */
export function placeCheckFailure(auto, found) {
  const name = shortenMiddle(auto.label, 110);
  return found === "gone"
    ? {
        short: `${name} is gone. Not launched.`,
        full: `The folder of ${auto.label} was moved or deleted, so nothing was launched. Your draft is kept. Pick where to open it at the top left.`,
      }
    : {
        short: `Could not check ${name}. Not launched.`,
        full: `The folder of ${auto.label} did not answer in two seconds, so nothing was launched. Your draft is kept. Press Enter to try again, or pick where to open it at the top left.`,
      };
}

/**
 * A place the draft names, as the footer is handed it: the candidate, with the place under it.
 * @typedef {{ place: LearnedPlace }} NamedPlace
 */
/**
 * The footer's second line.
 * @typedef {object} FooterHint
 * @property {"chip" | "rewrite-hint" | "habit"} kind only a "chip" can be clicked
 * @property {string} text
 * @property {LearnedPlace} [place] what a click on the chip picks
 */

const FOOTER_NAME_WIDTH = 160;

/**
 * The one thing the footer's second line says, the most useful first: a place to click when nobody
 * can judge whether the draft means it, a place the rewrite will judge, or the habit in use.
 * @param {object} footer
 * @param {string} footer.mode the launch mode. A raw launch has no rewrite, so none is promised.
 * @param {NamedPlace | null} [footer.rawNoJudgeCandidate] named, and no judge can run
 * @param {NamedPlace | null} [footer.rewriteJudgeCandidate] named, and the rewrite will judge it
 * @param {string | null} [footer.habitLine] what learnFooterLine() gave
 * @returns {FooterHint | null}
 */
export function footerPlaceHint({ mode, rawNoJudgeCandidate = null, rewriteJudgeCandidate = null, habitLine = null }) {
  /** @param {NamedPlace} candidate */
  const name = ({ place }) => shortenMiddle(placeLabel(place) || NAMELESS_PLACE, FOOTER_NAME_WIDTH);
  if (rawNoJudgeCandidate) {
    return { kind: "chip", place: rawNoJudgeCandidate.place, text: `Open in ${name(rawNoJudgeCandidate)}?` };
  }
  if (rewriteJudgeCandidate && normalizeLaunchMode(mode) !== "raw") {
    return { kind: "rewrite-hint", text: `May open in ${name(rewriteJudgeCandidate)}, checked during rewrite` };
  }
  return habitLine ? { kind: "habit", text: habitLine } : null;
}

// ---- What the person set by hand ----

/**
 * How many settings of this launch are not on Auto or on their default: the number on the
 * Customize button.
 * @param {object} picks
 * @param {string | null} [picks.harness]
 * @param {string | null} [picks.model]
 * @param {string | null} [picks.effort]
 * @param {string} [picks.launchMode]
 * @param {string} [picks.defaultLaunchMode]
 * @param {boolean} [picks.focusOnLaunch]
 * @param {boolean} [picks.defaultFocusOnLaunch]
 * @param {string} [picks.targetOrigin]
 * @param {boolean} [picks.placesOn] with Places off Auto never moves the target, so a target picked
 *   by hand holds nothing back and does not count
 * @returns {number}
 */
export function countActiveOverrides({
  harness,
  model,
  effort,
  launchMode,
  defaultLaunchMode,
  focusOnLaunch,
  defaultFocusOnLaunch,
  targetOrigin,
  placesOn,
}) {
  /** @param {string | null | undefined} pick */
  const byHand = (pick) => Boolean(pick) && pick !== "auto";
  return [
    byHand(harness),
    byHand(model),
    byHand(effort),
    normalizeLaunchMode(launchMode ?? defaultLaunchMode) !== normalizeLaunchMode(defaultLaunchMode),
    (focusOnLaunch ?? defaultFocusOnLaunch) !== defaultFocusOnLaunch,
    placesOn === true && targetOrigin === "hand",
  ].filter(Boolean).length;
}

// ---- Undo ----
//
// Closing a tab ends the agent in it without asking, so Undo closes only what is certain to be the
// tab this launch opened. Herdr does not say which one that is: it is told from what was open just
// before, by its space and its title, and any doubt means there is no Undo.

export const UNDO_TOOLTIP =
  "Closes this session and brings your text back. Files the agent already changed stay changed.";

/**
 * The parts of Herdr's open spaces that Undo reads.
 * @typedef {{ id: string, tabs?: { id: string, name?: string, panes?: number }[] }} SpaceWithTabs
 */

/**
 * The tab a launch opened.
 * @param {object} launch
 * @param {Set<string> | null} launch.beforeSpaces the ids of the spaces open just before; null when
 *   Herdr could not say
 * @param {Set<string> | null} launch.beforeTabs the same for the tabs
 * @param {SpaceWithTabs[]} launch.afterSpaces
 * @param {string | null} launch.targetSpaceId
 * @param {boolean} launch.createNewSpace
 * @param {string} launch.tabTitle the title the tab was opened with
 * @param {Set<string> | null} [launch.claimedTabIds] the tabs other launches took for theirs
 * @returns {{ tabId: string, spaceId: string, wasNewSpace: boolean } | null} null unless exactly one
 *   tab can be it
 */
export function matchLaunchedTab({
  beforeSpaces,
  beforeTabs,
  afterSpaces,
  targetSpaceId,
  createNewSpace,
  tabTitle,
  claimedTabIds,
}) {
  if (!beforeSpaces || !beforeTabs || !tabTitle || !Array.isArray(afterSpaces)) return null;
  const matches = [];
  for (const space of afterSpaces) {
    const expected = createNewSpace ? !beforeSpaces.has(space.id) : space.id === targetSpaceId;
    if (!expected) continue;
    for (const tab of space.tabs ?? []) {
      if (!tab.id || beforeTabs.has(tab.id) || claimedTabIds?.has(tab.id)) continue;
      if (tab.name === tabTitle) matches.push({ tabId: tab.id, spaceId: space.id });
    }
  }
  return matches.length === 1 ? { ...matches[0], wasNewSpace: Boolean(createNewSpace) } : null;
}

/**
 * What a click on Undo closes, and where the person is taken back to.
 * @typedef {object} UndoPlan
 * @property {"space" | "tab" | "none"} closeKind
 * @property {string | null} closeId
 * @property {boolean} restoreFocus
 * @property {string | null} restoreSpaceId
 * @property {string | null} restoreTabId
 */

/**
 * Worked out at the click, from what is open then. The new space goes only while the launched tab
 * is all it holds; otherwise only that tab does, and nothing goes once the tab holds a second pane.
 * The person is moved only when what closes is what they are looking at.
 * @param {object} now
 * @param {SpaceWithTabs[]} now.afterSpaces
 * @param {string | null} now.createdTabId
 * @param {string | null} now.createdSpaceId
 * @param {boolean} now.wasNewSpace
 * @param {string | null} now.focusedSpaceId
 * @param {string | null} now.focusedTabId
 * @param {string | null} now.previousSpaceId
 * @param {string | null} now.previousTabId
 * @param {boolean} now.wasBackground
 * @returns {UndoPlan}
 */
export function planUndoClose({
  afterSpaces,
  createdTabId,
  createdSpaceId,
  wasNewSpace,
  focusedSpaceId,
  focusedTabId,
  previousSpaceId,
  previousTabId,
  wasBackground,
}) {
  const open = Array.isArray(afterSpaces) ? afterSpaces : [];
  /** @type {UndoPlan} */
  const nothing = { closeKind: "none", closeId: null, restoreFocus: false, restoreSpaceId: null, restoreTabId: null };
  const createdTab = createdTabId
    ? open.flatMap((space) => space.tabs ?? []).find((tab) => tab.id === createdTabId)
    : undefined;
  if (!createdTab) return nothing;
  // Somebody split a pane of their own into it: closing the tab would end what runs there too.
  if (typeof createdTab.panes === "number" && createdTab.panes > 1) return nothing;

  const createdTabs = open.find((space) => space.id === createdSpaceId)?.tabs ?? [];
  const wholeSpace = Boolean(wasNewSpace) && createdTabs.length === 1 && createdTabs[0].id === createdTabId;
  const looking = focusedTabId === createdTabId || (wholeSpace && focusedSpaceId === createdSpaceId);
  const back =
    !wasBackground && looking && previousSpaceId ? open.find((space) => space.id === previousSpaceId) : undefined;
  const backTab = (back?.tabs ?? []).find((tab) => tab.id === previousTabId && tab.id !== createdTabId);
  return {
    closeKind: wholeSpace ? "space" : "tab",
    closeId: wholeSpace ? createdSpaceId : createdTabId,
    restoreFocus: Boolean(back),
    restoreSpaceId: back?.id ?? null,
    restoreTabId: backTab?.id ?? null,
  };
}

// ---- Habits ----

/**
 * What routing is told of what was learned, for the kind of job the draft reads as.
 * @param {{ habits: boolean, start: string | null }} learning what is switched on
 * @param {LearnedStore} store
 * @param {string} kind a kind's id
 * @param {string} today "YYYY-MM-DD"
 * @returns {import("./jev-core.js").Learned | null} null with Habits off: routing is then exactly
 *   what it is without learning
 */
export function learnedForRouting(learning, store, kind, today) {
  if (!learning.habits) return null;
  /** @type {{ harness?: string, models?: Record<string, string>, effort?: string }} */
  const habit = {};
  const harness = activeHabit(store, kind, "agent", today);
  if (harness) habit.harness = harness;
  const effort = activeHabit(store, kind, "effort", today);
  if (effort) habit.effort = effort;
  /** @type {Map<string, string>} */
  const models = new Map();
  for (const { part, agent } of store.habits) {
    const model = part === "model" && agent ? activeHabit(store, kind, "model", today, agent) : null;
    if (agent && model) models.set(agent, model);
  }
  if (models.size > 0) habit.models = Object.fromEntries(models);
  return { mainAgent: learning.start, habit };
}

const KIND_NAMES = new Map([
  ["interface", "interface jobs"],
  ["backend", "back-end jobs"],
  ["fixing", "fixes"],
  ["tests", "test jobs"],
  ["research", "research jobs"],
  ["pictures", "jobs with pictures"],
  ["writing", "writing jobs"],
]);

/**
 * A kind of job in plain words: "large fixes".
 * @param {string} kind a kind's id
 * @returns {string}
 */
export function kindWords(kind) {
  const [area, size] = kind.split("/");
  return `${size === "medium" ? "mid-size" : size} ${KIND_NAMES.get(area) ?? "jobs"}`;
}

/** @param {string} text */
const sentenceCase = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The footer's second line, used only when learning has something to say.
 * @param {{ habitPicks?: object, unavailableNote?: string } | null} plan the plan on screen
 * @param {string | null} kind
 * @returns {string | null}
 */
export function learnFooterLine(plan, kind) {
  const chose = Object.keys(plan?.habitPicks ?? {}).length > 0;
  const said = [chose && kind ? `your usual for ${kindWords(kind)}` : "", String(plan?.unavailableNote ?? "")].filter(
    Boolean,
  );
  return said.length > 0 ? sentenceCase(said.join(" \u00b7 ")) : null;
}

/**
 * The tooltip of that line.
 * @param {{ model: { label: string }, effort?: string | null } | null} without the route for the
 *   same draft without the habit; null when no habit chose anything
 * @returns {string}
 */
export function learnFooterTip(without) {
  const instead = without
    ? `Without it, ${DISPLAY_NAME} would have picked ${cleanLabel(without.model.label)}${without.effort ? ` at ${without.effort} effort` : ""}.\n`
    : "";
  return `${instead}Click to see what ${DISPLAY_NAME} remembers.`;
}

/**
 * A launch that went ahead.
 * @typedef {object} LaunchedPicks
 * @property {string | null | undefined} kind the kind of job shown before Enter
 * @property {{ harness?: string, model?: string, effort?: string } | null | undefined} sources who
 *   chose each part that launched
 * @property {{ harness?: unknown, model?: { id?: unknown } | null, effort?: unknown }} launch
 * @property {unknown} handEffort the effort clicked in the dialog
 * @property {unknown} typedEffort the effort word typed
 * @property {string[]} usable the agents that are installed and not signed out
 * @property {number} installed how many agents are installed
 */

/**
 * What the habit rules are told of a launch. An effort counts as it was asked for: a model that
 * takes less than that says nothing about what the person prefers.
 * @param {LaunchedPicks} launched
 * @param {LearnedStore} store
 * @param {string} today
 * @returns {import("./learn-core.js").HabitLaunch}
 */
export function habitLaunch({ kind, sources, launch, handEffort, typedEffort, usable, installed }, store, today) {
  const usual = activeHabit(store, kind, "agent", today);
  const asked = sources?.effort === "hand" ? handEffort : sources?.effort === "typed" ? typedEffort : null;
  return {
    kind,
    picks: {
      agent: { value: launch.harness, source: sources?.harness },
      model: { value: launch.model?.id, source: sources?.model, agent: launch.harness },
      effort: { value: asked || launch.effort, source: sources?.effort },
    },
    forced: usual !== null && !usable.includes(usual),
    singleAgent: installed === 1,
  };
}

// ---- The line that says learning is on ----

export const LEARN_PASSIVE_NOTICE = `${DISPLAY_NAME} remembers folders you use and picks you repeat, on this computer only. Switch off anytime.`;

// ---- The Learning card ----

export const LEARN_CARD = Object.freeze({
  title: `Learning: what ${DISPLAY_NAME} remembers`,
  off: "Learning is off",
  windows: "Not available on Windows yet",
  places:
    'Saves the folders you launch into or add here, and the month you last used each, on this computer. Name one in a draft, like "kestrel: fix the footer" or "fix the footer in kestrel", and Auto opens the work there, in its space or a new one. You can remove any of them below.',
  habits:
    "Saves the agent, model and effort you pick by hand for each kind of job, and the day, on this computer. After the same pick on three days running, Auto picks it too, until you pick differently twice. You can remove any of them below.",
  habitsOff: `Off: Auto uses ${DISPLAY_NAME}'s built-in suggestions`,
  privacy:
    "What it saves stays in one file on this computer. When your draft names one of these folders, Jev (if it is on) or the agent that rewrites your text is asked whether you mean to work there. It is told the word you typed, and never the folder's path, your other folders or your usual picks.",
  addFolder: "Add folder\u2026",
  defaultAgent: "Default agent (before habits form)",
  defaultAgentBuiltin: `Auto (${DISPLAY_NAME})`,
  forget: "Forget everything",
  forgotten: "Forgotten. The file is gone from this computer, and learning is off.",
  startStays: "Your starting agent setting stays.",
  never: "folder never used",
  nevers: "folders never used",
  allow: "Allow again",
  noHome: "Your home folder could not be checked, so nothing was switched on. Try again.",
});
/** How many rows of a list are drawn at a time. */
export const LEARN_ROWS = 50;

/**
 * @param {number} n
 * @param {string} one the word for one of them
 * @returns {string} "1 place", "12 places"
 */
export const countOf = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

const NOT_READ = "so learning is paused and the file is left alone. Forget everything removes it.";
const PAUSED = new Map([
  ["damaged", `The learned file is damaged, ${NOT_READ}`],
  ["newer", `A newer ${DISPLAY_NAME} wrote the learned file, so learning is paused. Forget everything removes it.`],
  ["too-large", `The learned file is too large to read, ${NOT_READ}`],
  ["unreadable", `The learned file could not be read, ${NOT_READ}`],
  ["not-plain", "The learned file is a link or a folder, not a plain file. Learning is paused, and it is left alone."],
  ["unchecked", "The learned file could not be checked in time, so learning is paused until this window opens again."],
]);

/**
 * What the card says above its switches.
 * @param {{ why: string, read: { ok: boolean, reason: string, store: LearnedStore } }} learning why
 *   nothing counts (learningState) and how the file was read
 * @returns {string[]}
 */
export function learnCardNotes({ why, read }) {
  const notes = [];
  if (why === "windows") return [LEARN_CARD.windows];
  if (why !== "agreed") notes.push(LEARN_CARD.off);
  if (why === "other-home") {
    notes.push("This was learned in another account, so it is not used here. Forget everything removes it.");
  }
  if (why === "other-wording") {
    notes.push(`This ${DISPLAY_NAME} saves other things than you agreed to. Switch on what you want it to learn.`);
  }
  if (why === "no-home") notes.push("Your home folder could not be checked, so nothing learned is used now.");
  const paused = read.ok ? null : PAUSED.get(read.reason);
  if (paused) notes.push(paused);
  const { places } = read.store;
  if (places.length >= LEARN_LIMITS.maxPlaces && places.every((place) => place.approved)) {
    notes.push(`You ticked ${LEARN_LIMITS.maxPlaces} places, the most it keeps. Remove one to add another.`);
  }
  return notes;
}

/** @param {string[]} parts */
const inWords = (parts) =>
  parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "");

/**
 * How many rows the habit list has, by what they are: one that Auto follows is a habit, and one
 * that is on its way or has lapsed is a pick that was saved.
 * @param {{ active: boolean }[]} rows
 * @returns {string[]} nothing, or "1 habit", or "2 saved picks", or both
 */
function habitCounts(rows) {
  const habits = rows.filter((row) => row.active).length;
  const picks = rows.length - habits;
  return [habits > 0 ? countOf(habits, "habit") : "", picks > 0 ? countOf(picks, "saved pick") : ""].filter(Boolean);
}

/**
 * What the habit list is called on the button that shows it.
 * @param {{ active: boolean }[]} rows
 * @returns {string} "1 habit and 2 saved picks"
 */
export const habitCountText = (rows) => inWords(habitCounts(rows));

/**
 * What is said beside Forget everything when the person chose an agent Auto starts from.
 * @param {string | null | undefined} start the `learnStart` setting
 * @returns {string} with a space before it, or nothing
 */
const startStays = (start) => (start && start !== LEARN_START_BUILTIN ? ` ${LEARN_CARD.startStays}` : "");

/**
 * What Forget everything asks before it does it.
 * @param {LearnedStore} store
 * @param {string} today "YYYY-MM-DD"
 * @param {string | null | undefined} start the `learnStart` setting
 * @returns {string}
 */
export function forgetQuestion(store, today, start) {
  const what = [
    store.places.length > 0 ? countOf(store.places.length, "place") : "",
    ...habitCounts(habitRows(store, today)),
    store.blocked.length > 0 ? `${countOf(store.blocked.length, "folder")} you said never to use` : "",
  ].filter(Boolean);
  const list = inWords(what);
  return `${list ? `This forgets ${list}. ` : ""}It removes the file from this computer, not from backups, and turns both switches off.${startStays(start)}`;
}

/**
 * What the card says once everything is forgotten.
 * @param {string | null | undefined} start the `learnStart` setting
 * @returns {string}
 */
export const forgottenText = (start) => `${LEARN_CARD.forgotten}${startStays(start)}`;

/**
 * Why Forget everything did not remove the file.
 * @param {string} reason what forgetLearned() said
 * @returns {string}
 */
export function forgetFailure(reason) {
  return reason === "other"
    ? "Learning is off. The learned file is a link or a folder, not a plain file, so it was left alone."
    : "Learning is off, but the file could not be removed. Press Forget everything to try again.";
}

/**
 * One row of the place list.
 * @param {LearnedPlace} place
 * @param {{ places: LearnedPlace[], home: string | null, today: string, missing: Set<string> }} known
 *   `missing` holds the paths whose folder is gone
 * @returns {{ title: string, marks: string[], canTick: boolean }}
 */
export function placeRow(place, { places, home, today, missing }) {
  const label = placeLabel(place) || NAMELESS_PLACE;
  const shared = places.some((other) => other.path !== place.path && nameKey(placeLabel(other)) === nameKey(label));
  const status = placeStatus(place, today);
  const marks = [];
  if (missing.has(place.path)) marks.push("missing");
  if (status === "needs-tick") marks.push("needs your tick");
  if (status === "unused") marks.push("not used for over a year");
  return {
    title: shared ? `${label} in ${parentLabel(place.path, home)}` : label,
    marks,
    canTick: status !== "usable",
  };
}

/**
 * The rows of the folders never to use: each by its own name and the folder that holds it.
 * @param {string[]} blocked
 * @param {string | null} home
 * @returns {{ path: string, title: string, parent: string }[]}
 */
export function neverRows(blocked, home) {
  return blocked.map((path) => ({
    path,
    title: cleanLabel(path.slice(path.lastIndexOf("/") + 1)) || NAMELESS_PLACE,
    parent: `in ${parentLabel(path, home)}`,
  }));
}

/**
 * The habit list, one row for each kind of job, habits first. A value on its way to a habit is
 * listed too, and so is a habit Auto no longer follows for its age: both are in the file, so the
 * person can see them and take them out.
 * @param {LearnedStore} store
 * @param {string} today "YYYY-MM-DD"
 * @param {{ agent: (id: string) => string, model: (id: string) => string }} [names] what an agent
 *   and a model are called on screen
 * @returns {{ kind: string, active: boolean, text: string }[]}
 */
export function habitRows(store, today, names = { agent: (id) => id, model: (id) => id }) {
  /** @param {import("./learn-core.js").HabitState} state */
  const said = (state) => {
    const value = String(state.active ?? state.trying);
    if (state.part === "agent") return names.agent(value);
    if (state.part === "effort") return `${value} effort`;
    return `${names.model(value)} on ${names.agent(String(state.agent))}`;
  };
  const kinds = [...new Set(store.habits.map((state) => state.kind))];
  const rows = kinds.map((kind) => {
    const all = store.habits.filter((state) => state.kind === kind);
    const active = all.filter((state) => habitStatus(state, today) === "active");
    const lapsed = active.length > 0 ? [] : all.filter((state) => habitStatus(state, today) === "lapsed");
    const shown = [active, lapsed, all]
      .filter((list) => list.length > 0)[0]
      .sort((a, b) => HABIT_PARTS.indexOf(a.part) - HABIT_PARTS.indexOf(b.part));
    const formed = active.length + lapsed.length > 0;
    const gone =
      lapsed.length > 0 ? `. That was over ${LEARN_LIMITS.habitMaxAgeDays} days ago, so Auto no longer does` : "";
    const days = formed ? LEARN_LIMITS.habitDaysToForm : Math.max(...all.map((state) => state.run));
    const picked = `${sentenceCase(kindWords(kind))}: you picked ${shown.map(said).join(", ")}`;
    return {
      kind,
      active: active.length > 0,
      text: formed
        ? `${picked}, ${countOf(days, "day")} running${gone}`
        : `${picked} on ${countOf(days, "day")} so far, not a habit yet`,
    };
  });
  return rows.sort((a, b) => Number(b.active) - Number(a.active));
}

const NICKNAME_HELP = new Map([
  ["too-short", `A nickname has at least ${LEARN_LIMITS.nicknameMinChars} characters.`],
  ["too-long", `A nickname has at most ${LEARN_LIMITS.nicknameMaxChars} characters.`],
  ["common-word", "That word is too common. It would move your work when you do not mean it to."],
  ["taken", "Another place has that name or nickname."],
  ["too-many", `A place has at most ${LEARN_LIMITS.nicknamesPerPlace} nicknames.`],
  ["unknown-place", "That place is no longer in the list."],
]);

/**
 * Why a nickname was not kept.
 * @param {string | null} why what addNickname() said
 * @returns {string}
 */
export function nicknameHelp(why) {
  return NICKNAME_HELP.get(String(why)) ?? "Use letters and digits on one line, with single spaces.";
}

/**
 * The agents the start question offers: installed, not signed out, and the one chosen before even
 * when it is not there now.
 * @param {string[]} usable
 * @param {string | null} chosen the `learnStart` setting
 * @returns {{ id: string, usable: boolean }[]} empty when there is nothing to choose between
 */
export function startChoices(usable, chosen) {
  const gone = chosen && chosen !== LEARN_START_BUILTIN && !usable.includes(chosen) ? [chosen] : [];
  if (usable.length + gone.length < 2) return [];
  return [...usable.map((id) => ({ id, usable: true })), ...gone.map((id) => ({ id, usable: false }))];
}

/**
 * Why a change to what was learned was not saved.
 * @param {{ reason: string, error?: string }} outcome what changeLearned() said
 * @returns {string}
 */
export function learnSaveFailure({ reason, error }) {
  return PAUSED.get(reason) ?? `Not saved: ${error || "the file could not be written"}`;
}
