import { describe, it, expect, beforeAll } from "vitest";
import { NextRequest } from "next/server";
import {
  getDb,
  companiesRepo,
  jobsRepo,
  contactsRepo,
  settingsRepo,
  exportAllData,
  importAllData,
  resetDatabase,
  bootstrapSeed,
  ALL_TABLES_IN_DELETION_ORDER,
} from "@/lib/db";
import { GET as EXPORT } from "@/app/api/data/export/route";
import { POST as IMPORT } from "@/app/api/data/import/route";
import { MASK_PREFIX, restoreRedactedSetting } from "@/lib/masking";

/** Tables that are deliberately not part of a backup: transient LangGraph run checkpoints and the crawl staging buffer. */
const TRANSIENT = new Set(["agent_checkpoints", "agent_checkpoint_writes", "crawler_jobs_staging", "meta"]);
/** Per-table columns the restore cannot reproduce (autoincrement ids, server-side stamps). */
const VOLATILE: Record<string, string[]> = {
  jobs: ["updated_at"],
  usage_log: ["id", "ts"],
  vault_chunks: ["id"],
  agent_run_history: ["id"],
  resume_variants: [],
};

function dump(): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  for (const table of ALL_TABLES_IN_DELETION_ORDER) {
    if (TRANSIENT.has(table)) continue;
    const drop = new Set(VOLATILE[table] ?? []);
    const rows = getDb().prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
    out[table] = rows
      .map((r) => {
        const entries = Object.entries(r).filter(([k]) => !drop.has(k));
        // jobToRow stores an empty log list as NULL; the bootstrap seed wrote '[]'. Same data.
        return JSON.stringify(Object.fromEntries(entries.map(([k, v]) => [k, k === "auto_apply_logs" && v === "[]" ? null : v]).sort(([a], [b]) => String(a).localeCompare(String(b)))));
      })
      .sort();
  }
  return out;
}

function seedEveryTable() {
  const db = getDb();
  const run = (sql: string, ...args: unknown[]) => db.prepare(sql).run(...(args as never[]));
  const rtCompany = companiesRepo.upsert({
    id: "co-rt-1",
    name: "Acme Corp",
    normalizedName: "acme",
    website: "https://acme.example",
    location: "Paris, France",
    notes: "Strong eng team",
    createdAt: "2026-02-01T00:00:00Z",
  });
  jobsRepo.upsert({
    id: "rt-job", title: "Backend Engineer", company: "Acme", location: "Remote", status: "applied",
    jobDescription: "d", autoApplyStatus: "idle", autoApplyLogs: [], createdDate: "2026-02-01",
    visaSignal: "explicit", techTags: ["TypeScript", "Go"], matchScore: 77,
  });
  run(`INSERT INTO contacts (id, name, company, company_id, created_at, updated_at) VALUES ('c1', 'Ada', 'Acme', ?, '2026-02-01', '2026-02-02')`, rtCompany.id);
  run(`INSERT INTO emails (id, contact_id, job_id, sent_at, subject) VALUES ('e1', 'c1', 'rt-job', '2026-02-03T10:00:00Z', 'Hi')`);
  run(`INSERT INTO interviews (id, job_id, title, scheduled_at, created_at, prep) VALUES ('i1', 'rt-job', 'Screen', '2026-03-01T09:00:00Z', '2026-02-01', '["a"]')`);
  run(`INSERT INTO reminders (id, ref_id, due_at, created_at) VALUES ('r1', 'rt-job', '2026-03-02', '2026-02-01')`);
  run(`INSERT INTO usage_log (ts, agent, status) VALUES ('2026-02-01 10:00:00', 'generate', 'ok')`);
  run(`INSERT INTO memory (id, kind, content, source, importance, created_at) VALUES (5, 'fact', 'remember', 'test', 2, '2026-02-01 10:00:00')`);
  run(`INSERT INTO memory_embeddings (id, memory_id, embedding, model, created_at) VALUES (3, 5, '[0.5,0.25]', 'local', '2026-02-01 10:00:00')`);
  run(`INSERT INTO agent_state (agent, key, value, updated_at) VALUES ('consolidator', 'fp:rt-job', '"abc"', '2026-02-01 10:00:00')`);
  run(`INSERT INTO vault_docs (id, filename, mime, size, status, chunk_count, label, created_at) VALUES ('v1', 'cv.txt', 'text/plain', 4, 'ready', 1, 'cv', '2026-02-01')`);
  run(`INSERT INTO vault_chunks (doc_id, idx, content, tokens, embedding) VALUES ('v1', 0, 'hello', 1, '[0.1]')`);
  run(`INSERT INTO resume_docs (id, name, created_at, updated_at) VALUES ('rd1', 'CV', '2026-02-01', '2026-02-02')`);
  run(
    `INSERT INTO resume_variants (id, name, archetype, tag, content, created_at, updated_at) VALUES ('rv1', 'Backend', 'backend', 'be', '{"header":{"name":"A"}}', '2026-02-01', '2026-02-02')`
  );
  run(`INSERT INTO questionnaires (id, key, question, answer, category, updated_at) VALUES ('q1', 'notice', 'Notice?', '2 weeks', 'availability', '2026-02-01')`);
  run(`INSERT INTO agent_run_history (thread_id, job_id, agent_name, status, created_at) VALUES ('t1', 'rt-job', 'atsAudit', 'done', '2026-02-01 10:00:00')`);
  run(`INSERT INTO notifications (id, title, message, read, created_at) VALUES ('n1', 'T', 'M', 1, '2026-02-01 10:00:00')`);
  run(`INSERT INTO crawler_sources (id, definition_json, origin, enabled, created_at, updated_at) VALUES ('s1', '{"id":"s1"}', 'custom', 0, '2026-02-01', '2026-02-02')`);
  run(`INSERT INTO crawler_source_state (source_id, cursor, consecutive_failures) VALUES ('s1', 'cur', 2)`);
  run(
    `INSERT INTO crawler_runs (id, channel, status, started_at, finished_at, fetched_count, accepted_count, duplicate_count, error_json) VALUES ('run1', 'all', 'partial', '2026-02-01T10:00:00Z', '2026-02-01T10:05:00Z', 10, 6, 4, '[{"sourceId":"s1","error":"x","recoverable":true}]')`
  );
  run(
    `INSERT INTO saved_searches (id, name, channel, query_json, cadence_minutes, enabled, last_run_at, next_run_at, created_at, updated_at) VALUES ('ss1', 'Berlin ML', 'all', '{"q":"ml"}', 60, 0, '2026-02-01T10:00:00Z', '2026-02-01T11:00:00Z', '2026-02-01T09:00:00Z', '2026-02-01T10:00:00Z')`
  );
  run(`INSERT INTO enrichment_sources (id, repo, commit_sha, license, purpose, enabled, checked_at) VALUES ('en1', 'r', 'sha', 'MIT', 'p', 1, '2026-02-01')`);
  run(`INSERT INTO enrichment_items (source_id, item_key, payload_json, provenance, updated_at) VALUES ('en1', 'k', '{"a":1}', 'README', '2026-02-01')`);
  run(
    `INSERT INTO job_source_edges (job_id, source_id, external_id, source_url, first_seen_at, last_seen_at, missing_successful_syncs, closed_at) VALUES ('rt-job', 's1', 'x1', 'https://x', '2026-02-01', '2026-02-02', 1, NULL)`
  );
  run(
    `INSERT INTO discovery_queue (canonical_key, source_id, external_id, payload_json, status, created_at, updated_at) VALUES ('ck1', 's1', 'x2', '{"id":"q"}', 'new', '2026-02-01', '2026-02-01')`
  );
  settingsRepo.set("profile", JSON.stringify({ name: "Jane" }));
  settingsRepo.set("llm_providers", JSON.stringify([{ id: "p1", apiKey: "sk-real-key-1234", enabled: true }]));
  settingsRepo.set("cloudinary_settings", JSON.stringify({ cloudName: "demo", apiKey: "cloud-key-1234", apiSecret: "cloud-secret-1234" }));
  settingsRepo.set("gmail_oauth", JSON.stringify({ email: "a@example.test", accessToken: "at-1234567", refreshToken: "rt-1234567", expiry: 99 }));
  settingsRepo.set("crawler_connector_keys", JSON.stringify({ adzuna_key: "adzuna-secret-1234" }));
}

beforeAll(() => {
  bootstrapSeed();
});

describe("backup round trip", () => {
  it("export -> reset -> import reproduces every backed-up table exactly", () => {
    resetDatabase();
    seedEveryTable();
    const before = dump();
    for (const [table, rows] of Object.entries(before)) {
      if (!["settings", "jobs"].includes(table) && table !== "meta") {
        expect(rows.length, `seed must populate ${table}`).toBeGreaterThan(0);
      }
    }
    const snapshot = JSON.parse(JSON.stringify(exportAllData()));

    resetDatabase();
    expect(dump().resume_variants).toEqual([]);
    expect(dump().questionnaires).toEqual([]);
    expect(dump().agent_state).toEqual([]);

    importAllData(snapshot);
    const after = dump();
    expect(Object.keys(after).filter((t) => JSON.stringify(after[t]) !== JSON.stringify(before[t]))).toEqual([]);
    expect(after).toEqual(before);

    const job = jobsRepo.get("rt-job");
    expect(job?.visaSignal).toBe("explicit");
    expect(job?.techTags).toEqual(["TypeScript", "Go"]);
    expect(job?.companyId).toBe("co-rt-1");

    const company = companiesRepo.get("co-rt-1");
    expect(company).toMatchObject({
      id: "co-rt-1",
      name: "Acme Corp",
      normalizedName: "acme",
      website: "https://acme.example",
      location: "Paris, France",
      notes: "Strong eng team",
    });
    expect(contactsRepo.get("c1")?.companyId).toBe("co-rt-1");
  });
});

describe("importing a redacted backup never overwrites a real secret", () => {
  async function importRedacted() {
    const res = await EXPORT(new NextRequest("http://localhost/api/data/export"));
    const payload = await res.json();
    expect(JSON.stringify(payload.data.settings)).toContain(MASK_PREFIX);
    const imp = await IMPORT(
      new NextRequest("http://localhost/api/data/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
    );
    expect(imp.status).toBe(200);
  }

  it("keeps stored LLM, mail, cloudinary, gmail and connector secrets", async () => {
    resetDatabase();
    seedEveryTable();
    settingsRepo.set("mail_settings", JSON.stringify({ imapHost: "h", imapPass: "imap-pass-1234", smtpPass: "smtp-pass-1234" }));
    const before = settingsRepo.all();

    await importRedacted();

    const after = settingsRepo.all();
    for (const key of ["llm_providers", "mail_settings", "cloudinary_settings", "gmail_oauth", "crawler_connector_keys"]) {
      expect(after[key], key).toBe(before[key]);
    }
    expect(Object.values(after).some((v) => v.includes(MASK_PREFIX))).toBe(false);
  });

  it("leaves a secret unset instead of storing a mask when none exists", () => {
    const masked = `${MASK_PREFIX}1234`;
    expect(restoreRedactedSetting("gmail_oauth", JSON.stringify({ connected: true, email: "a@b", expiry: 1 }), undefined)).toBeNull();
    expect(JSON.parse(restoreRedactedSetting("cloudinary_settings", JSON.stringify({ cloudName: "demo", apiKey: masked, apiSecret: masked }), undefined)!)).toEqual({
      cloudName: "demo",
      apiKey: "",
      apiSecret: "",
    });
    expect(JSON.parse(restoreRedactedSetting("crawler_connector_keys", JSON.stringify({ a: masked, b: "plain" }), undefined)!)).toEqual({ b: "plain" });
  });
});
