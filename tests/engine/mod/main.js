// The view of a throwaway mod that tests/engine/in-engine.mjs builds and hands to `herdr-app check`.
// The check runs init() for real, in Herdr's engine, and prints the error it throws: that error is
// how the results leave the engine. Everything in init() is synchronous, because the check does not
// wait for what init() starts, and brief, because the engine stops a script that runs for about
// half a second. The check does wait for what a module awaits while it loads: the launches, which
// cannot run without waiting, run there.

import { div, View } from "gpui-kit";
import { CASES, EXPECTED, LAUNCH, LIMITS, TIMED_CASE } from "./checks/data.js";
import { checkLimits } from "./checks/facts.js";
import { runLaunches } from "./checks/launch.js";
import { MODULES } from "./checks/modules.js";
import { answers, fixedAnswers, RULE_MODULES, RULES } from "./checks/rules.js";
import { timeOne } from "./checks/timing.js";

const mods = Object.assign({}, ...RULE_MODULES.map((file) => MODULES[file]));

function run() {
  const broken = [];
  const different = [];
  CASES.forEach(({ name, text }, index) => {
    for (const [rule, check] of Object.entries(RULES)) {
      try {
        check(mods, text);
      } catch (err) {
        broken.push({ rule, name, message: String(err?.message ?? err) });
      }
    }
    let got;
    try {
      got = JSON.stringify(answers(mods, text));
    } catch (err) {
      got = `THROWS ${String(err?.message ?? err)}`;
    }
    if (got !== EXPECTED[index]) different.push({ name, node: EXPECTED[index], engine: got });
  });
  return {
    limits: checkLimits(LIMITS, import.meta.url),
    modules: Object.keys(MODULES),
    cases: CASES.length,
    rules: Object.keys(RULES).length,
    fixed: JSON.stringify(fixedAnswers(mods)),
    broken,
    different,
  };
}

// The launch path is loaded here and not at the top, so that the other checks still run when it
// does not load, and this one can say why.
async function launched() {
  let triage;
  try {
    triage = await import("./triage.js");
  } catch (err) {
    return { notLoaded: String(err?.message ?? err) };
  }
  return { launches: await runLaunches(triage.executeDispatch, MODULES["catalog.js"]) };
}
const LAUNCHED = LAUNCH ? await launched() : null;

function report() {
  if (LAUNCHED) return { launched: LAUNCHED };
  // A timed text gets a check to itself: nothing else may use up its half second.
  return TIMED_CASE ? { timed: timeOne(mods, TIMED_CASE) } : run();
}

export default class EngineTest extends View {
  init() {
    throw new Error(`ENGINE-TEST ${JSON.stringify(report())}`);
  }

  render() {
    return div();
  }
}
