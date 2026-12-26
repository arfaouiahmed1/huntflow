/** What each background task does. Every one returns the line shown in the activity list. */

import {
  interviewsRepo,
  jobsRepo,
  metaRepo,
  notificationsRepo,
  remindersRepo,
  savedSearchesRepo,
  settingsRepo,
} from "@/lib/db";
import { boardsFromJobs, type AtsBoard } from "@/lib/ats/boards";
import { selectDueItems } from "@/lib/dueItems";
import { selectDueSearches } from "@/lib/crawler/workerPolicy";
import { syncImapInbox } from "@/lib/mail/imapSync";
import { runMultiAgentApp } from "@/agents/multiAgentAppGraph";
import type { UserProfile } from "@/types";
import type { AutomationConfig, TaskId } from "./config";

export interface CrawlOutcome {
  queued: number;
  found: number;
}

export interface TaskDeps {
  /** Runs one saved search. Supplied by the API route that owns crawling. */
  crawl(search: { id: string; channel: string; queryJson: string }): Promise<CrawlOutcome>;
  /** Reads company job boards directly. */
  crawlBoards(boards: AtsBoard[]): Promise<CrawlOutcome>;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function crawl(deps: TaskDeps): Promise<string> {
  const searches = savedSearchesRepo.list();
  const [next] = selectDueSearches(searches, Date.now(), 1);
  if (!next) return searches.some((s) => s.enabled) ? "No search is due yet." : "No saved search is switched on.";
  const { queued, found } = await deps.crawl(next);
  if (queued > 0) {
    notificationsRepo.add({
      title: `${plural(queued, "new role")} for “${next.name}”`,
      message: "Waiting in your job inbox.",
      kind: "success",
      link: "/jobs",
    });
  }
  return `“${next.name}”: ${found} found, ${queued} new.`;
}

// The sidecar reads boards one after another inside one request, so a run stays small.
const BOARDS_PER_RUN = 10;

/** Follows the companies behind saved jobs, a few per run, so no list of company names is maintained. */
async function boards(deps: TaskDeps): Promise<string> {
  const all = boardsFromJobs(jobsRepo.list());
  if (all.length === 0) return "No saved job links to a company board yet.";
  const start = Number(metaRepo.get("boards_cursor") || 0) % all.length;
  const batch = [...all.slice(start), ...all.slice(0, start)].slice(0, BOARDS_PER_RUN);
  const { queued, found } = await deps.crawlBoards(batch);
  metaRepo.set("boards_cursor", String((start + batch.length) % all.length));
  if (queued > 0) {
    notificationsRepo.add({
      title: `${plural(queued, "new role")} at companies you follow`,
      message: "Waiting in your job inbox.",
      kind: "success",
      link: "/jobs",
    });
  }
  return `${batch.length} of ${plural(all.length, "company board")}: ${found} found, ${queued} new.`;
}

async function mail(): Promise<string> {
  const result = await syncImapInbox({ limit: 20, autoUpdateJobStatus: false });
  if (!result.success) {
    if (/no active gmail oauth|not configured/i.test(result.error ?? "")) return "Mail is not set up.";
    throw new Error(result.error ?? "Mail sync failed");
  }
  if (result.newEmailsCount > 0) {
    notificationsRepo.add({
      title: plural(result.newEmailsCount, "new recruiter email"),
      message: result.proposedUpdates.length
        ? `${plural(result.proposedUpdates.length, "application status change")} to confirm.`
        : "Matched against your applications.",
      kind: result.proposedUpdates.length ? "review" : "info",
      link: "/tracker",
    });
  }
  return `${plural(result.newEmailsCount, "new email")}.`;
}

/** Each due reminder, follow-up or interview is announced once. */
async function followups(): Promise<string> {
  const due = selectDueItems(jobsRepo.list(), remindersRepo.list(), undefined, interviewsRepo.list());
  const announced = new Set<string>(JSON.parse(metaRepo.get("announced_due") || "[]") as string[]);
  const fresh = due.filter((item) => !announced.has(`${item.key}@${item.dueDate}`));
  for (const item of fresh) {
    notificationsRepo.add({
      title: item.title,
      message: item.label,
      kind: item.daysOverdue > 0 ? "warning" : "info",
      link: item.jobId ? `/tracker?job=${item.jobId}` : "/tracker",
    });
  }
  // Only items still due are remembered, so the list cannot grow without end.
  metaRepo.set("announced_due", JSON.stringify(due.map((item) => `${item.key}@${item.dueDate}`)));
  return `${plural(due.length, "item")} due, ${fresh.length} new.`;
}

function storedProfile(): UserProfile | null {
  try {
    const profile = JSON.parse(settingsRepo.get("profile") || "null") as UserProfile | null;
    return profile?.name?.trim() ? profile : null;
  } catch {
    return null;
  }
}

/** Drafts applications for the best matches and stops at the review step. Nothing is sent. */
async function prepare(config: AutomationConfig["prepare"]): Promise<string> {
  const profile = storedProfile();
  if (!profile) return "Add your profile first.";
  const today = new Date().toISOString().slice(0, 10);
  const day = JSON.parse(metaRepo.get("prepared_today") || "{}") as { date?: string; count?: number };
  const used = day.date === today ? (day.count ?? 0) : 0;
  if (used >= config.perDay) return `Daily limit of ${config.perDay} reached.`;

  const job = jobsRepo
    .list()
    .filter(
      (j) =>
        j.status === "wishlist" &&
        (j.matchScore ?? 0) >= config.minMatch &&
        j.jobDescription?.trim() &&
        !j.multiAgentOutputs,
    )
    .sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0))[0];
  if (!job) return `No new saved role scores ${config.minMatch}% or more.`;

  // Counted before the run, so a failing job cannot be retried past the daily limit.
  metaRepo.set("prepared_today", JSON.stringify({ date: today, count: used + 1 }));
  const result = await runMultiAgentApp({
    job: {
      id: job.id,
      title: job.title,
      company: job.company,
      location: job.location,
      jobDescription: job.jobDescription,
      url: job.url,
    },
    profile,
  });
  jobsRepo.upsert({
    ...job,
    multiAgentOutputs: {
      ...(job.multiAgentOutputs ?? {}),
      tailoredPitch: result.tailoredPitch,
      salaryEstimate: result.salaryEstimate,
      interviewPrepTopics: result.interviewPrepTopics,
      companyResearch: result.companyResearch ?? undefined,
    },
  });
  notificationsRepo.add({
    title: `Ready for review: ${job.title} at ${job.company}`,
    message: `ATS check ${result.atsScore}%. Nothing is sent until you approve it.`,
    kind: "review",
    link: `/tracker?job=${job.id}`,
  });
  return `Prepared ${job.title} at ${job.company}.`;
}

export function runTask(task: TaskId, config: AutomationConfig, deps: TaskDeps): Promise<string> {
  switch (task) {
    case "crawl":
      return crawl(deps);
    case "boards":
      return boards(deps);
    case "mail":
      return mail();
    case "followups":
      return followups();
    case "prepare":
      return prepare(config.prepare);
  }
}
