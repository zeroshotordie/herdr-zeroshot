import assert from "node:assert/strict";
import test from "node:test";
import { importMod } from "./helpers.mjs";

const configCore = await importMod("config-core.js");
const jevCore = await importMod("jev-core.js");

test("normalizeConfig and normalizeSlots enforce allowlists, defaults, bounds, and prototype safety", () => {
  const def = configCore.normalizeConfig(null);
  assert.equal(def.defaultLaunchMode, "translate");
  assert.equal(def.translatorEffort, "medium");
  assert.equal(def.focusOnLaunch, true);
  assert.equal(def.yolo, false);
  assert.equal(def.jevEnabled, false);
  assert.equal(def.jevConsent, false);
  assert.equal(def.authBypass, false);
  assert.deepEqual(def.slots, { translator: "auto", deep: "auto", balanced: "auto", fast: "auto" });
  assert.deepEqual(def.extraModels, []);

  // Legacy launch mode aliases map cleanly.
  assert.equal(configCore.normalizeConfig({ defaultLaunchMode: "polish" }).defaultLaunchMode, "translate");
  assert.equal(configCore.normalizeConfig({ defaultLaunchMode: "direct" }).defaultLaunchMode, "raw");
  assert.equal(configCore.normalizeConfig({ defaultLaunchMode: "jev_deep" }).defaultLaunchMode, "jev_qa");
  assert.equal(configCore.normalizeConfig({ defaultLaunchMode: "invalid" }).defaultLaunchMode, "translate");

  // Effort clamping & bounds.
  assert.equal(configCore.normalizeConfig({ translatorEffort: "HIGH" }).translatorEffort, "high");
  assert.equal(configCore.normalizeConfig({ translatorEffort: "max" }).translatorEffort, "medium");
  assert.equal(configCore.normalizeConfig({ extraModels: new Array(60).fill({ id: "x" }) }).extraModels.length, 32);

  // Prototype pollution keys and unexpected properties are dropped cleanly.
  const hostile = JSON.parse(
    '{"__proto__":{"polluted":true},"yolo":"yes","slots":{"translator":"  claude:opus  ","evil":"x"}}',
  );
  const clean = configCore.normalizeConfig(hostile);
  assert.equal(clean.yolo, false);
  assert.equal(clean.slots.translator, "claude:opus");
  assert.equal("evil" in clean.slots, false);
  assert.equal({}.polluted, undefined);
});

test("parseEnvForKeys handles export, quotes, comments, CRLF, fish syntax, and ignores unrelated/indirected keys", () => {
  assert.deepEqual(jevCore.parseEnvForKeys('# comment\nexport TYPESAFE_API_KEY="ts_abc123456" # trailing\r\n'), {
    keyName: "TYPESAFE_API_KEY",
    value: "ts_abc123456",
  });

  assert.deepEqual(jevCore.parseEnvForKeys("OTHER_KEY=123\r\nJEV_TYPESAFE_API_KEY='ts_abc123456'\r\n"), {
    keyName: "JEV_TYPESAFE_API_KEY",
    value: "ts_abc123456",
  });

  assert.deepEqual(jevCore.parseEnvForKeys("TYPESAFE_API_KEY=ts_abc123456 # inline note\n"), {
    keyName: "TYPESAFE_API_KEY",
    value: "ts_abc123456",
  });

  // Fish shell syntax (`~/.config/fish/config.fish`).
  assert.deepEqual(jevCore.parseEnvForKeys('set -gx TYPESAFE_API_KEY "ts_abc123456"\n'), {
    keyName: "TYPESAFE_API_KEY",
    value: "ts_abc123456",
  });
  assert.deepEqual(jevCore.parseEnvForKeys("set -x JEV_TYPESAFE_API_KEY ts_abc123456 # fish\n"), {
    keyName: "JEV_TYPESAFE_API_KEY",
    value: "ts_abc123456",
  });

  // Variable indirection ($KEY) and commented lines must not produce fake keys.
  assert.equal(
    jevCore.parseEnvForKeys('# export TYPESAFE_API_KEY="ts_abc123456"\nexport TYPESAFE_API_KEY=$MY_SECRET\n'),
    null,
  );
  assert.equal(jevCore.parseEnvForKeys(""), null);
});

// Seeded bug K01 removes the `line.startsWith("#")` skip in parseEnvForKeys and no test can fail
// for it: the skip never changes the answer. A line that starts with "#" cannot match the fish
// form (which must start with "set"), and the name cut from it starts with "#" too, so it is never
// one of the key names. These lines pin what the person relies on, with the skip or without it.
test("a commented-out key line is never read as a key, in any form", () => {
  const commented = [
    "# TYPESAFE_API_KEY=ts_abc123456",
    "#TYPESAFE_API_KEY=ts_abc123456",
    "  # TYPESAFE_API_KEY=ts_abc123456",
    "\t#export TYPESAFE_API_KEY=ts_abc123456",
    '# export JEV_TYPESAFE_API_KEY="ts_abc123456"',
    '# set -gx TYPESAFE_API_KEY "ts_abc123456"',
    "#set -x JEV_TYPESAFE_API_KEY ts_abc123456",
    "## TYPESAFE_API_KEY = ts_abc123456",
  ];
  for (const line of commented) {
    assert.equal(jevCore.parseEnvForKeys(`${line}\n`), null, line);
    assert.equal(jevCore.parseEnvForKeys(`${line}\r\nOTHER=1\r\n`), null, line);
    assert.deepEqual(
      jevCore.parseEnvForKeys(`${line}\nJEV_TYPESAFE_API_KEY=ts_live654321\n`),
      { keyName: "JEV_TYPESAFE_API_KEY", value: "ts_live654321" },
      `the live key under: ${line}`,
    );
  }
});
