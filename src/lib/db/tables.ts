export const ALL_TABLES_IN_DELETION_ORDER = [
  "job_source_edges",
  "discovery_queue",
  "crawler_jobs_staging",
  "crawler_source_state",
  "crawler_sources",
  "crawler_runs",
  "saved_searches",
  "enrichment_items",
  "enrichment_sources",
  "reminders",
  "interviews",
  "emails",
  "contacts",
  "resume_docs",
  "resume_variants",
  "questionnaires",
  "agent_checkpoint_writes",
  "agent_checkpoints",
  "agent_run_history",
  "memory_embeddings",
  "memory",
  "vault_chunks",
  "vault_docs",
  "jobs",
  "companies",
  "agent_state",
  "usage_log",
  "notifications",
  "settings",
  "meta",
] as const;

const ALLOWED_MIGRATION_TABLES: ReadonlySet<string> = new Set(ALL_TABLES_IN_DELETION_ORDER);

export function assertAllowedSqlTable(table: string, operation: string): void {
  if (!ALLOWED_MIGRATION_TABLES.has(table)) {
    throw new Error(`Disallowed SQL table for ${operation}: ${table}`);
  }
}
