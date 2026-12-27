// Makes Node treat the mod's code the way Herdr's engine does, so the ordinary tests fail where
// the engine would. Load it before anything else:  node --import ./tests/engine/parity.mjs --test
//
// Everything comes from limits.json:
// - frozenPrototypes are frozen for the whole process (a prototype cannot be frozen for one caller).
// - missingGlobals read as undefined, throwingGlobals throw when called, and differentGlobals throw
//   on any use, for code in a file of a mods/<name>/ folder. Tests and Node itself keep the real ones.
// - a regular expression built by that code with RegExp(...) fails on what unsupportedRegex lists.
// limitedObjects, differentMethods, undefinedValues and regular expression literals are not copied
// here: scan.mjs finds those by reading the source.

import limits from "./limits.json" with { type: "json" };
import { regexProblems } from "./scan.mjs";

const MOD_FILE = /[\\/]mods[\\/][^\\/]+[\\/][^\\/]+\.js\b/;

function askedByModCode() {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 3;
  const frames = new Error("who asked").stack.split("\n");
  Error.stackTraceLimit = limit;
  // The message, this function, the getter below, then the code that touched the global.
  return MOD_FILE.test(frames[3] ?? "");
}

/** From now on, code in a mod folder reads `forMods` where everyone else reads the real global. */
function showModsInstead(name, forMods) {
  let real = Object.getOwnPropertyDescriptor(globalThis, name);
  const install = () =>
    Object.defineProperty(globalThis, name, {
      configurable: true,
      enumerable: false,
      get() {
        if (askedByModCode()) return forMods(real?.value);
        if (!real?.get) return real?.value;
        // Node builds some globals on first use and then swaps the property for the result.
        // Let it, then put this getter back in front of whatever it left.
        Object.defineProperty(globalThis, name, real);
        const value = globalThis[name];
        real = Object.getOwnPropertyDescriptor(globalThis, name);
        install();
        return value;
      },
      // A test that replaces a global replaces the real one.
      set(value) {
        real = { value, writable: true, enumerable: false, configurable: true };
      },
    });
  install();
}

for (const name of Object.keys(limits.frozenPrototypes)) Object.freeze(globalThis[name].prototype);

for (const name of Object.keys(limits.missingGlobals)) showModsInstead(name, () => undefined);

for (const [name, hint] of Object.entries(limits.throwingGlobals)) {
  const refuse = () => {
    throw new Error(`\`${name}\` is not available in Herdr's engine: ${hint}`);
  };
  // A proxy keeps typeof and instanceof as they are in the engine: only the call fails.
  showModsInstead(
    name,
    (real) => new Proxy(typeof real === "function" ? real : () => {}, { apply: refuse, construct: refuse }),
  );
}

// The engine's own would answer, and answer differently: no test could tell. So every use fails
// here, a read of a member included, and only typeof is as it is in the engine.
for (const [name, hint] of Object.entries(limits.differentGlobals)) {
  const refuse = () => {
    throw new Error(`\`${name}\` in Herdr's engine is not the one Node has: ${hint}`);
  };
  showModsInstead(name, () => new Proxy(() => {}, { get: refuse, apply: refuse, construct: refuse }));
}

const checked = (target, args, build) => {
  const [pattern, flags] = args;
  const source = pattern instanceof target ? pattern.source : String(pattern);
  const [problem] = regexProblems(source, String(flags ?? (pattern instanceof target ? pattern.flags : "")));
  if (problem)
    throw new SyntaxError(`Invalid regular expression in Herdr's engine: ${limits.unsupportedRegex[problem]}`);
  return build();
};
showModsInstead(
  "RegExp",
  (real) =>
    new Proxy(real, {
      apply: (target, self, args) => checked(target, args, () => Reflect.apply(target, self, args)),
      construct: (target, args, newTarget) => checked(target, args, () => Reflect.construct(target, args, newTarget)),
    }),
);
