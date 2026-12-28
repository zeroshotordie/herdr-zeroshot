// Compares tests/engine/limits.json with the engine this code is running in. It is meant to run
// inside Herdr's engine: every entry of the file must be true there, so that the file is a record
// of that engine and not a memory of it. Imports nothing; plain JavaScript only.

function throws(run) {
  try {
    run();
    return false;
  } catch {
    return true;
  }
}

// One probe per method in limits.differentMethods: true when the engine still differs from Node.
const METHOD_STILL_DIFFERS = {
  localeCompare: () => ["Pi", "claude", "Codex"].sort((a, b) => a.localeCompare(b)).join() === "Codex,Pi,claude",
  toLocaleString: () => (1234567.5).toLocaleString("en-US") === "1234567.5",
  toLocaleDateString: () => !/[a-z]/i.test(new Date(0).toLocaleDateString("en-US", { month: "long" })),
  toLocaleTimeString: () => /[AP]M/.test(new Date(0).toLocaleTimeString("de-DE", { hour12: false })),
  toLocaleUpperCase: () => "i".toLocaleUpperCase("tr") === "I",
  toLocaleLowerCase: () => "\u0130".toLocaleLowerCase("tr") !== "i",
};

// One probe per global in limits.differentGlobals: true when everything its entry says still holds.
const GLOBAL_IS_AS_LISTED = {
  Buffer: () => {
    const bytes = Buffer.from("abc");
    return (
      !bytes.includes("c") &&
      bytes.indexOf("c") === -1 &&
      bytes.lastIndexOf("a") === -1 &&
      typeof bytes.equals !== "function" &&
      typeof bytes.compare !== "function" &&
      typeof Buffer.compare !== "function" &&
      JSON.stringify(Buffer.from("a")) === '{"0":97}'
    );
  },
};

// One probe per entry in limits.sameAsNode: true when the engine gives what Node gives. The mod
// relies on these without a fallback, so a fallback cannot hide an engine that lost one.
const SAME_AS_NODE = {
  normalize: () =>
    "cafe\u0301".normalize("NFC") === "caf\u00e9" &&
    "\u1100\u1161".normalize("NFC") === "\uac00" &&
    "\ud83d".normalize("NFC") === "\ud83d",
};

// One sample per entry in limits.unsupportedRegex: a pattern Node accepts and the engine does not.
const REGEX_SAMPLE = {
  vFlag: ["[\\p{L}--[a-z]]", "v"],
  inlineModifiers: ["(?i:a)b", ""],
  duplicateGroupNames: ["(?<x>a)|(?<x>b)", ""],
};

/**
 * @param {object} limits  the parsed limits.json
 * @param {unknown} importMetaUrl  import.meta.url as the calling module sees it
 * @returns {string[]} what is not as limits.json says; empty when every entry holds
 */
export function checkLimits(limits, importMetaUrl) {
  const wrong = [];

  for (const name of Object.keys(limits.missingGlobals)) {
    if (typeof globalThis[name] !== "undefined") wrong.push(`${name} is listed as missing, and this engine has it`);
  }

  for (const name of Object.keys(limits.throwingGlobals)) {
    const value = globalThis[name];
    if (typeof value !== "function") {
      wrong.push(`${name} is listed as a function that throws, and here it is ${typeof value}`);
    } else if (!throws(() => (name === "Function" ? new value("return 1") : value(() => {}, 0)))) {
      wrong.push(`${name} is listed as throwing when called, and here the call went through`);
    }
  }

  for (const name of Object.keys(limits.differentGlobals)) {
    const asListed = GLOBAL_IS_AS_LISTED[name];
    if (!asListed) wrong.push(`no check is written for ${name}`);
    else if (!asListed())
      wrong.push(`${name} is listed as different from Node's, and here it is not as the entry says`);
  }

  for (const [name, members] of Object.entries(limits.limitedObjects)) {
    const has = Object.getOwnPropertyNames(globalThis[name] ?? {}).sort();
    if (has.join() !== [...members].sort().join())
      wrong.push(`${name} is listed with ${members.join(", ")}, and here it has ${has.join(", ")}`);
  }

  for (const name of Object.keys(limits.undefinedValues)) {
    if (name !== "import.meta.url") wrong.push(`no check is written for ${name}`);
    else if (importMetaUrl !== undefined)
      wrong.push(`${name} is listed as undefined, and here it is ${typeof importMetaUrl}`);
  }

  for (const name of Object.keys(limits.differentMethods)) {
    const stillDiffers = METHOD_STILL_DIFFERS[name];
    if (!stillDiffers) wrong.push(`no check is written for ${name}`);
    else if (!stillDiffers()) wrong.push(`${name} is listed as different from Node, and here it behaves like Node`);
  }

  for (const name of Object.keys(limits.sameAsNode ?? {})) {
    const same = SAME_AS_NODE[name];
    if (!same) wrong.push(`no check is written for ${name}`);
    else if (!same()) wrong.push(`${name} is listed as the same as in Node, and here it is not`);
  }

  for (const name of Object.keys(limits.unsupportedRegex)) {
    const sample = REGEX_SAMPLE[name];
    if (!sample) wrong.push(`no check is written for ${name}`);
    else if (!throws(() => new RegExp(...sample)))
      wrong.push(`${name} is listed as unsupported, and here /${sample[0]}/${sample[1]} is accepted`);
  }

  for (const name of Object.keys(limits.frozenPrototypes)) {
    if (!Object.isFrozen(globalThis[name].prototype))
      wrong.push(`${name}.prototype is listed as frozen, and here it is not`);
  }
  const plain = {};
  if (
    !throws(() => {
      plain.constructor = 1;
    })
  )
    wrong.push("obj.constructor = value on a plain {} is listed as throwing, and here it works");

  return wrong;
}
