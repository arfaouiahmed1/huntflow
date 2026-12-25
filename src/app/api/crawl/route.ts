import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { crawlerRunsRepo } from "@/lib/db";
import { resolveCloudinaryConfig } from "@/lib/cloudinaryConfig";
import {
  AGENT_BASE_URL as agentBase,
  agentHeaders,
  isSidecarTimeoutError,
  isSidecarUnreachable,
} from "@/lib/agentClient";
import {
  extractSidecarError,
  extractSidecarRunId,
  ingestCrawlJobs,
  loadCrawlerProfile,
  normalizeSourceResults,
  summarizeSourceResults,
  toRunErrorEntries,
  type CrawlJobLike,
  type CrawlSourceResult,
} from "@/lib/crawler/ingest";

export type { CrawlJobLike, CrawlSourceResult };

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
  wait: z.boolean().optional(),
});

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

    const {
      channel: rawChannel,
      category,
      query,
      keyword: kwParam,
      filters,
      sourceIds: rawSourceIds,
      targetBoards,
      limit: rawLimit,
      concurrency: rawConcurrency,
      saveSearchId,
      wait,
    } = parseResult.data;

    let channel = rawChannel || "all";
    if (!rawChannel && category) {
      if (category === "posts") channel = "community";
      else if (["remote", "general", "europe", "mena", "global"].includes(category)) channel = "aggregator";
      else channel = "all";
    }
    const profile = loadCrawlerProfile();
    const effectiveKeyword = kwParam || query || profile.targetTitle?.trim().split(/\s+/)[0] || "developer";
    const effectiveConcurrency = Math.min(Math.max(rawConcurrency || getStoredConcurrency(), 1), 16);
    const limit = Math.min(Math.max(rawLimit || 50, 1), 200);
    const sourceIds = Array.isArray(rawSourceIds)
      ? rawSourceIds.filter((id: unknown): id is string => typeof id === "string" && id.length > 0).slice(0, 50)
      : undefined;

    const isTargetBoards = Boolean(targetBoards && targetBoards.length > 0);
    const runSync = Boolean(wait) || isTargetBoards;
    const localRunId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    if (runSync) {
      crawlerRunsRepo.create({
        id: localRunId,
        channel,
        query: effectiveKeyword,
        status: "running",
      });
    }

    const endpoint = isTargetBoards
      ? `${agentBase}/ats/crawl`
      : runSync
        ? `${agentBase}/crawl`
        : `${agentBase}/crawl/start`;
    const label = isTargetBoards ? "ATS crawl" : runSync ? "Crawl" : "Crawl start";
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
        };

    const failCrawl = (
      status: number,
      error: string,
      opts?: { runId?: string | null; plannedSources?: number; sourceResults?: CrawlSourceResult[] }
    ) => {
      const errorEntries = toRunErrorEntries(opts?.sourceResults ?? [], error);
      const failureMeta = {
        error,
        plannedSources: opts?.plannedSources ?? 0,
        boardsCrawled: 0,
        concurrency: effectiveConcurrency,
        sourceResults: opts?.sourceResults ?? [],
        counts: summarizeSourceResults(opts?.sourceResults ?? [], opts?.plannedSources ?? 0),
        sidecarStatus: "failed",
      };
      if (runSync) {
        crawlerRunsRepo.update(localRunId, {
          status: "failed",
          finishedAt: new Date().toISOString(),
          errors: errorEntries,
          meta: failureMeta,
        });
      } else {
        crawlerRunsRepo.create({
          id: localRunId,
          channel,
          query: effectiveKeyword,
          status: "failed",
          meta: failureMeta,
        });
        crawlerRunsRepo.update(localRunId, {
          status: "failed",
          finishedAt: new Date().toISOString(),
          errors: errorEntries,
        });
      }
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
          plannedSources: opts?.plannedSources ?? 0,
          boardsCrawled: 0,
          sourceResults: opts?.sourceResults ?? [],
        },
        { status }
      );
    };

    let offline = false;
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
      if (runSync) {
        crawlerRunsRepo.update(localRunId, { status: "failed", finishedAt: new Date().toISOString() });
      } else {
        crawlerRunsRepo.create({ id: localRunId, channel, query: effectiveKeyword, status: "failed" });
        crawlerRunsRepo.update(localRunId, { status: "failed", finishedAt: new Date().toISOString() });
      }
      return NextResponse.json({
        success: true,
        runId: null,
        status: "offline",
        count: 0,
        jobs: [],
        offline: true,
        concurrency: effectiveConcurrency,
        plannedSources: 0,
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

    if (!runSync) {
      const sidecarRunId = extractSidecarRunId(data);
      if (!sidecarRunId) {
        return failCrawl(502, `${label} did not return a run_id.`);
      }
      if (data.ok === false || data.status === "failed") {
        return failCrawl(502, extractSidecarError(data, 502, "Bad Gateway", label), {
          runId: sidecarRunId,
        });
      }
      const plannedSources =
        typeof data.planned_sources === "number" && Number.isFinite(data.planned_sources)
          ? Math.max(0, Math.floor(data.planned_sources))
          : 0;
      crawlerRunsRepo.create({
        id: sidecarRunId,
        channel,
        query: effectiveKeyword,
        status: "running",
        meta: {
          query: effectiveKeyword,
          filters,
          limit,
          concurrency: effectiveConcurrency,
          saveSearchId,
          plannedSources,
          boardsCrawled: 0,
          sourceResults: [],
          counts: summarizeSourceResults([], plannedSources),
        },
      });
      return NextResponse.json(
        {
          success: true,
          runId: sidecarRunId,
          status: "running",
          plannedSources,
          concurrency: effectiveConcurrency,
          offline: false,
        },
        { status: 202 }
      );
    }

    const sidecarRunId = extractSidecarRunId(data);
    const sourceResults = normalizeSourceResults(data.source_results);
    const sidecarStatus = typeof data.status === "string" ? data.status : undefined;
    const boardsCrawled = isTargetBoards
      ? Number(data.boards_crawled) || targetBoards!.length
      : Number(data.boards_crawled) || 0;

    if (data.ok === false || sidecarStatus === "failed") {
      return failCrawl(502, extractSidecarError(data, 502, "Bad Gateway", label), {
        runId: sidecarRunId,
        plannedSources: boardsCrawled,
        sourceResults,
      });
    }

    const crawledJobs = Array.isArray(data.jobs) ? (data.jobs as CrawlJobLike[]) : [];
    const ingested = ingestCrawlJobs({
      runId: localRunId,
      channel,
      crawledJobs,
      limit,
      filters,
      profile,
      saveSearchId,
      sourceResults,
      sidecarStatus,
      boardsCrawled,
      plannedSources: boardsCrawled,
      concurrency: effectiveConcurrency,
    });

    const responseStatus =
      sidecarStatus === "partial" || sidecarStatus === "skipped" ? sidecarStatus : "completed";

    return NextResponse.json({
      success: true,
      runId: sidecarRunId || localRunId,
      status: responseStatus,
      count: ingested.acceptedCount,
      queued: ingested.queuedCount,
      jobs: ingested.jobs,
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
