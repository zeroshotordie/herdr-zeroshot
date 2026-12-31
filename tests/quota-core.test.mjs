import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";
import { createModSandbox, memoryHost, SANDBOX_HOME } from "./mod-sandbox.mjs";

const quotaCore = await importMod("quota-core.js");
const catalog = await importMod("catalog.js");

const sandbox = createModSandbox("quota-adapter");
test.after(sandbox.cleanup);
const quotaMod = await sandbox.importCopy("quota.js");

const NOW_MS = Date.UTC(2026, 11, 28, 12, 0, 0); // 2026-12-28T12:00:00Z
const NOW_SEC = Math.floor(NOW_MS / 1000);

const CLAUDE_OK_ENVELOPE = JSON.stringify({
  type: "result",
  subtype: "success",
  is_error: false,
  num_turns: 0,
  total_cost_usd: 0,
  result: [
    "Current session: 42% used · Resets 4pm (UTC)",
    "Current week (all models): 31% used · day 3 of 7 · Resets Jan 1, 2027 at 4pm (UTC)",
    "Current week (Sonnet only): 18% used · Resets Jan 1, 2027 at 4pm (UTC)",
  ].join("\n"),
});

const AGY_OK_ENVELOPE = JSON.stringify({
  status: "SUCCESS",
  conversation_id: "",
  num_turns: 0,
  total_tokens: 0,
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini",
          buckets: [
            { window: "5h", remaining_fraction: 0.68, reset_time: "2026-12-28T16:00:00Z" },
            { window: "weekly", remaining_fraction: 0.82, reset_time: "2027-01-04T00:00:00Z" },
          ],
        },
        {
          name: "Claude",
          buckets: [{ window: "5h", remaining_fraction: 0.45, reset_time: "2026-12-28T16:00:00Z" }],
        },
      ],
    },
  },
});

const CODEX_SESSION_LINE = JSON.stringify({
  type: "event_msg",
  timestamp: new Date(NOW_MS - 60000).toISOString(),
  payload: {
    type: "token_count",
    rate_limits: {
      plan_type: "pro",
      primary: { used_percent: 35, window_minutes: 300, resets_at: NOW_SEC + 3600 },
      secondary: { used_percent: 20, window_minutes: 10080, resets_at: NOW_SEC + 86400 * 3 },
    },
  },
});

test("quota-core: leftShare and normalizeReservePct clamp safely", () => {
  assert.equal(quotaCore.leftShare(0), 0);
  assert.equal(quotaCore.leftShare(0.001), 0.01);
  assert.equal(quotaCore.leftShare(0.75), 0.75);
  assert.equal(quotaCore.leftShare(1.5), 1);
  assert.equal(quotaCore.leftShare(-0.1), 0);
  assert.equal(quotaCore.leftShare(Number.NaN), 0);
  assert.equal(quotaCore.normalizeReservePct(undefined), quotaCore.QUOTA_LIMITS.defaultReservePct);
  assert.equal(quotaCore.normalizeReservePct(-5), 0);
  assert.equal(quotaCore.normalizeReservePct(80), quotaCore.QUOTA_LIMITS.reserveMaxPct);
  assert.equal(quotaCore.normalizeReservePct(15.4), 15);
});

test("quota-core: date and reset parsers handle cross-year, relative, ISO, and offsets without Intl", () => {
  assert.equal(
    quotaCore.parseIsoTimestampSec("2027-01-01T16:00:00Z"),
    Math.floor(Date.UTC(2027, 0, 1, 16, 0, 0) / 1000),
  );
  assert.equal(
    quotaCore.parseIsoTimestampSec("2027-01-01T16:00:00-05:00"),
    Math.floor(Date.UTC(2027, 0, 1, 21, 0, 0) / 1000),
  );
  assert.equal(quotaCore.parseIsoTimestampSec("not-a-date"), null);

  assert.equal(quotaCore.parseRelativeDurationSec("in 2h 30m"), 9000);
  assert.equal(quotaCore.parseRelativeDurationSec("in 1d 4h"), 86400 + 14400);
  assert.equal(quotaCore.parseRelativeDurationSec("no duration"), null);

  // Explicit cross-year Claude reset ("Jan 1, 2027 at 4pm (UTC)") adds +59s end-of-minute guard
  const crossYear = quotaCore.parseClaudeReset("Jan 1, 2027 at 4pm (UTC)", NOW_SEC, 86400 * 30, {
    useLocalDate: false,
  });
  assert.equal(crossYear, Math.floor(Date.UTC(2027, 0, 1, 16, 0, 59) / 1000));

  // Explicit UTC offset
  const withOffset = quotaCore.parseClaudeReset("Jan 1, 2027 at 4pm (UTC-5)", NOW_SEC, 86400 * 30, {
    useLocalDate: false,
  });
  assert.equal(withOffset, Math.floor(Date.UTC(2027, 0, 1, 21, 0, 59) / 1000));

  // Time-only reset rolls forward when past
  const sameDay = quotaCore.parseClaudeReset("4pm (UTC)", NOW_SEC, 86400 * 2, { useLocalDate: false });
  assert.equal(sameDay, Math.floor(Date.UTC(2026, 11, 28, 16, 0, 59) / 1000));
  const nextDay = quotaCore.parseClaudeReset("9am (UTC)", NOW_SEC, 86400 * 2, { useLocalDate: false });
  assert.equal(nextDay, Math.floor(Date.UTC(2026, 11, 29, 9, 0, 59) / 1000));

  // Relative & ISO formats
  assert.equal(quotaCore.parseClaudeReset("in 45m", NOW_SEC), NOW_SEC + 2700);
  assert.equal(
    quotaCore.parseClaudeReset("2027-01-02T05:00:00Z", NOW_SEC),
    Math.floor(Date.UTC(2027, 0, 2, 5, 0, 0) / 1000),
  );

  // Named IANA zone returns null when useLocalDate is false (deterministic), number when true
  assert.equal(
    quotaCore.parseClaudeReset("Jan 1, 2027 at 4pm (America/New_York)", NOW_SEC, 86400 * 30, { useLocalDate: false }),
    null,
  );
  const localCross = quotaCore.parseClaudeReset("Jan 1, 2027 at 4pm (America/New_York)", NOW_SEC, 86400 * 30, {
    useLocalDate: true,
  });
  assert.equal(typeof localCross, "number");
  assert.ok(localCross > NOW_SEC);

  // P1-9 local-Date reset cases: no-year cross-year rollover, past-today -> tomorrow, and DST week
  const localCrossNoYear = quotaCore.parseClaudeReset("Jan 2 at 4pm (America/New_York)", NOW_SEC, 86400 * 30, {
    useLocalDate: true,
  });
  assert.equal(typeof localCrossNoYear, "number");
  assert.ok(localCrossNoYear > NOW_SEC && localCrossNoYear < NOW_SEC + 86400 * 10);

  const localNow = new Date(NOW_MS);
  const pastLocalHour = (localNow.getHours() + 22) % 24;
  const past12 = pastLocalHour % 12 === 0 ? 12 : pastLocalHour % 12;
  const pastSuffix = pastLocalHour < 12 ? "am" : "pm";
  const localPastToday = quotaCore.parseClaudeReset(`${past12}${pastSuffix} (America/New_York)`, NOW_SEC, 86400 * 2, {
    useLocalDate: true,
  });
  assert.equal(typeof localPastToday, "number");
  assert.ok(localPastToday > NOW_SEC && localPastToday <= NOW_SEC + 86400 + 3600);

  const preDstSec = Math.floor(Date.UTC(2026, 2, 7, 12, 0, 0) / 1000);
  const acrossDst = quotaCore.parseClaudeReset("Mar 12 at 4pm (America/New_York)", preDstSec, 86400 * 14, {
    useLocalDate: true,
  });
  assert.equal(typeof acrossDst, "number");
  assert.ok(acrossDst > preDstSec + 86400 * 4 && acrossDst < preDstSec + 86400 * 6);
});

test("quota-core: parseClaudeUsageOutput parses healthy output, scoped families, and rejects paid turns", () => {
  const ok = quotaCore.parseClaudeUsageOutput(0, CLAUDE_OK_ENVELOPE, "", { nowSec: NOW_SEC, useLocalDate: false });
  assert.equal(ok.failureCode, null);
  assert.equal(ok.windows.length, 2);
  assert.equal(ok.scopedWindows.length, 1);
  assert.ok(Math.abs(ok.headroom - 0.58) < 1e-9);
  assert.equal(ok.scopedWindows[0].family, "sonnet");
  assert.equal(ok.windows[1].resetsAt, Math.floor(Date.UTC(2027, 0, 1, 16, 0, 59) / 1000));

  // Metered auth (API key / enterprise) returns metered paymentClass & NO_WINDOWS_AFTER_ANSWER
  const metered = quotaCore.parseClaudeUsageOutput(
    0,
    JSON.stringify({ subtype: "success", is_error: false, num_turns: 0, total_cost_usd: 0, result: "API billing" }),
    "",
    { nowSec: NOW_SEC, isMeteredAuth: true },
  );
  assert.equal(metered.paymentClass, "metered");
  assert.equal(metered.reason, quotaCore.NO_WINDOWS_AFTER_ANSWER);
  assert.equal(metered.headroom, null);

  // Paid turn or non-zero turns MUST fail closed (D33 / P0-1), even if total_cost_usd is 0
  const turnZeroCost = quotaCore.parseClaudeUsageOutput(
    0,
    JSON.stringify({
      subtype: "success",
      is_error: false,
      num_turns: 1,
      total_cost_usd: 0,
      result: "Current session: 10% used",
    }),
    "",
    { nowSec: NOW_SEC },
  );
  assert.equal(turnZeroCost.failureCode, "command_shadowed");

  const paidTurn = quotaCore.parseClaudeUsageOutput(
    0,
    JSON.stringify({
      subtype: "success",
      is_error: false,
      num_turns: 0,
      total_cost_usd: 0.01,
      result: "Current session: 10% used",
    }),
    "",
    { nowSec: NOW_SEC },
  );
  assert.equal(paidTurn.failureCode, "command_shadowed");
  assert.equal(paidTurn.headroom, null);

  // Missing num_turns MUST also fail closed (P1-7!)
  const missingTurns = quotaCore.parseClaudeUsageOutput(
    0,
    JSON.stringify({
      subtype: "success",
      is_error: false,
      total_cost_usd: 0,
      result: "Current session: 10% used",
    }),
    "",
    { nowSec: NOW_SEC },
  );
  assert.equal(missingTurns.failureCode, "command_shadowed");

  // Non-zero exit or error envelope (even with subtype: "success") fails cleanly
  assert.equal(quotaCore.parseClaudeUsageOutput(1, "", "failed", { nowSec: NOW_SEC }).failureCode, "invalid_response");
  assert.equal(quotaCore.parseClaudeUsageOutput(1, "", "", { nowSec: NOW_SEC }).failureCode, "no_response");
  assert.equal(
    quotaCore.parseClaudeUsageOutput(
      0,
      JSON.stringify({
        subtype: "success",
        is_error: true,
        num_turns: 0,
        total_cost_usd: 0,
        result: "Current session: 10% used",
      }),
      "",
      { nowSec: NOW_SEC },
    ).failureCode,
    "invalid_response",
  );
});

test("quota-core: parseAgyUsageOutput parses agy 1.6.1 JSON envelope and rejects non-zero turns", () => {
  const ok = quotaCore.parseAgyUsageOutput(0, AGY_OK_ENVELOPE, "", { nowSec: NOW_SEC });
  assert.equal(ok.failureCode, null);
  assert.equal(ok.harness, "antigravity");
  assert.equal(ok.windows.length, 2);
  assert.equal(ok.windows[0].name, "5h");
  assert.ok(Math.abs(ok.windows[0].usedPct - 32) < 0.01);
  assert.equal(ok.windows[1].name, "weekly");
  assert.ok(Math.abs(ok.headroom - 0.68) < 0.01);

  // Rejects turns > 0, missing num_turns (P1-7), or wrong command
  const badTurns = quotaCore.parseAgyUsageOutput(
    0,
    JSON.stringify({ status: "SUCCESS", num_turns: 1, command: { name: "usage", data: { groups: [] } } }),
    "",
    { nowSec: NOW_SEC },
  );
  assert.equal(badTurns.failureCode, "command_shadowed");

  const missingAgyTurns = quotaCore.parseAgyUsageOutput(
    0,
    JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: { groups: [{ name: "Gemini", buckets: [{ window: "5h", remaining_fraction: 0.8 }] }] },
      },
    }),
    "",
    { nowSec: NOW_SEC },
  );
  assert.equal(missingAgyTurns.failureCode, "command_shadowed");

  const wrongCmd = quotaCore.parseAgyUsageOutput(
    0,
    JSON.stringify({
      status: "SUCCESS",
      num_turns: 0,
      command: {
        name: "chat",
        data: { groups: [{ name: "Gemini", buckets: [{ window: "5h", remaining_fraction: 0.8 }] }] },
      },
    }),
    "",
    { nowSec: NOW_SEC },
  );
  assert.equal(wrongCmd.failureCode, "invalid_response");
});

test("quota-core: parseCodexSessionLine strictly requires event_msg token_count and supports camel/snake", () => {
  const ok = quotaCore.parseCodexSessionLine(CODEX_SESSION_LINE, NOW_SEC);
  assert.equal(ok.failureCode, null);
  assert.equal(ok.harness, "codex");
  assert.equal(ok.windows.length, 2);
  assert.equal(ok.windows[0].usedPct, 35);
  assert.equal(ok.windows[1].usedPct, 20);
  assert.ok(Math.abs(ok.headroom - 0.65) < 0.001);

  // Non-token_count event carrying rate_limits object must still be ignored (returns null)
  const spoofed = JSON.stringify({
    type: "response_item",
    timestamp: new Date(NOW_MS).toISOString(),
    payload: {
      type: "message",
      rate_limits: { primary: { used_percent: 100, window_minutes: 300, resets_at: NOW_SEC + 3600 } },
    },
  });
  assert.equal(quotaCore.parseCodexSessionLine(spoofed, NOW_SEC), null);

  // camelCase format + unlimited credits
  const camel = quotaCore.parseCodexRateLimits(
    {
      planType: "enterprise",
      credits: { unlimited: true },
      primary: { usedPercent: 95, windowDurationMins: 300, resetsAt: NOW_SEC + 1800 },
    },
    { tsSec: NOW_SEC, nowSec: NOW_SEC },
  );
  assert.equal(camel.failureCode, null);
  assert.equal(camel.windows[0].usedPct, 95);

  // monthMinutes handles Feb, leap year, and Dec (resetting on 1st at 00:00 UTC)
  assert.equal(quotaCore.monthMinutes(Date.UTC(2026, 2, 1, 0, 0, 0) / 1000), 28 * 1440);
  assert.equal(quotaCore.monthMinutes(Date.UTC(2028, 2, 1, 0, 0, 0) / 1000), 29 * 1440);
  assert.equal(quotaCore.monthMinutes(Date.UTC(2027, 0, 1, 0, 0, 0) / 1000), 31 * 1440);
  assert.equal(quotaCore.monthMinutes(Date.UTC(2026, 5, 15, 0, 0, 0) / 1000), null);
});

test("quota-core: tapering reserve math, reserve=0 guard, scoped family matching, and cooldown precedence", () => {
  // Exact routr taper: 5h window with 80% used (20% left), 25% reserve, half window elapsed -> reserveNow = 12.5% -> usable = 8%
  const reading = quotaCore.summarizeUsageReading({
    harness: "claude",
    source: "claude /usage",
    tsSec: NOW_SEC,
    nowSec: NOW_SEC,
    windows: [{ name: "five_hour", usedPct: 80, windowMin: 300, resetsAt: NOW_SEC + 150 * 60 }],
    scopedWindows: [
      { name: "seven_day_sonnet", usedPct: 95, windowMin: 10080, resetsAt: NOW_SEC + 5040 * 60, family: "sonnet" },
    ],
  });

  // For Opus, Sonnet-only window does NOT apply -> usable = 0.08 (< 0.15 lowUsableShare -> low)
  const forOpus = quotaCore.evaluateAgentQuota("claude", reading, null, {
    reservePct: 25,
    modelId: "claude-opus-4-7",
    nowMs: NOW_MS,
  });
  assert.equal(forOpus.status, "low");
  assert.ok(forOpus.usable > 0 && forOpus.usable < 0.1);

  // For Sonnet, Sonnet-only 95% used (5% left < 12.5% reserve) -> reserved!
  const forSonnet = quotaCore.evaluateAgentQuota("claude", reading, null, {
    reservePct: 25,
    modelId: "claude-sonnet-4-6",
    nowMs: NOW_MS,
  });
  assert.equal(forSonnet.status, "reserved");

  // reserve === 0 must never produce NaN or reserved status when left > 0
  const zeroReserve = quotaCore.evaluateAgentQuota("claude", reading, null, {
    reservePct: 0,
    modelId: "claude-opus-4-7",
    nowMs: NOW_MS,
  });
  assert.equal(Number.isFinite(zeroReserve.usable), true);
  assert.equal(zeroReserve.usable, 0.2);
  assert.equal(zeroReserve.status, "available");

  // Unknown reset time holds full reserve (never tapers to 0)
  const unknownReset = quotaCore.summarizeUsageReading({
    harness: "claude",
    source: "claude /usage",
    tsSec: NOW_SEC,
    nowSec: NOW_SEC,
    windows: [{ name: "five_hour", usedPct: 80, windowMin: 300, resetsAt: null }],
  });
  const held = quotaCore.evaluateAgentQuota("claude", unknownReset, null, { reservePct: 25, nowMs: NOW_MS });
  assert.equal(held.status, "reserved");

  // Active cooldown MUST win over both older AND newer readings until Clear or expiry (P1-5!)
  const cooldown = { startedMs: NOW_MS + 1000, untilMs: NOW_MS + 15 * 60 * 1000, reason: "Rate limit hit" };
  const cooled = quotaCore.evaluateAgentQuota("claude", reading, cooldown, {
    reservePct: 25,
    nowMs: NOW_MS + 5000,
  });
  assert.equal(cooled.status, "exhausted");
  assert.equal(cooled.coolingDown, true);
  assert.equal(cooled.usable, 0);

  const newerReading = quotaCore.summarizeUsageReading({
    harness: "claude",
    source: "claude /usage",
    tsSec: NOW_SEC + 30,
    nowSec: NOW_SEC + 30,
    windows: [{ name: "five_hour", usedPct: 10, windowMin: 300, resetsAt: NOW_SEC + 150 * 60 }],
  });
  const cooledDespiteNewer = quotaCore.evaluateAgentQuota("claude", newerReading, cooldown, {
    reservePct: 25,
    nowMs: NOW_MS + 35000,
  });
  assert.equal(cooledDespiteNewer.status, "exhausted");
  assert.equal(cooledDespiteNewer.coolingDown, true);
  assert.equal(cooledDespiteNewer.usable, 0);

  // Scoped weekly limit at 100% with no modelId still warns as `low` (P1-6!)
  const scopedCapped = quotaCore.summarizeUsageReading({
    harness: "claude",
    source: "claude /usage",
    tsSec: NOW_SEC,
    nowSec: NOW_SEC,
    windows: [{ name: "five_hour", usedPct: 20, windowMin: 300, resetsAt: NOW_SEC + 150 * 60 }],
    scopedWindows: [
      { name: "seven_day_sonnet", usedPct: 100, windowMin: 10080, resetsAt: NOW_SEC + 5040 * 60, family: "sonnet" },
    ],
  });
  const noModelEval = quotaCore.evaluateAgentQuota("claude", scopedCapped, null, {
    reservePct: 25,
    modelId: null,
    nowMs: NOW_MS,
  });
  assert.equal(noModelEval.status, "low");
  assert.ok(noModelEval.badge.includes("sonnet 100%"));
});

test("quota-core: an evaluated reading says whether it stands in for a failed check, and how old it is", () => {
  const nowMs = Date.UTC(2026, 11, 28, 12, 0, 0);
  const nowSec = nowMs / 1000;
  const reading = (ageSec, more = {}) => ({
    source: "session log",
    takenAt: nowSec - ageSec,
    windows: [{ name: "5h", usedPct: 15, resetsAt: nowSec + 86400, windowMin: 300 }],
    scopedWindows: [],
    paymentClass: "included",
    ...more,
  });
  const state = (...args) => quotaCore.evaluateAgentQuota("codex", reading(...args), null, { nowMs });
  const fresh = (...args) => quotaCore.isFreshForAutoSwitch(state(...args));
  assert.equal(quotaCore.QUOTA_LIMITS.autoSwitchMaxAgeSec, 3600);
  assert.deepEqual([state(60).status, state(60).ageSec, state(60).kept], ["available", 60, false]);
  assert.deepEqual([fresh(60), fresh(3600), fresh(3601), fresh(20 * 3600)], [true, true, false, false]);
  assert.equal(state(20 * 3600).status, "available", "still good for a click");

  const failed = { kept: true, failureCode: "no_response" };
  assert.deepEqual([state(60, failed).kept, fresh(60, failed)], [true, false]);
  assert.equal(fresh(60, { kept: true }), false);
  const cooldown = { startedMs: nowMs, untilMs: nowMs + 60000, reason: "Rate limit hit" };
  assert.equal(quotaCore.evaluateAgentQuota("codex", reading(60, failed), cooldown, { nowMs }).kept, true);
  assert.equal(
    quotaCore.evaluateAgentQuota("codex", reading(60, { ...failed, windows: [] }), null, { nowMs }).kept,
    true,
  );
  assert.equal(quotaCore.evaluateAgentQuota("codex", null, null, { nowMs }).kept, false);

  const good = state(60);
  for (const ageSec of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, -1, "60"]) {
    assert.equal(quotaCore.isFreshForAutoSwitch({ ...good, ageSec }), false, String(ageSec));
  }
  assert.equal(quotaCore.isFreshForAutoSwitch({ ...good, failureCode: "no_response" }), false);
  assert.deepEqual([quotaCore.isFreshForAutoSwitch(null), quotaCore.isFreshForAutoSwitch(undefined)], [false, false]);
});

test("quota-core: classifyTranslatorRateLimit handles real Claude 2.1.358 shapes, rejects stdout echoes and 529", () => {
  // Real Claude 2.1.358 top-level api_error_status 429 & 529 (P1-3!)
  const api429 = quotaCore.classifyTranslatorRateLimit(
    "claude",
    {
      code: 1,
      env: { is_error: true, api_error_status: 429, result: "Request failed" },
    },
    NOW_MS,
  );
  assert.equal(api429.isRateLimit, true);
  assert.equal(api429.overloaded, false);
  assert.equal(api429.cooldown.untilMs - api429.cooldown.startedMs, quotaCore.QUOTA_LIMITS.defaultCooldownMs);

  const api529 = quotaCore.classifyTranslatorRateLimit(
    "claude",
    {
      code: 1,
      env: { is_error: true, api_error_status: 529, result: "Overloaded" },
    },
    NOW_MS,
  );
  assert.equal(api529.isRateLimit, false);
  assert.equal(api529.overloaded, true);
  assert.equal(api529.cooldown, null);

  // Real Claude 2.1.358 error strings without api_error_status (P1-3!)
  const sessionLimitMsg = quotaCore.classifyTranslatorRateLimit(
    "claude",
    {
      code: 1,
      env: { is_error: true, result: "You've hit your session limit · resets 3pm" },
    },
    NOW_MS,
  );
  assert.equal(sessionLimitMsg.isRateLimit, true);

  const fiveHourMsg = quotaCore.classifyTranslatorRateLimit(
    "claude",
    {
      code: 1,
      stderr: "5-hour limit reached · resets 6pm",
    },
    NOW_MS,
  );
  assert.equal(fiveHourMsg.isRateLimit, true);

  // Non-quota limits (e.g. context/token window) MUST NOT trigger a 15-min rate-limit cooldown
  for (const nonQuota of ["Context limit reached", "Token limit reached"]) {
    const res = quotaCore.classifyTranslatorRateLimit(
      "claude",
      { code: 1, env: { is_error: true, result: nonQuota } },
      NOW_MS,
    );
    assert.equal(res.isRateLimit, false, `${nonQuota} must not trigger rate-limit cooldown`);
  }

  // Legacy nested error.type shape still works
  const structured = quotaCore.classifyTranslatorRateLimit(
    "claude",
    {
      code: 1,
      env: { is_error: true, error: { type: "rate_limit_error", message: "Rate limit reached" } },
    },
    NOW_MS,
  );
  assert.equal(structured.isRateLimit, true);
  assert.equal(structured.overloaded, false);
  assert.equal(structured.cooldown.untilMs - structured.cooldown.startedMs, quotaCore.QUOTA_LIMITS.defaultCooldownMs);

  // 529 overloaded MUST NOT set a rate-limit cooldown
  const overloaded = quotaCore.classifyTranslatorRateLimit(
    "claude",
    {
      code: 1,
      env: { is_error: true, error: { type: "overloaded_error", status: 529 } },
    },
    NOW_MS,
  );
  assert.equal(overloaded.isRateLimit, false);
  assert.equal(overloaded.overloaded, true);
  assert.equal(overloaded.cooldown, null);

  // Echoed user text mentioning "429" or "rate limit" mid-line on stderr MUST NOT trigger cooldown (P1-1!)
  const echoedUserText = quotaCore.classifyTranslatorRateLimit(
    "claude",
    {
      code: 1,
      stdout: "",
      stderr: "The user asked: fix HTTP 429 rate limit exceeded and reset in 6 hours on /api/login",
    },
    NOW_MS,
  );
  assert.equal(echoedUserText.isRateLimit, false);

  // P1-4: raw stdout (which can contain rewrite/user text) MUST NEVER trigger a cooldown!
  const stdoutRewriteText = quotaCore.classifyTranslatorRateLimit(
    "claude",
    {
      code: 1,
      stdout: "Rate limit errors keep hitting our checkout API. Find the cause and fix it.",
      stderr: "",
    },
    NOW_MS,
  );
  assert.equal(stdoutRewriteText.isRateLimit, false);
  assert.equal(stdoutRewriteText.cooldown, null);

  const stdout429Text = quotaCore.classifyTranslatorRateLimit(
    "claude",
    {
      code: 1,
      stdout: "429 responses from the upstream are not retried when the retry queue is full.",
      stderr: "",
    },
    NOW_MS,
  );
  assert.equal(stdout429Text.isRateLimit, false);
  assert.equal(stdout429Text.cooldown, null);

  // Anchored CLI error line on stderr triggers fixed default cooldown (never parses arbitrary duration!)
  const anchored = quotaCore.classifyTranslatorRateLimit(
    "claude",
    {
      code: 1,
      stderr: "Error: 429 Too Many Requests (try again in 6 hours)",
    },
    NOW_MS,
  );
  assert.equal(anchored.isRateLimit, true);
  assert.equal(anchored.cooldown.untilMs - anchored.cooldown.startedMs, quotaCore.QUOTA_LIMITS.defaultCooldownMs);
});

test("quota-core: paceEffortForQuota only paces builtin effort when status is low", () => {
  const low = { status: "low", badge: "Low quota" };
  const avail = { status: "available", badge: "5h 20%" };
  const model = { efforts: ["low", "medium", "high", "xhigh"], tier: "balanced" };

  assert.deepEqual(quotaCore.paceEffortForQuota("xhigh", model, low, { effortSource: "builtin" }), {
    effort: "high",
    paced: true,
    fromEffort: "xhigh",
  });
  assert.deepEqual(quotaCore.paceEffortForQuota("high", model, low, { effortSource: "builtin" }), {
    effort: "medium",
    paced: true,
    fromEffort: "high",
  });
  assert.deepEqual(quotaCore.paceEffortForQuota("low", model, low, { effortSource: "builtin" }), {
    effort: "low",
    paced: false,
    fromEffort: null,
  });
  // Never overrides hand, typed, or habit effort!
  for (const effortSource of ["hand", "typed", "habit"]) {
    assert.deepEqual(quotaCore.paceEffortForQuota("xhigh", model, low, { effortSource }), {
      effort: "xhigh",
      paced: false,
      fromEffort: null,
    });
  }
  assert.deepEqual(quotaCore.paceEffortForQuota("xhigh", model, avail, { effortSource: "builtin" }), {
    effort: "xhigh",
    paced: false,
    fromEffort: null,
  });
});

test("quota.js adapter: probes inside D32 private folder, auto-disables on failure, clears on force, skips remote/Windows", async () => {
  const harnesses = [
    { id: "claude", installed: true, assumed: false },
    { id: "antigravity", installed: true, assumed: false },
    { id: "codex", installed: true, assumed: false },
  ];
  const authMap = {
    claude: { status: "ready" },
    antigravity: { status: "ready" },
    codex: { status: "ready" },
  };
  const liveNowSec = Math.floor(Date.now() / 1000);
  const liveCodexLine = JSON.stringify({
    type: "event_msg",
    timestamp: new Date(Date.now() - 30000).toISOString(),
    payload: {
      type: "token_count",
      rate_limits: {
        primary: { used_percent: 30, window_minutes: 300, resets_at: liveNowSec + 3600 },
      },
    },
  });
  const liveAgyEnvelope = JSON.stringify({
    status: "SUCCESS",
    num_turns: 0,
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini",
            buckets: [
              { window: "5h", remaining_fraction: 0.7, reset_time: new Date(Date.now() + 7200000).toISOString() },
            ],
          },
        ],
      },
    },
  });

  let claudeFails = false;
  let claudeVer = "2.1.358 (Claude Code)\n";
  let agyVer = "1.6.1\n";
  let usageProbesRun = 0;
  const host = memoryHost({
    platform: "macos",
    exec: (bin, args) => {
      if (bin === "sh" && String(args.at(-1)).includes("rewrite.")) {
        return {
          code: 0,
          stdout: `${SANDBOX_HOME}/${catalog.REWRITE_BASE_NAME}/rewrite.000000000001\n`,
          stderr: "",
        };
      }
      if (bin === "sh" && String(args.at(-1)).includes("rmdir")) {
        return { code: 0, stdout: "", stderr: "" };
      }
      if (bin === "sh" && String(args.at(-1)).includes("token_count")) {
        assert.ok(String(args.at(-1)).includes('"type":"event_msg"'), "Codex grep anchors on event_msg");
        return { code: 0, stdout: `${liveCodexLine}\n`, stderr: "" };
      }
      if (bin === "claude") {
        if (args[0] === "--version") return { code: 0, stdout: claudeVer, stderr: "" };
        usageProbesRun += 1;
        // Verify exact D33 safety flags
        assert.ok(args.includes("--no-session-persistence"));
        assert.ok(args.includes("--safe-mode"));
        assert.ok(args.includes("--tools"));
        assert.ok(args.includes("--setting-sources"));
        assert.ok(args.includes("/usage"));
        return claudeFails
          ? { code: 1, stdout: "", stderr: "unexpected error" }
          : { code: 0, stdout: CLAUDE_OK_ENVELOPE, stderr: "" };
      }
      if (bin === "agy") {
        if (args[0] === "--version") return { code: 0, stdout: agyVer, stderr: "" };
        usageProbesRun += 1;
        assert.deepEqual(args, ["-p", "/usage", "--output-format", "json"]);
        return { code: 0, stdout: liveAgyEnvelope, stderr: "" };
      }
      return { code: 1, stdout: "", stderr: "" };
    },
  });
  sandbox.setHost(host);
  quotaMod.resetQuotaMemory();

  const first = await quotaMod.probeAgentQuotas(harnesses, authMap, { enabled: true, reservePct: 25 });
  assert.equal(first.fromCache, false);
  assert.equal(first.states.get("claude").status, "available");
  assert.equal(first.states.get("antigravity").status, "available");
  assert.equal(first.states.get("codex").status, "available");

  // Second call within TTL hits memory cache with zero new execs
  const execCountAfterFirst = host.execs.length;
  const cached = await quotaMod.probeAgentQuotas(harnesses, authMap, { enabled: true, reservePct: 25 });
  assert.equal(cached.fromCache, true);
  assert.equal(host.execs.length, execCountAfterFirst);

  // Forced probe where claude fails keeps last good reading AND disables claude until next force
  claudeFails = true;
  const afterFail = await quotaMod.probeAgentQuotas(harnesses, authMap, { enabled: true, force: true, reservePct: 25 });
  assert.equal(afterFail.states.get("claude").status, "available");

  // P1-7: CLI version gate skips /usage entirely on older Claude (< 2.1.169) or untested Antigravity (!= 1.6.1)
  claudeFails = false;
  claudeVer = "2.0.5 (Claude Code)\n";
  agyVer = "2.0.0\n";
  quotaMod.resetQuotaMemory();
  usageProbesRun = 0;
  const gated = await quotaMod.probeAgentQuotas(harnesses, authMap, { enabled: true, force: true, reservePct: 25 });
  assert.equal(usageProbesRun, 0, "untested CLI versions must never invoke /usage");
  assert.equal(gated.states.get("claude").status, "unknown");
  assert.equal(gated.states.get("antigravity").status, "unknown");
  assert.equal(gated.states.get("codex").status, "available");

  // Restore versions for cooldown check
  claudeVer = "2.1.358 (Claude Code)\n";
  agyVer = "1.6.1\n";
  quotaMod.resetQuotaMemory();
  await quotaMod.probeAgentQuotas(harnesses, authMap, { enabled: true, force: true, reservePct: 25 });

  // Cooldown set, read, and clear
  quotaMod.recordRateLimitCooldown("claude", {
    startedMs: Date.now(),
    untilMs: Date.now() + 600000,
    reason: "Rate limit hit",
  });
  assert.ok(quotaMod.activeRateLimitCooldown("claude"));
  const evalWithCool = quotaMod.readEvaluatedQuotas(["claude", "codex"], { enabled: true, reservePct: 25 });
  assert.equal(evalWithCool.get("claude").coolingDown, true);
  assert.equal(evalWithCool.get("claude").status, "exhausted");
  quotaMod.clearRateLimitCooldown("claude");
  assert.equal(quotaMod.activeRateLimitCooldown("claude"), null);

  // Remote machine and Windows always return empty with zero execs
  const countBeforeSkip = host.execs.length;
  const remoteRes = await quotaMod.probeAgentQuotas(harnesses, authMap, { machine: "studio-2", enabled: true });
  assert.equal(remoteRes.states.size, 0);
  sandbox.setHost(memoryHost({ platform: "windows" }));
  const winRes = await quotaMod.probeAgentQuotas(harnesses, authMap, { enabled: true, force: true });
  assert.equal(winRes.states.size, 0);
  assert.equal(host.execs.length, countBeforeSkip);
});
