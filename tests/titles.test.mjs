import assert from "node:assert/strict";
import test from "node:test";
import {
  copyModBesideHost,
  importMod,
  isRewriteFolderStep,
  readBrand,
  rememberedFiles,
  rewriteFolder,
} from "./helpers.mjs";

// RT-12 (decision D10). A title is made from the typed text or from a model's answer, and it ends
// up in a tab, a toast, a space's name and a CLI's argument list. It must not be able to pass for
// one of the CLI's own options, garble a terminal, or flip the direction the line is read in.

const HOST_KEY = "__titlesTestHost";
const { importCopy, remove } = copyModBesideHost(HOST_KEY);
test.after(remove);

const triage = await importCopy("triage.js");
const catalog = await importMod("catalog.js");
const { cleanLabel } = catalog;
const DISPLAY_NAME = readBrand().name;

const ESC = "\u001B";
const DIRECTION_MARKS = [
  "\u061C",
  "\u200E",
  "\u200F",
  "\u202A",
  "\u202B",
  "\u202C",
  "\u202D",
  "\u202E",
  "\u2066",
  "\u2067",
  "\u2068",
  "\u2069",
];
const DASHES = [
  "-",
  "\u2010",
  "\u2011",
  "\u2012",
  "\u2013",
  "\u2014",
  "\u2015",
  "\u2212",
  "\uFE58",
  "\uFE63",
  "\uFF0D",
];
const hex = (text) =>
  [...text].map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`).join(" ");

const HOSTILE = [
  "--dangerously-skip-permissions do it",
  "-p quick",
  "--help",
  "-- --model other",
  ` \t--name x`,
  `${ESC}c reset the terminal`,
  `${ESC}[31mred${ESC}[0m`,
  `${ESC}]0;window title\u0007`,
  "bell\u0007 and delete\u007F",
  "first\nsecond",
  "first\r\nsecond",
  "first\u2028second\u2029third",
  "next line\u0085mark and \u009B CSI",
  "\u202Etxt.exe safe name",
  `\u202E--help`,
  `${ESC}--help`,
  "\u0000--help",
  "\u2066--version\u2069",
  "\u2014 an em dash first",
  "\uFF0D\uFF0Dfullwidth",
  "\uD83D broken half",
  "broken half \uDE80 inside",
  "",
  "   ",
  "---",
  "\u202E\u202D",
  `${ESC}${ESC}`,
];

test("an ordinary title is left as it is", () => {
  for (const title of [
    "Fix login",
    "Lead: Optimize checkout coupons",
    "re-run the build - twice",
    "Añadir caché a la página",
    "修复登录问题",
    "שלום עולם",
    "Ship it 🚀",
    "Family 👨‍👩‍👧 photo sorter",
    "v2.1 (beta) #42",
  ]) {
    assert.equal(cleanLabel(title), title);
  }
});

test("control characters become a space, so words on two lines stay two words", () => {
  assert.equal(cleanLabel("first\nsecond"), "first second");
  assert.equal(cleanLabel("first\r\n\tsecond"), "first second");
  assert.equal(cleanLabel("first\u2028second\u2029third"), "first second third");
  assert.equal(cleanLabel("next\u0085line"), "next line");
  assert.equal(cleanLabel(`${ESC}c reset`), "c reset");
  assert.equal(cleanLabel(`${ESC}[31mred${ESC}[0m`), "[31mred [0m");
  assert.equal(cleanLabel("a\u0000b\u0007c\u007Fd\u009Be"), "a b c d e");
});

for (const mark of DIRECTION_MARKS) {
  test(`the text-direction mark ${hex(mark)} is taken out`, () => {
    assert.equal(cleanLabel(`${mark}txt.exe${mark} safe${mark}`), "txt.exe safe");
  });
}

for (const dash of DASHES) {
  test(`a title cannot start with the dash ${hex(dash)}`, () => {
    assert.equal(cleanLabel(`${dash}${dash}help me`), "help me");
    assert.equal(cleanLabel(` ${dash} ${dash}${dash} help me`), "help me");
    assert.equal(cleanLabel(`help${dash}me ${dash} now`), `help${dash}me ${dash} now`, "a dash further in is kept");
  });
}

test("a dash hidden behind a character that is removed is still a leading dash", () => {
  assert.equal(cleanLabel("\u202E--help"), "help");
  assert.equal(cleanLabel(`${ESC}--help`), "help");
  assert.equal(cleanLabel("\u0000-\u200F-help"), "help");
  assert.equal(cleanLabel("\n\n--dangerously-skip-permissions do it"), "dangerously-skip-permissions do it");
});

test("a cut never leaves half a character, and half a character that comes in is dropped", () => {
  assert.equal(cleanLabel("abc🚀def", 4), "abc");
  assert.equal(cleanLabel("abc🚀def", 5), "abc🚀");
  assert.equal(cleanLabel("\uD83D broken"), "broken");
  assert.equal(cleanLabel("broken \uDE80 half"), "broken half");
  assert.equal(cleanLabel("🚀".repeat(40), 48), "🚀".repeat(24));
});

test("nothing left after cleaning is an empty title", () => {
  for (const title of ["", "   ", "---", "\u202E\u202D", `${ESC}${ESC}`, "\n-\n", null, undefined]) {
    assert.equal(cleanLabel(title), "");
  }
});

test("whatever comes in: no control character, no direction mark, no leading dash, no half character, within the length", () => {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the pattern is there to find control characters
  const forbidden = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;
  const combined = [...HOSTILE];
  for (const a of HOSTILE) for (const b of HOSTILE.slice(0, 8)) combined.push(a + b, `${a} ${b}`);

  for (const title of combined) {
    for (const max of [undefined, 48, 5, 1]) {
      const clean = cleanLabel(title, max);
      const shown = JSON.stringify(title);

      assert.equal(forbidden.test(clean), false, shown);
      assert.equal(DASHES.includes(clean[0]), false, shown);
      assert.equal(clean, clean.trim(), shown);
      assert.equal(clean.isWellFormed(), true, shown);
      assert.equal(clean.length <= (max ?? Infinity), true, shown);
      assert.equal(cleanLabel(clean, max), clean, `cleaning twice changes ${shown}`);
    }
  }
});

test("Claude Code gets the name as one --name=<title> token", () => {
  const { argv } = catalog.buildLaunchCommand({
    harness: "claude",
    model: "sonnet",
    effort: "medium",
    title: "Fix login",
    prompt: "x",
  });

  assert.deepEqual(argv, ["claude", "--model", "sonnet", "--effort", "medium", "--name=Fix login", "--", "x"]);
});

test("Pi gets the name as two tokens, because it refuses --name=<title>", () => {
  const { argv } = catalog.buildLaunchCommand({ harness: "pi", title: "Fix login", prompt: "x" });

  assert.deepEqual(argv.slice(-4), ["--name", "Fix login", "--", "x"]);
});

for (const harness of ["claude", "pi"]) {
  for (const title of HOSTILE) {
    test(`${harness}: the title ${JSON.stringify(title)} cannot add an option to the command`, () => {
      const plain = catalog.buildLaunchCommand({ harness, prompt: "x" }).argv;

      const { argv } = catalog.buildLaunchCommand({ harness, title, prompt: "x" });

      const clean = cleanLabel(title, 48);
      const name = !clean ? [] : harness === "claude" ? [`--name=${clean}`] : ["--name", clean];
      assert.deepEqual(argv, [...plain.slice(0, -2), ...name, "--", "x"]);
    });
  }
}

test("the name handed to a CLI is at most 48 characters", () => {
  const { argv } = catalog.buildLaunchCommand({ harness: "claude", title: "word ".repeat(30), prompt: "x" });

  assert.equal(
    argv.find((a) => a.startsWith("--name=")),
    `--name=${"word ".repeat(30).slice(0, 48).trim()}`,
  );
});

// ---- the launch itself: tab, space name and toast ----

const never = () => new Promise(() => {});
function installHost(translatorTitle = null) {
  const host = { launches: [], toasts: [] };
  const brief = { title: translatorTitle, rewritten_prompt: "Profile coupon loading on checkout.", workstreams: [] };
  globalThis[HOST_KEY] = {
    home: "/srv/sandbox/person",
    appHome: "/srv/sandbox/app",
    platform: "linux",
    run: (name, args) => void host.launches.push({ name, args }),
    notify: (toast) => host.toasts.push(toast),
    ...rememberedFiles(),
    async exec(bin, args) {
      if (isRewriteFolderStep(bin, args))
        return { code: 0, stdout: `${rewriteFolder("/srv/sandbox/person")}\n`, stderr: "" };
      if (bin === "claude") return { code: 0, stdout: JSON.stringify({ structured_output: brief }), stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
  };
  return host;
}
const job = (extra = {}) => ({
  rawPrompt: "fix the login page",
  launchMode: "raw",
  spaceId: "space-1",
  spaceName: "storefront",
  folder: "/srv/sandbox/storefront",
  jevEnabled: false,
  jevAvailable: false,
  availableHarnesses: catalog.resolveAvailableHarnesses([
    { key: "claude", name: "claude", run: ["claude"], installed: true },
  ]),
  authMap: { claude: { status: "ready" } },
  ...extra,
});
const dispatch = (j) => triage.executeDispatch(j, () => {}, { sleep: never });
const MESSY_PROMPT =
  "hey so our checkout page is kinda sluggish and i think maybe we should rethink how we load coupons and also make sure mobile spacing looks clean and add tests so it doesnt break again";

test("typed text that starts like an option: the tab, the toast and the CLI's name start with a letter", async () => {
  const host = installHost();

  await dispatch(job({ rawPrompt: "--dangerously-skip-permissions do it" }));

  const { args } = host.launches[0];
  assert.equal(args.name, "dangerously-skip-permissions do it");
  assert.equal(args.argv.includes("--name=dangerously-skip-permissions do it"), true);
  assert.equal(
    args.argv.slice(0, -2).some((a) => a.startsWith("--dangerously")),
    false,
  );
  assert.equal(host.toasts[0].title, `${DISPLAY_NAME} · dangerously-skip-permissions do it`);
  // The typed text itself is not touched: it is the last argument, after the `--` that ends the options.
  assert.deepEqual(args.argv.slice(-2), ["--", "--dangerously-skip-permissions do it"]);
});

test("a rewrite that answers with a hostile title: escape codes, direction marks and the dash are gone everywhere", async () => {
  const host = installHost(`\u202E${ESC}]0;--help\u0007\nsecond line`);

  const res = await dispatch(job({ rawPrompt: MESSY_PROMPT, launchMode: "translate", createNewSpace: true }));

  assert.equal(res.usedRewrite, true);
  const { name, args } = host.launches[0];
  assert.equal(name, "space.new");
  const shown = "]0;--help second line";
  assert.equal(args.tab, shown);
  assert.equal(args.name, shown);
  assert.equal(args.argv.includes(`--name=${shown}`), true);
  assert.equal(host.toasts[0].title, `${DISPLAY_NAME} · ${shown}`);
});

test("a title with nothing left after cleaning falls back to the mod's name", async () => {
  const host = installHost();

  await dispatch(job({ rawPrompt: `--- ${ESC}` }));

  assert.equal(host.launches[0].args.name, DISPLAY_NAME);
  assert.equal(host.toasts[0].title, `${DISPLAY_NAME} · ${DISPLAY_NAME}`);
});

test("a new space is named with a clean name", async () => {
  const host = installHost();

  await dispatch(job({ createNewSpace: true, newSpaceName: `\u202E--shop${ESC}c\nfront` }));

  assert.equal(host.launches[0].args.name, "shop c front");
});

test("the toast names the space without its control characters and direction marks", async () => {
  const host = installHost();

  await dispatch(job({ spaceName: `store\u202Efront${ESC}[2J\nReady` }));

  assert.equal(host.toasts[0].body.includes(" in storefront [2J Ready"), true, host.toasts[0].body);
});
