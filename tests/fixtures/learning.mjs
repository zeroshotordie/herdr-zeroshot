// Made-up folders and a stand-in for the shell, for the tests of learning in the dialog. Only the
// answers of the mod's three `sh` uses are given here; tests/learn-shell.test.mjs runs the real ones.
import { importMod } from "../helpers.mjs";
import { SANDBOX_HOME } from "../mod-sandbox.mjs";

const core = await importMod("learn-core.js");
const { BRAND } = await importMod("brand.js");

export const HOME = SANDBOX_HOME;
export const KESTREL = `${HOME}/work/kestrel`;
export const MARIGOLD = `${HOME}/work/marigold`;
export const HARBOR = `${HOME}/work/harbor`;
export const START = "/srv/sandbox/project";
export const CONFIG_FILE = `${HOME}/.config/herdr-app/${BRAND.slug}.json`;
export const LEARNED_FILE = `${HOME}/.config/herdr-app/data/${BRAND.slug}/learned.json`;

export const today = () => core.dayStamp(Date.now());

/** The settings of a person who switched learning on. */
export const learningOn = (more = {}) => ({
  learnPlaces: true,
  learnHabits: true,
  learnStart: "builtin",
  learnStamp: core.consentStamp(HOME),
  learnAsked: true,
  ...more,
});

/** A store with these folders as places, all of them ticked. */
export function storeWith(folders, change = (store) => store) {
  let store = core.emptyLearned();
  for (const folder of folders) store = core.learnPlaceFromTick(store, folder, today()).store;
  return change(store);
}

/** A store in which each part of `picks` was picked by hand on three days for `kind`. */
export function habitOf(kind, picks, store = core.emptyLearned()) {
  const days = [3, 2, 1].map((ago) => core.dayStamp(Date.now() - ago * 86400000));
  return days.reduce((had, day) => core.recordLaunchPicks(had, { kind, picks }, day).store, store);
}

export const learnedFile = (store) => core.serializeLearned(store, today());

/** The files of a computer where learning is on and this much was learned. */
export const filesWith = ({ settings = learningOn(), store = null } = {}) => ({
  [CONFIG_FILE]: JSON.stringify(settings),
  ...(store ? { [LEARNED_FILE]: learnedFile(store) } : {}),
});

/**
 * Answers the mod's `sh` calls. `links` maps a path to the real one, `gone` lists folders that are
 * not there, `slow` names the uses that never answer ("paths", "check" or "file"), and `linked` makes the
 * learned file a link.
 */
export function shellHost({ links = {}, gone = [], slow = [], linked = false } = {}) {
  const real = (path) => (gone.includes(path) || !path.startsWith("/") ? "" : (links[path] ?? path));
  const kindOf = (script) =>
    script.includes("real()")
      ? "paths"
      : script.includes("rm -f")
        ? "remove"
        : script.includes("kind()")
          ? "file"
          : "check";
  const state = { calls: [], links, gone, slow, linked };
  // Called as a method of the stand-in host, so `this` is the host and its files are at hand.
  state.exec = async function exec(bin, args, opts) {
    if (bin !== "sh" || args[0] !== "-c") return { code: 1, stdout: "", stderr: "" };
    const use = kindOf(args[1]);
    const rest = args.slice(3);
    state.calls.push({ use, args: rest, opts });
    if (state.slow.includes(use)) return new Promise(() => {});
    const answer = (stdout) => ({ code: 0, stdout, stderr: "" });
    if (use === "paths") {
      const [downloads, ...paths] = rest;
      return answer([downloads, `${HOME}/tmp`, "/tmp", "/var/tmp", ...paths.map(real), ""].join("\n"));
    }
    if (use === "check") return answer(real(rest[0]) ? `${real(rest[0])}\n` : "");
    if (state.linked) return answer("other\n");
    const there = this.files.has(rest[0]);
    if (use === "file") return answer(there ? "plain\n" : "absent\n");
    this.files.delete(rest[0]);
    return answer(there ? "removed\n" : "absent\n");
  };
  state.uses = () => state.calls.map((call) => call.use);
  return state;
}
