import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");

export function readBrand(root = REPO_ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, "brand.json"), "utf8"));
}

export function modDir(root = REPO_ROOT) {
  const brand = readBrand(root);
  return path.join(root, "mods", brand.slug);
}

/** The text of one of the mod's files, for a test that holds two files against each other. */
export function readModSource(filename, root = REPO_ROOT) {
  return fs.readFileSync(path.join(modDir(root), filename), "utf8");
}

export async function importMod(filename, root = REPO_ROOT) {
  const full = path.join(modDir(root), filename);
  return await import(pathToFileURL(full).href);
}

/** The private base the rewrite step makes its folders in, straight under the account's home. */
export const REWRITE_BASE_NAME = `.${readBrand().slug}-rewrite`;

/** True for the one command that makes the rewrite's folder, on any system. */
export const isRewriteFolderStep = (bin, args = []) =>
  (bin === "sh" && String(args.at(-1)).includes("rewrite.")) ||
  (bin === "powershell" && String(args.at(-1)).includes("New-Item"));

/** What that command prints on a stand-in host: the nth new folder in the base under `home`. */
export const rewriteFolder = (home, n = 1, separator = "/") =>
  [home, REWRITE_BASE_NAME, `rewrite.${String(n).padStart(12, "0")}`].join(separator);

/**
 * The file calls of a stand-in host. Like the real one it gives back what was written: the History
 * line of a launch is read back after its first write, and a host that forgets it reads as a lost
 * line. `seed` maps a path to the text already in that file.
 */
export function rememberedFiles(seed = {}) {
  const files = new Map(Object.entries(seed));
  return {
    files,
    readTextFile: async (file) => files.get(file) ?? null,
    writeTextFile: async (file, text) => void files.set(file, text),
  };
}

const HOST_CALLS = ["exec", "run", "notify", "readTextFile", "writeTextFile"];

/**
 * The host module ("herdr") exists only inside the app, so a module that imports it cannot load
 * under plain Node. This puts a private copy of the mod beside a stand-in host package whose every
 * call is forwarded to `globalThis[hostKey]`, which each test installs for itself. `standIns` maps
 * a file name of the mod to source that takes its place in the copy, for a test that needs to see
 * what one module hands to another.
 */
export function copyModBesideHost(hostKey, standIns = {}) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-mod-host-"));
  const modCopy = path.join(sandbox, "mods", readBrand().slug);
  fs.mkdirSync(modCopy, { recursive: true });
  for (const name of fs.readdirSync(modDir())) {
    if (name.endsWith(".js")) fs.copyFileSync(path.join(modDir(), name), path.join(modCopy, name));
  }
  for (const [name, source] of Object.entries(standIns)) fs.writeFileSync(path.join(modCopy, name), source);
  const hostPkg = path.join(sandbox, "node_modules", "herdr");
  fs.mkdirSync(hostPkg, { recursive: true });
  fs.writeFileSync(
    path.join(hostPkg, "package.json"),
    JSON.stringify({ name: "herdr", type: "module", exports: "./index.js" }),
  );
  fs.writeFileSync(
    path.join(hostPkg, "index.js"),
    [
      `const host = () => globalThis.${hostKey};`,
      "export const checking = () => false;",
      "export const home = () => host().home;",
      "export const appHome = () => host().appHome;",
      "export const window = () => ({ platform: host().platform });",
      "export const spaces = () => host().spaces?.() ?? [];",
      ...HOST_CALLS.map((name) => `export const ${name} = (...args) => host().${name}(...args);`),
      "",
    ].join("\n"),
  );
  return {
    importCopy: (name) => import(pathToFileURL(path.join(modCopy, name)).href),
    remove: () => fs.rmSync(sandbox, { recursive: true, force: true }),
  };
}

/**
 * The host's sleep, a hundred times faster, so tests exercise time limits without waiting. Before
 * its timer starts it lets the event loop turn a hundred times: work that needs no real time, like
 * a read or a write on an in-memory host, has then always finished before the limit it is raced
 * against, however busy the machine is. Work that never finishes still loses the race, as it must.
 */
export async function fastSleep(ms) {
  for (let turn = 0; turn < 100; turn++) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setTimeout(resolve, Math.min(ms / 100, 60)));
}
