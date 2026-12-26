import { getDb } from "./connection";

/** Answers to identical requests, so a re-run does not pay twice. */
export const llmCacheRepo = {
  get(key: string, maxAgeDays: number): string | null {
    const row = getDb()
      .prepare("SELECT text FROM llm_cache WHERE key = ? AND created_at >= datetime('now', ?)")
      .get(key, `-${maxAgeDays} days`) as { text: string } | undefined;
    if (!row) return null;
    getDb().prepare("UPDATE llm_cache SET hits = hits + 1 WHERE key = ?").run(key);
    return row.text;
  },
  set(key: string, text: string, maxAgeDays: number) {
    getDb().prepare("DELETE FROM llm_cache WHERE created_at < datetime('now', ?)").run(`-${maxAgeDays} days`);
    getDb()
      .prepare("INSERT OR REPLACE INTO llm_cache (key, text, created_at, hits) VALUES (?, ?, datetime('now'), 0)")
      .run(key, text);
  },
  hits(): number {
    const row = getDb().prepare("SELECT COALESCE(SUM(hits), 0) AS hits FROM llm_cache").get() as { hits: number };
    return Number(row.hits);
  },
};
