import { NextRequest, NextResponse } from "next/server";
import { crawlerRunsRepo } from "@/lib/db";
import {
  AGENT_BASE_URL as agentBase,
  agentHeaders,
  isSidecarTimeoutError,
  isSidecarUnreachable,
} from "@/lib/agentClient";
import {
  extractSidecarError,
  ingestCrawlJobs,
  normalizeSourceResults,
  summarizeSourceResults,
  toRunErrorEntries,
  type CrawlFilterOptions,
  type CrawlJobLike,
  type CrawlSourceResult,
} from "@/lib/crawler/ingest";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const NO_STORE = { "Cache-Control": "no-store" };
const TERMINAL_STATUSES = new Set(["completed", "partial", "skipped", "failed"]);
const FINISHED_SIDECAR_STATUSES = new Set(["success", "partial", "skipped"]);

function readStoredResponse(runId: string) {
  const row = crawlerRunsRepo.get(runId);
  if (!row) return null;
  const meta = crawlerRunsRepo.getMeta(runId) ?? {};
  const sourceResults = normalizeSourceResults(meta.sourceResults);
  const plannedSources =
    typeof meta.plannedSources === "number" && Number.isFinite(meta.plannedSources)
      ? meta.plannedSources
      : sourceResults.length;
  const boardsCrawled =
    typeof meta.boardsCrawled === "number" && Number.isFinite(meta.boardsCrawled)
      ? meta.boardsCrawled
      : sourceResults.filter((item) => item.status === "success" || item.status === "failed").length;
  const concurrency =
    typeof meta.concurrency === "number" && Number.isFinite(meta.concurrency) ? meta.concurrency : 1;
  const counts = summarizeSourceResults(sourceResults, plannedSources);
  const error =
    typeof meta.error === "string" && meta.error
      ? meta.error
      : row.errors?.[0]?.error;

  if (row.status === "failed") {
    return NextResponse.json(
      {
        success: false,
        runId,
        status: "failed",
        offline: false,
        ingested: false,
        error: error || "Crawl failed",
        plannedSources,
        boardsCrawled,
        concurrency,
        count: 0,
        queued: 0,
        fetchedCount: row.fetchedCount,
        acceptedCount: row.acceptedCount,
        duplicateCount: row.duplicateCount,
        counts,
        sourceResults,
        jobs: [],
      },
      { status: 200, headers: NO_STORE }
    );
  }

  if (row.status === "ingesting") {
    return NextResponse.json(
      {
        success: true,
        runId,
        status: "running",
        offline: false,
        ingested: false,
        plannedSources,
        boardsCrawled,
        concurrency,
        count: 0,
        queued: 0,
        counts,
        sourceResults,
        jobs: [],
      },
      { status: 200, headers: NO_STORE }
    );
  }

  const queued =
    typeof meta.queued === "number" && Number.isFinite(meta.queued) ? meta.queued : row.acceptedCount;
  return NextResponse.json(
    {
      success: true,
      runId,
      status: row.status,
      offline: false,
      ingested: Boolean(meta.ingestedAt),
      plannedSources,
      boardsCrawled,
      concurrency,
      count: row.acceptedCount,
      queued,
      fetchedCount: row.fetchedCount,
      acceptedCount: row.acceptedCount,
      duplicateCount: row.duplicateCount,
      counts,
      sourceResults,
      jobs: [],
    },
    { status: 200, headers: NO_STORE }
  );
}

export async function GET(_req: NextRequest, ctx: RouteContext) {
  const { id: rawId } = await ctx.params;
  const runId = rawId?.trim() || "";
  if (!runId) {
    return NextResponse.json({ success: false, error: "Missing crawl run id" }, { status: 400, headers: NO_STORE });
  }

  const row = crawlerRunsRepo.get(runId);
  if (!row) {
    return NextResponse.json(
      { success: false, runId, error: `Crawl run '${runId}' not found` },
      { status: 404, headers: NO_STORE }
    );
  }

  if (TERMINAL_STATUSES.has(row.status)) {
    return readStoredResponse(runId)!;
  }

  if (row.status === "ingesting") {
    return readStoredResponse(runId)!;
  }

  const meta = crawlerRunsRepo.getMeta(runId) ?? {};
  const fallbackPlanned =
    typeof meta.plannedSources === "number" && Number.isFinite(meta.plannedSources) ? meta.plannedSources : 0;
  const fallbackConcurrency =
    typeof meta.concurrency === "number" && Number.isFinite(meta.concurrency) ? meta.concurrency : 1;
  const limit =
    typeof meta.limit === "number" && Number.isFinite(meta.limit)
      ? Math.min(Math.max(meta.limit, 1), 200)
      : 50;
  const filters =
    meta.filters && typeof meta.filters === "object" && !Array.isArray(meta.filters)
      ? (meta.filters as CrawlFilterOptions)
      : undefined;
  const saveSearchId = typeof meta.saveSearchId === "string" && meta.saveSearchId ? meta.saveSearchId : undefined;

  const failRun = (
    httpStatus: number,
    error: string,
    opts?: {
      offline?: boolean;
      plannedSources?: number;
      boardsCrawled?: number;
      concurrency?: number;
      sourceResults?: CrawlSourceResult[];
    }
  ) => {
    const sourceResults = opts?.sourceResults ?? [];
    const plannedSources = opts?.plannedSources ?? fallbackPlanned;
    const boardsCrawled =
      opts?.boardsCrawled ??
      sourceResults.filter((item) => item.status === "success" || item.status === "failed").length;
    const concurrency = opts?.concurrency ?? fallbackConcurrency;
    const counts = summarizeSourceResults(sourceResults, plannedSources);

    // Claim before marking failed so a late failing poll cannot overwrite a completed ingest.
    const claimed = crawlerRunsRepo.claimForIngest(runId);
    if (!claimed) {
      return readStoredResponse(runId)!;
    }
    crawlerRunsRepo.update(runId, {
      status: "failed",
      finishedAt: new Date().toISOString(),
      errors: toRunErrorEntries(sourceResults, error),
      meta: {
        error,
        sidecarStatus: "failed",
        plannedSources,
        boardsCrawled,
        concurrency,
        counts,
        sourceResults,
      },
    });
    return NextResponse.json(
      {
        success: false,
        runId,
        status: "failed",
        offline: Boolean(opts?.offline),
        ingested: false,
        error,
        plannedSources,
        boardsCrawled,
        concurrency,
        count: 0,
        queued: 0,
        counts,
        sourceResults,
        jobs: [],
      },
      { status: httpStatus, headers: NO_STORE }
    );
  };

  let res: Response;
  try {
    res = await fetch(`${agentBase}/crawl/runs/${encodeURIComponent(runId)}`, {
      headers: agentHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    if (isSidecarTimeoutError(err)) {
      return failRun(504, "Crawler agent timed out while checking run status.");
    }
    if (isSidecarUnreachable(err)) {
      return failRun(503, "Crawler agent is unreachable.", { offline: true });
    }
    return failRun(502, err instanceof Error ? err.message : String(err));
  }

  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    const errMsg = extractSidecarError(errData, res.status, res.statusText, "Crawl status");
    return failRun(res.status, errMsg);
  }

  let data: Record<string, unknown>;
  try {
    const parsed: unknown = await res.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return failRun(502, "Crawl status returned an invalid response payload.");
    }
    data = parsed as Record<string, unknown>;
  } catch {
    return failRun(502, "Crawl status returned invalid JSON.");
  }

  const sidecarStatus = typeof data.status === "string" ? data.status : "";
  const sourceResults = normalizeSourceResults(data.source_results);
  const plannedSources =
    typeof data.planned_sources === "number" && Number.isFinite(data.planned_sources)
      ? Math.max(0, Math.floor(data.planned_sources))
      : fallbackPlanned || sourceResults.length;
  const boardsCrawled =
    typeof data.boards_crawled === "number" && Number.isFinite(data.boards_crawled)
      ? Math.max(0, Math.floor(data.boards_crawled))
      : sourceResults.filter((item) => item.status === "success" || item.status === "failed").length;
  const concurrency =
    typeof data.concurrency === "number" && Number.isFinite(data.concurrency)
      ? Math.max(1, Math.min(Math.floor(data.concurrency), 16))
      : fallbackConcurrency;
  const counts = summarizeSourceResults(sourceResults, plannedSources);

  if (sidecarStatus === "running") {
    return NextResponse.json(
      {
        success: true,
        runId,
        status: "running",
        offline: false,
        ingested: false,
        plannedSources,
        boardsCrawled,
        concurrency,
        count: 0,
        queued: 0,
        counts,
        sourceResults,
        jobs: [],
      },
      { status: 200, headers: NO_STORE }
    );
  }

  if (data.ok === false || sidecarStatus === "failed") {
    return failRun(200, extractSidecarError(data, 502, "Bad Gateway", "Crawl"), {
      plannedSources,
      boardsCrawled,
      concurrency,
      sourceResults,
    });
  }

  if (!FINISHED_SIDECAR_STATUSES.has(sidecarStatus)) {
    return failRun(502, `Crawl status returned unknown status '${sidecarStatus || "empty"}'.`, {
      plannedSources,
      boardsCrawled,
      concurrency,
      sourceResults,
    });
  }

  const claimed = crawlerRunsRepo.claimForIngest(runId);
  if (!claimed) {
    return readStoredResponse(runId)!;
  }

  const crawledJobs = Array.isArray(data.jobs) ? (data.jobs as CrawlJobLike[]) : [];
  try {
    const ingested = ingestCrawlJobs({
      runId,
      channel: row.channel || "all",
      crawledJobs,
      limit,
      filters,
      saveSearchId,
      sourceResults,
      sidecarStatus,
      boardsCrawled,
      plannedSources,
      concurrency,
    });
    return NextResponse.json(
      {
        success: true,
        runId,
        status: ingested.status,
        offline: false,
        ingested: true,
        plannedSources: ingested.counts.planned,
        boardsCrawled,
        concurrency,
        count: ingested.acceptedCount,
        queued: ingested.queuedCount,
        fetchedCount: ingested.fetchedCount,
        acceptedCount: ingested.acceptedCount,
        duplicateCount: ingested.duplicateCount,
        counts: ingested.counts,
        sourceResults,
        jobs: ingested.jobs,
      },
      { status: 200, headers: NO_STORE }
    );
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    crawlerRunsRepo.update(runId, {
      status: "failed",
      finishedAt: new Date().toISOString(),
      errors: [{ sourceId: "ingest", error: errMsg, recoverable: false }],
      meta: {
        error: errMsg,
        sidecarStatus: "failed",
        plannedSources,
        boardsCrawled,
        concurrency,
        counts,
        sourceResults,
      },
    });
    return NextResponse.json(
      {
        success: false,
        runId,
        status: "failed",
        offline: false,
        ingested: false,
        error: errMsg,
        plannedSources,
        boardsCrawled,
        concurrency,
        count: 0,
        queued: 0,
        counts,
        sourceResults,
        jobs: [],
      },
      { status: 500, headers: NO_STORE }
    );
  }
}
