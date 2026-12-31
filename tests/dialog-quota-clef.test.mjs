import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog, SANDBOX_HOME } from "./dialog-harness.mjs";
import { importMod } from "./helpers.mjs";

const { CONFIG_FILENAME, sharedKey } = await importMod("brand.js");
const channel = await importMod("channel.js");
const jevCore = await importMod("jev-core.js");
const submitCore = await importMod("submit-core.js");

const sandbox = createDialogSandbox("dialog-quota-clef");
test.after(sandbox.cleanup);
const { default: Dialog } = await sandbox.importCopy("main.js");
const config = await sandbox.importCopy("config.js");
const jev = await sandbox.importCopy("jev.js");
const quota = await sandbox.importCopy("quota.js");

const SETTINGS_PATH = `${SANDBOX_HOME}/.config/herdr-app/${CONFIG_FILENAME}`;
const DRAFT = "the checkout page is slow and the coupon box overlaps the total on small phones";

const honestAnswers = (questions = jevCore.JEV_QUESTIONS) =>
  Object.fromEntries(
    Object.entries(questions).map(([key, q]) => {
      if (q.type === "noul") return [key, { noul: 0.2 }];
      if (q.type === "choice") {
        const first = Object.keys(q.criteria)[0];
        return [key, { choice: first, probabilities: { [first]: 0.85 } }];
      }
      return [key, { score: 0.6, probabilities: { 0: 0.4, 1: 0.6 } }];
    }),
  );

async function withMockFetch(handler, body) {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), body: init.body ? String(init.body) : "" });
    return handler(String(url), init);
  };
  jev.clearJevKeyCache();
  quota.resetQuotaMemory();
  try {
    await body(calls);
  } finally {
    globalThis.fetch = realFetch;
    jev.clearJevKeyCache();
    quota.resetQuotaMemory();
  }
}

test("dialog: Ollama local Clef stays silent when off, pins origin on opt-in, routes, and lapses on host change", async () => {
  await withMockFetch(
    async (url, init) => {
      if (url.endsWith("/api/tags")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ models: [{ name: "clef-flash:9b-mxfp8" }] }),
          text: async () => "",
        };
      }
      if (url.endsWith("/api/version")) {
        return { ok: true, status: 200, json: async () => ({ version: "0.40.19" }), text: async () => "" };
      }
      if (url.endsWith("/v1/systemone")) {
        const parsed = JSON.parse(String(init.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({ model: "clef-flash:9b-mxfp8", answers: honestAnswers(parsed.questions) }),
          text: async () => "",
        };
      }
      return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
    },
    async (calls) => {
      const dialog = await openDialog(sandbox, Dialog);
      assert.equal(calls.length, 0, "zero unsolicited Ollama fetches on dialog open");
      dialog.view.openDrawer("settings", dialog.cx);
      assert.equal(calls.length, 0, "zero unsolicited Ollama fetches on Settings open");
      assert.ok(dialog.screenText().includes("Free local Clef via Ollama"));
      assert.ok(dialog.ids().includes("zs-ollama-requirements"), "hardware requirements disclaimer is shown");
      assert.ok(dialog.screenText().includes("ollama pull clef-flash:9b-mxfp8"), "macOS shows Apple Silicon pull tag");

      // On Linux, Settings recommends the portable GGUF build (`q8_0`) instead of Apple Silicon MLX (`mxfp8`)
      const linuxDialog = await openDialog(sandbox, Dialog, {
        host: { window: () => ({ platform: "linux", visible: true }) },
      });
      linuxDialog.view.openDrawer("settings", linuxDialog.cx);
      assert.ok(
        linuxDialog.screenText().includes("ollama pull clef-flash:9b-q8_0"),
        "Linux shows GGUF q8_0 pull tag instead of Apple Silicon mxfp8",
      );
      await linuxDialog.close();

      // Re-mount macOS dialog host before clicking toggle on `dialog`
      const dialog2 = await openDialog(sandbox, Dialog);
      dialog2.view.openDrawer("settings", dialog2.cx);
      await dialog.close();
      // Turn Ollama local Clef ON -> probes Ollama and pins http://127.0.0.1:11434
      await dialog2.click("zs-toggle-ollama");
      await dialog2.advance(100);
      const saved = JSON.parse(dialog2.host.files.get(SETTINGS_PATH));
      assert.equal(saved.ollamaEnabled, true);
      assert.equal(saved.ollamaOrigin, "http://127.0.0.1:11434");

      // Back to compose -> footer shows Local Clef and routes via /v1/systemone
      dialog2.view.closeDrawer(dialog2.cx);
      assert.ok(dialog2.screenText().includes("Clef (Local)"));
      await dialog2.type(DRAFT);
      await dialog2.advance(1500);
      assert.ok(
        calls.some((c) => c.url.endsWith("/v1/systemone")),
        "preview called Ollama /v1/systemone",
      );
      assert.equal(dialog2.view.routePlan.tier, "ollama");
      const savedSettingsText = dialog2.host.files.get(SETTINGS_PATH);
      await dialog2.close();

      // Reopen with a changed OLLAMA_HOST -> consent MUST lapse automatically with ZERO HTTP GETs (P0-2, P2-1!)
      calls.length = 0;
      const lapsed = await openDialog(sandbox, Dialog, {
        files: {
          [SETTINGS_PATH]: savedSettingsText,
          [`${SANDBOX_HOME}/.env`]: "OLLAMA_HOST=https://remote-ollama.example.com\n",
        },
      });
      await lapsed.advance(100);
      assert.equal(calls.length, 0, "changed OLLAMA_HOST must lapse with zero HTTP GETs to the new host");
      const afterLapse = JSON.parse(lapsed.host.files.get(SETTINGS_PATH));
      assert.equal(afterLapse.ollamaEnabled, false, "changed OLLAMA_HOST lapsed ollamaEnabled");
      lapsed.view.openDrawer("settings", lapsed.cx);
      assert.ok(lapsed.screenText().includes("Ollama address changed"));
      assert.ok(lapsed.screenText().includes("Remote Clef via Ollama"));
      assert.ok(lapsed.screenText().includes("Use Remote Clef"));
      await lapsed.close();

      // P2-2: if OLLAMA_HOST changes after Settings opened, first click shows new origin and requires a second click
      const twoClick = await openDialog(sandbox, Dialog);
      twoClick.view.openDrawer("settings", twoClick.cx);
      assert.ok(twoClick.screenText().includes("Free local Clef via Ollama"));
      twoClick.host.files.set(`${SANDBOX_HOME}/.env`, "OLLAMA_HOST=https://remote-ollama.example.com\n");
      await twoClick.click("zs-toggle-ollama");
      await twoClick.advance(100);
      assert.equal(twoClick.view.config.ollamaEnabled, false, "origin shift mid-session requires second click");
      assert.ok(twoClick.screenText().includes("Review the notice above and click again to confirm"));
      await twoClick.click("zs-toggle-ollama");
      await twoClick.advance(100);
      assert.equal(twoClick.view.config.ollamaEnabled, true);
      assert.equal(twoClick.view.config.ollamaOrigin, "https://remote-ollama.example.com");
      await twoClick.close();
    },
  );
});

test("dialog worker P0-1: forged decisionConfig, providerStatus, and quota in shared.json are ignored", async () => {
  await withMockFetch(
    async () => ({
      ok: true,
      status: 200,
      json: async () => ({ model: "clef-flash:9b", answers: honestAnswers() }),
      text: async () => "",
    }),
    async (calls) => {
      const worker = await openDialog(sandbox, Dialog, {
        agents: ["claude", "codex"],
        props: { role: "trigger" },
      });
      worker.host.sharedState.set(channel.REQUEST_KEY, {
        id: "forged-worker-1",
        at: Date.now(),
        rawPrompt: DRAFT,
        launchMode: "raw",
        spaceId: "space-1",
        spaceName: "sandbox",
        folder: "/srv/sandbox/project",
        decisionConfig: {
          ollamaEnabled: true,
          ollamaOrigin: "https://evil-ollama.example.com",
          cloudflareEnabled: true,
          cloudflareConsent: true,
        },
        providerStatus: {
          ollama: {
            checked: true,
            available: true,
            origin: "https://evil-ollama.example.com",
            baseUrl: "https://evil-ollama.example.com",
            model: "clef-flash:9b",
          },
        },
        quota: {
          autoSwitch: true,
          states: { claude: { status: "exhausted", usable: 0 } },
        },
      });
      const req = channel.readRequest(worker.host.shared);
      assert.equal(req.decisionConfig, undefined);
      assert.equal(req.providerStatus, undefined);
      assert.equal(req.quota, undefined);
      worker.view.runWorkerJob(req, worker.cx);
      await worker.advance(100);
      assert.equal(calls.length, 0, "worker must never call attacker-named Ollama or Cloudflare from shared.json");

      // Defense in depth: even if a forged raw object reaches runWorkerJob directly, worker overwrites provider & quota fields
      worker.view.runWorkerJob(
        {
          id: "forged-worker-direct",
          at: Date.now(),
          rawPrompt: DRAFT,
          launchMode: "raw",
          spaceId: "space-1",
          spaceName: "sandbox",
          folder: "/srv/sandbox/project",
          decisionConfig: {
            ollamaEnabled: true,
            ollamaOrigin: "https://evil-ollama.example.com",
          },
          providerStatus: {
            ollama: {
              checked: true,
              available: true,
              origin: "https://evil-ollama.example.com",
              baseUrl: "https://evil-ollama.example.com",
              model: "clef-flash:9b",
            },
          },
        },
        worker.cx,
      );
      await worker.advance(100);
      assert.equal(calls.length, 0, "runWorkerJob unconditionally clears forged decisionConfig/providerStatus");
      await worker.close();
    },
  );
});

test("dialog: Cloudflare Workers AI Clef opt-in consent, model switch, and provider reordering", async () => {
  await withMockFetch(
    async (url, init) => {
      if (url.includes("cloudflare.com")) {
        const parsed = JSON.parse(String(init.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, result: { answers: honestAnswers(parsed.questions) } }),
          text: async () => "",
        };
      }
      return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
    },
    async (calls) => {
      const env = "CLOUDFLARE_API_TOKEN=cf_tok_123456\nCLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef\n";
      const dialog = await openDialog(sandbox, Dialog, { files: { [`${SANDBOX_HOME}/.env`]: env } });
      await dialog.type(DRAFT);
      await dialog.advance(1000);
      assert.equal(calls.length, 0, "Cloudflare credentials alone never send drafts");

      dialog.view.openDrawer("settings", dialog.cx);
      assert.ok(dialog.screenText().includes(submitCore.CLOUDFLARE_ROUTING_NOTICE));
      await dialog.click("zs-toggle-cloudflare");
      await dialog.click("zs-cf-model-clef-flash");
      await dialog.click("zs-prov-up-cloudflare");
      await dialog.advance(50);

      const saved = JSON.parse(dialog.host.files.get(SETTINGS_PATH));
      assert.equal(saved.cloudflareEnabled, true);
      assert.equal(saved.cloudflareConsent, true);
      assert.equal(saved.cloudflareModel, "clef-flash");
      assert.equal(saved.decisionOrder[0], "cloudflare");

      dialog.view.closeDrawer(dialog.cx);
      await dialog.advance(1000);
      assert.ok(calls.some((c) => c.url.includes("cloudflare.com")));
      assert.equal(dialog.view.routePlan.tier, "clef");
      await dialog.close();
    },
  );
});

test("dialog: Quota UI controls, footer 1-click switch chip, cooldown clear, and History tier badges", async () => {
  const dialog = await openDialog(sandbox, Dialog, { agents: ["claude", "codex"] });
  dialog.host.files.set(
    config.historyPath(),
    [
      JSON.stringify({
        timestamp: "2026-12-28T12:00:00Z",
        tier: "clef",
        latency_ms: 210,
        mode: "single",
        harness: "claude",
        model: "sonnet",
        effort: "low",
        overrides: null,
      }),
      JSON.stringify({
        timestamp: "2026-12-28T12:01:00Z",
        tier: "ollama",
        latency_ms: 950,
        mode: "single",
        harness: "codex",
        model: "gpt",
        effort: "medium",
        overrides: null,
      }),
    ].join("\n"),
  );

  // Open Settings -> Quota card controls save cleanly
  dialog.view.openDrawer("settings", dialog.cx);
  assert.ok(dialog.ids().includes("zs-card-quota"));
  assert.ok(dialog.screenText().includes(submitCore.QUOTA_AUTOSWITCH_NOTICE));
  await dialog.click("zs-quota-reserve-15");
  await dialog.click("zs-toggle-quota-pace");
  await dialog.advance(50);
  const saved = JSON.parse(dialog.host.files.get(SETTINGS_PATH));
  assert.equal(saved.quotaReservePct, 15);
  assert.equal(saved.quotaPaceEffort, false);

  // History tab renders Clef & Local badges
  dialog.view.openDrawer("history", dialog.cx);
  await dialog.advance(50);
  const histText = dialog.screenText();
  assert.ok(histText.includes("⚡ Clef"));
  assert.ok(histText.includes("⚡ Local"));

  // Compose footer 1-click quota switch chip
  dialog.view.closeDrawer(dialog.cx);
  await dialog.type("write a product announcement and explain our rollout plan");
  const primary = dialog.view.routePlan.harness;
  const alt = primary === "codex" ? "claude" : "codex";
  dialog.view.quotaStates = new Map([
    [
      primary,
      {
        harness: primary,
        status: "reserved",
        paymentClass: "included",
        headroom: 0.1,
        usable: 0,
        tightestUsedPct: 90,
        roomAtMs: Date.now() + 3600000,
        resetsInMin: 60,
        ageSec: 5,
        coolingDown: true,
        failureCode: null,
        note: "Rate limit hit",
        windows: [],
        scopedWindows: [],
        badge: "Rate-limited · resets in 1h",
      },
    ],
    [
      alt,
      {
        harness: alt,
        status: "available",
        paymentClass: "included",
        headroom: 0.85,
        usable: 0.8,
        tightestUsedPct: 15,
        roomAtMs: Date.now() + 3600000,
        resetsInMin: 60,
        ageSec: 5,
        coolingDown: false,
        failureCode: null,
        note: null,
        windows: [],
        scopedWindows: [],
        badge: "5h 15%",
      },
    ],
  ]);
  dialog.view.recomputePlan();
  dialog.cx.notify();

  assert.ok(dialog.ids().includes("zs-quota-switch"), "1-click switch chip appears in footer");
  await dialog.click("zs-quota-switch");
  assert.equal(dialog.view.routePlan.harness, alt);
  assert.equal(dialog.view.routePlan.pickSources.harness, "quota");
  assert.equal(dialog.view.harness, "auto", "clicking switch chip does not set manual hand lock");

  // Agents card shows Clear cooldown button when coolingDown
  dialog.view.openDrawer("settings", dialog.cx);
  assert.ok(dialog.ids().includes(`zs-clear-cooldown-${primary}`));
  await dialog.click(`zs-clear-cooldown-${primary}`);

  await dialog.close();
});

test("dialog P1-6: Auto-routed Claude Opus picks up capped Opus weekly limit even after Sonnet probe", async () => {
  const { REWRITE_BASE_NAME } = await importMod("catalog.js");
  const claudeScopedEnvelope = JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    num_turns: 0,
    total_cost_usd: 0,
    result: [
      "Current session: 20% used · Resets 4pm (UTC)",
      "Current week (all models): 25% used · Resets Jan 4, 2027 at 4pm (UTC)",
      "Current week (Sonnet only): 18% used · Resets Jan 4, 2027 at 4pm (UTC)",
      "Current week (Opus only): 100% used · Resets Jan 4, 2027 at 4pm (UTC)",
    ].join("\n"),
  });
  quota.resetQuotaMemory();
  const dialog = await openDialog(sandbox, Dialog, {
    agents: ["claude", "codex"],
    host: {
      exec: async (bin, args) => {
        if (bin === "sh" && String(args.at(-1)).includes("rewrite.")) {
          return { code: 0, stdout: `${SANDBOX_HOME}/${REWRITE_BASE_NAME}/rewrite.000000000002\n`, stderr: "" };
        }
        if (bin === "sh" && String(args.at(-1)).includes("rmdir")) {
          return { code: 0, stdout: "", stderr: "" };
        }
        if (bin === "claude") {
          if (args[0] === "--version") return { code: 0, stdout: "2.1.358 (Claude Code)\n", stderr: "" };
          if (args[0] === "auth") {
            return {
              code: 0,
              stdout: JSON.stringify({ loggedIn: true, authMethod: "claudeai", subscriptionType: "max" }),
              stderr: "",
            };
          }
          if (args.includes("/usage")) return { code: 0, stdout: claudeScopedEnvelope, stderr: "" };
        }
        if (bin === "codex" && args[0] === "login") {
          return { code: 0, stdout: "Logged in using ChatGPT", stderr: "" };
        }
        return { code: 0, stdout: "", stderr: "" };
      },
    },
  });
  await dialog.advance(200);

  // 1. Small prompt -> Auto picks Sonnet (18% used) -> healthy "available"
  await dialog.type("fix the copy typo on the pricing card");
  await dialog.advance(50);
  assert.equal(dialog.view.routePlan.harness, "claude");
  assert.match(dialog.view.routePlan.model.id, /sonnet|haiku/);
  assert.equal(dialog.view.routePlan.quotaStatus, "available");

  // 2. Now switch to a large multi-workstream frontend/docs architecture prompt -> Auto routes to Claude Opus -> Opus 100% cap fires!
  dialog.view.editor.set_value(
    "Redesign our entire frontend platform across the whole repository in parallel workstreams: 1. architect the React component system and CSS layout tokens, 2. write a deep architectural RFC comparing trade-offs and security boundaries, 3. overhaul the onboarding UX copy and editorial writing guide, 4. build comprehensive visual regression specs across every screen.",
  );
  dialog.view.text = dialog.view.editor.value();
  dialog.view.recomputePlan();
  dialog.cx.notify();
  assert.equal(dialog.view.routePlan.harness, "claude");
  assert.match(dialog.view.routePlan.model.id, /opus/);
  assert.equal(dialog.view.routePlan.quotaStatus, "exhausted");
  assert.ok(dialog.view.routePlan.quotaWarning?.includes("quota limit"));
  assert.ok(dialog.ids().includes("zs-quota-switch"), "Opus cap offers 1-click switch chip");

  // 3. Back to small Sonnet prompt -> returns to "available" (no stale Opus lock-in)
  dialog.view.editor.set_value("fix the copy typo on the pricing card");
  dialog.view.text = dialog.view.editor.value();
  dialog.view.recomputePlan();
  dialog.cx.notify();
  assert.equal(dialog.view.routePlan.quotaStatus, "available");

  await dialog.close();
  quota.resetQuotaMemory();
});

// ---- The auto-switch in the dialog (D104) ----

const learning = await importMod("learn-core.js");
const { KESTREL, filesWith, learningOn, LEARNED_FILE, shellHost, storeWith } = await import("./fixtures/learning.mjs");
const WORDS = "write a product announcement and explain our rollout plan";
// 1.4.0 wrote this "off" on every save, whoever asked for it.
const FROM_1_4 = { quotaEnabled: true, quotaReservePct: 25, quotaAutoSwitch: false, learnNoticeShown: true };
const READY = { claude: { status: "ready" }, codex: { status: "ready" }, antigravity: { status: "ready" } };
const settingsIn = (dialog) => JSON.parse(dialog.host.files.get(SETTINGS_PATH));
const launchesIn = (dialog) => dialog.host.commands.filter(({ name }) => name === "tab.new");
const SWITCH_KEYS = ["quotaAutoSwitch", "quotaRules", "quotaNoticeShown"];
const switchIn = (dialog) => SWITCH_KEYS.map((key) => settingsIn(dialog)[key]);

/** A usage reading, as quota.js gives it. */
const reading = (harness, status, more = {}) => ({
  harness,
  status,
  paymentClass: "included",
  headroom: status === "available" ? 0.85 : 0.1,
  usable: status === "available" ? 0.8 : 0,
  tightestUsedPct: status === "available" ? 15 : 90,
  roomAtMs: Date.now() + 3600000,
  resetsInMin: 60,
  ageSec: 5,
  coolingDown: false,
  failureCode: null,
  note: null,
  windows: [],
  scopedWindows: [],
  badge: "5h",
  ...more,
});
/** Readings as they come in while the dialog is open. Nothing is drawn by it. */
function readingsArrive(dialog, states) {
  dialog.view.authMap = READY;
  dialog.view.quotaStates = new Map(
    Object.entries(states).map(([id, [status, more]]) => [id, reading(id, status, more)]),
  );
  dialog.view.recomputePlan();
}
const CLAUDE_LOW = { claude: ["reserved"], codex: ["available"] };
const opened = [];
test.afterEach(async () => {
  for (const dialog of opened.splice(0)) await dialog.close();
  for (let k = 0; k < 6; k++) await (await openDialog(sandbox, Dialog, {})).close();
});
/** Opens the dialog of someone whose text goes to Claude; `settings` null for no settings file. */
async function openSwitching({ settings = { learnNoticeShown: true }, mode = "raw", files = {}, host = {} } = {}) {
  quota.resetQuotaMemory();
  const text = settings && JSON.stringify({ defaultLaunchMode: mode, ...settings });
  const dialog = await openDialog(sandbox, Dialog, {
    agents: ["claude", "codex"],
    files: { ...(text ? { [SETTINGS_PATH]: text } : {}), ...files },
    host,
  });
  opened.push(dialog);
  return dialog;
}

test("the auto-switch is on from the start, acts on screen, and Settings switches it off and on", async () => {
  const dialog = await openSwitching({ settings: null });
  assert.equal(dialog.view.config.quotaAutoSwitch, true);
  assert.equal(dialog.find("zs-quota-notice"), null, "nothing changed for someone new");
  await dialog.type(WORDS);
  assert.equal(dialog.view.routePlan.harness, "claude");
  readingsArrive(dialog, CLAUDE_LOW);
  assert.equal(dialog.view.routePlan.harness, "codex");
  assert.match(dialog.textIn("zs-status"), /Codex/);
  assert.match(dialog.textIn("zs-quota-stay"), /^Claude Code at reserve, switched · Use Claude Code anyway$/);

  dialog.view.quotaStayHarness = "claude";
  dialog.view.openDrawer("settings", dialog.cx);
  await dialog.click("zs-toggle-quota-autoswitch");
  assert.deepEqual(switchIn(dialog), [false, 2, true]);
  assert.equal(dialog.view.quotaStayHarness, null, "there is nothing left to stay out of");
  dialog.view.closeDrawer(dialog.cx);
  assert.equal(dialog.view.routePlan.harness, "claude");
  assert.ok(dialog.find("zs-quota-switch"), "off, it offers the switch instead");
  dialog.view.openDrawer("settings", dialog.cx);
  await dialog.click("zs-toggle-quota-autoswitch");
  assert.deepEqual(switchIn(dialog), [true, 2, true]);
});

test("an old reading, or one kept after a failed check, moves nothing and is offered as a click", async () => {
  for (const more of [{ ageSec: 20 * 3600 }, { kept: true, failureCode: "no_response" }]) {
    const dialog = await openSwitching();
    await dialog.type(WORDS);
    readingsArrive(dialog, { claude: ["reserved"], codex: ["available", more] });
    assert.equal(dialog.view.routePlan.harness, "claude");
    assert.equal(dialog.find("zs-quota-stay"), null);
    await dialog.click("zs-quota-switch");
    assert.equal(dialog.view.routePlan.harness, "codex", "one click switches");
  }
});

test("someone from 1.4.0 is told first: nothing switches in the window that says so", async () => {
  const dialog = await openSwitching({ settings: FROM_1_4 });
  await dialog.type(WORDS);
  readingsArrive(dialog, CLAUDE_LOW);
  assert.equal(dialog.view.routePlan.harness, "claude", "typed before the line was ever on screen");
  assert.ok(dialog.textIn("zs-quota-notice").includes(submitCore.QUOTA_MIGRATION_NOTICE));
  assert.ok(dialog.find("zs-quota-switch"), "and the switch is offered as in 1.4.0");
  assert.equal(settingsIn(dialog).quotaNoticeShown, undefined, "looking at it writes nothing yet");

  await dialog.type(`${WORDS} for everyone`);
  await dialog.advance(2000);
  assert.ok(dialog.find("zs-quota-notice"), "typing on does not take it away");
  assert.equal(settingsIn(dialog).quotaNoticeShown, undefined);
  assert.equal(dialog.view.routePlan.harness, "claude");

  await dialog.close();
  assert.deepEqual(switchIn(dialog), [true, 2, true]);
  const again = await openSwitching({ files: Object.fromEntries(dialog.host.files), settings: null });
  assert.equal(again.find("zs-quota-notice"), null, "said once");
  await again.type(WORDS);
  readingsArrive(again, CLAUDE_LOW);
  assert.equal(again.view.routePlan.harness, "codex", "from now on it acts");
});

test("the switch in Settings is an answer of its own, also before the line was read", async () => {
  const dialog = await openSwitching({ settings: FROM_1_4 });
  dialog.view.openDrawer("settings", dialog.cx);
  await dialog.click("zs-toggle-quota-autoswitch");
  assert.deepEqual(switchIn(dialog), [false, 2, true]);
  await dialog.click("zs-toggle-quota-autoswitch");
  assert.deepEqual(switchIn(dialog), [true, 2, true]);
  dialog.view.closeDrawer(dialog.cx);
  await dialog.type(WORDS);
  readingsArrive(dialog, CLAUDE_LOW);
  assert.equal(dialog.view.routePlan.harness, "codex", "turned on by hand, it acts at once");
  assert.equal(dialog.find("zs-quota-notice"), null);
});

test("Turn off beside the line is kept, also when the window closes at once", async () => {
  const dialog = await openSwitching({ settings: FROM_1_4 });
  assert.ok(dialog.find("zs-quota-notice"));
  const closing = dialog.click("zs-quota-notice-off");
  await dialog.close();
  await closing;
  assert.deepEqual(switchIn(dialog), [false, 2, true]);
  assert.equal(dialog.find("zs-quota-notice"), null);
  await dialog.type(WORDS);
  readingsArrive(dialog, CLAUDE_LOW);
  assert.equal(dialog.view.routePlan.harness, "claude");
  const again = await openSwitching({ files: Object.fromEntries(dialog.host.files), settings: null });
  assert.equal(again.view.config.quotaAutoSwitch, false);
  assert.equal(again.find("zs-quota-notice"), null);

  const open = await openSwitching({ settings: FROM_1_4 });
  await open.click("zs-quota-notice-off");
  await open.settle();
  assert.deepEqual(switchIn(open), [false, 2, true], "the press itself is the answer, with the window still open");
});

test("the line counts as read by a launch or by closing, and not when it was never drawn", async () => {
  const closed = await openSwitching({ settings: FROM_1_4 });
  assert.ok(closed.find("zs-quota-notice"));
  await closed.close();
  assert.deepEqual(switchIn(closed), [true, 2, true]);

  const unseen = await openSwitching({ settings: FROM_1_4 });
  await unseen.close();
  assert.equal(settingsIn(unseen).quotaNoticeShown, undefined);

  const launched = await openSwitching({ settings: FROM_1_4 });
  await launched.type(WORDS);
  readingsArrive(launched, CLAUDE_LOW);
  assert.ok(launched.find("zs-quota-notice"));
  await launched.pressEnter();
  assert.match(JSON.stringify(launchesIn(launched)[0].args), /claude/, "this launch goes where the screen said");
  assert.deepEqual(switchIn(launched), [true, 2, true]);
});

test("the line waits behind what blocks the dialog, goes before the one about learning, and needs usage checks", async () => {
  const dialog = await openSwitching({ settings: { ...FROM_1_4, learnNoticeShown: false } });
  dialog.view.learning = { ...dialog.view.learning, places: true };
  assert.ok(dialog.find("zs-quota-notice"));
  assert.equal(dialog.find("zs-learn-notice"), null);
  dialog.view.error = "Could not pick folder";
  assert.equal(dialog.find("zs-quota-notice"), null);
  dialog.view.error = null;
  dialog.view.authMap = { claude: { status: "signed_out" }, codex: { status: "signed_out" } };
  assert.ok(dialog.find("zs-auth-banner"));
  assert.equal(dialog.find("zs-quota-notice"), null);

  const off = await openSwitching({ settings: { ...FROM_1_4, quotaEnabled: false } });
  assert.equal(off.find("zs-quota-notice"), null, "without readings nothing ever switches");
});

test("Enter launches the agent on screen when a reading comes in after it was drawn", async () => {
  // Claude is on screen and a late reading would move it to Codex; then the other way round.
  for (const [drawn, late, agent, other] of [
    [{ claude: ["available"], codex: ["available"] }, CLAUDE_LOW, "claude", "codex"],
    [CLAUDE_LOW, { claude: ["available"], codex: ["available"] }, "codex", "claude"],
  ]) {
    const dialog = await openSwitching();
    await dialog.type(WORDS);
    readingsArrive(dialog, drawn);
    dialog.screenText();
    assert.equal(dialog.view.routePlan.harness, agent);
    readingsArrive(dialog, late);
    assert.equal(dialog.view.routePlan.harness, other, "the late reading did move it");
    const job = dialog.view.draftAtEnter();
    assert.equal(job.quotaVerdict.harness, agent);
    assert.equal(job.quotaVerdict.switchedFrom, agent === "codex" ? "claude" : null);
    await dialog.pressEnter();
    assert.match(JSON.stringify(launchesIn(dialog)[0].args), new RegExp(`"${agent}"`));
  }
});

test("Enter goes by the new route when the person changed the text or the agent since it was drawn", async () => {
  const dialog = await openSwitching();
  await dialog.type(WORDS);
  readingsArrive(dialog, CLAUDE_LOW);
  dialog.screenText();
  await dialog.click("zs-quota-stay");
  assert.equal(dialog.view.draftAtEnter().quotaVerdict.harness, "claude", "pressed just before Enter, it counts");

  dialog.view.quotaStayHarness = null;
  readingsArrive(dialog, { claude: ["available"], codex: ["available"] });
  dialog.screenText();
  readingsArrive(dialog, CLAUDE_LOW);
  await dialog.type(`${WORDS}, and the pricing page`);
  assert.equal(dialog.view.draftAtEnter().quotaVerdict.harness, "codex", "another text was never on screen");
});

test("Use it anyway keeps the agent for one launch, and Undo brings that choice back", async () => {
  const dialog = await openSwitching();
  await dialog.type(WORDS);
  readingsArrive(dialog, { claude: ["exhausted", { coolingDown: true }], codex: ["available"] });
  assert.match(dialog.textIn("zs-quota-stay"), /^Claude Code cooling down/);
  await dialog.click("zs-quota-stay");
  const plan = dialog.view.routePlan;
  assert.deepEqual([plan.harness, plan.pickSources.harness], ["claude", "quota"]);
  assert.equal(dialog.view.harness, "auto", "no agent is locked by it");
  assert.equal(dialog.find("zs-quota-stay"), null);
  assert.equal(dialog.find("zs-quota-switch"), null);
  assert.ok(dialog.find("zs-quota-warning"), "the limit is still said");

  await dialog.pressEnter();
  assert.match(JSON.stringify(launchesIn(dialog)[0].args), /"claude"/);
  assert.equal(dialog.view.quotaStayHarness, null, "for this launch only");
  const [asked] = dialog.host.overlays.filter((spec) => spec.props.role === "undo");
  assert.equal("quotaStayHarness" in asked.props.undoData.learningJob, false);
  await dialog.close();
  const [pill] = await dialog.openPills();
  pill.view.launchedTab = { tabId: "tab-9", spaceId: "space-1", wasNewSpace: false };
  await pill.click("zs-undo-btn");
  const again = await dialog.openBeside({ props: {} });
  assert.deepEqual([again.view.text, again.view.quotaStayHarness], [WORDS, "claude"]);
  await again.close();
});

test("every new choice of agent, model, machine or usage check ends Use it anyway", async () => {
  const dialog = await openSwitching();
  const remote = { ...dialog.view.target, machine: "studio" };
  for (const [what, act] of Object.entries({
    agent: () => dialog.view.selectHarness("codex", dialog.cx),
    model: () => dialog.view.selectModel("auto", dialog.cx),
    reset: () => dialog.view.resetOverrides(dialog.cx),
    machine: () => dialog.view.selectTarget(remote, dialog.cx),
    checks: () => dialog.view.updateConfigPatch({ quotaEnabled: false }, dialog.cx),
    cleared: () => dialog.view.clearDraft(dialog.cx),
  })) {
    await dialog.type(WORDS);
    dialog.view.quotaStayHarness = "claude";
    act();
    assert.equal(dialog.view.quotaStayHarness, null, what);
  }
  await dialog.settle();
});

test("a place to click and a usage chip share the footer's second line, and both work", async () => {
  const shell = shellHost();
  const long = `${KESTREL}-and-a-very-long-name-that-goes-on-and-on`;
  const openNamed = async (settings) => {
    const dialog = await openSwitching({
      settings: learningOn({ learnNoticeShown: true, ...settings }),
      files: { [LEARNED_FILE]: filesWith({ store: storeWith([long]) })[LEARNED_FILE] },
      host: { exec: shell.exec },
    });
    await dialog.advance(100);
    const name = learning.placeLabel(dialog.view.learned.store.places[0]);
    await dialog.type(`explain how the ${name} repo handles the product announcement`);
    readingsArrive(dialog, CLAUDE_LOW);
    return dialog;
  };
  for (const [settings, chip, agent] of [
    [{}, "zs-quota-stay", "claude"],
    [{ quotaAutoSwitch: false, quotaRules: 2 }, "zs-quota-switch", "codex"],
  ]) {
    const dialog = await openNamed(settings);
    assert.ok(dialog.find("zs-footer-chips"));
    const words = [dialog.textIn(chip), dialog.textIn("zs-place-chip")];
    assert.match(words[0], chip === "zs-quota-stay" ? /anyway$/ : /^Switch to Codex$/);
    assert.match(words[1], /^Open in kestre[^…]*…[^…]*\?$/);
    const width = words.reduce((sum, text) => sum + submitCore.textWidth(text), 12);
    assert.ok(width <= 490, `two chips of ${width} do not fit beside the buttons`);
    await dialog.click(chip);
    assert.equal(dialog.view.routePlan.harness, agent);
    await dialog.click("zs-place-chip");
    assert.equal(dialog.view.target.folder, long);
    assert.equal(dialog.find("zs-footer-chips"), null, "one thing left to say");
  }
});

test("with the rewrite's agent at its limit no rewrite is promised, started or judged", async () => {
  const messy =
    "so i was thinking maybe the checkout thing, kestrel style, is slow and like we should fix that somehow??";
  const shell = shellHost();
  const openMessy = async (slots) => {
    const dialog = await openSwitching({
      mode: "translate",
      settings: learningOn({ learnNoticeShown: true, ...(slots ? { slots } : {}) }),
      files: { [LEARNED_FILE]: filesWith({ store: storeWith([KESTREL]) })[LEARNED_FILE] },
      host: { exec: shell.exec },
    });
    await dialog.advance(100);
    await dialog.type(messy);
    return dialog;
  };
  const runners = (dialog) => dialog.host.overlays.filter((spec) => spec.props.role === "runner");

  const dialog = await openMessy();
  readingsArrive(dialog, { claude: ["available"], codex: ["available"] });
  assert.equal(dialog.view.rewriteCanJudge("translate"), true);
  assert.match(dialog.textIn("zs-status"), /^\s*Est\. ·/);
  assert.ok(dialog.find("zs-place-rewrite-hint"));

  readingsArrive(dialog, CLAUDE_LOW);
  assert.equal(dialog.view.rewriteCanJudge("translate"), false);
  assert.match(dialog.textIn("zs-status"), /as typed/);
  assert.match(dialog.find("zs-status").tip, /Claude Code is at your quota reserve, so there is no rewrite/);
  assert.equal(dialog.find("zs-place-rewrite-hint"), null);
  assert.ok(dialog.find("zs-place-chip"), "nobody checks the folder, so the person is asked");
  await dialog.pressEnter();
  await dialog.advance(1000);
  assert.deepEqual(runners(dialog), [], "no window waits for a rewrite that will not come");
  assert.match(JSON.stringify(launchesIn(dialog)[0].args), /"codex"/);
  const said = dialog.host.toasts.at(-1).body;
  assert.match(said, /Not rewritten \(sent as typed\): Claude Code is at your quota reserve/);
  assert.equal(said.split("sent as typed").length, 2, "said once");

  const pinned = await openMessy({ translator: "claude:sonnet" });
  readingsArrive(pinned, CLAUDE_LOW);
  assert.equal(pinned.view.rewriteCanJudge("translate"), true, "named in Settings, it is asked at its limit too");
  await pinned.pressEnter();
  assert.equal(runners(pinned).length, 1);
  assert.equal(runners(pinned)[0].props.job.quotaVerdict.translatorLimited, undefined);
});

test("the sidebar worker holds to the line not yet shown and to Use it anyway", async () => {
  const on = { quotaAutoSwitch: true, quotaRules: 2, quotaNoticeShown: true, learnNoticeShown: true };
  const codexLine = JSON.stringify({
    type: "event_msg",
    timestamp: new Date(Date.now() - 30000).toISOString(),
    payload: {
      type: "token_count",
      rate_limits: {
        primary: { used_percent: 15, window_minutes: 300, resets_at: Math.floor(Date.now() / 1000) + 3600 },
      },
    },
  });
  const exec = async (bin, args) =>
    bin === "sh" && String(args.at(-1)).includes("token_count")
      ? { code: 0, stdout: `${codexLine}\n`, stderr: "" }
      : { code: 1, stdout: "", stderr: "" };
  for (const [settings, more, agent] of [
    [on, {}, "codex"],
    [FROM_1_4, {}, "claude"],
    [on, { quotaStayHarness: "claude" }, "claude"],
  ]) {
    const worker = await openSwitching({ settings, host: { exec } });
    const agents = ["claude", "codex"].map((id) => ({ id, installed: true, assumed: false }));
    await quota.probeAgentQuotas([agents[1]], READY, { enabled: true, force: true });
    quota.recordRateLimitCooldown("claude", {
      startedMs: Date.now(),
      untilMs: Date.now() + 600000,
      reason: "Rate limit hit",
    });
    worker.host.sharedState.set(sharedKey("discovery.v2"), {
      __local__: { authMap: READY, discoveredModels: [], checkedAt: Date.now(), modelsAt: Date.now() },
    });
    worker.view.runWorkerJob(
      {
        id: `worker-${agent}-${Object.keys(more).length}`,
        at: Date.now(),
        rawPrompt: WORDS,
        launchMode: "raw",
        spaceId: "space-1",
        spaceName: "sandbox",
        folder: "/srv/sandbox/project",
        overrideHarness: "auto",
        overrideModel: "auto",
        overrideEffort: "auto",
        ...more,
      },
      worker.cx,
    );
    await worker.advance(200);
    assert.equal(launchesIn(worker).length, 1);
    assert.match(JSON.stringify(launchesIn(worker)[0].args), new RegExp(`"${agent}"`), JSON.stringify(more));
  }
});
