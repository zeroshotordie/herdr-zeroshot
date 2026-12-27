import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { importMod, modDir } from "./helpers.mjs";

// RT-19. Two folders are called icons. One is the mod's own, drawn through modIcon(). The other is
// in Herdr's home folder, where Herdr writes the icons of the programs it knows, the agents among
// them. The finding counted the agent icons as files missing from the mod: they are Herdr's.

const catalog = await importMod("catalog.js");
const shipped = fs
  .readdirSync(path.join(modDir(), "icons"))
  .filter((name) => name.endsWith(".svg"))
  .map((name) => name.slice(0, -".svg".length));
const source = fs
  .readdirSync(modDir())
  .filter((name) => name.endsWith(".js"))
  .map((name) => fs.readFileSync(path.join(modDir(), name), "utf8"))
  .join("\n");

test("every icon the mod draws by name from its own folder is a file it ships", () => {
  const drawn = new Set();
  for (const call of source.matchAll(/modIcon\(([^)]*)\)/g)) {
    for (const name of call[1].matchAll(/"([^"]+)"/g)) drawn.add(name[1]);
  }

  assert.equal(drawn.size > 0, true);
  for (const name of drawn) assert.equal(shipped.includes(name), true, `icons/${name}.svg is drawn but not shipped`);
});

test("every icon file the mod ships is named somewhere in its code", () => {
  for (const name of shipped)
    assert.equal(source.includes(`"${name}"`), true, `icons/${name}.svg is shipped but never drawn`);
});

test("an agent's icon in the catalog is Herdr's own program icon, never a file the mod would have to ship", () => {
  for (const harness of catalog.BUILTIN_HARNESSES) {
    assert.equal(harness.icon, `icons/${harness.id}.svg`);
  }
});
