// The mod imports host modules that exist only inside the app. This loads a private copy of the mod
// beside stand-in packages, so the real code runs under plain Node against a host the test supplies.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { modDir, readBrand } from "./helpers.mjs";

const HOST_CALLS = [
  "appHome",
  "closeOverlay",
  "exec",
  "focused",
  "home",
  "keys",
  "knownAgents",
  "layout",
  "machines",
  "nextCommand",
  "notify",
  "openOverlay",
  "panes",
  "pickFiles",
  "pickFolder",
  "props",
  "readTextFile",
  "run",
  "setShared",
  "settings",
  "shared",
  "spaces",
  "theme",
  "window",
  "writeTextFile",
];

/**
 * @param {string} label names the temp folder and the global the stand-in host is read from
 * @param {Record<string, string>} packages extra stand-in packages: name to module source
 * @param {Record<string, (source: string) => string>} edits changes to the copy, by file name: how
 *   a test shows what one changed line of the mod would do, without the mod carrying a switch for it
 * @returns the copy's import function, a setter for the host object, and a cleanup to run after
 */
export function createModSandbox(label, packages = {}, edits = {}) {
  const hostKey = `__modSandboxHost_${label}`;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `herdr-mod-${label}-`));
  const copy = path.join(root, "mods", readBrand().slug);
  fs.mkdirSync(copy, { recursive: true });
  for (const name of fs.readdirSync(modDir())) {
    if (name.endsWith(".js")) fs.copyFileSync(path.join(modDir(), name), path.join(copy, name));
  }
  for (const [name, edit] of Object.entries(edits)) {
    const file = path.join(copy, name);
    const source = fs.readFileSync(file, "utf8");
    const edited = edit(source);
    if (edited === source) throw new Error(`the edit to ${name} changed nothing`);
    fs.writeFileSync(file, edited);
  }
  const hostSource = [
    `const host = () => globalThis[${JSON.stringify(hostKey)}];`,
    "export const checking = () => false;",
    ...HOST_CALLS.map((name) => `export const ${name} = (...args) => host().${name}(...args);`),
  ].join("\n");
  for (const [name, source] of Object.entries({ herdr: hostSource, ...packages })) {
    const dir = path.join(root, "node_modules", name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, type: "module", exports: "./index.js" }));
    fs.writeFileSync(path.join(dir, "index.js"), source);
  }
  return {
    importCopy: (name) => import(pathToFileURL(path.join(copy, name)).href),
    setHost: (host) => {
      globalThis[hostKey] = host;
      return host;
    },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

const later = (fn) =>
  new Promise((resolve, reject) => {
    setImmediate(() => {
      try {
        resolve(fn());
      } catch (err) {
        reject(err);
      }
    });
  });

export const SANDBOX_HOME = "/home/sandbox-user";

/**
 * An in-memory host. Like the real one, file calls finish on a later turn of the event loop, a
 * missing file reads as null, and a write is refused when the file changed since the caller read it.
 */
export function memoryHost({ files = {}, platform = "macos", exec = null } = {}) {
  const host = {
    files: new Map(Object.entries(files)),
    execs: [],
    toasts: [],
    home: () => SANDBOX_HOME,
    appHome: () => `${SANDBOX_HOME}/.config/herdr-app`,
    window: () => ({ platform }),
    notify: (toast) => host.toasts.push(toast),
    readTextFile: (file) => later(() => (host.files.has(file) ? host.files.get(file) : null)),
    writeTextFile: (file, text, expected) =>
      later(() => {
        const current = host.files.has(file) ? host.files.get(file) : null;
        if (expected !== undefined && current !== expected) throw new Error("the file changed since it was read");
        host.files.set(file, text);
      }),
    exec: (bin, args, opts) => {
      host.execs.push({ bin, args, opts });
      return later(() => (exec ? exec(bin, args, opts) : { code: 1, stdout: "", stderr: "" }));
    },
  };
  return host;
}
