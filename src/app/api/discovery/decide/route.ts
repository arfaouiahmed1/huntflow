import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { discoveryQueueRepo, jobsRepo, jobSourceEdgesRepo, withTransaction } from "@/lib/db";
import { dedupKey } from "@/lib/dedup";
import type { JobApplication } from "@/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DecideBodySchema = z.object({
  canonicalKey: z.string().min(1).max(500).optional(),
  key: z.string().min(1).max(500).optional(),
  outcome: z.enum(["saved", "dismissed"]),
  reason: z.string().max(120).optional(),
});

function resolveKey(body: { canonicalKey?: string; key?: string }): string | null {
  const raw = (body.canonicalKey ?? body.key ?? "").trim();
  return raw ? raw : null;
}

export async function POST(req: NextRequest) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = DecideBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: "Invalid request payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const canonicalKey = resolveKey(parsed.data);
  if (!canonicalKey) {
    return NextResponse.json(
      { success: false, error: "canonicalKey is required" },
      { status: 400 }
    );
  }

  try {
    const item = discoveryQueueRepo.get(canonicalKey);
    if (!item) {
      return NextResponse.json(
        { success: false, error: "Inbox item not found", canonicalKey },
        { status: 404 }
      );
    }

    if (parsed.data.outcome === "dismissed") {
      const reason = (parsed.data.reason ?? "generic").trim() || "generic";
      const decided = discoveryQueueRepo.decide(canonicalKey, "dismissed", { reason });
      return NextResponse.json({
        success: true,
        outcome: "dismissed",
        canonicalKey,
        status: decided?.status ?? "dismissed",
        counts: discoveryQueueRepo.counts(),
      });
    }

    // outcome === "saved": idempotent promotion into the tracker.
    if (item.status === "saved" && item.savedJobId) {
      const existing = jobsRepo.get(item.savedJobId);
      if (existing) {
        return NextResponse.json({
          success: true,
          outcome: "saved",
          canonicalKey,
          status: "saved",
          job: existing,
          counts: discoveryQueueRepo.counts(),
        });
      }
    }

    let payload: JobApplication;
    try {
      payload = JSON.parse(item.payloadJson) as JobApplication;
    } catch {
      return NextResponse.json(
        { success: false, error: "Stored payload is corrupt", canonicalKey },
        { status: 500 }
      );
    }
    if (!payload || typeof payload.title !== "string") {
      return NextResponse.json(
        { success: false, error: "Stored payload is corrupt", canonicalKey },
        { status: 500 }
      );
    }

    const result = withTransaction(() => {
      const byCanonical = jobsRepo.findByCanonicalKey(canonicalKey);
      const existingById = !byCanonical && payload.id ? jobsRepo.get(payload.id) : null;
      const isSameJobById =
        existingById !== null &&
        (existingById.canonicalKey === canonicalKey || dedupKey(existingById) === dedupKey(payload));

      let job: JobApplication;
      if (byCanonical) {
        job = byCanonical;
      } else if (isSameJobById && existingById) {
        job = existingById;
      } else {
        const promoted: JobApplication = {
          ...payload,
          id: existingById
            ? `job_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`
            : payload.id || `job_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`,
          canonicalKey: payload.canonicalKey || canonicalKey,
          status: "wishlist",
          origin: "crawler",
          notes: payload.notes ?? (item.sourceId ? `Crawled from ${item.sourceId}` : "Discovered by crawler"),
          autoApplyStatus: payload.autoApplyStatus ?? "idle",
          autoApplyLogs: payload.autoApplyLogs ?? [],
        };
        jobsRepo.upsert(promoted);
        job = jobsRepo.get(promoted.id) ?? promoted;
      }

      jobSourceEdgesRepo.upsertEdge({
        jobId: job.id,
        sourceId: item.sourceId,
        externalId: item.externalId,
        sourceUrl: job.url || "",
      });

      const decided = discoveryQueueRepo.decide(canonicalKey, "saved", { savedJobId: job.id });
      return { job, decided };
    });

    return NextResponse.json({
      success: true,
      outcome: "saved",
      canonicalKey,
      status: result.decided?.status ?? "saved",
      job: result.job,
      counts: discoveryQueueRepo.counts(),
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
