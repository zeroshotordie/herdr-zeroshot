// The dialog's decisions, kept apart from its drawing code so tests can load them (zero "herdr"
// imports). main.js asks these questions and acts on the answers; it holds no rule of its own.

import { SCRUB_MAX_CHARS } from "./rewrite-core.js";

// ---- Cloud routing consent ----
//
// With cloud routing on, the draft goes to TypeSafe on every typing pause, before the person has
// chosen to launch anything. So it runs only after the person turned it on themselves, with the
// line below in front of them. A key found on the machine is never taken as that yes.

export const CLOUD_ROUTING_NOTICE =
  "With Jev on, your draft is sent to TypeSafe as you type, before you launch. It stays off until you turn it on here.";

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
 * There is something to act on: at least one letter or digit. Blanks, zero-width characters and
 * punctuation alone used to start a session with nothing to do (RT-13).
 * @param {unknown} text what is in the box; anything but a string counts as its text form
 * @returns {boolean}
 */
export function hasLaunchableText(text) {
  return /[\p{L}\p{N}]/u.test(String(text ?? ""));
}

/**
 * What the dialog knows at a press of Enter or a launch button.
 * @typedef {object} DialogAtPress
 * @property {unknown} text what is in the box
 * @property {boolean} [noAgentsInstalled]
 * @property {boolean} [submitting] a launch is on its way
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
 *   launch is on its way), that launch's `jobId` and whether it is a raw one (`rawInFlight`), `machine` and `machineState` (null when the
 *   target can be reached, else "connecting" or another word for not reachable), `allSignedOut`
 * @param {{ forceRaw?: boolean }} [how] `forceRaw` for "Launch Raw Now"
 * @param {() => string | null} [newJobId] makes the id of a new launch
 * @returns {LaunchDecision} `{ go: true, jobId }`, or `{ go: false, error }` where `error` is the line to show and
 *   null means the press is dropped without a word
 */
export function decideLaunch(dialog, { forceRaw = false } = {}, newJobId = () => null) {
  if (dialog.noAgentsInstalled) return DROPPED;
  // One launch per press: Enter again while a launch is on its way does nothing, and neither does
  // "Launch Raw Now" while a raw launch is on its way.
  if (dialog.submitting && (!forceRaw || dialog.rawInFlight)) return DROPPED;
  if (!hasLaunchableText(dialog.text)) return refused("Type a task, bug, or idea before launching.");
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
