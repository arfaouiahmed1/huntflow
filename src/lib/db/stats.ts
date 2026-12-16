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

  const weekly: { week: string; applied: number; interviews: number }[] = [];
  const now = new Date();
  for (let i = 7; i >= 0; i--) {
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - i * 7);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 7);
    const applied = Number(
      (
        database
          .prepare(
            "SELECT COUNT(*) AS n FROM jobs WHERE applied_date >= ? AND applied_date < ?"
          )
          .get(localDateString(weekStart), localDateString(weekEnd)) as Record<string, unknown>
      ).n
    );
    const interviews = Number(
      (
        database
          .prepare(
            "SELECT COUNT(*) AS n FROM interviews WHERE scheduled_at >= ? AND scheduled_at < ?"
          )
          .get(weekStart.toISOString(), weekEnd.toISOString()) as Record<string, unknown>
      ).n
    );
    weekly.push({
      week: localDateString(weekStart),
      applied,
      interviews,
    });
  }

  const sent = Number(
    (
      database.prepare("SELECT COUNT(*) AS n FROM emails WHERE direction = 'sent'").get() as Record<string, unknown>
    ).n
  );
  const replied = Number(
    (
      database.prepare("SELECT COUNT(*) AS n FROM emails WHERE status = 'replied'").get() as Record<string, unknown>
    ).n
  );

  const overdueFollowUps = Number(
    (
      database
        .prepare(
          "SELECT COUNT(*) AS n FROM jobs WHERE follow_up_due IS NOT NULL AND follow_up_due < ? AND status NOT IN ('offer', 'rejected')"
        )
        .get(todayDateOnly()) as Record<string, unknown>
    ).n
  );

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
    .prepare("SELECT company, COUNT(*) AS count FROM jobs GROUP BY company ORDER BY count DESC LIMIT 5")
    .all()
    .map((r) => {
      const row = r as Record<string, unknown>;
      return { company: String(row.company), count: Number(row.count) };
    });

  const contactCount = Number(
    (database.prepare("SELECT COUNT(*) AS n FROM contacts").get() as Record<string, unknown>).n
  );
  const openPositions = Number(
    (
      database
        .prepare("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('wishlist', 'applied', 'interviewing')")
        .get() as Record<string, unknown>
    ).n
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
