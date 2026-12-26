import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const sidecarDir = path.join(rootDir, "scrapling-agent");
const envPath = path.join(rootDir, ".env");

function loadDotEnv(filePath) {
  const loaded = {};
  if (!fs.existsSync(filePath)) return loaded;
  const content = fs.readFileSync(filePath, "utf-8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    let key = line.slice(0, eqIdx).trim();
    if (key.startsWith("export ")) key = key.slice(7).trim();
    if (!key) continue;
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    loaded[key] = value;
  }
  return loaded;
}

const fileEnv = loadDotEnv(envPath);
const mergedEnv = { ...fileEnv, ...process.env };

const child = spawn(
  "uv",
  ["run", "uvicorn", "server:app", "--host", "127.0.0.1", "--port", "8001"],
  {
    cwd: sidecarDir,
    env: mergedEnv,
    stdio: "inherit",
    shell: process.platform === "win32",
  }
);

const forwardSignal = (signal) => {
  if (!child.killed) {
    child.kill(signal);
  }
};

process.on("SIGINT", () => forwardSignal("SIGINT"));
process.on("SIGTERM", () => forwardSignal("SIGTERM"));

child.on("exit", (code, signal) => {
  if (signal) {
    process.exit(1);
  }
  process.exit(code ?? 0);
});

child.on("error", (err) => {
  console.error("Failed to start Scrapling sidecar:", err);
  process.exit(1);
});
