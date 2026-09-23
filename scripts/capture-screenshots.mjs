import { chromium } from "playwright";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const PORT = Number(process.env.PORT) || 3020;
const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${PORT}`;
const OUT_DIR = path.resolve(process.cwd(), process.env.CAPTURE_OUT_DIR || "docs/screenshots");

if (!fs.existsSync(OUT_DIR)) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}

// Ensure standalone server has static assets and public directory copied
const standaloneDir = path.resolve(".next/standalone");
if (fs.existsSync(standaloneDir)) {
  const staticSrc = path.resolve(".next/static");
  const staticDest = path.join(standaloneDir, ".next/static");
  const pubSrc = path.resolve("public");
  const pubDest = path.join(standaloneDir, "public");

  if (fs.existsSync(staticSrc)) {
    fs.cpSync(staticSrc, staticDest, { recursive: true });
  }
  if (fs.existsSync(pubSrc)) {
    fs.cpSync(pubSrc, pubDest, { recursive: true });
  }
}

const TARGETS = [
  { name: "dashboard.png", path: "/", waitSelector: "h1" },
  { name: "jobs.png", path: "/jobs", waitSelector: "h1" },
  { name: "tracker.png", path: "/tracker", waitSelector: "h1" },
  { name: "resume.png", path: "/resume", waitSelector: "h1" },
  { name: "studio.png", path: "/studio", waitSelector: "main" },
  { name: "assistant.png", path: "/assistant", waitSelector: "h1" },
  { name: "vault.png", path: "/vault", waitSelector: "h1" },
  { name: "settings.png", path: "/settings", waitSelector: "h1" },
  { name: "agent.png", path: "/agent", waitSelector: "h1" },
];

function waitForServer(url, timeoutMs = 25000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    function check() {
      http
        .get(url, (res) => {
          if (res.statusCode && res.statusCode < 500) {
            resolve();
          } else {
            retry();
          }
        })
        .on("error", () => {
          retry();
        });
    }
    function retry() {
      if (Date.now() - start > timeoutMs) {
        reject(new Error(`Timed out waiting for server at ${url}`));
      } else {
        setTimeout(check, 500);
      }
    }
    check();
  });
}

async function main() {
  const tempDb = path.join(os.tmpdir(), `huntflow-screenshot-db-${Date.now()}.db`);
  console.log(`[capture-screenshots] Using isolated temp DB: ${tempDb}`);
  console.log(`[capture-screenshots] Starting standalone server on ${BASE_URL}...`);

  const serverProcess = spawn("node", [".next/standalone/server.js"], {
    shell: true,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOSTNAME: HOST,
      HUNTFLOW_DB_PATH: tempDb,
      NODE_ENV: "production",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  serverProcess.stdout.on("data", (d) => {
    const text = d.toString().trim();
    if (text) console.log(`[server] ${text}`);
  });
  serverProcess.stderr.on("data", (d) => {
    const text = d.toString().trim();
    if (text) console.error(`[server err] ${text}`);
  });

  try {
    // Wait for server readiness and bootstrap seed
    console.log("[capture-screenshots] Waiting for server and seeding via /api/data...");
    await waitForServer(`${BASE_URL}/api/data`);
    console.log("[capture-screenshots] Server ready and seeded.");

    console.log("[capture-screenshots] Launching headless browser (1440x900 @2x retina)...");
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: "dark",
    });

    const page = await context.newPage();

    for (const target of TARGETS) {
      const url = `${BASE_URL}${target.path}`;
      const dest = path.resolve(OUT_DIR, target.name);
      process.stdout.write(`Capturing ${target.name} from ${target.path}... `);

      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20000 });
        if (target.waitSelector) {
          await page.waitForSelector(target.waitSelector, { timeout: 8000 }).catch(() => {});
        }
        // Allow animations, dynamic charts, and fonts to settle
        await page.waitForTimeout(2000);
        await page.screenshot({ path: dest, fullPage: false });
        console.log(`✓ Saved`);
      } catch (err) {
        console.log(`✗ Error: ${err.message}`);
      }
    }

    await browser.close();
    console.log("[capture-screenshots] All screenshots captured successfully!");
  } finally {
    console.log("[capture-screenshots] Shutting down standalone server...");
    if (process.platform === "win32" && serverProcess.pid) {
      try {
        const { execSync } = await import("node:child_process");
        execSync(`taskkill /F /T /PID ${serverProcess.pid}`, { stdio: "ignore" });
      } catch {
        serverProcess.kill();
      }
    } else {
      serverProcess.kill();
    }

    // Clean up temporary database files
    for (const f of [tempDb, `${tempDb}-wal`, `${tempDb}-shm`]) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        /* ignore */
      }
    }
  }
}

main().catch((err) => {
  console.error("[capture-screenshots] Fatal:", err);
  process.exit(1);
});
