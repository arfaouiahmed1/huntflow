import { localDateString, todayDateOnly } from "../dateOnly";
import { getDb } from "./connection";

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

export interface AnalyticsStats {
  funnel: { status: string; count: number }[];
  weekly: { week: string; applied: number; interviews: number }[];
  responseRate: { replied: number; sent: number; rate: number };
  overdueFollowUps: number;
  upcomingInterviews: number;
  topCompanies: { company: string; count: number }[];
  contactCount: number;
  openPositions: number;
}

export function computeStats(): AnalyticsStats {
  const database = getDb();
  const funnel = database
    .prepare("SELECT status, COUNT(*) AS count FROM jobs GROUP BY status")
    .all()
    .map((r) => {
      const row = r as Record<string, unknown>;
      return { status: String(row.status), count: Number(row.count) };
    });

  // Build 8 consistent local calendar-week buckets ending today inclusive ([today - 55d, today]).
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const weekStarts: string[] = [];
  const weekStartMs: number[] = [];
  for (let i = 7; i >= 0; i--) {
    const start = new Date(today);
    start.setDate(today.getDate() - (i * 7 + 6));
    weekStarts.push(localDateString(start));
    weekStartMs.push(start.getTime());
  }
  const rangeStartDate = weekStarts[0];
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const rangeEndDate = localDateString(tomorrow);
  const rangeStartIso = new Date(weekStartMs[0]).toISOString();
  const rangeEndIso = tomorrow.toISOString();

  const appliedCounts = new Array<number>(8).fill(0);
  const interviewCounts = new Array<number>(8).fill(0);

  const appliedRows = database
    .prepare(
      "SELECT applied_date FROM jobs WHERE applied_date IS NOT NULL AND applied_date >= ? AND applied_date < ?"
    )
    .all(rangeStartDate, rangeEndDate) as Array<{ applied_date: string }>;
  for (const row of appliedRows) {
    const dateStr = String(row.applied_date).slice(0, 10);
    for (let idx = 7; idx >= 0; idx--) {
      if (dateStr >= weekStarts[idx]) {
        appliedCounts[idx]++;
        break;
      }
    }
  }

  const interviewRows = database
    .prepare(
      "SELECT scheduled_at FROM interviews WHERE scheduled_at IS NOT NULL AND scheduled_at >= ? AND scheduled_at < ?"
    )
    .all(rangeStartIso, rangeEndIso) as Array<{ scheduled_at: string }>;
  for (const row of interviewRows) {
    const d = new Date(String(row.scheduled_at));
    if (Number.isNaN(d.getTime())) continue;
    const localDay = localDateString(d);
    for (let idx = 7; idx >= 0; idx--) {
      if (localDay >= weekStarts[idx]) {
        interviewCounts[idx]++;
        break;
      }
    }
  }

  const weekly = weekStarts.map((week, idx) => ({
    week,
    applied: appliedCounts[idx],
    interviews: interviewCounts[idx],
  }));

  const emailAgg = database
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN direction = 'sent' THEN 1 ELSE 0 END), 0) AS sent,
         COALESCE(SUM(CASE WHEN status = 'replied' THEN 1 ELSE 0 END), 0) AS replied
       FROM emails`
    )
    .get() as { sent: number; replied: number };
  const sent = Number(emailAgg.sent ?? 0);
  const replied = Number(emailAgg.replied ?? 0);

  const jobAgg = database
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN follow_up_due IS NOT NULL AND follow_up_due < ? AND status NOT IN ('offer', 'rejected') THEN 1 ELSE 0 END), 0) AS overdue,
         COALESCE(SUM(CASE WHEN status IN ('wishlist', 'applied', 'interviewing') THEN 1 ELSE 0 END), 0) AS open_positions
       FROM jobs`
    )
    .get(todayDateOnly()) as { overdue: number; open_positions: number };
  const overdueFollowUps = Number(jobAgg.overdue ?? 0);
  const openPositions = Number(jobAgg.open_positions ?? 0);

  const upcomingInterviews = Number(
    (
      database
        .prepare(
          "SELECT COUNT(*) AS n FROM interviews WHERE status = 'scheduled' AND scheduled_at >= ?"
        )
        .get(new Date().toISOString()) as Record<string, unknown>
    ).n
  );

  const topCompanies = database
    .prepare(
      `SELECT COALESCE(c.name, j.company) AS company, COUNT(*) AS count
       FROM jobs j
       LEFT JOIN companies c ON c.id = j.company_id
       GROUP BY COALESCE(c.id, LOWER(j.company))
       ORDER BY count DESC
       LIMIT 5`
    )
    .all()
    .map((r) => {
      const row = r as Record<string, unknown>;
      return { company: String(row.company), count: Number(row.count) };
    });

  const contactCount = Number(
    (database.prepare("SELECT COUNT(*) AS n FROM contacts").get() as Record<string, unknown>).n
  );

  return {
    funnel,
    weekly,
    responseRate: { replied, sent, rate: sent > 0 ? Math.round((replied / sent) * 100) : 0 },
    overdueFollowUps,
    upcomingInterviews,
    topCompanies,
    contactCount,
    openPositions,
  };
}
