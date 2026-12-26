import { NextRequest, NextResponse } from "next/server";
import { POST as crawlPost } from "@/app/api/crawl/route";
import { TASK_IDS, type TaskId } from "@/lib/automation/config";
import type { TaskDeps } from "@/lib/automation/tasks";
import { automationConfig, tick } from "@/lib/automation/tick";
import { bgJobsRepo, metaRepo } from "@/lib/db";
import { readBody, toErrorMessage } from "@/lib/errors";
import { budgetStatus } from "@/lib/llm/budget";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const WORKER_SEEN_KEY = "worker_seen_at";

/** Automation crawls through the same route as the Jobs page, so ingest and dedupe are identical. */
async function runCrawl(body: object) {
  const res = await crawlPost(
    new NextRequest("http://localhost/api/crawl", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, wait: true }),
    }),
  );
  const data = (await res.json()) as { success?: boolean; offline?: boolean; error?: string; count?: number; queued?: number };
  if (data.offline) throw new Error("The crawler sidecar is not running.");
  if (!res.ok || data.success !== true) throw new Error(data.error ?? `Crawl failed (${res.status})`);
  return { found: data.count ?? 0, queued: data.queued ?? 0 };
}

const deps: TaskDeps = {
  crawl(search) {
    const query = JSON.parse(search.queryJson || "{}") as { keyword?: string; facets?: object };
    return runCrawl({
      channel: search.channel,
      keyword: query.keyword?.trim() || "developer",
      filters: query.facets ?? {},
      saveSearchId: search.id,
    });
  },
  crawlBoards: (targetBoards) => runCrawl({ channel: "ats", targetBoards }),
};

export async function GET() {
  return NextResponse.json({
    config: automationConfig(),
    jobs: bgJobsRepo.recent(),
    workerSeenAt: metaRepo.get(WORKER_SEEN_KEY),
    budget: budgetStatus(),
  });
}

/** `{action:"tick"}` from the worker, or `{action:"run", task}` from the Automation page. */
export async function POST(req: Request) {
  try {
    const { action, task } = ((await readBody(req)) ?? {}) as { action?: string; task?: string };
    if (action === "run") {
      if (!TASK_IDS.includes(task as TaskId)) return NextResponse.json({ error: "Unknown task" }, { status: 400 });
      bgJobsRepo.enqueue(task as TaskId);
    } else if (action === "tick") {
      metaRepo.set(WORKER_SEEN_KEY, new Date().toISOString());
    } else {
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }
    return NextResponse.json({ ran: await tick(deps) });
  } catch (err) {
    return NextResponse.json({ error: toErrorMessage(err) }, { status: 500 });
  }
}
