import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  jobsRepo,
  settingsRepo,
  crawlerRunsRepo,
  crawlerJobsStagingRepo,
  discoveryQueueRepo,
  savedSearchesRepo,
} from "@/lib/db";
import { resolveCloudinaryConfig } from "@/lib/cloudinaryConfig";
import { matchFallback } from "@/lib/prompts/generationPrompts";
import { JobApplication, UserProfile } from "@/types";
import {
  AGENT_BASE_URL as agentBase,
  agentHeaders,
  isSidecarTimeoutError,
  isSidecarUnreachable,
} from "@/lib/agentClient";
import { collapseDuplicateJobs, dedupKey } from "@/lib/dedup";
import { normalizeJobCandidate } from "@/lib/crawler/normalizer";
import { rankCandidate } from "@/lib/crawler/ranking";
import { researchCompany } from "@/lib/agents/companyResearch";
import { executeCompanyIntelTool } from "@/lib/agents/tools/multiAgentTools";
import type { CanonicalJobCandidate } from "@/lib/crawler/contracts";

const CrawlRequestSchema = z.object({
  channel: z.enum(["ats", "aggregator", "regional", "community", "directory", "all"]).optional(),
  category: z.string().optional(),
  query: z.string().optional(),
  keyword: z.string().optional(),
  filters: z
    .object({
      regions: z.array(z.string()).optional(),
      countryCodes: z.array(z.string()).optional(),
      workModes: z.array(z.enum(["remote", "hybrid", "onsite"])).optional(),
      employmentTypes: z.array(z.enum(["full_time", "part_time", "contract", "internship"])).optional(),
      seniorities: z.array(z.enum(["intern", "junior", "mid", "senior", "staff", "lead", "principal"])).optional(),
      techTags: z.array(z.string()).optional(),
      languages: z.array(z.string()).optional(),
      salaryMin: z.number().optional(),
      salaryCurrency: z.string().optional(),
      visaSignals: z.array(z.enum(["explicit", "likely", "unknown"])).optional(),
      postedWithinDays: z.number().optional(),
      interviewStyle: z.string().optional(),
    })
    .optional(),
  sourceIds: z.array(z.unknown()).optional(),
  targetBoards: z
    .array(
      z.object({
        provider: z.string(),
        token: z.string(),
        companyName: z.string().optional(),
      })
    )
    .optional(),
  limit: z.number().optional(),
  concurrency: z.number().optional(),
  saveSearchId: z.string().optional(),
  runId: z.string().regex(/^[a-zA-Z0-9_-]{6,64}$/).optional(),
});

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

function normalizeSourceResults(raw: unknown): CrawlSourceResult[] {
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

function extractSidecarRunId(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (typeof record.run_id === "string" && record.run_id) return record.run_id;
  if (typeof record.runId === "string" && record.runId) return record.runId;
  return null;
}

function extractSidecarError(data: unknown, status: number, statusText: string, label: string): string {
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

function loadProfile(): UserProfile {
  try {
    const raw = settingsRepo.get("profile");
    if (raw) return JSON.parse(raw) as UserProfile;
  } catch {
    // fallback
  }
  return fallbackProfile;
}

function getStoredConcurrency(): number {
  return resolveCloudinaryConfig().concurrency || 1;
}

export async function POST(req: NextRequest) {
  try {
    const bodyRaw = await req.json().catch(() => ({}));
    const parseResult = CrawlRequestSchema.safeParse(bodyRaw);
    if (!parseResult.success) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid request payload",
          details: parseResult.error.flatten(),
        },
        { status: 400 }
      );
    }

    const { channel: rawChannel, category, query, keyword: kwParam, filters, sourceIds: rawSourceIds, targetBoards, limit: rawLimit, concurrency: rawConcurrency, saveSearchId, runId: requestedRunId } = parseResult.data;
    let channel = rawChannel || "all";
    if (!rawChannel && category) {
      if (category === "posts") channel = "community";
      else if (["remote", "general", "europe", "mena", "global"].includes(category)) channel = "aggregator";
      else channel = "all";
    }
    const profile = loadProfile();
    const effectiveKeyword = kwParam || query || profile.targetTitle?.trim() || "software engineer";
    const effectiveConcurrency = Math.min(Math.max(rawConcurrency || getStoredConcurrency(), 1), 16);
    const limit = Math.min(Math.max(rawLimit || 50, 1), 200);
    const sourceIds = Array.isArray(rawSourceIds)
      ? rawSourceIds.filter((id: unknown): id is string => typeof id === "string" && id.length > 0).slice(0, 50)
      : undefined;

    const runId = requestedRunId || `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let sidecarRunId: string | null = null;
    crawlerRunsRepo.create({
      id: runId,
      channel,
      query: effectiveKeyword,
      status: "running",
    });

    let crawledJobs: CrawlJobLike[] = [];
    let boardsCrawled = 0;
    let sourceResults: CrawlSourceResult[] = [];
    let offline = false;

    const isTargetBoards = Boolean(targetBoards && targetBoards.length > 0);
    const endpoint = isTargetBoards ? `${agentBase}/ats/crawl` : `${agentBase}/crawl`;
    const label = isTargetBoards ? "ATS crawl" : "Crawl";
    const sidecarPayload = isTargetBoards
      ? {
          boards: targetBoards,
          keyword: effectiveKeyword,
          limit,
        }
      : {
          category: channel === "all" ? "all" : channel,
          keyword: effectiveKeyword,
          limit,
          concurrency: effectiveConcurrency,
          capture_screenshot: true,
          source_ids: sourceIds,
          run_id: runId,
        };

    const failCrawl = (
      status: number,
      error: string,
      opts?: { runId?: string | null; plannedSources?: number; sourceResults?: CrawlSourceResult[] }
    ) => {
      crawlerRunsRepo.update(runId, { status: "failed", finishedAt: new Date().toISOString() });
      return NextResponse.json(
        {
          success: false,
          runId: opts?.runId ?? null,
          status: "failed",
          offline: false,
          error,
          count: 0,
          jobs: [],
          concurrency: effectiveConcurrency,
          plannedSources: opts?.plannedSources ?? boardsCrawled,
          boardsCrawled: 0,
          sourceResults: opts?.sourceResults ?? [],
        },
        { status }
      );
    };

    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: agentHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(sidecarPayload),
        signal: AbortSignal.timeout(30000),
      });
    } catch (err) {
      if (isSidecarTimeoutError(err)) {
        return failCrawl(504, "Crawler agent timed out after 30s.");
      }
      if (isSidecarUnreachable(err)) {
        offline = true;
      } else {
        return failCrawl(502, err instanceof Error ? err.message : String(err));
      }
    }

    if (offline) {
      crawlerRunsRepo.update(runId, { status: "failed", finishedAt: new Date().toISOString() });
      return NextResponse.json({
        success: true,
        runId: null,
        status: "offline",
        count: 0,
        jobs: [],
        offline: true,
        concurrency: effectiveConcurrency,
        plannedSources: boardsCrawled,
        boardsCrawled: 0,
        sourceResults: [],
      });
    }

    if (!res!.ok) {
      const errData = await res!.json().catch(() => null);
      const errRunId = extractSidecarRunId(errData);
      const errResults = normalizeSourceResults(
        errData && typeof errData === "object" ? (errData as Record<string, unknown>).source_results : undefined
      );
      const errBoards =
        errData && typeof errData === "object"
          ? Number((errData as Record<string, unknown>).boards_crawled) || (isTargetBoards ? targetBoards!.length : 0)
          : isTargetBoards
            ? targetBoards!.length
            : 0;
      const errMsg = extractSidecarError(errData, res!.status, res!.statusText, label);
      return failCrawl(res!.status, errMsg, {
        runId: errRunId,
        plannedSources: errBoards,
        sourceResults: errResults,
      });
    }

    let data: Record<string, unknown>;
    try {
      const parsed: unknown = await res!.json();
      if (!parsed || typeof parsed !== "object") {
        return failCrawl(502, `${label} returned an invalid response payload.`);
      }
      data = parsed as Record<string, unknown>;
    } catch {
      return failCrawl(502, `${label} returned invalid JSON.`);
    }

    sidecarRunId = extractSidecarRunId(data);
    sourceResults = normalizeSourceResults(data.source_results);
    const sidecarStatus = typeof data.status === "string" ? data.status : undefined;
    boardsCrawled = isTargetBoards
      ? Number(data.boards_crawled) || targetBoards!.length
      : Number(data.boards_crawled) || 0;

    if (data.ok === false || sidecarStatus === "failed") {
      return failCrawl(502, extractSidecarError(data, 502, "Bad Gateway", label), {
        runId: sidecarRunId,
        plannedSources: boardsCrawled,
        sourceResults,
      });
    }

    crawledJobs = Array.isArray(data.jobs) ? (data.jobs as CrawlJobLike[]) : [];

    // Build set of already-known / decided keys to avoid duplicates.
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

    // 3. Normalization, deterministic field extraction & staging
    const candidates: JobApplication[] = [];

    for (const rawJob of crawledJobs) {
      const rawDedup = dedupKey(rawJob);
      if (rawDedup && seen.has(rawDedup)) continue;
      if (rawDedup) seen.add(rawDedup);

      const extId = String(rawJob.external_id || rawJob.id || `${Date.now()}_${Math.random()}`);
      const sourceId = rawJob.atsType || rawJob.category || channel;

      // Stage in SQLite staging table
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

      // Filter checks if requested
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
        createdDate: new Date().toISOString(),
        canonicalKey: norm.canonicalKey,
        firstSeenAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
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

    // 4. Bucketed Deduplication before scoring so merged fields are ranked once
    const uniqueJobs = collapseDuplicateJobs(candidates);
    for (const jobApp of uniqueJobs) {
      const jobLike = {
        title: jobApp.title,
        company: jobApp.company,
        location: jobApp.location,
        salary: jobApp.salary,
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

    // 5. Queue top candidates in the Discovery Inbox — never straight to tracker.
    // Source edges are recorded at promotion time, when the tracker row exists:
    // job_source_edges.job_id references jobs(id), so inbox rows link by
    // (source_id, external_id) until a save promotes them.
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
    // Update run status in SQLite
    crawlerRunsRepo.update(runId, {
      status: "completed",
      finishedAt: new Date().toISOString(),
      fetchedCount: crawledJobs.length,
      acceptedCount: uniqueJobs.length,
      duplicateCount: Math.max(0, candidates.length - uniqueJobs.length),
    });

    try {
      crawlerJobsStagingRepo.deleteByRun(runId);
    } catch {
      /* non-fatal cleanup */
    }

    if (saveSearchId) {
      savedSearchesRepo.recordRun(saveSearchId);
    }

    // Background enrichment for top 5 queued candidates (payload-only; tracker untouched)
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

    const responseStatus =
      sidecarStatus === "partial" || sidecarStatus === "skipped" ? sidecarStatus : "completed";

    return NextResponse.json({
      success: true,
      runId: sidecarRunId || runId,
      status: responseStatus,
      count: uniqueJobs.length,
      queued: queuedCount,
      jobs: uniqueJobs,
      concurrency: effectiveConcurrency,
      plannedSources: boardsCrawled,
      boardsCrawled,
      sourceResults,
      offline: false,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
