#!/usr/bin/env node
/**
 * HUNTFLOW background worker: the clock for everything that runs on its own.
 *
 * It only calls `POST /api/automation` on an interval. The app decides what is due, runs it and
 * records it, so this process never opens the SQLite file.
 *
 * Runs with `npm run dev`. Alone: `npm run worker`. Docker: `docker compose --profile worker up -d`.
 *
 * Env:
 *   HUNTFLOW_WEB_URL             web base URL (default http://127.0.0.1:3000)
 *   HUNTFLOW_WORKER_POLL_SECONDS seconds between ticks (default 60)
 */

const WEB_URL = (process.env.HUNTFLOW_WEB_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const POLL_SECONDS = Math.min(Math.max(Number(process.env.HUNTFLOW_WORKER_POLL_SECONDS) || 60, 15), 3600);
const AGENT_TOKEN = (process.env.HUNTFLOW_AGENT_TOKEN || "").trim();

const log = (msg) => console.log(`[worker ${new Date().toISOString()}] ${msg}`);
let webWasDown = false;

async function tick() {
  try {
    const res = await fetch(`${WEB_URL}/api/automation`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(AGENT_TOKEN && { "X-Huntflow-Token": AGENT_TOKEN }) },
      body: JSON.stringify({ action: "tick" }),
    });
    if (!res.ok) return log(`tick failed: HTTP ${res.status}`);
    webWasDown = false;
    const { ran } = await res.json();
    if (ran) log(`ran ${ran.task}`);
  } catch (err) {
    // Said once, so a stopped app does not fill the log every minute.
    if (!webWasDown) log(`waiting for the app at ${WEB_URL} (${err.message})`);
    webWasDown = true;
  }
}

log(`started, ticking every ${POLL_SECONDS}s`);
// Each wait starts after the last tick ends, so a long task is never overlapped.
for (;;) {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, POLL_SECONDS * 1000));
}
