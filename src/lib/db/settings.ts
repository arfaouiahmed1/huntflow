import { getDb } from "./connection";

export const settingsRepo = {
  get(key: string): string | null {
    const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key);
    return row ? String((row as Record<string, unknown>).value) : null;
  },
  set(key: string, value: string) {
    getDb()
      .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(key, value);
  },
  remove(key: string) {
    getDb().prepare("DELETE FROM settings WHERE key = ?").run(key);
  },
  all(): Record<string, string> {
    const rows = getDb().prepare("SELECT key, value FROM settings").all();
    return Object.fromEntries(rows.map((r) => {
      const row = r as Record<string, unknown>;
      return [String(row.key), String(row.value)];
    }));
  },
  wipe() {
    getDb().prepare("DELETE FROM settings").run();
  },
};

export const metaRepo = {
  get(key: string): string | null {
    const row = getDb().prepare("SELECT value FROM meta WHERE key = ?").get(key);
    return row ? String((row as Record<string, unknown>).value) : null;
  },
  set(key: string, value: string) {
    getDb()
      .prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(key, value);
  },
};

export interface UsageEntry {
  id?: number;
  ts?: string;
  agent: string;
  kind: "completion" | "embedding";
  provider?: string;
  model?: string;
  status: "ok" | "error" | "fallback";
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  costEst: number;
  error?: string;
}

export const usageRepo = {
  log(entry: UsageEntry) {
    if (entry.ts) {
      getDb()
        .prepare(
          `INSERT INTO usage_log (ts, agent, kind, provider, model, status, prompt_tokens, completion_tokens, latency_ms, cost_est, error)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          entry.ts,
          entry.agent,
          entry.kind,
          entry.provider ?? null,
          entry.model ?? null,
          entry.status,
          entry.promptTokens,
          entry.completionTokens,
          entry.latencyMs,
          entry.costEst,
          entry.error ?? null
        );
      return;
    }
    getDb()
      .prepare(
        `INSERT INTO usage_log (agent, kind, provider, model, status, prompt_tokens, completion_tokens, latency_ms, cost_est, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.agent,
        entry.kind,
        entry.provider ?? null,
        entry.model ?? null,
        entry.status,
        entry.promptTokens,
        entry.completionTokens,
        entry.latencyMs,
        entry.costEst,
        entry.error ?? null
      );
  },
  all(limit = 10000): UsageEntry[] {
    const rows = getDb().prepare("SELECT * FROM usage_log ORDER BY id ASC LIMIT ?").all(limit);
    return rows.map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: Number(row.id),
        ts: row.ts ? String(row.ts) : undefined,
        agent: String(row.agent),
        kind: String(row.kind) as UsageEntry["kind"],
        provider: row.provider ? String(row.provider) : undefined,
        model: row.model ? String(row.model) : undefined,
        status: String(row.status) as UsageEntry["status"],
        promptTokens: Number(row.prompt_tokens),
        completionTokens: Number(row.completion_tokens),
        latencyMs: Number(row.latency_ms),
        costEst: Number(row.cost_est),
        error: row.error ? String(row.error) : undefined,
      };
    });
  },
  /** Estimated USD spent since the first of the month (UTC, as the rows are stamped). */
  spentThisMonth(): number {
    const row = getDb()
      .prepare("SELECT COALESCE(SUM(cost_est), 0) AS total FROM usage_log WHERE ts >= datetime('now', 'start of month')")
      .get() as { total: number };
    return Number(row.total);
  },
  wipe() {
    getDb().prepare("DELETE FROM usage_log").run();
  },
  recent(limit = 100): UsageEntry[] {
    const rows = getDb()
      .prepare("SELECT * FROM usage_log ORDER BY id DESC LIMIT ?")
      .all(limit);
    return rows.map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: Number(row.id),
        ts: row.ts ? String(row.ts) : undefined,
        agent: String(row.agent),
        kind: String(row.kind) as UsageEntry["kind"],
        provider: row.provider ? String(row.provider) : undefined,
        model: row.model ? String(row.model) : undefined,
        status: String(row.status) as UsageEntry["status"],
        promptTokens: Number(row.prompt_tokens),
        completionTokens: Number(row.completion_tokens),
        latencyMs: Number(row.latency_ms),
        costEst: Number(row.cost_est),
        error: row.error ? String(row.error) : undefined,
      };
    });
  },
  totals(): { calls: number; tokens: number; errors: number; avgLatencyMs: number } {
    const r = getDb()
      .prepare(
        "SELECT COUNT(*) AS calls, COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS tokens, SUM(CASE WHEN status != 'ok' THEN 1 ELSE 0 END) AS errors, COALESCE(AVG(latency_ms), 0) AS avg FROM usage_log"
      )
      .get() as Record<string, unknown>;
    return {
      calls: Number(r.calls),
      tokens: Number(r.tokens),
      errors: Number(r.errors),
      avgLatencyMs: Math.round(Number(r.avg)),
    };
  },
};
