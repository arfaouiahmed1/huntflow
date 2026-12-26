import { getDb, withTransaction } from "./connection";
import { parseJsonArray } from "./rows";

export interface MemoryEntry {
  id?: number;
  kind: "note" | "insight" | "fact" | "decision" | "outcome";
  content: string;
  jobId?: string;
  source: string;
  importance: number;
  expiresAt?: string | null;
  runId?: string | null;
  createdAt?: string;
}

export interface MemoryEmbedding {
  id?: number;
  memoryId: number;
  embedding: number[];
  model: string;
  createdAt?: string;
}

export const memoryRepo = {
  add(entry: Omit<MemoryEntry, "id" | "createdAt">): MemoryEntry {
    const db = getDb();
    const res = db
      .prepare(
        `INSERT INTO memory (kind, content, job_id, source, importance, expires_at, run_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.kind,
        entry.content,
        entry.jobId ?? null,
        entry.source ?? "manual",
        entry.importance ?? 0,
        entry.expiresAt ?? null,
        entry.runId ?? null
      );
    return {
      id: Number(res.lastInsertRowid),
      ...entry,
      source: entry.source ?? "manual",
      importance: entry.importance ?? 0,
      expiresAt: entry.expiresAt ?? null,
      runId: entry.runId ?? null,
      createdAt: new Date().toISOString(),
    };
  },
  list(opts: { kind?: string; jobId?: string; source?: string; runId?: string; includeExpired?: boolean; limit?: number } = {}): MemoryEntry[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (opts.kind) { where.push("kind = ?"); args.push(opts.kind); }
    if (opts.jobId) { where.push("job_id = ?"); args.push(opts.jobId); }
    if (opts.source) { where.push("source = ?"); args.push(opts.source); }
    if (opts.runId !== undefined) { where.push("run_id = ?"); args.push(opts.runId); }
    if (opts.includeExpired === false) { where.push("(expires_at IS NULL OR expires_at > ?)"); args.push(new Date().toISOString()); }
    const sql = `SELECT * FROM memory ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`;
    args.push(opts.limit ?? 100);
    return getDb()
      .prepare(sql)
      .all(...args)
      .map((r) => {
        const row = r as Record<string, unknown>;
        return {
          id: Number(row.id),
          kind: String(row.kind) as MemoryEntry["kind"],
          content: String(row.content),
          jobId: row.job_id ? String(row.job_id) : undefined,
          source: String(row.source),
          importance: Number(row.importance),
          expiresAt: row.expires_at ? String(row.expires_at) : null,
          runId: row.run_id ? String(row.run_id) : null,
          createdAt: String(row.created_at),
        };
      });
  },
  addWithTTL(entry: Omit<MemoryEntry, "id" | "createdAt" | "expiresAt">, daysTTL = 7): MemoryEntry {
    const days = Math.max(7, Math.min(30, daysTTL));
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    return memoryRepo.add({ ...entry, expiresAt });
  },
  listShort(opts: { kind?: string; jobId?: string; source?: string; runId?: string; includeExpired?: boolean; limit?: number } = {}): MemoryEntry[] {
    const where: string[] = ["expires_at IS NOT NULL"];
    const args: (string | number)[] = [];
    if (opts.kind) { where.push("kind = ?"); args.push(opts.kind); }
    if (opts.jobId) { where.push("job_id = ?"); args.push(opts.jobId); }
    if (opts.source) { where.push("source = ?"); args.push(opts.source); }
    if (opts.runId !== undefined) { where.push("run_id = ?"); args.push(opts.runId); }
    if (opts.includeExpired !== true) { where.push("expires_at > ?"); args.push(new Date().toISOString()); }
    const sql = `SELECT * FROM memory WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`;
    args.push(opts.limit ?? 100);
    return getDb()
      .prepare(sql)
      .all(...args)
      .map((r) => {
        const row = r as Record<string, unknown>;
        return {
          id: Number(row.id),
          kind: String(row.kind) as MemoryEntry["kind"],
          content: String(row.content),
          jobId: row.job_id ? String(row.job_id) : undefined,
          source: String(row.source),
          importance: Number(row.importance),
          expiresAt: row.expires_at ? String(row.expires_at) : null,
          runId: row.run_id ? String(row.run_id) : null,
          createdAt: String(row.created_at),
        };
      });
  },
  listLong(opts: { kind?: string; jobId?: string; source?: string; limit?: number } = {}): MemoryEntry[] {
    const where: string[] = ["expires_at IS NULL"];
    const args: (string | number)[] = [];
    if (opts.kind) { where.push("kind = ?"); args.push(opts.kind); }
    if (opts.jobId) { where.push("job_id = ?"); args.push(opts.jobId); }
    if (opts.source) { where.push("source = ?"); args.push(opts.source); }
    const sql = `SELECT * FROM memory WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`;
    args.push(opts.limit ?? 100);
    return getDb()
      .prepare(sql)
      .all(...args)
      .map((r) => {
        const row = r as Record<string, unknown>;
        return {
          id: Number(row.id),
          kind: String(row.kind) as MemoryEntry["kind"],
          content: String(row.content),
          jobId: row.job_id ? String(row.job_id) : undefined,
          source: String(row.source),
          importance: Number(row.importance),
          expiresAt: null,
          runId: row.run_id ? String(row.run_id) : null,
          createdAt: String(row.created_at),
        };
      });
  },
  embedFor(memoryId: number, embedding: number[], model = "local"): ReturnType<typeof memoryEmbeddingsRepo.upsert> {
    return memoryEmbeddingsRepo.upsert({ memoryId, embedding, model });
  },
  get(id: number): MemoryEntry | null {
    const row = getDb().prepare("SELECT * FROM memory WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: Number(row.id),
      kind: String(row.kind) as MemoryEntry["kind"],
      content: String(row.content),
      jobId: row.job_id ? String(row.job_id) : undefined,
      source: String(row.source),
      importance: Number(row.importance),
      expiresAt: row.expires_at ? String(row.expires_at) : null,
      runId: row.run_id ? String(row.run_id) : null,
      createdAt: String(row.created_at),
    };
  },
  delete(id: number) {
    withTransaction((db) => {
      db.prepare("DELETE FROM memory_embeddings WHERE memory_id = ?").run(id);
      db.prepare("DELETE FROM memory WHERE id = ?").run(id);
    });
  },
  prune(max = 500) {
    try {
      memoryRepo.deleteExpired();
    } catch {
      /* ignore purge errors, continue to cap prune */
    }
    withTransaction((db) => {
      const cap = Math.max(0, max);
      const countRow = db.prepare("SELECT COUNT(*) AS n FROM memory").get() as { n: number };
      const excess = Number(countRow.n ?? 0) - cap;
      if (excess <= 0) return;

      // Partition pruning: evict short-term TTL rows first (lowest importance, oldest),
      // so short-term churn cannot evict permanent high-importance memories.
      const toDelete: number[] = [];
      const shortRows = db
        .prepare(
          `SELECT id FROM memory WHERE expires_at IS NOT NULL
           ORDER BY importance ASC, id ASC LIMIT ?`
        )
        .all(excess) as { id: number }[];
      for (const r of shortRows) toDelete.push(Number(r.id));

      const remaining = excess - toDelete.length;
      if (remaining > 0) {
        const permRows = db
          .prepare(
            `SELECT id FROM memory WHERE expires_at IS NULL
             ORDER BY importance ASC, id ASC LIMIT ?`
          )
          .all(remaining) as { id: number }[];
        for (const r of permRows) toDelete.push(Number(r.id));
      }

      if (toDelete.length > 0) {
        const placeholders = toDelete.map(() => "?").join(", ");
        db.prepare(`DELETE FROM memory_embeddings WHERE memory_id IN (${placeholders})`).run(...toDelete);
        db.prepare(`DELETE FROM memory WHERE id IN (${placeholders})`).run(...toDelete);
      }
    });
  },
  wipe() {
    withTransaction((db) => {
      db.prepare("DELETE FROM memory_embeddings").run();
      db.prepare("DELETE FROM memory").run();
    });
  },
  deleteExpired(nowIso = new Date().toISOString()) {
    return withTransaction((db) => {
      const rows = db.prepare("SELECT id FROM memory WHERE expires_at IS NOT NULL AND expires_at <= ?").all(nowIso) as Record<string, unknown>[];
      if (!rows.length) return 0;
      const ids = rows.map((r) => Number(r.id));
      const placeholders = ids.map(() => "?").join(", ");
      db.prepare(`DELETE FROM memory_embeddings WHERE memory_id IN (${placeholders})`).run(...ids);
      db.prepare(`DELETE FROM memory WHERE id IN (${placeholders})`).run(...ids);
      return ids.length;
    });
  },
  pruneExpired(nowIso = new Date().toISOString()) {
    return memoryRepo.deleteExpired(nowIso);
  },
};

export const memoryEmbeddingsRepo = {
  upsert(entry: Omit<MemoryEmbedding, "id" | "createdAt"> & { id?: number }): MemoryEmbedding {
    const db = getDb();
    const existing = entry.id
      ? (db.prepare("SELECT id FROM memory_embeddings WHERE id = ?").get(entry.id) as Record<string, unknown> | undefined)
      : undefined;
    if (existing) {
      db.prepare("UPDATE memory_embeddings SET memory_id = ?, embedding = ?, model = ? WHERE id = ?").run(
        entry.memoryId,
        JSON.stringify(entry.embedding),
        entry.model ?? "local",
        entry.id!
      );
      const row = db.prepare("SELECT * FROM memory_embeddings WHERE id = ?").get(entry.id!) as Record<string, unknown>;
      return {
        id: Number(row.id),
        memoryId: Number(row.memory_id),
        embedding: parseJsonArray(String(row.embedding)) as number[],
        model: String(row.model),
        createdAt: String(row.created_at),
      };
    }
    const res = db
      .prepare("INSERT INTO memory_embeddings (memory_id, embedding, model) VALUES (?, ?, ?)")
      .run(entry.memoryId, JSON.stringify(entry.embedding), entry.model ?? "local");
    const row = db.prepare("SELECT * FROM memory_embeddings WHERE id = ?").get(res.lastInsertRowid) as Record<string, unknown>;
    return {
      id: Number(row.id),
      memoryId: Number(row.memory_id),
      embedding: parseJsonArray(String(row.embedding)) as number[],
      model: String(row.model),
      createdAt: String(row.created_at),
    };
  },
  insert(entry: Omit<MemoryEmbedding, "id" | "createdAt">): MemoryEmbedding {
    return memoryEmbeddingsRepo.upsert(entry);
  },
  list(limit = 10000): MemoryEmbedding[] {
    const rows = getDb().prepare("SELECT * FROM memory_embeddings ORDER BY id ASC LIMIT ?").all(limit) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: Number(row.id),
      memoryId: Number(row.memory_id),
      embedding: parseJsonArray(String(row.embedding)) as number[],
      model: String(row.model),
      createdAt: String(row.created_at),
    }));
  },
  listByMemoryId(memoryId: number): MemoryEmbedding[] {
    const rows = getDb().prepare("SELECT * FROM memory_embeddings WHERE memory_id = ? ORDER BY id ASC").all(memoryId) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: Number(row.id),
      memoryId: Number(row.memory_id),
      embedding: parseJsonArray(String(row.embedding)) as number[],
      model: String(row.model),
      createdAt: String(row.created_at),
    }));
  },
  get(id: number): MemoryEmbedding | null {
    const row = getDb().prepare("SELECT * FROM memory_embeddings WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: Number(row.id),
      memoryId: Number(row.memory_id),
      embedding: parseJsonArray(String(row.embedding)) as number[],
      model: String(row.model),
      createdAt: String(row.created_at),
    };
  },
  deleteByMemoryId(memoryId: number) {
    getDb().prepare("DELETE FROM memory_embeddings WHERE memory_id = ?").run(memoryId);
  },
  delete(id: number) {
    getDb().prepare("DELETE FROM memory_embeddings WHERE id = ?").run(id);
  },
  wipe() {
    getDb().prepare("DELETE FROM memory_embeddings").run();
  },
};

export interface AgentState {
  agent: string;
  key: string;
  value: string;
  updatedAt: string;
}

export const agentStateRepo = {
  get(agent: string, key: string): string | null {
    const row = getDb().prepare("SELECT value FROM agent_state WHERE agent = ? AND key = ?").get(agent, key);
    return row ? String((row as Record<string, unknown>).value) : null;
  },
  set(agent: string, key: string, value: string) {
    getDb()
      .prepare(
        `INSERT INTO agent_state (agent, key, value, updated_at) VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT(agent, key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')`
      )
      .run(agent, key, value);
  },
  all(agent: string): AgentState[] {
    const rows = getDb().prepare("SELECT * FROM agent_state WHERE agent = ?").all(agent);
    return rows.map(rowToAgentState);
  },
  listAll(): AgentState[] {
    return getDb().prepare("SELECT * FROM agent_state ORDER BY agent, key").all().map(rowToAgentState);
  },
  /** Full-row restore for backup import (keeps updatedAt). */
  restore(s: AgentState): void {
    getDb().prepare("INSERT INTO agent_state (agent, key, value, updated_at) VALUES (?, ?, ?, ?)").run(s.agent, s.key, s.value, s.updatedAt);
  },
};

function rowToAgentState(r: unknown): AgentState {
  const row = r as Record<string, unknown>;
  return { agent: String(row.agent), key: String(row.key), value: String(row.value), updatedAt: String(row.updated_at) };
}

export interface AgentRunHistoryEntry {
  id?: number;
  threadId: string;
  jobId?: string;
  agentName: string;
  status: string;
  region?: string;
  atsScore?: number;
  reasoning?: string;
  findings?: string;
  logs?: string;
  createdAt?: string;
}

export const agentRunHistoryRepo = {
  log(entry: AgentRunHistoryEntry) {
    const db = getDb();
    db.prepare(
      `INSERT INTO agent_run_history (thread_id, job_id, agent_name, status, region, ats_score, reasoning, findings, logs)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      entry.threadId,
      entry.jobId ?? null,
      entry.agentName,
      entry.status,
      entry.region ?? null,
      entry.atsScore ?? null,
      entry.reasoning ?? null,
      entry.findings ?? null,
      entry.logs ?? null
    );
  },

  listByThread(threadId: string): AgentRunHistoryEntry[] {
    const db = getDb();
    const rows = db
      .prepare(`SELECT * FROM agent_run_history WHERE thread_id = ? ORDER BY created_at ASC`)
      .all(threadId) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: Number(r.id),
      threadId: String(r.thread_id),
      jobId: r.job_id ? String(r.job_id) : undefined,
      agentName: String(r.agent_name),
      status: String(r.status),
      region: r.region ? String(r.region) : undefined,
      atsScore: r.ats_score != null ? Number(r.ats_score) : undefined,
      reasoning: r.reasoning ? String(r.reasoning) : undefined,
      findings: r.findings ? String(r.findings) : undefined,
      logs: r.logs ? String(r.logs) : undefined,
      createdAt: String(r.created_at),
    }));
  },

  listRecent(limit = 20): AgentRunHistoryEntry[] {
    const db = getDb();
    const rows = db
      .prepare(`SELECT * FROM agent_run_history ORDER BY id DESC LIMIT ?`)
      .all(limit) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: Number(r.id),
      threadId: String(r.thread_id),
      jobId: r.job_id ? String(r.job_id) : undefined,
      agentName: String(r.agent_name),
      status: String(r.status),
      region: r.region ? String(r.region) : undefined,
      atsScore: r.ats_score != null ? Number(r.ats_score) : undefined,
      reasoning: r.reasoning ? String(r.reasoning) : undefined,
      findings: r.findings ? String(r.findings) : undefined,
      logs: r.logs ? String(r.logs) : undefined,
      createdAt: String(r.created_at),
    }));
  },

  prune(keepLast = 100): number {
    const db = getDb();
    const keep = Math.max(0, keepLast);
    if (keep === 0) {
      const res = db.prepare(`DELETE FROM agent_run_history`).run();
      return Number((res as unknown as { changes: number }).changes ?? 0);
    }
    const keepRows = db
      .prepare(`SELECT id FROM agent_run_history ORDER BY id DESC LIMIT ?`)
      .all(keep) as Record<string, unknown>[];
    if (keepRows.length === 0) return 0;
    const total = Number((db.prepare(`SELECT COUNT(*) as n FROM agent_run_history`).get() as Record<string, unknown>).n);
    if (total <= keep) return 0;
    const keepIds = keepRows.map((r) => Number(r.id));
    const placeholders = keepIds.map(() => "?").join(", ");
    const res = db.prepare(`DELETE FROM agent_run_history WHERE id NOT IN (${placeholders})`).run(...keepIds);
    return Number((res as unknown as { changes: number }).changes ?? 0);
  },

  pruneThread(threadId: string, keepLast = 10): number {
    const db = getDb();
    const keep = Math.max(0, keepLast);
    if (keep === 0) {
      const res = db.prepare(`DELETE FROM agent_run_history WHERE thread_id = ?`).run(threadId);
      return Number((res as unknown as { changes: number }).changes ?? 0);
    }
    const keepRows = db
      .prepare(`SELECT id FROM agent_run_history WHERE thread_id = ? ORDER BY id DESC LIMIT ?`)
      .all(threadId, keep) as Record<string, unknown>[];
    if (keepRows.length === 0) return 0;
    const total = Number(
      (db.prepare(`SELECT COUNT(*) as n FROM agent_run_history WHERE thread_id = ?`).get(threadId) as Record<string, unknown>).n
    );
    if (total <= keep) return 0;
    const keepIds = keepRows.map((r) => Number(r.id));
    const placeholders = keepIds.map(() => "?").join(", ");
    const res = db
      .prepare(`DELETE FROM agent_run_history WHERE thread_id = ? AND id NOT IN (${placeholders})`)
      .run(threadId, ...keepIds);
    return Number((res as unknown as { changes: number }).changes ?? 0);
  },
};
