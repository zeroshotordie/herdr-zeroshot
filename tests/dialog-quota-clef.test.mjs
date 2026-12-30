import assert from "node:assert/strict";
import test from "node:test";
import { createDialogSandbox, openDialog, SANDBOX_HOME } from "./dialog-harness.mjs";
import { importMod } from "./helpers.mjs";

const { CONFIG_FILENAME } = await importMod("brand.js");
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
