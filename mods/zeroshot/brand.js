// Generated from brand.json by scripts/rebrand.mjs — do not hardcode mod identity elsewhere.
// Pure ES module (zero "herdr" or UI imports) so tests and runtime share one source of truth.

export const BRAND = Object.freeze({
  slug: "zeroshot",
  name: "ZeroShot",
  shortName: "ZeroShot",
  tagline: "Type half an idea. ZeroShot rewrites it into a real prompt and starts an agent on it.",
  publisher: "Zero Shot or Die",
  repo: "herdr-zeroshot",
  shortcut: Object.freeze({
    macos: "cmd-i",
    other: "ctrl-shift-i",
  }),
  paletteGroup: "Agent",
  paletteWords: "new session prompt route dispatch triage model effort team lead orchestrator claude gemini codex pi opencode jev",
});

export const MOD_SLUG = BRAND.slug;
export const DISPLAY_NAME = BRAND.name;
export const SHORT_NAME = BRAND.shortName;
export const PUBLISHER = BRAND.publisher;

export const SHARED_PREFIX = `${MOD_SLUG}.`;
export const sharedKey = (name) => `${SHARED_PREFIX}${name}`;

export const DATA_SUBDIR = `data/${MOD_SLUG}`;
export const CONFIG_FILENAME = `${MOD_SLUG}.json`;
export const OPEN_ACTION = `mod.open:${MOD_SLUG}`;
export const modCommand = (action) => `${MOD_SLUG}.${action}`;
export const modAsset = (relPath) => `mods/${MOD_SLUG}/${relPath}`;
export const modIcon = (iconName) => `mods/${MOD_SLUG}/icons/${iconName}.svg`;
