#!/usr/bin/env node
// Runs the live pipeline eval. Set HUNTFLOW_EVAL_PROVIDER / _MODEL to compare models.
import { spawnSync } from "node:child_process";
import path from "node:path";

const vitest = path.resolve("node_modules/vitest/vitest.mjs");
const { status } = spawnSync(process.execPath, [vitest, "run", "tests/live/pipelineEval.test.ts"], {
  env: { ...process.env, HUNTFLOW_LIVE_EVAL: "1" },
  stdio: "inherit",
});
process.exit(status ?? 1);
