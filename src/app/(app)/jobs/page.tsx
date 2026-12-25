"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  LayoutGrid,
  CreditCard,
  Zap,
  Radio,
  FilterX,
  CheckCircle2,
  CircleAlert,
} from "lucide-react";
import { useApp, type BatchResult } from "@/context/AppContext";
import { JobApplication, EmployerReview } from "@/types";
import { useToast } from "@/components/ui/Toaster";
import { Button } from "@/components/ui/Button";
import { JobSwipeDeck } from "@/components/crawler/JobSwipeDeck";
import { JobMatrixView } from "@/components/crawler/JobMatrixView";
import { EmployerReviewModal } from "@/components/crawler/EmployerReviewModal";
import CompanyDiscoveryModal from "@/components/crawler/CompanyDiscoveryModal";
import { dedupKey, collapseDuplicateJobs } from "@/lib/dedup";
import { BoardLiveGrid } from "@/components/crawler/BoardLiveCard";
import CrawlerDiscoveryControls from "@/components/crawler/CrawlerDiscoveryControls";
import type { ChannelKey } from "@/components/crawler/CrawlerChannelBar";
import type { CrawlerFacetFilters, CrawlerSourcePublic } from "@/lib/crawler/contracts";
import { persistNotification } from "@/lib/notificationsClient";
import { getStoredWorkspacePrefs, sendDesktopNotification, useFeatures } from "@/lib/workspacePrefs";
import { readJsonResponse } from "@/lib/errors";

interface CrawlSourceResult {
  id?: string;
  name?: string;
  source_id?: string;
  source_name?: string;
  status: "success" | "warning" | "failed" | "skipped";
  found?: number;
  matched?: number;
  error?: string | null;
  screenshot?: string;
  cloudinary?: string;
}

interface CrawlSummary {
  runId: string | null;
  startedAt: string;
  finishedAt: string;
  boardsCrawled: number;
  found: number;
  keyword: string;
  concurrency: number;
  sources: CrawlSourceResult[];
}

interface CrawlCounts {
  planned: number;
  completed: number;
  success: number;
  failed: number;
  skipped: number;
  found: number;
  matched: number;
}

interface CrawlApiResponse {
  success?: boolean;
  offline?: boolean;
  error?: string;
  runId?: string | null;
  status?: string;
  plannedSources?: number;
  count?: number;
  queued?: number;
  counts?: CrawlCounts;
  jobs?: JobApplication[];
  concurrency?: number;
  boardsCrawled?: number;
  sourceResults?: CrawlSourceResult[];
}

interface ActiveCrawlMeta {
  runId: string;
  startedAt: string;
  keyword: string;
  concurrency: number;
  plannedSources: number;
}

function sourceLabel(source: CrawlSourceResult): string {
  return source.name || source.source_name || source.id || source.source_id || "source";
}

function formatSourceReasons(list: CrawlSourceResult[]): string {
  return list
    .map((source) => {
      const label = sourceLabel(source);
      return source.error ? `${label}: ${source.error}` : label;
    })
    .join("; ");
}
interface CrawlNotice {
  tone: "success" | "info" | "warning" | "error";
  title: string;
  detail: string;
}
interface InboxCounts {
  new: number;
  seen: number;
  saved: number;
  dismissed: number;
  total: number;
  pending: number;
}
export default function JobsPage() {
  const router = useRouter();
  const { agent: agentOn } = useFeatures();
  const {
    profile,
    triggerAutoApplyBatch,
    triggerMatchBatch,
    adoptApplications,
    cloudinarySettings,
    refreshData,
  } = useApp();
  const { success, error, warn } = useToast();

  // Defaults from Settings → Workspace → Defaults & display (localStorage; server falls back to deck).
  const [viewMode, setViewMode] = useState<"deck" | "matrix">(() => getStoredWorkspacePrefs().jobsView);
  // Discovery Inbox: unreviewed crawler queue. Crawling only enqueues;
  // swipe-right promotes into the tracker, swipe-left dismisses the inbox row.
  const [jobs, setJobs] = useState<JobApplication[]>([]);
  const [inboxCounts, setInboxCounts] = useState<InboxCounts>({ new: 0, seen: 0, saved: 0, dismissed: 0, total: 0, pending: 0 });
  const [inboxLoading, setInboxLoading] = useState(true);
  const [crawling, setCrawling] = useState(false);
  const [offline, setOffline] = useState(false);
  const [checked, setChecked] = useState(false);
  const [workerCount] = useState<number>(1);
  const [keyword, setKeyword] = useState(profile.targetTitle?.trim() || "developer");
  const [channel, setChannel] = useState<ChannelKey>("all");
  const [facets, setFacets] = useState<CrawlerFacetFilters>({});
  const [crawlLimit, setCrawlLimit] = useState(() => getStoredWorkspacePrefs().crawlLimit);
  const [sources, setSources] = useState<CrawlerSourcePublic[]>([]);
  const [lastCrawl, setLastCrawl] = useState<CrawlSummary | null>(null);
  const [liveRunId, setLiveRunId] = useState<string | null>(null);
  const [liveSourceResults, setLiveSourceResults] = useState<CrawlSourceResult[]>([]);
  const [activeConcurrency, setActiveConcurrency] = useState<number>(1);
  const activeRunRef = useRef<ActiveCrawlMeta | null>(null);
  const [crawlNotice, setCrawlNotice] = useState<CrawlNotice | null>(null);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [reviewJob, setReviewJob] = useState<JobApplication | null>(null);
  const [reviewData, setReviewData] = useState<EmployerReview | null>(null);
  const [discoveryModalOpen, setDiscoveryModalOpen] = useState(false);

  const fetchInbox = useCallback(async () => {
    setInboxLoading(true);
    try {
      const res = await fetch("/api/discovery/inbox?status=pending&limit=200", { cache: "no-store" });
      const data = await readJsonResponse<{ success?: boolean; jobs?: JobApplication[]; counts?: InboxCounts; error?: string }>(res);
      if (res.ok && data?.success) {
        setJobs(collapseDuplicateJobs(data.jobs || []));
        if (data.counts) setInboxCounts(data.counts);
      } else if (!res.ok) {
        warn(data?.error || `Inbox load failed (HTTP ${res.status}).`);
      }
    } catch (err) {
      warn(err instanceof Error ? err.message : "Failed to load Discovery Inbox.");
    } finally {
      setInboxLoading(false);
    }
  }, [warn]);

  const queueKey = useCallback((job: JobApplication) => job.canonicalKey || dedupKey(job), []);

  const decideInbox = useCallback(
    async (job: JobApplication, outcome: "saved" | "dismissed", reason?: string) => {
      const canonicalKey = queueKey(job);
      if (!canonicalKey) return null;
      try {
        const res = await fetch("/api/discovery/decide", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ canonicalKey, outcome, reason }),
        });
        const data = await readJsonResponse<{ success?: boolean; job?: JobApplication; counts?: InboxCounts; error?: string }>(res);
        if (!res.ok || !data?.success) throw new Error(data?.error || `Decision failed (HTTP ${res.status}).`);
        setJobs((prev) => prev.filter((j) => queueKey(j) !== canonicalKey));
        if (data.counts) setInboxCounts(data.counts);
        return data;
      } catch (err) {
        error(err instanceof Error ? err.message : "Failed to record decision.");
        return null;
      }
    },
    [queueKey, error]
  );

  const finishCrawl = useCallback(
    async (data: CrawlApiResponse, meta: ActiveCrawlMeta) => {
      const sourceResults = data.sourceResults || [];
      const count = Number(data.count || 0);
      const boardsCrawled = Number(data.boardsCrawled || 0);
      const failedSources = sourceResults.filter((source) => source.status === "failed" || source.status === "warning");
      const skippedSources = sourceResults.filter((source) => source.status === "skipped");

      setLiveSourceResults(sourceResults);
      setLastCrawl({
        runId: data.runId || meta.runId || null,
        startedAt: meta.startedAt,
        finishedAt: new Date().toISOString(),
        boardsCrawled,
        found: count,
        keyword: meta.keyword,
        concurrency: Number(data.concurrency || meta.concurrency),
        sources: sourceResults,
      });

      if (data.offline) {
        setOffline(true);
        const message = data.error || "Start the local crawler agent and retry discovery.";
        setCrawlNotice({ tone: "error", title: "Crawler agent unavailable", detail: message });
        error(message);
        return;
      }

      if (data.status === "failed" || data.success === false) {
        const detail =
          data.error ||
          (failedSources.length
            ? formatSourceReasons(failedSources)
            : "All enabled sources failed.");
        setCrawlNotice({ tone: "error", title: "Discovery failed", detail });
        error(detail);
        return;
      }

      setOffline(false);
      await fetchInbox();
      if (count > 0) {
        const queued = Number(data.queued ?? count);
        if (failedSources.length > 0) {
          const detail = `Queued ${queued} role${queued === 1 ? "" : "s"} from ${boardsCrawled} source${boardsCrawled === 1 ? "" : "s"} for “${meta.keyword}”. Failed: ${formatSourceReasons(failedSources)}.`;
          setCrawlNotice({
            tone: "warning",
            title: `Discovery partial — ${queued} role${queued === 1 ? "" : "s"} queued (${failedSources.length} source${failedSources.length === 1 ? "" : "s"} failed)`,
            detail,
          });
          warn(detail);
        } else {
          setCrawlNotice({
            tone: "success",
            title: `Discovery complete — ${queued} role${queued === 1 ? "" : "s"} queued in the inbox`,
            detail: `Searched ${boardsCrawled} enabled sources for “${meta.keyword}”. Swipe right to save keepers to Your Applications.`,
          });
          success(`Queued ${queued} fresh job opportunit${queued === 1 ? "y" : "ies"} in the Discovery Inbox.`);
        }
        void persistNotification({
          title: failedSources.length > 0 ? "Crawl completed with errors" : "Crawl complete",
          message: `Found ${count} fresh roles for "${meta.keyword}"`,
          kind: failedSources.length > 0 ? "warning" : "success",
          link: "/jobs",
        });
        // OS-level ping only when enabled in Settings → Workspace (never prompts from here).
        void sendDesktopNotification("HUNTFLOW crawl complete", `Found ${count} fresh roles for "${meta.keyword}"`);
      } else {
        const problemSources = failedSources.length > 0 ? failedSources : skippedSources;
        const detail = problemSources.length
          ? `${problemSources.length} source${problemSources.length === 1 ? "" : "s"} ${failedSources.length > 0 ? "reported errors" : "were skipped"}: ${formatSourceReasons(problemSources)}.`
          : `No enabled source returned a role matching “${meta.keyword}”.`;
        setCrawlNotice({ tone: problemSources.length ? "warning" : "info", title: "Discovery finished with no matches", detail });
        warn(detail);
      }
      void refreshData();
    },
    [error, fetchInbox, refreshData, success, warn]
  );

  const runCrawl = useCallback(async () => {
    const startedAt = new Date().toISOString();
    const searchTerm = keyword.trim() || "developer";
    const concurrency = cloudinarySettings.concurrency || 1;
    setCrawling(true);
    setOffline(false);
    setLiveRunId(null);
    setLiveSourceResults([]);
    setActiveConcurrency(concurrency);
    activeRunRef.current = null;
    setCrawlNotice(null);
    try {
      const res = await fetch("/api/crawl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel: channel === "without_whiteboards" ? "ats" : channel,
          keyword: searchTerm,
          filters: {
            ...facets,
            interviewStyle: channel === "without_whiteboards" ? "without_whiteboards" : undefined,
          },
          limit: crawlLimit,
          concurrency,
        }),
      });
      const data = await readJsonResponse<CrawlApiResponse>(res);
      if (!data) throw new Error(`Crawler returned an empty response (HTTP ${res.status}).`);
      if (!res.ok) throw new Error(data.error || `Crawl failed (HTTP ${res.status}).`);

      if (data.offline) {
        setOffline(true);
        const message = data.error || "Start the local crawler agent and retry discovery.";
        setCrawlNotice({ tone: "error", title: "Crawler agent unavailable", detail: message });
        error(message);
        setCrawling(false);
        return;
      }

      if ((res.status === 202 || data.status === "running") && data.runId) {
        const nextConcurrency = Number(data.concurrency || concurrency);
        activeRunRef.current = {
          runId: data.runId,
          startedAt,
          keyword: searchTerm,
          concurrency: nextConcurrency,
          plannedSources: Number(data.plannedSources || 0),
        };
        setActiveConcurrency(nextConcurrency);
        setLiveRunId(data.runId);
        return;
      }

      await finishCrawl(data, {
        runId: data.runId || "",
        startedAt,
        keyword: searchTerm,
        concurrency: Number(data.concurrency || concurrency),
        plannedSources: Number(data.plannedSources || data.boardsCrawled || 0),
      });
      setCrawling(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Crawl failed — agent offline.";
      setCrawlNotice({ tone: "error", title: "Discovery failed", detail: message });
      error(message);
      if (err instanceof TypeError) setOffline(true);
      setCrawling(false);
    }
  }, [channel, facets, keyword, crawlLimit, cloudinarySettings.concurrency, error, finishCrawl]);

  useEffect(() => {
    if (!crawling || !liveRunId) return;
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const res = await fetch(`/api/crawl/runs/${encodeURIComponent(liveRunId)}`, { cache: "no-store" });
        const data = await readJsonResponse<CrawlApiResponse>(res);
        if (cancelled) return;

        if (Array.isArray(data?.sourceResults)) {
          setLiveSourceResults(data.sourceResults);
        }

        const meta = activeRunRef.current ?? {
          runId: liveRunId,
          startedAt: new Date().toISOString(),
          keyword: keyword.trim() || "developer",
          concurrency: activeConcurrency,
          plannedSources: Number(data?.plannedSources || 0),
        };

        if (!res.ok) {
          const message = data?.error || `Crawl status check failed (HTTP ${res.status}).`;
          activeRunRef.current = null;
          setLastCrawl({
            runId: liveRunId,
            startedAt: meta.startedAt,
            finishedAt: new Date().toISOString(),
            boardsCrawled: Number(data?.boardsCrawled || 0),
            found: 0,
            keyword: meta.keyword,
            concurrency: Number(data?.concurrency || meta.concurrency),
            sources: data?.sourceResults || [],
          });
          setCrawlNotice({ tone: "error", title: "Discovery failed", detail: message });
          error(message);
          if (data?.offline) setOffline(true);
          setCrawling(false);
          return;
        }

        if (!data || data.status === "running") {
          timeoutId = setTimeout(() => {
            void poll();
          }, 2000);
          return;
        }

        activeRunRef.current = null;
        await finishCrawl(data, meta);
        if (!cancelled) setCrawling(false);
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Failed to check crawl status.";
        activeRunRef.current = null;
        setCrawlNotice({ tone: "error", title: "Discovery failed", detail: message });
        error(message);
        if (err instanceof TypeError) setOffline(true);
        setCrawling(false);
      }
    };

    timeoutId = setTimeout(() => {
      void poll();
    }, 2000);

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [crawling, liveRunId, activeConcurrency, keyword, error, finishCrawl]);

  const handleToggleSource = useCallback(async (id: string, enabled: boolean) => {
    try {
      const res = await fetch(`/api/crawl/sources/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.success === false) throw new Error(data?.error || `Could not update source (HTTP ${res.status}).`);
      setSources((prev: CrawlerSourcePublic[]) => prev.map((s: CrawlerSourcePublic) => (s.id === id ? { ...s, enabled } : s)));
    } catch (err) {
      error(err instanceof Error ? err.message : "Could not update source.");
    }
  }, [error]);

  const handleSaveSearch = useCallback(async () => {
    try {
      const res = await fetch("/api/crawl/saved-searches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `${keyword} (${channel})`,
          channel: channel === "without_whiteboards" ? "ats" : channel,
          query: {
            keyword,
            facets: { ...facets, interviewStyle: channel === "without_whiteboards" ? "without_whiteboards" : undefined },
          },
          cadenceMinutes: 180,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.success === false) throw new Error(data?.error || `Could not save the search (HTTP ${res.status}).`);
      success("Saved search registered. Monitoring runs when the background crawler worker is active.");
    } catch (err) {
      error(err instanceof Error ? err.message : "Could not save the search.");
    }
  }, [keyword, channel, facets, success, error]);

  const handleIngestCompany = useCallback(
    async (token: string, provider: string, name: string) => {
      try {
        const res = await fetch("/api/crawl", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            channel: "ats",
            targetBoards: [{ provider, token, companyName: name }],
            limit: 50,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.success) throw new Error(data?.error || `Could not ingest ${name} (HTTP ${res.status}).`);
        await fetchInbox();
        success(`Ingested roles directly from ${name} into the Discovery Inbox!`);
        void refreshData();
      } catch (err) {
        error(err instanceof Error ? err.message : "Failed to ingest company roles");
      }
    },
    [success, error, refreshData, fetchInbox]
  );
  /* Boot checks health and loads sources */
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      try {
        const health = await fetch("/api/agent/health", { cache: "no-store" });
        if (cancelled) return;
        if (!health.ok) {
          setOffline(true);
          setChecked(true);
          return;
        }
        if (!cancelled) setChecked(true);
      } catch {
        if (!cancelled) {
          setOffline(true);
          setChecked(true);
        }
      }
    };
    const loadInbox = async () => {
      await fetchInbox();
    };
    const loadSources = async () => {
      try {
        const res = await fetch("/api/crawl/sources", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        setSources(data.sources || []);
      } catch {
        // ignore
      }
    };
    void loadInbox();
    void loadSources();
    void boot();
    return () => {
      cancelled = true;
    };
  }, [fetchInbox]);

  // Promote an inbox card into the tracker (wishlist) via the decide API.
  // Returns the promoted tracker job, or null when the decision failed.
  const promoteInbox = useCallback(
    async (job: JobApplication): Promise<JobApplication | null> => {
      const data = await decideInbox(job, "saved");
      const promoted = data?.job ?? null;
      // The server already stored it; put it in app state now so the batch triggers can find it.
      if (promoted) adoptApplications([promoted]);
      return promoted;
    },
    [decideInbox, adoptApplications]
  );

  const reportBatch = useCallback(
    (verb: string, result: BatchResult) => {
      if (result.failed === 0) {
        success(`${verb}: ${result.completed} job(s) finished.`);
        return;
      }
      const reasons = [...new Set(result.failures.map((f) => f.message))].slice(0, 3).join("; ");
      error(`${verb}: ${result.failed} of ${result.completed + result.failed} job(s) failed. ${reasons}`);
    },
    [success, error]
  );

  const autoApplyPromoted = useCallback(
    async (job: JobApplication) => {
      const promoted = await promoteInbox(job);
      if (promoted) reportBatch("Auto-apply", await triggerAutoApplyBatch([promoted.id], { submit: false }));
    },
    [promoteInbox, triggerAutoApplyBatch, reportBatch]
  );

  const handleTailorJob = useCallback(
    (job: JobApplication) => {
      void (async () => {
        const promoted = await promoteInbox(job);
        const targetId = promoted?.id ?? job.id;
        router.push(`/resume?job=${encodeURIComponent(targetId)}`);
      })();
    },
    [promoteInbox, router]
  );

  const handleSave = useCallback(
    (job: JobApplication) => {
      void (async () => {
        const data = await decideInbox(job, "saved");
        if (!data) return;
        const saved = data.job ?? job;
        success(`Saved ${saved.title} to Your Applications.`);
        void persistNotification({ title: "Saved to tracker", message: `${saved.title} @ ${saved.company} — saved to wishlist`, kind: "success", link: "/tracker" });
        void refreshData();
      })();
    },
    [decideInbox, success, refreshData]
  );

  const handleRunEmployerReview = useCallback(
    async (job: JobApplication) => {
      setReviewJob(job);
      setReviewModalOpen(true);
      try {
        const res = await fetch("/api/agent/employer-review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: job.title,
            company: job.company,
            jobDescription: job.jobDescription,
            url: job.url,
            userSkills: profile.skills,
            userSummary: profile.summary || profile.targetTitle,
            jobId: job.id,
          }),
        });
        const data = await res.json();
        if (res.ok && data.success && data.review) {
          setReviewData(data.review);
        } else {
          error(data.error || "Failed to generate employer review");
        }
      } catch (err) {
        error(err instanceof Error ? err.message : "Failed to run Employer Simulator.");
      }
    },
    [profile, error]
  );

  const handleOpenEmployerReview = useCallback(
    (job: JobApplication) => {
      setReviewJob(job);
      if (job.employerReview) {
        setReviewData(job.employerReview);
        setReviewModalOpen(true);
      } else {
        void handleRunEmployerReview(job);
      }
    },
    [handleRunEmployerReview]
  );

  const handleReviewed = useCallback(
    (job: JobApplication, reason?: string) => {
      void (async () => {
        const data = await decideInbox(job, "dismissed", reason ?? "generic");
        if (!data) return;
        if (reason && reason !== "generic") {
          warn(`Dismissed: learned preference "${reason.replace("_", " ")}" for future filter tuning.`);
        }
        void refreshData();
      })();
    },
    [decideInbox, warn, refreshData]
  );

  const handleBatchSave = useCallback(
    (selected: JobApplication[]) => {
      void (async () => {
        let savedCount = 0;
        for (const j of selected) {
          const data = await decideInbox(j, "saved");
          if (data) savedCount++;
        }
        success(`Saved ${savedCount} job(s) to Your Applications.`);
        void refreshData();
      })();
    },
    [decideInbox, success, refreshData]
  );

  const handleBatchAutoApply = useCallback(
    async (selected: JobApplication[]) => {
      const ids: string[] = [];
      for (const j of selected) {
        const promoted = await promoteInbox(j);
        if (promoted) ids.push(promoted.id);
      }
      if (ids.length === 0) {
        warn("Nothing to auto-apply — inbox decisions failed.");
        return;
      }
      success(`Dispatched parallel auto-apply workers for ${ids.length} roles…`);
      reportBatch("Auto-apply", await triggerAutoApplyBatch(ids, { submit: false }));
      void refreshData();
    },
    [promoteInbox, triggerAutoApplyBatch, reportBatch, success, warn, refreshData]
  );

  const handleBatchMatch = useCallback(
    async (selected: JobApplication[]) => {
      const ids: string[] = [];
      for (const j of selected) {
        const promoted = await promoteInbox(j);
        if (promoted) ids.push(promoted.id);
      }
      if (ids.length === 0) {
        warn("Nothing to analyze — inbox decisions failed.");
        return;
      }
      success(`Running parallel AI ATS match analysis on ${ids.length} jobs…`);
      reportBatch("ATS match analysis", await triggerMatchBatch(ids));
      void refreshData();
    },
    [promoteInbox, triggerMatchBatch, reportBatch, success, warn, refreshData]
  );
  /* Inbox rows are server-filtered to pending (new/seen); facets narrow client-side. */
  const visibleJobs = useMemo(() => {
    return jobs.filter((j: JobApplication) => {
      if (facets.workModes && facets.workModes.length > 0 && j.workMode && !facets.workModes.includes(j.workMode)) {
        return false;
      }
      if (facets.seniorities && facets.seniorities.length > 0 && j.seniority && !facets.seniorities.includes(j.seniority)) {
        return false;
      }
      if (facets.salaryMin && j.salaryMax && j.salaryMax < facets.salaryMin) {
        return false;
      }
      if (facets.visaSignals?.includes("explicit") && j.visaSignal !== "explicit") {
        return false;
      }
      if (facets.techTags && facets.techTags.length > 0) {
        const jobTags = new Set((j.techTags || []).map((t: string) => t.toLowerCase()));
        const hasOverlap = facets.techTags.some((t: string) => jobTags.has(t.toLowerCase()));
        if (!hasOverlap && (j.techTags?.length ?? 0) > 0) return false;
      }
      return true;
    });
  }, [jobs, facets]);

  const liveSources = useMemo(
    () =>
      sources.map((s: CrawlerSourcePublic) => ({
        id: s.id,
        name: s.name,
        category: s.channel,
        type: "static" as const,
        url: s.attribution?.url || "",
        enabledByDefault: s.enabled,
      })),
    [sources]
  );

  const enabledSourceIds = useMemo(
    () => new Set(sources.filter((s: CrawlerSourcePublic) => s.enabled).map((s: CrawlerSourcePublic) => s.id)),
    [sources]
  );

  const hasZeroFilterResult = jobs.length > 0 && visibleJobs.length === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--paper)]">
            Discovery Inbox
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-dim">
            Unreviewed crawler discoveries — swipe right to save keepers to Your Applications, left to dismiss. Crawling only queues here; it never touches your tracker. Saved roles appear in /tracker.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold ${offline ? "border-[var(--coral)]/40 bg-[var(--coral)]/10 text-[var(--coral)]" : "border-[var(--chartreuse)]/40 bg-[var(--chartreuse)]/10 text-[var(--chartreuse)]"}`}>
            <Radio className={`h-3.5 w-3.5 ${crawling ? "animate-pulse" : ""}`} />
            {!checked ? "Checking agent" : offline ? "Agent offline" : crawling ? "Crawl running" : "Network ready"}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-white/[0.02] px-3 py-1.5 font-mono text-[11px] text-dim">
            <Zap className="h-3.5 w-3.5" /> {workerCount} workers max
          </span>
        </div>
      </div>

      <CrawlerDiscoveryControls
        keyword={keyword}
        onKeywordChange={setKeyword}
        channel={channel}
        onChannelChange={setChannel}
        facets={facets}
        onFacetsChange={setFacets}
        onClearFacets={() => setFacets({})}
        crawlLimit={crawlLimit}
        onCrawlLimitChange={setCrawlLimit}
        sources={sources}
        onToggleSource={handleToggleSource}
        onStart={() => void runCrawl()}
        onSaveSearch={() => void handleSaveSearch()}
        crawling={crawling}
        checked={checked}
        offline={offline}
        onOpenCompanyDiscovery={() => setDiscoveryModalOpen(true)}
      />
      {crawlNotice && (
        <section
          role="status"
          aria-live="polite"
          data-testid="crawl-feedback"
          className={`rounded-2xl border p-4 ${crawlNotice.tone === "success"
            ? "border-[var(--chartreuse)]/30 bg-[var(--chartreuse)]/[0.06]"
            : crawlNotice.tone === "error"
              ? "border-[var(--coral)]/30 bg-[var(--coral)]/[0.06]"
              : "border-[var(--amber)]/30 bg-[var(--amber)]/[0.06]"}`}
        >
          <div className="flex items-start gap-3">
            {crawlNotice.tone === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--chartreuse)]" />
            ) : (
              <CircleAlert className={`mt-0.5 h-4 w-4 shrink-0 ${crawlNotice.tone === "error" ? "text-[var(--coral)]" : "text-[var(--amber)]"}`} />
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--paper)]">{crawlNotice.title}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-dim">{crawlNotice.detail}</p>
              {lastCrawl && (
                <p className="mt-2 font-mono text-[10px] text-dim">
                  Last run: {lastCrawl.keyword} · {lastCrawl.boardsCrawled} sources · {lastCrawl.found} roles · {lastCrawl.concurrency} worker{lastCrawl.concurrency === 1 ? "" : "s"}
                </p>
              )}
              {lastCrawl?.sources.some((source) => source.status === "failed" || source.status === "warning" || source.status === "skipped") && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {lastCrawl.sources
                    .filter((source) => source.status === "failed" || source.status === "warning" || source.status === "skipped")
                    .map((source) => {
                      const isSkipped = source.status === "skipped";
                      return (
                        <span
                          key={`${source.status}-${source.id || source.source_id || source.name || source.source_name}`}
                          className={`rounded-full border px-2 py-0.5 text-[10px] ${
                            isSkipped
                              ? "border-[var(--amber)]/25 bg-[var(--amber)]/10 text-[var(--amber)]"
                              : "border-[var(--coral)]/20 bg-[var(--coral)]/10 text-[var(--coral)]"
                          }`}
                        >
                          {sourceLabel(source)}
                          {source.error ? `: ${source.error}` : ""}
                        </span>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {crawling && (
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--ink-card)]/40 p-5">
          <div className="mb-3 flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--chartreuse)]" />
            <span className="text-[11px] font-bold uppercase tracking-[0.15em] text-[var(--paper)]">Live crawler telemetry</span>
            <span className="font-mono text-[10px] text-dim">run {liveRunId ?? "active"}</span>
          </div>
          <BoardLiveGrid
            runId={liveRunId ?? lastCrawl?.runId ?? null}
            sources={liveSources}
            concurrency={activeConcurrency}
            selectedIds={enabledSourceIds}
            sourceResults={liveSourceResults.filter((s): s is CrawlSourceResult & { id: string } => Boolean(s.id)).map((s) => ({
              id: s.id,
              name: s.name,
              status: s.status,
              found: s.found,
              matched: s.matched,
              error: s.error,
              screenshot: s.screenshot,
              cloudinary: s.cloudinary,
            }))}
          />
        </section>
      )}

      {/* Zero filter state */}
      {hasZeroFilterResult && (
        <div className="p-8 rounded-3xl border border-[var(--line)] bg-white/[0.015] text-center space-y-3">
          <FilterX className="h-8 w-8 text-[var(--amber)] mx-auto" />
          <h3 className="text-sm font-semibold text-[var(--paper)]">No postings match current active filters</h3>
          <p className="text-xs text-[var(--paper-dim)] max-w-md mx-auto">
            {jobs.length} roles are waiting in the inbox, but active region, seniority, visa, or salary filters filtered them out.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => setFacets({})}
            className="text-xs border-[var(--line)] text-[var(--paper)]"
          >
            Clear active filters
          </Button>
        </div>
      )}

      {/* Main Jobs Workspace */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-bold text-[var(--paper)]">
            Discovery Inbox ({visibleJobs.length})
          </h2>
          <span className="font-mono text-[11px] text-dim">
            {inboxCounts.pending} pending · {inboxCounts.saved} saved · {inboxCounts.dismissed} dismissed
          </span>
          {jobs.length > visibleJobs.length && (
            <span className="text-xs text-dim">
              ({jobs.length - visibleJobs.length} hidden by filters)
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-xl border border-[var(--line)] bg-white/[0.02] p-0.5">
            <button
              onClick={() => setViewMode("deck")}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                viewMode === "deck"
                  ? "bg-[var(--chartreuse)] text-[var(--ink)]"
                  : "text-dim hover:text-[var(--paper)]"
              }`}
            >
              <CreditCard className="h-3.5 w-3.5" />
              <span>Deck</span>
            </button>
            <button
              onClick={() => setViewMode("matrix")}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                viewMode === "matrix"
                  ? "bg-[var(--chartreuse)] text-[var(--ink)]"
                  : "text-dim hover:text-[var(--paper)]"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>Matrix</span>
            </button>
          </div>
        </div>
      </div>
      {visibleJobs.length === 0 && !hasZeroFilterResult && !crawling && !inboxLoading && (
        <section
          data-testid="crawl-empty-state"
          className="rounded-3xl border border-dashed border-[var(--line)] bg-white/[0.015] p-8 text-center"
        >
          <FilterX className="mx-auto h-8 w-8 text-dim" />
          <h3 className="mt-3 text-sm font-semibold text-[var(--paper)]">Inbox zero — no unreviewed discoveries</h3>
          <p className="mx-auto mt-2 max-w-lg text-xs leading-relaxed text-dim">
            Run Discovery above to queue fresh roles, or enable the worker for continuous background crawling. Swipe right to save keepers to Your Applications — HUNTFLOW never invents postings.
          </p>
          {offline && (
            <p className="mx-auto mt-3 max-w-lg text-xs leading-relaxed text-[var(--amber)]">
              Discovery needs the crawler sidecar, which is off. Start it with <code>npm run dev</code>, or with Docker: <code>docker compose --profile agent up</code>.
            </p>
          )}
        </section>
      )}

      {visibleJobs.length > 0 && viewMode === "deck" && (
        <JobSwipeDeck
          jobs={visibleJobs}
          removesOnDecision
          onSave={handleSave}
          onAutoApply={agentOn ? autoApplyPromoted : undefined}
          onTailor={handleTailorJob}
          onReviewed={(job: JobApplication, reason?: string) => handleReviewed(job, reason)}
          onRunEmployerReview={handleOpenEmployerReview}
        />
      )}

      {visibleJobs.length > 0 && viewMode === "matrix" && (
        <JobMatrixView
          jobs={visibleJobs}
          onSave={handleSave}
          onAutoApply={agentOn ? autoApplyPromoted : undefined}
          onTailor={handleTailorJob}
          onBatchSave={handleBatchSave}
          onBatchAutoApply={agentOn ? handleBatchAutoApply : undefined}
          onBatchMatch={handleBatchMatch}
        />
      )}

      <CompanyDiscoveryModal
        isOpen={discoveryModalOpen}
        onClose={() => setDiscoveryModalOpen(false)}
        onIngestCompany={handleIngestCompany}
      />

      <EmployerReviewModal
        open={reviewModalOpen}
        onClose={() => setReviewModalOpen(false)}
        job={reviewJob}
        review={reviewData}
        onTailor={handleTailorJob}
      />
    </div>
  );
}
