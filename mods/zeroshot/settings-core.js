// What the Settings page offers and says. Pure: no host calls.

import { harnessById, normalizeLaunchMode, REWRITE_AGENT_IDS } from "./catalog.js";

// ---- How a launch treats the text ----

/** The modes the dialog itself offers. The third one is set in Settings only. */
export const COMPOSE_MODE_IDS = Object.freeze(["translate", "raw"]);

/** What Settings > Launch Defaults calls each mode, by the mode's id. */
export const SETTINGS_MODE_LABELS = Object.freeze({
  translate: "Translate",
  raw: "Raw",
  jev_qa: "Always QA (needs Jev)",
});

const SETTINGS_MODE_NOTES = Object.freeze({
  translate:
    "Rewrites a rough prompt before launch and sends a short, clear one as typed. With Jev on, Jev also checks the rewrite of a large or unclear task.",
  raw: "Launches your words exactly as typed.",
  jev_qa: "Jev checks every rewrite, not only those of large or unclear tasks. With Jev off this works as Translate.",
});

/**
 * The line under the default mode in Settings.
 * @param {unknown} mode a saved setting; an older name of a mode counts as that mode
 * @returns {string}
 */
export const settingsModeNote = (mode) => SETTINGS_MODE_NOTES[normalizeLaunchMode(mode)];

export const REWRITE_CHOICE_LABEL = "Who does the rewrite";
export const SAME_AS_AGENT_LABEL = "Same as the agent";

/**
 * @param {string} agentLabel
 * @param {string} modelLabel
 * @returns {string} the model's name with its agent's name in front, unless it starts with it already
 */
const underAgentName = (agentLabel, modelLabel) =>
  modelLabel.startsWith(agentLabel) ? modelLabel : `${agentLabel} · ${modelLabel}`;

/**
 * The choices for who does the rewrite step: the agent picked for the task (stored as "auto"), or
 * one model of a CLI that may rewrite. Each model carries its agent's name, because choosing it
 * sends the typed text to that agent whatever agent the task goes to.
 * @param {import("./discovery-core.js").SlotChoice[]} choices what slotChoices("translator", ...) returns
 * @param {import("./catalog.js").Harness[]} availableHarnesses the installed agents
 * @returns {import("./discovery-core.js").SlotChoice[]}
 */
export function rewriteChoices(choices, availableHarnesses) {
  return choices
    .filter((choice) => choice.value === "auto" || REWRITE_AGENT_IDS.includes(choice.harness))
    .map((choice) => ({
      ...choice,
      label:
        choice.value === "auto"
          ? SAME_AS_AGENT_LABEL
          : underAgentName(harnessById(choice.harness, availableHarnesses).label, choice.label),
    }));
}

/**
 * What is chosen now. `slot` is the translator row of resolveAllCapabilitySlots().
 * @param {import("./discovery-core.js").ResolvedSlot} slot
 * @param {import("./catalog.js").Harness[]} availableHarnesses the installed agents
 * @returns {string}
 */
export function rewriteChoiceText(slot, availableHarnesses) {
  if (!slot.pinned) return SAME_AS_AGENT_LABEL;
  return underAgentName(harnessById(slot.harness, availableHarnesses).label, slot.model?.label ?? slot.pinValue);
}

// ---- The permission switch ----
//
// The mod starts an agent with the launch line Herdr has for it. When that line already skips
// permission prompts, the mod's switch being off does not make the launch safe, so Settings says
// who is affected instead of "Safe Default" (RT-14).

const SKIP_PERMISSION_FLAGS = [
  "--dangerously-skip-permissions",
  "--dangerously-bypass-approvals-and-sandbox",
  "--yolo",
];
const BYPASS_MODE = "bypassPermissions";

/**
 * @param {string[]} run an agent's launch line: the program, then its arguments
 * @returns {boolean}
 */
function launchLineSkipsPermissions(run) {
  if (!Array.isArray(run)) return false;
  return run.some(
    (arg, i) =>
      SKIP_PERMISSION_FLAGS.includes(arg) ||
      arg === `--permission-mode=${BYPASS_MODE}` ||
      (arg === "--permission-mode" && run[i + 1] === BYPASS_MODE),
  );
}

/**
 * The switch's label and the line under its title.
 * @param {boolean} yolo whether the switch is on
 * @param {import("./catalog.js").Harness[]} availableHarnesses the installed agents
 * @returns {{ label: string, note: string }}
 */
export function permissionSwitchText(yolo, availableHarnesses) {
  const always = "Safe by default. Flip this only if you mean it — passes CLI skip-permissions flags.";
  if (yolo) return { label: "YOLO On", note: always };
  const names = (Array.isArray(availableHarnesses) ? availableHarnesses : [])
    .filter((harness) => launchLineSkipsPermissions(harness?.run))
    .map((harness) => harness.label)
    .join(", ");
  if (!names) return { label: "Safe Default", note: always };
  return {
    label: `On for ${names}`,
    note: `From your Herdr agent settings: the launch line of ${names} already skips permission prompts. Turning this switch off does not change that.`,
  };
}
