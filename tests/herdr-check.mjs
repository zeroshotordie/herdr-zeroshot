#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { modDir } from "./helpers.mjs";

const optional =
  process.argv.includes("--optional") ||
  process.env.HERDR_CHECK_OPTIONAL === "1" ||
  process.env.HERDR_CHECK_OPTIONAL === "true";

const target = modDir();
try {
  const out = execFileSync("herdr-app", ["check", target], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (/warning/i.test(out)) {
    console.error(`herdr-app check reported warnings:\n${out}`);
    process.exit(1);
  }
  console.log(out.trim());
} catch (err) {
  if (err?.code === "ENOENT") {
    if (optional) {
      console.log("[herdr-check] skipped: herdr-app binary is not installed in this environment.");
      process.exit(0);
    }
    console.error(
      "herdr-app binary not found on PATH. Install Herdr (https://herdr.dev) or pass --optional in headless CI.",
    );
    process.exit(1);
  }
  console.error(err?.stderr || err?.stdout || err?.message || err);
  process.exit(1);
}
