import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { normalizeCompanyName } from "../companyNormalize";
import { assertAllowedSqlTable } from "./tables";

export const CURRENT_SCHEMA_VERSION = 3;

export function migrate(database: DatabaseSync) {
  const versionRow = database.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
  const currentVersion = Number(versionRow?.user_version ?? 0);
  if (currentVersion >= CURRENT_SCHEMA_VERSION) return;

  const columnCache = new Map<string, Set<string>>();

  if (currentVersion < 1) {
    database.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL UNIQUE,
      website TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      company TEXT NOT NULL,
      company_id TEXT,
      location TEXT NOT NULL DEFAULT '',
      postal_code TEXT,
      salary TEXT,
      url TEXT,
      status TEXT NOT NULL DEFAULT 'wishlist',
      applied_date TEXT,
      deadline TEXT,
      follow_up_due TEXT,
      priority TEXT,
      job_description TEXT NOT NULL DEFAULT '',
      notes TEXT,
      match_score INTEGER,
      skills_gap TEXT,
      documents TEXT,
      star_flashcards TEXT,
      interview_questions TEXT,
      job_brief TEXT,
      salary_intel TEXT,
      auto_apply_status TEXT NOT NULL DEFAULT 'idle',
      auto_apply_logs TEXT,
      employer_review TEXT,
      fit_category TEXT,
      multi_agent_outputs TEXT,
      source TEXT,
      hiring_post INTEGER NOT NULL DEFAULT 0,
      origin TEXT NOT NULL DEFAULT 'manual',
      created_date TEXT NOT NULL,
      company_logo TEXT,
      screenshot_url TEXT,
      cloudinary_url TEXT,
      skip_reason TEXT,
      canonical_key TEXT,
      first_seen_at TEXT,
      last_seen_at TEXT,
      posted_at TEXT,
      closed_at TEXT,
      seniority TEXT,
      work_mode TEXT,
      employment_type TEXT,
      salary_min REAL,
      salary_max REAL,
      salary_currency TEXT,
      visa_signal TEXT,
      tech_tags TEXT,
      source_confidence REAL,
      sources_count INTEGER,
      ranking_breakdown TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT '',
      company TEXT NOT NULL DEFAULT '',
      company_id TEXT,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      linkedin TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'other',
      relationship TEXT NOT NULL DEFAULT 'other',
      notes TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'medium',
      last_contacted TEXT,
      company_ids TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS emails (
      id TEXT PRIMARY KEY,
      contact_id TEXT,
      job_id TEXT,
      direction TEXT NOT NULL DEFAULT 'sent',
      subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      sent_at TEXT NOT NULL,
      thread_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      read INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS interviews (
      id TEXT PRIMARY KEY,
      job_id TEXT,
      title TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'video',
      scheduled_at TEXT NOT NULL,
      duration_min INTEGER NOT NULL DEFAULT 45,
      location TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'scheduled',
      rating INTEGER,
      review TEXT,
      prep TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'custom',
      ref_id TEXT,
      due_at TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS usage_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL DEFAULT (datetime('now')),
      agent TEXT NOT NULL DEFAULT 'generate',
      kind TEXT NOT NULL DEFAULT 'completion',
      provider TEXT,
      model TEXT,
      status TEXT NOT NULL DEFAULT 'ok',
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      cost_est REAL NOT NULL DEFAULT 0,
      error TEXT
    );
    CREATE TABLE IF NOT EXISTS bg_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      attempts INTEGER NOT NULL DEFAULT 0,
      run_after TEXT NOT NULL DEFAULT (datetime('now')),
      locked_until TEXT,
      summary TEXT,
      error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      finished_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bg_jobs_pending ON bg_jobs(task) WHERE status IN ('queued', 'running');
    CREATE TABLE IF NOT EXISTS llm_cache (
      key TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      hits INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL DEFAULT 'note',
      content TEXT NOT NULL,
      job_id TEXT,
      source TEXT NOT NULL DEFAULT 'system',
      importance INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      run_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS memory_embeddings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      memory_id INTEGER NOT NULL,
      embedding TEXT NOT NULL DEFAULT '[]',
      model TEXT NOT NULL DEFAULT 'local',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS agent_state (
      agent TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (agent, key)
    );
    CREATE TABLE IF NOT EXISTS vault_docs (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'indexing',
      embed_model TEXT NOT NULL DEFAULT 'local',
      chunk_count INTEGER NOT NULL DEFAULT 0,
      label TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vault_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_id TEXT NOT NULL,
      idx INTEGER NOT NULL DEFAULT 0,
      content TEXT NOT NULL,
      tokens INTEGER NOT NULL DEFAULT 0,
      embedding TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS resume_docs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'resume',
      template_id TEXT NOT NULL DEFAULT 'classic-ats',
      tex TEXT NOT NULL DEFAULT '',
      content TEXT,
      source TEXT NOT NULL DEFAULT 'scratch',
      source_doc_id TEXT,
      target_job_id TEXT,
      auto_compile INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS resume_variants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      archetype TEXT NOT NULL,
      tag TEXT NOT NULL,
      template_id TEXT NOT NULL DEFAULT 'classic-ats',
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS questionnaires (
      id TEXT PRIMARY KEY,
      key TEXT NOT NULL UNIQUE,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS agent_checkpoints (
      thread_id TEXT NOT NULL,
      checkpoint_ns TEXT NOT NULL DEFAULT '',
      checkpoint_id TEXT NOT NULL,
      parent_checkpoint_id TEXT,
      type TEXT,
      checkpoint BLOB NOT NULL,
      metadata BLOB,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
    );
    CREATE TABLE IF NOT EXISTS agent_checkpoint_writes (
      thread_id TEXT NOT NULL,
      checkpoint_ns TEXT NOT NULL DEFAULT '',
      checkpoint_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      idx INTEGER NOT NULL,
      channel TEXT NOT NULL,
      type TEXT,
      value BLOB NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
    );
    CREATE TABLE IF NOT EXISTS agent_run_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id TEXT NOT NULL,
      job_id TEXT,
      agent_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      region TEXT,
      ats_score INTEGER,
      reasoning TEXT,
      findings TEXT,
      logs TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'info',
      link TEXT,
      read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_emails_job_id ON emails(job_id);
    CREATE INDEX IF NOT EXISTS idx_emails_contact_id ON emails(contact_id);
    CREATE INDEX IF NOT EXISTS idx_jobs_created_date ON jobs(created_date);
    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
    CREATE INDEX IF NOT EXISTS idx_interviews_job_id ON interviews(job_id);
    CREATE INDEX IF NOT EXISTS idx_interviews_scheduled ON interviews(scheduled_at);
    CREATE INDEX IF NOT EXISTS idx_reminders_ref_due ON reminders(ref_id, due_at);
    CREATE INDEX IF NOT EXISTS idx_vault_chunks_doc_id ON vault_chunks(doc_id);
    CREATE INDEX IF NOT EXISTS idx_memory_job_id ON memory(job_id);
    CREATE INDEX IF NOT EXISTS idx_usage_ts ON usage_log(ts);
    CREATE INDEX IF NOT EXISTS idx_agent_checkpoints_thread ON agent_checkpoints(thread_id);
    CREATE INDEX IF NOT EXISTS idx_agent_checkpoint_writes_thread ON agent_checkpoint_writes(thread_id);
    CREATE INDEX IF NOT EXISTS idx_agent_run_history_thread ON agent_run_history(thread_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);

    CREATE TABLE IF NOT EXISTS crawler_sources (
      id TEXT PRIMARY KEY,
      definition_json TEXT NOT NULL,
      origin TEXT NOT NULL DEFAULT 'builtin',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS crawler_source_state (
      source_id TEXT PRIMARY KEY,
      cursor TEXT,
      etag TEXT,
      last_modified TEXT,
      content_hash TEXT,
      last_success_at TEXT,
      last_attempt_at TEXT,
      next_run_at TEXT,
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      circuit_open_until TEXT,
      FOREIGN KEY (source_id) REFERENCES crawler_sources(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS crawler_runs (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      query_json TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      finished_at TEXT,
      fetched_count INTEGER NOT NULL DEFAULT 0,
      accepted_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      error_json TEXT
    );

    CREATE TABLE IF NOT EXISTS crawler_jobs_staging (
      run_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      external_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      normalized_hash TEXT,
      received_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (run_id, source_id, external_id)
    );

    CREATE TABLE IF NOT EXISTS job_source_edges (
      job_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      external_id TEXT NOT NULL,
      source_url TEXT NOT NULL DEFAULT '',
      first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      missing_successful_syncs INTEGER NOT NULL DEFAULT 0,
      closed_at TEXT,
      PRIMARY KEY (source_id, external_id),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS saved_searches (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'all',
      query_json TEXT NOT NULL,
      cadence_minutes INTEGER NOT NULL DEFAULT 180,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      next_run_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS discovery_queue (
      canonical_key TEXT PRIMARY KEY,
      source_id TEXT NOT NULL,
      external_id TEXT NOT NULL,
      run_id TEXT,
      first_run_id TEXT,
      payload_json TEXT NOT NULL,
      normalized_hash TEXT,
      match_score INTEGER,
      ranking_breakdown TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      saved_job_id TEXT,
      dismiss_reason TEXT,
      dismissed_at TEXT,
      seen_at TEXT,
      decided_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS enrichment_sources (
      id TEXT PRIMARY KEY,
      repo TEXT NOT NULL,
      commit_sha TEXT NOT NULL,
      license TEXT NOT NULL,
      purpose TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      checked_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS enrichment_items (
      source_id TEXT NOT NULL,
      item_key TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      provenance TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (source_id, item_key),
      FOREIGN KEY (source_id) REFERENCES enrichment_sources(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_crawler_runs_status ON crawler_runs(status);
    CREATE INDEX IF NOT EXISTS idx_job_source_edges_job_id ON job_source_edges(job_id);
    CREATE INDEX IF NOT EXISTS idx_job_source_edges_source ON job_source_edges(source_id);
    CREATE INDEX IF NOT EXISTS idx_saved_searches_next_run ON saved_searches(next_run_at);
    CREATE INDEX IF NOT EXISTS idx_enrichment_items_source ON enrichment_items(source_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_discovery_queue_source ON discovery_queue(source_id, external_id);
    CREATE INDEX IF NOT EXISTS idx_discovery_queue_status_score ON discovery_queue(status, match_score DESC);
  `);
  /* Idempotent column additions for databases created before a column existed */
  const addColumn = (table: string, column: string, ddl: string) => {
    assertAllowedSqlTable(table, "migration");
    let cols = columnCache.get(table);
    if (!cols) {
      cols = new Set(
        (database.prepare(`PRAGMA table_info(${table})`).all() as Record<string, unknown>[]).map((r) => String(r.name))
      );
      columnCache.set(table, cols);
    }
    if (!cols.has(column)) {
      database.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
      cols.add(column);
    }
  };
  addColumn("vault_docs", "label", "label TEXT NOT NULL DEFAULT ''");
  addColumn("jobs", "employer_review", "employer_review TEXT");
  addColumn("jobs", "fit_category", "fit_category TEXT");
  addColumn("jobs", "multi_agent_outputs", "multi_agent_outputs TEXT");
  addColumn("jobs", "source", "source TEXT");
  addColumn("jobs", "hiring_post", "hiring_post INTEGER NOT NULL DEFAULT 0");
  addColumn("jobs", "screenshot_url", "screenshot_url TEXT");
  addColumn("jobs", "cloudinary_url", "cloudinary_url TEXT");
  addColumn("jobs", "skip_reason", "skip_reason TEXT");
  addColumn("jobs", "postal_code", "postal_code TEXT");
  addColumn("memory", "expires_at", "expires_at TEXT");
  addColumn("memory", "run_id", "run_id TEXT");
  addColumn("jobs", "canonical_key", "canonical_key TEXT");
  addColumn("jobs", "first_seen_at", "first_seen_at TEXT");
  addColumn("jobs", "last_seen_at", "last_seen_at TEXT");
  addColumn("jobs", "posted_at", "posted_at TEXT");
  addColumn("jobs", "closed_at", "closed_at TEXT");
  addColumn("jobs", "seniority", "seniority TEXT");
  addColumn("jobs", "work_mode", "work_mode TEXT");
  addColumn("jobs", "employment_type", "employment_type TEXT");
  addColumn("jobs", "salary_min", "salary_min REAL");
  addColumn("jobs", "salary_max", "salary_max REAL");
  addColumn("jobs", "salary_currency", "salary_currency TEXT");
  addColumn("jobs", "visa_signal", "visa_signal TEXT");
  addColumn("jobs", "tech_tags", "tech_tags TEXT");
  addColumn("jobs", "source_confidence", "source_confidence REAL");
  addColumn("jobs", "sources_count", "sources_count INTEGER");
  addColumn("jobs", "ranking_breakdown", "ranking_breakdown TEXT");
  addColumn("jobs", "origin", "origin TEXT NOT NULL DEFAULT 'manual'");
  addColumn("jobs", "company_id", "company_id TEXT");
  addColumn("contacts", "company_id", "company_id TEXT");
  database.exec("CREATE INDEX IF NOT EXISTS idx_memory_expires_at ON memory(expires_at);");
  database.exec("CREATE INDEX IF NOT EXISTS idx_memory_embeddings_memory_id ON memory_embeddings(memory_id);");
  database.exec("CREATE INDEX IF NOT EXISTS idx_jobs_canonical_key ON jobs(canonical_key);");
  database.exec("CREATE INDEX IF NOT EXISTS idx_jobs_work_mode ON jobs(work_mode);");
  database.exec("CREATE INDEX IF NOT EXISTS idx_jobs_seniority ON jobs(seniority);");
  database.exec("CREATE INDEX IF NOT EXISTS idx_jobs_origin ON jobs(origin);");
  database.exec("CREATE INDEX IF NOT EXISTS idx_jobs_company_id ON jobs(company_id);");
  database.exec("CREATE INDEX IF NOT EXISTS idx_contacts_company_id ON contacts(company_id);");
  backfillCompanies(database);
  database.exec("PRAGMA user_version = 1;");
  }

  if (currentVersion < 2) {
    const ensureIndex = (table: string, indexName: string, columns: string[], expr: string) => {
      assertAllowedSqlTable(table, "migration");
      let cols = columnCache.get(table);
      if (!cols) {
        cols = new Set(
          (database.prepare(`PRAGMA table_info(${table})`).all() as Record<string, unknown>[]).map((r) => String(r.name))
        );
        columnCache.set(table, cols);
      }
      if (columns.every((c) => cols!.has(c))) {
        database.exec(`CREATE INDEX IF NOT EXISTS ${indexName} ON ${table}(${expr});`);
      }
    };
    ensureIndex("jobs", "idx_jobs_url", ["url"], "url");
    ensureIndex("jobs", "idx_jobs_applied_date", ["applied_date"], "applied_date");
    ensureIndex("jobs", "idx_jobs_follow_up_due", ["follow_up_due"], "follow_up_due");
    ensureIndex("jobs", "idx_jobs_company", ["company"], "company");
    ensureIndex("emails", "idx_emails_direction", ["direction"], "direction");
    ensureIndex("emails", "idx_emails_status", ["status"], "status");
    ensureIndex("agent_checkpoints", "idx_agent_checkpoints_lookup", ["thread_id", "checkpoint_ns", "created_at", "checkpoint_id"], "thread_id, checkpoint_ns, created_at DESC, checkpoint_id DESC");
    ensureIndex("memory_embeddings", "idx_memory_embeddings_model_mem", ["model", "memory_id"], "model, memory_id");
    ensureIndex("discovery_queue", "idx_discovery_queue_status_decided", ["status", "decided_at"], "status, decided_at");
    database.exec("PRAGMA user_version = 2;");
  }

  if (currentVersion < 3) {
    const hasVaultChunks = Boolean(
      database
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='vault_chunks'")
        .get()
    );
    if (hasVaultChunks) {
      database.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS vault_chunks_fts USING fts5(
          content,
          content='vault_chunks',
          content_rowid='id',
          tokenize='unicode61'
        );
        CREATE TRIGGER IF NOT EXISTS vault_chunks_ai AFTER INSERT ON vault_chunks BEGIN
          INSERT INTO vault_chunks_fts(rowid, content) VALUES (new.id, new.content);
        END;
        CREATE TRIGGER IF NOT EXISTS vault_chunks_ad AFTER DELETE ON vault_chunks BEGIN
          INSERT INTO vault_chunks_fts(vault_chunks_fts, rowid, content) VALUES ('delete', old.id, old.content);
        END;
        CREATE TRIGGER IF NOT EXISTS vault_chunks_au AFTER UPDATE ON vault_chunks BEGIN
          INSERT INTO vault_chunks_fts(vault_chunks_fts, rowid, content) VALUES ('delete', old.id, old.content);
          INSERT INTO vault_chunks_fts(rowid, content) VALUES (new.id, new.content);
        END;
        INSERT INTO vault_chunks_fts(vault_chunks_fts) VALUES ('rebuild');
      `);
    }
    database.exec("PRAGMA user_version = 3;");
  }
}

function backfillCompanies(database: DatabaseSync) {
  const unlinkedJobs = database
    .prepare("SELECT id, company FROM jobs WHERE company_id IS NULL AND TRIM(company) != '' ORDER BY created_date ASC, rowid ASC")
    .all() as Array<{ id: string; company: string }>;
  const unlinkedContacts = database
    .prepare("SELECT id, company FROM contacts WHERE company_id IS NULL AND TRIM(company) != '' ORDER BY created_at ASC, rowid ASC")
    .all() as Array<{ id: string; company: string }>;

  if (unlinkedJobs.length === 0 && unlinkedContacts.length === 0) return;

  const byNormalized = new Map<string, string>();
  const existing = database
    .prepare("SELECT id, normalized_name FROM companies")
    .all() as Array<{ id: string; normalized_name: string }>;
  for (const row of existing) {
    byNormalized.set(String(row.normalized_name), String(row.id));
  }

  const insertCompany = database.prepare(
    `INSERT OR IGNORE INTO companies (id, name, normalized_name, website, location, notes, created_at)
     VALUES (?, ?, ?, '', '', '', ?)`
  );
  const findCompanyId = database.prepare("SELECT id FROM companies WHERE normalized_name = ?");
  const linkJob = database.prepare("UPDATE jobs SET company_id = ? WHERE id = ?");
  const linkContact = database.prepare("UPDATE contacts SET company_id = ? WHERE id = ?");

  const ensureCompany = (rawName: string): string | null => {
    const trimmed = rawName.trim();
    const normalized = normalizeCompanyName(trimmed);
    if (!normalized) return null;
    let id = byNormalized.get(normalized);
    if (!id) {
      const candidateId = "co-" + crypto.randomUUID();
      insertCompany.run(candidateId, trimmed, normalized, new Date().toISOString());
      const row = findCompanyId.get(normalized) as { id: string } | undefined;
      id = row ? String(row.id) : candidateId;
      byNormalized.set(normalized, id);
    }
    return id;
  };

  database.exec("BEGIN IMMEDIATE");
  try {
    for (const row of unlinkedJobs) {
      const companyId = ensureCompany(String(row.company));
      if (companyId) linkJob.run(companyId, String(row.id));
    }
    for (const row of unlinkedContacts) {
      const companyId = ensureCompany(String(row.company));
      if (companyId) linkContact.run(companyId, String(row.id));
    }
    database.exec("COMMIT");
  } catch (err) {
    try {
      database.exec("ROLLBACK");
    } catch {
      /* already rolled back */
    }
    throw err;
  }
}
