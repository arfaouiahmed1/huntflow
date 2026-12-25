import { describe, it, expect, beforeEach } from "vitest";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import {
  getDb,
  closeDb,
  companiesRepo,
  jobsRepo,
  remindersRepo,
  discoveryQueueRepo,
  crawlerRunsRepo,
  usageRepo,
  agentRunHistoryRepo,
  memoryRepo,
  questionnaireRepo,
  exportAllData,
  importAllData,
  resetDatabase,
} from "@/lib/db";
import {
  recordCareerOutcome,
  listCareerOutcomes,
} from "@/lib/agents/episodicMemory";
import {
  setCompanyResearchCache,
  getCompanyResearchFromCache,
} from "@/lib/agents/companyIntelCache";
import { POST as POST_IMPORT } from "@/app/api/data/import/route";
import { POST as POST_DECIDE } from "@/app/api/discovery/decide/route";
import { DELETE as DELETE_QUESTIONNAIRE } from "@/app/api/questionnaire/route";
import { CURRENT_SCHEMA_VERSION } from "@/lib/db/migrations";

describe("Phase 1 persistence integrity", () => {
  beforeEach(() => {
    resetDatabase();
  });

  it("uses PRAGMA user_version = 2 and does not resurrect deleted companies on restart", () => {
    const versionRow = getDb().prepare("PRAGMA user_version").get() as { user_version: number };
    expect(Number(versionRow.user_version)).toBe(CURRENT_SCHEMA_VERSION);

    const co = companiesRepo.findOrCreateByName("DeleteMe Corp")!;
    jobsRepo.upsert({
      id: "job-del-co",
      title: "Staff Engineer",
      company: "DeleteMe Corp",
      companyId: co.id,
      location: "Remote",
      status: "wishlist",
      jobDescription: "desc",
      autoApplyStatus: "idle",
      autoApplyLogs: [],
      createdDate: "2026-12-01",
    });

    companiesRepo.remove(co.id);
    expect(companiesRepo.get(co.id)).toBeNull();
    expect(jobsRepo.get("job-del-co")?.companyId).toBeUndefined();

    // Simulate server restart.
    closeDb();
    expect(companiesRepo.getByNormalizedName(co.normalizedName)).toBeNull();
    expect(jobsRepo.get("job-del-co")?.companyId).toBeUndefined();
  });

  it("exports and restores >250 discovery_queue rows without 200-row truncation", () => {
    for (let i = 0; i < 255; i++) {
      discoveryQueueRepo.upsert({
        canonicalKey: `ck-scale-${i}`,
        sourceId: "greenhouse",
        externalId: `ext-${i}`,
        payload: {
          id: `q-job-${i}`,
          title: `Role ${i}`,
          company: `Company ${i}`,
          location: "Remote",
          status: "wishlist",
          jobDescription: "desc",
          createdDate: "2026-12-01",
        },
        matchScore: i % 100,
      });
    }
    const snapshot = JSON.parse(JSON.stringify(exportAllData()));
    expect(snapshot.discoveryQueue.length).toBe(255);

    resetDatabase();
    const res = importAllData(snapshot);
    expect(res.counts.discoveryQueue).toBe(255);
    expect(discoveryQueueRepo.listAll().length).toBe(255);
  });

  it("preserves crawler_runs.query_json, usage_log.ts, and agent_run_history.ats_score === 0", () => {
    crawlerRunsRepo.restore({
      runId: "run-query-1",
      channel: "ats",
      status: "completed",
      startedAt: "2026-08-01T10:00:00Z",
      finishedAt: "2026-08-01T10:01:00Z",
      plannedSources: 1,
      fetchedCount: 5,
      acceptedCount: 3,
      duplicateCount: 2,
      queryJson: '{"keyword":"rust"}',
    });
    usageRepo.log({
      ts: "2026-05-01 12:34:56",
      agent: "pitch",
      kind: "completion",
      status: "ok",
      promptTokens: 100,
      completionTokens: 50,
      latencyMs: 250,
      costEst: 0.001,
    });
    agentRunHistoryRepo.log({
      threadId: "t-zero-ats",
      agentName: "atsAudit",
      status: "done",
      atsScore: 0,
    });

    const snapshot = JSON.parse(JSON.stringify(exportAllData()));
    expect(snapshot.crawlerRuns.find((r: { runId: string }) => r.runId === "run-query-1")?.queryJson).toBe(
      '{"keyword":"rust"}'
    );
    expect(snapshot.usage.find((u: { ts?: string }) => u.ts === "2026-05-01 12:34:56")).toBeTruthy();
    expect(agentRunHistoryRepo.listByThread("t-zero-ats")[0].atsScore).toBe(0);

    resetDatabase();
    importAllData(snapshot);
    expect(crawlerRunsRepo.get("run-query-1")?.queryJson).toBe('{"keyword":"rust"}');
    expect(usageRepo.all(10).some((u) => u.ts === "2026-05-01 12:34:56")).toBe(true);
    expect(agentRunHistoryRepo.listByThread("t-zero-ats")[0].atsScore).toBe(0);
  });

  it("rejects unsupported backup formats and invalid entities without wiping DB, and invalidates caches on reset", async () => {
    jobsRepo.upsert({
      id: "keep-me-job",
      title: "Important Role",
      company: "KeepCo",
      location: "Remote",
      status: "applied",
      jobDescription: "desc",
      autoApplyStatus: "idle",
      autoApplyLogs: [],
      createdDate: "2026-12-01",
    });

    const badFormat = await POST_IMPORT(
      new NextRequest("http://localhost/api/data/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ app: "huntflow", format: 2, data: { jobs: [] } }),
      })
    );
    expect(badFormat.status).toBe(400);
    expect(jobsRepo.get("keep-me-job")).not.toBeNull();

    const badJob = await POST_IMPORT(
      new NextRequest("http://localhost/api/data/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ app: "huntflow", format: 1, data: { jobs: [{ id: "bad", status: "not_a_status" }] } }),
      })
    );
    expect(badJob.status).toBe(400);
    expect(jobsRepo.get("keep-me-job")).not.toBeNull();

    // Populate in-memory caches and verify resetDatabase clears them.
    recordCareerOutcome({
      company: "CacheCo",
      role: "Engineer",
      stage: "applied",
      keyStrengthsUsed: ["TS"],
      keyGapsIdentified: [],
      date: "2026-12-01",
    });
    setCompanyResearchCache("cacheco", { summary: "stale" });
    expect(listCareerOutcomes().length).toBeGreaterThan(0);
    expect(getCompanyResearchFromCache("cacheco")).not.toBeNull();

    resetDatabase();
    expect(listCareerOutcomes().length).toBe(0);
    expect(getCompanyResearchFromCache("cacheco")).toBeNull();
  });

  it("never hijacks an unrelated tracker job when promoting a colliding payload id", async () => {
    jobsRepo.upsert({
      id: "shared-id-1",
      title: "Unrelated Offer",
      company: "OriginalCo",
      location: "Paris",
      status: "offer",
      jobDescription: "Original",
      autoApplyStatus: "idle",
      autoApplyLogs: [],
      createdDate: "2026-12-01",
      canonicalKey: "ck-original",
    });
    discoveryQueueRepo.upsert({
      canonicalKey: "ck-crawled-new",
      sourceId: "lever",
      externalId: "ext-999",
      payload: {
        id: "shared-id-1",
        title: "Crawled Backend Role",
        company: "OtherCo",
        location: "Berlin",
        url: "https://jobs.lever.co/otherco/999",
        canonicalKey: "ck-crawled-new",
        jobDescription: "Crawled",
        status: "wishlist",
        createdDate: "2026-12-02",
        autoApplyStatus: "idle",
        autoApplyLogs: [],
      },
    });

    const res = await POST_DECIDE(
      new NextRequest("http://localhost/api/discovery/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ canonicalKey: "ck-crawled-new", outcome: "saved" }),
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.job.id).not.toBe("shared-id-1");
    expect(jobsRepo.get("shared-id-1")?.company).toBe("OriginalCo");
    expect(jobsRepo.get("shared-id-1")?.status).toBe("offer");
    expect(jobsRepo.get(body.job.id)?.company).toBe("OtherCo");
  });

  it("deletes questionnaire items by id and returns 404 when missing", async () => {
    questionnaireRepo.upsert({
      id: "q_custom_id_123",
      key: "work_auth_us",
      question: "Authorized in US?",
      answer: "Yes",
      category: "work_authorization",
    });
    const first = await DELETE_QUESTIONNAIRE(
      new NextRequest("http://localhost/api/questionnaire?id=q_custom_id_123", { method: "DELETE" })
    );
    expect(first.status).toBe(200);

    const second = await DELETE_QUESTIONNAIRE(
      new NextRequest("http://localhost/api/questionnaire?id=q_custom_id_123", { method: "DELETE" })
    );
    expect(second.status).toBe(404);
  });

  it("updates companyId when job company changes and preserves non-job reminders on removeAll", () => {
    const oldCo = companiesRepo.findOrCreateByName("OldCo")!;
    jobsRepo.upsert({
      id: "j-rename",
      title: "Engineer",
      company: "OldCo",
      companyId: oldCo.id,
      location: "Remote",
      status: "wishlist",
      jobDescription: "",
      autoApplyStatus: "idle",
      autoApplyLogs: [],
      createdDate: "2026-12-01",
    });
    jobsRepo.upsert({
      id: "j-rename",
      title: "Engineer",
      company: "NewCo",
      companyId: oldCo.id,
      location: "Remote",
      status: "wishlist",
      jobDescription: "",
      autoApplyStatus: "idle",
      autoApplyLogs: [],
      createdDate: "2026-12-01",
    });
    const renamed = jobsRepo.get("j-rename");
    expect(renamed?.companyId).not.toBe(oldCo.id);
    expect(companiesRepo.get(renamed!.companyId!)?.name).toBe("NewCo");

    remindersRepo.upsert({
      id: "rem-job",
      kind: "follow_up",
      refId: "j-rename",
      note: "Follow up job",
      dueAt: "2026-12-10",
      done: false,
      createdAt: "2026-12-01",
    });
    remindersRepo.upsert({
      id: "rem-custom",
      kind: "custom",
      refId: "contact-123",
      note: "Call mentor",
      dueAt: "2026-12-11",
      done: false,
      createdAt: "2026-12-01",
    });
    jobsRepo.removeAll();
    expect(remindersRepo.get("rem-job")).toBeNull();
    expect(remindersRepo.get("rem-custom")).not.toBeNull();
  });

  it("partitions memoryRepo.prune so short-term churn cannot evict permanent high-importance memories", () => {
    const permanent = memoryRepo.add({
      kind: "decision",
      content: "Never accept onsite-only roles below 150k",
      source: "user",
      importance: 5,
    });
    for (let i = 0; i < 15; i++) {
      memoryRepo.addWithTTL(
        { kind: "insight", content: `short noise ${i}`, source: "agent", importance: 1, runId: `run-${i}` },
        7
      );
    }
    memoryRepo.prune(5);
    const kept = memoryRepo.list({ limit: 50 });
    expect(kept.some((m) => m.id === permanent.id)).toBe(true);
    expect(kept.length).toBe(5);
  });

  it("handles concurrent multi-process WAL writes via BEGIN IMMEDIATE + busy_timeout", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "huntflow-mp-wal-"));
    const dbFile = path.join(tmpDir, "concurrent.db");
    const script = `
      const { DatabaseSync } = require("node:sqlite");
      const dbPath = process.argv[1];
      const tag = process.argv[2];
      const db = new DatabaseSync(dbPath);
      db.exec("PRAGMA busy_timeout = 5000;");
      db.exec("PRAGMA journal_mode = WAL;");
      db.exec("CREATE TABLE IF NOT EXISTS t (id TEXT PRIMARY KEY, n INTEGER);");
      for (let i = 0; i < 20; i++) {
        db.exec("BEGIN IMMEDIATE");
        db.prepare("SELECT COUNT(*) FROM t").get();
        db.prepare("INSERT INTO t (id, n) VALUES (?, ?)").run(tag + "-" + i, i);
        db.exec("COMMIT");
      }
      db.close();
    `;
    const runWorker = (tag: string) =>
      new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, ["-e", script, dbFile, tag], { stdio: "pipe" });
        let stderr = "";
        child.stderr.on("data", (d) => (stderr += String(d)));
        child.on("close", (code) => {
          if (code === 0) resolve();
          else reject(new Error(`Worker ${tag} exited ${code}: ${stderr}`));
        });
      });

    try {
      await Promise.all([runWorker("A"), runWorker("B")]);
      const { DatabaseSync } = await import("node:sqlite");
      const check = new DatabaseSync(dbFile, { readOnly: true });
      const row = check.prepare("SELECT COUNT(*) AS n FROM t").get() as { n: number };
      check.close();
      expect(Number(row.n)).toBe(40);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
