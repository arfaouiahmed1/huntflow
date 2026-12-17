import fs from "node:fs";
import path from "node:path";
import type { JobApplication } from "@/types";
import { initialProfile } from "../initialData";
import { DATA_DIR, getDb } from "./connection";
import { companiesRepo } from "./companies";
import { settingsRepo, metaRepo } from "./settings";

// ---------------------------------------------------------------------------
// Seed bootstrap
// ---------------------------------------------------------------------------

// Optional private seed: HUNTFLOW_SEED_FILE or HUNTFLOW_DATA_DIR/seed-jobs.json (gitignored), written by scripts/import-notion.mjs.
function loadLocalSeedJobs(): JobApplication[] {
  const file = process.env.HUNTFLOW_SEED_FILE || path.join(DATA_DIR, "seed-jobs.json");
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, "utf8")) as JobApplication[];
}

export function bootstrapSeed() {
  const database = getDb();
  if (metaRepo.get("seed_version") === "1") return;
  const count = Number((database.prepare("SELECT COUNT(*) AS n FROM jobs").get() as Record<string, unknown>).n);
  if (count === 0) {
    const insert = database.prepare(
      `INSERT OR REPLACE INTO jobs (id, title, company, company_id, location, salary, url, status,
         applied_date, deadline, follow_up_due, priority, job_description, notes,
         match_score, auto_apply_status, auto_apply_logs, created_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', '[]', ?)`
    );
    for (const job of loadLocalSeedJobs()) {
      const companyId =
        job.companyId || (job.company?.trim() ? companiesRepo.findOrCreateByName(job.company)?.id : undefined);
      insert.run(
        job.id, job.title, job.company, companyId ?? null, job.location ?? "", job.salary ?? null,
        job.url ?? null, job.status, job.appliedDate ?? null, job.deadline ?? null,
        job.followUpDue ?? null, job.priority ?? null, job.jobDescription ?? "",
        job.notes ?? null, job.matchScore ?? null, job.createdDate
      );
    }
  }
  if (!settingsRepo.get("profile")) {
    settingsRepo.set("profile", JSON.stringify(initialProfile));
  }
  markSeeded();
}

export function isSeeded(): boolean {
  return metaRepo.get("seed_version") === "1";
}

export function markSeeded() {
  metaRepo.set("seed_version", "1");
}
