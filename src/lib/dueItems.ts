import type { ApplicationStatus, InterviewEvent, JobApplication, Reminder } from "@/types";
import { dayDiff, localDateString, parseDateOnly, todayDateOnly } from "@/lib/dateOnly";
import { displayJobCompany, displayJobTitle } from "@/lib/jobDisplay";

const CLOSED_JOB_STATUSES: ReadonlySet<ApplicationStatus> = new Set<ApplicationStatus>(["rejected", "offer"]);

export interface DueItemBase {
  key: string;
  dueDate: string;
  daysOverdue: number;
  label: string;
  jobId?: string;
  title: string;
  subtitle?: string;
}

export interface DueReminderItem extends DueItemBase {
  source: "reminder";
  reminder: Reminder;
}

export interface DueFollowUpItem extends DueItemBase {
  source: "follow_up";
  job: JobApplication;
  jobId: string;
}

export interface DueInterviewItem extends DueItemBase {
  source: "interview";
  interview: InterviewEvent;
}

export type DueItem = DueReminderItem | DueFollowUpItem | DueInterviewItem;

/** Human-readable due badge: "today", "1 day overdue", or "N days overdue". */
export function formatDueLabel(daysOverdue: number): string {
  if (daysOverdue <= 0) return "today";
  if (daysOverdue === 1) return "1 day overdue";
  return `${daysOverdue} days overdue`;
}

/** Add whole local calendar days to a date-only string or Date (default: today). */
export function addDaysDateOnly(days: number, from: string | Date = todayDateOnly()): string {
  const base = parseDateOnly(from) ?? parseDateOnly(todayDateOnly())!;
  return localDateString(new Date(base.getFullYear(), base.getMonth(), base.getDate() + days));
}

function normalizeLocalDate(value: string | undefined): string | null {
  if (!value) return null;
  const parsed = parseDateOnly(value);
  return parsed ? localDateString(parsed) : null;
}

/**
 * Select open reminders, active job follow-ups, and scheduled interviews that are
 * overdue or due today (plus tomorrow's interviews when provided), sorted oldest first.
 */
export function selectDueItems(
  applications: readonly JobApplication[],
  reminders: readonly Reminder[],
  today: string | Date = todayDateOnly(),
  interviews: readonly InterviewEvent[] = []
): DueItem[] {
  const todayParsed = parseDateOnly(today);
  const todayStr = todayParsed ? localDateString(todayParsed) : todayDateOnly();
  const jobsById = new Map<string, JobApplication>();
  for (const job of applications) jobsById.set(job.id, job);

  const items: DueItem[] = [];

  for (const reminder of reminders) {
    if (reminder.done) continue;
    const dueDate = normalizeLocalDate(reminder.dueAt);
    if (!dueDate) continue;
    const daysOverdue = dayDiff(dueDate, todayStr);
    if (daysOverdue === null || daysOverdue < 0) continue;

    const job = reminder.refId ? jobsById.get(reminder.refId) : undefined;
    const trimmedNote = reminder.note.trim();
    const title = trimmedNote || (job ? displayJobTitle(job) : "Reminder");
    const subtitle = job
      ? trimmedNote
        ? `${displayJobTitle(job)} · ${displayJobCompany(job)}`
        : displayJobCompany(job)
      : undefined;

    items.push({
      key: `reminder:${reminder.id}`,
      source: "reminder",
      reminder,
      dueDate,
      daysOverdue,
      label: formatDueLabel(daysOverdue),
      jobId: job?.id,
      title,
      subtitle,
    });
  }

  for (const job of applications) {
    if (!job.followUpDue) continue;
    if (CLOSED_JOB_STATUSES.has(job.status)) continue;
    const dueDate = normalizeLocalDate(job.followUpDue);
    if (!dueDate) continue;
    const daysOverdue = dayDiff(dueDate, todayStr);
    if (daysOverdue === null || daysOverdue < 0) continue;

    items.push({
      key: `follow_up:${job.id}`,
      source: "follow_up",
      job,
      dueDate,
      daysOverdue,
      label: formatDueLabel(daysOverdue),
      jobId: job.id,
      title: displayJobTitle(job),
      subtitle: displayJobCompany(job),
    });
  }

  for (const interview of interviews) {
    if (interview.status !== "scheduled") continue;
    const parsed = new Date(interview.scheduledAt);
    if (Number.isNaN(parsed.getTime())) continue;
    const dueDate = localDateString(parsed);
    const daysOverdue = dayDiff(dueDate, todayStr);
    if (daysOverdue === null || daysOverdue < -1) continue;

    const job = interview.jobId ? jobsById.get(interview.jobId) : undefined;
    const timeLabel = parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const label = daysOverdue === -1 ? `tomorrow · ${timeLabel}` : daysOverdue === 0 ? `today · ${timeLabel}` : formatDueLabel(daysOverdue);
    const subtitle = job ? `${displayJobCompany(job)} · ${interview.type.replace(/_/g, " ")}` : interview.type.replace(/_/g, " ");

    items.push({
      key: `interview:${interview.id}`,
      source: "interview",
      interview,
      dueDate,
      daysOverdue,
      label,
      jobId: job?.id,
      title: interview.title || (job ? displayJobTitle(job) : "Interview"),
      subtitle,
    });
  }

  items.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key));
  return items;
}
