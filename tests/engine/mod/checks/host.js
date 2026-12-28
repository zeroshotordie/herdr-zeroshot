// A stand-in for Herdr's own calls. The mod's files that talk to Herdr import them from "herdr";
// tests/engine/in-engine.mjs copies those files into the throwaway mod with that import pointed
// here, so that a launch can run from its first step to its last where no host call is real:
// inside Herdr's engine, and in Node for the answers to compare with. It answers for one made-up
// computer and keeps what it was asked. Imports nothing; plain JavaScript only.

/** The computer of the launch under way, and everything the mod asked of it since `setScene`. */
export const scene = { platform: "linux", program: null, files: new Map(), asked: [] };

/**
 * Starts a launch on a computer of its own: no files yet, nothing asked yet.
 * @param {{ platform?: string, program: (bin: string, args: string[]) => unknown }} computer
 *   `program` answers for every program the mod starts, as the host would: `{ code, stdout, stderr }`
 */
export function setScene({ platform = "linux", program }) {
  Object.assign(scene, { platform, program, files: new Map(), asked: [] });
}

const onWindows = () => scene.platform === "windows";

export const checking = () => false;
export const home = () => (onWindows() ? "C:\\Users\\sandbox-user" : "/srv/sandbox/person");
export const appHome = () => (onWindows() ? "C:\\Users\\sandbox-user\\AppData\\Roaming\\app" : "/srv/sandbox/app");
export const window = () => ({ platform: scene.platform });
/** No space is open on it: a launch reads the list only to know what was there before. */
export const spaces = () => [];

export function run(name, args) {
  scene.asked.push({ call: "run", name, args });
}

export function notify(toast) {
  scene.asked.push({ call: "notify", toast });
}

export async function readTextFile(file) {
  return scene.files.get(file) ?? null;
}

export async function writeTextFile(file, text) {
  scene.asked.push({ call: "writeTextFile", file, text });
  scene.files.set(file, text);
}

export async function exec(bin, args = [], options = {}) {
  scene.asked.push({ call: "exec", bin, args, options });
  return scene.program(bin, args);
}
