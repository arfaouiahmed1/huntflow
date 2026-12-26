import {
  jobsRepo,
  settingsRepo,
  crawlerRunsRepo,
  crawlerJobsStagingRepo,
  discoveryQueueRepo,
  savedSearchesRepo,
} from "@/lib/db";
import { matchFallback } from "@/lib/prompts/generationPrompts";
import type { JobApplication, UserProfile } from "@/types";
import { collapseDuplicateJobs, dedupKey } from "@/lib/dedup";
import { normalizeJobCandidate } from "@/lib/crawler/normalizer";
import { rankCandidate } from "@/lib/crawler/ranking";
import { researchCompany } from "@/lib/agents/companyResearch";
import { executeCompanyIntelTool } from "@/lib/agents/tools/multiAgentTools";
import type { CanonicalJobCandidate, CrawlerRunSummary } from "@/lib/crawler/contracts";

export interface CrawlJobLike {
  id?: string;
  title?: string;
  company?: string;
  location?: string;
  salary?: string;
  url?: string;
  jobDescription?: string;
  source?: string;
  category?: string;
  hiring_post?: boolean;
  hiringPost?: boolean;
  screenshot?: string;
  screenshotUrl?: string;
  cloudinary?: string;
  cloudinaryUrl?: string;
  external_id?: string;
  atsType?: string;
}

export interface CrawlSourceResult {
  id: string;
  name: string;
  category?: string;
  status: "success" | "warning" | "failed" | "skipped";
  found?: number;
  matched?: number;
  error?: string | null;
  screenshot?: string;
  cloudinary?: string;
}

export interface CrawlCounts {
  planned: number;
  completed: number;
  success: number;
  failed: number;
  skipped: number;
  found: number;
  matched: number;
}

export interface CrawlFilterOptions {
  regions?: string[];
  countryCodes?: string[];
  workModes?: Array<"remote" | "hybrid" | "onsite">;
  employmentTypes?: Array<"full_time" | "part_time" | "contract" | "internship">;
  seniorities?: Array<"intern" | "junior" | "mid" | "senior" | "staff" | "lead" | "principal">;
  techTags?: string[];
  languages?: string[];
  salaryMin?: number;
  salaryCurrency?: string;
  visaSignals?: Array<"explicit" | "likely" | "unknown">;
  postedWithinDays?: number;
  interviewStyle?: string;
}

const fallbackProfile: UserProfile = {
  name: "Candidate",
  email: "candidate@example.com",
  phone: "",
  location: "Remote",
  summary: "Experienced software engineer",
  targetTitle: "Software Engineer",
  skills: ["TypeScript", "React", "Node.js", "Python"],
  experience: [],
  education: [],
};

export function loadCrawlerProfile(): UserProfile {
  try {
    const raw = settingsRepo.get("profile");
    if (raw) return JSON.parse(raw) as UserProfile;
  } catch {
    // fallback
  }
  return fallbackProfile;
}

export function normalizeSourceResults(raw: unknown): CrawlSourceResult[] {
  if (!Array.isArray(raw)) return [];
  const out: CrawlSourceResult[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const id =
      typeof entry.id === "string" && entry.id
        ? entry.id
        : typeof entry.source_id === "string"
          ? entry.source_id
          : "";
    const name =
      typeof entry.name === "string" && entry.name
        ? entry.name
        : typeof entry.source_name === "string" && entry.source_name
          ? entry.source_name
          : id;
    const rawStatus = entry.status;
    const status: CrawlSourceResult["status"] =
      rawStatus === "success" || rawStatus === "warning" || rawStatus === "failed" || rawStatus === "skipped"
        ? rawStatus
        : "warning";
    const normalized: CrawlSourceResult = { id, name, status };
    if (typeof entry.category === "string") normalized.category = entry.category;
    if (typeof entry.found === "number") normalized.found = entry.found;
    if (typeof entry.matched === "number") normalized.matched = entry.matched;
    if (typeof entry.error === "string" || entry.error === null) normalized.error = entry.error;
    if (typeof entry.screenshot === "string") normalized.screenshot = entry.screenshot;
    if (typeof entry.cloudinary === "string") normalized.cloudinary = entry.cloudinary;
    out.push(normalized);
  }
  return out;
}

export function summarizeSourceResults(sourceResults: CrawlSourceResult[], plannedSources?: number): CrawlCounts {
  return {
    planned: typeof plannedSources === "number" && Number.isFinite(plannedSources) ? plannedSources : sourceResults.length,
    completed: sourceResults.length,
    success: sourceResults.filter((item) => item.status === "success").length,
    failed: sourceResults.filter((item) => item.status === "failed" || item.status === "warning").length,
    skipped: sourceResults.filter((item) => item.status === "skipped").length,
    found: sourceResults.reduce((sum, item) => sum + (item.found ?? 0), 0),
    matched: sourceResults.reduce((sum, item) => sum + (item.matched ?? 0), 0),
  };
}

export function extractSidecarRunId(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (typeof record.run_id === "string" && record.run_id) return record.run_id;
  if (typeof record.runId === "string" && record.runId) return record.runId;
  return null;
}

export function extractSidecarError(data: unknown, status: number, statusText: string, label: string): string {
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    if (typeof record.error === "string" && record.error.trim()) return record.error.trim();
    if (typeof record.detail === "string" && record.detail.trim()) return record.detail.trim();
    if (Array.isArray(record.detail) && record.detail.length > 0) {
      const parts = record.detail
        .map((item) => {
          if (typeof item === "string") return item;
          if (!item || typeof item !== "object") return "";
          const entry = item as { loc?: unknown; msg?: unknown };
          const msg = typeof entry.msg === "string" ? entry.msg : "";
          const loc = Array.isArray(entry.loc) ? entry.loc.map(String).join(".") : "";
          return loc && msg ? `${loc}: ${msg}` : msg;
        })
        .filter(Boolean);
      if (parts.length > 0) return parts.join("; ");
    }
  }
  return statusText ? `${label} HTTP ${status} ${statusText}` : `${label} HTTP ${status}`;
}

export function toRunErrorEntries(
  sourceResults: CrawlSourceResult[],
  fallbackError?: string
): Array<{ sourceId: string; error: string; recoverable: boolean }> {
  const entries = sourceResults
    .filter((item) => item.status === "failed" || item.status === "warning")
    .map((item) => ({
      sourceId: item.id || item.name || "unknown",
      error: item.error || `${item.name || item.id || "source"} failed`,
      recoverable: true,
    }));
  if (entries.length === 0 && fallbackError) {
    entries.push({ sourceId: "crawl", error: fallbackError, recoverable: true });
  }
  return entries;
}

export interface IngestCrawlParams {
  runId: string;
  channel: string;
  crawledJobs: CrawlJobLike[];
  limit: number;
  filters?: CrawlFilterOptions;
  profile?: UserProfile;
  saveSearchId?: string;
  sourceResults?: CrawlSourceResult[];
  sidecarStatus?: string;
  boardsCrawled?: number;
  plannedSources?: number;
  concurrency?: number;
}

export interface IngestCrawlResult {
  status: "completed" | "partial" | "skipped";
  fetchedCount: number;
  acceptedCount: number;
  duplicateCount: number;
  queuedCount: number;
  jobs: JobApplication[];
  counts: CrawlCounts;
}

export function ingestCrawlJobs(params: IngestCrawlParams): IngestCrawlResult {
  const {
    runId,
    channel,
    crawledJobs,
    limit,
    filters,
    saveSearchId,
    sourceResults = [],
    sidecarStatus,
    boardsCrawled,
    plannedSources,
    concurrency,
  } = params;
  const profile = params.profile ?? loadCrawlerProfile();

  // Tracker rows, inbox rows, and legacy settings decisions all count —
  // re-crawls refresh queue payloads in place instead of duplicating.
  const seen = new Set<string>();
  for (const j of jobsRepo.list()) {
    const k = dedupKey(j);
    if (k) seen.add(k);
    if (j.canonicalKey) seen.add(j.canonicalKey);
  }
  for (const q of discoveryQueueRepo.listAll({ statuses: ["new", "seen", "saved", "dismissed"] })) {
    if (q.canonicalKey) seen.add(q.canonicalKey);
    try {
      const payload = JSON.parse(q.payloadJson) as { url?: string; title?: string; company?: string };
      const k = dedupKey(payload);
      if (k) seen.add(k);
    } catch {
      // ignore malformed payload rows
    }
  }
  try {
    const rawDec = settingsRepo.get("crawl_decisions");
    if (rawDec) {
      const dec = JSON.parse(rawDec) as Record<string, string>;
      for (const [k, v] of Object.entries(dec)) {
        if (v === "saved" || v.startsWith("skipped")) seen.add(k);
      }
    }
  } catch {
    // ignore
  }

  const candidates: JobApplication[] = [];

  for (const rawJob of crawledJobs) {
    const rawDedup = dedupKey(rawJob);
    if (rawDedup && seen.has(rawDedup)) continue;
    if (rawDedup) seen.add(rawDedup);

    const extId = String(rawJob.external_id || rawJob.id || `${Date.now()}_${Math.random()}`);
    const sourceId = rawJob.atsType || rawJob.category || channel;

    crawlerJobsStagingRepo.stage(runId, sourceId, extId, rawJob);

    const norm = normalizeJobCandidate({
      title: rawJob.title || "Untitled Role",
      company: rawJob.company || "Unknown Company",
      location: rawJob.location || "Remote",
      url: rawJob.url,
      description: rawJob.jobDescription,
      salary: rawJob.salary,
      sourceConnector: sourceId,
    });

    if (norm.canonicalKey && seen.has(norm.canonicalKey)) continue;
    if (norm.canonicalKey) seen.add(norm.canonicalKey);

    if (filters?.workModes && filters.workModes.length > 0 && !filters.workModes.includes(norm.workMode)) {
      continue;
    }
    if (filters?.seniorities && filters.seniorities.length > 0 && norm.seniority && !filters.seniorities.includes(norm.seniority)) {
      continue;
    }
    if (filters?.salaryMin && norm.salaryMax && norm.salaryMax < filters.salaryMin) {
      continue;
    }

    const jobId = rawJob.id || `job_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const jobApp: JobApplication = {
      id: jobId,
      title: rawJob.title || "Untitled Role",
      company: rawJob.company || "Unknown Company",
      location: rawJob.location || "Remote",
      salary: rawJob.salary,
      url: rawJob.url,
      status: "wishlist",
      jobDescription: rawJob.jobDescription || `${rawJob.title} at ${rawJob.company}`,
      source: rawJob.source || sourceId,
      createdDate: nowIso,
      canonicalKey: norm.canonicalKey,
      firstSeenAt: nowIso,
      lastSeenAt: nowIso,
      seniority: norm.seniority || undefined,
      workMode: norm.workMode,
      employmentType: norm.employmentType || undefined,
      salaryMin: norm.salaryMin || undefined,
      salaryMax: norm.salaryMax || undefined,
      salaryCurrency: norm.salaryCurrency || undefined,
      visaSignal: norm.visaSignal,
      techTags: norm.techTags,
      sourceConfidence: norm.sourceConfidence,
    };
    candidates.push(jobApp);
  }

  // Merge duplicates first, so the merged fields are scored once.
  const uniqueJobs = collapseDuplicateJobs(candidates);
  for (const jobApp of uniqueJobs) {
    const jobLike = {
      title: jobApp.title,
      company: jobApp.company,
      location: jobApp.location,
      jobDescription: jobApp.jobDescription,
    } as JobApplication;
    jobApp.skillsGap = matchFallback(jobLike, profile);

    const ranked = rankCandidate(jobApp as unknown as CanonicalJobCandidate, {
      targetTitle: profile.targetTitle,
      skills: profile.skills,
      preferredWorkModes: profile.location?.toLowerCase().includes("remote") ? ["remote"] : ["remote", "onsite"],
      minSalary: filters?.salaryMin,
      currency: filters?.salaryCurrency,
    });

    jobApp.matchScore = ranked.score;
    jobApp.rankingBreakdown = ranked.rankingBreakdown;
    jobApp.fitCategory = ranked.score >= 75 ? "direct_fit" : "tailored_fit";
  }
  uniqueJobs.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0));

  // Source edges are recorded at promotion time, when the tracker row exists.
  const toQueue = uniqueJobs.slice(0, Math.min(limit, uniqueJobs.length));
  let queuedCount = 0;
  for (const job of toQueue) {
    try {
      const canonicalKey = job.canonicalKey || dedupKey(job);
      if (!canonicalKey) continue;
      discoveryQueueRepo.upsert({
        canonicalKey,
        sourceId: job.source || channel,
        externalId: job.id,
        runId,
        payload: job,
        matchScore: job.matchScore ?? null,
        rankingBreakdown: job.rankingBreakdown ?? null,
      });
      queuedCount++;
    } catch (err) {
      console.warn("[crawl-queue]", job.id, err);
    }
  }

  const dbStatus: IngestCrawlResult["status"] =
    sidecarStatus === "partial" ? "partial" : sidecarStatus === "skipped" ? "skipped" : "completed";
  const finishedAt = new Date().toISOString();
  const duplicateCount = Math.max(0, candidates.length - uniqueJobs.length);
  const counts = summarizeSourceResults(sourceResults, plannedSources);
  const errorEntries = toRunErrorEntries(sourceResults);

  crawlerRunsRepo.update(runId, {
    status: dbStatus as CrawlerRunSummary["status"],
    finishedAt,
    fetchedCount: crawledJobs.length,
    acceptedCount: uniqueJobs.length,
    duplicateCount,
    errors: errorEntries.length > 0 ? errorEntries : undefined,
    meta: {
      ingestedAt: finishedAt,
      sidecarStatus: sidecarStatus ?? (dbStatus === "completed" ? "success" : dbStatus),
      queued: queuedCount,
      plannedSources: counts.planned,
      boardsCrawled: boardsCrawled ?? counts.success + counts.failed,
      concurrency: concurrency ?? 1,
      counts,
      sourceResults,
    },
  });

  if (saveSearchId) {
    savedSearchesRepo.recordRun(saveSearchId);
  }

  const enrichBatch = toQueue.slice(0, 5);
  if (enrichBatch.length > 0) {
    void (async () => {
      for (const job of enrichBatch) {
        try {
          const intel = await executeCompanyIntelTool({
            company: job.company,
            jobDescription: job.jobDescription,
            jobUrl: job.url,
          });
          const research = intel.research as Awaited<ReturnType<typeof researchCompany>> | undefined;
          if (research && job.canonicalKey) {
            const current = discoveryQueueRepo.get(job.canonicalKey);
            if (current && (current.status === "new" || current.status === "seen")) {
              const payload = JSON.parse(current.payloadJson) as JobApplication;
              discoveryQueueRepo.upsert({
                canonicalKey: job.canonicalKey,
                sourceId: current.sourceId,
                externalId: current.externalId,
                runId,
                payload: {
                  ...payload,
                  multiAgentOutputs: {
                    ...(payload.multiAgentOutputs ?? {}),
                    companyResearch: research,
                  },
                },
                matchScore: current.matchScore,
                rankingBreakdown: current.rankingBreakdown,
              });
            }
          }
        } catch {
          // Ignore enrichment failures in background
        }
      }
    })();
  }

  return {
    status: dbStatus,
    fetchedCount: crawledJobs.length,
    acceptedCount: uniqueJobs.length,
    duplicateCount,
    queuedCount,
    jobs: uniqueJobs,
    counts,
  };
}
