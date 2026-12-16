import type { InterviewEvent, Reminder } from "@/types";
import { getDb } from "./connection";
import { rowToInterview, rowToReminder } from "./rows";

export const interviewsRepo = {
  list(): InterviewEvent[] {
    const stmt = getDb().prepare("SELECT * FROM interviews ORDER BY scheduled_at ASC");
    return stmt.all().map((r) => rowToInterview(r as Record<string, unknown>));
  },
  get(id: string): InterviewEvent | null {
    const row = getDb().prepare("SELECT * FROM interviews WHERE id = ?").get(id);
    return row ? rowToInterview(row as Record<string, unknown>) : null;
  },
  upsert(interview: InterviewEvent) {
    getDb()
      .prepare(
        `INSERT INTO interviews (id, job_id, title, type, scheduled_at, duration_min,
           location, notes, status, rating, review, prep, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           job_id=excluded.job_id, title=excluded.title, type=excluded.type,
           scheduled_at=excluded.scheduled_at, duration_min=excluded.duration_min,
           location=excluded.location, notes=excluded.notes, status=excluded.status,
           rating=excluded.rating, review=excluded.review, prep=excluded.prep`
      )
      .run(
        interview.id, interview.jobId ?? null, interview.title, interview.type,
        interview.scheduledAt, interview.durationMin, interview.location,
        interview.notes, interview.status, interview.rating ?? null,
        interview.review ?? null,
        interview.prep?.length ? JSON.stringify(interview.prep) : null,
        interview.createdAt
      );
    return interview;
  },
  remove(id: string) {
    getDb().prepare("DELETE FROM interviews WHERE id = ?").run(id);
  },
  removeAll() {
    getDb().prepare("DELETE FROM interviews").run();
  },
};

export const remindersRepo = {
  list(): Reminder[] {
    const stmt = getDb().prepare("SELECT * FROM reminders ORDER BY due_at ASC");
    return stmt.all().map((r) => rowToReminder(r as Record<string, unknown>));
  },
  get(id: string): Reminder | null {
    const row = getDb().prepare("SELECT * FROM reminders WHERE id = ?").get(id);
    return row ? rowToReminder(row as Record<string, unknown>) : null;
  },
  upsert(reminder: Reminder) {
    getDb()
      .prepare(
        `INSERT INTO reminders (id, kind, ref_id, due_at, done, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           kind=excluded.kind, ref_id=excluded.ref_id, due_at=excluded.due_at,
           done=excluded.done, note=excluded.note`
      )
      .run(
        reminder.id, reminder.kind, reminder.refId ?? null, reminder.dueAt,
        reminder.done ? 1 : 0, reminder.note, reminder.createdAt
      );
    return reminder;
  },
  remove(id: string) {
    getDb().prepare("DELETE FROM reminders WHERE id = ?").run(id);
  },
  removeAll() {
    getDb().prepare("DELETE FROM reminders").run();
  },
};
