#!/usr/bin/env node
/**
 * One-command local setup: `npm run setup`, safe to run again.
 * Creates .env, installs the Python sidecar, then runs the doctor.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";

const run = (command, args, cwd) =>
  spawnSync(command, args, { cwd, stdio: "inherit" }).status === 0;

if (fs.existsSync(".env")) {
  console.log("✓ .env already there, left as it is");
} else {
  fs.copyFileSync(".env.example", ".env");
  console.log("✓ Created .env (every value is optional)");
}

if (spawnSync("uv", ["--version"]).status !== 0) {
  console.log(
    "ℹ uv not found, skipping the crawler sidecar. Install it from https://docs.astral.sh/uv/ and run `npm run setup` again."
  );
} else if (
  !run("uv", ["sync", "--group", "dev"], "scrapling-agent") ||
  !run("uv", ["run", "scrapling", "install"], "scrapling-agent")
) {
  console.error("❌ Sidecar install failed, see the output above.");
  process.exit(1);
}

process.exit(run(process.execPath, ["scripts/repo-doctor.mjs"]) ? 0 : 1);
