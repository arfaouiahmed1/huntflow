import type { SourceDefinition, SourceSyncState, CrawlerRunSummary, JobSourceEdge } from "../crawler/contracts";
import { getDb } from "./connection";

export const crawlerSourcesRepo = {
  get(id: string): SourceDefinition | null {
    const row = getDb().prepare("SELECT * FROM crawler_sources WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    try {
      return JSON.parse(String(row.definition_json)) as SourceDefinition;
    } catch {
      return null;
    }
  },
  list(): Array<{ id: string; definition: SourceDefinition; origin: string; enabled: boolean; createdAt: string; updatedAt: string }> {
    const rows = getDb().prepare("SELECT * FROM crawler_sources ORDER BY id ASC").all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      definition: JSON.parse(String(r.definition_json)) as SourceDefinition,
      origin: String(r.origin),
      enabled: Boolean(r.enabled),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  },
  upsert(id: string, definition: SourceDefinition, origin = "builtin", enabled = true, stamps?: { createdAt: string; updatedAt: string }): void {
    const now = new Date().toISOString();
    getDb().prepare(`
      INSERT INTO crawler_sources (id, definition_json, origin, enabled, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        definition_json=excluded.definition_json,
        origin=excluded.origin,
        enabled=excluded.enabled,
        updated_at=excluded.updated_at
    `).run(id, JSON.stringify(definition), origin, enabled ? 1 : 0, stamps?.createdAt ?? now, stamps?.updatedAt ?? now);
  },
  setEnabled(id: string, enabled: boolean): void {
    const now = new Date().toISOString();
    getDb().prepare("UPDATE crawler_sources SET enabled = ?, updated_at = ? WHERE id = ?").run(enabled ? 1 : 0, now, id);
  },
  delete(id: string): void {
    getDb().prepare("DELETE FROM crawler_sources WHERE id = ?").run(id);
  },
  deleteAll(): void {
    getDb().prepare("DELETE FROM crawler_sources").run();
  },
};

export const crawlerSourceStateRepo = {
  get(sourceId: string): SourceSyncState | null {
    const row = getDb().prepare("SELECT * FROM crawler_source_state WHERE source_id = ?").get(sourceId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      sourceId: String(row.source_id),
      cursor: (row.cursor as string) || null,
      etag: (row.etag as string) || null,
      lastModified: (row.last_modified as string) || null,
      contentHash: (row.content_hash as string) || null,
      lastSuccessAt: (row.last_success_at as string) || null,
      lastAttemptAt: (row.last_attempt_at as string) || null,
      nextRunAt: (row.next_run_at as string) || null,
      consecutiveFailures: Number(row.consecutive_failures ?? 0),
      circuitOpenUntil: (row.circuit_open_until as string) || null,
    };
  },
  upsert(state: SourceSyncState): void {
    getDb().prepare(`
      INSERT INTO crawler_source_state (
        source_id, cursor, etag, last_modified, content_hash,
        last_success_at, last_attempt_at, next_run_at, consecutive_failures, circuit_open_until
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id) DO UPDATE SET
        cursor=excluded.cursor,
        etag=excluded.etag,
        last_modified=excluded.last_modified,
        content_hash=excluded.content_hash,
        last_success_at=excluded.last_success_at,
        last_attempt_at=excluded.last_attempt_at,
        next_run_at=excluded.next_run_at,
        consecutive_failures=excluded.consecutive_failures,
        circuit_open_until=excluded.circuit_open_until
    `).run(
      state.sourceId,
      state.cursor ?? null,
      state.etag ?? null,
      state.lastModified ?? null,
      state.contentHash ?? null,
      state.lastSuccessAt ?? null,
      state.lastAttemptAt ?? null,
      state.nextRunAt ?? null,
      state.consecutiveFailures ?? 0,
      state.circuitOpenUntil ?? null
    );
  },
  recordAttempt(
    sourceId: string,
    success: boolean,
    options?: {
      cursor?: string | null;
      etag?: string | null;
      lastModified?: string | null;
      contentHash?: string | null;
      circuitOpenUntil?: string | null;
      cadenceMinutes?: number;
    }
  ): void {
    const prev = this.get(sourceId);
    const now = new Date();
    const nowIso = now.toISOString();
    const consecutive = success ? 0 : (prev?.consecutiveFailures ?? 0) + 1;
    let circuitOpen = options?.circuitOpenUntil ?? prev?.circuitOpenUntil ?? null;
    if (!success && consecutive >= 3) {
      circuitOpen = new Date(now.getTime() + 90 * 1000).toISOString();
    } else if (success) {
      circuitOpen = null;
    }
    const cadence = options?.cadenceMinutes ?? 180;
    const nextRun = new Date(now.getTime() + cadence * 60 * 1000).toISOString();

    this.upsert({
      sourceId,
      cursor: options?.cursor !== undefined ? options.cursor : (prev?.cursor ?? null),
      etag: options?.etag !== undefined ? options.etag : (prev?.etag ?? null),
      lastModified: options?.lastModified !== undefined ? options.lastModified : (prev?.lastModified ?? null),
      contentHash: options?.contentHash !== undefined ? options.contentHash : (prev?.contentHash ?? null),
      lastSuccessAt: success ? nowIso : (prev?.lastSuccessAt ?? null),
      lastAttemptAt: nowIso,
      nextRunAt: nextRun,
      consecutiveFailures: consecutive,
      circuitOpenUntil: circuitOpen,
    });
  },
  list(): SourceSyncState[] {
    const rows = getDb().prepare("SELECT * FROM crawler_source_state").all() as Record<string, unknown>[];
    return rows.map((row) => ({
      sourceId: String(row.source_id),
      cursor: (row.cursor as string) || null,
      etag: (row.etag as string) || null,
      lastModified: (row.last_modified as string) || null,
      contentHash: (row.content_hash as string) || null,
      lastSuccessAt: (row.last_success_at as string) || null,
      lastAttemptAt: (row.last_attempt_at as string) || null,
      nextRunAt: (row.next_run_at as string) || null,
      consecutiveFailures: Number(row.consecutive_failures ?? 0),
      circuitOpenUntil: (row.circuit_open_until as string) || null,
    }));
  },
  deleteAll(): void {
    getDb().prepare("DELETE FROM crawler_source_state").run();
  },
};

export const crawlerRunsRepo = {
  create(run: { id: string; channel: string; query?: string; status?: string; meta?: Record<string, unknown> }): void {
    const now = new Date().toISOString();
    const queryPayload =
      run.query || run.meta
        ? JSON.stringify({ ...(run.query ? { query: run.query } : {}), ...(run.meta ?? {}) })
        : null;
    getDb().prepare(`
      INSERT INTO crawler_runs (id, channel, query_json, status, started_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(run.id, run.channel, queryPayload, run.status ?? "running", now);
  },
  getMeta(id: string): Record<string, unknown> | null {
    const row = getDb().prepare("SELECT query_json FROM crawler_runs WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!row || typeof row.query_json !== "string" || !row.query_json) return null;
    try {
      const parsed: unknown = JSON.parse(row.query_json);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  },
  claimForIngest(id: string): boolean {
    const result = getDb()
      .prepare("UPDATE crawler_runs SET status = 'ingesting' WHERE id = ? AND status IN ('pending', 'running')")
      .run(id);
    return Number(result.changes ?? 0) === 1;
  },
  update(
    id: string,
    patch: {
      status?: "pending" | "running" | "ingesting" | "completed" | "partial" | "skipped" | "failed";
      finishedAt?: string;
      fetchedCount?: number;
      acceptedCount?: number;
      duplicateCount?: number;
      errors?: Array<{ sourceId: string; error: string; recoverable: boolean }>;
      meta?: Record<string, unknown>;
    }
  ): void {
    const existing = this.get(id);
    if (!existing) return;
    const finishedAt =
      patch.finishedAt ??
      (patch.status && ["completed", "partial", "skipped", "failed"].includes(patch.status)
        ? new Date().toISOString()
        : existing.finishedAt ?? null);
    const mergedMeta = patch.meta ? JSON.stringify({ ...(this.getMeta(id) ?? {}), ...patch.meta }) : null;
    getDb().prepare(`
      UPDATE crawler_runs
      SET status = COALESCE(?, status),
          finished_at = COALESCE(?, finished_at),
          fetched_count = COALESCE(?, fetched_count),
          accepted_count = COALESCE(?, accepted_count),
          duplicate_count = COALESCE(?, duplicate_count),
          error_json = COALESCE(?, error_json),
          query_json = COALESCE(?, query_json)
      WHERE id = ?
    `).run(
      patch.status ?? null,
      finishedAt,
      patch.fetchedCount ?? null,
      patch.acceptedCount ?? null,
      patch.duplicateCount ?? null,
      patch.errors ? JSON.stringify(patch.errors) : null,
      mergedMeta,
      id
    );
  },
  get(id: string): CrawlerRunSummary | null {
    const row = getDb().prepare("SELECT * FROM crawler_runs WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    let errors: Array<{ sourceId: string; error: string; recoverable: boolean }> | undefined = undefined;
    if (row.error_json && typeof row.error_json === "string") {
      try { errors = JSON.parse(row.error_json); } catch { /* ignore */ }
    }
    return {
      runId: String(row.id),
      channel: (row.channel as CrawlerRunSummary["channel"]) || "all",
      status: (row.status as CrawlerRunSummary["status"]) || "completed",
      startedAt: String(row.started_at),
      finishedAt: (row.finished_at as string) || undefined,
      plannedSources: 0,
      fetchedCount: Number(row.fetched_count ?? 0),
      acceptedCount: Number(row.accepted_count ?? 0),
      duplicateCount: Number(row.duplicate_count ?? 0),
      queryJson: row.query_json == null ? null : String(row.query_json),
      errors,
    };
  },
  listRecent(limit = 20): CrawlerRunSummary[] {
    const rows = getDb().prepare("SELECT * FROM crawler_runs ORDER BY started_at DESC LIMIT ?").all(limit) as Record<string, unknown>[];
    return rows.map((row) => {
      let errors: Array<{ sourceId: string; error: string; recoverable: boolean }> | undefined = undefined;
      if (row.error_json && typeof row.error_json === "string") {
        try { errors = JSON.parse(row.error_json); } catch { /* ignore */ }
      }
      return {
        runId: String(row.id),
        channel: (row.channel as CrawlerRunSummary["channel"]) || "all",
        status: (row.status as CrawlerRunSummary["status"]) || "completed",
        startedAt: String(row.started_at),
        finishedAt: (row.finished_at as string) || undefined,
        plannedSources: 0,
        fetchedCount: Number(row.fetched_count ?? 0),
        acceptedCount: Number(row.accepted_count ?? 0),
        duplicateCount: Number(row.duplicate_count ?? 0),
        queryJson: row.query_json == null ? null : String(row.query_json),
        errors,
      };
    });
  },
  /** Full-row restore for backup import. */
  restore(run: CrawlerRunSummary): void {
    getDb().prepare(`
      INSERT INTO crawler_runs (id, channel, status, started_at, finished_at, query_json, fetched_count, accepted_count, duplicate_count, error_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      run.runId, run.channel, run.status, run.startedAt, run.finishedAt ?? null, run.queryJson ?? null,
      run.fetchedCount, run.acceptedCount, run.duplicateCount, run.errors ? JSON.stringify(run.errors) : null
    );
  },
  deleteAll(): void {
    getDb().prepare("DELETE FROM crawler_runs").run();
  },
};

export const crawlerJobsStagingRepo = {
  stage(runId: string, sourceId: string, externalId: string, payload: unknown, normalizedHash?: string): void {
    const now = new Date().toISOString();
    getDb().prepare(`
      INSERT INTO crawler_jobs_staging (run_id, source_id, external_id, payload_json, normalized_hash, received_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id, source_id, external_id) DO UPDATE SET
        payload_json=excluded.payload_json,
        normalized_hash=excluded.normalized_hash,
        received_at=excluded.received_at
    `).run(runId, sourceId, externalId, JSON.stringify(payload), normalizedHash ?? null, now);
  },
  listByRun(runId: string): Array<{ runId: string; sourceId: string; externalId: string; payload: unknown; normalizedHash?: string; receivedAt: string }> {
    const rows = getDb().prepare("SELECT * FROM crawler_jobs_staging WHERE run_id = ?").all(runId) as Record<string, unknown>[];
    return rows.map((r) => ({
      runId: String(r.run_id),
      sourceId: String(r.source_id),
      externalId: String(r.external_id),
      payload: JSON.parse(String(r.payload_json)),
      normalizedHash: (r.normalized_hash as string) || undefined,
      receivedAt: String(r.received_at),
    }));
  },
  deleteByRun(runId: string): void {
    getDb().prepare("DELETE FROM crawler_jobs_staging WHERE run_id = ?").run(runId);
  },
  listAll(limit = 100000): Array<{ runId: string; sourceId: string; externalId: string; payload: unknown; normalizedHash?: string; receivedAt: string }> {
    const rows = getDb().prepare("SELECT * FROM crawler_jobs_staging LIMIT ?").all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      runId: String(r.run_id),
      sourceId: String(r.source_id),
      externalId: String(r.external_id),
      payload: JSON.parse(String(r.payload_json)),
      normalizedHash: (r.normalized_hash as string) || undefined,
      receivedAt: String(r.received_at),
    }));
  },
  deleteAll(): void {
    getDb().prepare("DELETE FROM crawler_jobs_staging").run();
  },
};

export const jobSourceEdgesRepo = {
  upsertEdge(edge: {
    jobId: string;
    sourceId: string;
    externalId: string;
    sourceUrl?: string;
    firstSeenAt?: string;
    lastSeenAt?: string;
    missingSuccessfulSyncs?: number;
    closedAt?: string | null;
  }): void {
    const now = new Date().toISOString();
    getDb().prepare(`
      INSERT INTO job_source_edges (
        job_id, source_id, external_id, source_url, first_seen_at, last_seen_at, missing_successful_syncs, closed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id, external_id) DO UPDATE SET
        job_id=excluded.job_id,
        source_url=excluded.source_url,
        last_seen_at=excluded.last_seen_at,
        missing_successful_syncs=0,
        closed_at=excluded.closed_at
    `).run(
      edge.jobId,
      edge.sourceId,
      edge.externalId,
      edge.sourceUrl ?? "",
      edge.firstSeenAt ?? now,
      edge.lastSeenAt ?? now,
      edge.missingSuccessfulSyncs ?? 0,
      edge.closedAt ?? null
    );
  },
  listByJob(jobId: string): JobSourceEdge[] {
    const rows = getDb().prepare("SELECT * FROM job_source_edges WHERE job_id = ?").all(jobId) as Record<string, unknown>[];
    return rows.map((r) => ({
      jobId: String(r.job_id),
      sourceId: String(r.source_id),
      externalId: String(r.external_id),
      sourceUrl: String(r.source_url ?? ""),
      firstSeenAt: String(r.first_seen_at),
      lastSeenAt: String(r.last_seen_at),
      missingSuccessfulSyncs: Number(r.missing_successful_syncs ?? 0),
      closedAt: (r.closed_at as string) || null,
    }));
  },
  findJobBySourceAndExternal(sourceId: string, externalId: string): string | null {
    const row = getDb().prepare("SELECT job_id FROM job_source_edges WHERE source_id = ? AND external_id = ?").get(sourceId, externalId) as Record<string, unknown> | undefined;
    return row ? String(row.job_id) : null;
  },
  incrementMissingSyncs(sourceId: string, seenExternalIds: Set<string>): Array<{ jobId: string; closed: boolean }> {
    const edges = getDb().prepare("SELECT * FROM job_source_edges WHERE source_id = ? AND closed_at IS NULL").all(sourceId) as Record<string, unknown>[];
    const results: Array<{ jobId: string; closed: boolean }> = [];
    const now = new Date().toISOString();

    for (const e of edges) {
      const extId = String(e.external_id);
      if (!seenExternalIds.has(extId)) {
        const missingCount = Number(e.missing_successful_syncs ?? 0) + 1;
        const jobId = String(e.job_id);
        if (missingCount >= 2) {
          getDb().prepare("UPDATE job_source_edges SET missing_successful_syncs = ?, closed_at = ? WHERE source_id = ? AND external_id = ?").run(missingCount, now, sourceId, extId);
          results.push({ jobId, closed: true });
        } else {
          getDb().prepare("UPDATE job_source_edges SET missing_successful_syncs = ? WHERE source_id = ? AND external_id = ?").run(missingCount, sourceId, extId);
          results.push({ jobId, closed: false });
        }
      }
    }
    return results;
  },
  listAll(limit = 100000): JobSourceEdge[] {
    const rows = getDb().prepare("SELECT * FROM job_source_edges LIMIT ?").all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      jobId: String(r.job_id),
      sourceId: String(r.source_id),
      externalId: String(r.external_id),
      sourceUrl: String(r.source_url ?? ""),
      firstSeenAt: String(r.first_seen_at),
      lastSeenAt: String(r.last_seen_at),
      missingSuccessfulSyncs: Number(r.missing_successful_syncs ?? 0),
      closedAt: (r.closed_at as string) || null,
    }));
  },
  deleteAll(): void {
    getDb().prepare("DELETE FROM job_source_edges").run();
  },
};
