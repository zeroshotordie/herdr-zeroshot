#!/usr/bin/env node
// Atomic single-command rebrand & namespace swapper.
//
// Usage:
//   node scripts/rebrand.mjs <slug> "<Display Name>" [options]
//   node scripts/rebrand.mjs --check [--root <dir>]
//
// Options:
//   --short "<Short Name>"
//   --tagline "<Tagline>"
//   --repo "<repo-slug>"          (defaults to herdr-<slug>)
//   --shortcut-mac "<key>"        (e.g. cmd-i)
//   --shortcut-other "<key>"      (e.g. ctrl-shift-i)
//   --dry-run                     (print planned changes without writing)
//   --check                       (verify 100% brand/namespace consistency, exit nonzero on drift)
//   --root <dir>                  (target repository root; defaults to parent of scripts/)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SHIPPED_HERDR_MODS = new Set([
  "agents",
  "changes",
  "confirm",
  "files",
  "help",
  "menu",
  "new-menu",
  "pane",
  "peek",
  "picker",
  "prompt",
  "sheet-pane",
  "sheet-side",
  "sheet-tabs",
  "spaces",
  "tabs",
  "toast",
  "win98",
  "workspace-chrome",
  "workspace-status",
  "worktree",
]);

const SLUG_RE = /^[a-z][a-z0-9-]{1,28}$/;

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function generateBrandJs(brand) {
  return `// Generated from brand.json by scripts/rebrand.mjs — do not hardcode mod identity elsewhere.
// Pure ES module (zero "herdr" or UI imports) so tests and runtime share one source of truth.

export const BRAND = Object.freeze({
  slug: ${JSON.stringify(brand.slug)},
  name: ${JSON.stringify(brand.name)},
  shortName: ${JSON.stringify(brand.shortName)},
  tagline: ${JSON.stringify(brand.tagline)},
  publisher: ${JSON.stringify(brand.publisher)},
  repo: ${JSON.stringify(brand.repo)},
  shortcut: Object.freeze({
    macos: ${JSON.stringify(brand.shortcut.macos)},
    other: ${JSON.stringify(brand.shortcut.other)},
  }),
  paletteGroup: ${JSON.stringify(brand.paletteGroup)},
  paletteWords: ${JSON.stringify(brand.paletteWords)},
});

export const MOD_SLUG = BRAND.slug;
export const DISPLAY_NAME = BRAND.name;
export const SHORT_NAME = BRAND.shortName;
export const PUBLISHER = BRAND.publisher;

export const SHARED_PREFIX = \`\${MOD_SLUG}.\`;
export const sharedKey = (name) => \`\${SHARED_PREFIX}\${name}\`;

export const DATA_SUBDIR = \`data/\${MOD_SLUG}\`;
export const CONFIG_FILENAME = \`\${MOD_SLUG}.json\`;
export const OPEN_ACTION = \`mod.open:\${MOD_SLUG}\`;
export const modCommand = (action) => \`\${MOD_SLUG}.\${action}\`;
export const modAsset = (relPath) => \`mods/\${MOD_SLUG}/\${relPath}\`;
export const modIcon = (iconName) => \`mods/\${MOD_SLUG}/icons/\${iconName}.svg\`;
`;
}

function generateModJson(brand) {
  return `${JSON.stringify(
    {
      place: "none",
      title: brand.name,
      overlay: {
        kind: "dialog",
        width: 760,
        height: 540,
      },
      palette: [
        {
          title: brand.name,
          command: "mod.open",
          args: {
            name: brand.slug,
          },
          group: brand.paletteGroup,
          words: brand.paletteWords,
        },
      ],
    },
    null,
    2,
  )}\n`;
}

function generateKeysJson(brand) {
  return `${JSON.stringify(
    {
      global: {
        [brand.shortcut.macos]: `mod.open:${brand.slug}`,
      },
    },
    null,
    2,
  )}\n`;
}

function parseArgs(argv) {
  const opts = {
    slug: null,
    name: null,
    shortName: null,
    tagline: null,
    repo: null,
    shortcutMac: null,
    shortcutOther: null,
    dryRun: false,
    check: false,
    root: path.resolve(__dirname, ".."),
  };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--check") opts.check = true;
    else if (a === "--short") opts.shortName = argv[++i];
    else if (a === "--tagline") opts.tagline = argv[++i];
    else if (a === "--repo") opts.repo = argv[++i];
    else if (a === "--shortcut-mac") opts.shortcutMac = argv[++i];
    else if (a === "--shortcut-other") opts.shortcutOther = argv[++i];
    else if (a === "--root") opts.root = path.resolve(argv[++i]);
    else if (a === "-h" || a === "--help") {
      console.log(
        'Usage: node scripts/rebrand.mjs <slug> "<Display Name>" [--short ...] [--tagline ...] [--repo ...] [--dry-run] [--check] [--root <dir>]',
      );
      process.exit(0);
    } else if (a.startsWith("--")) {
      throw new Error(`Unknown option: ${a}`);
    } else {
      positional.push(a);
    }
  }
  if (positional[0]) opts.slug = positional[0];
  if (positional[1]) opts.name = positional[1];
  return opts;
}

export function validateSlug(slug) {
  if (typeof slug !== "string" || !SLUG_RE.test(slug)) {
    throw new Error(`Invalid mod slug "${slug}". Must match ${SLUG_RE} (lowercase letters, digits, hyphens).`);
  }
  if (SHIPPED_HERDR_MODS.has(slug)) {
    throw new Error(`Mod slug "${slug}" collides with a Herdr shipped mod name.`);
  }
}

export function checkConsistency(root) {
  const errors = [];
  const brandPath = path.join(root, "brand.json");
  if (!fs.existsSync(brandPath)) {
    return [`Missing brand.json at ${brandPath}`];
  }
  const brand = JSON.parse(fs.readFileSync(brandPath, "utf8"));
  try {
    validateSlug(brand.slug);
  } catch (err) {
    errors.push(err.message);
  }

  const modsDir = path.join(root, "mods");
  const modEntries = fs.existsSync(modsDir)
    ? fs
        .readdirSync(modsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
    : [];
  if (modEntries.length !== 1 || modEntries[0] !== brand.slug) {
    errors.push(`Expected mods/ to contain only [${brand.slug}], found [${modEntries.join(", ")}]`);
  }

  const modDir = path.join(modsDir, brand.slug);
  const brandJsPath = path.join(modDir, "brand.js");
  if (!fs.existsSync(brandJsPath) || fs.readFileSync(brandJsPath, "utf8") !== generateBrandJs(brand)) {
    errors.push(`mods/${brand.slug}/brand.js is out of sync with brand.json`);
  }

  const modJsonPath = path.join(modDir, "mod.json");
  if (!fs.existsSync(modJsonPath) || fs.readFileSync(modJsonPath, "utf8") !== generateModJson(brand)) {
    errors.push(`mods/${brand.slug}/mod.json is out of sync with brand.json`);
  }

  const keysJsonPath = path.join(root, "keys.json");
  if (!fs.existsSync(keysJsonPath) || fs.readFileSync(keysJsonPath, "utf8") !== generateKeysJson(brand)) {
    errors.push(`keys.json is out of sync with brand.json`);
  }

  const pkgPath = path.join(root, "package.json");
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    if (pkg.name !== brand.repo) {
      errors.push(`package.json name "${pkg.name}" !== brand.repo "${brand.repo}"`);
    }
  }

  // Verify no mod source file (other than brand.js) hardcodes `mods/<slug>/` or `mod.open:<slug>`.
  if (fs.existsSync(modDir)) {
    for (const file of fs.readdirSync(modDir)) {
      if (!file.endsWith(".js") || file === "brand.js") continue;
      const body = fs.readFileSync(path.join(modDir, file), "utf8");
      if (body.includes(`mods/${brand.slug}/`)) {
        errors.push(`mods/${brand.slug}/${file} hardcodes "mods/${brand.slug}/" instead of using brand.js`);
      }
      if (body.includes(`mod.open:${brand.slug}`)) {
        errors.push(`mods/${brand.slug}/${file} hardcodes "mod.open:${brand.slug}" instead of using OPEN_ACTION`);
      }
      if (body.includes(`data/${brand.slug}`)) {
        errors.push(`mods/${brand.slug}/${file} hardcodes "data/${brand.slug}" instead of using DATA_SUBDIR`);
      }
    }
  }

  for (const docName of ["README.md", "RECIPE.md"]) {
    const docPath = path.join(root, docName);
    if (!fs.existsSync(docPath)) continue;
    const text = fs.readFileSync(docPath, "utf8");
    if (!text.includes(`mods/${brand.slug}`)) {
      errors.push(`${docName} does not reference mods/${brand.slug}`);
    }
    if (!text.includes(brand.name)) {
      errors.push(`${docName} does not reference display name "${brand.name}"`);
    }
  }

  return errors;
}

function replaceDocTokens(text, prev, next) {
  let out = text;
  if (prev.repo && prev.repo !== next.repo) {
    out = out.replace(new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(prev.repo)}(?![A-Za-z0-9_-])`, "g"), next.repo);
  }
  if (prev.slug && prev.slug !== next.slug) {
    // Word-boundary replacement preserves publisher domains like "zeroshotordie.com".
    out = out.replace(new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(prev.slug)}(?![A-Za-z0-9_-])`, "g"), next.slug);
  }
  if (prev.name && prev.name !== next.name) {
    out = out.replace(new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(prev.name)}(?![A-Za-z0-9])`, "g"), next.name);
  }
  if (prev.shortcut?.macos && prev.shortcut.macos !== next.shortcut.macos) {
    out = out.replace(
      new RegExp(`(?<![A-Za-z0-9-])${escapeRegExp(prev.shortcut.macos)}(?![A-Za-z0-9-])`, "g"),
      next.shortcut.macos,
    );
  }
  if (prev.shortcut?.other && prev.shortcut.other !== next.shortcut.other) {
    out = out.replace(
      new RegExp(`(?<![A-Za-z0-9-])${escapeRegExp(prev.shortcut.other)}(?![A-Za-z0-9-])`, "g"),
      next.shortcut.other,
    );
  }
  return out;
}

export function renameMod(opts) {
  const root = opts.root;
  const brandPath = path.join(root, "brand.json");
  const prev = JSON.parse(fs.readFileSync(brandPath, "utf8"));

  const nextSlug = (opts.slug || prev.slug).trim().toLowerCase();
  validateSlug(nextSlug);
  const nextName = (opts.name || prev.name).trim();
  if (!nextName) throw new Error("Display name must be non-empty.");

  const next = {
    ...prev,
    slug: nextSlug,
    name: nextName,
    shortName: (opts.shortName || nextName).trim(),
    // The tagline names the product: without a new one, the old one follows the new name.
    tagline: (opts.tagline || prev.tagline.replaceAll(prev.name, nextName)).trim(),
    repo: (opts.repo || `herdr-${nextSlug}`).trim(),
    shortcut: {
      macos: (opts.shortcutMac || prev.shortcut.macos).trim(),
      other: (opts.shortcutOther || prev.shortcut.other).trim(),
    },
  };

  const oldModDir = path.join(root, "mods", prev.slug);
  const newModDir = path.join(root, "mods", next.slug);

  const actions = [];
  if (prev.slug !== next.slug) {
    actions.push(`rename mods/${prev.slug}/ -> mods/${next.slug}/`);
  }
  actions.push(
    `write brand.json (${next.slug} / "${next.name}")`,
    `write mods/${next.slug}/brand.js`,
    `write mods/${next.slug}/mod.json`,
    `write keys.json`,
    `update package.json (${next.repo})`,
    `update README.md, RECIPE.md, SECURITY.md & docs/reference.md`,
  );

  if (opts.dryRun) {
    return { prev, next, actions, dryRun: true };
  }

  if (prev.slug !== next.slug) {
    if (!fs.existsSync(oldModDir)) {
      throw new Error(`Expected existing mod folder at ${oldModDir}`);
    }
    if (fs.existsSync(newModDir)) {
      throw new Error(`Destination mod folder already exists: ${newModDir}`);
    }
    fs.renameSync(oldModDir, newModDir);
  }

  fs.writeFileSync(brandPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  fs.writeFileSync(path.join(newModDir, "brand.js"), generateBrandJs(next), "utf8");
  fs.writeFileSync(path.join(newModDir, "mod.json"), generateModJson(next), "utf8");
  fs.writeFileSync(path.join(root, "keys.json"), generateKeysJson(next), "utf8");

  const pkgPath = path.join(root, "package.json");
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    pkg.name = next.repo;
    pkg.description = next.tagline;
    if (prev.repo && prev.repo !== next.repo) {
      const repoRe = new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(prev.repo)}(?![A-Za-z0-9_-])`, "g");
      if (pkg.repository && typeof pkg.repository.url === "string") {
        pkg.repository.url = pkg.repository.url.replace(repoRe, next.repo);
      }
      if (typeof pkg.homepage === "string") {
        pkg.homepage = pkg.homepage.replace(repoRe, next.repo);
      }
      if (pkg.bugs && typeof pkg.bugs.url === "string") {
        pkg.bugs.url = pkg.bugs.url.replace(repoRe, next.repo);
      }
    }
    fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
  }

  for (const docName of ["README.md", "RECIPE.md", "SECURITY.md", "docs/reference.md"]) {
    const docPath = path.join(root, docName);
    if (!fs.existsSync(docPath)) continue;
    const raw = fs.readFileSync(docPath, "utf8");
    const updated = replaceDocTokens(raw, prev, next);
    fs.writeFileSync(docPath, updated, "utf8");
  }

  const remaining = checkConsistency(root);
  if (remaining.length > 0) {
    throw new Error(`Post-rename consistency check failed:\n- ${remaining.join("\n- ")}`);
  }

  return { prev, next, actions, dryRun: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.check) {
      const errs = checkConsistency(opts.root);
      if (errs.length > 0) {
        console.error("Brand consistency check FAILED:");
        for (const e of errs) console.error(`  - ${e}`);
        process.exit(1);
      }
      console.log("Brand consistency check passed.");
      process.exit(0);
    }
    if (!opts.slug || !opts.name) {
      console.error('Usage: node scripts/rebrand.mjs <slug> "<Display Name>" [--dry-run] [--check]');
      process.exit(1);
    }
    const res = renameMod(opts);
    console.log(res.dryRun ? "Dry run planned actions:" : "Rebrand completed cleanly:");
    for (const a of res.actions) console.log(`  - ${a}`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
