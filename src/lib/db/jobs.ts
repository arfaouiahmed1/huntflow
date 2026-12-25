import type { JobApplication } from "@/types";
import { companiesRepo } from "./companies";
import { getDb, withTransaction } from "./connection";
import { JOB_COLUMNS, rowToJob, jobToRow } from "./rows";

export const jobsRepo = {
  list(): JobApplication[] {
    const stmt = getDb().prepare("SELECT * FROM jobs ORDER BY created_date DESC");
    return stmt.all().map((r) => rowToJob(r as Record<string, unknown>));
  },
  get(id: string): JobApplication | null {
    const row = getDb().prepare("SELECT * FROM jobs WHERE id = ?").get(id);
    return row ? rowToJob(row as Record<string, unknown>) : null;
  },
  upsert(job: JobApplication) {
    const existingRow = getDb()
      .prepare("SELECT company, company_id FROM jobs WHERE id = ?")
      .get(job.id) as { company?: string; company_id?: string | null } | undefined;
    const companyChanged =
      existingRow !== undefined &&
      (existingRow.company ?? "").trim().toLowerCase() !== (job.company ?? "").trim().toLowerCase();
    const keptOldCompanyId =
      companyChanged &&
      Boolean(job.companyId) &&
      job.companyId === (existingRow?.company_id ?? undefined);
    const companyId =
      (!keptOldCompanyId && job.companyId) ||
      (job.company?.trim() ? companiesRepo.findOrCreateByName(job.company)?.id : undefined);
    const resolvedJob = companyId !== job.companyId ? { ...job, companyId } : job;
    const cols = JOB_COLUMNS;
    const row = jobToRow(resolvedJob);
    const keys = [...cols, "updated_at"];
    const placeholders = keys.map(() => "?").join(", ");
    const stmt = getDb().prepare(
      `INSERT INTO jobs (${keys.join(", ")}) VALUES (${placeholders})
       ON CONFLICT(id) DO UPDATE SET
         title=excluded.title, company=excluded.company, company_id=excluded.company_id, location=excluded.location,
         salary=excluded.salary, url=excluded.url, status=excluded.status,
         applied_date=excluded.applied_date, deadline=excluded.deadline,
         follow_up_due=excluded.follow_up_due, priority=excluded.priority,
         job_description=excluded.job_description, notes=excluded.notes,
         match_score=excluded.match_score, skills_gap=excluded.skills_gap,
         documents=excluded.documents, star_flashcards=excluded.star_flashcards,
         interview_questions=excluded.interview_questions, job_brief=excluded.job_brief,
         salary_intel=excluded.salary_intel, auto_apply_status=excluded.auto_apply_status,
         auto_apply_logs=excluded.auto_apply_logs, employer_review=excluded.employer_review,
         fit_category=excluded.fit_category, multi_agent_outputs=excluded.multi_agent_outputs,
         source=excluded.source, hiring_post=excluded.hiring_post,
         origin=excluded.origin,
         company_logo=excluded.company_logo,
         screenshot_url=excluded.screenshot_url,
         cloudinary_url=excluded.cloudinary_url,
         skip_reason=excluded.skip_reason,
         postal_code=excluded.postal_code,
         canonical_key=excluded.canonical_key,
         first_seen_at=excluded.first_seen_at,
         last_seen_at=excluded.last_seen_at,
         posted_at=excluded.posted_at,
         closed_at=excluded.closed_at,
         seniority=excluded.seniority,
         work_mode=excluded.work_mode,
         employment_type=excluded.employment_type,
         salary_min=excluded.salary_min,
         salary_max=excluded.salary_max,
         salary_currency=excluded.salary_currency,
         visa_signal=excluded.visa_signal,
         tech_tags=excluded.tech_tags,
         source_confidence=excluded.source_confidence,
         sources_count=excluded.sources_count,
         ranking_breakdown=excluded.ranking_breakdown,
         updated_at=excluded.updated_at`
    );
    stmt.run(...(keys.map((k) => (row[k] === undefined ? null : row[k])) as never[]));
    return resolvedJob;
  },
  remove(id: string) {
    withTransaction((db) => {
      db.prepare("DELETE FROM emails WHERE job_id = ?").run(id);
      db.prepare("DELETE FROM interviews WHERE job_id = ?").run(id);
      db.prepare("DELETE FROM reminders WHERE ref_id = ?").run(id);
      db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
    });
  },
  removeAll(insideTxn = false) {
    const run = (db: ReturnType<typeof getDb>) => {
      db.prepare("DELETE FROM emails WHERE job_id IS NOT NULL").run();
      db.prepare("DELETE FROM interviews WHERE job_id IS NOT NULL").run();
      db.prepare("DELETE FROM reminders WHERE ref_id IN (SELECT id FROM jobs)").run();
      db.prepare("DELETE FROM jobs").run();
    };
    if (insideTxn) {
      run(getDb());
      return;
    }
    withTransaction(run);
  },
  count(): number {
    const row = getDb().prepare("SELECT COUNT(*) AS n FROM jobs").get();
    return Number((row as Record<string, unknown>).n);
  },
  findByCanonicalKey(canonicalKey: string): JobApplication | null {
    const row = getDb().prepare("SELECT * FROM jobs WHERE canonical_key = ?").get(canonicalKey);
    return row ? rowToJob(row as Record<string, unknown>) : null;
  },
  findByUrl(url: string): JobApplication | null {
    const row = getDb().prepare("SELECT * FROM jobs WHERE url = ?").get(url);
    return row ? rowToJob(row as Record<string, unknown>) : null;
  },
  findActiveByCompanyAndTitle(company: string, title: string): JobApplication | null {
    const row = getDb().prepare("SELECT * FROM jobs WHERE LOWER(company) = LOWER(?) AND LOWER(title) = LOWER(?) AND closed_at IS NULL").get(company, title);
    return row ? rowToJob(row as Record<string, unknown>) : null;
  },
  closeJob(id: string, closedAt = new Date().toISOString()): void {
    getDb().prepare("UPDATE jobs SET closed_at = ?, updated_at = ? WHERE id = ?").run(closedAt, closedAt, id);
  },
};
