import type { Company, Contact, EmailMessage, InterviewEvent, JobApplication, NotificationItem, Reminder, ResumeDoc, ResumeVariant } from "@/types";
import type { SourceDefinition, SourceSyncState, CrawlerRunSummary, SavedSearchRecord, EnrichmentSourceRecord, EnrichmentItemRecord, JobSourceEdge, DiscoveryQueueItem } from "../crawler/contracts";
import { getDb, withTransaction } from "./connection";
import { migrate } from "./migrations";
import { companiesRepo } from "./companies";
import { jobsRepo } from "./jobs";
import { crawlerSourcesRepo, crawlerSourceStateRepo, crawlerRunsRepo, jobSourceEdgesRepo } from "./crawler";
import { discoveryQueueRepo, savedSearchesRepo, enrichmentSourcesRepo, enrichmentItemsRepo } from "./discovery";
import { contactsRepo, emailsRepo } from "./contacts";
import { interviewsRepo, remindersRepo } from "./interviews";
import { settingsRepo, metaRepo, usageRepo } from "./settings";
import type { UsageEntry } from "./settings";
import { memoryRepo, memoryEmbeddingsRepo, agentStateRepo, agentRunHistoryRepo } from "./agent";
import type { MemoryEntry, MemoryEmbedding, AgentState, AgentRunHistoryEntry } from "./agent";
import { vaultRepo } from "./vault";
import type { VaultDoc, VaultChunk } from "./vault";
import { resumeRepo, resumeVariantsRepo, questionnaireRepo } from "./resume";
import type { QuestionnaireItem } from "./resume";
import { ALL_TABLES_IN_DELETION_ORDER, assertAllowedSqlTable } from "./tables";
import { bootstrapSeed, markSeeded } from "./seed";
import { notificationsRepo } from "./notifications";
import { isPreservedOnResetSettingKey } from "../masking";
import { AppError } from "../errors";
import { resetEpisodicMemoryCache } from "../agents/episodicMemory";
import { resetCompanyIntelCache } from "../agents/companyIntelCache";

export function resetDatabase() {
  const database = getDb();
  migrate(database);
  withTransaction(() => {
    for (const table of ALL_TABLES_IN_DELETION_ORDER) {
      assertAllowedSqlTable(table, "reset");
      if (table === "settings") {
        // Keep allowlisted credential and connection rows; use the shared predicate
        // so JS and SQL matching rules cannot drift (e.g. underscore in LIKE).
        const rows = database.prepare("SELECT key FROM settings").all() as { key: string }[];
        const deleteStmt = database.prepare("DELETE FROM settings WHERE key = ?");
        for (const row of rows) {
          if (!isPreservedOnResetSettingKey(row.key)) deleteStmt.run(row.key);
        }
      } else {
        database.exec(`DELETE FROM ${table};`);
      }
    }
    // Cached answers can quote the profile, so a reset drops them; backups never carry them.
    database.exec("DELETE FROM llm_cache; DELETE FROM bg_jobs;");
    metaRepo.set("seed_version", "");
    bootstrapSeed();
  });
  resetEpisodicMemoryCache();
  resetCompanyIntelCache();
}

// ---------------------------------------------------------------------------
// Backup / restore
// ---------------------------------------------------------------------------
export interface BackupData {
  companies?: Company[];
  jobs: JobApplication[];
  contacts: Contact[];
  emails: EmailMessage[];
  interviews: InterviewEvent[];
  reminders: Reminder[];
  memories: MemoryEntry[];
  vault: { docs: VaultDoc[]; chunks: VaultChunk[] };
  settings: Record<string, string>;
  usage: UsageEntry[];
  resumeDocs?: ResumeDoc[];
  notifications?: NotificationItem[];
  agentRunHistory?: AgentRunHistoryEntry[];
  memoryEmbeddings?: MemoryEmbedding[];
  crawlerSources?: Array<{ id: string; definition: SourceDefinition; origin: string; enabled: boolean; createdAt?: string; updatedAt?: string }>;
  crawlerSourceState?: SourceSyncState[];
  crawlerRuns?: CrawlerRunSummary[];
  savedSearches?: SavedSearchRecord[];
  enrichmentSources?: EnrichmentSourceRecord[];
  enrichmentItems?: EnrichmentItemRecord[];
  jobSourceEdges?: JobSourceEdge[];
  discoveryQueue?: DiscoveryQueueItem[];
  resumeVariants?: ResumeVariant[];
  questionnaires?: QuestionnaireItem[];
  agentState?: AgentState[];
}

export function exportAllData(): BackupData {
  return {
    companies: companiesRepo.list(),
    jobs: jobsRepo.list(),
    contacts: contactsRepo.list(),
    emails: emailsRepo.list(),
    interviews: interviewsRepo.list(),
    reminders: remindersRepo.list(),
    memories: memoryRepo.list({ limit: 100000 }),
    vault: { docs: vaultRepo.listDocs(), chunks: vaultRepo.allChunks(100000) },
    settings: settingsRepo.all(),
    usage: usageRepo.all(100000),
    resumeDocs: resumeRepo.list(),
    notifications: notificationsRepo.list(100000),
    agentRunHistory: agentRunHistoryRepo.listRecent(100000),
    memoryEmbeddings: memoryEmbeddingsRepo.list(100000),
    crawlerSources: crawlerSourcesRepo.list().map((s) => ({ id: s.id, definition: s.definition, origin: s.origin, enabled: s.enabled, createdAt: s.createdAt, updatedAt: s.updatedAt })),
    crawlerSourceState: crawlerSourceStateRepo.list(),
    crawlerRuns: crawlerRunsRepo.listRecent(100000),
    savedSearches: savedSearchesRepo.list(),
    enrichmentSources: enrichmentSourcesRepo.list(),
    enrichmentItems: enrichmentItemsRepo.listAll(100000),
    jobSourceEdges: jobSourceEdgesRepo.listAll(100000),
    discoveryQueue: discoveryQueueRepo.listAll({ statuses: ["new", "seen", "saved", "dismissed"] }),
    resumeVariants: resumeVariantsRepo.list(),
    questionnaires: questionnaireRepo.list(),
    agentState: agentStateRepo.listAll(),
  };
}

/** Wipe every collection and restore the snapshot inside a single transaction. */
export function importAllData(data: BackupData): { counts: Record<string, number> } {
  withTransaction((db) => {
    for (const table of ALL_TABLES_IN_DELETION_ORDER) {
      assertAllowedSqlTable(table, "restore");
      db.exec(`DELETE FROM ${table};`);
    }

    for (const company of data.companies ?? []) companiesRepo.upsert(company);
    for (const job of data.jobs ?? []) jobsRepo.upsert(job);
    for (const contact of data.contacts ?? []) contactsRepo.upsert(contact);
    for (const email of data.emails ?? []) emailsRepo.upsert(email);
    for (const interview of data.interviews ?? []) interviewsRepo.upsert(interview);
    for (const reminder of data.reminders ?? []) remindersRepo.upsert(reminder);

    const memWithIdStmt = db.prepare(
      `INSERT INTO memory (id, kind, content, job_id, source, importance, expires_at, run_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const memNoIdStmt = db.prepare(
      `INSERT INTO memory (kind, content, job_id, source, importance, expires_at, run_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const memory of data.memories ?? []) {
      if (memory.id != null) {
        memWithIdStmt.run(
          memory.id,
          memory.kind,
          memory.content,
          memory.jobId ?? null,
          memory.source,
          memory.importance,
          memory.expiresAt ?? null,
          memory.runId ?? null,
          memory.createdAt ?? new Date().toISOString()
        );
      } else {
        memNoIdStmt.run(
          memory.kind,
          memory.content,
          memory.jobId ?? null,
          memory.source,
          memory.importance,
          memory.expiresAt ?? null,
          memory.runId ?? null,
          memory.createdAt ?? new Date().toISOString()
        );
      }
    }

    const embStmt = db.prepare(
      "INSERT INTO memory_embeddings (id, memory_id, embedding, model, created_at) VALUES (?, ?, ?, ?, ?)"
    );
    for (const emb of data.memoryEmbeddings ?? []) {
      const dbEmb = emb as MemoryEmbedding;
      const serialized = typeof dbEmb.embedding === "string" ? dbEmb.embedding : JSON.stringify(dbEmb.embedding);
      embStmt.run(
        dbEmb.id ?? null,
        dbEmb.memoryId,
        serialized,
        dbEmb.model ?? "local",
        dbEmb.createdAt ?? new Date().toISOString()
      );
    }

    for (const doc of data.vault?.docs ?? []) vaultRepo.upsertDoc(doc);
    const chunkStmt = db.prepare(
      "INSERT INTO vault_chunks (doc_id, idx, content, tokens, embedding) VALUES (?, ?, ?, ?, ?)"
    );
    for (const chunk of data.vault?.chunks ?? []) {
      const serialized = typeof chunk.embedding === "string" ? chunk.embedding : JSON.stringify(chunk.embedding);
      chunkStmt.run(chunk.docId, chunk.idx, chunk.content, chunk.tokens, serialized);
    }
    for (const r of data.resumeDocs ?? []) resumeRepo.upsert(r);

    const notifStmt = db.prepare(
      `INSERT INTO notifications (id, title, message, kind, link, read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const n of data.notifications ?? []) {
      notifStmt.run(
        n.id,
        n.title,
        n.message,
        n.kind ?? "info",
        n.link ?? null,
        n.read ? 1 : 0,
        n.createdAt ?? new Date().toISOString()
      );
    }

    const runStmt = db.prepare(
      `INSERT INTO agent_run_history (thread_id, job_id, agent_name, status, region, ats_score, reasoning, findings, logs, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const run of data.agentRunHistory ?? []) {
      runStmt.run(
        run.threadId,
        run.jobId ?? null,
        run.agentName,
        run.status,
        run.region ?? null,
        run.atsScore ?? null,
        run.reasoning ?? null,
        run.findings ?? null,
        run.logs ?? null,
        run.createdAt ?? new Date().toISOString()
      );
    }

    for (const [key, value] of Object.entries(data.settings ?? {})) settingsRepo.set(key, value);
    for (const entry of data.usage ?? []) usageRepo.log(entry);
    for (const cs of data.crawlerSources ?? []) crawlerSourcesRepo.upsert(cs.id, cs.definition, cs.origin, cs.enabled, cs.createdAt && cs.updatedAt ? { createdAt: cs.createdAt, updatedAt: cs.updatedAt } : undefined);
    for (const css of data.crawlerSourceState ?? []) crawlerSourceStateRepo.upsert(css);
    for (const cr of data.crawlerRuns ?? []) crawlerRunsRepo.restore(cr);
    for (const ss of data.savedSearches ?? []) savedSearchesRepo.restore(ss);
    for (const es of data.enrichmentSources ?? []) enrichmentSourcesRepo.upsert(es);
    for (const ei of data.enrichmentItems ?? []) {
      let payload: unknown = {};
      if (ei.payloadJson) {
        try {
          payload = JSON.parse(ei.payloadJson);
        } catch {
          throw new AppError(`Invalid JSON in enrichment item ${ei.sourceId}/${ei.itemKey}.`, "BAD_BODY", 400);
        }
      }
      enrichmentItemsRepo.upsert({ sourceId: ei.sourceId, itemKey: ei.itemKey, payload, provenance: ei.provenance, updatedAt: ei.updatedAt });
    }
    for (const jse of data.jobSourceEdges ?? []) jobSourceEdgesRepo.upsertEdge({ ...jse, jobId: jse.jobId! });
    for (const item of data.discoveryQueue ?? []) discoveryQueueRepo.restore(item);
    for (const v of data.resumeVariants ?? []) resumeVariantsRepo.upsert(v);
    for (const q of data.questionnaires ?? []) questionnaireRepo.restore(q);
    for (const st of data.agentState ?? []) agentStateRepo.restore(st);
    markSeeded();
  });

  resetEpisodicMemoryCache();
  resetCompanyIntelCache();

  return {
    counts: {
      companies: data.companies?.length ?? 0,
      jobs: data.jobs?.length ?? 0,
      contacts: data.contacts?.length ?? 0,
      emails: data.emails?.length ?? 0,
      interviews: data.interviews?.length ?? 0,
      reminders: data.reminders?.length ?? 0,
      memories: data.memories?.length ?? 0,
      vaultDocs: data.vault?.docs?.length ?? 0,
      vaultChunks: data.vault?.chunks?.length ?? 0,
      usage: data.usage?.length ?? 0,
      resumeDocs: data.resumeDocs?.length ?? 0,
      notifications: data.notifications?.length ?? 0,
      agentRunHistory: data.agentRunHistory?.length ?? 0,
      memoryEmbeddings: data.memoryEmbeddings?.length ?? 0,
      resumeVariants: data.resumeVariants?.length ?? 0,
      questionnaires: data.questionnaires?.length ?? 0,
      crawlerSources: data.crawlerSources?.length ?? 0,
      crawlerSourceState: data.crawlerSourceState?.length ?? 0,
      crawlerRuns: data.crawlerRuns?.length ?? 0,
      savedSearches: data.savedSearches?.length ?? 0,
      enrichmentSources: data.enrichmentSources?.length ?? 0,
      enrichmentItems: data.enrichmentItems?.length ?? 0,
      jobSourceEdges: data.jobSourceEdges?.length ?? 0,
      discoveryQueue: data.discoveryQueue?.length ?? 0,
      agentState: data.agentState?.length ?? 0,
    },
  };
}
