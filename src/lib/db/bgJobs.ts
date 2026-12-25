import { getDb } from "./connection";

export type BgStatus = "queued" | "running" | "done" | "failed";

export interface BgJob {
  id: number;
  task: string;
  status: BgStatus;
  attempts: number;
  summary?: string;
  error?: string;
  createdAt: string;
  finishedAt?: string;
}

const LEASE_MINUTES = 20;
const KEEP_DAYS = 14;

function toJob(row: Record<string, unknown>): BgJob {
  return {
    id: Number(row.id),
    task: String(row.task),
    status: String(row.status) as BgStatus,
    attempts: Number(row.attempts),
    summary: row.summary ? String(row.summary) : undefined,
    error: row.error ? String(row.error) : undefined,
    createdAt: String(row.created_at),
    finishedAt: row.finished_at ? String(row.finished_at) : undefined,
  };
}

/** The background queue. Times are SQLite UTC strings. */
export const bgJobsRepo = {
  /** A task already waiting or running is not queued twice (partial unique index). */
  enqueue(task: string): boolean {
    return getDb().prepare("INSERT OR IGNORE INTO bg_jobs (task) VALUES (?)").run(task).changes > 0;
  },

  /** Takes the oldest ready job, unless one is already running: one at a time. */
  claim(): BgJob | null {
    const db = getDb();
    // A job whose lease ran out belonged to a process that died.
    db.prepare("UPDATE bg_jobs SET status = 'queued' WHERE status = 'running' AND locked_until < datetime('now')").run();
    const row = db
      .prepare(
        `UPDATE bg_jobs SET status = 'running', attempts = attempts + 1, locked_until = datetime('now', ?)
         WHERE id = (SELECT id FROM bg_jobs WHERE status = 'queued' AND run_after <= datetime('now') ORDER BY id LIMIT 1)
           AND NOT EXISTS (SELECT 1 FROM bg_jobs WHERE status = 'running')
         RETURNING *`,
      )
      .get(`+${LEASE_MINUTES} minutes`) as Record<string, unknown> | undefined;
    return row ? toJob(row) : null;
  },

  complete(id: number, summary: string) {
    const db = getDb();
    db.prepare(
      "UPDATE bg_jobs SET status = 'done', summary = ?, error = NULL, finished_at = datetime('now') WHERE id = ?",
    ).run(summary, id);
    db.prepare("DELETE FROM bg_jobs WHERE status IN ('done', 'failed') AND created_at < datetime('now', ?)").run(
      `-${KEEP_DAYS} days`,
    );
  },

  retry(id: number, error: string, delayMinutes: number) {
    getDb()
      .prepare("UPDATE bg_jobs SET status = 'queued', error = ?, run_after = datetime('now', ?) WHERE id = ?")
      .run(error, `+${delayMinutes} minutes`, id);
  },

  fail(id: number, error: string) {
    getDb()
      .prepare("UPDATE bg_jobs SET status = 'failed', error = ?, finished_at = datetime('now') WHERE id = ?")
      .run(error, id);
  },

  /** True when the run of this task before `id` also failed: the user has been told already. */
  wasFailing(task: string, id: number): boolean {
    const row = getDb()
      .prepare("SELECT status FROM bg_jobs WHERE task = ? AND id < ? ORDER BY id DESC LIMIT 1")
      .get(task, id) as { status: string } | undefined;
    return row?.status === "failed";
  },

  /** True when the task has not been queued within the last `minutes`. */
  isDue(task: string, minutes: number): boolean {
    return !getDb()
      .prepare("SELECT 1 FROM bg_jobs WHERE task = ? AND created_at > datetime('now', ?) LIMIT 1")
      .get(task, `-${minutes} minutes`);
  },

  recent(limit = 30): BgJob[] {
    return (getDb().prepare("SELECT * FROM bg_jobs ORDER BY id DESC LIMIT ?").all(limit) as Record<string, unknown>[]).map(
      toJob,
    );
  },
};
