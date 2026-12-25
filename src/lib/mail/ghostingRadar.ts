/**
 * Ghosting Radar & Dormant Application Scanner — Huntflow Agent Hardening (Phase 3)
 *
 * Scans active applications for unresponsive recruiter periods (>14 days)
 * and queues high-impact follow-up nudges.
 */

import { JobApplication, EmailMessage } from "@/types";
import { dayDiff, todayDateOnly } from "@/lib/dateOnly";

export interface GhostedApplication {
  jobId: string;
  company: string;
  jobTitle: string;
  appliedDate: string;
  daysElapsed: number;
  daysSilent: number;
  riskCategory: "stale_14d" | "dormant_30d" | "critical_45d";
  recommendedNudgeAction: string;
  followupDraft: string;
  suggestedFollowUp: {
    subject: string;
    body: string;
  };
}

export interface GhostingReport extends Array<GhostedApplication> {
  totalScanned: number;
  ghostedCount: number;
  alerts: GhostedApplication[];
  oldestSilentDays: number;
}

export interface SerializedGhostingReport {
  totalScanned: number;
  ghostedCount: number;
  oldestSilentDays: number;
  alerts: GhostedApplication[];
}

export function serializeGhostingReport(report: GhostingReport): SerializedGhostingReport {
  return {
    totalScanned: report.totalScanned,
    ghostedCount: report.ghostedCount,
    oldestSilentDays: report.oldestSilentDays,
    alerts: [...report],
  };
}

export function scanGhostingRadar(
  jobs: JobApplication[],
  thresholdOrEmails?: number | EmailMessage[],
  candidateNameOrThreshold?: string | number,
  emailsParam?: EmailMessage[]
): GhostingReport {
  const now = Date.now();
  const alerts: GhostedApplication[] = [];

  let thresholdDays = 14;
  let candidateName = "Candidate";
  let emails: EmailMessage[] = [];

  if (typeof thresholdOrEmails === "number") {
    thresholdDays = thresholdOrEmails;
    if (typeof candidateNameOrThreshold === "string") candidateName = candidateNameOrThreshold;
    if (Array.isArray(emailsParam)) emails = emailsParam;
  } else if (Array.isArray(thresholdOrEmails)) {
    emails = thresholdOrEmails;
    if (typeof candidateNameOrThreshold === "number") thresholdDays = candidateNameOrThreshold;
  }

  const activeApplied = jobs.filter((j) => j.status === "applied");
  const today = todayDateOnly();

  for (const job of activeApplied) {
    // If the user explicitly scheduled a future follow-up date, suppress the alert until then.
    if (job.followUpDue && job.followUpDue > today) continue;

    const referenceDate = job.appliedDate || job.createdDate;
    const elapsed = dayDiff(referenceDate, today);
    if (elapsed === null) continue;

    // Check if any recent emails exist for this job or company
    const companyLower = (job.company || "").trim().toLowerCase();
    const hasRecentEmail = emails.some((e) => {
      const emailDate = new Date(e.sentAt).getTime();
      if (Number.isNaN(emailDate) || now - emailDate >= thresholdDays * 86400000) return false;
      if (e.jobId && e.jobId === job.id) return true;
      return Boolean(companyLower && (e.subject || "").toLowerCase().includes(companyLower));
    });

    if (hasRecentEmail) continue;

    const daysElapsed = Math.max(0, elapsed);
    if (daysElapsed >= thresholdDays) {
      const riskCategory =
        daysElapsed >= 45 ? "critical_45d" : daysElapsed >= 30 ? "dormant_30d" : "stale_14d";
      const action =
        daysElapsed >= 30
          ? "Send final proof case-study follow-up before archiving"
          : "Deploy Day 14 Value Nudge outreach email";

      const submittedPhrase = job.appliedDate ? `submitted on ${job.appliedDate}` : "submitted recently";
      const subject = `Following up on ${job.title} application — ${candidateName}`;
      const body = `Hi ${job.company} Team,

I wanted to follow up on my application for the ${job.title} position ${submittedPhrase}. I remain very enthusiastic about the opportunity to contribute to ${job.company}.

Please let me know if there are any additional materials or details I can provide.

Best regards,
${candidateName}`;

      alerts.push({
        jobId: job.id,
        company: job.company,
        jobTitle: job.title,
        appliedDate: job.appliedDate || "",
        daysElapsed,
        daysSilent: daysElapsed,
        riskCategory,
        recommendedNudgeAction: action,
        followupDraft: body,
        suggestedFollowUp: {
          subject,
          body,
        },
      });
    }
  }

  alerts.sort((a, b) => b.daysElapsed - a.daysElapsed);

  const report = Object.assign(alerts, {
    totalScanned: activeApplied.length,
    ghostedCount: alerts.length,
    alerts,
    oldestSilentDays: alerts.length > 0 ? alerts[0].daysElapsed : 0,
  });

  return report;
}
