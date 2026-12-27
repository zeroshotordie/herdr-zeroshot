// Tri-role ZeroShot Herdr mod (pure QuickJS, zero Node, zero layout edits):
//   default ("modal") — Overlay-only 760x540 dialog opened via shortcut or Command Palette (place: "none").
//   "runner"          — Pure-Herdr 320x46 floating corner pill (kind: "window", frame: "none") that runs
//                       Flagship Translation -> Final Jev/Local Route in the background while you keep working,
//                       with a 1-click "Raw" bypass and automatic draft protection.
//   "trigger"         — Optional sidebar button for users who prefer a pinned launcher.
//
// ZeroShot v2 architecture:
//   - Works out of the box with no API key (the local router + Herdr knownAgents() + live `agy models`).
//   - Flipped Translate -> Route pipeline: a first check sends clear short prompts and stack traces as typed; messy
//     brain dumps go to your Flagship Translator (medium effort default) first, then Final Jev/Local Route
//     reads BOTH scrubbed raw + scrubbed brief so rewrites never inflate scope.
//   - Non-blocking live 3-frontier auth readiness (Claude Code, Gemini/Antigravity, Codex): auto-excludes
//     confirmed signed-out CLIs from Auto-routing, offers 1-click native OAuth sign-in, and never falsely
//     locks out API-key, Bedrock, Vertex, Pi, or OpenCode setups.

import { h_flex, Popover, Textarea, TextareaState, v_flex } from "gpui-base";
import { div, image, svg, View } from "gpui-kit";
import {
  checking,
  closeOverlay,
  focused,
  home,
  keys,
  knownAgents,
  layout,
  machines,
  nextCommand,
  notify,
  openOverlay,
  panes,
  pickFiles,
  pickFolder,
  props,
  run,
  setShared,
  settings,
  shared,
  spaces,
  theme,
  window as win,
} from "herdr";
import { BRAND, CONFIG_FILENAME, DISPLAY_NAME, MOD_SLUG, modIcon, OPEN_ACTION, sharedKey } from "./brand.js";
import {
  EFFORT_LEVELS,
  harnessById,
  LAUNCH_MODES,
  modelById,
  modelsForHarness,
  reconcileEffortSelection,
  resolveAvailableHarnesses,
  supportedEffortsForSelection,
  TRANSLATOR_EFFORT_LEVELS,
} from "./catalog.js";
import {
  clearRequest,
  clearRunnerJob,
  enqueueRequest,
  RUNNER_WIN_KEY,
  readJobStatus,
  readRequest,
  setJobStatus,
  stageRunnerJob,
  sweepStaleChannelState,
  touchWorker,
  workerAlive,
} from "./channel.js";
import { grabClipboardImage, pruneStalePastedImages } from "./clipboard.js";
import { DEFAULT_CONFIG, loadConfig, loadDraft, restrictToOwner, saveConfig, saveDraft } from "./config.js";
import { draftRecord, readDraftRecord } from "./config-core.js";
import {
  FRONTIER_HARNESSES,
  FRONTIER_LOGIN_COMMANDS,
  filterRoutableHarnesses,
  openFrontierLogin,
  probeAgentsAndModels,
  readCachedDiscovery,
  resolveAllCapabilitySlots,
  slotChoices,
} from "./discovery.js";
import { readRoutingHistory } from "./history.js";
import { decideRouteFromJev, detectJevKey, formatRouteDiagnostics, queryJevRouting, testJevConnection } from "./jev.js";
import { sanitizeForNetwork } from "./rewrite-core.js";
import { shouldTranslatePrompt } from "./rewrite-pipeline.js";
import { routeLocally } from "./router-local.js";
import { permissionSwitchText, REWRITE_CHOICE_LABEL, rewriteChoices, rewriteChoiceText } from "./settings-core.js";
import {
  CLOUD_ROUTING_NOTICE,
  cloudRoutingAllowed,
  cloudRoutingLapsed,
  cloudRoutingOn,
  cloudRoutingPatch,
  decideLaunch,
  hasLaunchableText,
  launchStillCurrent,
  longTextNotice,
} from "./submit-core.js";
import { isFresh, settledWithin } from "./time-core.js";
import { executeDispatch } from "./triage.js";

const DRAFT_SHARED_KEY = sharedKey("draft.v1");
const AGENTS_CACHE_KEY = sharedKey("known-agents.v1");
const JEV_DEBOUNCE_MS = 400;
const JEV_MIN_CHARS = 10;
const DRAFT_SAVE_MS = 250;
// How long a window that has launched waits for its saved draft to be cleared before it closes.
const DRAFT_CLEAR_WAIT_MS = 1500;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|heic|heif|svg|bmp|tiff?)$/i;
let runnerSlotSeq = 0;

const stop = (_e, cx) => cx.stop_propagation();
const later = (cx, fn) =>
  cx.spawn(async (cx) => {
    await cx.sleep(0);
    return fn(cx);
  });

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function tilde(path) {
  if (!path) return "";
  const norm = (p) =>
    String(p)
      .replace(/^\/private(?=\/tmp\/|\/var\/)/, "")
      .replace(/[\\/]+$/, "");
  const h = norm(home());
  const clean = norm(path);
  if (clean === h) return "~";
  if (clean.startsWith(`${h}/`) || clean.startsWith(`${h}\\`)) return `~${clean.slice(h.length)}`;
  return path;
}

function formatShortcut(raw, mac) {
  const fallback = mac ? BRAND.shortcut.macos : BRAND.shortcut.other;
  const spec = raw || fallback;
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const map = new Map([
    ["ctrl", "control"],
    ["alt", "alt"],
    ["shift", "shift"],
    ["fn", "function"],
    ["cmd", "platform"],
    ["super", "platform"],
    ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const parts = String(spec).trim().split("-");
  const held = new Set();
  let key = "";
  for (let i = 0; i < parts.length; i++) {
    const lower = parts[i].toLowerCase();
    const mod = map.get(lower);
    if (mod && i < parts.length - 1) held.add(mod);
    else key = lower;
  }
  const keyText = key ? key.charAt(0).toUpperCase() + key.slice(1) : "";
  return [
    ...Object.keys(labels)
      .filter((m) => held.has(m))
      .map((m) => labels[m]),
    keyText,
  ].join(mac ? "" : "+");
}

function triggerShortcut(mac) {
  const binding = keys().find(
    (k) =>
      k.section === "global" &&
      (k.action === OPEN_ACTION || k.action === `{"command":"mod.open","args":{"name":"${MOD_SLUG}"}}`),
  );
  return formatShortcut(binding?.keys, mac);
}

function defaultSpaceTarget() {
  const space = spaces().find((s) => s.active) ?? null;
  const f = focused();
  const focusedPane = panes().find((p) => p.focused) ?? null;
  const cwd = (f?.space === space?.id && f?.cwd ? f.cwd : null) || focusedPane?.cwd || space?.folder || home();
  return {
    spaceId: space?.id ?? null,
    spaceName: space?.name ?? "New space",
    machine: space?.machine ?? null,
    folder: cwd,
    createNewSpace: !space,
  };
}

function wasSingleNewlineInsert(prev, next) {
  if (next.length !== prev.length + 1) return false;
  let i = 0;
  while (i < prev.length && prev[i] === next[i]) i++;
  return next[i] === "\n" && prev.slice(i) === next.slice(i + 1);
}

function effortRangeText(model) {
  if (!model?.efforts || model.efforts.length === 0) return "Fixed";
  const shortOf = (id) => EFFORT_LEVELS.find((e) => e.id === id)?.short ?? id;
  return `${shortOf(model.efforts[0])}–${shortOf(model.efforts[model.efforts.length - 1])}`;
}

function formatShortTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function harnessMark(harnessId, size, t, availableHarnesses, muted = false) {
  if (!harnessId || harnessId === "auto") {
    return svg(modIcon("spark"))
      .size(size)
      .flex_none()
      .text_color(muted ? t.muted : t.accent);
  }
  const meta = harnessById(harnessId, availableHarnesses);
  if (meta?.icon) {
    if (meta.tint) {
      return svg(meta.icon)
        .size(size)
        .flex_none()
        .text_color(muted ? t.muted : t.foreground);
    }
    return image(meta.icon).size(size).flex_none();
  }
  return svg(modIcon("bolt"))
    .size(size)
    .flex_none()
    .text_color(muted ? t.muted : t.accent);
}

export default class RouterModalView extends View {
  init(_props, cx) {
    this.role = props()?.role ?? "modal";
    this.isCheck = checking();

    // ---- Role 1: Floating Pure-Herdr Corner Runner Window (320x46, frame: "none") ----
    if (this.role === "runner") {
      this.closed = false;
      this.cancelled = false;
      this.launched = false;
      this.jobId = props()?.jobId ?? null;
      // Job travels strictly in-memory via openOverlay props (never persisted to shared.json).
      this.job = this.isCheck ? null : (props()?.job ?? null);
      this.stageText = "Translating brief…";

      if (!this.isCheck && this.job) {
        this.startRunnerJob(cx);
      } else if (!this.isCheck && !this.job) {
        later(cx, () => this.closeSelfOverlay());
      }
      return;
    }

    // ---- Role 2: Optional Sidebar Trigger ----
    if (this.role === "trigger") {
      this.activeJobs = 0;
      const existing = readRequest(shared);
      this.lastRequestId = existing?.id ?? null;
      if (!this.isCheck) {
        // A request already sitting there at mount is left over (crash/quit/older build): drop it.
        if (existing) clearRequest(setShared, shared, existing.id);
        touchWorker(setShared);
        cx.timer.every(5000, () => touchWorker(setShared));
        cx.spawn(async () => {
          for (;;) {
            const cmd = await nextCommand();
            if (cmd === "open") run("mod.open", { name: MOD_SLUG });
          }
        });
      }
      return;
    }

    // ---- Role 3: Main Compose Modal (Standalone 760x540 Dialog) ----
    this.closed = false;
    this.viewMode = "compose"; // "compose" | "settings" | "history"
    this.config = { ...DEFAULT_CONFIG, slots: { ...DEFAULT_CONFIG.slots } };
    this.target = defaultSpaceTarget();

    // Cached knownAgents + discovery for instant zero-shift render on open.
    const cacheMap = shared(AGENTS_CACHE_KEY);
    const cacheKey = this.target.machine ?? "";
    const cachedKnown = cacheMap && typeof cacheMap === "object" ? cacheMap[cacheKey] : null;
    this.availableHarnesses = resolveAvailableHarnesses(cachedKnown);
    this.agentsLoaded = Boolean(cachedKnown);
    this.noAgentsInstalled =
      Array.isArray(cachedKnown) && resolveAvailableHarnesses(cachedKnown, { allowEmpty: true }).length === 0;

    const cachedDisc = readCachedDiscovery(this.target.machine);
    this.authMap = cachedDisc.authMap;
    this.discoveredModels = cachedDisc.discoveredModels;
    this.discoveryChecking = false;

    // Routing overrides (always start Auto on open).
    this.harness = "auto";
    this.model = "auto";
    this.effort = "auto";
    this.launchMode = this.config.defaultLaunchMode;
    this.focusOnLaunch = this.config.focusOnLaunch;

    // Draft text + attachments.
    const storedDraft = shared(DRAFT_SHARED_KEY);
    const savedShared = readDraftRecord(storedDraft, Date.now());
    // Blank or past its day: it is not shown, and it does not stay in Herdr's state file either.
    if (storedDraft && !savedShared && !this.isCheck) setShared(DRAFT_SHARED_KEY, null);
    const initialText = savedShared?.text ?? "";
    const initialAtts = savedShared ? [...savedShared.attachments] : [];
    this.text = initialText;
    this.attachments = initialAtts;
    this.dirty = false;
    this.draftTimer = null;

    this.editorHeight = 236;
    this.lastNewlineAt = 0;
    this.textBeforeNewline = initialText;
    this.editor = TextareaState.new({
      value: this.text,
      placeholder: `Type half an idea. ${DISPLAY_NAME} rewrites it into a real prompt and starts an agent on it.\n\nEnter launches · Shift+Enter adds a line · Paste or drop screenshots or files.`,
    });
    this.editor.set_soft_wrap(true);
    this.editorFocused = true;

    // Popovers, Settings UI & submission state.
    this.targetMenuOpen = false;
    this.modelMenuOpen = false;
    this.expandedSlot = null;
    this.copiedInstallId = null;
    this.submitting = false;
    this.launchJobId = null;
    this.rawInFlight = false;
    this.stageText = "";
    this.error = null;
    this.activeSubmitSeq = 0;

    // Live routing preview state: the local router's, then Jev's.
    this.jevKeyStatus = { checked: false, available: false, source: null };
    this.jevLapsed = false;
    this.jevTestResult = null;
    this.jevTesting = false;
    this.copiedSnippet = false;
    this.jevSeq = 0;
    this.jevTimer = null;
    this.jevLoading = false;
    this.jevRaw = null;
    this.jevRawPrompt = "";
    this.jevRawSpace = "";
    this.jevFallbackReason = null;
    this.routePlan = this.text.trim() ? this.computeLocalPlan() : null;

    // History drawer state.
    this.historyData = {
      entries: [],
      total: 0,
      malformed: 0,
      summary: { total: 0, jevCount: 0, localCount: 0, byMode: {}, byHarness: {}, medianJevMs: null },
    };
    this.historyLoading = false;

    this.editor.on("change", (_e, cx) => {
      const prev = this.text;
      const next = this.editor.value();
      if (wasSingleNewlineInsert(prev, next)) {
        this.lastNewlineAt = Date.now();
        this.textBeforeNewline = prev;
      }
      this.text = next;
      this.dirty = true;
      this.error = null;
      this.jevFallbackReason = null;
      if (!this.isCheck) {
        this.syncDraft(cx);
        this.updateRoutePreview(cx);
      }
      cx.notify();
    });

    this.editor.on("focus", (_e, cx) => {
      this.editorFocused = true;
      cx.notify();
    });

    this.editor.on("blur", (_e, cx) => {
      this.editorFocused = false;
      cx.notify();
    });

    // Clipboard screenshot paste (`Cmd+V` / `Ctrl+V` when clipboard holds an image).
    this.editor.on("paste_other", (_e, cx) => {
      if (this.isCheck || this.submitting) return;
      cx.spawn(async (cx) => {
        const res = await grabClipboardImage();
        if (this.closed) return;
        if (res.ok && res.path) {
          this.addAttachments([res.path], cx);
        } else if (res.error) {
          this.error = `Could not paste image: ${sanitizeForNetwork(res.error)}`;
          cx.notify();
        }
      });
    });

    // Enter submits; Shift+Enter inserts a newline without submitting.
    this.editor.on("submit", (e, cx) => {
      const justInsertedNewline = isFresh(this.lastNewlineAt, Date.now(), 40);
      if (e?.shift) {
        if (!justInsertedNewline) {
          this.editor.replace("\n");
          this.text = this.editor.value();
          if (!this.isCheck) this.syncDraft(cx);
          cx.notify();
        }
        return;
      }
      if (justInsertedNewline && !e?.secondary) {
        this.editor.set_value(this.textBeforeNewline);
        this.text = this.textBeforeNewline;
        if (!this.isCheck) this.syncDraft(cx);
      }
      this.submit(cx);
    });

    this.handle = cx.focus_handle();

    if (!this.isCheck) {
      this.editor.focus();
      cx.timer.after(60, () => {
        if (!this.closed && this.viewMode === "compose" && !this.noAgentsInstalled) this.editor.focus();
      });

      // Async hydration: config, disk draft, installed agents, live auth/models, stale screenshot prune, and Jev key.
      cx.spawn(async (cx) => {
        pruneStalePastedImages(7).catch(() => null);
        restrictToOwner().catch(() => null);
        sweepStaleChannelState(shared, setShared);
        const [cfg, diskDraft, keyProbe] = await Promise.all([
          loadConfig(),
          !this.text && this.attachments.length === 0 ? loadDraft() : Promise.resolve(null),
          detectJevKey(),
        ]);
        if (this.closed) return;

        this.config = cfg;
        this.launchMode = cfg.defaultLaunchMode;
        this.focusOnLaunch = cfg.focusOnLaunch;
        this.jevKeyStatus = { checked: true, ...keyProbe };
        this.lapseCloudRouting(cx);

        if (diskDraft && !this.dirty && !this.text && this.attachments.length === 0) {
          this.text = diskDraft.text;
          this.attachments = diskDraft.attachments;
          if (diskDraft.text) this.editor.set_value(diskDraft.text);
          this.shareDraft();
        }

        this.refreshInstalledAgents(cx);
        this.updateRoutePreview(cx);
        cx.notify();
      });
    }
  }

  async close() {
    this.closed = true;
    this.jevTimer?.cancel();
    this.draftTimer?.cancel();
    if (!this.isCheck && this.role === "runner" && !this.launched && !this.cancelled && this.job) {
      clearRunnerJob(setShared, shared, this.jobId);
      notify({
        title: `${DISPLAY_NAME} paused`,
        body: "Translation stopped before launch — your draft is saved.",
        level: "info",
        timeout: 4000,
      });
    }
    if (!this.isCheck && this.role === "modal") {
      // Closed blank means cleared in both places; anything else is kept, stamped with the time.
      this.shareDraft();
      await saveDraft({ text: this.text, attachments: this.attachments });
    }
  }

  closeSelfOverlay() {
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  }

  closeModal() {
    this.jevTimer?.cancel();
    this.draftTimer?.cancel();
    this.closeSelfOverlay();
  }

  // ---- Pure-Herdr Corner Runner Window Methods ----

  /**
   * Resolves once the saved draft is gone. The caller waits for that before it closes its window:
   * closing cancels the window's pending file calls, and a clear lost that way brings the text
   * just launched back the next time the dialog opens.
   */
  clearMatchingDraftAfterLaunch(rawPrompt, cx) {
    const cur = shared(DRAFT_SHARED_KEY);
    if (cur && cur.text !== rawPrompt) return Promise.resolve();
    setShared(DRAFT_SHARED_KEY, null);
    return settledWithin(saveDraft(null), DRAFT_CLEAR_WAIT_MS, (ms) => cx.sleep(ms));
  }

  startRunnerJob(cx) {
    const job = this.job;
    cx.spawn(async (cx) => {
      try {
        const res = await executeDispatch(
          job,
          (stage) => {
            if (this.closed || this.cancelled) return;
            this.stageText = stage;
            cx.notify();
          },
          {
            isCancelled: () => this.cancelled || this.closed,
            sleep: (ms) => cx.sleep(ms),
            // Dispatch keeps running after the tab opens (it awaits the history write), so lock
            // Raw / Cancel at that moment instead of when it returns.
            onLaunched: () => {
              this.launched = true;
            },
          },
        );
        // Raw / Cancel set `cancelled` together with `launched`, so `cancelled` alone tells a
        // takeover apart from our own launch.
        if (this.closed || this.cancelled || res?.cancelled) return;
        this.launched = true;
        await this.clearMatchingDraftAfterLaunch(job.rawPrompt, cx);
        clearRunnerJob(setShared, shared, this.jobId);
        this.closeSelfOverlay();
      } catch (err) {
        if (this.closed || this.cancelled) return;
        const msg = sanitizeForNetwork(err?.message ?? err ?? `${DISPLAY_NAME} failed.`);
        clearRunnerJob(setShared, shared, this.jobId);
        notify({
          title: `${DISPLAY_NAME} failed`,
          body: `${msg} Your draft was kept.`,
          level: "error",
          timeout: 7000,
        });
        this.closeSelfOverlay();
      }
    });
  }

  runnerLaunchRawNow(cx) {
    if (this.launched || !this.job) return;
    this.cancelled = true;
    this.launched = true;
    this.stageText = "Launching raw…";
    cx.notify();

    const rawJob = { ...this.job, launchMode: "raw" };
    cx.spawn(async (cx) => {
      try {
        await executeDispatch(rawJob, () => {}, { sleep: (ms) => cx.sleep(ms) });
        await this.clearMatchingDraftAfterLaunch(rawJob.rawPrompt, cx);
      } catch (err) {
        notify({
          title: `${DISPLAY_NAME} raw launch failed`,
          body: sanitizeForNetwork(err?.message ?? err ?? "Could not launch tab."),
          level: "error",
          timeout: 6500,
        });
      } finally {
        clearRunnerJob(setShared, shared, this.jobId);
        this.closeSelfOverlay();
      }
    });
  }

  runnerCancelKeepDraft() {
    if (this.launched) return;
    this.cancelled = true;
    this.launched = true;
    clearRunnerJob(setShared, shared, this.jobId);
    notify({
      title: `${DISPLAY_NAME} cancelled`,
      body: "Draft kept — press shortcut to reopen.",
      level: "info",
      timeout: 3000,
    });
    this.closeSelfOverlay();
  }

  renderRunner() {
    const t = theme();
    return h_flex()
      .id("zs-runner-pill")
      .size_full()
      .px(12)
      .gap(8)
      .items_center()
      .rounded(10)
      .border_1()
      .border_color(t.accent)
      .bg(t.popover)
      .shadow_lg()
      .child(svg(modIcon("ring")).size(13).flex_none().text_color(t.accent).spin(900))
      .child(
        div().flex_1().min_w(0).truncate().text_size(12).font_medium().text_color(t.foreground).child(this.stageText),
      )
      .child(
        h_flex()
          .id("zs-runner-raw")
          .h(26)
          .px(9)
          .flex_none()
          .items_center()
          .rounded(6)
          .border_1()
          .border_color(t.input)
          .bg(t.raised)
          .text_size(11.5)
          .font_semibold()
          .text_color(t.foreground)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).border_color(t.accent))
          .tooltip("Skip the rewrite and launch your text as typed")
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => this.runnerLaunchRawNow(cx))
          .child("Raw ↵"),
      )
      .child(
        h_flex()
          .id("zs-runner-cancel")
          .size(22)
          .flex_none()
          .items_center()
          .justify_center()
          .rounded(5)
          .text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer()
          .tooltip("Cancel translation and keep draft")
          .on_mouse_down("left", stop)
          .on_click(() => this.runnerCancelKeepDraft())
          .child(svg(modIcon("close")).size(12)),
      );
  }

  // ---- Installed Agent Auto-Discovery + Live Auth & Model Probes ----

  refreshInstalledAgents(cx, { forceProbes = false } = {}) {
    if (this.isCheck) return;
    const machine = this.target.machine ?? null;
    const cacheKey = machine ?? "";
    const cachedDisc = readCachedDiscovery(machine);
    this.authMap = cachedDisc.authMap;
    this.discoveredModels = cachedDisc.discoveredModels;

    cx.spawn(async (cx) => {
      try {
        const list = await knownAgents({ on: machine });
        if (this.closed) return;
        const prev = shared(AGENTS_CACHE_KEY);
        setShared(AGENTS_CACHE_KEY, {
          ...(prev && typeof prev === "object" ? prev : {}),
          [cacheKey]: list,
        });
        const realInstalled = resolveAvailableHarnesses(list, { allowEmpty: true });
        this.noAgentsInstalled = realInstalled.length === 0;
        this.availableHarnesses = realInstalled.length > 0 ? realInstalled : resolveAvailableHarnesses(null);
        this.agentsLoaded = true;

        // If a manually selected harness isn't installed on the newly chosen machine, reset to Auto.
        if (this.harness !== "auto" && !this.availableHarnesses.some((h) => h.id === this.harness)) {
          this.harness = "auto";
          this.model = "auto";
          this.effort = reconcileEffortSelection(
            "auto",
            "auto",
            this.effort,
            this.config.extraModels,
            this.discoveredModels,
          );
        }
        this.recomputePlan();
        cx.notify();

        if (realInstalled.length > 0) {
          this.runAuthAndModelProbes(cx, { force: forceProbes });
        }
      } catch {
        // Keep current fallback harnesses calmly.
      }
    });
  }

  runAuthAndModelProbes(cx, { force = false } = {}) {
    if (this.isCheck || this.noAgentsInstalled) return;
    const machine = this.target.machine ?? null;
    const harnessesSnap = [...this.availableHarnesses];
    this.discoveryChecking = true;
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const res = await probeAgentsAndModels(harnessesSnap, { machine, force });
        if (this.closed || (this.target.machine ?? null) !== machine) return;
        this.authMap = res.authMap || {};
        this.discoveredModels = Array.isArray(res.discoveredModels) ? res.discoveredModels : [];
        this.discoveryChecking = false;
        this.recomputePlan();
        cx.notify();
      } catch {
        if (this.closed) return;
        this.discoveryChecking = false;
        cx.notify();
      }
    });
  }

  // ---- Draft Sync ----

  shareDraft() {
    setShared(DRAFT_SHARED_KEY, draftRecord({ text: this.text, attachments: this.attachments }, Date.now()));
  }

  syncDraft(cx) {
    this.shareDraft();
    this.draftTimer?.cancel();
    this.draftTimer = cx.timer.after(DRAFT_SAVE_MS, (cx) => {
      this.draftTimer = null;
      cx.spawn(async () => {
        await saveDraft({ text: this.text, attachments: this.attachments });
      });
    });
  }

  /** Empties the dialog and the saved draft. Resolves once the saved draft is gone. */
  clearDraft(cx) {
    this.text = "";
    this.attachments = [];
    this.editor.set_value("");
    this.routePlan = null;
    this.jevRaw = null;
    this.jevRawPrompt = "";
    this.jevFallbackReason = null;
    this.error = null;
    setShared(DRAFT_SHARED_KEY, null);
    return this.isCheck ? Promise.resolve() : settledWithin(saveDraft(null), DRAFT_CLEAR_WAIT_MS, (ms) => cx.sleep(ms));
  }

  // ---- Two-Tier Live Routing Preview ----

  hasImages() {
    return this.attachments.some((a) => a.isImage);
  }

  currentOverrides() {
    return {
      overrideHarness: this.harness,
      overrideModel: this.model,
      overrideEffort: this.effort,
    };
  }

  matchingCachedJev() {
    const trimmed = this.text.trim();
    if (
      cloudRoutingOn(this.config, this.jevKeyStatus) &&
      this.jevRaw &&
      this.jevRawPrompt === trimmed &&
      this.jevRawSpace === this.target.spaceName
    ) {
      return this.jevRaw;
    }
    return null;
  }

  computeLocalPlan(degradedReason = null) {
    return routeLocally(this.text.trim(), {
      hasImages: this.hasImages(),
      attachmentCount: this.attachments.length,
      overrides: this.currentOverrides(),
      availableHarnesses: this.availableHarnesses,
      authMap: this.authMap,
      authBypass: this.config.authBypass,
      extraModels: this.config.extraModels,
      discoveredModels: this.discoveredModels,
      slots: this.config.slots,
      degradedFromJev: Boolean(degradedReason),
      degradedReason,
    });
  }

  recomputePlan() {
    const trimmed = this.text.trim();
    if (!trimmed) {
      this.routePlan = null;
      return;
    }
    const cached = this.matchingCachedJev();
    if (cached) {
      this.routePlan = decideRouteFromJev(cached, {
        overrides: this.currentOverrides(),
        availableHarnesses: this.availableHarnesses,
        authMap: this.authMap,
        authBypass: this.config.authBypass,
        extraModels: this.config.extraModels,
        discoveredModels: this.discoveredModels,
        slots: this.config.slots,
      });
      return;
    }
    this.routePlan = this.computeLocalPlan(this.jevFallbackReason);
  }

  updateRoutePreview(cx) {
    this.jevTimer?.cancel();
    this.jevTimer = null;
    const trimmed = this.text.trim();

    if (!trimmed) {
      this.jevSeq += 1;
      this.jevLoading = false;
      this.jevRaw = null;
      this.jevRawPrompt = "";
      this.routePlan = null;
      return;
    }

    // The local router runs on every keystroke (its measured time in Herdr's engine: router-local.js).
    this.recomputePlan();

    // Jev then updates the preview, only once the person has turned it on.
    if (!cloudRoutingOn(this.config, this.jevKeyStatus) || trimmed.length < JEV_MIN_CHARS) {
      this.jevLoading = false;
      return;
    }
    if (this.matchingCachedJev()) {
      return;
    }

    const seq = ++this.jevSeq;
    this.jevTimer = cx.timer.after(JEV_DEBOUNCE_MS, (cx) => {
      this.jevTimer = null;
      this.runJevPreview(seq, trimmed, cx);
    });
  }

  runJevPreview(seq, promptText, cx) {
    if (seq !== this.jevSeq || this.submitting || this.closed) return;
    this.jevLoading = true;
    cx.notify();

    const targetSnapshot = { ...this.target };
    const hasImages = this.hasImages();
    const attCount = this.attachments.length;

    cx.spawn(async (cx) => {
      try {
        const res = await queryJevRouting(promptText, {
          folder: targetSnapshot.folder,
          hasImages,
          attachmentCount: attCount,
          sleep: (ms) => cx.sleep(ms),
        });
        if (seq !== this.jevSeq || this.closed) return;
        this.jevRaw = res;
        this.jevRawPrompt = promptText;
        this.jevRawSpace = targetSnapshot.spaceName;
        this.jevLoading = false;
        this.jevFallbackReason = null;
        this.recomputePlan();
      } catch (err) {
        if (seq !== this.jevSeq || this.closed) return;
        this.jevLoading = false;
        this.jevRaw = null;
        this.jevRawPrompt = "";
        // Fall back to the local router: never red-error block the user!
        this.jevFallbackReason = sanitizeForNetwork(err?.message ?? err ?? "Jev unreachable");
        this.recomputePlan();
      }
      cx.notify();
    });
  }

  // ---- Controls & Actions ----

  machineOfflineStatus(machineName) {
    if (!machineName) return null;
    const found = (machines?.() ?? []).find((m) => m?.name === machineName);
    if (!found) return "unavailable";
    if (found.layout === "unavailable") return "offline";
    if (found.layout === "loading") return "connecting";
    return null;
  }

  selectTarget(nextTarget, cx) {
    const machineChanged = nextTarget.machine !== this.target.machine;
    this.target = { ...nextTarget };
    this.targetMenuOpen = false;
    this.error = null;
    if (machineChanged) {
      this.refreshInstalledAgents(cx);
    }
    this.updateRoutePreview(cx);
    if (!this.noAgentsInstalled) this.editor.focus();
    cx.notify();
  }

  pickNewSpaceFolder(cx) {
    this.targetMenuOpen = false;
    cx.spawn(async (cx) => {
      try {
        const folder = await pickFolder({ prompt: "Choose Space Folder" });
        if (this.closed || !folder) return;
        const name = folder.split(/[\\/]/).filter(Boolean).pop() || "New space";
        this.selectTarget(
          {
            spaceId: null,
            spaceName: name,
            machine: null,
            folder,
            createNewSpace: true,
          },
          cx,
        );
      } catch (err) {
        this.error = `Could not pick folder: ${sanitizeForNetwork(err?.message ?? err)}`;
        cx.notify();
      }
    });
  }

  selectHarness(nextHarness, cx) {
    this.harness = nextHarness;
    if (nextHarness === "auto") {
      this.model = "auto";
    } else if (this.model !== "auto") {
      const m = modelById(this.model, this.config.extraModels, this.discoveredModels);
      if (!m || m.harness !== nextHarness) this.model = "auto";
    }
    this.effort = reconcileEffortSelection(
      this.harness,
      this.model,
      this.effort,
      this.config.extraModels,
      this.discoveredModels,
    );
    this.modelMenuOpen = false;
    this.error = null;
    this.recomputePlan();
    cx.notify();
  }

  selectModel(nextModelId, cx) {
    if (!nextModelId || nextModelId === "auto") {
      this.model = "auto";
    } else {
      const m = modelById(nextModelId, this.config.extraModels, this.discoveredModels);
      if (m) {
        this.harness = m.harness;
        this.model = m.id;
      }
    }
    this.effort = reconcileEffortSelection(
      this.harness,
      this.model,
      this.effort,
      this.config.extraModels,
      this.discoveredModels,
    );
    this.modelMenuOpen = false;
    this.error = null;
    this.recomputePlan();
    this.editor.focus();
    cx.notify();
  }

  selectEffort(nextEffort, cx) {
    const supported = supportedEffortsForSelection(
      this.harness,
      this.model,
      this.config.extraModels,
      this.discoveredModels,
    );
    if (nextEffort !== "auto" && !supported.includes(nextEffort)) return;
    this.effort = nextEffort;
    this.error = null;
    this.recomputePlan();
    cx.notify();
  }

  selectLaunchMode(modeId, cx) {
    if (modeId === "jev_qa" && !cloudRoutingOn(this.config, this.jevKeyStatus)) {
      this.openDrawer("settings", cx);
      return;
    }
    this.launchMode = modeId;
    this.error = null;
    cx.notify();
  }

  resetOverrides(cx) {
    this.harness = "auto";
    this.model = "auto";
    this.effort = "auto";
    this.launchMode = this.config.defaultLaunchMode;
    this.modelMenuOpen = false;
    this.error = null;
    this.recomputePlan();
    this.editor.focus();
    cx.notify();
  }

  addAttachments(paths, cx) {
    if (!Array.isArray(paths) || paths.length === 0) return;
    const seen = new Set(this.attachments.map((a) => a.path));
    let added = false;
    for (const raw of paths) {
      const p = String(raw ?? "").trim();
      if (!p || seen.has(p) || this.attachments.length >= 8) continue;
      seen.add(p);
      const name = p.split(/[\\/]/).pop() || p;
      this.attachments.push({ path: p, name, isImage: IMAGE_EXT_RE.test(name) });
      added = true;
    }
    if (added) {
      this.dirty = true;
      this.syncDraft(cx);
      this.updateRoutePreview(cx);
      cx.notify();
    }
  }

  removeAttachment(path, cx) {
    const next = this.attachments.filter((a) => a.path !== path);
    if (next.length !== this.attachments.length) {
      this.attachments = next;
      this.dirty = true;
      this.syncDraft(cx);
      this.updateRoutePreview(cx);
      cx.notify();
    }
  }

  openFilePicker(cx) {
    if (this.submitting) return;
    cx.spawn(async (cx) => {
      try {
        const paths = await pickFiles({ prompt: "Attach", multiple: true });
        if (!this.closed && paths?.length) this.addAttachments(paths, cx);
      } catch (err) {
        this.error = `Could not open file picker: ${sanitizeForNetwork(err?.message ?? err)}`;
        cx.notify();
      }
    });
  }

  openDrawer(tab, cx) {
    this.targetMenuOpen = false;
    this.modelMenuOpen = false;
    this.expandedSlot = null;
    this.viewMode = tab;
    if (tab === "history" && !this.isCheck) {
      this.loadHistoryDrawer(cx);
    }
    cx.notify();
  }

  closeDrawer(cx) {
    this.viewMode = "compose";
    this.expandedSlot = null;
    cx.notify();
    cx.timer.after(20, () => {
      if (!this.closed && this.viewMode === "compose" && !this.noAgentsInstalled) this.editor.focus();
    });
  }

  loadHistoryDrawer(cx) {
    this.historyLoading = true;
    cx.spawn(async (cx) => {
      const data = await readRoutingHistory(30);
      if (this.closed) return;
      this.historyData = data;
      this.historyLoading = false;
      cx.notify();
    });
  }

  updateConfigPatch(patch, cx) {
    const next = {
      ...this.config,
      ...patch,
      slots: patch.slots ? { ...this.config.slots, ...patch.slots } : this.config.slots,
    };
    this.config = next;
    if ("defaultLaunchMode" in patch) this.launchMode = next.defaultLaunchMode;
    if ("focusOnLaunch" in patch) this.focusOnLaunch = next.focusOnLaunch;
    this.recomputePlan();
    cx.notify();
    if (!this.isCheck) {
      cx.spawn(async (cx) => {
        const res = await saveConfig(next);
        if (!res.ok && !this.closed) {
          this.error = `Could not save settings: ${res.error}`;
          cx.notify();
        }
      });
    }
  }

  launchFrontierSignIn(harnessId) {
    const opened = openFrontierLogin(harnessId, {
      spaceId: this.target.spaceId,
      folder: this.target.folder,
      machine: this.target.machine,
    });
    if (opened) {
      notify({
        title: `${DISPLAY_NAME} · Sign In`,
        body: `Complete ${FRONTIER_LOGIN_COMMANDS[harnessId]?.label ?? harnessId} in the new tab, then reopen ${DISPLAY_NAME}.`,
        level: "info",
        timeout: 6000,
      });
      this.closeModal();
    }
  }

  /**
   * Called with every fresh answer about the key, so no yes outlives the key it was given for.
   * @param {any} cx Herdr's context: the host module comes without types
   */
  lapseCloudRouting(cx) {
    if (!cloudRoutingLapsed(this.config, this.jevKeyStatus)) return;
    this.jevLapsed = true;
    this.updateConfigPatch(cloudRoutingPatch(false), cx);
  }

  runJevTest(cx) {
    if (this.jevTesting || this.isCheck) return;
    this.jevTesting = true;
    this.jevTestResult = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const res = await testJevConnection(this.target.folder, { sleep: (ms) => cx.sleep(ms) });
      if (this.closed) return;
      this.jevTesting = false;
      this.jevTestResult = res;
      this.jevKeyStatus = { checked: true, available: res.ok || Boolean(res.source), source: res.source ?? null };
      this.lapseCloudRouting(cx);
      this.updateRoutePreview(cx);
      cx.notify();
    });
  }

  // ---- Submit & Pure-Herdr Corner Runner Handoff ----

  buildJob(forceRaw = false) {
    const trimmed = this.text.trim();
    const cachedJev = this.matchingCachedJev();

    return {
      rawPrompt: trimmed,
      spaceId: this.target.spaceId,
      spaceName: this.target.spaceName,
      machine: this.target.machine,
      folder: this.target.folder,
      createNewSpace: this.target.createNewSpace,
      overrideHarness: this.harness,
      overrideModel: this.model,
      overrideEffort: this.effort,
      launchMode: forceRaw ? "raw" : this.launchMode,
      translatorEffort: this.config.translatorEffort,
      focusOnLaunch: this.focusOnLaunch,
      yolo: this.config.yolo,
      jevEnabled: cloudRoutingAllowed(this.config),
      jevAvailable: this.jevKeyStatus.available,
      availableHarnesses: this.availableHarnesses,
      authMap: this.authMap,
      authBypass: this.config.authBypass,
      extraModels: this.config.extraModels,
      discoveredModels: this.discoveredModels,
      slots: this.config.slots,
      attachments: this.attachments.map((a) => a.path),
      hasImages: this.hasImages(),
      cachedJev,
    };
  }

  submit(cx, { forceRaw = false } = {}) {
    const decision = decideLaunch(
      {
        text: this.text,
        noAgentsInstalled: this.noAgentsInstalled,
        submitting: this.submitting,
        jobId: this.launchJobId,
        rawInFlight: this.rawInFlight,
        machine: this.target.machine,
        machineState: this.machineOfflineStatus(this.target.machine),
        allSignedOut: filterRoutableHarnesses(this.availableHarnesses, this.authMap, {
          authBypass: this.config.authBypass,
        }).allConfirmedSignedOut,
      },
      { forceRaw },
      () => crypto.randomUUID(),
    );
    if (!decision.go) {
      if (decision.error) {
        this.error = decision.error;
        cx.notify();
      }
      return;
    }
    this.launchJobId = decision.jobId;
    const trimmed = this.text.trim();

    this.jevTimer?.cancel();
    this.draftTimer?.cancel();
    // The launch step decides whether a rewrite is possible and tells the person why not, so the
    // job carries the mode they chose.
    const job = { ...this.buildJob(forceRaw), id: decision.jobId };
    this.rawInFlight = job.launchMode === "raw";

    const gate = shouldTranslatePrompt(trimmed, {
      launchMode: job.launchMode,
      cachedJev: job.cachedJev,
      hasImages: job.hasImages,
      attachmentCount: job.attachments.length,
    });

    // When translation is actually needed, hand off to our pure-Herdr 320x46 floating corner
    // runner window (unique key per job so concurrent launches never kill an in-flight runner)
    // and close the 760x540 modal.
    if (!this.isCheck && gate.translate) {
      // Enter can arrive again before this window is gone: busy from here on, so it opens no
      // second corner runner for the same text (RT-26).
      this.submitting = true;
      this.shareDraft();
      saveDraft({ text: this.text, attachments: this.attachments }).catch(() => null);

      const openRunnerPill = () => {
        const jobId = stageRunnerJob(setShared);
        const yOffset = (runnerSlotSeq++ % 4) * 56;
        openOverlay({
          mod: MOD_SLUG,
          props: { role: "runner", jobId, job },
          kind: "window",
          frame: "none",
          key: `${RUNNER_WIN_KEY}.${jobId}`,
          width: 320,
          height: 46,
          at: { x: 24, y: 24 + yOffset },
        });
      };

      if (workerAlive(shared)) {
        // Optional sidebar trigger worker mounted: still use corner runner for 1-click Raw escape!
        try {
          openRunnerPill();
          this.closeModal();
          return;
        } catch {
          enqueueRequest(setShared, job);
          this.closeModal();
          return;
        }
      }

      try {
        openRunnerPill();
        this.closeModal();
        return;
      } catch {
        // If overlay window spawning ever fails, fall back cleanly to inline progress + Launch Raw.
      }
    }

    // Raw mode, or a prompt that needs no rewrite (or fallback if runner window unavailable).
    const seq = ++this.activeSubmitSeq;
    this.submitting = true;
    this.error = null;
    this.stageText = gate.translate ? "Translating brief…" : "Launching…";
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        await executeDispatch(
          job,
          (stage) => {
            if (!launchStillCurrent(seq, this)) return;
            this.stageText = stage;
            cx.notify();
          },
          // A launch overtaken by "Launch Raw Now" is told to stop, so it opens no tab of its own.
          { sleep: (ms) => cx.sleep(ms), isCancelled: () => !launchStillCurrent(seq, this) },
        );
        if (!launchStillCurrent(seq, this)) return;
        // Waited for, because closing cancels this window's pending file calls: a clear lost
        // that way brings the text just launched back the next time the dialog opens.
        await this.clearDraft(cx);
        this.submitting = false;
        this.closeModal();
      } catch (err) {
        if (!launchStillCurrent(seq, this)) return;
        this.submitting = false;
        this.stageText = "";
        this.error = sanitizeForNetwork(err?.message ?? err ?? `${DISPLAY_NAME} launch failed.`);
        cx.notify();
      }
    });
  }

  // ---- Optional Sidebar Trigger Background Worker ----

  runWorkerJob(req, cx) {
    // The job is now in memory; remove the persisted copy (raw prompt + local paths) from shared().
    clearRequest(setShared, shared, req.id);
    this.activeJobs += 1;
    setJobStatus(setShared, {
      active: true,
      count: this.activeJobs,
      text: this.activeJobs > 1 ? `Translating (${this.activeJobs})…` : "Translating…",
    });
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        // Re-hydrate live harnesses, auth/model discovery cache, and user slots since
        // enqueueRequest intentionally trims bulky/reconstructible fields from shared.json.
        const machine = req.machine ?? null;
        const cacheKey = machine ?? "";
        const [cfg, liveKnown] = await Promise.all([
          loadConfig().catch(() => ({ ...DEFAULT_CONFIG, slots: { ...DEFAULT_CONFIG.slots } })),
          knownAgents({ on: machine }).catch(() => null),
        ]);
        const cacheMap = shared(AGENTS_CACHE_KEY);
        const cachedKnown = cacheMap && typeof cacheMap === "object" ? cacheMap[cacheKey] : null;
        const availableHarnesses = resolveAvailableHarnesses(liveKnown ?? cachedKnown);
        const cachedDisc = readCachedDiscovery(machine);
        const hydratedJob = {
          ...req,
          availableHarnesses,
          authMap: cachedDisc.authMap,
          discoveredModels: cachedDisc.discoveredModels,
          extraModels: cfg.extraModels,
          slots: cfg.slots,
        };

        await executeDispatch(
          hydratedJob,
          (stage) => {
            setJobStatus(setShared, {
              active: true,
              count: this.activeJobs,
              text: this.activeJobs > 1 ? `Translating (${this.activeJobs})…` : stage,
            });
            cx.notify();
          },
          { sleep: (ms) => cx.sleep(ms) },
        );
        const cur = shared(DRAFT_SHARED_KEY);
        if (!cur || cur.text === req.rawPrompt) {
          setShared(DRAFT_SHARED_KEY, null);
          saveDraft(null).catch(() => null);
        }
      } catch (err) {
        const msg = sanitizeForNetwork(err?.message ?? err ?? `${DISPLAY_NAME} failed.`);
        if (!shared(DRAFT_SHARED_KEY)?.text) {
          setShared(DRAFT_SHARED_KEY, draftRecord({ text: req.rawPrompt, attachments: [] }, Date.now()));
        }
        notify({
          title: `${DISPLAY_NAME} failed`,
          body: `${msg} Your draft was kept.`,
          level: "error",
          timeout: 8000,
        });
      } finally {
        this.activeJobs = Math.max(0, this.activeJobs - 1);
        setJobStatus(
          setShared,
          this.activeJobs === 0
            ? null
            : { active: true, count: this.activeJobs, text: `Translating (${this.activeJobs})…` },
        );
        cx.notify();
      }
    });
  }

  onKeyDown(e, cx) {
    if (e.key === "escape") {
      if (this.modelMenuOpen || this.targetMenuOpen) {
        this.modelMenuOpen = false;
        this.targetMenuOpen = false;
        if (!this.noAgentsInstalled) this.editor.focus();
        cx.stop_propagation();
        cx.notify();
        return;
      }
      if (this.viewMode !== "compose") {
        this.closeDrawer(cx);
        cx.stop_propagation();
        return;
      }
      if (!this.submitting) {
        this.closeModal();
        cx.stop_propagation();
      }
      return;
    }
    if (e.key === "enter" && this.viewMode === "compose" && !e.modifiers?.shift && !this.noAgentsInstalled) {
      if (!this.modelMenuOpen && !this.targetMenuOpen) {
        cx.stop_propagation();
        this.submit(cx);
      }
    }
  }

  // ---- Optional Sidebar Trigger View ----

  renderTrigger(cx) {
    const t = theme();
    const sidebar = findNode(layout(), "sidebar");
    const width = sidebar?.size?.px ?? 240;
    const narrow = !(typeof width === "number" && width >= 160);
    const mac = win()?.platform === "macos";

    if (!this.isCheck) {
      const req = readRequest(shared);
      if (req && req.id !== this.lastRequestId) {
        this.lastRequestId = req.id;
        later(cx, (cx) => this.runWorkerJob(req, cx));
      }
    }

    const status = readJobStatus(shared);
    const busy = Boolean(status?.active);
    const hint = triggerShortcut(mac);
    const open = () => run("mod.open", { name: MOD_SLUG });
    const glyph = busy
      ? svg(modIcon("ring")).size(14).flex_none().text_color(t.accent).spin(900)
      : svg(modIcon("spark")).size(14).flex_none().text_color(t.accent);

    if (narrow) {
      return h_flex()
        .id("zs-trigger-wrap")
        .size_full()
        .items_center()
        .justify_center()
        .child(
          h_flex()
            .id("zs-trigger")
            .size(28)
            .flex_none()
            .items_center()
            .justify_center()
            .rounded(6)
            .border_1()
            .border_color(busy ? t.accent : t.border)
            .bg(t.raised)
            .hover((s) => s.bg(t.selected).border_color(t.input))
            .cursor_pointer()
            .tooltip(busy ? `${DISPLAY_NAME} · ${status.text}` : `${DISPLAY_NAME} (${hint})`)
            .on_mouse_down("left", stop)
            .on_click(open)
            .child(glyph),
        );
    }

    return h_flex()
      .id("zs-trigger-wrap")
      .size_full()
      .px(8)
      .pb(6)
      .items_center()
      .child(
        h_flex()
          .id("zs-trigger")
          .h(30)
          .w_full()
          .min_w(0)
          .px(9)
          .gap(8)
          .items_center()
          .rounded(6)
          .border_1()
          .border_color(busy ? t.accent : t.input)
          .bg(t.raised)
          .text_color(t.foreground)
          .hover((s) => s.bg(t.selected).border_color(t.accent))
          .cursor_pointer()
          .tooltip(`${DISPLAY_NAME} (${hint})`)
          .on_mouse_down("left", stop)
          .on_click(open)
          .child(glyph)
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(12.5)
              .font_medium()
              .child(busy ? status.text : DISPLAY_NAME),
          )
          .when(Boolean(hint) && width >= 190 && !busy, (el) =>
            el.child(div().flex_none().text_size(11).text_color(t.dim).child(hint)),
          ),
      );
  }

  // ---- Popovers ----

  renderTargetPopover(t) {
    const openSpaces = spaces();
    const remotes = (machines?.() ?? []).filter((m) => m?.name);
    const rows = [];

    const section = (label) =>
      div()
        .h(22)
        .flex()
        .flex_none()
        .items_end()
        .px(10)
        .pb(2)
        .text_size(10.5)
        .font_semibold()
        .text_color(t.dim)
        .child(label);

    const row = (id, iconName, title, sub, selected, disabled, onClick, badge = null) =>
      h_flex()
        .id(id)
        .h(38)
        .flex_none()
        .px(10)
        .gap(8)
        .items_center()
        .rounded(6)
        .when(selected, (el) => el.bg(t.selected))
        .when(disabled, (el) => el.opacity(0.45))
        .when(!disabled, (el) =>
          el
            .cursor_pointer()
            .hover((s) => s.bg(selected ? t.selected : t.hover))
            .on_mouse_down("left", stop)
            .on_click(onClick),
        )
        .child(
          svg(modIcon(iconName))
            .size(13)
            .flex_none()
            .text_color(selected ? t.accent : t.muted),
        )
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(1)
            .child(div().truncate().text_size(12).font_medium().text_color(t.foreground).child(title))
            .when(Boolean(sub), (el) => el.child(div().truncate().text_size(10.5).text_color(t.dim).child(sub))),
        )
        .when(Boolean(badge), (el) =>
          el.child(
            div().flex_none().px(5).py(1).rounded(4).bg(t.chrome).text_size(10).text_color(t.muted).child(badge),
          ),
        )
        .when(selected, (el) => el.child(svg(modIcon("check")).size(12).flex_none().text_color(t.accent)));

    if (openSpaces.length > 0) {
      rows.push(section("OPEN SPACES"));
      for (const s of openSpaces) {
        const selected = !this.target.createNewSpace && this.target.spaceId === s.id;
        rows.push(
          row(
            `zs-space-${s.id}`,
            s.machine ? "server" : "folder",
            s.name,
            tilde(s.folder),
            selected,
            false,
            (_e, cx) =>
              this.selectTarget(
                {
                  spaceId: s.id,
                  spaceName: s.name,
                  machine: s.machine ?? null,
                  folder: s.folder || home(),
                  createNewSpace: false,
                },
                cx,
              ),
            s.machine ? `@${s.machine}` : s.active ? "Active" : null,
          ),
        );
      }
    }

    if (remotes.length > 0) {
      rows.push(section("REMOTE MACHINES"));
      for (const m of remotes) {
        const offline = m.layout !== "ready";
        const selected = this.target.createNewSpace && this.target.machine === m.name;
        rows.push(
          row(
            `zs-remote-${m.name}`,
            "server",
            `New space on @${m.name}`,
            offline ? (m.layout === "loading" ? "Connecting…" : "Offline") : "Remote Herdr machine",
            selected,
            offline,
            (_e, cx) =>
              this.selectTarget(
                {
                  spaceId: null,
                  spaceName: `@${m.name}`,
                  machine: m.name,
                  folder: "",
                  createNewSpace: true,
                },
                cx,
              ),
            offline ? m.layout : "Ready",
          ),
        );
      }
    }

    rows.push(section("NEW SPACE"));
    rows.push(
      row(
        "zs-pick-folder",
        "folder",
        "Pick local folder…",
        "Create a new Herdr space in any directory",
        false,
        false,
        (_e, cx) => this.pickNewSpaceFolder(cx),
      ),
    );

    const h = Math.min(310, Math.max(100, rows.length * 36 + 16));
    return v_flex()
      .id("zs-target-popover")
      .w(330)
      .h(h)
      .mt(4)
      .rounded(8)
      .border_1()
      .border_color(t.input)
      .bg(t.popover)
      .shadow_lg()
      .p(6)
      .gap(2)
      .overflow_y_scrollbar()
      .on_mouse_down("left", stop)
      .children(rows);
  }

  renderModelPopover(t) {
    const installed = this.availableHarnesses;
    const shownHarnesses = this.harness === "auto" ? installed : installed.filter((h) => h.id === this.harness);

    const section = (label) =>
      div()
        .h(22)
        .flex()
        .flex_none()
        .items_end()
        .px(10)
        .pb(2)
        .text_size(10.5)
        .font_semibold()
        .text_color(t.dim)
        .child(label);

    const item = (id, markEl, name, sub, badge, selected, onClick) =>
      h_flex()
        .id(`zs-mopt-${id}`)
        .h(40)
        .flex_none()
        .px(10)
        .gap(10)
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .when(selected, (el) => el.bg(t.selected))
        .hover((s) => s.bg(selected ? t.selected : t.hover))
        .on_mouse_down("left", stop)
        .on_click(onClick)
        .child(markEl)
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(1)
            .child(div().truncate().text_size(12.5).font_medium().text_color(t.foreground).child(name))
            .child(div().truncate().text_size(11).text_color(t.dim).child(sub)),
        )
        .child(div().flex_none().px(6).py(2).rounded(4).bg(t.chrome).text_size(10.5).text_color(t.muted).child(badge))
        .child(
          div()
            .w(14)
            .flex_none()
            .flex()
            .items_center()
            .justify_center()
            .when(selected, (el) => el.child(svg(modIcon("check")).size(12).text_color(t.accent))),
        );

    const rows = [
      item(
        "auto",
        harnessMark(this.harness, 14, t, installed),
        this.harness === "auto" ? "Automatic (Recommended)" : `Auto (${harnessById(this.harness, installed).label})`,
        cloudRoutingOn(this.config, this.jevKeyStatus)
          ? "Picks the model, effort and mode for you, using Jev"
          : "Picks the model, effort and mode for you, on this computer",
        "Auto",
        this.model === "auto",
        (_e, cx) => this.selectModel("auto", cx),
      ),
    ];

    for (const h of shownHarnesses) {
      const hModels = modelsForHarness(h.id, installed, this.config.extraModels, this.discoveredModels);
      const authStatus = this.authMap?.[h.id]?.status;
      const suffix = authStatus === "signed_out" ? " · SIGNED OUT" : "";
      rows.push(section(`${h.label.toUpperCase()}${suffix}`));
      for (const m of hModels) {
        rows.push(
          item(
            `${h.id}-${m.id}`,
            harnessMark(h.id, 14, t, installed),
            m.label,
            m.desc,
            effortRangeText(m),
            this.model === m.id,
            (_e, cx) => this.selectModel(m.id, cx),
          ),
        );
      }
    }

    const popoverH = Math.min(330, Math.max(96, rows.length * 38 + 16));
    return v_flex()
      .id("zs-model-popover")
      .w(410)
      .h(popoverH)
      .mt(4)
      .rounded(8)
      .border_1()
      .border_color(t.input)
      .bg(t.popover)
      .shadow_lg()
      .p(6)
      .gap(2)
      .overflow_y_scrollbar()
      .on_mouse_down("left", stop)
      .children(rows);
  }

  // ---- Zero-CLI Onboarding View (ONLY when 0 CLIs are installed) ----

  renderZeroAgentsView(t) {
    return v_flex()
      .id("zs-no-agents")
      .flex_1()
      .min_h(0)
      .w_full()
      .p(24)
      .gap(14)
      .justify_center()
      .child(
        v_flex()
          .gap(4)
          .child(
            div().text_size(16).font_semibold().text_color(t.foreground).child("Connect at least one coding agent"),
          )
          .child(
            div()
              .text_size(12.5)
              .text_color(t.muted)
              .child(`${DISPLAY_NAME} needs one coding agent. Install one, sign in, and click Re-check.`),
          ),
      )
      .child(
        v_flex()
          .gap(8)
          .children(
            FRONTIER_HARNESSES.map((id) => {
              const meta = harnessById(id);
              const spec = FRONTIER_LOGIN_COMMANDS[id];
              const copied = this.copiedInstallId === id;
              return h_flex()
                .id(`zs-inst-${id}`)
                .p(12)
                .gap(10)
                .items_center()
                .rounded(8)
                .border_1()
                .border_color(t.border)
                .bg(t.surface)
                .child(harnessMark(id, 18, t, null))
                .child(
                  v_flex()
                    .flex_1()
                    .min_w(0)
                    .gap(2)
                    .child(div().text_size(13).font_semibold().text_color(t.foreground).child(meta.label))
                    .child(div().truncate().text_size(11.5).text_color(t.dim).child(spec.installHint)),
                )
                .child(
                  h_flex()
                    .id(`zs-inst-copy-${id}`)
                    .h(26)
                    .px(10)
                    .gap(5)
                    .items_center()
                    .rounded(6)
                    .border_1()
                    .border_color(t.input)
                    .bg(t.raised)
                    .text_size(11.5)
                    .text_color(t.foreground)
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover))
                    .on_mouse_down("left", stop)
                    .on_click((_e, cx) => {
                      try {
                        cx.write_to_clipboard(spec.installHint);
                        this.copiedInstallId = id;
                        cx.notify();
                        cx.timer.after(1800, (cx) => {
                          this.copiedInstallId = null;
                          cx.notify();
                        });
                      } catch {}
                    })
                    .child(svg(modIcon("copy")).size(11).flex_none())
                    .child(copied ? "Copied" : "Copy"),
                );
            }),
          ),
      )
      .child(
        h_flex()
          .gap(8)
          .child(
            h_flex()
              .id("zs-recheck-empty")
              .h(32)
              .px(14)
              .items_center()
              .rounded(6)
              .bg(t.solid)
              .text_size(12)
              .font_semibold()
              .text_color(t.solid_foreground)
              .cursor_pointer()
              .hover((s) => s.opacity(0.88))
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => this.refreshInstalledAgents(cx, { forceProbes: true }))
              .child("Re-check Installed Agents"),
          ),
      );
  }

  // ---- Settings & History Drawer (Same 760x540 Frame -> 0px Shift) ----

  renderDrawerBody(t) {
    const tabBtn = (id, label, iconName) => {
      const on = this.viewMode === id;
      return h_flex()
        .id(`zs-drawer-tab-${id}`)
        .h(28)
        .px(10)
        .gap(6)
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .when(on, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
        .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .text_size(12)
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => this.openDrawer(id, cx))
        .child(svg(modIcon(iconName)).size(13).flex_none())
        .child(label);
    };

    const subHeader = h_flex()
      .id("zs-drawer-tabs")
      .h(42)
      .flex_none()
      .px(18)
      .gap(8)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .bg(t.surface)
      .child(tabBtn("settings", "Settings", "gear"))
      .child(tabBtn("history", `Routing History (${this.historyData.total})`, "history"))
      .child(div().flex_1())
      .child(
        h_flex()
          .id("zs-drawer-back")
          .h(26)
          .px(10)
          .items_center()
          .rounded(6)
          .border_1()
          .border_color(t.input)
          .bg(t.raised)
          .text_size(12)
          .font_medium()
          .text_color(t.foreground)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => this.closeDrawer(cx))
          .child("← Back to compose"),
      );

    const content = this.viewMode === "settings" ? this.renderSettingsTab(t) : this.renderHistoryTab(t);

    return v_flex().id("zs-drawer-body").flex_1().min_h(0).w_full().child(subHeader).child(content);
  }

  renderSettingsTab(t) {
    const jevOn = cloudRoutingOn(this.config, this.jevKeyStatus);
    const permissionSwitch = permissionSwitchText(this.config.yolo, this.availableHarnesses);
    const setupSnippet = 'export TYPESAFE_API_KEY="ts_your_key_here"';
    const resolvedSlots = resolveAllCapabilitySlots({
      availableHarnesses: this.availableHarnesses,
      authMap: this.authMap,
      authBypass: this.config.authBypass,
      slots: this.config.slots,
      extraModels: this.config.extraModels,
      discoveredModels: this.discoveredModels,
    });

    const card = (id, title, children, rightEl = null) =>
      v_flex()
        .id(id)
        .p(14)
        .gap(10)
        .rounded(8)
        .border_1()
        .border_color(t.border)
        .bg(t.surface)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(title))
            .when(rightEl !== null, (el) => el.child(rightEl)),
        )
        .children(children);

    const togglePill = (id, on, label, onClick) =>
      h_flex()
        .id(id)
        .h(26)
        .px(10)
        .gap(6)
        .flex_none()
        .items_center()
        .rounded(6)
        .border_1()
        .border_color(on ? t.accent : t.input)
        .bg(on ? t.selected : t.raised)
        .text_size(12)
        .font_medium()
        .text_color(on ? t.foreground : t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", stop)
        .on_click(onClick)
        .child(
          div()
            .size(7)
            .rounded_full()
            .bg(on ? t.done : t.dim),
        )
        .child(label);

    const recheckBtn = h_flex()
      .id("zs-recheck-auth")
      .h(24)
      .px(9)
      .items_center()
      .rounded(5)
      .border_1()
      .border_color(t.input)
      .bg(t.raised)
      .text_size(11)
      .font_medium()
      .text_color(t.foreground)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => this.runAuthAndModelProbes(cx, { force: true }))
      .child(this.discoveryChecking ? "Checking…" : "Re-check");

    return v_flex()
      .id("zs-settings-scroll")
      .flex_1()
      .min_h(0)
      .w_full()
      .overflow_y_scrollbar()
      .p(18)
      .gap(12)
      .child(
        card(
          "zs-card-agents",
          `Agents and sign-in (${this.target.machine ? `@${this.target.machine}` : "This computer"})`,
          [
            v_flex()
              .gap(6)
              .children(
                this.availableHarnesses.map((h) => {
                  const auth = this.authMap?.[h.id];
                  const st = auth?.status || "unknown";
                  const dotColor = st === "ready" ? t.done : st === "signed_out" ? t.working : t.dim;
                  const statusLabel =
                    st === "ready"
                      ? `Ready${auth?.detail ? ` · ${auth.detail}` : ""}`
                      : st === "signed_out"
                        ? "Signed out · skipped in Auto"
                        : h.generic
                          ? "Installed (found by Herdr)"
                          : "Installed";
                  const canSignIn = Boolean(FRONTIER_LOGIN_COMMANDS[h.id]);

                  return h_flex()
                    .id(`zs-agent-row-${h.id}`)
                    .h(34)
                    .px(10)
                    .gap(8)
                    .items_center()
                    .rounded(6)
                    .border_1()
                    .border_color(st === "signed_out" ? t.working : t.border)
                    .bg(t.background)
                    .child(div().size(7).rounded_full().flex_none().bg(dotColor))
                    .child(harnessMark(h.id, 14, t, this.availableHarnesses))
                    .child(div().text_size(12).font_medium().text_color(t.foreground).child(h.label))
                    .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(statusLabel))
                    .when(st === "signed_out" && canSignIn, (el) =>
                      el.child(
                        h_flex()
                          .id(`zs-signin-${h.id}`)
                          .h(24)
                          .px(9)
                          .items_center()
                          .rounded(5)
                          .bg(t.solid)
                          .text_size(11)
                          .font_semibold()
                          .text_color(t.solid_foreground)
                          .cursor_pointer()
                          .hover((s) => s.opacity(0.88))
                          .on_mouse_down("left", stop)
                          .on_click(() => this.launchFrontierSignIn(h.id))
                          .child("Sign in"),
                      ),
                    );
                }),
              ),
          ],
          recheckBtn,
        ),
      )
      .when(this.config.authBypass, (el) =>
        el.child(
          h_flex()
            .id("zs-auth-bypass-note")
            .px(12)
            .py(8)
            .gap(10)
            .items_center()
            .justify_between()
            .rounded(8)
            .border_1()
            .border_color(t.border)
            .bg(t.surface)
            .child(
              div()
                .flex_1()
                .min_w(0)
                .text_size(11.5)
                .text_color(t.muted)
                .child("Sign-in checks are off (Test & Continue): signed-out agents are not skipped."),
            )
            .child(
              h_flex()
                .id("zs-auth-bypass-reset")
                .h(24)
                .px(9)
                .flex_none()
                .items_center()
                .rounded(5)
                .border_1()
                .border_color(t.input)
                .bg(t.raised)
                .text_size(11)
                .text_color(t.foreground)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => this.updateConfigPatch({ authBypass: false }, cx))
                .child("Re-enable checks"),
            ),
        ),
      )
      .child(
        card("zs-card-slots", "Models for each kind of work", [
          h_flex()
            .gap(10)
            .items_center()
            .justify_between()
            .child(
              v_flex()
                .gap(1)
                .child(div().text_size(12).font_medium().text_color(t.foreground).child("Rewrite effort"))
                .child(
                  div()
                    .text_size(11)
                    .text_color(t.dim)
                    .child("How hard the rewrite thinks. Medium unless you change it."),
                ),
            )
            .child(
              h_flex()
                .p(2)
                .gap(2)
                .rounded(7)
                .bg(t.background)
                .border_1()
                .border_color(t.border)
                .children(
                  TRANSLATOR_EFFORT_LEVELS.map((lvl) => {
                    const active = this.config.translatorEffort === lvl.id;
                    return h_flex()
                      .id(`zs-teff-${lvl.id}`)
                      .h(24)
                      .px(8)
                      .items_center()
                      .rounded(5)
                      .text_size(11.5)
                      .cursor_pointer()
                      .when(active, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
                      .when(!active, (el) =>
                        el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)),
                      )
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => this.updateConfigPatch({ translatorEffort: lvl.id }, cx))
                      .child(lvl.short);
                  }),
                ),
            ),
          v_flex()
            .gap(6)
            .children(
              resolvedSlots.map((slot) => {
                const isOpen = this.expandedSlot === slot.id;
                const isRewriteChoice = slot.id === "translator";
                const offered = isOpen
                  ? slotChoices(slot.id, {
                      availableHarnesses: this.availableHarnesses,
                      extraModels: this.config.extraModels,
                      discoveredModels: this.discoveredModels,
                    })
                  : [];
                const choices = isRewriteChoice ? rewriteChoices(offered, this.availableHarnesses) : offered;

                return v_flex()
                  .id(`zs-slot-${slot.id}`)
                  .rounded(6)
                  .border_1()
                  .border_color(isOpen ? t.accent : t.border)
                  .bg(t.background)
                  .child(
                    h_flex()
                      .id(`zs-slot-open-${slot.id}`)
                      .h(34)
                      .px(10)
                      .gap(8)
                      .items_center()
                      .cursor_pointer()
                      .hover((s) => s.bg(t.hover))
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => {
                        this.expandedSlot = isOpen ? null : slot.id;
                        cx.notify();
                      })
                      .child(
                        div()
                          .w(140)
                          .flex_none()
                          .text_size(12)
                          .font_medium()
                          .text_color(t.foreground)
                          .child(isRewriteChoice ? REWRITE_CHOICE_LABEL : slot.label),
                      )
                      // "Same as the agent" names no agent, so it gets no agent's mark.
                      .when(!isRewriteChoice || slot.pinned, (el) =>
                        el.child(harnessMark(slot.harness, 13, t, this.availableHarnesses)),
                      )
                      .child(
                        div()
                          .flex_1()
                          .min_w(0)
                          .truncate()
                          .text_size(11.5)
                          .text_color(t.muted)
                          .child(
                            isRewriteChoice
                              ? rewriteChoiceText(slot, this.availableHarnesses)
                              : slot.pinned
                                ? `${slot.model?.label ?? slot.pinValue} (pinned)`
                                : `Auto → ${slot.model?.label ?? "Best fit"}`,
                          ),
                      )
                      .child(svg(modIcon("chevron-down")).size(11).flex_none().text_color(t.dim)),
                  )
                  .when(isOpen, (el) =>
                    el.child(
                      h_flex()
                        .flex_wrap()
                        .gap(5)
                        .px(10)
                        .pb(10)
                        .pt(4)
                        .border_t(1)
                        .border_color(t.border)
                        .children(
                          choices.map((ch) => {
                            const selected = (this.config.slots?.[slot.id] || "auto") === ch.value;
                            return h_flex()
                              .id(`zs-slot-pick-${slot.id}-${ch.value}`)
                              .h(24)
                              .px(8)
                              .gap(5)
                              .items_center()
                              .rounded(5)
                              .border_1()
                              .border_color(selected ? t.accent : t.border)
                              .bg(selected ? t.selected : t.raised)
                              .text_size(11)
                              .text_color(selected ? t.foreground : t.muted)
                              .cursor_pointer()
                              .hover((s) => s.bg(t.hover).text_color(t.foreground))
                              .on_mouse_down("left", stop)
                              .on_click((_e, cx) => {
                                this.expandedSlot = null;
                                this.updateConfigPatch({ slots: { [slot.id]: ch.value } }, cx);
                              })
                              .child(ch.label);
                          }),
                        ),
                    ),
                  );
              }),
            ),
          div()
            .text_size(11)
            .text_color(t.dim)
            .child(`Add your own models in ~/.config/herdr-app/${CONFIG_FILENAME} ("extraModels" / "slots").`),
        ]),
      )
      .child(
        card("zs-card-engine", "Routing (on this computer, or with Jev)", [
          h_flex()
            .gap(10)
            .items_center()
            .child(
              div()
                .size(8)
                .rounded_full()
                .flex_none()
                .bg(jevOn ? t.done : t.accent),
            )
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(2)
                .child(
                  div()
                    .text_size(12.5)
                    .font_medium()
                    .text_color(t.foreground)
                    .child(
                      jevOn ? `Jev is on (${this.jevKeyStatus.source})` : "Routing on this computer. No key needed.",
                    ),
                )
                .child(
                  div()
                    .text_size(11.5)
                    .text_color(t.muted)
                    .child(
                      jevOn
                        ? "Jev routes your text. The Jev QA mode can be used."
                        : this.jevKeyStatus.available
                          ? "A TypeSafe key was found. Routing stays local until you turn Jev on."
                          : this.jevLapsed
                            ? "Jev was switched off: no TypeSafe key was found. Add TYPESAFE_API_KEY, then turn it on here again."
                            : "Add TYPESAFE_API_KEY to be able to turn Jev on.",
                    ),
                ),
            )
            .when(this.jevKeyStatus.available, (el) =>
              el.child(
                togglePill("zs-toggle-jev", jevOn, jevOn ? "Jev On" : "Jev Paused", (_e, cx) =>
                  this.updateConfigPatch(cloudRoutingPatch(!jevOn), cx),
                ),
              ),
            ),
          div().id("zs-jev-notice").text_size(11.5).text_color(t.muted).child(CLOUD_ROUTING_NOTICE),
          h_flex()
            .gap(8)
            .items_center()
            .p(8)
            .rounded(6)
            .bg(t.background)
            .border_1()
            .border_color(t.border)
            .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(setupSnippet))
            .child(
              h_flex()
                .id("zs-copy-snippet")
                .h(24)
                .px(8)
                .gap(5)
                .flex_none()
                .items_center()
                .rounded(5)
                .border_1()
                .border_color(t.input)
                .bg(t.raised)
                .text_size(11)
                .text_color(t.foreground)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => {
                  try {
                    cx.write_to_clipboard(setupSnippet);
                    this.copiedSnippet = true;
                    cx.notify();
                    cx.timer.after(1800, (cx) => {
                      this.copiedSnippet = false;
                      cx.notify();
                    });
                  } catch {}
                })
                .child(svg(modIcon("copy")).size(11).flex_none())
                .child(this.copiedSnippet ? "Copied" : "Copy"),
            )
            .child(
              h_flex()
                .id("zs-test-jev")
                .h(24)
                .px(9)
                .gap(5)
                .flex_none()
                .items_center()
                .rounded(5)
                .border_1()
                .border_color(t.input)
                .bg(t.raised)
                .text_size(11)
                .font_medium()
                .text_color(t.foreground)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => this.runJevTest(cx))
                .child(this.jevTesting ? "Testing…" : "Test Jev"),
            ),
          ...(this.jevTestResult
            ? [
                div()
                  .text_size(11.5)
                  .text_color(this.jevTestResult.ok ? t.done : t.blocked)
                  .child(
                    this.jevTestResult.ok
                      ? `Connected to ${this.jevTestResult.model} in ${this.jevTestResult.latencyMs}ms (${this.jevTestResult.source}).`
                      : this.jevTestResult.error,
                  ),
              ]
            : []),
        ]),
      )
      .child(
        card("zs-card-defaults", "Launch Defaults & Safety", [
          h_flex()
            .gap(10)
            .items_center()
            .justify_between()
            .child(
              v_flex()
                .gap(1)
                .child(div().text_size(12).font_medium().text_color(t.foreground).child("Default mode"))
                .child(
                  div()
                    .text_size(11)
                    .text_color(t.dim)
                    .child(
                      "Translate rewrites a rough prompt and sends short, clear ones as typed. Raw sends your words as typed.",
                    ),
                ),
            )
            .child(
              h_flex()
                .p(2)
                .gap(2)
                .rounded(7)
                .bg(t.background)
                .border_1()
                .border_color(t.border)
                .children(
                  LAUNCH_MODES.map((m) => {
                    const active = this.config.defaultLaunchMode === m.id;
                    const needsKey = m.id === "jev_qa" && !cloudRoutingOn(this.config, this.jevKeyStatus);
                    return h_flex()
                      .id(`zs-def-mode-${m.id}`)
                      .h(24)
                      .px(8)
                      .items_center()
                      .rounded(5)
                      .text_size(11.5)
                      .cursor_pointer()
                      .when(active, (el) => el.bg(t.selected).text_color(t.foreground).font_semibold())
                      .when(!active, (el) =>
                        el.text_color(needsKey ? t.dim : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)),
                      )
                      .tooltip(
                        needsKey ? "Needs a TypeSafe key and Jev turned on. Until then it runs as Translate" : m.desc,
                      )
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => this.updateConfigPatch({ defaultLaunchMode: m.id }, cx))
                      .child(m.short);
                  }),
                ),
            ),
          h_flex()
            .gap(10)
            .items_center()
            .justify_between()
            .child(
              v_flex()
                .gap(1)
                .child(div().text_size(12).font_medium().text_color(t.foreground).child("Tab Focus on Launch"))
                .child(
                  div()
                    .text_size(11)
                    .text_color(t.dim)
                    .child("Go to the new tab when it opens, or leave it in the background."),
                ),
            )
            .child(
              togglePill(
                "zs-toggle-focus",
                this.config.focusOnLaunch,
                this.config.focusOnLaunch ? "Focus Tab" : "Background",
                (_e, cx) => this.updateConfigPatch({ focusOnLaunch: !this.config.focusOnLaunch }, cx),
              ),
            ),
          h_flex()
            .gap(10)
            .items_center()
            .justify_between()
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(1)
                .child(
                  div()
                    .text_size(12)
                    .font_medium()
                    .text_color(t.foreground)
                    .child("Skip Permission Prompts (Opt-in YOLO)"),
                )
                .child(div().text_size(11).text_color(t.dim).child(permissionSwitch.note)),
            )
            .child(
              togglePill("zs-toggle-yolo", this.config.yolo, permissionSwitch.label, (_e, cx) =>
                this.updateConfigPatch({ yolo: !this.config.yolo }, cx),
              ),
            ),
        ]),
      );
  }

  renderHistoryTab(t) {
    const s = this.historyData.summary;
    const jevPct = s.total > 0 ? `${Math.round((s.jevCount / s.total) * 100)}%` : "0%";
    const statBox = (label, val) =>
      v_flex()
        .flex_1()
        .p(10)
        .gap(2)
        .rounded(7)
        .border_1()
        .border_color(t.border)
        .bg(t.surface)
        .child(div().text_size(10.5).text_color(t.dim).child(label))
        .child(div().text_size(15).font_semibold().text_color(t.foreground).child(val));

    return v_flex()
      .id("zs-history-wrap")
      .flex_1()
      .min_h(0)
      .w_full()
      .p(18)
      .gap(12)
      .child(
        h_flex()
          .flex_none()
          .gap(10)
          .child(statBox("Launches", String(s.total)))
          .child(statBox("Routed by Jev", jevPct))
          .child(statBox("Median Jev time", s.medianJevMs ? `${s.medianJevMs}ms` : "—"))
          .child(statBox("Team Lead", String(s.byMode?.team_lead ?? 0))),
      )
      .child(
        v_flex()
          .id("zs-history-list")
          .flex_1()
          .min_h(0)
          .w_full()
          .overflow_y_scrollbar()
          .gap(4)
          .children(
            this.historyLoading
              ? [div().p(12).text_size(12).text_color(t.muted).child("Loading routing history…")]
              : this.historyData.entries.length === 0
                ? [
                    div()
                      .p(16)
                      .rounded(8)
                      .border_1()
                      .border_color(t.border)
                      .bg(t.surface)
                      .text_size(12)
                      .text_color(t.muted)
                      .child("Nothing logged yet. Fire your first shot."),
                  ]
                : this.historyData.entries.map((rec, idx) => {
                    const hasOv = Boolean(rec.overrides?.harness || rec.overrides?.model || rec.overrides?.effort);
                    return h_flex()
                      .id(`zs-hrow-${idx}`)
                      .h(34)
                      .flex_none()
                      .px(10)
                      .gap(8)
                      .items_center()
                      .rounded(6)
                      .border_1()
                      .border_color(t.border)
                      .bg(t.surface)
                      .text_size(11.5)
                      .child(div().w(84).flex_none().text_color(t.dim).child(formatShortTime(rec.timestamp)))
                      .child(
                        div()
                          .w(56)
                          .flex_none()
                          .px(5)
                          .py(1)
                          .rounded(4)
                          .bg(t.chrome)
                          .text_size(10.5)
                          .text_color(rec.tier === "jev" ? t.accent : t.muted)
                          .child(rec.tier === "jev" ? "⚡ Jev" : "Local"),
                      )
                      .child(
                        div()
                          .w(84)
                          .flex_none()
                          .truncate()
                          .text_color(t.foreground)
                          .font_medium()
                          .child(rec.mode || "single"),
                      )
                      .child(
                        div()
                          .flex_1()
                          .min_w(0)
                          .truncate()
                          .text_color(t.foreground)
                          .child(`${rec.harness || "auto"} · ${rec.model || "default"}`),
                      )
                      .child(
                        div()
                          .w(48)
                          .flex_none()
                          .text_color(t.muted)
                          .child(rec.effort || "auto"),
                      )
                      .child(
                        div()
                          .w(50)
                          .flex_none()
                          .text_color(t.dim)
                          .child(rec.latency_ms != null ? `${rec.latency_ms}ms` : "—"),
                      )
                      .when(hasOv, (el) =>
                        el.child(
                          div()
                            .flex_none()
                            .px(5)
                            .py(1)
                            .rounded(4)
                            .bg(t.selected)
                            .text_size(10)
                            .text_color(t.foreground)
                            .child("manual"),
                        ),
                      );
                  }),
          ),
      )
      .child(
        div()
          .flex_none()
          .text_size(11)
          .text_color(t.dim)
          .child(
            "History keeps when, which router and how long it took, its scores, and the agent, model, effort and mode chosen. Never what you typed, a folder or a file name.",
          ),
      );
  }

  // ---- Main Modal Render (Strict 760x540 Zero-Shift Geometry) ----

  renderModal() {
    const t = theme();
    const installed = this.availableHarnesses;
    const authPool = filterRoutableHarnesses(installed, this.authMap, { authBypass: this.config.authBypass });
    const selectedModel = modelById(this.model, this.config.extraModels, this.discoveredModels);
    const supportedEfforts = supportedEffortsForSelection(
      this.harness,
      this.model,
      this.config.extraModels,
      this.discoveredModels,
    );
    const hasManualRouteLock = this.harness !== "auto" || this.model !== "auto" || this.effort !== "auto";
    const hasManual = hasManualRouteLock || this.launchMode !== this.config.defaultLaunchMode;
    const canLaunch = hasLaunchableText(this.text) && !this.submitting && !this.noAgentsInstalled;

    const targetLabel = this.target.machine
      ? `@${this.target.machine}${this.target.spaceName && this.target.spaceName !== `@${this.target.machine}` ? ` · ${this.target.spaceName}` : ""}`
      : this.target.createNewSpace
        ? `New: ${this.target.spaceName}`
        : `${this.target.spaceName} · ${tilde(this.target.folder)}`;

    // Band 1: Fixed 52px Header
    const targetTrigger = h_flex()
      .id("zs-target-trigger")
      .h(26)
      .max_w(295)
      .px(8)
      .gap(6)
      .items_center()
      .rounded(6)
      .bg(t.chrome)
      .border_1()
      .border_color(this.targetMenuOpen ? t.accent : t.border)
      .hover((s) => s.bg(t.hover).border_color(t.input))
      .cursor_pointer()
      .tooltip("Pick target Herdr space, paired remote machine, or new folder")
      .child(
        svg(modIcon(this.target.machine ? "server" : "folder"))
          .size(12)
          .flex_none()
          .text_color(t.muted),
      )
      .child(div().min_w(0).truncate().text_size(11.5).text_color(t.foreground).child(targetLabel))
      .child(svg(modIcon("chevron-down")).size(11).flex_none().text_color(t.dim));

    const header = h_flex()
      .id("zs-header")
      .h(52)
      .flex_none()
      .px(18)
      .gap(10)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(svg(modIcon("spark")).size(16).flex_none().text_color(t.accent))
      .child(div().flex_none().text_size(14.5).font_semibold().text_color(t.foreground).child(DISPLAY_NAME))
      .child(
        Popover.new("zs-target-menu")
          .anchor("top_left")
          .open(this.targetMenuOpen)
          .on_open_change((open, cx) => {
            this.targetMenuOpen = Boolean(open);
            if (!this.targetMenuOpen && this.viewMode === "compose" && !this.noAgentsInstalled) this.editor.focus();
            cx.notify();
          })
          .trigger(targetTrigger)
          .content(this.renderTargetPopover(t)),
      )
      .child(div().flex_1())
      .child(
        h_flex()
          .id("zs-focus-toggle")
          .h(24)
          .px(7)
          .flex_none()
          .items_center()
          .rounded(5)
          .border_1()
          .border_color(this.focusOnLaunch ? t.border : t.accent)
          .bg(this.focusOnLaunch ? t.chrome : t.selected)
          .text_size(11)
          .text_color(this.focusOnLaunch ? t.muted : t.foreground)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(
            this.focusOnLaunch
              ? "Switches focus to the new tab on launch (click for background)"
              : "Launches quietly in the background without moving focus",
          )
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => {
            this.focusOnLaunch = !this.focusOnLaunch;
            cx.notify();
          })
          .child(this.focusOnLaunch ? "Focus" : "Background"),
      )
      .child(
        h_flex()
          .id("zs-gear-btn")
          .size(26)
          .flex_none()
          .items_center()
          .justify_center()
          .rounded(6)
          .when(this.viewMode !== "compose", (el) => el.bg(t.selected).text_color(t.accent))
          .when(this.viewMode === "compose", (el) =>
            el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)),
          )
          .cursor_pointer()
          .tooltip("Agents, models, Jev and History")
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => {
            if (this.viewMode !== "compose") this.closeDrawer(cx);
            else this.openDrawer("settings", cx);
          })
          .child(svg(modIcon("gear")).size(14)),
      )
      .child(
        h_flex()
          .id("zs-close")
          .size(26)
          .flex_none()
          .items_center()
          .justify_center()
          .rounded(6)
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer()
          .on_mouse_down("left", stop)
          .on_click(() => {
            if (!this.submitting) this.closeModal();
          })
          .child(svg(modIcon("close")).size(14)),
      );

    // Settings/History drawer inside the exact 760x540 frame.
    if (this.viewMode !== "compose") {
      return v_flex()
        .id("zs-root")
        .size_full()
        .min_h(0)
        .bg(t.popover)
        .text_color(t.foreground)
        .track_focus(this.handle)
        .on_key_down((e, cx) => this.onKeyDown(e, cx))
        .child(header)
        .child(this.renderDrawerBody(t));
    }

    // Zero-CLI onboarding view (ONLY when 0 CLIs are installed).
    if (this.noAgentsInstalled) {
      return v_flex()
        .id("zs-root")
        .size_full()
        .min_h(0)
        .bg(t.popover)
        .text_color(t.foreground)
        .track_focus(this.handle)
        .on_key_down((e, cx) => this.onKeyDown(e, cx))
        .child(header)
        .child(this.renderZeroAgentsView(t));
    }

    // Non-blocking Sign-In banner (ONLY when ALL installed agents report signed_out and user hasn't bypassed).
    const authBanner = authPool.allConfirmedSignedOut
      ? h_flex()
          .id("zs-auth-banner")
          .h(40)
          .flex_none()
          .px(16)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(t.working)
          .bg(t.surface)
          .child(div().size(7).rounded_full().flex_none().bg(t.working))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(11.5)
              .text_color(t.foreground)
              .child("Sign in to at least one agent to route automatically:"),
          )
          .children(
            authPool.signedOutFrontiers.slice(0, 3).map((h) =>
              h_flex()
                .id(`zs-banner-login-${h.id}`)
                .h(24)
                .px(8)
                .flex_none()
                .items_center()
                .rounded(5)
                .bg(t.solid)
                .text_size(11)
                .font_semibold()
                .text_color(t.solid_foreground)
                .cursor_pointer()
                .hover((s) => s.opacity(0.88))
                .on_mouse_down("left", stop)
                .on_click(() => this.launchFrontierSignIn(h.id))
                .child(FRONTIER_LOGIN_COMMANDS[h.id]?.shortLabel ?? `Sign in ${h.short}`),
            ),
          )
          .child(
            h_flex()
              .id("zs-banner-bypass")
              .h(24)
              .px(8)
              .flex_none()
              .items_center()
              .rounded(5)
              .border_1()
              .border_color(t.input)
              .bg(t.raised)
              .text_size(11)
              .text_color(t.muted)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip("Turn sign-in checks off: for an API key, Bedrock or Vertex")
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => this.updateConfigPatch({ authBypass: true }, cx))
              .child("Test & Continue"),
          )
      : null;

    // Band 2: Flexible Editor Pane
    const editorPane = v_flex()
      .id("zs-editor-area")
      .flex_1()
      .min_h(0)
      .w_full()
      .overflow_hidden()
      .p(16)
      .child(
        v_flex()
          .id("zs-editor-shell")
          .size_full()
          .min_h(0)
          .overflow_hidden()
          .rounded(8)
          .border_1()
          .border_color(this.editorFocused ? t.accent : t.input)
          .bg(t.background)
          .p(14)
          .on_size_change((size, cx) => {
            const zoom = Number(settings().zoom) || 1;
            const inner = Math.max(80, Math.floor(size.height / zoom) - 28);
            if (Math.abs(inner - this.editorHeight) >= 2) {
              this.editorHeight = inner;
              cx.notify();
            }
          })
          .child(
            Textarea.new(this.editor)
              .w_full()
              .h(this.editorHeight)
              .text_size(14)
              .line_height("21px")
              .text_color(t.foreground),
          ),
      );

    // Optional Attachment Strip
    const attachmentStrip =
      this.attachments.length > 0
        ? h_flex()
            .id("zs-attachments")
            .flex_none()
            .flex_wrap()
            .gap(6)
            .px(16)
            .pb(10)
            .children(
              this.attachments.map((att, idx) =>
                h_flex()
                  .id(`zs-att-${idx}`)
                  .h(24)
                  .px(6)
                  .gap(5)
                  .items_center()
                  .rounded(5)
                  .border_1()
                  .border_color(t.border)
                  .bg(t.raised)
                  .when(att.isImage, (el) =>
                    el.child(div().size(16).flex_none().rounded(3).overflow_hidden().child(image(att.path).size(16))),
                  )
                  .child(
                    div()
                      .max_w(170)
                      .truncate()
                      .text_size(11)
                      .text_color(t.foreground)
                      .tooltip(att.path)
                      .child(att.name),
                  )
                  .child(
                    h_flex()
                      .id(`zs-att-rm-${idx}`)
                      .size(16)
                      .items_center()
                      .justify_center()
                      .rounded(3)
                      .cursor_pointer()
                      .text_size(11)
                      .text_color(t.dim)
                      .hover((s) => s.bg(t.hover).text_color(t.foreground))
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => this.removeAttachment(att.path, cx))
                      .child("×"),
                  ),
              ),
            )
        : null;

    // Band 3: Fixed-Height Controls (2 crisp rows = 96px, 0px layout shift)
    const visibleHarnesses = [
      { id: "auto", short: "Auto", desc: "Auto-route across your signed-in coding agents." },
      ...installed.slice(0, 4),
    ];

    const harnessGroup = h_flex()
      .id("zs-harness-group")
      .h(32)
      .flex_none()
      .p(2)
      .gap(2)
      .rounded(7)
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .children(
        visibleHarnesses.map((h) => {
          const active = this.harness === h.id;
          const authSt = h.id !== "auto" ? this.authMap?.[h.id]?.status : null;
          const isSignedOut = authSt === "signed_out" && !this.config.authBypass;
          const tip = isSignedOut
            ? `${h.label} is signed out — skipped in Auto mode (sign in via Settings)`
            : h.desc || h.label;

          return h_flex()
            .id(`zs-h-${h.id}`)
            .flex_none()
            .min_w(0)
            .h_full()
            .gap(5)
            .px(8)
            .items_center()
            .justify_center()
            .rounded(5)
            .bg(active ? t.raised : t.background)
            .when(active, (el) => el.border_1().border_color(t.input).font_semibold())
            .text_size(11.5)
            .text_color(active ? t.foreground : isSignedOut ? t.dim : t.muted)
            .cursor_pointer()
            .hover((s) => s.text_color(t.foreground).when(!active, (x) => x.bg(t.hover)))
            .tooltip(tip)
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => this.selectHarness(h.id, cx))
            .when(h.id !== "auto", (el) => el.child(harnessMark(h.id, 12, t, installed, isSignedOut)))
            .child(div().truncate().child(h.short))
            .when(authSt === "ready" || isSignedOut, (el) =>
              el.child(
                div()
                  .size(5)
                  .rounded_full()
                  .flex_none()
                  .bg(authSt === "ready" ? t.done : t.working),
              ),
            );
        }),
      );

    const modelLabel = selectedModel
      ? selectedModel.label
      : this.harness === "auto"
        ? "Auto · Best fit"
        : `Auto · ${harnessById(this.harness, installed).short}`;

    const modelTrigger = h_flex()
      .id("zs-model-trigger")
      .w_full()
      .min_w(0)
      .h(32)
      .px(10)
      .gap(8)
      .items_center()
      .rounded(7)
      .border_1()
      .border_color(this.modelMenuOpen ? t.accent : t.input)
      .bg(t.background)
      .hover((s) => s.bg(t.hover))
      .cursor_pointer()
      .tooltip("Pick a model, or leave it on Auto")
      .child(
        harnessMark(
          selectedModel ? selectedModel.harness : this.harness,
          13,
          t,
          installed,
          !selectedModel && this.harness === "auto",
        ),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12)
          .font_medium()
          .text_color(selectedModel ? t.foreground : t.muted)
          .child(modelLabel),
      )
      .child(svg(modIcon("chevron-down")).size(12).flex_none().text_color(t.dim));

    const effortBar = h_flex()
      .id("zs-effort-group")
      .flex_1()
      .min_w(0)
      .h(32)
      .p(2)
      .gap(2)
      .rounded(7)
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .children(
        EFFORT_LEVELS.map((lvl) => {
          const enabled = lvl.id === "auto" || supportedEfforts.includes(lvl.id);
          const active = this.effort === lvl.id;
          return h_flex()
            .id(`zs-eff-${lvl.id}`)
            .flex_1()
            .min_w(0)
            .h_full()
            .items_center()
            .justify_center()
            .rounded(5)
            .text_size(11.5)
            .when(active, (el) =>
              el.bg(t.raised).border_1().border_color(t.input).font_semibold().text_color(t.foreground),
            )
            .when(!active && enabled, (el) =>
              el
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground)),
            )
            .when(!enabled, (el) => el.text_color(t.dim).opacity(0.38))
            .tooltip(enabled ? lvl.desc : `${lvl.label} is not supported by the chosen model`)
            .when(enabled, (el) => el.on_mouse_down("left", stop).on_click((_e, cx) => this.selectEffort(lvl.id, cx)))
            .child(lvl.short);
        }),
      );

    const pipelineGroup = h_flex()
      .id("zs-pipeline-group")
      .w(218)
      .h(32)
      .flex_none()
      .p(2)
      .gap(2)
      .rounded(7)
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .children(
        LAUNCH_MODES.map((m) => {
          const active = this.launchMode === m.id;
          const needsKey = m.id === "jev_qa" && !cloudRoutingOn(this.config, this.jevKeyStatus);
          return h_flex()
            .id(`zs-pipe-${m.id}`)
            .flex_1()
            .min_w(0)
            .h_full()
            .items_center()
            .justify_center()
            .rounded(5)
            .text_size(11.5)
            .cursor_pointer()
            .when(active, (el) =>
              el.bg(t.raised).border_1().border_color(t.input).font_semibold().text_color(t.foreground),
            )
            .when(!active, (el) =>
              el.text_color(needsKey ? t.dim : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)),
            )
            .tooltip(needsKey ? "Add a TypeSafe key and turn Jev on in Settings to use Jev QA" : m.desc)
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => this.selectLaunchMode(m.id, cx))
            .child(m.short);
        }),
      );

    const controls = v_flex()
      .id("zs-controls")
      .h(96)
      .flex_none()
      .px(18)
      .py(10)
      .gap(8)
      .border_t(1)
      .border_color(t.border)
      .bg(t.surface)
      .child(
        h_flex()
          .h(32)
          .gap(10)
          .items_center()
          .child(div().w(50).flex_none().text_size(11.5).font_medium().text_color(t.muted).child("Agent"))
          .child(harnessGroup)
          .child(
            div()
              .flex_1()
              .min_w(0)
              .child(
                Popover.new("zs-model-menu")
                  .anchor("top_right")
                  .open(this.modelMenuOpen)
                  .on_open_change((open, cx) => {
                    this.modelMenuOpen = Boolean(open);
                    if (!this.modelMenuOpen) this.editor.focus();
                    cx.notify();
                  })
                  .trigger(modelTrigger)
                  .content(this.renderModelPopover(t)),
              ),
          ),
      )
      .child(
        h_flex()
          .h(32)
          .gap(10)
          .items_center()
          .child(div().w(50).flex_none().text_size(11.5).font_medium().text_color(t.muted).child("Effort"))
          .child(effortBar)
          .child(pipelineGroup),
      );

    // Band 4: Fixed 56px Footer (Honest `Est.` preview label!)
    const gateInfo = this.text.trim()
      ? shouldTranslatePrompt(this.text.trim(), {
          launchMode: this.launchMode,
          cachedJev: this.matchingCachedJev(),
          hasImages: this.hasImages(),
          attachmentCount: this.attachments.length,
        })
      : null;

    let routeLabel = "";
    if (this.routePlan) {
      if (hasManualRouteLock) {
        routeLabel = `${this.routePlan.summaryLine} (locked)`;
      } else if (this.launchMode !== "raw" && gateInfo?.translate) {
        routeLabel = `Est. · ${this.routePlan.summaryLine}`;
      } else if (this.launchMode !== "raw" && gateInfo && !gateInfo.translate) {
        routeLabel = `${this.routePlan.summaryLine} · as typed`;
      } else {
        routeLabel = this.routePlan.summaryLine;
      }
    }

    const statusText = this.error
      ? this.error
      : this.submitting
        ? this.stageText
        : routeLabel
          ? routeLabel
          : cloudRoutingOn(this.config, this.jevKeyStatus)
            ? "⚡ Jev is on · Type to see the route"
            : "Routing on this computer · Type to see the route";

    const gateNote =
      this.routePlan && this.launchMode !== "raw" && gateInfo
        ? gateInfo.translate
          ? "\nAn estimate: Auto choices are picked again after the rewrite."
          : "\nNo rewrite needed: it launches as typed."
        : "";

    const statusTooltip = this.routePlan
      ? `${this.routePlan.rationale}\n${formatRouteDiagnostics(this.routePlan)}${gateNote}`
      : "Routing runs on this computer unless Jev is on.";

    const statusLine = h_flex()
      .id("zs-status")
      .flex_1()
      .min_w(0)
      .gap(6)
      .items_center()
      .tooltip(statusTooltip)
      .when(this.jevLoading || this.submitting, (el) =>
        el.child(svg(modIcon("ring")).size(12).flex_none().text_color(t.accent).spin(900)),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12)
          .text_color(
            this.error
              ? t.blocked
              : this.routePlan?.degradedFromJev
                ? t.working
                : this.routePlan
                  ? t.foreground
                  : t.muted,
          )
          .child(statusText),
      );

    const footerActions = this.submitting
      ? h_flex()
          .flex_none()
          .gap(8)
          .items_center()
          .child(
            h_flex()
              .id("zs-launch-raw-now")
              .h(32)
              .px(12)
              .items_center()
              .rounded(6)
              .border_1()
              .border_color(t.input)
              .bg(t.raised)
              .text_size(12)
              .font_medium()
              .text_color(t.foreground)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .tooltip("Skip the rewrite and launch your text as typed")
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => this.submit(cx, { forceRaw: true }))
              .child("Launch Raw Now"),
          )
      : h_flex()
          .flex_none()
          .gap(8)
          .items_center()
          .child(
            h_flex()
              .id("zs-attach")
              .h(32)
              .px(9)
              .gap(5)
              .items_center()
              .rounded(6)
              .border_1()
              .border_color(t.border)
              .bg(t.raised)
              .text_size(12)
              .text_color(t.muted)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip("Attach files or screenshots (you can also drag-drop or press Cmd+V / Ctrl+V)")
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => this.openFilePicker(cx))
              .child(svg(modIcon("clip")).size(13).flex_none())
              .when(this.attachments.length > 0, (el) =>
                el.child(
                  div().text_size(11).font_semibold().text_color(t.accent).child(String(this.attachments.length)),
                ),
              ),
          )
          .when(hasManual, (el) =>
            el.child(
              h_flex()
                .id("zs-reset")
                .h(32)
                .px(10)
                .items_center()
                .rounded(6)
                .border_1()
                .border_color(t.border)
                .bg(t.raised)
                .text_size(12)
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .tooltip("Reset agent, model, effort and mode to the defaults")
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => this.resetOverrides(cx))
                .child("Reset"),
            ),
          )
          .child(
            h_flex()
              .id("zs-cancel")
              .w(68)
              .h(32)
              .items_center()
              .justify_center()
              .rounded(6)
              .border_1()
              .border_color(t.input)
              .bg(t.raised)
              .text_size(12)
              .font_medium()
              .text_color(t.foreground)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_mouse_down("left", stop)
              .on_click(() => this.closeModal())
              .child("Cancel"),
          )
          .child(
            h_flex()
              .id("zs-launch")
              .w(112)
              .h(32)
              .gap(6)
              .items_center()
              .justify_center()
              .rounded(6)
              .border_1()
              .border_color(t.solid)
              .bg(t.solid)
              .text_size(12)
              .font_semibold()
              .text_color(t.solid_foreground)
              .when(!canLaunch, (el) => el.opacity(0.45))
              .when(canLaunch, (el) =>
                el
                  .cursor_pointer()
                  .hover((s) => s.opacity(0.88))
                  .on_mouse_down("left", stop)
                  .on_click((_e, cx) => this.submit(cx)),
              )
              .tooltip("Press Enter to launch · Shift+Enter for a new line")
              .child("Launch  ↵"),
          );

    const footer = h_flex()
      .id("zs-footer")
      .h(56)
      .flex_none()
      .px(18)
      .gap(10)
      .items_center()
      .border_t(1)
      .border_color(t.border)
      .bg(t.popover)
      .child(statusLine)
      .child(footerActions);

    const longText = longTextNotice(this.text);

    return v_flex()
      .id("zs-root")
      .size_full()
      .min_h(0)
      .bg(t.popover)
      .text_color(t.foreground)
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.onKeyDown(e, cx))
      .on_drop((e, cx) => {
        if (e?.paths?.length) this.addAttachments(e.paths, cx);
      })
      .child(header)
      .when(authBanner !== null, (el) => el.child(authBanner))
      .child(editorPane)
      .when(attachmentStrip !== null, (el) => el.child(attachmentStrip))
      .child(controls)
      .when(longText !== null, (el) =>
        el.child(
          div().id("zs-long-text-note").flex_none().px(18).pb(6).text_size(11.5).text_color(t.working).child(longText),
        ),
      )
      .child(footer);
  }

  render(cx) {
    if (this.role === "runner") return this.renderRunner();
    if (this.role === "trigger") return this.renderTrigger(cx);
    return this.renderModal();
  }
}
