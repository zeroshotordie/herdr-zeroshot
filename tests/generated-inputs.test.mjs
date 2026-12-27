// Rules that must hold for any text a person can type or paste. Each rule runs over every text in
// tests/fixtures and over generated text built from those fixtures and from known troublemakers.
// The rules themselves are in tests/engine/mod/checks/rules.js, where Herdr's engine can run them too.

import test from "node:test";
import { RULE_MODULES, RULES } from "./engine/mod/checks/rules.js";
import { loadAllFixtures } from "./fixture-cases.mjs";
import { importMod } from "./helpers.mjs";
import { forAll, hostileText } from "./property.mjs";

const mods = Object.assign({}, ...(await Promise.all(RULE_MODULES.map((file) => importMod(file)))));
const fixtureTexts = (await loadAllFixtures()).map((c) => c.text).filter((text) => typeof text === "string");
const generate = hostileText(fixtureTexts);

for (const [name, rule] of Object.entries(RULES)) {
  test(`any text: ${name}`, () => {
    for (const text of fixtureTexts) rule(mods, text);
    forAll(generate, (text) => rule(mods, text));
  });
}
