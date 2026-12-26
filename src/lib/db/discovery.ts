import type { JobApplication } from "@/types";
import type { SavedSearchRecord, EnrichmentSourceRecord, EnrichmentItemRecord, DiscoveryQueueItem, DiscoveryQueueStatus, DiscoveryQueueCounts } from "../crawler/contracts";
import { getDb, withTransaction } from "./connection";

export const DISCOVERY_QUEUE_STATUSES: readonly DiscoveryQueueStatus[] = ["new", "seen", "saved", "dismissed"];

function rowToQueueItem(row: Record<string, unknown>): DiscoveryQueueItem {
  const status = String(row.status ?? "new");
  return {
    canonicalKey: String(row.canonical_key),
    sourceId: String(row.source_id ?? ""),
    externalId: String(row.external_id ?? ""),
    runId: (row.run_id as string) || null,
    firstRunId: (row.first_run_id as string) || null,
    payloadJson: String(row.payload_json ?? "{}"),
    normalizedHash: (row.normalized_hash as string) || null,
    matchScore: row.match_score == null ? null : Number(row.match_score),
    rankingBreakdown: (() => {
      try {
        return row.ranking_breakdown ? (JSON.parse(String(row.ranking_breakdown)) as Record<string, number>) : null;
      } catch {
        return null;
      }
    })(),
    status: (DISCOVERY_QUEUE_STATUSES as readonly string[]).includes(status) ? (status as DiscoveryQueueStatus) : "new",
    savedJobId: (row.saved_job_id as string) || null,
    dismissReason: (row.dismiss_reason as string) || null,
    dismissedAt: (row.dismissed_at as string) || null,
    seenAt: (row.seen_at as string) || null,
    decidedAt: (row.decided_at as string) || null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export const discoveryQueueRepo = {
  /** Idempotent ingest: same canonical key refreshes payload/score; terminal decisions are never reopened. */
  upsert(item: {
    canonicalKey: string;
    sourceId: string;
    externalId: string;
    runId?: string | null;
    payload: JobApplication;
    normalizedHash?: string | null;
    matchScore?: number | null;
    rankingBreakdown?: Record<string, number> | null;
  }): DiscoveryQueueItem {
    const db = getDb();
    const now = new Date().toISOString();
    const payloadJson = JSON.stringify(item.payload);
    const rankingJson = item.rankingBreakdown ? JSON.stringify(item.rankingBreakdown) : null;
    const existing = db.prepare("SELECT * FROM discovery_queue WHERE canonical_key = ?").get(item.canonicalKey) as Record<string, unknown> | undefined;
    if (!existing) {
      const bySource = db.prepare("SELECT * FROM discovery_queue WHERE source_id = ? AND external_id = ?").get(item.sourceId, item.externalId) as Record<string, unknown> | undefined;
      if (bySource && String(bySource.canonical_key) !== item.canonicalKey) {
        db.prepare(
          `UPDATE discovery_queue SET payload_json = ?, normalized_hash = COALESCE(?, normalized_hash),
            match_score = COALESCE(?, match_score), ranking_breakdown = COALESCE(?, ranking_breakdown),
            run_id = COALESCE(?, run_id), updated_at = ? WHERE canonical_key = ?`
        ).run(payloadJson, item.normalizedHash ?? null, item.matchScore ?? null, rankingJson, item.runId ?? null, now, String(bySource.canonical_key));
        const row = db.prepare("SELECT * FROM discovery_queue WHERE canonical_key = ?").get(String(bySource.canonical_key)) as Record<string, unknown>;
        return rowToQueueItem(row);
      }
      db.prepare(
        `INSERT INTO discovery_queue (canonical_key, source_id, external_id, run_id, first_run_id, payload_json,
          normalized_hash, match_score, ranking_breakdown, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`
      ).run(item.canonicalKey, item.sourceId, item.externalId, item.runId ?? null, item.runId ?? null, payloadJson, item.normalizedHash ?? null, item.matchScore ?? null, rankingJson, now, now);
      const row = db.prepare("SELECT * FROM discovery_queue WHERE canonical_key = ?").get(item.canonicalKey) as Record<string, unknown>;
      return rowToQueueItem(row);
    }
    // Refresh payload/score on re-crawl. Terminal states (saved/dismissed) keep their
    // decision columns — only the rendered payload and telemetry advance.
    db.prepare(
      `UPDATE discovery_queue SET payload_json = ?, normalized_hash = COALESCE(?, normalized_hash),
        match_score = COALESCE(?, match_score), ranking_breakdown = COALESCE(?, ranking_breakdown),
        run_id = COALESCE(?, run_id), updated_at = ? WHERE canonical_key = ?`
    ).run(payloadJson, item.normalizedHash ?? null, item.matchScore ?? null, rankingJson, item.runId ?? null, now, item.canonicalKey);
    const row = db.prepare("SELECT * FROM discovery_queue WHERE canonical_key = ?").get(item.canonicalKey) as Record<string, unknown>;
    return rowToQueueItem(row);
  },
  get(canonicalKey: string): DiscoveryQueueItem | null {
    const row = getDb().prepare("SELECT * FROM discovery_queue WHERE canonical_key = ?").get(canonicalKey) as Record<string, unknown> | undefined;
    return row ? rowToQueueItem(row) : null;
  },
  findBySource(sourceId: string, externalId: string): DiscoveryQueueItem | null {
    const row = getDb().prepare("SELECT * FROM discovery_queue WHERE source_id = ? AND external_id = ?").get(sourceId, externalId) as Record<string, unknown> | undefined;
    return row ? rowToQueueItem(row) : null;
  },
  /** Newest-first inbox slice. `statuses` defaults to pending (`new` + `seen`). */
  list(options: { statuses?: DiscoveryQueueStatus[]; limit?: number; offset?: number } = {}): DiscoveryQueueItem[] {
    const statuses = options.statuses ?? ["new", "seen"];
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = Math.max(options.offset ?? 0, 0);
    if (statuses.length === 0) return [];
    const placeholders = statuses.map(() => "?").join(", ");
    const rows = getDb().prepare(
      `SELECT * FROM discovery_queue WHERE status IN (${placeholders})
       ORDER BY match_score DESC NULLS LAST, created_at DESC LIMIT ? OFFSET ?`
    ).all(...statuses, limit, offset) as Record<string, unknown>[];
    return rows.map(rowToQueueItem);
  },
  /** Unclamped full read for backup export and crawl deduplication. */
  listAll(options: { statuses?: DiscoveryQueueStatus[] } = {}): DiscoveryQueueItem[] {
    const statuses = options.statuses ?? ["new", "seen", "saved", "dismissed"];
    if (statuses.length === 0) return [];
    const placeholders = statuses.map(() => "?").join(", ");
    const rows = getDb().prepare(
      `SELECT * FROM discovery_queue WHERE status IN (${placeholders})
       ORDER BY created_at DESC`
    ).all(...statuses) as Record<string, unknown>[];
    return rows.map(rowToQueueItem);
  },
  /** Highest-scoring pending item without marking it seen. */
  peek(): DiscoveryQueueItem | null {
    const rows = this.list({ statuses: ["new", "seen"], limit: 1 });
    return rows[0] ?? null;
  },
  markSeen(canonicalKey: string): void {
    const now = new Date().toISOString();
    getDb().prepare(
      `UPDATE discovery_queue SET status = 'seen', seen_at = COALESCE(seen_at, ?), updated_at = ?
       WHERE canonical_key = ? AND status = 'new'`
    ).run(now, now, canonicalKey);
  },
  /** Transactional terminal decision. Saved links the promoted tracker row; dismissed never touches jobs. */
  decide(canonicalKey: string, outcome: "saved" | "dismissed", options: { reason?: string | null; savedJobId?: string | null } = {}): DiscoveryQueueItem | null {
    return withTransaction((db) => {
      const row = db.prepare("SELECT * FROM discovery_queue WHERE canonical_key = ?").get(canonicalKey) as Record<string, unknown> | undefined;
      if (!row) return null;
      const now = new Date().toISOString();
      if (outcome === "saved") {
        db.prepare(
          `UPDATE discovery_queue SET status = 'saved', saved_job_id = COALESCE(?, saved_job_id),
            dismiss_reason = NULL, dismissed_at = NULL, decided_at = ?, updated_at = ? WHERE canonical_key = ?`
        ).run(options.savedJobId ?? null, now, now, canonicalKey);
      } else {
        db.prepare(
          `UPDATE discovery_queue SET status = 'dismissed', dismiss_reason = ?, dismissed_at = ?,
            decided_at = ?, updated_at = ? WHERE canonical_key = ?`
        ).run(options.reason ?? null, now, now, now, canonicalKey);
      }
      const updated = db.prepare("SELECT * FROM discovery_queue WHERE canonical_key = ?").get(canonicalKey) as Record<string, unknown> | undefined;
      return updated ? rowToQueueItem(updated) : null;
    });
  },
  counts(): DiscoveryQueueCounts {
    const rows = getDb().prepare("SELECT status, COUNT(*) AS n FROM discovery_queue GROUP BY status").all() as Array<{ status: string; n: number }>;
    const counts: DiscoveryQueueCounts = { new: 0, seen: 0, saved: 0, dismissed: 0, total: 0, pending: 0 };
    for (const r of rows) {
      const n = Number(r.n ?? 0);
      if (r.status === "new") counts.new = n;
      else if (r.status === "seen") counts.seen = n;
      else if (r.status === "saved") counts.saved = n;
      else if (r.status === "dismissed") counts.dismissed = n;
    }
    counts.total = counts.new + counts.seen + counts.saved + counts.dismissed;
    counts.pending = counts.new + counts.seen;
    return counts;
  },
  /** Delete terminal items decided before `cutoffIso` (stale handling). Returns rows removed. */
  pruneDecided(cutoffIso: string): number {
    const res = getDb().prepare(
      `DELETE FROM discovery_queue WHERE status IN ('saved', 'dismissed') AND decided_at IS NOT NULL AND decided_at < ?`
    ).run(cutoffIso);
    return Number((res as unknown as { changes: number }).changes ?? 0);
  },
  deleteAll(): void {
    getDb().prepare("DELETE FROM discovery_queue").run();
  },
  /** Full-row restore for backup import (bypasses decision guards). */
  restore(item: DiscoveryQueueItem): void {
    getDb().prepare(
      `INSERT INTO discovery_queue (canonical_key, source_id, external_id, run_id, first_run_id, payload_json,
        normalized_hash, match_score, ranking_breakdown, status, saved_job_id, dismiss_reason, dismissed_at,
        seen_at, decided_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(canonical_key) DO UPDATE SET
        source_id=excluded.source_id, external_id=excluded.external_id, run_id=excluded.run_id,
        first_run_id=excluded.first_run_id, payload_json=excluded.payload_json,
        normalized_hash=excluded.normalized_hash, match_score=excluded.match_score,
        ranking_breakdown=excluded.ranking_breakdown, status=excluded.status,
        saved_job_id=excluded.saved_job_id, dismiss_reason=excluded.dismiss_reason,
        dismissed_at=excluded.dismissed_at, seen_at=excluded.seen_at, decided_at=excluded.decided_at,
        created_at=excluded.created_at, updated_at=excluded.updated_at`
    ).run(
      item.canonicalKey, item.sourceId, item.externalId, item.runId ?? null, item.firstRunId ?? null,
      item.payloadJson, item.normalizedHash ?? null, item.matchScore ?? null,
      item.rankingBreakdown ? JSON.stringify(item.rankingBreakdown) : null, item.status,
      item.savedJobId ?? null, item.dismissReason ?? null, item.dismissedAt ?? null,
      item.seenAt ?? null, item.decidedAt ?? null, item.createdAt, item.updatedAt
    );
  },
};


export const savedSearchesRepo = {
  create(search: { id?: string; name: string; channel?: string; query?: unknown; queryJson?: string; cadenceMinutes?: number; enabled?: boolean }): SavedSearchRecord {
    const id = search.id || `search_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    let queryJson = "{}";
    if (typeof search.queryJson === "string") {
      queryJson = search.queryJson;
    } else if (typeof search.query === "string") {
      queryJson = search.query;
    } else if (search.query !== undefined) {
      queryJson = JSON.stringify(search.query);
    }
    const cadence = search.cadenceMinutes ?? 180;
    const nextRun = new Date(Date.now() + cadence * 60 * 1000).toISOString();
    getDb().prepare(`
      INSERT INTO saved_searches (id, name, channel, query_json, cadence_minutes, enabled, next_run_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, search.name, search.channel ?? "all", queryJson, cadence, search.enabled !== false ? 1 : 0, nextRun, now, now);

    return {
      id,
      name: search.name,
      channel: (search.channel as SavedSearchRecord["channel"]) || "all",
      queryJson,
      cadenceMinutes: cadence,
      enabled: search.enabled !== false,
      nextRunAt: nextRun,
      createdAt: now,
      updatedAt: now,
    };
  },
  get(id: string): SavedSearchRecord | null {
    const r = getDb().prepare("SELECT * FROM saved_searches WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      name: String(r.name),
      channel: (r.channel as SavedSearchRecord["channel"]) || "all",
      queryJson: String(r.query_json),
      cadenceMinutes: Number(r.cadence_minutes ?? 180),
      enabled: Boolean(r.enabled),
      lastRunAt: (r.last_run_at as string) || null,
      nextRunAt: (r.next_run_at as string) || null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  },
  list(): SavedSearchRecord[] {
    const rows = getDb().prepare("SELECT * FROM saved_searches ORDER BY created_at DESC").all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      channel: (r.channel as SavedSearchRecord["channel"]) || "all",
      queryJson: String(r.query_json),
      cadenceMinutes: Number(r.cadence_minutes ?? 180),
      enabled: Boolean(r.enabled),
      lastRunAt: (r.last_run_at as string) || null,
      nextRunAt: (r.next_run_at as string) || null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  },
  update(id: string, patch: Partial<SavedSearchRecord>): void {
    const now = new Date().toISOString();
    getDb().prepare(`
      UPDATE saved_searches
      SET name = COALESCE(?, name),
          channel = COALESCE(?, channel),
          query_json = COALESCE(?, query_json),
          cadence_minutes = COALESCE(?, cadence_minutes),
          enabled = COALESCE(?, enabled),
          updated_at = ?
      WHERE id = ?
    `).run(
      patch.name ?? null,
      patch.channel ?? null,
      patch.queryJson ?? null,
      patch.cadenceMinutes ?? null,
      patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : null,
      now,
      id
    );
  },
  recordRun(id: string, nextRunAt?: string): void {
    const now = new Date();
    const existing = this.get(id);
    const cadence = existing?.cadenceMinutes ?? 180;
    const next = nextRunAt || new Date(now.getTime() + cadence * 60 * 1000).toISOString();
    getDb().prepare("UPDATE saved_searches SET last_run_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?").run(
      now.toISOString(),
      next,
      now.toISOString(),
      id
    );
  },
  delete(id: string): void {
    getDb().prepare("DELETE FROM saved_searches WHERE id = ?").run(id);
  },
  /** Full-row restore for backup import (keeps schedule and timestamps). */
  restore(s: SavedSearchRecord): void {
    getDb().prepare(`
      INSERT INTO saved_searches (id, name, channel, query_json, cadence_minutes, enabled, last_run_at, next_run_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(s.id, s.name, s.channel, s.queryJson, s.cadenceMinutes, s.enabled ? 1 : 0, s.lastRunAt ?? null, s.nextRunAt ?? null, s.createdAt, s.updatedAt);
  },
  deleteAll(): void {
    getDb().prepare("DELETE FROM saved_searches").run();
  },
};

export const enrichmentSourcesRepo = {
  upsert(source: { id: string; repo: string; commitSha: string; license: string; purpose: string; enabled?: boolean; checkedAt?: string }): void {
    const now = new Date().toISOString();
    getDb().prepare(`
      INSERT INTO enrichment_sources (id, repo, commit_sha, license, purpose, enabled, checked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        repo=excluded.repo,
        commit_sha=excluded.commit_sha,
        license=excluded.license,
        purpose=excluded.purpose,
        enabled=excluded.enabled,
        checked_at=excluded.checked_at
    `).run(source.id, source.repo, source.commitSha, source.license, source.purpose, source.enabled !== false ? 1 : 0, source.checkedAt ?? now);
  },
  get(id: string): EnrichmentSourceRecord | null {
    const r = getDb().prepare("SELECT * FROM enrichment_sources WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      repo: String(r.repo),
      commitSha: String(r.commit_sha),
      license: String(r.license),
      purpose: String(r.purpose),
      enabled: Boolean(r.enabled),
      checkedAt: String(r.checked_at),
    };
  },
  list(): EnrichmentSourceRecord[] {
    const rows = getDb().prepare("SELECT * FROM enrichment_sources").all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      repo: String(r.repo),
      commitSha: String(r.commit_sha),
      license: String(r.license),
      purpose: String(r.purpose),
      enabled: Boolean(r.enabled),
      checkedAt: String(r.checked_at),
    }));
  },
  deleteAll(): void {
    getDb().prepare("DELETE FROM enrichment_sources").run();
  },
};

export const enrichmentItemsRepo = {
  upsert(item: { sourceId: string; itemKey: string; payload?: unknown; payloadJson?: string; provenance?: string; updatedAt?: string }): void {
    const now = new Date().toISOString();
    let payloadJson = "{}";
    if (typeof item.payloadJson === "string") {
      payloadJson = item.payloadJson;
    } else if (item.payload !== undefined) {
      payloadJson = typeof item.payload === "string" ? item.payload : JSON.stringify(item.payload);
    }
    getDb().prepare(`
      INSERT INTO enrichment_items (source_id, item_key, payload_json, provenance, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(source_id, item_key) DO UPDATE SET
        payload_json=excluded.payload_json,
        provenance=excluded.provenance,
        updated_at=excluded.updated_at
    `).run(item.sourceId, item.itemKey, payloadJson, item.provenance ?? "", item.updatedAt ?? now);
  },
  get(sourceId: string, itemKey: string): EnrichmentItemRecord | null {
    const r = getDb().prepare("SELECT * FROM enrichment_items WHERE source_id = ? AND item_key = ?").get(sourceId, itemKey) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      sourceId: String(r.source_id),
      itemKey: String(r.item_key),
      payloadJson: String(r.payload_json),
      provenance: String(r.provenance ?? ""),
      updatedAt: String(r.updated_at),
    };
  },
  listBySource(sourceId: string, limit = 1000): EnrichmentItemRecord[] {
    const rows = getDb().prepare("SELECT * FROM enrichment_items WHERE source_id = ? LIMIT ?").all(sourceId, limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      sourceId: String(r.source_id),
      itemKey: String(r.item_key),
      payloadJson: String(r.payload_json),
      provenance: String(r.provenance ?? ""),
      updatedAt: String(r.updated_at),
    }));
  },
  findItemsByQuery(sourceId: string, query: string, limit = 50): EnrichmentItemRecord[] {
    const rows = getDb().prepare("SELECT * FROM enrichment_items WHERE source_id = ? AND (item_key LIKE ? OR payload_json LIKE ?) LIMIT ?").all(
      sourceId,
      `%${query}%`,
      `%${query}%`,
      limit
    ) as Record<string, unknown>[];
    return rows.map((r) => ({
      sourceId: String(r.source_id),
      itemKey: String(r.item_key),
      payloadJson: String(r.payload_json),
      provenance: String(r.provenance ?? ""),
      updatedAt: String(r.updated_at),
    }));
  },
  listAll(limit = 100000): EnrichmentItemRecord[] {
    const rows = getDb().prepare("SELECT * FROM enrichment_items LIMIT ?").all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      sourceId: String(r.source_id),
      itemKey: String(r.item_key),
      payloadJson: String(r.payload_json),
      provenance: String(r.provenance ?? ""),
      updatedAt: String(r.updated_at),
    }));
  },
  deleteAll(): void {
    getDb().prepare("DELETE FROM enrichment_items").run();
  },
};
