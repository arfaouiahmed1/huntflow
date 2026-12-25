import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { jobsRepo, settingsRepo } from "@/lib/db";

const mocks = vi.hoisted(() => ({
  runMultiAgentApp: vi.fn(),
  streamMultiAgentApp: vi.fn(),
}));

vi.mock("@/agents/multiAgentAppGraph", () => ({
  runMultiAgentApp: mocks.runMultiAgentApp,
  streamMultiAgentApp: mocks.streamMultiAgentApp,
}));

import { POST } from "@/app/api/agent/multi-apply/route";

function req(body: unknown) {
  return new NextRequest("http://localhost/api/agent/multi-apply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/agent/multi-apply lock ownership", () => {
  beforeEach(() => {
    mocks.runMultiAgentApp.mockReset();
    mocks.streamMultiAgentApp.mockReset();
    settingsRepo.set("profile", JSON.stringify({ name: "Ada", skills: ["TypeScript"] }));
    jobsRepo.upsert({
      id: "lock-job-1",
      title: "Staff Engineer",
      company: "Acme",
      location: "Remote",
      status: "wishlist",
      jobDescription: "TypeScript",
      autoApplyStatus: "idle",
      autoApplyLogs: [],
      createdDate: "2026-12-01",
    });
  });

  it("does not release the active lock when a duplicate request receives 429", async () => {
    let releaseRun!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRun = resolve;
    });
    mocks.runMultiAgentApp.mockImplementation(async () => {
      await gate;
      return {
        threadId: "t-1",
        status: "manual_required",
        logs: [],
      };
    });

    const first = POST(req({ jobId: "lock-job-1" }));
    await Promise.resolve();

    const second = await POST(req({ jobId: "lock-job-1" }));
    expect(second.status).toBe(429);

    // Regression: previously, second's finally deleted jobId from inFlight, allowing third through.
    const third = await POST(req({ jobId: "lock-job-1" }));
    expect(third.status).toBe(429);

    releaseRun();
    const firstRes = await first;
    expect(firstRes.status).toBe(200);
    expect(mocks.runMultiAgentApp).toHaveBeenCalledTimes(1);

    const fourth = await POST(req({ jobId: "lock-job-1" }));
    expect(fourth.status).toBe(200);
    expect(mocks.runMultiAgentApp).toHaveBeenCalledTimes(2);
  });

  it("keeps the lock held across the lifetime of a streamed response and persists after abort", async () => {
    let releaseStream!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    mocks.streamMultiAgentApp.mockImplementation(async (_input, emit) => {
      emit({ kind: "log", message: "started" });
      await gate;
      emit({ kind: "log", message: "after-abort" });
      return {
        finalState: {
          autoApplyStatus: "manual_required",
          atsScore: 71,
        },
        logs: [{ timestamp: "2026-12-01T00:00:00Z", message: "done", type: "info" }],
      };
    });

    const abortController = new AbortController();
    const streamReq = new NextRequest("http://localhost/api/agent/multi-apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: "lock-job-1", stream: true }),
      signal: abortController.signal,
    });
    const streamRes = await POST(streamReq);
    expect(streamRes.status).toBe(200);

    // Even after Response is returned, the stream is still running so duplicates must get 429.
    const dup = await POST(req({ jobId: "lock-job-1" }));
    expect(dup.status).toBe(429);

    abortController.abort();
    releaseStream();
    await streamRes.text().catch(() => {});

    // Wait a tick for stream finally + persistence.
    await new Promise((r) => setTimeout(r, 20));
    expect(jobsRepo.get("lock-job-1")?.autoApplyStatus).toBe("manual_required");

    mocks.runMultiAgentApp.mockResolvedValue({
      threadId: "t-after",
      status: "manual_required",
      logs: [],
    });
    const afterDone = await POST(req({ jobId: "lock-job-1" }));
    expect(afterDone.status).toBe(200);
  });
});
