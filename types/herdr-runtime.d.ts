// Stand-in for the declarations the Herdr app writes next to an installed mod (gpui-kit.d.ts:
// git-ignored, rewritten on every run, different per app version). Everything the app provides
// is `any` here, so the check covers the mod's own logic and says nothing about the app's API.
// To check against the real API, run tsc on the jsconfig.json the app wrote inside the mod folder.
declare module "herdr";
declare module "gpui-kit";
declare module "gpui-base";
// biome-ignore lint/suspicious/noExplicitAny: the app's fetch is deliberately untyped here, like the rest of its API
declare function fetch(url: string, options?: any): Promise<any>;
// The one list method newer than ES2022 that the mod uses. The engine has it: the router's rules run
// inside the engine in tests/engine. The rest of ES2023 stays out until the same run has shown it there.
interface Array<T> {
  findLastIndex(predicate: (value: T, index: number, array: T[]) => unknown): number;
}
